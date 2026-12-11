// The bot runtime, driven against a fake Bot API and fake Host services.
//
// `gate.mjs` covers the plugin's routes and settings; this file covers the half
// that talks to Sessions, which nothing exercised before: one Telegram update in,
// one Bot API call out. The Bot API is a fetch stub because the module under test
// reaches it through `globalThis.fetch`, and the services are plain objects whose
// answers the scenarios choose.
//
//   node test/bot.mjs

import assert from 'node:assert/strict'
import { homedir } from 'node:os'

import { CHAT_RECORD, RESTART_NOTICE_RECORD, RESTART_NOTICE_TTL_MS, createTelegramBot } from '../bot-runtime.js'
import {
  MENU_CAP, MENU_TTL_MS, MenuStore, botCommands, botMessages, commandPayload, accessNeedsConfirm, presetLabel,
  renderAccessMenu, renderFastMenu, renderStatus, renderStatusFacts, renderSettings, renderContextTiersMenu,
  renderAgentPresetsMenu, agentPresetDisplayName, formatTokenCount, formatContextStatusLine, resolvePreferredContextTier,
  readContextPreference, formatContextDefaultLabel,
  renderWorkspaceList, workspaceButtonLabel, workspaceLabel,
  workspaceStatus, headerBlock,
} from '../bot.js'
import { MAX_CALLBACK_BYTES, MAX_MESSAGE_LENGTH } from '../telegram.js'
import { PLAN_3_4_EN, PLAN_3_4_RU } from './plan-3-4-strings.mjs'
import { readUpdate } from '../webhook.js'
import { cordisLikeInjectContext } from './cordis-like-ctx.mjs'

// Deliberately synthetic: every Bot API call in this file goes to a stub, and a
// realistic literal in a public repository is the kind of string scanners lift.
const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'

/**
 * Replace `fetch` with a Bot API that records every call.
 *
 * Responses are the platform's own envelope, because the client parses `ok` and
 * `description` rather than the HTTP status: a stub that answered with statuses
 * only would test a code path the real API never takes.
 *
 * @param options.fail - method name to a `{ code, description }` refusal.
 * @returns the recorded calls, newest last.
 */
function installBotApi (options = {}) {
  const calls = []
  // Scenarios that need a refusal only part-way through a turn add the method
  // here: the list doubles as the recorder and as the switch.
  calls.refuse = new Set(Object.keys(options.fail ?? {}))
  let messageId = 100
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url))
    if (parsed.pathname.startsWith('/file/bot')) {
      calls.push({ method: 'download', path: parsed.pathname })
      return new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { 'content-type': 'image/jpeg', 'content-length': '3' },
      })
    }
    const method = parsed.pathname.slice(parsed.pathname.lastIndexOf('/') + 1)
    const params = init === undefined || init.body === undefined ? {} : JSON.parse(String(init.body))
    calls.push({ method, params })
    const refused = calls.refuse.has(method) ? (options.fail?.[method] ?? {}) : undefined
    if (refused !== undefined) {
      return new Response(JSON.stringify({
        ok: false,
        error_code: refused.code ?? 400,
        description: refused.description ?? 'refused',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    // The real Bot API refuses a JSON `null` here, so a fake that took one would
    // hide a keyboard the bot never manages to drop.
    if (params.reply_markup === null) {
      return new Response(JSON.stringify({
        ok: false,
        error_code: 400,
        description: 'Bad Request: object expected as reply markup',
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (method === 'getFile') {
      return json({ file_id: params.file_id, file_path: 'photos/one.jpg', file_size: 3 })
    }
    if (method === 'getMe') return json({ id: 1, is_bot: true, username: 'probe_bot', first_name: 'Probe' })
    messageId += 1
    return json({ message_id: messageId })
  }
  return calls
}

function json (result) {
  return new Response(JSON.stringify({ ok: true, result }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

/** Let the runtime's fire-and-forget work settle. */
async function flush () {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/**
 * One Host, as far as the bot can tell.
 *
 * The services answer with the shapes the real ones return; each is overridable
 * per scenario, which is what keeps the assertions about the bot rather than
 * about a stub.
 */
function makeWorld (options = {}) {
  const records = new Map()
  const listeners = new Map()
  const warnings = []
  const controller = {
    prompts: [],
    selections: [],
    cancels: [],
    sessions: [
      { sessionId: 's1', origin: 'main', projections: { values: { title: 'Alpha chat' } } },
      { sessionId: 'sub-1', origin: 'subagent', projections: { values: { title: 'Helper' } } },
    ],
    runState: { cursor: 1, active: true, running: false, queue: [], pendingInput: [] },
    selection: { provider: 'deepseek', model: 'deepseek-flash', reasoningEffort: 'low' },
    promptError: undefined,
    selectError: undefined,
    async list () { return { items: controller.sessions } },
    createCalls: [],
    resolveAgentCalls: [],
    async create (request = {}) {
      if (typeof request.workspaceId === 'string' && request.workspaceId !== ''
        && typeof request.cwd === 'string' && request.cwd !== '') {
        throw Object.assign(new Error('gateway/bad-request'), { code: 'gateway/bad-request' })
      }
      controller.createCalls.push(request)
      if (controller.createError !== undefined) throw controller.createError
      if (options.agentPresetReturn !== undefined
        && typeof request.agentPreset === 'string' && request.agentPreset !== '') {
        return await Promise.resolve(options.agentPresetReturn(request))
      }
      if (typeof request.sessionId === 'string' && request.sessionId !== '') {
        const kept = controller.sessions.find((entry) => entry.sessionId === request.sessionId)
        if (kept !== undefined) {
          if (typeof request.agentPreset === 'string') kept.agentPreset = request.agentPreset
          if (typeof request.workspaceId === 'string') kept.workspaceId = request.workspaceId
          return { sessionId: request.sessionId }
        }
      }
      const sessionId = `new-${String(controller.sessions.length)}`
      // A created Session starts blank, and the Host reports it as such: it has
      // no history and no title until the first prompt.
      const session = {
        sessionId,
        origin: 'main',
        blank: true,
        projections: { values: { title: '' } },
        ...request.workspaceId !== undefined ? { workspaceId: request.workspaceId } : {},
        ...request.agentPreset !== undefined ? { agentPreset: request.agentPreset } : {},
      }
      controller.sessions.push(session)
      return { sessionId }
    },
    // The public SessionController method opens with `signal.throwIfAborted()`,
    // so a caller that forgets the signal fails here exactly as it does live.
    async prompt (request, signal) {
      signal.throwIfAborted()
      if (controller.promptError !== undefined) throw controller.promptError
      controller.prompts.push(request)
    },
    async selectModel (selection) {
      if (controller.selectError !== undefined) throw controller.selectError
      controller.selections.push(selection)
    },
    async modelCatalog () {
      return {
        groups: [{
          id: 'deepseek',
          name: 'DeepSeek',
          models: [
            {
              id: 'deepseek-flash',
              name: 'Flash',
              reasoning: { efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }] },
            },
            { id: 'deepseek-pro', name: 'Pro' },
          ],
        }],
      }
    },
    async state () {
      if (controller.stateError !== undefined) throw controller.stateError
      return controller.runState
    },
    async resolveAgent (request) {
      if (controller.resolveAgentError !== undefined) return controller.resolveAgentError
      if (typeof request !== 'string' || request === '') {
        return { error: 'gateway/bad-request' }
      }
      controller.resolveAgentCalls.push(request)
      return { agent: { id: `agent:${request}`, sessionId: request } }
    },
    // A scenario supplies the projection values its header reads — the workspace,
    // the context window — and the rest stay as a live Host would report them.
    async projections () {
      return {
        values: {
          modelSelection: { next: controller.selection },
          title: 'Alpha chat',
          ...options.projectionValues,
        },
      }
    },
    cancel (request) { controller.cancels.push(request) },
  }
  const uploads = { images: [], files: [], imageError: undefined }
  const uploadService = {
    async uploadImageStream (request) {
      if (uploads.imageError !== undefined) throw uploads.imageError
      for await (const chunk of request.data) uploads.images.push({ ...request, data: chunk.length })
      return { receiptId: `image-${String(uploads.images.length)}`, file: {} }
    },
    async uploadStream (request) {
      for await (const chunk of request.data) uploads.files.push({ ...request, data: chunk.length })
      return { receiptId: `file-${String(uploads.files.length)}`, file: {} }
    },
  }
  const questions = { answers: [] }
  const questionService = {
    async answer (agent, callId, answer) {
      questions.answers.push({ agent, callId, answer })
      return true
    },
  }
  // The services the bot reaches through `ctx.get` instead of its injection. They
  // are absent unless a scenario supplies them, because that is the honest shape
  // of a Host that does not have them: the header must degrade, not throw.
  const services = options.services ?? {}
  const credentials = {
    async readRecord (key) {
      if (options.recordThrows?.[key] === true) throw new Error(`cannot read ${key}`)
      return records.get(key)
    },
    async modifyRecord (key, mutate) {
      const current = records.get(key)
      const next = await mutate(current)
      // The real seam leaves the entry when `mutate` returns undefined.
      if (next === undefined) return current
      records.set(key, next)
      return next
    },
    // `CredentialProvider.deleteRecord`: removing an absent record is a no-op.
    async deleteRecord (key) {
      records.delete(key)
    },
  }
  const ctx = cordisLikeInjectContext({
    credentials,
    sessionController: controller,
    fileUploads: uploadService,
    userQuestions: questionService,
    logger: { warn: (line) => warnings.push(line) },
    on (name, listener) {
      listeners.set(name, listener)
      return () => { listeners.delete(name) }
    },
    // The plugin is mounted with a narrow injection and reads everything else
    // through this optional lookup. A scenario that says nothing leaves it empty,
    // which is how a Host without the service behaves: the header then prints the
    // unknown word rather than inventing a value.
    get (name) { return services[name] },
  })
  // The archive is the Workspace registry's set, so the fake Host keeps one and
  // hands it in the way the mount point does. `undefined` models a Host whose
  // registry cannot answer at all, and then no list may be drawn: an archived
  // chat would be indistinguishable from a live one.
  const archive = { ids: options.archived ?? [], restores: [] }
  const workspaceEntries = options.workspaces ?? []
  const registry = {
    get archivedSessionIds () { return [...archive.ids] },
    list () { return workspaceEntries },
    get (id) { return workspaceEntries.find((entry) => entry.id === id) },
    async unarchiveSession (sessionId) {
      archive.restores.push(sessionId)
      if (options.unarchiveThrows === true) throw new Error('the archive refused')
      archive.ids = archive.ids.filter((id) => id !== sessionId)
    },
  }
  const users = options.users ?? ['42']
  const echo = { on: options.echo === true }
  const muted = new Set(options.muted ?? [])
  const teamHidden = { current: options.teamHidden }
  const bot = createTelegramBot({
    ctx,
    readToken: async () => options.token ?? TOKEN,
    readUsers: async () => {
      if (options.usersThrow === true) throw new Error('the allowlist is unreadable')
      return users
    },
    readArchive: () => (options.noArchive === true ? undefined : registry),
    // The switch is the Host's, read on every use: a scenario flips it in place
    // to prove that a running bot follows it without a restart.
    readEcho: async () => {
      if (options.echoThrow === true) throw new Error('the switch is unreadable')
      return echo.on
    },
    // The mute list, as the Host answers it: a scenario adds a Session to the set
    // to silence it, and reads the set through the returned world to prove the
    // bot follows the record without a restart.
    readMuted: async (sessionId) => {
      if (options.mutedThrow === true) throw new Error('the mute list is unreadable')
      return muted.has(sessionId)
    },
    // The team workspace DS Bot is hiding, read on every list. A scenario
    // replaces `current` to prove the running bot follows the switch.
    readTeamHidden: () => {
      if (options.teamHiddenThrow === true) throw new Error('the team workspace is unreadable')
      return teamHidden.current
    },
    logger: ctx.logger,
  })
  const api = installBotApi({ fail: options.fail ?? {} })
  return { bot, records, listeners, warnings, controller, uploads, questions, api, users, archive, echo, muted, teamHidden }
}

/** One private text message, as Telegram delivers it. */
function message (chatId, fromId, text, extra = {}) {
  return {
    update_id: 1,
    message: {
      message_id: 7,
      chat: { id: Number(chatId), type: 'private' },
      from: { id: Number(fromId), language_code: 'en' },
      text,
      ...extra,
    },
  }
}

/** One pressed inline button. `messageId` is the message the button sits on. */
function press (chatId, fromId, data, messageId = 55) {
  return {
    update_id: 2,
    callback_query: {
      id: `cb-${data}`,
      data,
      from: { id: Number(fromId), language_code: 'en' },
      message: { message_id: messageId, chat: { id: Number(chatId), type: 'private' } },
    },
  }
}

/**
 * The selection screen ended the way this scenario requires.
 *
 * `deleted` — Telegram was asked to delete that message, and the result line
 * was not edited onto it. `edited` — the result line was written onto it.
 *
 * @param outcome - `deleted` or `edited`.
 */
function assertDismissed (api, messageId, pattern, outcome) {
  const removed = api.some((call) => call.method === 'deleteMessage' && call.params.message_id === messageId)
  const edited = api.some((call) => call.method === 'editMessageText'
    && call.params.message_id === messageId
    && pattern.test(String(call.params.text ?? '')))
  if (outcome === 'deleted') {
    assert.equal(removed, true, `message ${String(messageId)} should be deleted`)
    assert.equal(edited, false, `message ${String(messageId)} should not be rewritten`)
    return
  }
  if (outcome === 'edited') {
    assert.equal(edited, true, `message ${String(messageId)} should be edited to the result`)
    return
  }
  throw new Error(`unknown dismiss outcome ${String(outcome)}`)
}

/**
 * Append real chats, so a scenario can build a list longer than one page.
 *
 * @param world - a {@link makeWorld} result.
 * @param count - how many titled chats to add after the ones already there.
 */
function addChats (world, count) {
  for (let i = 0; i < count; i += 1) {
    world.controller.sessions.push({
      sessionId: `extra-${String(i)}`,
      origin: 'main',
      projections: { values: { title: `Chat ${String(i)}` } },
    })
  }
}

/** The inline keyboard of the most recent message the bot sent. */
function lastKeyboard (api) {
  for (let i = api.length - 1; i >= 0; i -= 1) {
    const markup = api[i].params?.reply_markup
    if (markup?.inline_keyboard !== undefined) return markup.inline_keyboard
  }
  return undefined
}

/**
 * Every text the bot put into the chat, in order.
 *
 * An answer arrives as a new message, but a menu press and an answered prompt
 * replace the message they belong to, so the edits are part of the same story.
 */
function sentTexts (api) {
  return api
    .filter((call) => call.method === 'sendMessage'
      || call.method === 'sendRichMessage'
      || call.method === 'editMessageText')
    .map((call) => call.params.text ?? call.params.rich_message?.markdown ?? '')
}

/** Rich or plain bodies sent to one chat, in order. */
function richBodies (api, chatId) {
  return api
    .filter((call) => (call.method === 'sendRichMessage' || call.method === 'sendMessage')
      && String(call.params?.chat_id) === String(chatId))
    .map((call) => call.params.rich_message?.markdown ?? call.params.text ?? '')
}

/** Only the texts sent as ordinary messages, for the fallback path. */
function plainTexts (api) {
  return api
    .filter((call) => call.method === 'sendMessage')
    .map((call) => call.params.text ?? '')
}

/**
 * The header above a mirrored message, or an empty string when there is none.
 *
 * A mirrored message is one body: the header, a blank line, then the text the
 * chat cares about. The header itself never contains a blank line, so the first
 * one separates the two halves.
 *
 * @param text - a message the bot sent.
 * @returns the header lines, joined with newlines.
 */
function headerOf (text) {
  const value = String(text ?? '')
  const at = value.indexOf('\n\n')
  return at === -1 ? '' : value.slice(0, at)
}

/**
 * The body of a mirrored message, without the header above it.
 *
 * @param text - a message the bot sent.
 * @returns everything after the separating blank line, or the whole text.
 */
function bodyOf (text) {
  const value = String(text ?? '')
  const at = value.indexOf('\n\n')
  return at === -1 ? value : value.slice(at + 2)
}

/**
 * Tell the bot this turn was typed in Telegram.
 *
 * `onPrompt` remembers the request id, and the Host logs it on the user message.
 * The mirror switch does not gate that turn's answer: the chat is waiting for
 * it. A desktop turn is not claimed, so with the switch off it stays quiet.
 * Each call needs its own id; the event consumes it.
 *
 * @param world - the bot world.
 * @param session - Session the prompt belongs to.
 * @param rpcId - request id, distinct per prompt.
 */
function claimOwnPrompt (world, session, rpcId) {
  world.bot.ownPrompts.add(rpcId)
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: rpcId,
      content: [{ type: 'text', text: 'from telegram' }],
      source: { kind: 'user', rpcId },
    },
  })
}

/** Every button payload has to fit the platform's 64 bytes. */
function assertCallbacksFit (rows) {
  for (const row of rows) {
    for (const key of row) {
      const bytes = Buffer.byteLength(key.callback_data, 'utf8')
      assert.ok(bytes <= MAX_CALLBACK_BYTES, `${key.callback_data} is ${String(bytes)} bytes`)
    }
  }
}

const scenarios = []
const scenario = (name, run) => scenarios.push({ name, run })

scenario('announce publishes the menu once, in both languages', async () => {
  const world = makeWorld()
  const stop = world.bot.start()
  await flush()
  const published = world.api.filter((call) => call.method === 'setMyCommands')
  assert.equal(published.length, 2, 'English and Russian lists')
  assert.equal(published[0].params.language_code, undefined, 'the fallback list carries no language')
  assert.equal(published[1].params.language_code, 'ru')
  assert.ok(published[0].params.commands.length > 0)
  // A second start on the same bot is a no-op rather than a duplicate menu.
  world.bot.start()
  await flush()
  assert.equal(world.api.filter((call) => call.method === 'setMyCommands').length, 2)
  stop()
  assert.equal(world.listeners.size, 0, 'the disposer detaches every listener')
})

scenario('the command menu carries descriptions, not separators', async () => {
  for (const locale of ['en', 'ru']) {
    const commands = commandPayload(botMessages(locale))
    assert.ok(commands.length > 0)
    for (const { command, description } of commands) {
      assert.ok(description.length > 0, `${locale}/${command} has a description`)
      assert.ok(description.length <= 256, `${locale}/${command} fits the platform limit`)
      // The help text separates the name from its meaning with a dash; the menu
      // is a bare description, so a leading dash is a copy bug, not wording.
      assert.doesNotMatch(description, /^[\s\u2014\u2013-]/, `${locale}/${command} starts with ${JSON.stringify(description)}`)
    }
  }
  assert.equal(commandPayload(botMessages('en')).find((entry) => entry.command === 'chats').description, 'pick the chat to work in')
  // The menu is ordered by use, and `/start` is left out on purpose: it only
  // prints the same help text `/help` does, so an entry for it is one tap of noise.
  const names = commandPayload(botMessages('en')).map((entry) => entry.command)
  assert.deepEqual(names, ['new', 'workspace', 'stop', 'model', 'status', 'settings', 'chats', 'archive', 'help'])
  assert.deepEqual(commandPayload(botMessages('ru')).map((entry) => entry.command), names,
    'both languages publish the same order')
  assert.equal(names.includes('start'), false, '/start is not published')
})

scenario('a group chat and a stranger are both refused', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  const group = message('42', '42', 'hi')
  group.message.chat.type = 'group'
  const groupAt = world.api.length
  await world.bot.handle(readUpdate(group))
  const groupCalls = world.api.slice(groupAt)
  assert.deepEqual(groupCalls.map((call) => call.method), [], 'a group message makes no Bot API call')
  assert.equal(world.controller.prompts.length, 0)
  assert.match(world.warnings.join('\n'), /mobile access: telegram bot: private only/)

  const strangerAt = world.api.length
  await world.bot.handle(readUpdate(message('999', '999', 'let me in')))
  const strangerCalls = world.api.slice(strangerAt)
  assert.deepEqual(strangerCalls.map((call) => call.method), [], 'a stranger makes no Bot API call')
  assert.equal(world.controller.prompts.length, 0)
  assert.match(world.warnings.join('\n'), /mobile access: telegram bot: denied/)

  const editedGroup = {
    update_id: 4,
    edited_message: {
      message_id: 8,
      chat: { id: -100500, type: 'group' },
      from: { id: 42, language_code: 'en' },
      text: 'edited in the room',
    },
  }
  const editedGroupAt = world.api.length
  await world.bot.handle(readUpdate(editedGroup))
  assert.deepEqual(world.api.slice(editedGroupAt).map((call) => call.method), [], 'an edited group message makes no Bot API call')
  assert.equal(world.controller.prompts.length, 0)

  const editedStranger = {
    update_id: 5,
    edited_message: {
      message_id: 9,
      chat: { id: 999, type: 'private' },
      from: { id: 999, language_code: 'en' },
      text: 'edited by a stranger',
    },
  }
  const editedStrangerAt = world.api.length
  await world.bot.handle(readUpdate(editedStranger))
  assert.deepEqual(world.api.slice(editedStrangerAt).map((call) => call.method), [], 'an edited stranger makes no Bot API call')
  assert.equal(world.controller.prompts.length, 0)
})

scenario('an unreadable allowlist admits nobody', async () => {
  const world = makeWorld({ usersThrow: true })
  world.bot.start()
  await flush()
  const at = world.api.length
  await world.bot.handle(readUpdate(message('42', '42', 'hello')))
  const calls = world.api.slice(at)
  assert.deepEqual(calls.map((call) => call.method), [], 'an unreadable allowlist makes no Bot API call')
  assert.equal(world.controller.prompts.length, 0)
  assert.match(world.warnings.join('\n'), /allowlist unreadable/)
  assert.match(world.warnings.join('\n'), /allowed Telegram accounts/)
})

scenario('/new binds the chat and a message becomes a prompt', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.equal(world.bot.bindings.get('42'), 'new-2')
  // The chat map and the language are written together: a turn that starts from
  // the desktop window has no update of its own, so the mirror's wording has to
  // outlive the process.
  assert.deepEqual(world.records.get(CHAT_RECORD).payload, {
    version: 1,
    chats: { 42: 'new-2' },
    locales: { 42: 'en' },
    workspaces: {},
  })

  await world.bot.handle(readUpdate(message('42', '42', 'write the report')))
  assert.equal(world.controller.prompts.length, 1)
  const prompt = world.controller.prompts[0]
  assert.equal(prompt.sessionId, 'new-2')
  assert.equal(prompt.mode, 'queue')
  assert.deepEqual(prompt.content, [{ type: 'text', text: 'write the report' }])
  assert.equal(typeof prompt.requestId, 'string')
  // The typing status follows a prompt, and is what the user sees while waiting.
  assert.ok(world.api.some((call) => call.method === 'sendChatAction'))
})

scenario('a message without a chosen chat says so', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', 'hello')))
  assert.match(sentTexts(world.api).at(-1), /No chat is chosen yet/)
  assert.equal(world.controller.prompts.length, 0)
})

scenario('a busy turn and a stale chat are reported, not thrown', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const busy = new Error('busy')
  busy.code = 'session/agent-busy'
  world.controller.promptError = busy
  await world.bot.handle(readUpdate(message('42', '42', 'again')))
  assert.match(sentTexts(world.api).at(-1), /already running in this chat/)

  const gone = new Error('gone')
  gone.code = 'session/not-found'
  world.controller.promptError = gone
  await world.bot.handle(readUpdate(message('42', '42', 'again')))
  assert.match(sentTexts(world.api).at(-1), /No chat is chosen yet/)
  assert.equal(world.bot.bindings.has('42'), false, 'a vanished Session unbinds the chat')
})

scenario('a photo is staged as an image and a document as a file', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))

  await world.bot.handle(readUpdate(message('42', '42', '', {
    caption: 'what is this?',
    photo: [{ file_id: 'p1', file_size: 3, width: 1, height: 1 }],
  })))
  assert.equal(world.uploads.images.length, 1)
  assert.equal(world.uploads.images[0].mediaType, 'image/jpeg')
  assert.deepEqual(world.controller.prompts.at(-1).content, [
    { type: 'text', text: 'what is this?' },
    { type: 'file', receiptId: 'image-1' },
  ])

  await world.bot.handle(readUpdate(message('42', '42', '', {
    document: { file_id: 'd1', file_name: 'notes.pdf', mime_type: 'application/pdf', file_size: 3 },
  })))
  assert.equal(world.uploads.files.length, 1)
  assert.equal(world.uploads.files[0].name, 'notes.pdf')
  assert.deepEqual(world.controller.prompts.at(-1).content, [{ type: 'file', receiptId: 'file-1' }])
})

scenario('an image the deployment refuses is retried as a file', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const refusal = new Error('unsupported image')
  refusal.code = 'session/attachment-invalid'
  world.uploads.imageError = refusal
  await world.bot.handle(readUpdate(message('42', '42', '', {
    photo: [{ file_id: 'p2', file_size: 3, width: 1, height: 1 }],
  })))
  assert.equal(world.uploads.files.length, 1, 'the bytes still reach the turn')
  assert.deepEqual(world.controller.prompts.at(-1).content, [{ type: 'file', receiptId: 'file-1' }])
})

scenario('an oversized attachment is refused before any download', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '', {
    document: { file_id: 'big', file_name: 'huge.zip', mime_type: 'application/zip', file_size: 21 * 1024 * 1024 },
  })))
  assert.match(sentTexts(world.api).at(-1), /too large/)
  assert.equal(world.api.some((call) => call.method === 'download'), false)
  assert.equal(world.controller.prompts.length, 0)
})

