// Silence after the bot runtime is mounted.
//
// A group, a stranger and an unreadable allowlist used to be answered with a
// sentence. They must produce no sendMessage and no text-bearing Telegram call,
// and they must not run a turn. The owner's own private chat still gets the
// reply it got before. The Bot API is a fetch stub: nothing here dials Telegram.
//
//   node test/silent-refusals.mjs

import assert from 'node:assert/strict'

import { createTelegramBot } from '../bot-runtime.js'
import { readUpdate } from '../webhook.js'

// The same stand-in the rest of this suite uses. A realistic token in a public
// file is the kind of string scanners lift, so this one is obviously not a bot.
const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'

const scenarios = []

/** Register one case. Failures are reported together, the way `bot.mjs` does. */
function scenario (name, run) {
  scenarios.push({ name, run })
}

/** Let the runtime's fire-and-forget work settle. */
async function flush () {
  for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

/**
 * A Host the bot can mount, with every side effect recorded.
 *
 * @param options.users - allowlist. Defaults to the owner id `42`.
 * @param options.usersThrow - the allowlist read rejects.
 * @returns the bot and the recorders.
 */
function makeWorld (options = {}) {
  const executed = []
  const writes = []
  const warnings = []
  const calls = []
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(String(url))
    if (parsed.hostname !== 'api.telegram.org') {
      throw new Error(`unexpected host ${parsed.hostname}`)
    }
    const method = parsed.pathname.slice(parsed.pathname.lastIndexOf('/') + 1)
    const params = init === undefined || init.body === undefined ? {} : JSON.parse(String(init.body))
    calls.push({ method, params })
    return new Response(JSON.stringify({ ok: true, result: { message_id: calls.length } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const sessionController = new Proxy({}, {
    get (_target, prop) {
      if (prop === 'then' || typeof prop !== 'string') return undefined
      return () => {
        executed.push(prop)
        if (prop === 'create') return Promise.resolve({ sessionId: 'session-1' })
        if (prop === 'list') return Promise.resolve({ items: [] })
        if (prop === 'state') return Promise.resolve({ running: false, queue: [], pendingInput: [] })
        if (prop === 'projections') return Promise.resolve({ values: {} })
        if (prop === 'modelCatalog') return Promise.resolve({ groups: [] })
        return Promise.resolve(undefined)
      }
    },
  })
  const sideService = (name) => new Proxy({}, {
    get (_target, prop) {
      if (prop === 'then' || typeof prop !== 'string') return undefined
      return () => {
        executed.push(`${name}.${prop}`)
        return Promise.resolve(undefined)
      }
    },
  })
  const credentials = {
    async readRecord () { return undefined },
    async modifyRecord (key, mutate) {
      writes.push(`modify ${key}`)
      return await mutate(undefined)
    },
    async deleteRecord (key) {
      writes.push(`delete ${key}`)
    },
  }
  const bot = createTelegramBot({
    ctx: {
      credentials,
      sessionController,
      fileUploads: sideService('fileUploads'),
      userQuestions: sideService('userQuestions'),
      on () { return () => {} },
      get () { return undefined },
    },
    readToken: async () => TOKEN,
    readUsers: async () => {
      if (options.usersThrow === true) throw new Error('the allowlist is unreadable')
      return options.users ?? ['42']
    },
    logger: { warn (line) { warnings.push(line) } },
  })
  return { bot, executed, writes, warnings, calls }
}

/** Mount the runtime and forget the startup chatter, so the update stands alone. */
async function mounted (options) {
  const world = makeWorld(options)
  world.bot.start()
  await flush()
  world.mark = world.calls.length
  world.executed.length = 0
  world.writes.length = 0
  world.warnings.length = 0
  return world
}

/** Texts of `sendMessage` calls made while handling one update. */
function sendMessageTexts (calls) {
  return calls
    .filter((call) => call.method === 'sendMessage')
    .map((call) => call.params?.text)
}

/** Every Telegram call from one update that carried visible text. */
function textBearing (calls) {
  const found = []
  for (const call of calls) {
    const text = call.params?.text
    if (typeof text === 'string' && text !== '') found.push({ method: call.method, text })
    const markdown = call.params?.rich_message?.markdown
    if (typeof markdown === 'string' && markdown !== '') found.push({ method: call.method, text: markdown })
  }
  return found
}

/**
 * The refusal must be logged, and the line must not carry the chat, the account,
 * the token or the message.
 *
 * @param warnings - lines captured since mount.
 * @param leaked - substrings that must not appear.
 */
function assertQuietLogs (warnings, leaked) {
  for (const line of warnings) {
    assert.match(line, /^mobile access: telegram bot:/)
  }
  const blob = warnings.join('\n')
  for (const needle of leaked) {
    assert.equal(blob.includes(needle), false, `log contains ${JSON.stringify(needle)}`)
  }
}

/** One private text message, as Telegram delivers it. */
function textMessage ({ chatId, userId, text, chatType }) {
  return {
    update_id: 1,
    message: {
      message_id: 7,
      chat: { id: Number(chatId), type: chatType },
      from: { id: Number(userId), language_code: 'en' },
      text,
    },
  }
}

/** One pressed inline button. */
function button ({ chatId, userId, data, chatType }) {
  return {
    update_id: 2,
    callback_query: {
      id: 'cb-1',
      data,
      from: { id: Number(userId), language_code: 'en' },
      message: { message_id: 9, chat: { id: Number(chatId), type: chatType } },
    },
  }
}

/**
 * A message the mounted bot must not answer and must not act on.
 *
 * @param label - assertion prefix, also the scenario name when there is one room.
 * @param options - who sent it, and which log line is the refusal.
 */
async function expectSilentMessage (label, options) {
  const world = await mounted(options)
  const chatId = options.chatType === 'private' ? options.userId : '-100500'
  await world.bot.handle(readUpdate(textMessage({
    chatId,
    userId: options.userId,
    text: 'hello',
    chatType: options.chatType,
  })))
  const added = world.calls.slice(world.mark)
  assert.deepEqual(sendMessageTexts(added), [], `${label}: zero sendMessage`)
  assert.deepEqual(textBearing(added), [], `${label}: no text-bearing Telegram call`)
  assert.deepEqual(world.executed, [], `${label}: nothing executed`)
  assert.deepEqual(world.writes, [], `${label}: nothing stored`)
  assert.ok(world.warnings.some((line) => options.log(line)), `${label}: refusal reason logged`)
  assertQuietLogs(world.warnings, [TOKEN, 'hello', chatId, options.userId])
}

/**
 * A button the mounted bot must acknowledge without text and without running it.
 *
 * @param label - assertion prefix.
 * @param options - who pressed it, and which log line is the refusal.
 */
async function expectSilentCallback (label, options) {
  const world = await mounted(options)
  const chatId = options.chatType === 'private' ? options.userId : '-100500'
  await world.bot.handle(readUpdate(button({
    chatId,
    userId: options.userId,
    data: 'a:new',
    chatType: options.chatType,
  })))
  const added = world.calls.slice(world.mark)
  assert.deepEqual(sendMessageTexts(added), [], `${label}: zero sendMessage`)
  assert.deepEqual(textBearing(added), [], `${label}: no text-bearing Telegram call`)
  assert.deepEqual(world.executed, [], `${label}: nothing executed`)
  assert.deepEqual(world.writes, [], `${label}: nothing stored`)
  const answers = added.filter((call) => call.method === 'answerCallbackQuery')
  assert.equal(answers.length, 1, `${label}: the spinner is acknowledged`)
  assert.equal(answers[0].params.text, undefined, `${label}: callback answer has no text`)
  assert.ok(world.warnings.some((line) => options.log(line)), `${label}: refusal reason logged`)
  assertQuietLogs(world.warnings, [TOKEN, 'hello', 'a:new', chatId, options.userId])
}

scenario('group message after mount', async () => {
  for (const chatType of ['group', 'supergroup', 'channel']) {
    await expectSilentMessage(`${chatType} message after mount`, {
      chatType,
      userId: '42',
      log: (line) => line === 'mobile access: telegram bot: private only',
    })
  }
})

scenario('outsider private message after mount', async () => {
  await expectSilentMessage('outsider private message after mount', {
    chatType: 'private',
    userId: '99',
    users: ['42'],
    log: (line) => line === 'mobile access: telegram bot: denied',
  })
})

scenario('unreadable allowlist after mount', async () => {
  await expectSilentMessage('unreadable allowlist after mount', {
    chatType: 'private',
    userId: '42',
    usersThrow: true,
    log: (line) => line.startsWith('mobile access: telegram bot: allowlist unreadable:'),
  })
})

scenario('group callback after mount', async () => {
  for (const chatType of ['group', 'supergroup', 'channel']) {
    await expectSilentCallback(`${chatType} callback after mount`, {
      chatType,
      userId: '42',
      log: (line) => line === 'mobile access: telegram bot: private only',
    })
  }
})

scenario('outsider callback after mount', async () => {
  await expectSilentCallback('outsider callback after mount', {
    chatType: 'private',
    userId: '99',
    users: ['42'],
    log: (line) => line === 'mobile access: telegram bot: denied',
  })
})

scenario('unreadable callback after mount', async () => {
  await expectSilentCallback('unreadable callback after mount', {
    chatType: 'private',
    userId: '42',
    usersThrow: true,
    log: (line) => line.startsWith('mobile access: telegram bot: allowlist unreadable:'),
  })
})

scenario('owner private message', async () => {
  const world = await mounted()
  await world.bot.handle(readUpdate(textMessage({
    chatId: '42',
    userId: '42',
    text: 'hello',
    chatType: 'private',
  })))
  const added = world.calls.slice(world.mark)
  assert.ok(
    sendMessageTexts(added).some((text) => typeof text === 'string' && text.includes('No chat is chosen yet')),
    'owner private message still gets its normal reply',
  )
  assert.equal(world.executed.includes('prompt'), false, 'a message with no chat starts no turn')
  assert.equal(world.executed.includes('create'), false, 'a plain message does not create a chat')
})

let failed = 0
for (const { name, run } of scenarios) {
  try {
    await run()
    console.log(`ok   ${name}`)
  } catch (cause) {
    failed += 1
    console.error(`FAIL ${name}\n${cause?.stack ?? String(cause)}\n`)
  }
}

console.log(`silent-refusals: ${String(scenarios.length - failed)}/${String(scenarios.length)} scenarios passed`)
process.exit(failed === 0 ? 0 : 1)