scenario('an edited message does not run twice, and the wrong kind is named', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const editedAt = world.api.length
  await world.bot.handle(readUpdate({ update_id: 3, edited_message: {
    message_id: 8,
    chat: { id: 923, type: 'private' },
    from: { id: 42, language_code: 'en' },
    text: 'fixed typo',
  } }))
  assert.deepEqual(world.api.slice(editedAt).map((call) => call.method), [], 'an edited message from the owner adds no Bot API call')
  assert.equal(world.controller.prompts.length, 0)

  // A sticker carries neither text nor an attachment.
  await world.bot.handle(readUpdate(message('42', '42', '', { sticker: { file_id: 'st' } })))
  assert.match(sentTexts(world.api).at(-1), /not handled here/)
})

scenario('turn events become a draft, an answer and a closing note', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  const session = { id: sessionId }

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  // The mirror is off in this world. The draft and the answer still belong to
  // the chat, because the prompt was typed there.
  claimOwnPrompt(world, session, 'tg-draft')
  world.listeners.get('agent/assistant-stream')({
    agent: { session: { id: sessionId } },
    frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: 'checking the files' } },
  })
  await flush()
  const draft = world.api.filter((call) => call.method === 'sendMessageDraft').at(-1)
  assert.ok(draft !== undefined, 'reasoning is shown as a draft bubble')
  assert.equal(draft.params.draft_id > 0, true, 'draft_id is a non-zero integer')
  assert.match(String(draft.params.text), /checking the files/)

  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Here is the plan.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const rich = world.api.filter((call) => call.method === 'sendRichMessage').at(-1)
  assert.ok(rich !== undefined, 'an answer that fits is sent as a rich message')
  // The answer travels under a header that says where and how the turn ran, so
  // the two halves are asserted apart rather than as one blob.
  assert.equal(bodyOf(rich.params.rich_message.markdown), 'Here is the plan.')
  assert.match(headerOf(rich.params.rich_message.markdown), /🟢 answer/, 'an answer carries its caption')
  // Plain text stays the fallback: the answer never goes out as a second copy.
  assert.equal(plainTexts(world.api).some((text) => bodyOf(text) === 'Here is the plan.'), false)
})

scenario('a turn that produced nothing says so, and a cancel is named', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  const session = { id: sessionId }

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, session, 'tg-empty')
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.match(sentTexts(world.api).at(-1), /ended without an answer/)

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, session, 'tg-cancel')
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })
  await flush()
  assert.match(sentTexts(world.api).at(-1), /cancelled/)
})

scenario('a long or unformatted answer falls back to split plain text', async () => {
  const world = makeWorld({ fail: { sendRichMessage: { code: 400, description: 'rich message refused' } } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  const body = 'a'.repeat(MAX_MESSAGE_LENGTH + 500)
  const mark = world.api.length
  world.listeners.get('session/event')({ id: sessionId }, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, { id: sessionId }, 'tg-long')
  world.listeners.get('session/event')({ id: sessionId }, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: body }] } },
  })
  world.listeners.get('session/event')({ id: sessionId }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const plain = world.api.slice(mark)
    .filter((call) => call.method === 'sendMessage')
    .map((call) => call.params.text)
  assert.ok(plain.length >= 2, 'the answer is split, not clipped')
  // The header rides on the first message of the answer, so the split body is
  // what remains after it — and that remainder must be the answer exactly.
  const first = plain[0]
  const header = headerOf(first)
  assert.match(header, /🟢 answer/, 'the fallback carries the same header as a rich body')
  assert.equal(header.includes('**'), false, 'the plain header shows no markup as literal characters')
  assert.equal(header.includes('`'), false, 'the plain header shows no backticks')
  assert.equal(header.includes('=='), false, 'the plain header carries no highlight marks')
  const joined = [bodyOf(first), ...plain.slice(1)].join('')
  assert.equal(joined.length, body.length, 'no character is lost between chunks')
  assert.equal(joined, body, 'the chunks are the answer itself')
  assert.ok(plain.every((text) => text.length <= MAX_MESSAGE_LENGTH))
  assert.ok(world.warnings.some((line) => /rich message refused/.test(line)))
})

scenario('the greeting offers status and stop only once a chat is chosen', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/help')))
  const before = lastKeyboard(world.api).flat().map((row) => row.callback_data)
  assert.equal(before.includes('a:status'), false)
  assert.equal(before.includes('a:stop'), false)
  assert.equal(before.includes('a:new'), true)
  // The buttons follow the published command order, so a press and its slash
  // command are in the same place; stop and status are simply absent without a chat.
  assert.deepEqual(before, ['a:new', 'a:model', 'a:chats', 'a:archive'])

  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/help')))
  const after = lastKeyboard(world.api).flat().map((row) => row.callback_data)
  assert.equal(after.includes('a:status'), true)
  assert.equal(after.includes('a:stop'), true)
  assert.deepEqual(after, ['a:new', 'a:stop', 'a:model', 'a:status', 'a:chats', 'a:archive'])

  // The buttons work: the status press answers with the chat it is bound to.
  await world.bot.handle(readUpdate(press('42', '42', 'a:status')))
  assert.match(sentTexts(world.api).at(-1), /Chat: /)
})

scenario('a reply that a chat refuses is reported once, not retried', async () => {
  const world = makeWorld({ fail: { sendRichMessage: { code: 400, description: 'no rich' } } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  world.api.refuse.add('sendMessage')
  const body = 'a'.repeat(MAX_MESSAGE_LENGTH + 500)
  world.listeners.get('session/event')({ id: sessionId }, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, { id: sessionId }, 'tg-refused')
  world.listeners.get('session/event')({ id: sessionId }, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: body }] } },
  })
  world.listeners.get('session/event')({ id: sessionId }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const attempts = plainTexts(world.api).filter((text) => bodyOf(text).startsWith('a')).length
  assert.equal(attempts, 1, 'a refused chunk stops the rest of the answer')
  // The attempt is the head of the answer, and the header it carries counts as
  // part of the same message rather than as a message of its own.
  const sent = plainTexts(world.api).filter((text) => bodyOf(text).startsWith('a'))
  assert.match(headerOf(sent[0]), /🟢 answer/)
  assert.ok(world.warnings.some((line) => /could not send an answer/.test(line)))
})

scenario('/chats lists real Sessions only, and a press switches the chat', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const listText = sentTexts(world.api).at(-1)
  assert.match(listText, /Alpha chat/)
  assert.equal(/Helper/.test(listText), false, 'a subagent Session is not a chat to work in')
  const rows = lastKeyboard(world.api)
  assert.equal(rows.length, 1, 'one real Session is one button')

  const data = rows[0][0].callback_data
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.equal(world.bot.bindings.get('42'), 's1')
  assertDismissed(world.api, 55, /Now working in: Alpha chat/, 'deleted')
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'Now working in: Alpha chat',
  )
})

scenario('/chats hides the archived Sessions, and /archive opens them', async () => {
  const world = makeWorld({ archived: ['old-1'] })
  world.controller.sessions.push({ sessionId: 'old-1', origin: 'main', projections: { values: { title: 'Old chat' } } })
  world.bot.start()
  await flush()

  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const live = sentTexts(world.api).at(-1)
  assert.match(live, /Alpha chat/)
  assert.equal(/Old chat/.test(live), false, 'an archived chat is not offered as a chat to work in')
  assert.equal(lastKeyboard(world.api).length, 1)

  // The archived list carries the other chat and nothing else.
  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  const archived = sentTexts(world.api).at(-1)
  assert.match(archived, /Archived chats/)
  assert.match(archived, /Old chat/)
  assert.equal(/Alpha chat/.test(archived), false, 'a live chat is not in the archive list')
  const rows = lastKeyboard(world.api)
  assert.equal(rows.length, 1)

  // Picking one restores it before binding, so the chat cannot end up pointing
  // at a Session every turn would be refused in.
  await world.bot.handle(readUpdate(press('42', '42', rows[0][0].callback_data)))
  assert.deepEqual(world.archive.restores, ['old-1'])
  assert.equal(world.bot.bindings.get('42'), 'old-1')
  assertDismissed(world.api, 55, /Restored and chosen: Old chat/, 'deleted')
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'Restored and chosen: Old chat',
  )

  // And it is a live chat again, so the next prompt reaches the controller.
  await world.bot.handle(readUpdate(message('42', '42', 'hello')))
  assert.equal(world.controller.prompts.at(-1)?.sessionId, 'old-1')
})

scenario('an empty archive says so instead of showing the live chats', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  assert.match(sentTexts(world.api).at(-1), /no archived chats/)
  assert.equal(lastKeyboard(world.api), undefined, 'an empty list offers nothing to press')
})

scenario('a Host that cannot answer the archive refuses both lists', async () => {
  const world = makeWorld({ noArchive: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const live = sentTexts(world.api).at(-1)
  assert.match(live, /does not expose the archive/)
  assert.equal(/Alpha chat/.test(live), false, 'nothing is listed when the archive is unknown')
  assert.equal(lastKeyboard(world.api), undefined, 'and nothing is offered to press')

  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  assert.match(sentTexts(world.api).at(-1), /cannot be listed/)
})

scenario('/chats leaves out the rows that are not chats to work in', async () => {
  // The complaint this covers: the list held more chats than the window did.
  // Two sources of such a row are covered here — a subagent Session and a
  // Session the Host archived but the bot still listed.
  const world = makeWorld({ archived: ['old-1'] })
  world.controller.sessions.push(
    { sessionId: 'old-1', origin: 'main', projections: { values: { title: 'Old chat' } } },
    { sessionId: 'blank-1', origin: 'main', blank: true, projections: { values: { title: '' } } },
  )
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Alpha chat/, 'the one real chat is there')
  assert.equal(/Helper/.test(text), false, 'a subagent Session is not a chat to work in')
  assert.equal(/Old chat/.test(text), false, 'an archived chat stays out of the live list')
  assert.equal(/blank-1/.test(text), false, 'a blank Session contributes no row')
  assert.equal(lastKeyboard(world.api).length, 1, 'one real chat is one button')
})

scenario('the blank chat this conversation is bound to stays in the list', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  // `/new` binds a Session that has no history yet, so hiding every blank one
  // would leave the user unable to find the chat they are writing in.
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const bound = world.bot.bindings.get('42')
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const rows = lastKeyboard(world.api)
  assert.equal(rows.length, 2, 'the blank bound chat and the titled one')
  const texts = sentTexts(world.api).at(-1)
  assert.match(texts, /current/, 'and it is marked as the current one')
  assert.ok(rows.flat().some((row) => row.callback_data.startsWith('c:')), 'it is still pressable')

  // Once the chat has a history of its own the mark moves with the binding, and
  // the row count does not depend on which Session happens to be blank.
  world.controller.sessions.find((session) => session.sessionId === bound).blank = false
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  assert.equal(lastKeyboard(world.api).length, 2)
})

scenario('/chats hides the team workspace while DS Bot asks to hide it', async () => {
  const world = makeWorld({
    archived: ['bot-old'],
    workspaces: [
      { id: 'team', path: `${HOME}/workspace`, title: 'DS Bot', sessionIds: ['bot-live', 'bot-old'] },
      { id: 'proj', path: `${HOME}/proj`, title: 'Project', sessionIds: ['s1'] },
    ],
    teamHidden: { workspaceId: 'team', sessionIds: ['bot-live', 'bot-old'] },
  })
  world.controller.sessions.push(
    { sessionId: 'bot-live', origin: 'main', projections: { values: { title: 'Chief' } } },
    { sessionId: 'bot-old', origin: 'main', projections: { values: { title: 'Old bot' } } },
  )
  world.bot.start()
  await flush()

  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const live = sentTexts(world.api).at(-1)
  assert.match(live, /Alpha chat/)
  assert.equal(/Chief/.test(live), false, 'a team chat stays out of /chats')
  assert.equal(lastKeyboard(world.api).length, 1)

  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  const archived = sentTexts(world.api).at(-1)
  assert.match(archived, /no archived chats/)
  assert.equal(/Old bot/.test(archived), false, 'an archived team chat stays out of /archive')

  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const workspaceText = sentTexts(world.api).at(-1)
  assert.match(workspaceText, /Project/)
  assert.equal(/DS Bot/.test(workspaceText), false, 'the team workspace is not offered')

  // The bound team chat stays visible, and /new does not open another one there
  // even when the remembered workspace is that same area.
  world.bot.bindings.set('42', 'bot-live')
  world.bot.workspaces.set('42', 'team')
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const boundList = sentTexts(world.api).at(-1)
  assert.match(boundList, /Chief/)
  assert.match(boundList, /Alpha chat/)
  assert.match(boundList, /current/)
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.equal('workspaceId' in world.controller.createCalls.at(-1), false)

  // The switch is read again on the next list, so turning it off needs no restart.
  world.teamHidden.current = undefined
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  assert.match(sentTexts(world.api).at(-1), /Chief/)
})

scenario('a team chat picked from a menu drawn before the hide is refused', async () => {
  const world = makeWorld({
    workspaces: [
      { id: 'team', path: `${HOME}/workspace`, title: 'DS Bot', sessionIds: ['bot-live'] },
    ],
  })
  world.controller.sessions.push(
    { sessionId: 'bot-live', origin: 'main', projections: { values: { title: 'Chief' } } },
  )
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const chief = lastKeyboard(world.api).flat().find((button) => /Chief/.test(button.text))
  assert.ok(chief, 'the chat is listed while the hide is off')
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const workspaceButton = lastKeyboard(world.api).flat().find((button) => button.callback_data.startsWith('w:'))
  world.teamHidden.current = { workspaceId: 'team', sessionIds: ['bot-live'] }
  await world.bot.handle(readUpdate(press('42', '42', chief.callback_data)))
  assert.equal(world.bot.bindings.get('42'), undefined, 'a hidden team chat is not bound')
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'This menu is out of date. Send the command again.',
  )
  await world.bot.handle(readUpdate(press('42', '42', workspaceButton.callback_data)))
  assert.equal(world.controller.createCalls.length, 0, 'the hidden workspace is not opened')
})

scenario('an unreadable team hide lists every chat', async () => {
  const world = makeWorld({ teamHiddenThrow: true })
  world.controller.sessions.push(
    { sessionId: 'bot-live', origin: 'main', projections: { values: { title: 'Chief' } } },
  )
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  assert.match(sentTexts(world.api).at(-1), /Chief/)
  assert.ok(world.warnings.some((line) => /hidden team workspace/.test(line)))
})

scenario('a failed restore leaves the chat where it was', async () => {
  const world = makeWorld({ archived: ['s1'], unarchiveThrows: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  const rows = lastKeyboard(world.api)
  assert.equal(rows.length, 1)

  await world.bot.handle(readUpdate(press('42', '42', rows[0][0].callback_data)))
  assert.equal(world.bot.bindings.get('42'), undefined, 'nothing is bound to a chat that was not restored')
  assert.ok(world.warnings.some((line) => /could not restore an archived chat/.test(line)))
})

scenario('a prompt in an archived chat explains the refusal instead of sending it', async () => {
  const world = makeWorld({ archived: ['s1'] })
  world.bot.start()
  await flush()
  // Bound while live, archived afterwards: the state the Host's step gate refuses.
  world.bot.bindings.set('42', 's1')
  world.bot.chats.set('s1', '42')
  await world.bot.handle(readUpdate(message('42', '42', 'hello')))
  assert.equal(world.controller.prompts.length, 0, 'the Host would refuse the step, so nothing is sent')
  assert.match(sentTexts(world.api).at(-1), /This chat is archived/)
})

scenario('the archived chats are offered by a command of their own', async () => {
  const world = makeWorld({ archived: ['s1'] })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/help')))
  const buttons = lastKeyboard(world.api).flat().map((row) => row.callback_data)
  assert.equal(buttons.includes('a:archive'), true)
  assert.equal(buttons.includes('a:chats'), true)
})

scenario('a list longer than the limit says how many were left out', async () => {
  const world = makeWorld()
  for (let i = 0; i < 12; i += 1) {
    world.controller.sessions.push({ sessionId: `extra-${String(i)}`, origin: 'main', projections: { values: { title: `Chat ${String(i)}` } } })
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Page 1 of 2 · 13 in all/, 'the cut is disclosed, not passed off as the whole list')
  const rows = lastKeyboard(world.api)
  const chats = rows.filter((row) => row[0]?.callback_data.startsWith('c:'))
  assert.equal(chats.length, 10, 'one page is still ten chats')
  assert.equal(/Chat 11/.test(text), false, 'a chat past this page is not printed as if it fit')
  assert.deepEqual(rows.at(-1).map((key) => key.text), ['p. 1/2', '▶'])
  assert.equal(/[а-яё]/i.test(rows.at(-1).map((key) => key.text).join(' ')), false, 'an English sender gets an English page chip')
})

scenario('a short chat list has no page row', async () => {
  const none = makeWorld()
  none.controller.sessions = []
  none.bot.start()
  await flush()
  await none.bot.handle(readUpdate(message('42', '42', '/chats')))
  assert.match(sentTexts(none.api).at(-1), /no chats yet/)
  assert.equal(lastKeyboard(none.api), undefined, 'an empty list offers nothing to press')
  // A page number on an empty list is still the empty list.
  await none.bot.handle(readUpdate(message('42', '42', '/chats 3')))
  assert.match(sentTexts(none.api).at(-1), /no chats yet/)

  const ten = makeWorld()
  addChats(ten, 9)
  ten.bot.start()
  await flush()
  await ten.bot.handle(readUpdate(message('42', '42', '/chats')))
  const rows = lastKeyboard(ten.api)
  assert.equal(rows.length, 10, 'ten chats are ten buttons')
  const tenText = sentTexts(ten.api).at(-1)
  assert.equal(/Page \d+ of \d+/.test(tenText), false, 'a single page does not announce page 1 of 1')
  assert.equal(/in all/.test(tenText), false)
  assert.equal(
    rows.some((row) => row.some((key) => key.callback_data.startsWith('g:') || key.callback_data.startsWith('n:'))),
    false,
    'a single page has no navigation',
  )
  await ten.bot.handle(readUpdate(message('42', '42', '/chats', {
    from: { id: 42, language_code: 'ru' },
  })))
  const ru = sentTexts(ten.api).at(-1)
  assert.match(ru, /Чаты/)
  assert.equal(/Страница/.test(ru), false, 'a single Russian page does not announce itself either')
  assert.equal(/всего/.test(ru), false)
})

scenario('the eleventh chat starts the next page', async () => {
  const world = makeWorld()
  addChats(world, 10)
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const first = lastKeyboard(world.api)
  assert.equal(first.filter((row) => row[0]?.callback_data.startsWith('c:')).length, 10)
  assert.deepEqual(first.at(-1).map((key) => key.text), ['p. 1/2', '▶'], 'the first page has no back arrow')
  assertCallbacksFit(first)
  const menus = world.bot.menus.byId.size
  const sent = world.api.filter((call) => call.method === 'sendMessage').length

  await world.bot.handle(readUpdate(press('42', '42', first.at(-1).at(-1).callback_data)))
  const edit = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  assert.equal(edit.params.message_id, 55, 'the next page replaces the same message')
  assert.equal(world.api.filter((call) => call.method === 'sendMessage').length, sent, 'and is not a second message')
  assert.equal(world.bot.menus.byId.size, menus, 'turning a page does not mint a menu')
  const second = lastKeyboard(world.api)
  assert.match(sentTexts(world.api).at(-1), /Page 2 of 2 · 11 in all/)
  assert.match(sentTexts(world.api).at(-1), /11\. Chat 9/)
  assert.equal(second.filter((row) => row[0]?.callback_data.startsWith('c:')).length, 1)
  assert.equal(second[0][0].callback_data.endsWith(':10'), true, 'the button index is its place in the whole list')
  assert.deepEqual(second.at(-1).map((key) => key.text), ['◀', 'p. 2/2'], 'the last page has no forward arrow')
  assert.equal(second[0][0].callback_data.split(':')[1], first[0][0].callback_data.split(':')[1])
})

scenario('a long chat list turns pages in the same message', async () => {
  const world = makeWorld()
  addChats(world, 22)
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Page 1 of 3 · 23 in all/)
  const first = lastKeyboard(world.api)
  assert.equal(first.filter((row) => row[0]?.callback_data.startsWith('c:')).length, 10)
  assert.deepEqual(first.at(-1).map((key) => key.text), ['p. 1/3', '▶'])
  assertCallbacksFit(first)
  const menuId = first[0][0].callback_data.split(':')[1]
  const menus = world.bot.menus.byId.size

  // The chip acknowledges the press and changes nothing: no edit, no new menu,
  // no chat chosen.
  const mark = world.api.length
  await world.bot.handle(readUpdate(press('42', '42', first.at(-1)[0].callback_data)))
  const added = world.api.slice(mark)
  assert.deepEqual(added.map((call) => call.method), ['answerCallbackQuery'])
  assert.equal(added[0].params.text, undefined)
  assert.equal(world.bot.menus.byId.size, menus)
  assert.equal(world.bot.bindings.get('42'), undefined)

  await world.bot.handle(readUpdate(press('42', '42', first.at(-1)[1].callback_data)))
  const page2 = sentTexts(world.api).at(-1)
  assert.match(page2, /Page 2 of 3 · 23 in all/)
  assert.match(page2, /11\. Chat 9/)
  assert.match(page2, /20\. Chat 18/)
  assert.equal(/Alpha chat/.test(page2), false, 'the first page is not still on screen')
  const second = lastKeyboard(world.api)
  assert.equal(second.filter((row) => row[0]?.callback_data.startsWith('c:')).length, 10)
  assert.deepEqual(second.at(-1).map((key) => key.text), ['◀', 'p. 2/3', '▶'])
  assert.equal(second[0][0].callback_data, `c:${menuId}:10`, 'page two starts at the eleventh chat')
  assert.equal(second.at(-1)[0].callback_data, `g:${menuId}:1`)
  assert.equal(second.at(-1)[2].callback_data, `g:${menuId}:3`)
  assert.equal(world.bot.menus.byId.size, menus)
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').at(-1).params.message_id, 55)
  assertCallbacksFit(second)

  // Back to the first page, still the same menu and the same message.
  await world.bot.handle(readUpdate(press('42', '42', second.at(-1)[0].callback_data)))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 3 · 23 in all/)
  assert.match(sentTexts(world.api).at(-1), /Alpha chat/)
  assert.equal(world.bot.menus.byId.size, menus)
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').at(-1).params.message_id, 55)

  // Choosing from the second page binds that chat, not the first of the list.
  await world.bot.handle(readUpdate(press('42', '42', `g:${menuId}:2`)))
  const picked = lastKeyboard(world.api)[0][0]
  assert.equal(picked.callback_data, `c:${menuId}:10`)
  await world.bot.handle(readUpdate(press('42', '42', picked.callback_data)))
  assert.equal(world.bot.bindings.get('42'), 'extra-9')
  assertDismissed(world.api, 55, /Now working in: Chat 9/, 'deleted')

  // A page named in the command opens there, and a number past either end
  // lands on the nearest real page. Anything that is not a number is page 1.
  await world.bot.handle(readUpdate(message('42', '42', '/chats 3')))
  assert.match(sentTexts(world.api).at(-1), /Page 3 of 3 · 23 in all/)
  const third = lastKeyboard(world.api)
  assert.deepEqual(
    third.filter((row) => row[0]?.callback_data.startsWith('c:')).map((row) => row[0].callback_data),
    [`c:${third[0][0].callback_data.split(':')[1]}:20`, `c:${third[0][0].callback_data.split(':')[1]}:21`, `c:${third[0][0].callback_data.split(':')[1]}:22`],
  )
  assert.deepEqual(third.at(-1).map((key) => key.text), ['◀', 'p. 3/3'])
  assert.match(sentTexts(world.api).at(-1), /21\. Chat 19/)
  assert.match(sentTexts(world.api).at(-1), /23\. Chat 21/)
  assertCallbacksFit(third)

  await world.bot.handle(readUpdate(message('42', '42', '/chats 99')))
  assert.match(sentTexts(world.api).at(-1), /Page 3 of 3 · 23 in all/)
  await world.bot.handle(readUpdate(message('42', '42', '/chats 0')))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 3 · 23 in all/)
  await world.bot.handle(readUpdate(message('42', '42', '/chats nope')))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 3 · 23 in all/)

  await world.bot.handle(readUpdate(message('42', '42', '/chats', {
    from: { id: 42, language_code: 'ru' },
  })))
  assert.match(sentTexts(world.api).at(-1), /Страница 1 из 3 · всего 23/)
  assert.deepEqual(lastKeyboard(world.api).at(-1).map((key) => key.text), ['стр. 1/3', '▶'])
})

scenario('/archive pages the same way as /chats', async () => {
  const ids = Array.from({ length: 11 }, (_, index) => `old-${String(index)}`)
  const world = makeWorld({ archived: ids })
  for (const id of ids) {
    const index = Number(id.slice(4))
    world.controller.sessions.push({
      sessionId: id,
      origin: 'main',
      projections: { values: { title: `Old ${String(index)}` } },
    })
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Archived chats/)
  assert.match(text, /Page 1 of 2 · 11 in all/)
  assert.equal(/Alpha chat/.test(text), false, 'a live chat is not in the archive list')
  const first = lastKeyboard(world.api)
  assert.equal(first.filter((row) => row[0]?.callback_data.startsWith('c:')).length, 10)
  assert.deepEqual(first.at(-1).map((key) => key.text), ['p. 1/2', '▶'])

  // The command opens the page on its own, before anyone presses an arrow.
  await world.bot.handle(readUpdate(message('42', '42', '/archive 2')))
  assert.match(sentTexts(world.api).at(-1), /Page 2 of 2 · 11 in all/)
  assert.match(sentTexts(world.api).at(-1), /11\. Old 10/)
  assert.equal(lastKeyboard(world.api)[0][0].callback_data.endsWith(':10'), true)
  await world.bot.handle(readUpdate(message('42', '42', '/archive 99')))
  assert.match(sentTexts(world.api).at(-1), /Page 2 of 2 · 11 in all/)
  await world.bot.handle(readUpdate(message('42', '42', '/archive nope')))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 2 · 11 in all/)

  // The arrow on the first message still turns that message, and the chat it
  // then offers is the eleventh one, not the first.
  const menus = world.bot.menus.byId.size
  await world.bot.handle(readUpdate(press('42', '42', first.at(-1).at(-1).callback_data)))
  assert.match(sentTexts(world.api).at(-1), /Page 2 of 2 · 11 in all/)
  assert.equal(world.bot.menus.byId.size, menus, 'an archive page turn keeps the menu')
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').at(-1).params.message_id, 55)
  const row = lastKeyboard(world.api)[0][0]
  assert.equal(row.callback_data.endsWith(':10'), true)
  await world.bot.handle(readUpdate(press('42', '42', row.callback_data)))
  assert.deepEqual(world.archive.restores, ['old-10'], 'the chat on that page is the one restored')
  assert.equal(world.bot.bindings.get('42'), 'old-10')
  assertDismissed(world.api, 55, /Restored and chosen: Old 10/, 'deleted')
})

scenario('a page button on a stale, foreign or disallowed menu does not change the list', async () => {
  const world = makeWorld({ users: ['42', '77'] })
  addChats(world, 12)
  world.bot.start()
  await flush()

  const edits = () => world.api.filter((call) => call.method === 'editMessageText').length
  const sends = () => world.api.filter((call) => call.method === 'sendMessage').length
  // Thirty minutes is the rule the buttons are bound by. Moving the stamp is
  // that moment passing, without waiting it out.
  const expire = async (kind) => {
    await world.bot.handle(readUpdate(message('42', '42', '/chats')))
    const rows = lastKeyboard(world.api)
    const menuId = rows[0][0].callback_data.split(':')[1]
    world.bot.menus.byId.get(menuId).at = Date.now() - MENU_TTL_MS - 1
    const nav = rows.at(-1)
    const data = kind === 'g'
      ? nav.find((key) => key.callback_data.startsWith('g:')).callback_data
      : kind === 'n'
        ? nav.find((key) => key.callback_data.startsWith('n:')).callback_data
        : rows[0][0].callback_data
    const before = { edits: edits(), sends: sends() }
    await world.bot.handle(readUpdate(press('42', '42', data)))
    assert.equal(edits(), before.edits, `${kind} on an expired menu does not edit the message`)
    assert.equal(sends(), before.sends, `${kind} on an expired menu does not send a new one`)
    assert.match(
      String(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text),
      /out of date/,
    )
  }
  await expire('g')
  await expire('n')
  await expire('c')
  assert.equal(world.bot.bindings.get('42'), undefined, 'an expired chat button binds nothing')

  // A second allowlisted account pressing the first account's button is not
  // that chat's menu, even when the payload is copied verbatim.
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const foreign = lastKeyboard(world.api).at(-1).find((key) => key.callback_data.startsWith('g:')).callback_data
  const mid = { edits: edits(), sends: sends() }
  await world.bot.handle(readUpdate(press('77', '77', foreign)))
  assert.equal(edits(), mid.edits, 'a foreign menu is not edited')
  assert.equal(sends(), mid.sends)
  assert.match(
    String(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text),
    /out of date/,
  )
  assert.equal(world.bot.bindings.get('77'), undefined)

  const denied = lastKeyboard(world.api).at(-1).find((key) => key.callback_data.startsWith('g:')).callback_data
  const late = { edits: edits(), sends: sends() }
  const deniedAt = world.api.length
  await world.bot.handle(readUpdate(press('42', '99', denied)))
  const deniedCalls = world.api.slice(deniedAt)
  assert.equal(edits(), late.edits, 'an account outside the allowlist does not turn the page')
  assert.equal(sends(), late.sends)
  assert.deepEqual(deniedCalls.map((call) => call.method), ['answerCallbackQuery'], 'an outsider callback is only answerCallbackQuery')
  assert.equal(Object.hasOwn(deniedCalls[0].params, 'text'), false, 'an outsider callback has no text field')
  const sentAt = world.api.length
  await world.bot.handle(readUpdate(message('99', '99', '/chats 2')))
  assert.deepEqual(world.api.slice(sentAt).map((call) => call.method), [], 'an outsider command makes no Bot API call')
  assert.equal(world.bot.bindings.get('42'), undefined)
})

scenario('/model selects at once, or asks for a thinking level first', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  const models = lastKeyboard(world.api)
  assert.equal(models.length, 2)

  // Pro has no thinking levels, so the press selects it directly.
  await world.bot.handle(readUpdate(press('42', '42', models[1][0].callback_data)))
  assert.deepEqual(world.controller.selections.at(-1), {
    sessionId: world.bot.bindings.get('42'), provider: 'deepseek', model: 'deepseek-pro',
  })

  // Flash offers levels: the press opens that menu and the level is chosen next.
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const efforts = lastKeyboard(world.api)
  assert.equal(efforts.length, 2)
  await world.bot.handle(readUpdate(press('42', '42', efforts[1][0].callback_data)))
  assert.deepEqual(world.controller.selections.at(-1), {
    sessionId: world.bot.bindings.get('42'),
    provider: 'deepseek',
    model: 'deepseek-flash',
    reasoningEffort: 'high',
  })
})

scenario('a stale menu says so instead of selecting anything', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(press('42', '42', 'm:999.1:0')))
  assert.equal(world.controller.selections.length, 0)
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer.params.text), /out of date/)
})

/**
 * A thrown value shaped like the Host `SettingsConflictError` on `dsh-v0.2.3-alpha.2`.
 *
 * @param message - diagnostic text; defaults to the service's usual wording.
 */
function fakeSettingsConflictError (message) {
  const text = message ?? 'settings namespace "llm-deepseek" changed since it was read (expected revision 4, now 5)'
  const err = new Error(text)
  err.name = 'SettingsConflictError'
  err.code = 'SETTINGS_CONFLICT'
  err.expected = 4
  err.actual = 5
  return err
}

/**
 * Settings and LLM stubs for fast-mode scenarios.
 *
 * @param options - overrides for catalog, stored options and mutate behaviour.
 */
function mergeModelOptions (base, user) {
  const ids = new Set([...Object.keys(base), ...Object.keys(user)])
  const merged = {}
  for (const id of ids) {
    merged[id] = { ...(base[id] ?? {}), ...(user[id] ?? {}) }
  }
  return merged
}

async function openFastMenuForFlash (world) {
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
}

function fastProviderWorld (options = {}) {
  let revision = options.revision ?? 4
  let baseModelOptions = structuredClone(options.baseModelOptions ?? {
    'deepseek-pro': { context: '128k' },
  })
  let userModelOptions = structuredClone(options.userModelOptions ?? options.modelOptions ?? {
    'deepseek-flash': { fast: false, context: '256k' },
  })
  let pinnedMergedModelOptions = null
  const mergedModelOptions = () => mergeModelOptions(baseModelOptions, userModelOptions)
  const valueModelOptions = () => pinnedMergedModelOptions ?? mergedModelOptions()
  const mutateCalls = []
  const settings = {
    describe: () => [{
      ns: 'llm-deepseek',
      revision,
      value: {
        liveCatalog: [
          {
            id: 'deepseek-flash',
            hasFast: true,
            contextTiers: ['200k', '1m'],
          },
          { id: 'deepseek-pro', hasFast: false },
        ],
        context: '200k',
        modelOptions: valueModelOptions(),
        apiKey: 'must-not-appear-in-replies',
      },
      user: { modelOptions: structuredClone(userModelOptions) },
      base: { modelOptions: structuredClone(baseModelOptions) },
    }],
    async mutate (ns, ops, expectedRevision) {
      mutateCalls.push({ ns, ops, expectedRevision })
      const hook = options.onMutate?.(mutateCalls.length, ops, expectedRevision)
      if (hook instanceof Error) throw hook
      if (hook === 'conflict') throw fakeSettingsConflictError()
      const op = ops[0]
      if (op.op === 'set' && op.path.at(-1) === 'modelOptions') userModelOptions = structuredClone(op.value)
      if (op.op === 'unset' && op.path.at(-1) === 'modelOptions') userModelOptions = {}
      revision += 1
      if (options.pinMergedAfterMutate !== undefined) {
        pinnedMergedModelOptions = structuredClone(options.pinMergedAfterMutate)
      }
    },
  }
  const llm = {
    listConfigurableProviders: () => [{
      provider: 'deepseek',
      displayName: 'DeepSeek',
      settingsNs: 'llm-deepseek',
      settingsPath: [],
    }],
  }
  const {
    services: extraServices = {},
    onMutate: _onMutate,
    pinMergedAfterMutate: _pin,
    revision: _revision,
    baseModelOptions: _base,
    userModelOptions: _user,
    modelOptions: _modelOptions,
    ...makeOptions
  } = options
  const world = makeWorld({
    ...makeOptions,
    services: { settings, llm, ...extraServices },
  })
  return { world, mutateCalls, readUserModelOptions: () => userModelOptions }
}

scenario('fast mode callbacks use kind f and stay within the platform byte limit', async () => {
  const reserved = new Set(['x', 'd', 'g', 'n', 'f'])
  assert.equal(reserved.size, 5)
  const menuId = 'menu.1'
  const view = renderFastMenu({
    entry: { provider: 'deepseek', model: { id: 'deepseek-flash', name: 'Flash' } },
    on: false,
    menuId,
    messages: botMessages('en'),
  })
  assertCallbacksFit(view.markup.inline_keyboard)
  for (const row of view.markup.inline_keyboard) {
    for (const key of row) {
      assert.match(key.callback_data, /^f:/)
      assert.notEqual(key.callback_data.split(':')[0], 'x')
      assert.notEqual(key.callback_data.split(':')[0], 'd')
      assert.notEqual(key.callback_data.split(':')[0], 'g')
      assert.notEqual(key.callback_data.split(':')[0], 'n')
    }
  }
})

scenario('the fast step repeats the model-set confirmation before On and Off', async () => {
  const { world } = fastProviderWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[1][0].callback_data)))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Thinking level set: Flash · High/)
  assert.match(text, /Fast:/)
})

scenario('after model and effort, fast mode can be turned on through provider settings only', async () => {
  const { world, mutateCalls, readUserModelOptions } = fastProviderWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const fast = lastKeyboard(world.api)[0]
  assert.match(fast[0].callback_data, /^f:/)
  await world.bot.handle(readUpdate(press('42', '42', fast[1].callback_data)))
  assert.equal(mutateCalls.length, 1)
  assert.equal(mutateCalls[0].ns, 'llm-deepseek')
  assert.equal(mutateCalls[0].ops.length, 1)
  assert.equal(mutateCalls[0].ops[0].op, 'set')
  assert.deepEqual(mutateCalls[0].ops[0].path, ['modelOptions'])
  assert.deepEqual(mutateCalls[0].ops[0].value, {
    'deepseek-flash': { fast: true, context: '256k' },
  })
  assert.equal(mutateCalls[0].ops[0].value['deepseek-pro'], undefined)
  assert.deepEqual(readUserModelOptions()['deepseek-flash'].context, '256k')
  assertDismissed(world.api, 55, /Fast mode on for: Flash$/, 'deleted')
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'Fast mode on for: Flash',
  )
  const surfaced = JSON.stringify(world.api.map((call) => call.params)) + world.warnings.join('\n')
  assert.equal(surfaced.includes('apiKey'), false, 'apiKey does not leave the provider settings')
  assert.equal(surfaced.includes('must-not-appear'), false, 'the stored secret does not leave the provider settings')
})

scenario('fast mode mutate carries only the user-layer modelOptions, not base-only models', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: { 'deepseek-flash': { fast: false } },
    baseModelOptions: {
      'deepseek-flash': { context: '256k' },
      'deepseek-pro': { context: '128k' },
    },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.deepEqual(mutateCalls[0].ops[0].value, { 'deepseek-flash': { fast: true } })
})

scenario('base fast on and no user override writes explicit fast off when turned off', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: {},
    baseModelOptions: {
      'deepseek-flash': { fast: true },
      'deepseek-pro': { context: '128k' },
    },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const off = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', off.callback_data)))
  assert.deepEqual(mutateCalls[0].ops[0].value, { 'deepseek-flash': { fast: false } })
})

scenario('base fast off or absent writes explicit fast on when turned on', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: {},
    baseModelOptions: { 'deepseek-pro': { context: '128k' } },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.deepEqual(mutateCalls[0].ops[0].value, { 'deepseek-flash': { fast: true } })
})

scenario('turning fast on when base is on and user had fast off clears the user fast override', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: { 'deepseek-flash': { fast: false } },
    baseModelOptions: {
      'deepseek-flash': { fast: true },
      'deepseek-pro': { context: '128k' },
    },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.equal(mutateCalls[0].ops[0].op, 'unset')
  assert.deepEqual(mutateCalls[0].ops[0].path, ['modelOptions'])
})

scenario('fast toggles leave other user fields and models untouched', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: {
      'deepseek-flash': { fast: false, context: '256k' },
      'deepseek-pro': { context: '512k' },
    },
    baseModelOptions: {
      'deepseek-flash': { fast: true },
      'deepseek-pro': { context: '128k' },
    },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const off = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', off.callback_data)))
  assert.deepEqual(mutateCalls[0].ops[0].value, {
    'deepseek-flash': { fast: false, context: '256k' },
    'deepseek-pro': { context: '512k' },
  })
})

scenario('fast success reply follows the merged value after mutate, not only the button', async () => {
  const { world } = fastProviderWorld({
    userModelOptions: {},
    baseModelOptions: { 'deepseek-flash': { fast: true } },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const off = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', off.callback_data)))
  assertDismissed(world.api, 55, /Fast mode off for: Flash$/, 'deleted')
})

scenario('fast replies with unchanged when merged value does not match the request', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: {},
    baseModelOptions: { 'deepseek-flash': { fast: true } },
    pinMergedAfterMutate: { 'deepseek-flash': { fast: true } },
  })
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  const off = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', off.callback_data)))
  assert.equal(mutateCalls.length, 1)
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer.params.text), /Fast mode did not change: currently on for: Flash$/)
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1).params.text
  assert.match(edited, /Fast:/)
  assert.doesNotMatch(edited, /Fast mode (on|off) for: Flash$/)
})

scenario('a second press on the same fast menu is stale and does not write again', async () => {
  const { world, mutateCalls } = fastProviderWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const data = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1')).callback_data
  await world.bot.handle(readUpdate(press('42', '42', data)))
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.equal(mutateCalls.length, 1)
  const answers = world.api.filter((call) => call.method === 'answerCallbackQuery').slice(-2)
  assert.match(String(answers[1].params.text), /out of date/)
})

scenario('turning fast off removes an empty model record and can unset the whole map', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    userModelOptions: { 'deepseek-flash': { fast: true } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const off = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', off.callback_data)))
  assert.equal(mutateCalls.length, 1)
  assert.equal(mutateCalls[0].ops[0].op, 'unset')
  assert.deepEqual(mutateCalls[0].ops[0].path, ['modelOptions'])
})

scenario('a revision conflict is retried once and can succeed on the second attempt', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    onMutate (attempt) {
      if (attempt === 1) return fakeSettingsConflictError()
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.equal(mutateCalls.length, 2)
  assert.equal(mutateCalls[0].ops[0].op, 'set')
  assert.equal(mutateCalls[1].ops[0].op, 'set')
})

scenario('a revision conflict retries once, then writes nothing after a second failure', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    onMutate (attempt) {
      if (attempt <= 2) return fakeSettingsConflictError()
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.equal(mutateCalls.length, 2)
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer.params.text), /provider settings changed or are busy/)
  assert.match(String(answer.params.text), /changed since it was read \(expected revision/)
})

scenario('a settings conflict is retried by code even when the message names no revision', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    onMutate (attempt) {
      if (attempt === 1) return fakeSettingsConflictError('stale writer')
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.equal(mutateCalls.length, 2)
})

scenario('an unrelated error whose message mentions conflict is not retried', async () => {
  const { world, mutateCalls } = fastProviderWorld({
    onMutate () {
      return new Error('deployment conflict: two bots claimed the same name')
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.equal(mutateCalls.length, 1)
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer.params.text), /Could not change fast mode/)
  assert.match(String(answer.params.text), /deployment conflict/)
  assert.doesNotMatch(String(answer.params.text), /provider settings changed or are busy/)
})

scenario('a model without fast skips the extra step', async () => {
  const { world, mutateCalls } = fastProviderWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[1][0].callback_data)))
  assert.equal(mutateCalls.length, 0)
  assertDismissed(world.api, 55, /Model set: Pro$/, 'deleted')
  const modelLine = world.api.filter((call) => call.method === 'editMessageText')
    .map((call) => String(call.params.text ?? ''))
    .find((text) => /Model set: Pro$/.test(text))
  if (modelLine !== undefined) assert.doesNotMatch(modelLine, /Fast/)
})

scenario('a stale, foreign or disallowed fast menu does not call mutate', async () => {
  const { world, mutateCalls } = fastProviderWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const data = lastKeyboard(world.api)[0][1].callback_data
  const menuId = data.split(':')[1]
  world.bot.menus.byId.get(menuId).at = Date.now() - MENU_TTL_MS - 1
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.equal(mutateCalls.length, 0)

  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  const fresh = lastKeyboard(world.api)[0][1].callback_data
  await world.bot.handle(readUpdate(press('77', '77', fresh)))
  assert.equal(mutateCalls.length, 0)

  await world.bot.handle(readUpdate(press('42', '99', fresh)))
  assert.equal(mutateCalls.length, 0)
})

scenario('/status reports the chat, and /stop cancels a running turn', async () => {
  const world = makeWorld({ projectionValues: { workingDirectory: `${homedir()}/projects/demo` } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  world.controller.runState = { cursor: 2, active: true, running: true, queue: ['one'], pendingInput: [] }
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  const status = sentTexts(world.api).at(-1)
  assert.match(status, /Alpha chat/)
  assert.match(status, /Workspace: ~\/projects\/demo/)
  assert.match(status, /deepseek-flash/)
  assert.match(status, /A turn is running/)
  assert.match(status, /Queued messages: 1/)

  await world.bot.handle(readUpdate(message('42', '42', '/stop')))
  assert.deepEqual(world.controller.cancels, [{ sessionId: 's1' }])
  assert.match(sentTexts(world.api).at(-1), /Stopping/)
})

scenario('/stop with nothing running is a sentence, not a cancel', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  await world.bot.handle(readUpdate(message('42', '42', '/stop')))
  assert.equal(world.controller.cancels.length, 0)
  assert.match(sentTexts(world.api).at(-1), /Nothing is running/)
})

scenario('an approval is offered in the bound chat and answered once', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))

  const request = {
    agent: { session: { id: 's1' } },
    toolName: 'shell',
    reason: 'writes a file',
    displayReason: { en: 'Write a file', ru: 'Записать файл' },
    signal: new AbortController().signal,
  }
  const pending = world.listeners.get('approval/request')(request, async () => 'unavailable')
  await flush()
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Approval needed/)
  assert.match(text, /shell/)
  assert.match(text, /Write a file/)

  const rows = lastKeyboard(world.api)
  await world.bot.handle(readUpdate(press('42', '42', rows[0][0].callback_data)))
  assert.equal(await pending, 'allowed-once')
  assert.match(sentTexts(world.api).at(-1), /Approval needed[\s\S]*Answered/)
  // Dropping the buttons is part of answering: an edit the Bot API refuses
  // leaves the user looking at a question that was already answered.
  const replacement = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  assert.deepEqual(replacement.params.reply_markup, { inline_keyboard: [] })
  assert.deepEqual(world.warnings, [])
})

scenario('a rejected approval and an aborted one both settle', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))

  const rejected = world.listeners.get('approval/request')({
    agent: { session: { id: 's1' } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => 'unavailable')
  await flush()
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[1][0].callback_data)))
  assert.equal(await rejected, 'rejected')

  const control = new AbortController()
  const aborted = world.listeners.get('approval/request')({
    agent: { session: { id: 's1' } },
    toolName: 'shell',
    signal: control.signal,
  }, async () => 'unavailable')
  await flush()
  control.abort()
  assert.equal(await aborted, 'cancelled')
})

scenario('an approval for an unbound Session goes to the owner chat', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  // No `/chats` first: nothing is bound, which is the case a Session started on
  // the desktop window is in. The owner's chats are the allowlist, and the card
  // names the Session that is waiting so the answer is not a guess.
  const pending = world.listeners.get('approval/request')({
    agent: { session: { id: 'session-abcdef12-0000-4000-8000-000000000000' } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => 'unavailable')
  await flush()
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Approval needed/)
  assert.match(text, /Chat: Alpha chat/)
  assert.match(text, /shell/)
  const rows = lastKeyboard(world.api)
  await world.bot.handle(readUpdate(press('42', '42', rows[0][0].callback_data)))
  assert.equal(await pending, 'allowed-once')
})

scenario('a prompt for a subagent is left to the other front ends', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  let reached = 0
  const outcome = await world.listeners.get('approval/request')({
    agent: { session: { id: 'sub-1', header: { origin: 'subagent' } } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => { reached += 1; return 'unavailable' })
  assert.equal(outcome, 'unavailable')
  assert.equal(reached, 1, 'a step inside a parent turn is not asked twice')
})

scenario('a question for an unbound Session goes to the owner chat', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  const pending = world.listeners.get('user-questions/request')({
    agent: { session: { id: 'session-ffffffff-0000-4000-8000-000000000000' } },
    questions: [{ id: 'q5', question: 'Which file?', options: [{ label: 'a.txt' }, { label: 'b.txt' }] }],
    signal: new AbortController().signal,
  }, async () => { throw new Error('no other answerer') })
  await flush()
  assert.match(sentTexts(world.api).at(-1), /Which file\?/)
  assert.match(sentTexts(world.api).at(-1), /Chat: Alpha chat/)
  const rows = lastKeyboard(world.api)
  await world.bot.handle(readUpdate(press('42', '42', rows[1][0].callback_data)))
  assert.deepEqual(await pending, { answers: [{ id: 'q5', selected: ['b.txt'] }] })
})

scenario('with no allowlisted account a prompt stays with the other front ends', async () => {
  const world = makeWorld({ users: [] })
  world.bot.start()
  await flush()
  let reached = 0
  const outcome = await world.listeners.get('approval/request')({
    agent: { session: { id: 'nobody' } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => { reached += 1; return 'unavailable' })
  assert.equal(outcome, 'unavailable')
  assert.equal(reached, 1, 'nobody to ask means the desktop window answers')
  assert.equal(world.api.some((call) => String(call.params?.text ?? '').includes('Approval needed')), false)
})

scenario('a question is answered by pressing an option', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))

  const pending = world.listeners.get('user-questions/request')({
    agent: { session: { id: 's1' } },
    questions: [{
      id: 'q1',
      header: 'Pick one',
      question: 'Which file?',
      options: [{ label: 'a.txt' }, { label: 'b.txt' }],
    }],
    signal: new AbortController().signal,
  }, async () => { throw new Error('no other answerer') })
  await flush()
  assert.match(sentTexts(world.api).at(-1), /Which file\?/)
  const rows = lastKeyboard(world.api)
  await world.bot.handle(readUpdate(press('42', '42', rows[1][0].callback_data)))
  assert.deepEqual(await pending, { answers: [{ id: 'q1', selected: ['b.txt'] }] })
})

scenario('a multi-select question is answered by typing', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))

  const pending = world.listeners.get('user-questions/request')({
    agent: { session: { id: 's1' } },
    questions: [{
      id: 'q2',
      question: 'Which ones?',
      multiSelect: true,
      options: [{ label: 'x' }, { label: 'y' }],
    }],
    signal: new AbortController().signal,
  }, async () => { throw new Error('no other answerer') })
  await flush()
  assert.match(sentTexts(world.api).at(-1), /Type your answer/)
  await world.bot.handle(readUpdate(message('42', '42', 'x, y')))
  assert.deepEqual(await pending, { answers: [{ id: 'q2', selected: ['x', 'y'] }] })
  assert.equal(world.controller.prompts.length, 0, 'the reply is an answer, not a prompt')
})

scenario('a late question answer goes through the projection', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))

  const control = new AbortController()
  const pending = world.listeners.get('user-questions/request')({
    agent: { session: { id: 's1' } },
    questions: [{ id: 'q3', question: 'Which?', options: [{ label: 'one' }] }],
    wait: { callId: 'call-9' },
    signal: control.signal,
  }, async () => { throw new Error('no other answerer') })
  await flush()
  const rows = lastKeyboard(world.api)
  // The ask window closes while the buttons stay live.
  control.abort()
  await assert.rejects(pending)
  await world.bot.handle(readUpdate(press('42', '42', rows[0][0].callback_data)))
  assert.equal(world.questions.answers.length, 1)
  assert.equal(world.questions.answers[0].callId, 'call-9')
  assert.deepEqual(world.questions.answers[0].answer, { answers: [{ id: 'q3', selected: ['one'] }] })
})

scenario('a bot without a token drops its messages and says why', async () => {
  const world = makeWorld({ token: '' })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.equal(world.api.length, 0)
  assert.match(world.warnings.join('\n'), /no bot token is configured/)
})

scenario('the token never appears in anything the bot sends', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', 'hello')))
  await flush()
  const secret = TOKEN.slice(TOKEN.indexOf(':') + 1)
  for (const call of world.api) {
    assert.equal(JSON.stringify(call.params ?? {}).includes(secret), false, `${call.method} must not carry the token`)
  }
  for (const line of world.warnings) {
    assert.equal(line.includes(secret), false, 'a warning must not carry the token')
  }
})

scenario('a revoked allowlist silences a running turn', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  const session = { id: sessionId }

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, session, 'tg-revoked')
  await flush()
  // The binding survives an allowlist edit, so the turn asks again before it
  // says anything else: removing the account must stop the next message.
  const before = world.api.length
  world.users.length = 0
  world.listeners.get('agent/assistant-stream')({
    agent: { session: { id: sessionId } },
    frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: 'secrets of the workspace' } },
  })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Here is the plan.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const after = world.api.slice(before)
  assert.deepEqual(after, [], 'nothing reaches a chat that lost its access')
})

scenario('a revoked allowlist is not offered approvals or questions', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  world.users.length = 0

  let approvalChain = 0
  const outcome = await world.listeners.get('approval/request')({
    agent: { session: { id: 's1' } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => { approvalChain += 1; return 'unavailable' })
  assert.equal(outcome, 'unavailable', 'the other front ends answer instead')
  assert.equal(approvalChain, 1)
  assert.equal(world.api.some((call) => String(call.params?.text ?? '').includes('Approval needed')), false)

  let questionChain = 0
  const answers = await world.listeners.get('user-questions/request')({
    agent: { session: { id: 's1' } },
    questions: [{ id: 'q9', question: 'Which file?', options: [{ label: 'a.txt' }] }],
    signal: new AbortController().signal,
  }, async () => { questionChain += 1; return { answers: [] } })
  assert.deepEqual(answers, { answers: [] })
  assert.equal(questionChain, 1)
  assert.equal(world.api.some((call) => String(call.params?.text ?? '').includes('Which file?')), false)
})

scenario('the mirror stays silent until the switch is on', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const session = { id: world.bot.bindings.get('42') }

  const before = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: 'm1',
      content: [{ type: 'text', text: 'Typed on the laptop.' }],
      source: { kind: 'user', rpcId: 'browser-1' },
    },
  })
  await flush()
  assert.equal(world.api.length, before, 'nothing is sent while the switch is off')

  // The answer follows the same switch. A turn typed in the window — prompt,
  // draft and outcome — stays there. A prompt typed in this chat is answered.
  const quiet = world.api.length
  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('agent/assistant-stream')({
    agent: { session },
    frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: 'thinking on the laptop' } },
  })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'from the window' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.equal(world.api.length, quiet, 'a desktop turn is not copied while the switch is off')

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, session, 'tg-live')
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'answered in the chat' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const own = world.api.slice(quiet).filter((call) => call.method === 'sendRichMessage')
  assert.equal(own.length, 1, 'a prompt typed in Telegram is still answered')
  assert.equal(bodyOf(own[0].params.rich_message.markdown), 'answered in the chat')

  // The same when the prompt is logged before the turn opens.
  const earlyAt = world.api.length
  claimOwnPrompt(world, session, 'tg-early')
  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'answered after the prompt' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const early = world.api.slice(earlyAt).filter((call) => call.method === 'sendRichMessage')
  assert.equal(early.length, 1, 'a prompt logged before its turn is still answered')
  assert.equal(bodyOf(early[0].params.rich_message.markdown), 'answered after the prompt')

  // A switch that cannot be read is a switch that is off: a broken grant must not
  // turn a silent card into a chat that repeats everything. The chat's own prompt
  // is not that copy, so its answer still leaves.
  world.echo.on = true
  const broken = makeWorld({ echo: true, echoThrow: true })
  broken.bot.start()
  await flush()
  await broken.bot.handle(readUpdate(message('42', '42', '/new')))
  const brokenSession = { id: broken.bot.bindings.get('42') }
  const sentBefore = broken.api.length
  broken.listeners.get('session/event')(brokenSession, {
    type: 'user/message',
    data: { id: 'm2', content: [{ type: 'text', text: 'quiet' }], source: { kind: 'user', rpcId: 'browser-2' } },
  })
  broken.listeners.get('session/event')(brokenSession, { type: 'turn/start', data: {} })
  broken.listeners.get('session/event')(brokenSession, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'should stay on the laptop' }] } },
  })
  broken.listeners.get('session/event')(brokenSession, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.equal(broken.api.length, sentBefore, 'an unreadable switch mirrors nothing')

  broken.listeners.get('session/event')(brokenSession, { type: 'turn/start', data: {} })
  claimOwnPrompt(broken, brokenSession, 'tg-broken')
  broken.listeners.get('session/event')(brokenSession, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'still answered' }] } },
  })
  broken.listeners.get('session/event')(brokenSession, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const brokenOwn = broken.api.slice(sentBefore).filter((call) => call.method === 'sendRichMessage')
  assert.equal(brokenOwn.length, 1, 'an unreadable switch still answers a Telegram prompt')
  assert.equal(bodyOf(brokenOwn[0].params.rich_message.markdown), 'still answered')
})

scenario('a mirrored message quotes the prompt and names its attachments', async () => {
  const world = makeWorld({ echo: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const session = { id: world.bot.bindings.get('42') }

  const mark = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: 'm1',
      content: [{ type: 'text', text: 'Please look at the log.' }],
      source: { kind: 'user', rpcId: 'browser-1' },
    },
  })
  await flush()
  const mirrored = world.api.slice(mark).filter((call) => call.method === 'sendRichMessage')
  assert.equal(mirrored.length, 1, 'one message for one prompt')
  assert.equal(bodyOf(mirrored[0].params.rich_message.markdown), 'Your message:\nPlease look at the log.')
  // A mirrored prompt is a prompt, not an answer, and the header says which.
  assert.match(headerOf(mirrored[0].params.rich_message.markdown), /🔵 prompt/)

  // A prompt nobody typed is not echoed: injected context, a goal continuation
  // round and a plan-mode note are user-role messages with their own source.
  const quiet = world.api.length
  for (const kind of ['runtime-context', 'goal', 'plan-mode', 'skill-invocation']) {
    world.listeners.get('session/event')(session, {
      type: 'user/message',
      data: { id: `x-${kind}`, content: [{ type: 'text', text: 'not mine' }], source: { kind } },
    })
  }
  await flush()
  assert.equal(world.api.length, quiet, "only a message a person typed is mirrored")

  // An attachment has no prose of its own, so the note is the whole body.
  const files = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: 'm2',
      content: [{ type: 'file', attachment: { attachmentId: 'a1', name: 'report.pdf', bytes: 12 } }],
      source: { kind: 'user', rpcId: 'browser-3' },
    },
  })
  await flush()
  const noted = world.api.slice(files).filter((call) => call.method === 'sendRichMessage')
  assert.equal(noted.length, 1)
  assert.equal(bodyOf(noted[0].params.rich_message.markdown), 'Your message:\nFile: report.pdf')

  // The bot's own prompt is already in this chat; echoing it back would put it
  // there twice, so the id it submitted is recognised.
  await world.bot.handle(readUpdate(message('42', '42', 'sent from Telegram')))
  const own = world.controller.prompts.at(-1).requestId
  const before = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: { id: 'm3', content: [{ type: 'text', text: 'sent from Telegram' }], source: { kind: 'user', rpcId: own } },
  })
  await flush()
  assert.equal(world.api.length, before, "the chat own prompt is not mirrored back")
})

scenario('a message header is one ordinary line', () => {
  const messages = botMessages('ru')
  const shown = headerBlock({
    kind: 'answer',
    workspace: '/home/user/dsh-mobile-access',
    model: { id: 'grok-4.7', provider: 'cursor' },
    contextWindow: 500000,
    reasoning: { offered: true, effort: 'high', effortName: 'high' },
    fast: { offered: true, on: true },
  }, messages)
  assert.equal(
    shown.plain,
    '🟢 ответ • dsh-mobile-access • cursor • grok-4.7 • 500k • high • fast',
  )
  assert.equal(shown.markdown, shown.plain, 'a plain fact needs no escape')
  // Fast mode that is simply off is left off the line. A token with a Markdown
  // marker is escaped only in the rich rendering.
  const quiet = headerBlock({
    kind: 'prompt',
    workspace: '~/projects/demo',
    model: { id: 'a_b', provider: 'deepseek' },
    contextWindow: 200000,
    reasoning: { offered: true, off: true, effort: 'off' },
    fast: { offered: true, on: false },
  }, messages)
  assert.equal(quiet.plain, '🔵 запрос • demo • deepseek • a_b • 200k • выключено')
  assert.equal(quiet.markdown, '🔵 запрос • demo • deepseek • a\\_b • 200k • выключено')

  // A model with no fast switch, and a switch nobody could read, are the same
  // caption as an off one: the line names fast only while it is on. The status
  // line is where "not offered" and "unknown" still differ.
  const captionOf = (fast) => headerBlock({
    kind: 'prompt',
    workspace: '~/projects/demo',
    model: { id: 'a_b', provider: 'deepseek' },
    contextWindow: 200000,
    reasoning: { offered: true, off: true, effort: 'off' },
    fast,
  }, messages).plain
  assert.equal(captionOf({ offered: false }), quiet.plain, 'a model without fast adds no word')
  assert.equal(captionOf(undefined), quiet.plain, 'an unreadable switch adds no word either')
  assert.equal(captionOf(null), quiet.plain)
  assert.equal(
    captionOf({ offered: true, on: true }),
    '🔵 запрос • demo • deepseek • a_b • 200k • выключено • fast',
    'and the word is still there when fast mode is on',
  )
})

scenario('a mirrored prompt and its answer share one ordinary caption', async () => {
  // A phone shows one chat and nothing else, so each mirrored message repeats the
  // window's status bar as one line of ordinary text. The prompt and the answer
  // differ by the word and the colour mark, not by a heading or a highlight.
  const world = makeWorld({
    echo: true,
    projectionValues: {
      workingDirectory: `${homedir()}/projects/demo`,
      contextPressure: { contextWindow: 200000 },
    },
    services: {
      llm: {
        listConfigurableProviders: () => [
          { provider: 'deepseek', displayName: 'DeepSeek', settingsNs: 'llm-deepseek', settingsPath: [] },
        ],
      },
      settings: {
        describe: () => [{
          ns: 'llm-deepseek',
          value: {
            liveCatalog: [{ id: 'deepseek-flash', hasFast: true }],
            modelOptions: { 'deepseek-flash': { fast: true } },
          },
        }],
      },
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const session = { id: world.bot.bindings.get('42') }

  const mark = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: { id: 'm1', content: [{ type: 'text', text: 'check the log' }], source: { kind: 'user', rpcId: 'browser-1' } },
  })
  await flush()
  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'It restarted at 09:12.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()

  const sent = world.api.slice(mark)
    .filter((call) => call.method === 'sendRichMessage')
    .map((call) => call.params.rich_message.markdown)
  assert.equal(sent.length, 2, 'the prompt and the answer, one message each')
  const [prompt, answer] = sent

  const caption = 'demo • deepseek • deepseek-flash • 200k • Low • fast'
  assert.equal(headerOf(prompt), `🔵 prompt • ${caption}`)
  assert.equal(headerOf(answer), `🟢 answer • ${caption}`)
  assert.equal(prompt.includes('\n> '), false, 'the caption is not a quote')
  assert.equal(answer.includes('## '), false, 'the caption is not a heading')
  assert.equal(bodyOf(prompt), 'Your message:\ncheck the log')
  assert.equal(bodyOf(answer), 'It restarted at 09:12.')
  assert.equal(/\u{1F7E2}/u.test(prompt), false, 'an answer mark never appears on a prompt')
  assert.equal(/\u{1F535}/u.test(answer), false, 'a prompt mark never appears on an answer')
})

scenario('a muted chat mirrors nothing, but the prompt typed there is still answered', async () => {
  const world = makeWorld({ echo: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  const session = { id: sessionId }
  world.muted.add(sessionId)

  // A desktop turn while the mirror is on: the chat is muted, so nothing leaves
  // — no prompt copy, no typing indicator, no draft, no answer.
  const quiet = world.api.length
  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: 'm1',
      content: [{ type: 'text', text: 'typed on the desktop' }],
      source: { kind: 'user', rpcId: 'browser-1' },
    },
  })
  world.listeners.get('agent/assistant-stream')({
    agent: { session: { id: sessionId } },
    frame: { type: 'chunk', chunk: { type: 'reasoning-delta', text: 'thinking quietly' } },
  })
  await flush()
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Muted answer.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.deepEqual(
    world.api.slice(quiet).map((call) => call.method),
    [],
    'a muted chat sends nothing to Telegram: no mirror, no typing, no answer',
  )

  // Muting silences notifications, not a reply: a prompt typed in this chat is
  // answered here, because the operator is waiting in this chat.
  await world.bot.handle(readUpdate(message('42', '42', 'is it done?')))
  const own = world.controller.prompts.at(-1).requestId
  const answered = world.api.length
  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  claimOwnPrompt(world, session, own)
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Yes, done.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const answers = world.api.slice(answered)
    .filter((call) => call.method === 'sendRichMessage')
    .map((call) => bodyOf(call.params.rich_message.markdown))
  assert.ok(answers.includes('Yes, done.'), 'the answer to the chat own prompt still arrives')

  // An unbound Session is announced to every allowlisted chat; a mute silences
  // that announcement too.
  world.muted.add('unbound-muted')
  const announced = world.api.length
  world.listeners.get('session/event')({ id: 'unbound-muted' }, {
    type: 'user/message',
    data: {
      id: 'u1',
      content: [{ type: 'text', text: 'from another session' }],
      source: { kind: 'user', rpcId: 'browser-9' },
    },
  })
  await flush()
  assert.equal(world.api.length, announced, 'a muted unbound Session announces nothing')
})

scenario('a mute list that cannot be read keeps the mirror working', async () => {
  // The list is a courtesy: a broken record must not silence a bot the operator
  // is using, exactly as the Host's own push path fails open.
  const world = makeWorld({ echo: true, mutedThrow: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const session = { id: world.bot.bindings.get('42') }
  const mark = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: 'm1',
      content: [{ type: 'text', text: 'still mirrored' }],
      source: { kind: 'user', rpcId: 'browser-2' },
    },
  })
  await flush()
  assert.ok(
    world.api.slice(mark).filter((call) => call.method === 'sendRichMessage').length >= 1,
    'a broken mute record does not silence the mirror',
  )
})

scenario('a header says unknown rather than guessing, and follows the chat language', async () => {
  // A Host without the LLM registry, no measured window and no workspace
  // projection: nothing here may be invented, and nothing may throw.
  const world = makeWorld({ echo: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new', {
    from: { id: 42, language_code: 'ru' },
  })))
  const session = { id: world.bot.bindings.get('42') }

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Готово.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()

  const rich = world.api.filter((call) => call.method === 'sendRichMessage').at(-1)
  const header = headerOf(rich.params.rich_message.markdown)
  // No workspace and no measured window: those facts are missing and say so.
  // Fast mode is the one fact that is left out instead, because a model that has
  // no such switch must not be captioned with it — the same line the /status card
  // uses still spells the state out.
  assert.equal(
    header,
    '🟢 ответ • неизвестно • deepseek • deepseek-flash • неизвестно • Low',
  )
})

scenario('a mirrored turn sends its final answer only', async () => {
  const world = makeWorld({ echo: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const session = { id: world.bot.bindings.get('42') }

  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Let me check the files.' }] } },
  })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'tool-call', id: 'c1', name: 'shell', arguments: '{}' }] } },
  })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'The log shows a restart at 09:12.' }] } },
  })
  const mark = world.api.length
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()

  const answers = world.api.slice(mark)
    .filter((call) => call.method === 'sendRichMessage' || call.method === 'sendMessage')
    .map((call) => call.params.rich_message?.markdown ?? call.params.text)
  assert.deepEqual(answers.map(bodyOf), ['The log shows a restart at 09:12.'], 'one answer, and it is the last one')
  assert.match(headerOf(answers[0]), /🟢 answer/, 'the answer is the one that carries a header')
})

scenario('an unbound Session is mirrored to every allowlisted account', async () => {
  const world = makeWorld({ echo: true, users: ['42', '77'] })
  world.bot.start()
  await flush()

  const session = { id: 'somebody-else' }
  const mark = world.api.length
  world.listeners.get('session/event')(session, {
    type: 'user/message',
    data: {
      id: 'm1',
      content: [{ type: 'text', text: 'From the desktop.' }],
      source: { kind: 'user', rpcId: 'browser-1' },
    },
  })
  world.listeners.get('session/event')(session, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Working.' }] } },
  })
  world.listeners.get('session/event')(session, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Done on the desktop.' }] } },
  })
  world.listeners.get('session/event')(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()

  for (const chatId of ['42', '77']) {
    const bodies = richBodies(world.api.slice(mark), chatId)
    assert.deepEqual(
      bodies.map(bodyOf),
      ['Your message:\nFrom the desktop.', 'Done on the desktop.'],
      `chat ${chatId} receives the prompt and the final answer`,
    )
    assert.match(headerOf(bodies[0]), /🔵 prompt/, 'the prompt carries its header')
    assert.match(headerOf(bodies[1]), /🟢 answer/, 'the answer carries its header')
  }

  // A subagent's turn is a step of its parent. The parent is what the owner follows.
  const quiet = world.api.length
  const sub = { id: 'sub-1', header: { origin: 'subagent' } }
  world.listeners.get('session/event')(sub, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(sub, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'internal' }] } },
  })
  world.listeners.get('session/event')(sub, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.equal(world.api.length, quiet, 'a subagent turn is not mirrored')

  // Binding still wins: that Session reports to its own chat and not to the other account.
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const bound = { id: world.bot.bindings.get('42') }
  const boundMark = world.api.length
  world.listeners.get('session/event')(bound, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')(bound, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Only in the bound chat.' }] } },
  })
  world.listeners.get('session/event')(bound, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  const boundSent = world.api.slice(boundMark)
    .filter((call) => call.method === 'sendRichMessage' || call.method === 'sendMessage')
  assert.deepEqual(boundSent.map((call) => String(call.params.chat_id)), ['42'])
  assert.equal(bodyOf(boundSent[0].params.rich_message?.markdown ?? boundSent[0].params.text), 'Only in the bound chat.')
})

scenario('an approval for an unbound Session reaches every allowlisted account', async () => {
  const world = makeWorld({ users: ['42', '77'] })
  world.bot.start()
  await flush()
  const pending = world.listeners.get('approval/request')({
    agent: { session: { id: 'session-abcdef12-0000-4000-8000-000000000000' } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => 'unavailable')
  await flush()
  const asks = world.api.filter((call) => call.method === 'sendMessage'
    && String(call.params.text ?? '').includes('Approval needed'))
  assert.deepEqual(asks.map((call) => String(call.params.chat_id)), ['42', '77'])
  for (const call of asks) assert.match(call.params.text, /Chat: Alpha chat/)
  const data = asks[1].params.reply_markup.inline_keyboard[0][0].callback_data
  await world.bot.handle(readUpdate(press('77', '77', data)))
  assert.equal(await pending, 'allowed-once')
  const edits = world.api.filter((call) => call.method === 'editMessageText')
  assert.deepEqual(edits.map((call) => String(call.params.chat_id)).sort(), ['42', '77'])
  assert.equal(edits.every((call) => String(call.params.text).includes('Answered')), true)
})

scenario('a question for an unbound Session reaches every allowlisted account', async () => {
  const world = makeWorld({ users: ['42', '77'] })
  world.bot.start()
  await flush()
  const pending = world.listeners.get('user-questions/request')({
    agent: { session: { id: 'session-ffffffff-0000-4000-8000-000000000000' } },
    questions: [{ id: 'q5', question: 'Which file?', options: [{ label: 'a.txt' }, { label: 'b.txt' }] }],
    signal: new AbortController().signal,
  }, async () => { throw new Error('no other answerer') })
  await flush()
  const asks = world.api.filter((call) => call.method === 'sendMessage'
    && String(call.params.text ?? '').includes('Which file?'))
  assert.deepEqual(asks.map((call) => String(call.params.chat_id)), ['42', '77'])
  const data = asks[1].params.reply_markup.inline_keyboard[1][0].callback_data
  await world.bot.handle(readUpdate(press('77', '77', data)))
  assert.deepEqual(await pending, { answers: [{ id: 'q5', selected: ['b.txt'] }] })
  const edits = world.api.filter((call) => call.method === 'editMessageText')
  assert.deepEqual(edits.map((call) => String(call.params.chat_id)).sort(), ['42', '77'])
})

scenario('a bound chat that lost its access is not replaced by another account', async () => {
  const world = makeWorld({ users: ['42', '77'] })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  world.users.splice(0, world.users.length, '77')

  let reached = 0
  const outcome = await world.listeners.get('approval/request')({
    agent: { session: { id: 's1' } },
    toolName: 'shell',
    signal: new AbortController().signal,
  }, async () => { reached += 1; return 'unavailable' })
  assert.equal(outcome, 'unavailable', 'the other front ends answer instead')
  assert.equal(reached, 1)
  assert.equal(world.api.some((call) => String(call.params?.text ?? '').includes('Approval needed')), false)

  const mark = world.api.length
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')({ id: 's1' }, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'should stay put' }] } },
  })
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.equal(world.api.length, mark, 'a revoked binding is not handed to the other account')
})

scenario('a stored binding is known before Telegram says anything', async () => {
  // A Host restart empties every in-memory map, while the chat bound to a
  // Session lives on disk. The mirror used to learn that binding only from an
  // inbound update, so after a restart each turn of a bound Session was dropped
  // until the operator happened to write to the bot — the answer was worked out
  // and never delivered.
  const world = makeWorld({ echo: true })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' } },
  })
  world.bot.start()
  await flush()

  const mark = world.api.length
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')({ id: 's1' }, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Answered before anyone wrote.' }] } },
  })
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()

  const answers = world.api.slice(mark)
    .filter((call) => call.method === 'sendRichMessage' || call.method === 'sendMessage')
    .map((call) => call.params.rich_message?.markdown ?? call.params.text)
  assert.deepEqual(answers.map(bodyOf), ['Answered before anyone wrote.'], 'the stored binding mirrors its turn')
})

scenario('a failed binding read is retried, and what waited for it still arrives', async () => {
  // The credential store can refuse while the Host is still booting. Caching that
  // failure would leave the bot blind for the life of the process, and the turns
  // logged meanwhile — the very ones a restart interrupts — would be lost.
  const options = { echo: true, recordThrows: { [CHAT_RECORD]: true } }
  const world = makeWorld(options)
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' } },
  })
  world.bot.start()
  await flush()

  const mark = world.api.length
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')({ id: 's1' }, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Answered after the retry.' }] } },
  })
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()
  assert.equal(world.api.length, mark, 'nothing is sent while the bindings are unknown')
  assert.ok(world.warnings.some((line) => line.includes('chat bindings')), 'the refusal is reported')

  // The store answers now: the same read, tried again, sorts the held events.
  options.recordThrows = {}
  await world.bot.loadBindings()
  await flush()

  const answers = world.api.slice(mark)
    .filter((call) => call.method === 'sendRichMessage' || call.method === 'sendMessage')
    .map((call) => call.params.rich_message?.markdown ?? call.params.text)
  assert.deepEqual(answers.map(bodyOf), ['Answered after the retry.'], 'the held turn is mirrored once the map is known')
})

scenario('a restart keeps the language of the chat, so the mirror never switches to English', async () => {
  // A turn started in the desktop window arrives with no update of its own, so the
  // language has to come from the record the bot wrote when the person last spoke
  // to it. This is exactly the message a fresh process sends first.
  const world = makeWorld({ echo: true })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' }, locales: { 42: 'ru' } },
  })
  world.bot.start()
  await flush()

  const mark = world.api.length
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/start', data: {} })
  world.listeners.get('session/event')({ id: 's1' }, {
    type: 'assistant/message',
    data: { message: { content: [{ type: 'text', text: 'Готово.' }] } },
  })
  world.listeners.get('session/event')({ id: 's1' }, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await flush()

  const rich = world.api.slice(mark).filter((call) => call.method === 'sendRichMessage').at(-1)
  assert.ok(rich !== undefined, 'the mirrored turn still arrives')
  assert.match(headerOf(rich.params.rich_message.markdown), /🟢 ответ/, 'the header speaks the stored language')
  assert.equal(bodyOf(rich.params.rich_message.markdown), 'Готово.')
})

scenario('a record written before languages were stored is still readable', async () => {
  // The record on disk today has `chats` and nothing else. Read as corrupt, it
  // would cost every bound chat on the first start after the upgrade.
  const world = makeWorld({ echo: true })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' } },
  })
  world.bot.start()
  await flush()
  assert.equal(world.bot.bindings.get('42'), 's1', 'the binding survives the upgrade')
  assert.equal(world.warnings.some((line) => line.includes('chat bindings')), false, 'and is not reported as corrupt')
})

/**
 * A stand-in for the `appRestart` service. It never restarts a process: it
 * records the request and returns whatever the scenario asked for.
 *
 * @param options.available - what `status().available` reports.
 * @param options.reason - what `status().reason` reports when a restart cannot run.
 * @param options.result - the `{ ok, text }` `restart` resolves, when it does not throw.
 * @param options.fail - an error `restart` throws.
 * @returns the service, with `calls` in the order `restart` was awaited.
 */
function fakeRestart ({ available = true, reason = null, result, fail } = {}) {
  const calls = []
  return {
    calls,
    status () {
      return { available, reason }
    },
    async restart (request) {
      calls.push(request)
      if (fail !== undefined) throw fail
      return result ?? { ok: true, text: 'Restarting the desktop app.' }
    },
  }
}

/**
 * One shared journal of the fakes a restart press talks to.
 *
 * The Bot API stub, the credential write and the restart service append here
 * in the order the runtime awaits them, which is the order the scenario asserts.
 *
 * @param world - a `makeWorld` result.
 * @param restart - the service `fakeRestart` built; it is wrapped, not replaced.
 * @returns `{ order, service }`. `service` is what `ctx.get('appRestart')` should return.
 */
function watchRestart (world, restart) {
  const order = []
  const previousFetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const method = String(url).slice(String(url).lastIndexOf('/') + 1)
    let text = ''
    if (init?.body !== undefined) {
      try {
        text = JSON.parse(String(init.body)).text ?? ''
      } catch {
        text = ''
      }
    }
    if (method === 'answerCallbackQuery' || method === 'sendMessage') {
      order.push(text === '' ? method : `${method}:${text}`)
    }
    return previousFetch(url, init)
  }
  const credentials = world.bot.ctx.credentials
  const modify = credentials.modifyRecord.bind(credentials)
  credentials.modifyRecord = async (key, mutate) => {
    const written = await modify(key, mutate)
    if (key === RESTART_NOTICE_RECORD) order.push('pendingNotice')
    return written
  }
  return {
    order,
    service: {
      status () {
        return restart.status()
      },
      async restart (request) {
        order.push('restart')
        return restart.restart(request)
      },
    },
  }
}

/** The callback payload of the restart button on the latest menu. */
function restartButton (api) {
  const rows = lastKeyboard(api)
  const button = rows?.flat().find((entry) => String(entry.callback_data).startsWith('x:'))
  return button?.callback_data
}

scenario('the command menu omits /restart until a restart can run, and an unchanged set is not published again', async () => {
  const absent = makeWorld()
  absent.bot.start()
  await flush()
  const without = absent.api.filter((call) => call.method === 'setMyCommands')
  assert.equal(without.length, 2)
  for (const call of without) {
    assert.equal(call.params.commands.some((entry) => entry.command === 'restart'), false)
  }
  await absent.bot.handle(readUpdate(message('42', '42', '/help')))
  assert.equal(absent.api.filter((call) => call.method === 'setMyCommands').length, 2,
    'the same set is not published again')
  assert.equal(sentTexts(absent.api).at(-1).includes('/restart'), false, '/help does not advertise a missing command')

  const service = fakeRestart()
  const services = { appRestart: service }
  const present = makeWorld({ services })
  present.bot.start()
  await flush()
  const withRestart = present.api.filter((call) => call.method === 'setMyCommands')
  assert.equal(withRestart.length, 2)
  assert.deepEqual(withRestart[0].params.commands.map((entry) => entry.command),
    ['new', 'workspace', 'stop', 'model', 'status', 'settings', 'chats', 'archive', 'restart', 'help'])
  assert.equal(withRestart[0].params.commands.find((entry) => entry.command === 'restart').description,
    'restart DSH; running turns will be interrupted')
  assert.equal(withRestart[1].params.language_code, 'ru')
  assert.equal(withRestart[1].params.commands.find((entry) => entry.command === 'restart').description,
    'перезапустить DSH; идущие ходы прервутся')
  await present.bot.handle(readUpdate(message('42', '42', '/help')))
  assert.equal(present.api.filter((call) => call.method === 'setMyCommands').length, 2,
    'publishing the same set again is skipped')
  assert.match(sentTexts(present.api).at(-1), /\/restart — restart DSH/)

  // The set changed under a running bot: the next update publishes, and the one
  // after that does not.
  services.appRestart = undefined
  await present.bot.handle(readUpdate(message('42', '42', '/status')))
  const after = present.api.filter((call) => call.method === 'setMyCommands')
  assert.equal(after.length, 4, 'a changed set is published again, in both languages')
  assert.equal(after[2].params.commands.some((entry) => entry.command === 'restart'), false)
  assert.equal(after[3].params.commands.some((entry) => entry.command === 'restart'), false)
  await present.bot.handle(readUpdate(message('42', '42', '/help')))
  assert.equal(present.api.filter((call) => call.method === 'setMyCommands').length, 4)
})

scenario('commandPayload keeps the everyday menu unless a restart is offered', async () => {
  assert.deepEqual(botCommands(), ['new', 'workspace', 'stop', 'model', 'status', 'settings', 'chats', 'archive', 'help'])
  assert.deepEqual(botCommands({ restart: true }),
    ['new', 'workspace', 'stop', 'model', 'status', 'settings', 'chats', 'archive', 'restart', 'help'])
  for (const locale of ['en', 'ru']) {
    const commands = commandPayload(botMessages(locale, { restart: true }), { restart: true })
    const restart = commands.find((entry) => entry.command === 'restart')
    assert.ok(restart !== undefined)
    assert.doesNotMatch(restart.description, /^[\s\u2014\u2013-]/)
    assert.ok(restart.description.length > 'restart'.length)
  }
  assert.equal(botMessages('en').restartOnline, 'DSH is back online')
  assert.equal(botMessages('ru').restartOnline, 'DSH снова в сети')
  assert.equal(botMessages('ru').restartAsk, 'Перезапустить DSH? Идущие ходы прервутся')
  assert.equal(botMessages('ru').restarting, 'Перезапускаю…')
  assert.equal(botMessages('ru').restartYes, 'Да, перезапустить')
})

scenario('/restart without a usable service explains and does nothing', async () => {
  const missing = makeWorld()
  missing.bot.start()
  await flush()
  await missing.bot.handle(readUpdate(message('42', '42', '/restart')))
  assert.match(sentTexts(missing.api).at(-1), /Restart is unavailable: the restart service is not installed/)
  assert.equal(restartButton(missing.api), undefined, 'no confirmation is offered')

  const refused = fakeRestart({
    available: false,
    reason: 'Restarting works only inside the desktop app.',
  })
  const world = makeWorld({ services: { appRestart: refused } })
  world.bot.start()
  await flush()
  assert.equal(world.api.filter((call) => call.method === 'setMyCommands')
    .every((call) => call.params.commands.some((entry) => entry.command === 'restart') === false), true)
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  assert.match(sentTexts(world.api).at(-1), /Restart is unavailable: Restarting works only inside the desktop app\./)
  assert.equal(refused.calls.length, 0, 'available: false does not call restart')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), false)

  const russian = message('42', '42', '/restart')
  russian.message.from.language_code = 'ru'
  await world.bot.handle(readUpdate(russian))
  assert.match(sentTexts(world.api).at(-1), /Перезапуск недоступен: Restarting works only inside the desktop app\./)
})

scenario('a Russian chat hears the restart plugin\'s fixed reasons in Russian', async () => {
  const reasons = [
    [
      'Restarting the app is supported in the macOS and Windows desktop apps only.',
      'Перезапуск недоступен: перезапуск есть только в настольных приложениях для macOS и Windows',
    ],
    [
      'Restarting works only inside the DeepSeek Harness desktop app, because it restarts that app.',
      'Перезапуск недоступен: перезапуск работает только внутри настольного приложения DeepSeek Harness, потому что перезапускает именно его',
    ],
    [
      'The restart plugin could not locate the app executable from app.exe.',
      'Перезапуск недоступен: плагин перезапуска не нашёл исполняемый файл приложения: app.exe',
    ],
  ]
  for (const [reason, expected] of reasons) {
    const service = fakeRestart({ available: false, reason })
    const world = makeWorld({ services: { appRestart: service } })
    world.bot.start()
    await flush()
    const update = message('42', '42', '/restart')
    update.message.from.language_code = 'ru'
    await world.bot.handle(readUpdate(update))
    assert.equal(sentTexts(world.api).at(-1), expected)
    assert.equal(service.calls.length, 0)
  }
  const english = fakeRestart({ available: false, reason: reasons[0][0] })
  const world = makeWorld({ services: { appRestart: english } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  assert.equal(sentTexts(world.api).at(-1), `Restart is unavailable: ${reasons[0][0]}`)
})

scenario('confirming a restart answers, announces, records the chat, then restarts once', async () => {
  const restart = fakeRestart()
  const services = {}
  const world = makeWorld({ services })
  const watched = watchRestart(world, restart)
  services.appRestart = watched.service
  world.bot.start()
  await flush()

  const russian = message('42', '42', '/restart')
  russian.message.from.language_code = 'ru'
  await world.bot.handle(readUpdate(russian))
  assert.match(sentTexts(world.api).at(-1), /Перезапустить DSH\? Идущие ходы прервутся/)
  const data = restartButton(world.api)
  assert.ok(data !== undefined, 'the confirmation has one button')
  assert.match(data, /^x:[^:]+:0$/)
  const menuId = data.split(':')[1]
  assert.equal(world.bot.menus.get(menuId, '42')?.kind, 'restart-confirm')

  const mark = watched.order.length
  const pressUpdate = press('42', '42', data)
  pressUpdate.callback_query.from.language_code = 'ru'
  await world.bot.handle(readUpdate(pressUpdate))
  assert.deepEqual(watched.order.slice(mark), [
    'answerCallbackQuery',
    'sendMessage:Перезапускаю…',
    'pendingNotice',
    'restart',
  ])
  assert.equal(restart.calls.length, 1, 'restart is called once')
  assert.deepEqual(restart.calls[0], { via: 'telegram' })
  const note = world.records.get(RESTART_NOTICE_RECORD)
  assert.equal(note?.payload?.chatId, '42')
  assert.equal(typeof note?.payload?.at, 'number')
  // The process did not actually exit, so the note stays until the next start.
  assert.equal(sentTexts(world.api).some((text) => text.includes('DSH снова в сети')), false)
})

scenario('a restart confirmation that is stale, foreign, or the wrong menu does not restart', async () => {
  const restart = fakeRestart()
  const world = makeWorld({ users: ['42', '99'], services: { appRestart: restart } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  const data = restartButton(world.api)
  const menuId = data.split(':')[1]

  // The menu store's own lifetime, not the restart note's: thirty minutes.
  world.bot.menus.byId.get(menuId).at = Date.now() - (31 * 60 * 1000)
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.match(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    /out of date/)
  assert.equal(restart.calls.length, 0, 'an expired menu does not restart')

  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  const fresh = restartButton(world.api)
  await world.bot.handle(readUpdate(press('99', '99', fresh)))
  assert.match(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    /out of date/)
  assert.equal(restart.calls.length, 0, 'another chat\'s menu does not restart')

  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const chatButton = lastKeyboard(world.api).flat().find((entry) => entry.callback_data.startsWith('c:'))
  const otherId = chatButton.callback_data.split(':')[1]
  assert.equal(world.bot.menus.get(otherId, '42')?.kind, 'chats')
  await world.bot.handle(readUpdate(press('42', '42', `x:${otherId}:0`)))
  assert.match(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    /out of date/)
  assert.equal(restart.calls.length, 0, 'a menu of another kind does not restart')

  const outsiderAt = world.api.length
  await world.bot.handle(readUpdate(press('42', '7', fresh)))
  const outsiderCalls = world.api.slice(outsiderAt)
  assert.deepEqual(outsiderCalls.map((call) => call.method), ['answerCallbackQuery'], 'an outsider callback is only answerCallbackQuery')
  assert.equal(Object.hasOwn(outsiderCalls[0].params, 'text'), false, 'an outsider callback has no text field')
  assert.equal(restart.calls.length, 0, 'an account outside the allowlist does not restart')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), false)
})

scenario('a pending restart notice is delivered once on start and then forgotten', async () => {
  const world = makeWorld()
  let deleted = 0
  const remove = world.bot.ctx.credentials.deleteRecord.bind(world.bot.ctx.credentials)
  world.bot.ctx.credentials.deleteRecord = async (key) => {
    deleted += 1
    await remove(key)
  }
  world.records.set(RESTART_NOTICE_RECORD, {
    kind: 'grant',
    payload: { version: 1, chatId: '42', at: Date.now() },
  })
  const stop = world.bot.start()
  await flush()
  const online = world.api.filter((call) => call.method === 'sendMessage'
    && call.params.text === 'DSH is back online')
  assert.equal(online.length, 1)
  assert.equal(String(online[0].params.chat_id), '42')
  assert.equal(deleted, 1, 'the note is removed with deleteRecord')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), false, 'the note is deleted after it is sent')

  stop()
  world.bot.start()
  await flush()
  assert.equal(world.api.filter((call) => call.method === 'sendMessage'
    && call.params.text === 'DSH is back online').length, 1, 'a second start does not send it again')

  const russian = makeWorld()
  russian.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: {}, locales: { 42: 'ru' } },
  })
  russian.records.set(RESTART_NOTICE_RECORD, {
    kind: 'grant',
    payload: { version: 1, chatId: '42', at: Date.now() },
  })
  russian.bot.start()
  await flush()
  const ru = russian.api.filter((call) => call.method === 'sendMessage'
    && call.params.text === 'DSH снова в сети')
  assert.equal(ru.length, 1, 'the note speaks the language stored for that chat')
  assert.equal(russian.records.has(RESTART_NOTICE_RECORD), false)
})

scenario('a failed restart drops the notice, so the next start does not say the app is back', async () => {
  for (const failure of [
    { result: { ok: false, text: 'Restarting works only inside the desktop app.' } },
    { fail: new Error('the helper did not start') },
  ]) {
    const restart = fakeRestart(failure)
    const world = makeWorld({ services: { appRestart: restart } })
    const stop = world.bot.start()
    await flush()
    await world.bot.handle(readUpdate(message('42', '42', '/restart')))
    await world.bot.handle(readUpdate(press('42', '42', restartButton(world.api))))
    assert.equal(restart.calls.length, 1)
    assert.equal(world.records.has(RESTART_NOTICE_RECORD), false, 'the note does not survive a failure')
    const texts = sentTexts(world.api)
    assert.equal(texts.some((text) => text.includes('DSH is back online')), false)
    assert.equal(texts.some((text) => text.includes('DSH снова в сети')), false)
    if (failure.result !== undefined) {
      assert.match(texts.at(-1), /Restarting works only inside the desktop app\./)
    } else {
      assert.match(texts.at(-1), /Could not restart DSH: the helper did not start/)
    }

    stop()
    const mark = world.api.length
    world.bot.start()
    await flush()
    const later = world.api.slice(mark).filter((call) => call.method === 'sendMessage').map((call) => call.params.text)
    assert.equal(later.some((text) => String(text).includes('back online')), false,
      'the next start does not announce a restart that failed')
    assert.equal(world.records.has(RESTART_NOTICE_RECORD), false)
  }
})

scenario('a second confirmation does not restart again or erase the note of the first', async () => {
  const restart = fakeRestart()
  const world = makeWorld({ services: { appRestart: restart } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  const data = restartButton(world.api)
  const menuId = data.split(':')[1]
  const modify = world.bot.ctx.credentials.modifyRecord.bind(world.bot.ctx.credentials)
  let menuGoneBeforeNotice = false
  world.bot.ctx.credentials.modifyRecord = async (key, mutate) => {
    if (key === RESTART_NOTICE_RECORD) {
      menuGoneBeforeNotice = world.bot.menus.get(menuId, '42') === undefined
    }
    return modify(key, mutate)
  }
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.equal(menuGoneBeforeNotice, true, 'the confirmation is gone before the note is written')
  assert.equal(restart.calls.length, 1)
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), true)
  assert.equal(world.bot.menus.get(menuId, '42'), undefined, 'the confirmation is consumed')

  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.equal(restart.calls.length, 1, 'the same button does not restart again')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), true, 'the note of the accepted restart stays')
  assert.match(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text, /out of date/)

  // A second menu, pressed while the first restart is still in flight. The
  // service would refuse it ("already underway") and that refusal must not
  // delete the note the first request stored.
  const again = fakeRestart()
  const second = makeWorld({ services: { appRestart: again } })
  const original = again.restart
  let nested = false
  again.restart = async (request) => {
    if (nested === false) {
      nested = true
      const outcome = await original(request)
      // The first request is still in flight from the handler's point of view.
      // A second confirmation here is what used to start another restart and,
      // when that one was refused, delete the note the first one had stored.
      await second.bot.handle(readUpdate(press('42', '42', other)))
      return outcome
    }
    return { ok: false, text: 'A restart is already in progress.' }
  }
  second.bot.start()
  await flush()
  await second.bot.handle(readUpdate(message('42', '42', '/restart')))
  const first = restartButton(second.api)
  await second.bot.handle(readUpdate(message('42', '42', '/restart')))
  const other = restartButton(second.api)
  assert.notEqual(first, other)
  await second.bot.handle(readUpdate(press('42', '42', first)))
  assert.equal(again.calls.length, 1, 'the in-flight restart is the only call')
  assert.equal(second.records.has(RESTART_NOTICE_RECORD), true)
  assert.equal(sentTexts(second.api).some((text) => text.includes('already')), false)
})

scenario('a restart notice the start could not send is delivered on the next update', async () => {
  const world = makeWorld({ fail: { sendMessage: { description: 'network down' } } })
  world.records.set(RESTART_NOTICE_RECORD, {
    kind: 'grant',
    payload: { version: 1, chatId: '42', at: Date.now(), pid: process.pid + 1 },
  })
  world.bot.start()
  await flush()
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), true, 'a failed send keeps the note')
  assert.equal(world.api.some((call) => call.method === 'sendMessage'
    && call.params.text === 'DSH is back online'), true, 'the start did try')

  world.api.refuse.delete('sendMessage')
  const mark = world.api.length
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  const later = world.api.slice(mark).filter((call) => call.method === 'sendMessage')
  assert.equal(later.some((call) => call.params.text === 'DSH is back online'), true,
    'the next update delivers the note')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), false)
  const after = world.api.length
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.equal(world.api.slice(after).some((call) => call.method === 'sendMessage'
    && call.params.text === 'DSH is back online'), false, 'a delivered note is not sent again')
})

scenario('a restart note from this process is not announced as a return', async () => {
  const restart = fakeRestart()
  const world = makeWorld({ services: { appRestart: restart } })
  const stop = world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  await world.bot.handle(readUpdate(press('42', '42', restartButton(world.api))))
  assert.equal(world.records.get(RESTART_NOTICE_RECORD)?.payload?.pid, process.pid)
  assert.equal(sentTexts(world.api).some((text) => text.includes('back online')), false)

  stop()
  const mark = world.api.length
  const mid = world.bot.start()
  await flush()
  const during = world.api.slice(mark).filter((call) => call.method === 'sendMessage')
  assert.equal(during.some((call) => String(call.params.text).includes('back online')), false,
    'starting the bot again in this process does not announce a return')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), true, 'the note stays for the process that actually restarts')

  world.records.get(RESTART_NOTICE_RECORD).payload.pid = process.pid + 1
  mid()
  const again = world.bot.start()
  await flush()
  const online = world.api.filter((call) => call.method === 'sendMessage'
    && call.params.text === 'DSH is back online')
  assert.equal(online.length, 1, 'a different process id is the app coming back')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), false)
  again()
})

scenario('an accepted restart can be asked again once its note has expired', async () => {
  const restart = fakeRestart()
  const world = makeWorld({ services: { appRestart: restart } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  await world.bot.handle(readUpdate(press('42', '42', restartButton(world.api))))
  assert.equal(restart.calls.length, 1)
  assert.equal(world.bot.restartInFlight, true, 'an accepted restart stays in flight while its note is fresh')

  // The helper did not exit this process. The note is now older than the ten
  // minutes the bot keeps it; the clock itself is not waited on.
  world.records.get(RESTART_NOTICE_RECORD).payload.at = Date.now() - RESTART_NOTICE_TTL_MS - 1
  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  const again = restartButton(world.api)
  assert.ok(again !== undefined, 'a fresh confirmation is offered')
  await world.bot.handle(readUpdate(press('42', '42', again)))
  assert.equal(restart.calls.length, 2, 'the expired note lets another restart run')
})

scenario('a restart notice older than ten minutes is deleted and not sent', async () => {
  const world = makeWorld()
  world.records.set(RESTART_NOTICE_RECORD, {
    kind: 'grant',
    payload: { version: 1, chatId: '42', at: Date.now() - RESTART_NOTICE_TTL_MS - 1 },
  })
  world.bot.start()
  await flush()
  assert.equal(world.api.some((call) => call.method === 'sendMessage'), false, 'an old note sends nothing')
  assert.equal(world.records.has(RESTART_NOTICE_RECORD), false, 'an old note is deleted')
})

const CATALOG_FOUR = {
  options: [
    { value: 'read-only', name: 'read-only' },
    { value: 'workspace-write', name: 'workspace-write' },
    { value: 'danger-full-access', name: 'danger-full-access' },
    { value: 'auto', name: 'auto' },
  ],
}

const CATALOG_TWO = {
  options: [
    { value: 'workspace-write', name: 'workspace-write' },
    { value: 'danger-full-access', name: 'danger-full-access' },
  ],
}

const CATALOG_EMPTY = { options: [] }

const CATALOG_WITH_YOLO = {
  options: [
    { value: 'read-only', name: 'read-only' },
    { value: 'workspace-write', name: 'workspace-write' },
    { value: 'danger-full-access', name: 'danger-full-access' },
    { value: 'auto', name: 'auto' },
    { value: 'yolo', name: 'YOLO' },
  ],
}

/**
 * @param options.catalog - `permissionPresets.catalog()` answer.
 * @param options.fail - error every `setPreset` throws.
 * @param options.coldOnce - first `setPreset` throws no-live-session, then succeeds.
 * @param options.throwsOn - preset value that always throws `throwMessage`.
 */
function fakePermissionPresets (options = {}) {
  const catalog = options.catalog ?? CATALOG_FOUR
  const calls = []
  let current = options.current ?? 'workspace-write'
  return {
    calls,
    catalog () { return catalog },
    setPreset ({ sessionId, preset }) {
      calls.push({ sessionId, preset })
      if (options.fail !== undefined) throw options.fail
      if (options.coldOnce === true && calls.length === 1) {
        const cold = new Error(`permission: no live session "${String(sessionId)}"`)
        cold.code = 'gateway/bad-request'
        throw cold
      }
      if (options.throwsOn === preset) {
        throw new Error(options.throwMessage ?? 'permission denied')
      }
      const written = preset
      if (options.returnAs !== undefined) current = options.returnAs
      else current = written
      return { currentValue: current }
    },
  }
}

/** Text from the latest `editMessageText` call. */
function lastEditedText (api) {
  for (let i = api.length - 1; i >= 0; i -= 1) {
    if (api[i].method === 'editMessageText') return api[i].params.text ?? ''
  }
  return ''
}

/** The access shortcut on the latest model menu, when it is present. */
function accessShortcut (api) {
  const rows = lastKeyboard(api)
  return rows?.flat().find((entry) => String(entry.callback_data) === 'a:access')
}

/** A preset button from the latest access menu. */
function accessPresetButton (api, index = 0) {
  const rows = lastKeyboard(api)
  return rows?.flat().filter((entry) => String(entry.callback_data).startsWith('p:'))[index]
}

scenario('the command menu lists /access only while permissionPresets is composed', async () => {
  const absent = makeWorld()
  absent.bot.start()
  await flush()
  const without = absent.api.filter((call) => call.method === 'setMyCommands')
  assert.equal(without[0].params.commands.some((entry) => entry.command === 'access'), false)

  const present = makeWorld({ services: { permissionPresets: fakePermissionPresets() } })
  present.bot.start()
  await flush()
  const names = present.api.filter((call) => call.method === 'setMyCommands')[0].params.commands.map((e) => e.command)
  assert.deepEqual(names, ['new', 'workspace', 'stop', 'model', 'status', 'settings', 'chats', 'archive', 'access', 'help'])
  assert.match(botMessages('en', { access: true }).help, /\/access — permission mode/)
})

scenario('preset labels and renderAccessMenu follow the catalog', async () => {
  const messages = botMessages('en')
  assert.equal(presetLabel('read-only', '', messages), 'Read only')
  assert.equal(presetLabel('workspace-write', '', messages), 'Workspace write')
  assert.equal(presetLabel('danger-full-access', '', messages), 'Full access')
  assert.equal(presetLabel('auto', '', messages), 'Auto review EXP')
  assert.equal(presetLabel('legacy', 'From host', messages), 'From host')

  for (const [catalog, count] of [[CATALOG_FOUR, 4], [CATALOG_TWO, 2], [CATALOG_EMPTY, 0]]) {
    const view = renderAccessMenu({
      options: catalog.options,
      currentValue: 'workspace-write',
      menuId: '1.ab',
      messages,
    })
    assert.equal(view.markup?.inline_keyboard?.length ?? 0, count)
  }

  const custom = renderAccessMenu({
    options: CATALOG_TWO.options,
    currentValue: 'custom',
    menuId: '1.cd',
    messages,
  })
  assert.match(custom.text, /custom preset/)
  assert.equal(custom.text.includes('✓'), false, 'custom is not one of the buttons')
})

scenario('/access and /model show the access control while the service exists', async () => {
  const presets = fakePermissionPresets({
    catalog: CATALOG_TWO,
    current: 'workspace-write',
  })
  const world = makeWorld({
    services: { permissionPresets: presets },
    projectionValues: { permissions: { currentValue: 'workspace-write' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  assert.ok(accessShortcut(world.api) !== undefined)
  assert.match(accessShortcut(world.api).text, /Workspace write/)

  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  const button = accessPresetButton(world.api, 0)
  assert.match(button.text, /Workspace write ✓/)
  await world.bot.handle(readUpdate(press('42', '42', button.callback_data)))
  assert.equal(presets.calls.length, 1)
  assert.deepEqual(presets.calls[0], { sessionId: world.bot.bindings.get('42'), preset: 'workspace-write' })
})

scenario('full access needs confirmation; cancel writes nothing', async () => {
  const presets = fakePermissionPresets()
  const world = makeWorld({
    services: { permissionPresets: presets },
    projectionValues: { permissions: { currentValue: 'workspace-write' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  let full = accessPresetButton(world.api, 2)
  assert.match(full.text, /Full access/)
  await world.bot.handle(readUpdate(press('42', '42', full.callback_data)))
  assert.equal(presets.calls.length, 0, 'no write before confirmation')
  let confirm = lastKeyboard(world.api).flat()
  const cancel = confirm.find((entry) => entry.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', cancel.callback_data)))
  assert.equal(presets.calls.length, 0, 'cancel does not write')
  assertDismissed(world.api, 55, /^Cancelled\. Permission mode: Workspace write$/, 'deleted')
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  full = accessPresetButton(world.api, 2)
  await world.bot.handle(readUpdate(press('42', '42', full.callback_data)))
  confirm = lastKeyboard(world.api).flat()
  const yes = confirm.find((entry) => entry.callback_data.startsWith('d:') && entry.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', yes.callback_data)))
  assert.equal(presets.calls.length, 1)
  assert.equal(presets.calls[0].preset, 'danger-full-access')
})

scenario('setPreset errors surface the Host text; auto admission refusal has no cold hint', async () => {
  const presets = fakePermissionPresets({
    throwsOn: 'auto',
    throwMessage: 'auto review is not running',
  })
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  const auto = accessPresetButton(world.api, 3)
  await world.bot.handle(readUpdate(press('42', '42', auto.callback_data)))
  assert.equal(presets.calls.length, 0, 'auto needs confirmation before setPreset')
  assert.match(lastEditedText(world.api), /Auto review EXP/)
  const yes = lastKeyboard(world.api).flat().find((entry) => entry.callback_data.endsWith(':0'))
  await world.bot.handle(readUpdate(press('42', '42', yes.callback_data)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text
  assert.ok([...String(answer)].length <= 200)
  assert.match(lastEditedText(world.api), /auto review is not running/)
  assert.doesNotMatch(lastEditedText(world.api), /when the chat is active/)
})

scenario('a cold session is woken with selectModel, then setPreset runs once more', async () => {
  const presets = fakePermissionPresets({ coldOnce: true, catalog: CATALOG_TWO })
  const world = makeWorld({
    services: { permissionPresets: presets },
    projectionValues: { permissions: { currentValue: 'workspace-write' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  assert.equal(presets.calls.length, 2, 'setPreset is tried, then retried after wake-up')
  assert.deepEqual(world.controller.selections.at(-1), {
    sessionId: world.bot.bindings.get('42'),
    provider: 'deepseek',
    model: 'deepseek-flash',
    reasoningEffort: 'low',
  })
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text
  assert.match(answer, /Permission mode set: Workspace write/)
})

scenario('when the cold-session path still fails, the answer carries the cold hint', async () => {
  const presets = fakePermissionPresets({
    catalog: CATALOG_TWO,
    coldOnce: true,
  })
  presets.setPreset = ({ sessionId, preset }) => {
    presets.calls.push({ sessionId, preset })
    throw new Error('permission: no live session "s1"')
  }
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text
  assert.ok([...String(answer)].length <= 200)
  assert.match(lastEditedText(world.api), /no live session/)
  assert.match(lastEditedText(world.api), /when the chat is active/)
})

scenario('stale, foreign, or disallowed access presses do not call setPreset', async () => {
  const presets = fakePermissionPresets()
  const world = makeWorld({ users: ['42', '99'], services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  const data = accessPresetButton(world.api, 1).callback_data

  world.bot.menus.byId.get(data.split(':')[1]).at = Date.now() - (31 * 60 * 1000)
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.equal(presets.calls.length, 0, 'expired menu')

  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  const fresh = accessPresetButton(world.api, 1).callback_data
  await world.bot.handle(readUpdate(press('99', '99', fresh)))
  assert.equal(presets.calls.length, 0, 'another chat\'s menu')

  await world.bot.handle(readUpdate(press('42', '7', fresh)))
  assert.equal(presets.calls.length, 0, 'not on the allowlist')
})

scenario('callback kind and menu kind must match: x on access-confirm and d on restart-confirm', async () => {
  const presets = fakePermissionPresets()
  const restart = fakeRestart()
  const world = makeWorld({ services: { permissionPresets: presets, appRestart: restart } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 2).callback_data)))
  const accessConfirm = lastKeyboard(world.api).flat().find((entry) => entry.callback_data.startsWith('d:'))
  const accessId = accessConfirm.callback_data.split(':')[1]
  assert.equal(world.bot.menus.get(accessId, '42')?.kind, 'access-confirm')
  await world.bot.handle(readUpdate(press('42', '42', `x:${accessId}:0`)))
  assert.equal(presets.calls.length, 0, 'restart letter on access menu does not write')
  assert.equal(restart.calls.length, 0, 'restart letter on access menu does not restart')

  await world.bot.handle(readUpdate(message('42', '42', '/restart')))
  const restartData = restartButton(world.api)
  const restartId = restartData.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', `d:${restartId}:0`)))
  assert.equal(restart.calls.length, 0, 'access letter on restart menu does not restart')
  assert.equal(presets.calls.length, 0, 'access letter on restart menu does not write')
})

scenario('when setPreset returns another preset, the answer names what stayed in effect', async () => {
  const presets = fakePermissionPresets({ returnAs: 'read-only', catalog: CATALOG_TWO })
  const world = makeWorld({
    services: { permissionPresets: presets },
    projectionValues: { permissions: { currentValue: 'read-only' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text
  assert.match(answer, /Permission mode: Read only \(requested: Workspace write, DSH applied a different one\)/)
})

scenario('a generic gateway/bad-request from setPreset does not run the cold-session wake path', async () => {
  const presets = fakePermissionPresets({ catalog: CATALOG_TWO })
  presets.setPreset = ({ sessionId, preset }) => {
    presets.calls.push({ sessionId, preset })
    const err = new Error('gateway refused the call')
    err.code = 'gateway/bad-request'
    throw err
  }
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  assert.equal(presets.calls.length, 1)
  assert.equal(world.controller.selections.length, 0, 'selectModel is not called')
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text
  assert.ok([...String(answer)].length <= 200)
  assert.match(lastEditedText(world.api), /gateway refused the call/)
})

scenario('read-only and workspace-write apply without confirmation', async () => {
  const presets = fakePermissionPresets({ catalog: CATALOG_FOUR })
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  assert.equal(presets.calls.length, 1)
  assert.equal(presets.calls[0].preset, 'read-only')
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 1).callback_data)))
  assert.equal(presets.calls.length, 2)
  assert.equal(presets.calls[1].preset, 'workspace-write')
})

scenario('auto and custom catalog presets ask for confirmation and name the mode', async () => {
  const presets = fakePermissionPresets({ catalog: CATALOG_WITH_YOLO })
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  const auto = accessPresetButton(world.api, 3)
  await world.bot.handle(readUpdate(press('42', '42', auto.callback_data)))
  assert.equal(presets.calls.length, 0)
  assert.match(lastEditedText(world.api), /Auto review EXP/)
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  const yolo = accessPresetButton(world.api, 4)
  await world.bot.handle(readUpdate(press('42', '42', yolo.callback_data)))
  assert.equal(presets.calls.length, 0)
  assert.match(lastEditedText(world.api), /YOLO/)
  assert.equal(accessNeedsConfirm('read-only'), false)
  assert.equal(accessNeedsConfirm('workspace-write'), false)
  assert.equal(accessNeedsConfirm('yolo'), true)
})

scenario('a long setPreset error is edited onto the message and shortened in the popup', async () => {
  const long = `${'permission denied: '.repeat(40)}end`
  const presets = fakePermissionPresets({
    catalog: CATALOG_TWO,
    throwsOn: 'workspace-write',
    throwMessage: long,
  })
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  const popup = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text
  assert.ok([...String(popup)].length <= 200)
  assert.equal(popup, 'Permission mode not changed')
  assert.match(lastEditedText(world.api), /^permission denied:/)
  assert.ok(lastEditedText(world.api).length > 200)
})

scenario('without permissionPresets the model menu has no access shortcut', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  assert.equal(accessShortcut(world.api), undefined)
  const mark = sentTexts(world.api).length
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  assert.equal(sentTexts(world.api).length, mark, '/access is a no-op without the service')
})

const HOME = homedir()

function workspaceRows (count, prefix = 'ws') {
  return Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${String(index)}`,
    path: `${HOME}/projects/${prefix}-${String(index)}`,
    title: `Area ${String(index)}`,
    sessionIds: [],
  }))
}

function lastPickButton (api) {
  const rows = lastKeyboard(api)
  if (rows === undefined) return undefined
  const row = rows.find((buttons) => buttons[0]?.callback_data?.startsWith('w:'))
  return row?.[0]
}

scenario('/help always lists /workspace', async () => {
  const en = botMessages('en')
  const ru = botMessages('ru')
  assert.match(en.help, /\/workspace — choose the working directory/)
  assert.match(ru.help, /\/workspace — выбрать рабочую директорию/)
})

scenario('/workspace refuses when the registry is missing', async () => {
  const world = makeWorld({ noArchive: true })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  assert.match(sentTexts(world.api).at(-1), /workspace list is unavailable/i)
  assert.equal(lastKeyboard(world.api), undefined)
})

scenario('/workspace explains an empty registry', async () => {
  const world = makeWorld({ workspaces: [] })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  assert.match(sentTexts(world.api).at(-1), /no registered workspaces yet/i)
  assert.equal(lastKeyboard(world.api), undefined)
})

scenario('/workspace lists ten rows without navigation and eleven with pages', async () => {
  const ten = makeWorld({ workspaces: workspaceRows(10) })
  ten.bot.start()
  await flush()
  await ten.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const short = sentTexts(ten.api).at(-1)
  assert.equal(/Page \d+ of \d+/.test(short), false)
  const shortRows = lastKeyboard(ten.api)
  assert.equal(shortRows.filter((row) => row[0]?.callback_data.startsWith('w:')).length, 10)
  assert.equal(
    shortRows.some((row) => row.some((key) => key.callback_data.startsWith('u:') || key.callback_data.startsWith('n:'))),
    false,
  )

  const world = makeWorld({ workspaces: workspaceRows(11) })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 2 · 11 in all/)
  const first = lastKeyboard(world.api)
  assert.deepEqual(first.at(-1).map((key) => key.text), ['p. 1/2', '▶'])

  const menuId = first[0][0].callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', `u:${menuId}:2`)))
  assert.match(sentTexts(world.api).at(-1), /Page 2 of 2 · 11 in all/)
  const second = lastKeyboard(world.api)
  assert.equal(second[0][0].callback_data, `w:${menuId}:10`)
  assertCallbacksFit(second)
})

scenario('/workspace 99 and non-numeric rest open sane pages', async () => {
  const world = makeWorld({ workspaces: workspaceRows(23) })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace 99')))
  assert.match(sentTexts(world.api).at(-1), /Page 3 of 3 · 23 in all/)
  await world.bot.handle(readUpdate(message('42', '42', '/workspace /tmp/anything')))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 3 · 23 in all/)
  await world.bot.handle(readUpdate(message('42', '42', '/workspace nope')))
  assert.match(sentTexts(world.api).at(-1), /Page 1 of 3 · 23 in all/)
  assert.equal(world.controller.createCalls.length, 0)
})

scenario('/workspace title collisions add the shortened path on buttons', async () => {
  const rows = workspaceRows(2, 'dup')
  rows[0].title = 'Same'
  rows[1].title = 'Same'
  const home = HOME
  assert.match(workspaceButtonLabel(rows[0], home, rows), /Same · ~/)

  const world = makeWorld({ workspaces: rows })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const buttons = lastKeyboard(world.api).filter((row) => row[0]?.callback_data.startsWith('w:'))
  assert.match(buttons[0][0].text, /Same · ~/)
  assertCallbacksFit(buttons)
})

scenario('picking a workspace calls create with workspaceId only', async () => {
  const workspaces = workspaceRows(11)
  workspaces[10].sessionIds = ['other']
  const world = makeWorld({ workspaces })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace 2')))
  const pick = lastPickButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.equal(world.controller.createCalls.length, 1)
  assert.deepEqual(world.controller.createCalls[0], { workspaceId: 'ws-10' })
  assert.equal('sessionId' in world.controller.createCalls[0], false)
  assert.equal(world.bot.bindings.get('42'), 'new-2')
  assert.equal(world.records.get(CHAT_RECORD)?.payload?.workspaces?.['42'], 'ws-10')
})

scenario('choosing the current workspace again does not call create', async () => {
  const workspaces = [{
    id: 'here',
    path: `${HOME}/projects/demo`,
    title: 'Demo',
    sessionIds: ['s1'],
  }]
  const world = makeWorld({ workspaces })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: {} },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastPickButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.equal(world.controller.createCalls.length, 0)
  assertDismissed(world.api, 55, /Already in this workspace/, 'deleted')
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('/new falls back to remembered workspace when the bound session is not listed', async () => {
  const workspaces = [
    { id: 'mem', path: `${HOME}/mem`, title: 'Mem', sessionIds: [] },
    { id: 'other', path: `${HOME}/other`, title: 'Other', sessionIds: ['s2'] },
  ]
  const world = makeWorld({ workspaces })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: {
      version: 1,
      chats: { 42: 's1' },
      locales: {},
      workspaces: { 42: 'mem' },
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.deepEqual(world.controller.createCalls.at(-1), { workspaceId: 'mem' })
})

scenario('/new without a binding uses the remembered workspace id', async () => {
  const workspaces = [{ id: 'mem', path: `${HOME}/mem`, title: 'Mem', sessionIds: [] }]
  const world = makeWorld({ workspaces })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: {}, locales: {}, workspaces: { 42: 'mem' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.deepEqual(world.controller.createCalls[0], { workspaceId: 'mem' })
})

scenario('/new with a forgotten remembered id calls create without workspaceId', async () => {
  const workspaces = [{ id: 'gone', path: `${HOME}/gone`, title: 'Gone', sessionIds: [] }]
  const world = makeWorld({ workspaces: [] })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: {}, locales: {}, workspaces: { 42: 'gone' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.deepEqual(world.controller.createCalls[0], {})
})

scenario('/new follows the workspace of the bound session, not the remembered one', async () => {
  const workspaces = [
    { id: 'area-a', path: `${HOME}/a`, title: 'A', sessionIds: ['s1'] },
    { id: 'area-b', path: `${HOME}/b`, title: 'B', sessionIds: ['s2'] },
  ]
  const world = makeWorld({ workspaces })
  world.controller.sessions.push({ sessionId: 's2', origin: 'main', projections: { values: { title: 'B chat' } } })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: { 42: 'area-a' } },
  })
  world.bot.start()
  await flush()
  await world.bot.bind('42', 's2')
  assert.equal(world.bot.bindings.get('42'), 's2')
  world.controller.createCalls.length = 0
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.deepEqual(world.controller.createCalls[0], { workspaceId: 'area-b' })
})

scenario('remembered workspace id survives binding another session', async () => {
  const workspaces = workspaceRows(2)
  const world = makeWorld({ workspaces })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastPickButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.equal(world.records.get(CHAT_RECORD)?.payload?.workspaces?.['42'], 'ws-0')
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const chatPick = lastKeyboard(world.api).find((row) => row[0]?.callback_data.startsWith('c:'))
  await world.bot.handle(readUpdate(press('42', '42', chatPick[0].callback_data)))
  await flush()
  assert.equal(world.records.get(CHAT_RECORD)?.payload?.workspaces?.['42'], 'ws-0')
})

scenario('/workspace missing-dir refuses without create', async () => {
  const workspaces = [{
    id: 'bad',
    path: `${HOME}/missing`,
    title: 'Missing',
    sessionIds: [],
    status: () => 'missing-dir',
  }]
  const world = makeWorld({ workspaces })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  assert.equal(lastPickButton(world.api), undefined, 'missing-dir has no button')
  assert.match(sentTexts(world.api).at(-1), /Missing — ~\/missing/)
})

scenario('workspace attach-failed leaves the binding unchanged', async () => {
  const workspaces = [{ id: 'w1', path: `${HOME}/w1`, title: 'One', sessionIds: [] }]
  const world = makeWorld({ workspaces })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: {} },
  })
  const err = new Error('could not attach')
  err.code = 'session/workspace-attach-failed'
  err.data = { sessionId: 'orphan' }
  world.controller.createError = err
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastPickButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.equal(world.bot.bindings.get('42'), 's1')
  const attached = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  assert.match(String(attached?.params?.text ?? ''), /still bound to the previous one/)
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false, 'the failure stays in the chat')
  assert.equal(world.records.get(CHAT_RECORD)?.payload?.chats?.['42'], 's1')
})

scenario('picking a missing workspace answers with workspace not found', async () => {
  const workspaces = [{ id: 'w1', path: `${HOME}/w1`, title: 'One', sessionIds: [] }]
  const world = makeWorld({ workspaces })
  const err = new Error('gone')
  err.code = 'workspace/not-found'
  world.controller.createError = err
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastPickButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  const notFound = String(world.api.filter((call) => call.method === 'editMessageText').at(-1)?.params?.text ?? '')
  assert.match(notFound, /This workspace was not found/)
  assert.equal(/unavailable/i.test(notFound), false)
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false, 'the failure stays in the chat')
})

scenario('/new with attach-failed on workspace create shows the attach message', async () => {
  const workspaces = [{ id: 'mem', path: `${HOME}/mem`, title: 'Mem', sessionIds: [] }]
  const world = makeWorld({ workspaces })
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: {
      version: 1,
      chats: { 42: 's1' },
      locales: {},
      workspaces: { 42: 'mem' },
    },
  })
  const err = new Error('could not attach')
  err.code = 'session/workspace-attach-failed'
  world.controller.createError = err
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  assert.match(sentTexts(world.api).at(-1), /still bound to the previous one/)
  assert.equal(/Could not start a chat/.test(sentTexts(world.api).at(-1)), false)
  assert.equal(world.bot.bindings.get('42'), 's1')
})

scenario('workspace create errors reach the chat text', async () => {
  const workspaces = [{ id: 'w1', path: `${HOME}/w1`, title: 'One', sessionIds: [] }]
  const world = makeWorld({ workspaces })
  const err = new Error('the Host refused')
  err.code = 'workspace/broken'
  world.controller.createError = err
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastPickButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.match(String(world.api.filter((call) => call.method === 'editMessageText').at(-1)?.params?.text ?? ''), /Could not start a chat in this workspace: the Host refused/)
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false, 'the failure stays in the chat')
})

scenario('stale, foreign and denied workspace callbacks do not create', async () => {
  const world = makeWorld({ workspaces: workspaceRows(1) })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const data = lastPickButton(world.api).callback_data
  world.bot.menus.byId.clear()
  await world.bot.handle(readUpdate(press('42', '42', data)))
  assert.match(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text, /out of date/i)
  assert.equal(world.controller.createCalls.length, 0)

  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const foreign = lastPickButton(world.api).callback_data
  await world.bot.handle(readUpdate(press('99', '42', foreign)))
  assert.match(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text, /out of date/i)

  const denied = makeWorld({ workspaces: workspaceRows(1), users: ['42'] })
  denied.bot.start()
  await flush()
  await denied.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastPickButton(denied.api).callback_data
  const deniedAt = denied.api.length
  await denied.bot.handle(readUpdate(press('42', '999', pick)))
  const deniedCalls = denied.api.slice(deniedAt)
  assert.deepEqual(deniedCalls.map((call) => call.method), ['answerCallbackQuery'], 'an outsider callback is only answerCallbackQuery')
  assert.equal(Object.hasOwn(deniedCalls[0].params, 'text'), false, 'an outsider callback has no text field')
  assert.equal(denied.controller.createCalls.length, 0)
})

scenario('the workspace page chip only answers the callback', async () => {
  const world = makeWorld({ workspaces: workspaceRows(11) })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const chip = lastKeyboard(world.api).at(-1)[0]
  assert.equal(chip.callback_data.startsWith('n:'), true)
  const mark = world.api.length
  await world.bot.handle(readUpdate(press('42', '42', chip.callback_data)))
  const added = world.api.slice(mark)
  assert.deepEqual(added.map((call) => call.method), ['answerCallbackQuery'])
  assert.equal(added[0].params.text, undefined)
})

scenario('/status shows the working directory in English and Russian', async () => {
  const path = `${homedir()}/dsh-reboot`
  const world = makeWorld({ projectionValues: { workingDirectory: path } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.match(sentTexts(world.api).at(-1), /Workspace: ~\/dsh-reboot/)

  const ru = message('42', '42', '/status')
  ru.message.from.language_code = 'ru'
  await world.bot.handle(readUpdate(ru))
  assert.match(sentTexts(world.api).at(-1), /Рабочая область: ~\/dsh-reboot/)
})

function settingsContextWorld (options = {}) {
  agentTeams.calls = []
  const presets = [
    { id: 'standard', name: 'Standard' },
    { id: 'cordis', name: 'Cordis' },
    ...(options.extraPresets ?? []),
  ]
  const agentPresets = options.agentPresetsService ?? {
    list: () => ({ presets, defaultId: 'standard' }),
    catalog: () => ({ presets, defaultId: 'standard' }),
    defaultId: 'standard',
  }
  const built = fastProviderWorld({
    ...options,
    projectionValues: {
      agentPreset: { currentValue: 'standard' },
      agentTeam: { enabled: false },
      ...(options.projectionValues ?? {}),
    },
    services: {
      agentPresets,
      agentTeams: {
        setEnabled: (...args) => {
          agentTeams.calls.push(args)
        },
      },
      ...(options.services ?? {}),
    },
  })
  if (options.injectDefaultCwd !== false) {
    const { world } = built
    const listed = world.controller.list.bind(world.controller)
    world.controller.list = async (...args) => {
      const answer = await listed(...args)
      for (const item of answer.items ?? []) {
        if (item.origin === 'main' && (item.cwd === undefined || item.cwd === '')) {
          item.cwd = '/tmp/project'
        }
      }
      return answer
    }
  }
  return built
}

function settingsContextButton (api) {
  return lastKeyboard(api)?.flat().find((row) => String(row.callback_data).match(/^k:[^:]+:nav$/))
}

function settingsPresetShortcut (api) {
  return lastKeyboard(api)?.flat().find((row) => String(row.callback_data).match(/^s:[^:]+:e$/))
}

const agentTeams = { calls: [] }

scenario('status idle wording is explicit in English and Russian', () => {
  assert.equal(botMessages('en').statusIdle, 'Waiting for a message.')
  assert.equal(botMessages('ru').statusIdle, 'Ожидает сообщения.')
})

scenario('formatTokenCount shortens large windows', () => {
  assert.equal(formatTokenCount(200_000), '200k')
  assert.equal(formatTokenCount(1_000_000), '1M')
})

scenario('agentPresetDisplayName maps known presets', () => {
  const en = botMessages('en')
  assert.equal(agentPresetDisplayName('standard', en), 'Standard mode')
  assert.equal(agentPresetDisplayName('cordis', en), 'Creator mode')
  assert.equal(agentPresetDisplayName('custom-id', en), 'custom-id')
})

scenario('extended /status names only the model id and offers chat settings', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Model: deepseek-flash/)
  assert.doesNotMatch(text, /DeepSeek/)
  assert.match(text, /Waiting for a message\./)
  assert.match(text, /Context window: 200k/)
  const keys = lastKeyboard(world.api)?.flat().map((row) => row.callback_data) ?? []
  assert.ok(keys.includes('a:settings'))
})

scenario('/settings mirrors facts and opens context tiers', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const text = sentTexts(world.api).at(-1)
  assert.equal(text, [
    '⚙️ Chat settings',
    '',
    'Chat',
    'Flash · 200k · Low',
    'Standard mode',
    'Agent teamwork: off',
  ].join('\n'))
  assert.doesNotMatch(text, /Chat:|Model:|Workspace:|Access:|Agent mode:|Fast mode is changed/)
  const contextButton = settingsContextButton(world.api)
  assert.ok(contextButton !== undefined)
  await world.bot.handle(readUpdate(press('42', '42', contextButton.callback_data)))
  assert.match(sentTexts(world.api).at(-1), /Context window/)
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:\d+$/))
  assert.ok(tier !== undefined)
})

scenario('a context tier write updates modelOptions and clears the cached window', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const contextButton = settingsContextButton(world.api)
  await world.bot.handle(readUpdate(press('42', '42', contextButton.callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  assert.equal(mutateCalls.length, 1)
  assert.deepEqual(mutateCalls[0].ops[0].value['deepseek-flash']?.context, '1m')
  const edits = sentTexts(world.api).filter((line) => /Window for deepseek-flash/.test(line))
  assert.ok(edits.length > 0)
})

scenario('agent preset apply reuses a blank session and keeps workspace', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld({
    workspaces: [{ id: 'ws-demo', path: '/tmp/ws', sessionIds: ['new-1'] }],
    agentPresetReturn: (request) => {
      assert.equal(request.agentPreset, 'cordis')
      assert.equal(request.sessionId, 'new-1')
      return { sessionId: request.sessionId ?? 'new-1', agentPreset: 'cordis' }
    },
  })
  world.controller.sessions = [{
    sessionId: 'new-1',
    origin: 'main',
    blank: true,
    workspaceId: 'ws-demo',
    cwd: '/tmp/project',
    projections: { values: { title: '' } },
  }]
  world.records.set(CHAT_RECORD, {
    kind: 'grant',
    payload: { version: 1, chats: { 42: 'new-1' }, locales: {}, workspaces: {} },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const settingsKeys = lastKeyboard(world.api)?.flat() ?? []
  assert.ok(settingsKeys.length > 0, 'settings menu has buttons')
  const modeButton = settingsPresetShortcut(world.api)
  assert.ok(modeButton !== undefined, 'agent mode shortcut is offered')
  await world.bot.handle(readUpdate(press('42', '42', modeButton.callback_data)))
  const preset = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('e:'))
  await world.bot.handle(readUpdate(press('42', '42', preset.callback_data)))
  assert.equal(world.controller.createCalls.length, 1)
  assert.equal(world.controller.createCalls[0].workspaceId, 'ws-demo')
})

scenario('/status reports unknown turn state when state() throws', async () => {
  const world = makeWorld()
  world.controller.state = async () => { throw new Error('unavailable') }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  const text = sentTexts(world.api).at(-1)
  assert.match(text, /Turn state is unknown\./)
  assert.doesNotMatch(text, /Waiting for a message\./)
})

scenario('teamwork toggles through resolveAgent without a confirmation step', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const on = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^t:.*:1$/))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.equal(agentTeams.calls.length, 1)
  const sessionId = world.controller.createCalls.at(-1)?.sessionId
    ?? world.controller.sessions.at(-1)?.sessionId
  assert.equal(agentTeams.calls[0].length ?? 2, 2)
  assert.deepEqual(agentTeams.calls[0][0], { id: `agent:${sessionId}`, sessionId })
  assert.equal(agentTeams.calls[0][1], true)
  assert.equal(world.controller.resolveAgentCalls.at(-1), sessionId)
  const teamLine = sentTexts(world.api).find((line) => /Agent teamwork/.test(line) && /on/.test(line))
  assert.ok(teamLine !== undefined, 'team acknowledgement was edited into the message')
})

scenario('renderStatus names an unknown workspace honestly', () => {
  const messages = botMessages('en')
  const text = renderStatus({
    session: { sessionId: 's1', title: 'Demo' },
    state: { running: false, queue: [] },
    model: { model: 'm1' },
    workspace: undefined,
    messages,
  })
  assert.match(text, /Workspace: unknown/)
})

scenario('status-fields', () => {
  const messages = botMessages('en')
  const contextStatusLine = formatContextStatusLine({
    selected: '256k',
    selectedTokens: 256000,
    measured: 256000,
    used: { contextWindow: 256000, projectedTokens: 30720 },
  }, messages)
  assert.match(contextStatusLine, /~30\.?\d*k used/)
  assert.match(contextStatusLine, /\(12%\)/)
  const lines = renderStatusFacts({
    facts: {
      session: { title: 'Demo' },
      workspace: '~/demo',
      model: { model: 'deepseek-flash' },
      contextStatusLine,
      reasoning: { offered: true, effortName: 'Low' },
      fast: { offered: true, on: false },
      access: 'Read only',
      agentPreset: 'Creator mode',
      agentTeam: true,
    },
    messages,
  })
  const text = lines.join('\n')
  assert.match(text, /Thinking:/)
  assert.match(text, /Agent mode: Creator mode/)
  assert.match(text, /Agent teamwork: on/)
})

scenario('status-running', async () => {
  const { world } = settingsContextWorld()
  world.controller.runState = { running: true, queue: [1], pendingInput: [] }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.match(sentTexts(world.api).at(-1), /A turn is running\./)
})

scenario('status-unknown', async () => {
  const world = makeWorld()
  world.controller.state = async () => { throw new Error('unavailable') }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.match(sentTexts(world.api).at(-1), /Turn state is unknown\./)
})

scenario('preset-null', () => {
  const messages = botMessages('en')
  const label = messages.presetDefaultMark.replace('{mode}', agentPresetDisplayName('standard', messages))
  const lines = renderStatusFacts({
    facts: {
      session: { title: 'Demo' },
      model: { model: 'm' },
      contextStatusLine: '256k',
      reasoning: { offered: false },
      fast: { offered: false },
      agentPreset: label,
    },
    messages,
  })
  assert.match(lines.join('\n'), /Standard mode \(default\)/)
})

scenario('commands', async () => {
  assert.ok(botCommands().includes('settings'))
  assert.ok(botCommands().includes('status'))
})

scenario('strings-en', () => {
  const en = botMessages('en')
  for (const [key, expected] of Object.entries(PLAN_3_4_EN)) {
    assert.equal(en[key], expected, `EN ${key}`)
  }
})

scenario('strings-ru', () => {
  const ru = botMessages('ru')
  for (const [key, expected] of Object.entries(PLAN_3_4_RU)) {
    assert.equal(ru[key], expected, `RU ${key}`)
  }
})

scenario('context-redraw', async () => {
  const { world, mutateCalls } = settingsContextWorld({
    projectionValues: { contextPressure: { contextWindow: 1_000_000, projectedTokens: 40_000 } },
    userModelOptions: { 'deepseek-flash': { fast: false } },
    pinMergedAfterMutate: { modelOptions: { 'deepseek-flash': { fast: false, context: '200k' } } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.match(sentTexts(world.api).at(-1), /1M → 200k|1m → 200k/i)
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  assert.match(sentTexts(world.api).at(-1), /Flash · 200k · Low/)
  assert.doesNotMatch(sentTexts(world.api).at(-1), /from the next request|со следующего запроса/)
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:0$/))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  assert.equal(mutateCalls.length, 1)
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.match(sentTexts(world.api).at(-1), /200k/)
})

scenario('context-write', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  assert.equal(mutateCalls.length, 1)
  assert.deepEqual(mutateCalls[0].ops[0].value['deepseek-flash']?.context, '1m')
})

scenario('context-warn-low-fill', async () => {
  const messages = botMessages('en')
  const view = renderContextTiersMenu({
    tiers: ['200k', '1m'],
    selected: '1m',
    fallbackId: '1m',
    explicitTier: undefined,
    menuId: 'm',
    messages,
    usedTokens: 40_000,
  })
  assert.doesNotMatch(view.text, /smaller than the current fill/)
  const warned = view.markup.inline_keyboard.flat().find((row) => String(row.text).includes('⚠️'))
  assert.equal(warned, undefined)
  const { world } = settingsContextWorld({
    projectionValues: { contextPressure: { contextWindow: 1_000_000, projectedTokens: 40_000 } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  assert.doesNotMatch(sentTexts(world.api).at(-1), /smaller than the current fill|меньше текущей заполненности/i)
})

scenario('context-warn', async () => {
  const messages = botMessages('en')
  const view = renderContextTiersMenu({
    tiers: ['200k', '1m'],
    selected: '1m',
    fallbackId: '1m',
    explicitTier: '1m',
    menuId: 'm',
    messages,
    usedTokens: 450_000,
  })
  assert.match(view.text, /smaller than the current fill/)
  const warned = view.markup.inline_keyboard.flat().find((row) => String(row.text).includes('⚠️'))
  assert.ok(warned !== undefined)
  const { world } = settingsContextWorld({
    projectionValues: { contextPressure: { contextWindow: 1_000_000, projectedTokens: 450_000 } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const small = lastKeyboard(world.api).flat().find((row) => String(row.text).startsWith('⚠️'))
  assert.ok(small !== undefined)
  await world.bot.handle(readUpdate(press('42', '42', small.callback_data)))
  const ack = sentTexts(world.api).find((line) => /may compact history|может сжать|smaller than this chat/i.test(line))
  assert.ok(ack !== undefined)
})

scenario('context-tier-max-unsorted', () => {
  assert.equal(resolvePreferredContextTier(['1m', '200k'], 'max'), '1m')
  assert.equal(resolvePreferredContextTier(['1m', '200k'], '1M'), '1m')
  assert.equal(resolvePreferredContextTier(['200k', '1m'], 'max'), '1m')
})

scenario('context-default-unset', async () => {
  const { world, mutateCalls } = settingsContextWorld({
    userModelOptions: { 'deepseek-flash': { fast: false, context: '1m' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const defaultBtn = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':d'))
  await world.bot.handle(readUpdate(press('42', '42', defaultBtn.callback_data)))
  assert.equal(mutateCalls.length, 1)
  const op = mutateCalls[0].ops[0]
  if (op.op === 'set') {
    assert.equal(op.value['deepseek-flash']?.context, undefined)
  } else {
    assert.equal(op.op, 'unset')
  }
})

scenario('context-single-checkmark', () => {
  const messages = botMessages('en')
  const explicit = renderContextTiersMenu({
    tiers: ['200k', '1m'],
    selected: '1m',
    fallbackId: '1m',
    explicitTier: '1m',
    menuId: 'm',
    messages,
    usedTokens: 40_000,
  })
  const explicitChecks = explicit.markup.inline_keyboard.flat().filter((row) => String(row.text).includes('✓'))
  assert.equal(explicitChecks.length, 1)
  assert.match(String(explicitChecks[0].text), /1m/)
  const implicit = renderContextTiersMenu({
    tiers: ['200k', '1m'],
    selected: '1m',
    fallbackId: '1m',
    explicitTier: undefined,
    menuId: 'm',
    messages,
    usedTokens: 40_000,
  })
  const implicitChecks = implicit.markup.inline_keyboard.flat().filter((row) => String(row.text).includes('✓'))
  assert.equal(implicitChecks.length, 1)
  assert.match(String(implicitChecks[0].text), /Default/)
})

scenario('context-default-label', async () => {
  const messages = botMessages('en')
  const prev = process.env.DSH_CURSOR_CONTEXT
  process.env.DSH_CURSOR_CONTEXT = '200k'
  try {
    const { world } = settingsContextWorld()
    world.bot.start()
    await flush()
    await world.bot.handle(readUpdate(message('42', '42', '/new')))
    await world.bot.handle(readUpdate(message('42', '42', '/settings')))
    await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
    const button = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':d'))
    assert.ok(button !== undefined)
    assert.match(String(button.text), /Default \(200k\)/)
  } finally {
    if (prev === undefined) delete process.env.DSH_CURSOR_CONTEXT
    else process.env.DSH_CURSOR_CONTEXT = prev
  }
  const line = formatContextStatusLine({ selected: '256k', measured: 256000 }, messages)
  assert.equal(line, '256k')
})

scenario('context-model-changed', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const menuId = settingsContextButton(world.api).callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  world.controller.selection = { provider: 'deepseek', model: 'deepseek-pro', reasoningEffort: 'low' }
  await world.bot.handle(readUpdate(press('42', '42', `k:${menuId}:0`)))
  const stale = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(stale?.params?.text ?? ''), /out of date|устарел/i)
})

scenario('context-hidden', async () => {
  const { world } = fastProviderWorld({
    userModelOptions: { 'deepseek-flash': { fast: false } },
    baseModelOptions: { 'deepseek-flash': { context: '256k' } },
    services: {
      settings: {
        describe: () => [{
          ns: 'llm-deepseek',
          revision: 1,
          value: {
            liveCatalog: [{ id: 'deepseek-flash', hasFast: true, contextTiers: [{ id: '256k', tokens: 256000 }] }],
            modelOptions: { 'deepseek-flash': { context: '256k' } },
          },
          user: {},
          base: {},
        }],
      },
      llm: { listConfigurableProviders: () => [{ provider: 'deepseek', settingsNs: 'llm-deepseek', settingsPath: [] }] },
    },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  assert.equal(settingsContextButton(world.api), undefined)
})

scenario('context-cache-reset', async () => {
  let resolveCount = 0
  const { world, mutateCalls } = settingsContextWorld({
    services: {
      llm: {
        listConfigurableProviders: () => [{ provider: 'deepseek', settingsNs: 'llm-deepseek', settingsPath: [] }],
        async resolveModelInfo () {
          resolveCount += 1
          return { context: { contextWindow: resolveCount === 1 ? 1_000_000 : 200_000 } }
        },
      },
    },
    projectionValues: {},
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const key = 'deepseek\u0000deepseek-flash'
  await world.bot.headerFor('42', 'answer')
  assert.equal(world.bot.headerWindows.get(key), 1_000_000)
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:0$/))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  assert.equal(mutateCalls.length, 1)
  await world.bot.headerFor('42', 'answer')
  assert.ok(resolveCount >= 2)
  assert.equal(world.bot.headerWindows.get(key), 200_000)
})

scenario('fast-line', async () => {
  const { world } = settingsContextWorld({ userModelOptions: { 'deepseek-flash': { fast: true, context: '256k' } } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/status')))
  assert.match(sentTexts(world.api).at(-1), /Fast mode: on/)
})

scenario('preset-blank-registry', async () => {
  const { world } = settingsContextWorld({
    workspaces: [{ id: 'ws-reg', path: '/tmp/ws', sessionIds: ['new-1'] }],
  })
  world.controller.create = async (request = {}) => {
    world.controller.createCalls.push(request)
    return { sessionId: request.sessionId ?? 'new-1', agentPreset: request.agentPreset }
  }
  world.controller.sessions = [{ sessionId: 'new-1', blank: true, workspaceId: 'ws-reg', projections: { values: { title: '' } } }]
  world.records.set(CHAT_RECORD, { kind: 'grant', payload: { version: 1, chats: { 42: 'new-1' }, locales: {}, workspaces: {} } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[0].callback_data)))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[1].callback_data)))
  const req = world.controller.createCalls.at(-1)
  assert.equal(req?.workspaceId, 'ws-reg')
  assert.equal(req?.cwd, undefined)
})

scenario('preset-blank-cwd', async () => {
  const { world } = settingsContextWorld({
    agentPresetReturn: (request) => ({ sessionId: request.sessionId ?? 's-blank', agentPreset: request.agentPreset }),
  })
  world.controller.sessions = [{ sessionId: 's-blank', blank: true, cwd: '/tmp/project', workspaceId: 'ws1', projections: { values: { title: '' } } }]
  world.records.set(CHAT_RECORD, { kind: 'grant', payload: { version: 1, chats: { 42: 's-blank' }, locales: {}, workspaces: {} } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[1].callback_data)))
  const lastCreate = world.controller.createCalls.at(-1)
  assert.equal(lastCreate?.cwd, '/tmp/project')
  assert.equal(lastCreate?.workspaceId, undefined)
})

scenario('preset-started', async () => {
  const { world } = settingsContextWorld({
    agentPresetReturn: (request) => ({ sessionId: 'new-started', agentPreset: request.agentPreset }),
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const prior = world.bot.bindings.get('42')
  const session = world.controller.sessions.find((entry) => entry.sessionId === prior)
  assert.ok(session !== undefined, `bound session ${prior}`)
  session.blank = false
  session.cwd = '/tmp/ws'
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  assert.match(sentTexts(world.api).at(-1), /fixed by the first message/)
  const cordis = lastKeyboard(world.api).flat().find((row) => /Cordis/i.test(String(row.text)))
  await world.bot.handle(readUpdate(press('42', '42', cordis.callback_data)))
  await flush()
  const created = world.controller.createCalls.find((call) => call.agentPreset === 'cordis')
  assert.ok(created !== undefined)
  assert.equal(created.sessionId, undefined)
  assert.equal(created.cwd, '/tmp/ws')
  assert.notEqual(world.bot.bindings.get('42'), prior)
})

scenario('preset-explicit', async () => {
  const { world } = settingsContextWorld({
    projectionValues: { agentPreset: 'cordis' },
    agentPresetReturn: (request) => ({ sessionId: 's1', agentPreset: request.agentPreset }),
  })
  world.controller.sessions[0].sessionId = 's1'
  world.controller.sessions[0].blank = false
  world.records.set(CHAT_RECORD, { kind: 'grant', payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: {} } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[1].callback_data)))
  const note = sentTexts(world.api).find((t) => /Creator mode|Agent mode/.test(t))
  assert.ok(note !== undefined)
})

scenario('preset-errors', async () => {
  const { world } = settingsContextWorld()
  const baseCreate = world.controller.create.bind(world.controller)
  world.controller.create = async (request) => {
    if (request.agentPreset !== undefined) throw new Error('create refused')
    return baseCreate(request)
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[1].callback_data)))
  const stale = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(stale?.params?.text ?? ''), /Could not change the agent mode/)
})

scenario('preset-raced', async () => {
  const { world } = settingsContextWorld()
  world.controller.create = async (request) => {
    await new Promise((resolve) => { setTimeout(resolve, 80) })
    return { sessionId: request.sessionId ?? 's1', agentPreset: request.agentPreset }
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const data = lastKeyboard(world.api).flat()[1].callback_data
  const first = world.bot.handle(readUpdate(press('42', '42', data)))
  await world.bot.handle(readUpdate(press('42', '42', data)))
  const busy = world.api.filter((call) => call.method === 'answerCallbackQuery').map((call) => call.params?.text).filter(Boolean)
  assert.ok(busy.some((line) => /still being handled|ещё выполняется/.test(String(line))))
  await first
  await flush()
})

scenario('preset-not-applied', async () => {
  const { world } = settingsContextWorld({
    agentPresetReturn: () => ({ sessionId: 'new-mismatch', agentPreset: 'standard' }),
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const prior = world.bot.bindings.get('42')
  const started = world.controller.sessions.find((entry) => entry.sessionId === prior)
  assert.ok(started !== undefined, `bound session ${prior}`)
  started.blank = false
  started.cwd = '/tmp/project'
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const cordis = lastKeyboard(world.api).flat().find((row) => /Cordis/i.test(String(row.text)))
  await world.bot.handle(readUpdate(press('42', '42', cordis.callback_data)))
  await flush()
  const edited = world.api.filter((call) => call.method === 'editMessageText')
    .map((call) => call.params?.text ?? '')
    .find((line) => /was not applied|не применён/i.test(String(line)))
  assert.ok(edited !== undefined)
  assert.equal(world.bot.bindings.get('42'), 'new-mismatch')
  assert.notEqual(world.bot.bindings.get('42'), prior)
})

scenario('preset-same-chat-defensive', async () => {
  // Defensive (plan): same bound chat / sessionId, but create returns another agentPreset.
  const { world } = settingsContextWorld({
    workspaces: [{ id: 'ws1', title: 'Demo', path: '/tmp/project', sessionIds: ['s1'] }],
    agentPresetReturn: (request) => ({
      sessionId: request.sessionId ?? 's1',
      agentPreset: 'standard',
    }),
  })
  world.controller.sessions[0].sessionId = 's1'
  world.controller.sessions[0].blank = false
  world.controller.sessions[0].workspaceId = 'ws1'
  world.records.set(CHAT_RECORD, { kind: 'grant', payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: {} } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const row = lastKeyboard(world.api).flat().find((btn) => /cordis|Creator/i.test(String(btn.text)))
  assert.ok(row !== undefined)
  await world.bot.handle(readUpdate(press('42', '42', row.callback_data)))
  await flush()
  const popup = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)?.params?.text
  const body = sentTexts(world.api).at(-1)
  assert.match(`${String(popup ?? '')} ${String(body ?? '')}`, /was not applied|не применён/i)
})

scenario('preset-hidden', async () => {
  const { world } = fastProviderWorld({ services: { agentPresets: undefined } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  assert.equal(settingsPresetShortcut(world.api), undefined)
  const oldId = world.bot.menus.put('42', { kind: 'agent-presets', sessionId: world.bot.bindings.get('42'), presets: [{ id: 'cordis' }] })
  await world.bot.handle(readUpdate(press('42', '42', `e:${oldId}:0`)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer?.params?.text ?? ''), /out of date|устарел/i)
})

scenario('preset-conflict', async () => {
  const err = Object.assign(new Error('settings conflict'), { code: 'SETTINGS_CONFLICT' })
  const { world } = settingsContextWorld()
  const baseCreate = world.controller.create.bind(world.controller)
  world.controller.create = async (request) => {
    if (request.agentPreset !== undefined) throw err
    return baseCreate(request)
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[1].callback_data)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer?.params?.text ?? ''), /was not applied|не применён/i)
})

scenario('preset-no-place', async () => {
  const { world } = settingsContextWorld({ noArchive: true, injectDefaultCwd: false })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const session = world.controller.sessions.at(-1)
  session.blank = false
  delete session.workspaceId
  delete session.cwd
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api).flat()[1].callback_data)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer?.params?.text ?? ''), /Could not tell this chat's workspace|определить рабочую область/i)
})

scenario('team-toggle', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('t:'))
  await world.bot.handle(readUpdate(press('42', '42', toggle.callback_data)))
  assert.equal(agentTeams.calls.length, 1)
  assert.deepEqual(agentTeams.calls[0][0], { id: `agent:${sessionId}`, sessionId })
  assert.equal(agentTeams.calls[0][1], true)
  assert.equal(world.controller.resolveAgentCalls.at(-1), sessionId)
})

scenario('team-resolve-error', async () => {
  const { world } = settingsContextWorld()
  world.controller.resolveAgent = async () => ({ error: 'no agent' })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('t:'))
  await world.bot.handle(readUpdate(press('42', '42', toggle.callback_data)))
  const answer = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(answer?.params?.text ?? ''), /Could not change teamwork|no agent/)
})

scenario('team-hidden', async () => {
  const { world } = settingsContextWorld({ services: { agentTeams: undefined } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  assert.ok(lastKeyboard(world.api).flat().every((row) => !String(row.callback_data).startsWith('t:')))
})

scenario('kind-check', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const refresh = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':r'))
  const settingsId = refresh.callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const contextId = lastKeyboard(world.api).flat()[0].callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', `s:${settingsId}:e`)))
  const agentMenuId = lastKeyboard(world.api).flat()[0].callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', `k:${settingsId}:0`)))
  let stale = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(stale?.params?.text ?? ''), /out of date|устарел/i)
  await world.bot.handle(readUpdate(press('42', '42', `e:${contextId}:0`)))
  stale = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(stale?.params?.text ?? ''), /out of date|устарел/i)
  await world.bot.handle(readUpdate(press('42', '42', `t:${agentMenuId}:1`)))
  stale = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.match(String(stale?.params?.text ?? ''), /out of date|устарел/i)
})

scenario('double-tap', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':1'))
  await Promise.all([
    world.bot.handle(readUpdate(press('42', '42', tier.callback_data))),
    world.bot.handle(readUpdate(press('42', '42', tier.callback_data))),
  ])
  await flush()
  assert.equal(mutateCalls.length, 1)
  const busy = world.api.filter((call) => call.method === 'answerCallbackQuery').map((c) => c.params?.text).filter(Boolean)
  assert.ok(busy.some((line) => /still being handled|ещё выполняется/.test(String(line))))
})

function pushOtherBindingSession (world, sessionId = 's-other') {
  world.controller.sessions.push({
    sessionId,
    origin: 'main',
    blank: true,
    projections: { values: { title: 'Other chat' } },
  })
  world.bot.bindings.set('42', sessionId)
}

async function assertStaleBindingPress (world, mutateCalls, callbackData) {
  const editsBefore = world.api.filter((call) => call.method === 'editMessageText').length
  const sendsBefore = world.api.filter((call) => call.method === 'sendMessage').length
  const createsBefore = world.controller.createCalls.length
  const mutatesBefore = mutateCalls.length
  await world.bot.handle(readUpdate(press('42', '42', callbackData)))
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').length, editsBefore)
  assert.equal(world.api.filter((call) => call.method === 'sendMessage').length, sendsBefore)
  assert.equal(world.controller.createCalls.length, createsBefore)
  assert.equal(mutateCalls.length, mutatesBefore)
}

function tieredProviderSettings (layers = {}) {
  const catalog = [{
    id: 'deepseek-flash',
    hasFast: true,
    contextTiers: ['256k', '500k'],
  }]
  const llm = {
    listConfigurableProviders: () => [{
      provider: 'deepseek',
      settingsNs: 'llm-deepseek',
      settingsPath: [],
    }],
  }
  let revision = 1
  const settings = {
    describe: () => [{
      ns: 'llm-deepseek',
      revision,
      value: {
        liveCatalog: catalog,
        modelOptions: { 'deepseek-flash': { fast: false } },
        ...(layers.valueExtras ?? {}),
      },
      user: {
        modelOptions: { 'deepseek-flash': { fast: false } },
        ...(layers.user ?? {}),
      },
      base: {
        modelOptions: {},
        ...(layers.base ?? {}),
      },
    }],
    async mutate () {
      revision += 1
    },
  }
  return { settings, llm }
}

scenario('stale-binding-k', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:0$/))
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, tier.callback_data)
})

scenario('stale-binding-s', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const refresh = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':r'))
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, refresh.callback_data)
})

scenario('stale-binding-s-m', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const model = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':m'))
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, model.callback_data)
})

scenario('stale-binding-s-e', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const preset = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':e'))
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, preset.callback_data)
})

scenario('stale-binding-s-a', async () => {
  const { world, mutateCalls } = settingsContextWorld({
    services: { permissionPresets: fakePermissionPresets() },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const access = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':a'))
  assert.ok(access !== undefined)
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, access.callback_data)
})

scenario('stale-binding-e', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const pick = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('e:'))
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, pick.callback_data)
})

scenario('stale-binding-t', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('t:'))
  pushOtherBindingSession(world)
  await assertStaleBindingPress(world, mutateCalls, toggle.callback_data)
})

scenario('team-button-label', () => {
  const messages = botMessages('en')
  const offView = renderSettings({
    facts: { teamEnabled: false },
    menuId: 'm',
    messages,
    offered: { team: true },
  })
  const onView = renderSettings({
    facts: { teamEnabled: true },
    menuId: 'm',
    messages,
    offered: { team: true },
  })
  const offBtn = offView.markup.inline_keyboard.flat().find((row) => String(row.callback_data).startsWith('t:'))
  const onBtn = onView.markup.inline_keyboard.flat().find((row) => String(row.callback_data).startsWith('t:'))
  assert.match(String(offBtn.text), /off → on/)
  assert.match(String(onBtn.text), /on → off/)
  assert.equal(offBtn.callback_data.endsWith(':1'), true)
  assert.equal(onBtn.callback_data.endsWith(':0'), true)
})

scenario('context-status-untrusted-preference', () => {
  const messages = botMessages('en')
  const line = formatContextStatusLine({
    selected: '500k',
    selectedTokens: 500000,
    measured: 256000,
    trustSelected: false,
  }, messages)
  assert.equal(line, '256k')
  assert.doesNotMatch(line, /→/)
})

scenario('context-menu-explicit-tier', async () => {
  const tiered = tieredProviderSettings({
    user: { modelOptions: { 'deepseek-flash': { fast: false, context: '256k' } } },
  })
  const { world } = settingsContextWorld({ services: { ...tiered } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const rows = lastKeyboard(world.api).flat()
  const tier256 = rows.find((row) => /256k/.test(String(row.text)))
  const tier500 = rows.find((row) => /500k/.test(String(row.text)))
  assert.match(String(tier256?.text ?? ''), /✓/)
  assert.doesNotMatch(String(tier500?.text ?? ''), /✓/)
})

scenario('context-default-unreliable-ack', async () => {
  const messages = botMessages('en')
  const tiered = tieredProviderSettings()
  const { world } = settingsContextWorld({
    userModelOptions: { 'deepseek-flash': { fast: false } },
    projectionValues: {
      contextPressure: { contextWindow: 500000, projectedTokens: 400000 },
    },
    services: { ...tiered },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const defaultBtn = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':d'))
  assert.ok(defaultBtn !== undefined)
  assert.doesNotMatch(String(defaultBtn.text), /500k/)
  await world.bot.handle(readUpdate(press('42', '42', defaultBtn.callback_data)))
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  const text = String(edited?.params?.text ?? '')
  const plainDefault = messages.contextSet
    .replace('{model}', 'deepseek-flash')
    .replace('{tier}', messages.contextDefaultPlain)
  assert.ok(text.startsWith(plainDefault), `expected plain default ack, got: ${text.slice(0, 140)}`)
  assert.doesNotMatch(text.split('\n')[0], /500k|⚠️/)
})

scenario('stale-k-nav-foreign-kind', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const settingsId = lastKeyboard(world.api).flat().find((row) => row.callback_data.startsWith('s:')).callback_data.split(':')[1]
  const editsBefore = world.api.filter((call) => call.method === 'editMessageText').length
  await world.bot.handle(readUpdate(press('42', '42', `k:${settingsId}:nav`)))
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').length, editsBefore)
  assert.match(
    String(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)?.params?.text ?? ''),
    /out of date|устарел/i,
  )
})

scenario('stale-k-nav-expired', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const nav = settingsContextButton(world.api)
  const menuId = nav.callback_data.split(':')[1]
  world.bot.menus.byId.get(menuId).at = Date.now() - MENU_TTL_MS - 1
  const editsBefore = world.api.filter((call) => call.method === 'editMessageText').length
  await world.bot.handle(readUpdate(press('42', '42', nav.callback_data)))
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').length, editsBefore)
  assert.match(
    String(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)?.params?.text ?? ''),
    /out of date|устарел/i,
  )
})

scenario('stale-k-nav-evicted', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const nav = settingsContextButton(world.api)
  const contextMenuId = nav.callback_data.split(':')[1]
  assert.ok(world.bot.menus.byId.has(contextMenuId))
  for (let i = 0; i < MENU_CAP; i += 1) {
    world.bot.menus.put('42', { kind: 'eviction-probe', i })
  }
  assert.equal(world.bot.menus.byId.has(contextMenuId), false)
  const editsBefore = world.api.filter((call) => call.method === 'editMessageText').length
  await world.bot.handle(readUpdate(press('42', '42', nav.callback_data)))
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').length, editsBefore)
  assert.match(
    String(world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)?.params?.text ?? ''),
    /out of date|устарел/i,
  )
})

scenario('context-unknown-no-guessed-tier', async () => {
  const tiered = tieredProviderSettings()
  const { world } = settingsContextWorld({
    userModelOptions: { 'deepseek-flash': { fast: false } },
    baseModelOptions: {},
    projectionValues: {
      contextPressure: { contextWindow: 256000, projectedTokens: 12_000 },
    },
    services: { ...tiered },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const text = sentTexts(world.api).at(-1)
  assert.doesNotMatch(text, /500k/)
  assert.doesNotMatch(text, /→|from the next request|со следующего запроса/)
  assert.match(text, /Flash · 256k · Low/)
  const windowBtn = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':nav'))
  assert.match(String(windowBtn?.text ?? ''), /256k/)
  assert.doesNotMatch(String(windowBtn?.text ?? ''), /500k/)
  await world.bot.handle(readUpdate(press('42', '42', windowBtn.callback_data)))
  const menuText = sentTexts(world.api).at(-1)
  assert.doesNotMatch(menuText, /Default \(500k\)/)
  assert.match(lastKeyboard(world.api).flat()[0].text, /^Default( ✓)?$/)
})

scenario('context-preference-min', () => {
  assert.equal(resolvePreferredContextTier(['256k', '500k'], 'min'), '256k')
  assert.deepEqual(readContextPreference({ context: 'min' }), { preference: 'min', fallbackLabelReliable: true })
  assert.equal(readContextPreference({}).fallbackLabelReliable, false)
  const messages = botMessages('en')
  const labeled = renderContextTiersMenu({
    tiers: ['256k', '500k'],
    selected: '256k',
    fallbackId: '256k',
    fallbackLabelReliable: true,
    menuId: 'm',
    messages,
    usedTokens: 10_000,
  })
  assert.match(labeled.markup.inline_keyboard.flat()[0].text, /Default \(256k\)/)
  const plain = renderContextTiersMenu({
    tiers: ['256k', '500k'],
    selected: '500k',
    fallbackId: '500k',
    fallbackLabelReliable: false,
    menuId: 'm',
    messages,
    usedTokens: 10_000,
  })
  assert.match(plain.markup.inline_keyboard.flat()[0].text, /^Default( ✓)?$/)
  assert.equal(formatContextDefaultLabel(messages, '500k', false), 'Default')
})

scenario('settings-ack-after-team-toggle', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^t:.*:1$/))
  await world.bot.handle(readUpdate(press('42', '42', toggle.callback_data)))
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  const text = String(edited?.params?.text ?? '')
  assert.match(text, /Agent teamwork.*on/i)
  assert.match(text, /next step|More agents/i)
  assert.match(text, /Chat settings/)
})

scenario('settings-ack-after-context-tier', async () => {
  const messages = botMessages('en')
  const tiered = tieredProviderSettings()
  const { world } = settingsContextWorld({
    userModelOptions: { 'deepseek-flash': { fast: false, context: '256k' } },
    services: { ...tiered },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const plainMenu = String(sentTexts(world.api).at(-1) ?? '')
  assert.doesNotMatch(plainMenu, /Window for .+:.+— in every chat on this model\./)
  assert.doesNotMatch(plainMenu, /Окно для .+:.+— во всех чатах этой модели\./)
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  const text = String(edited?.params?.text ?? '')
  const expectedAck = messages.contextSet
    .replace('{model}', 'deepseek-flash')
    .replace('{tier}', '500k')
  assert.ok(text.startsWith(expectedAck), `banner must start with context ack, got: ${text.slice(0, 120)}`)
  assert.match(text, /\n\n⚙️ Chat settings/)
})

scenario('settings-ack-after-preset', async () => {
  const messages = botMessages('en')
  const { world } = settingsContextWorld({
    agentPresetReturn: (request) => ({ sessionId: 's1', agentPreset: request.agentPreset }),
  })
  world.controller.sessions[0].sessionId = 's1'
  world.controller.sessions[0].blank = false
  world.records.set(CHAT_RECORD, { kind: 'grant', payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: {} } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const plainMenu = String(sentTexts(world.api).at(-1) ?? '')
  const presetAck = messages.presetSetHere.replace('{mode}', agentPresetDisplayName('cordis', messages))
  assert.doesNotMatch(plainMenu, new RegExp(`^${presetAck.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const cordis = lastKeyboard(world.api).flat().find((row) => /Cordis|Creator/i.test(String(row.text)))
  await world.bot.handle(readUpdate(press('42', '42', cordis.callback_data)))
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  const text = String(edited?.params?.text ?? '')
  assert.ok(text.startsWith(presetAck), `banner must start with preset ack, got: ${text.slice(0, 120)}`)
  assert.match(text, /\n\n⚙️ Chat settings/)
})

scenario('settings-frozen-context-hides-without-tiers', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const contextBtn = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:nav$/))
  assert.ok(contextBtn, 'context button is offered on first draw')
  const origTier = world.bot.contextTierOf.bind(world.bot)
  world.bot.contextTierOf = () => ({ offered: false, tiers: [] })
  const refresh = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':r'))
  await world.bot.handle(readUpdate(press('42', '42', refresh.callback_data)))
  const staleContext = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:nav$/))
  assert.equal(staleContext, undefined, 'settings-frozen-context-hides-without-tiers: no dead context row after refresh')
  world.bot.contextTierOf = origTier
})

scenario('menu-store-latest-offered', () => {
  const store = new MenuStore({ ttlMs: 1000, now: () => 0 })
  store.put('99', { kind: 'settings', offered: { context: false } })
  store.now = () => 1
  store.put('99', { kind: 'settings', offered: { context: true } })
  const latest = store.latestSettingsOffered('99')
  assert.equal(latest?.context, true, 'latestSettingsOffered picks the newest menu')
  store.now = () => 2001
  assert.equal(store.latestSettingsOffered('99'), undefined, 'latestSettingsOffered drops expired menus')
})

scenario('settings-refresh-frozen-layout', async () => {
  const { world } = settingsContextWorld()
  let pass = 0
  const orig = world.bot.settingsOffered.bind(world.bot)
  world.bot.settingsOffered = async (chatId) => {
    pass += 1
    if (pass <= 1) return { context: false, agentPreset: true, team: true, access: true }
    return { context: true, agentPreset: true, team: true, access: true }
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const layoutOf = (rows) => rows.map((row) => {
    const parts = String(row.callback_data).split(':')
    return `${parts[0]}:${parts[parts.length - 1]}`
  })
  const before = lastKeyboard(world.api).flat()
  assert.equal(before.some((row) => String(row.callback_data).match(/^k:[^:]+:nav$/)), false)
  const refresh = before.find((row) => String(row.callback_data).endsWith(':r'))
  await world.bot.handle(readUpdate(press('42', '42', refresh.callback_data)))
  const after = lastKeyboard(world.api).flat()
  assert.deepEqual(
    layoutOf(after),
    layoutOf(before),
    'settings-refresh-frozen-layout: refresh must not insert new keyboard rows',
  )
  world.bot.settingsOffered = orig
})

scenario('settings-late-services', async () => {
  const { world } = settingsContextWorld()
  const originalGet = world.bot.ctx.get.bind(world.bot.ctx)
  let servicesReady = false
  world.bot.ctx.get = (name) => {
    if ((name === 'settings' || name === 'llm') && !servicesReady) return undefined
    return originalGet(name)
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  assert.match(sentTexts(world.api).at(-1), /still loading|ещё загружаются/i)
  servicesReady = true
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  assert.match(sentTexts(world.api).at(-1), /Chat settings|Настройки чата/)
})

scenario('settings-late-services-keeps-banner', async () => {
  const messages = botMessages('en')
  const { world } = settingsContextWorld()
  const originalGet = world.bot.ctx.get.bind(world.bot.ctx)
  world.bot.ctx.get = (name) => {
    if (name === 'settings' || name === 'llm') return undefined
    return originalGet(name)
  }
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const banner = messages.contextSet.replace('{model}', 'deepseek-flash').replace('{tier}', '500k')
  await world.bot.refreshSettings('42', messages, 77, banner)
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  const text = String(edited?.params?.text ?? '')
  assert.match(text, new RegExp(`^${banner.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
  assert.match(text, /still loading|Services are still loading/i)
})

scenario('stale-binding-k-nav', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const nav = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':nav'))
  pushOtherBindingSession(world)
  const editsBefore = world.api.filter((call) => call.method === 'editMessageText').length
  await world.bot.handle(readUpdate(press('42', '42', nav.callback_data)))
  assert.equal(world.api.filter((call) => call.method === 'editMessageText').length, editsBefore)
})

scenario('team-resolve-agent-string', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const sessionId = world.bot.bindings.get('42')
  assert.equal(typeof sessionId, 'string')
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('t:'))
  await world.bot.handle(readUpdate(press('42', '42', toggle.callback_data)))
  assert.equal(world.controller.resolveAgentCalls.length, 1)
  const resolveArg = world.controller.resolveAgentCalls[0]
  assert.equal(typeof resolveArg, 'string')
  assert.equal(resolveArg, sessionId)
  assert.equal(agentTeams.calls.length, 1)
  assert.deepEqual(agentTeams.calls[0][0], { id: `agent:${sessionId}`, sessionId })
  assert.equal(agentTeams.calls[0][1], true)
})

scenario('settings-busy-after-stale-k', async () => {
  const { world, mutateCalls } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  await world.bot.handle(readUpdate(press('42', '42', 'k:does-not-exist:0')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).match(/^k:[^:]+:1$/))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  assert.equal(mutateCalls.length, 1)
})

scenario('settings-busy-after-stale-e', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld({
    agentPresetReturn: (request) => ({
      sessionId: 'new-after-stale-e',
      agentPreset: request.agentPreset,
    }),
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const prior = world.bot.bindings.get('42')
  const session = world.controller.sessions.find((entry) => entry.sessionId === prior)
  assert.ok(session !== undefined)
  session.blank = false
  session.cwd = '/tmp/project'
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const agentMenuId = lastKeyboard(world.api).flat()[0].callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', `e:does-not-exist:0`)))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const cordis = lastKeyboard(world.api).flat().find((row) => /Cordis/i.test(String(row.text)))
  await world.bot.handle(readUpdate(press('42', '42', cordis.callback_data)))
  await flush()
  const created = world.controller.createCalls.find((call) => call.agentPreset === 'cordis')
  assert.ok(created !== undefined)
  assert.equal(created.sessionId, undefined)
})

scenario('settings-busy-after-stale-t', async () => {
  agentTeams.calls = []
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('t:'))
  const toggleId = toggle.callback_data.split(':')[1]
  await world.bot.handle(readUpdate(press('42', '42', `t:does-not-exist:1`)))
  await world.bot.handle(readUpdate(press('42', '42', `t:${toggleId}:1`)))
  assert.equal(agentTeams.calls.length, 1)
})

scenario('preset-running-new-chat', async () => {
  const { world } = settingsContextWorld({
    agentPresetReturn: (request) => ({ sessionId: 'new-running', agentPreset: request.agentPreset }),
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  const prior = world.bot.bindings.get('42')
  const session = world.controller.sessions.find((entry) => entry.sessionId === prior)
  assert.ok(session !== undefined)
  session.blank = false
  session.cwd = '/tmp/ws'
  world.controller.runState = { running: true, queue: [], pendingInput: [] }
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsPresetShortcut(world.api).callback_data)))
  const cordis = lastKeyboard(world.api).flat().find((row) => /Cordis/i.test(String(row.text)))
  await world.bot.handle(readUpdate(press('42', '42', cordis.callback_data)))
  await flush()
  const created = world.controller.createCalls.find((call) => call.agentPreset === 'cordis')
  assert.ok(created !== undefined)
  assert.equal(created.sessionId, undefined)
  assert.notEqual(world.bot.bindings.get('42'), prior)
  const refusal = sentTexts(world.api).find((line) => /was not applied.*running|идёт ход/i.test(String(line)))
  assert.equal(refusal, undefined)
})

scenario('denied', async () => {
  const { world } = settingsContextWorld({ users: ['42'] })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const toggle = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('t:'))
  const callsBefore = agentTeams.calls.length
  const deniedAt = world.api.length
  await world.bot.handle(readUpdate(press('99', '99', toggle.callback_data)))
  const deniedCalls = world.api.slice(deniedAt)
  assert.deepEqual(deniedCalls.map((call) => call.method), ['answerCallbackQuery'], 'an outsider callback is only answerCallbackQuery')
  assert.equal(Object.hasOwn(deniedCalls[0].params, 'text'), false, 'an outsider callback has no text field')
  assert.equal(agentTeams.calls.length, callsBefore, 'an account outside the allowlist does not change teamwork')
})

scenario('callbacks-fit', () => {
  const messages = botMessages('en')
  const view = renderSettings({
    facts: { contextTierLabel: '256k', teamEnabled: false },
    menuId: 'menu.1',
    messages,
    offered: { context: true, agentPreset: true, team: true, access: true },
    contextMenuId: 'ctx.1',
  })
  assertCallbacksFit(view.markup.inline_keyboard)
})

scenario('renderWorkspaceList uses shortPath when title is missing', () => {
  const entry = { id: 'bare', path: `${HOME}/bare`, sessionIds: [] }
  const messages = botMessages('en')
  const view = renderWorkspaceList({
    workspaces: [entry],
    currentSessionId: undefined,
    currentPath: undefined,
    home: HOME,
    menuId: 'm1',
    messages,
    total: 1,
    page: 1,
  })
  assert.match(view.text, /1\. ~\/bare — ~\/bare/)
  assert.equal(workspaceStatus(entry), 'ok')
  assert.equal(workspaceLabel(entry, HOME), `~/bare`)
})

scenario('settings text is compact', () => {
  const ru = botMessages('ru')
  const offered = { context: true, agentPreset: true, access: true, team: true }
  const full = {
    session: { title: 'Alpha' },
    workspace: '~/demo',
    modelName: 'Grok 4.7',
    model: { model: 'grok-4.7', reasoningEffort: 'high' },
    contextTierLabel: '500k',
    reasoning: { offered: true, effort: 'high', effortName: 'high' },
    fast: { offered: true, on: true },
    access: 'Авторевью',
    agentPreset: 'Режим PTC',
    agentTeam: true,
    teamEnabled: true,
  }
  const ruView = renderSettings({ facts: full, menuId: 'm', messages: ru, offered, contextMenuId: 'c' })
  assert.equal(ruView.text, [
    '⚙️ Настройки чата',
    '',
    'Alpha',
    'область: ~/demo',
    'Grok 4.7 · 500k · high · fast',
    'Авторевью',
    'Режим PTC',
    'Совместная работа агентов: включено',
  ].join('\n'))
  const en = botMessages('en')
  const enView = renderSettings({
    facts: {
      ...full,
      access: 'Auto review EXP',
      agentPreset: 'PTC mode',
    },
    menuId: 'm',
    messages: en,
    offered,
    contextMenuId: 'c',
  })
  assert.equal(enView.text, [
    '⚙️ Chat settings',
    '',
    'Alpha',
    'area: ~/demo',
    'Grok 4.7 · 500k · high · fast',
    'Auto review EXP',
    'PTC mode',
    'Agent teamwork: on',
  ].join('\n'))
  const sparse = renderSettings({
    facts: {
      session: { title: '' },
      model: { model: 'grok' },
      contextTierLabel: ru.headerUnknown,
      reasoning: { offered: false },
      fast: { offered: true, on: false },
    },
    menuId: 'm',
    messages: ru,
    offered: {},
  })
  assert.equal(sparse.text, [
    '⚙️ Настройки чата',
    '',
    'Чат',
    'grok',
  ].join('\n'))
  assert.doesNotMatch(ruView.text, /Чат:|Модель|Доступ:|Рабочая область|Режим агента|Окно и Быстрый/)
  const off = renderSettings({
    facts: {
      session: { title: 'Alpha' },
      modelName: 'Grok 4.7',
      model: { model: 'grok-4.7' },
      reasoning: { offered: true, off: true, effort: 'off', effortName: 'off' },
      fast: { offered: true, on: false },
      access: ru.headerUnknown,
      agentPreset: '',
    },
    menuId: 'm',
    messages: ru,
    offered: {},
  })
  assert.equal(off.text, [
    '⚙️ Настройки чата',
    '',
    'Alpha',
    'Grok 4.7',
  ].join('\n'))
  const keys = enView.markup.inline_keyboard.flat().map((row) => row.callback_data)
  assert.deepEqual(keys, ['s:m:m', 'k:c:nav', 's:m:e', 's:m:a', 't:m:0', 's:m:r'])
})

scenario('agent mode change edits the open settings message', async () => {
  const { world } = settingsContextWorld({
    agentPresetReturn: (request) => ({ sessionId: 's1', agentPreset: request.agentPreset }),
  })
  world.controller.sessions[0].sessionId = 's1'
  world.controller.sessions[0].blank = false
  world.records.set(CHAT_RECORD, { kind: 'grant', payload: { version: 1, chats: { 42: 's1' }, locales: {}, workspaces: {} } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  const settingsId = 55
  const modeButton = settingsPresetShortcut(world.api)
  await world.bot.handle(readUpdate(press('42', '42', modeButton.callback_data, settingsId)))
  const listId = 77
  const mark = world.api.length
  const cordis = lastKeyboard(world.api).flat().find((row) => /Cordis|Creator/i.test(String(row.text)))
  await world.bot.handle(readUpdate(press('42', '42', cordis.callback_data, listId)))
  const during = world.api.slice(mark)
  assert.equal(during.filter((call) => call.method === 'sendMessage').length, 0, 'mode change produces no new sendMessage')
  const settingsEdit = during.find((call) => call.method === 'editMessageText' && call.params.message_id === settingsId)
  assert.ok(settingsEdit !== undefined, 'mode change edits the existing settings message')
  assert.match(String(settingsEdit.params.text), /Agent mode: Creator mode/)
  assert.match(String(settingsEdit.params.text), /⚙️ Chat settings/)
  assert.ok(during.some((call) => call.method === 'deleteMessage' && call.params.message_id === listId), 'the mode list is deleted')
  assert.equal(
    during.some((call) => call.method === 'editMessageText' && call.params.message_id === listId && /Chat settings/.test(String(call.params.text ?? ''))),
    false,
    'the mode list is not rewritten into a settings card',
  )
})

scenario('a chosen chat removes the list', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const page = lastKeyboard(world.api)
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false)
  await world.bot.handle(readUpdate(press('42', '42', page[0][0].callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'Now working in: Alpha chat',
  )
})

scenario('an archived chat pick removes the list', async () => {
  const world = makeWorld({ archived: ['old-1'] })
  world.controller.sessions.push({ sessionId: 'old-1', origin: 'main', projections: { values: { title: 'Old chat' } } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/archive')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('a chosen workspace removes the list', async () => {
  const world = makeWorld({ workspaces: workspaceRows(1) })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('w:'))
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('a model choice removes the list', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  const pro = lastKeyboard(world.api)[1][0]
  await world.bot.handle(readUpdate(press('42', '42', pro.callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('a thinking level removes the model list', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/model')))
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false, 'the effort list is still the same screen')
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[1][0].callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('fast mode removes the model list', async () => {
  const { world } = fastProviderWorld()
  world.bot.start()
  await flush()
  await openFastMenuForFlash(world)
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false)
  const on = lastKeyboard(world.api)[0].find((key) => key.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', on.callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'Fast mode on for: Flash',
  )
  const surfaced = JSON.stringify(world.api.map((call) => call.params)) + world.warnings.join('\n')
  assert.equal(surfaced.includes('apiKey'), false)
  assert.equal(surfaced.includes('must-not-appear'), false)
})

scenario('an access choice removes the list', async () => {
  const presets = fakePermissionPresets({ catalog: CATALOG_FOUR })
  const world = makeWorld({ services: { permissionPresets: presets } })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 0).callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('cancelling access removes the confirmation', async () => {
  const presets = fakePermissionPresets()
  const world = makeWorld({
    services: { permissionPresets: presets },
    projectionValues: { permissions: { currentValue: 'workspace-write' } },
  })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/access')))
  await world.bot.handle(readUpdate(press('42', '42', accessPresetButton(world.api, 2).callback_data)))
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false, 'confirmation is still a selection screen')
  const cancel = lastKeyboard(world.api).flat().find((entry) => entry.callback_data.endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', cancel.callback_data)))
  assert.equal(presets.calls.length, 0)
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('a context choice updates settings in place', async () => {
  const { world } = settingsContextWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/new')))
  await world.bot.handle(readUpdate(message('42', '42', '/settings')))
  await world.bot.handle(readUpdate(press('42', '42', settingsContextButton(world.api).callback_data)))
  const tier = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).endsWith(':1'))
  await world.bot.handle(readUpdate(press('42', '42', tier.callback_data)))
  assert.equal(world.api.some((call) => call.method === 'deleteMessage'), false, 'the settings message stays')
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  assert.equal(edited.params.message_id, 55)
  assert.match(String(edited.params.text), /⚙️ Chat settings/)
  assert.match(String(edited.params.text), /Window for deepseek-flash/)
})

scenario('a chosen workspace names itself in the toast', async () => {
  const world = makeWorld({ workspaces: workspaceRows(1) })
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/workspace')))
  const pick = lastKeyboard(world.api).flat().find((row) => String(row.callback_data).startsWith('w:'))
  await world.bot.handle(readUpdate(press('42', '42', pick.callback_data)))
  assert.equal(
    world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1).params.text,
    'New chat in: Area 0 — ~/projects/ws-0',
  )
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
})

scenario('turning a chat page does not delete the list', async () => {
  const world = makeWorld()
  addChats(world, 11)
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  const next = lastKeyboard(world.api).at(-1).find((key) => key.callback_data.startsWith('g:'))
  const mark = world.api.length
  await world.bot.handle(readUpdate(press('42', '42', next.callback_data)))
  const during = world.api.slice(mark)
  assert.equal(during.some((call) => call.method === 'deleteMessage'), false, 'a page turn keeps the list')
  assert.equal(during.filter((call) => call.method === 'editMessageText').length, 1)
})

scenario('a selection screen older than 48 hours collapses', async () => {
  const world = makeWorld()
  world.bot.start()
  await flush()
  await world.bot.handle(readUpdate(message('42', '42', '/chats')))
  world.api.refuse.add('deleteMessage')
  const warned = world.warnings.length
  await world.bot.handle(readUpdate(press('42', '42', lastKeyboard(world.api)[0][0].callback_data)))
  assert.ok(world.api.some((call) => call.method === 'deleteMessage' && call.params.message_id === 55))
  const edited = world.api.filter((call) => call.method === 'editMessageText').at(-1)
  assert.equal(edited.params.message_id, 55)
  assert.equal(edited.params.text, 'Now working in: Alpha chat')
  assert.deepEqual(edited.params.reply_markup, { inline_keyboard: [] })
  const during = world.api.slice(world.api.findIndex((call) => call.method === 'deleteMessage'))
  assert.equal(during.filter((call) => call.method === 'sendMessage').length, 0, 'a refused delete sends nothing new')
  const popup = world.api.filter((call) => call.method === 'answerCallbackQuery').at(-1)
  assert.equal(popup.params.text, 'Now working in: Alpha chat')
  const later = world.warnings.slice(warned)
  assert.equal(later.length, 0)
  const visible = during.map((call) => JSON.stringify(call.params ?? {})).join('\n') + later.join('\n')
  assert.equal(/could not delete|message to delete|не удалось удалить/.test(visible), false, 'a refused delete shows no error text')
})

const planOnly = process.env.PLAN_ONLY === '1'
const planNames = planOnly
  ? new Set(String(process.env.PLAN_NAMES ?? '').split(',').filter((name) => name !== ''))
  : null

let failed = 0
let ran = 0
for (const { name, run } of scenarios) {
  if (planNames !== null && !planNames.has(name)) continue
  ran += 1
  try {
    await run()
    console.log(`ok   ${name}`)
  } catch (cause) {
    failed += 1
    console.error(`FAIL ${name}\n${cause?.stack ?? String(cause)}\n`)
  }
}

const total = planNames === null ? scenarios.length : ran
console.log(`bot: ${String(total - failed)}/${String(total)} scenarios passed`)
process.exit(failed === 0 ? 0 : 1)
