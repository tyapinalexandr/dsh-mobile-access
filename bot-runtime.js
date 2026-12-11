/**
 * The Telegram bot: the half that talks to the Host.
 *
 * `bot.js` decides what a message says and `telegram.js` decides how the Bot API
 * is called; this module owns the only stateful part — which chat is bound to
 * which Session, which buttons are still live, and which turn is running — and
 * turns one `Update` into a Host prompt and one Host event into a chat message.
 *
 * Two rules shape the state here. First, a chat is bound to a Session by an
 * explicit choice (`/new` or `/chats`), never guessed from the newest Session:
 * the bot answers in the chat the user picked, exactly as the desktop window
 * does. A Session nobody bound is still reported — the prompt, the final answer,
 * and an approval or a question — to every account on the allowlist, because that
 * list is the owner and each id is a phone that should see the same decision.
 * Second, everything that waits for a press is tied to the request's own
 * `AbortSignal`, because a turn can be cancelled while a prompt is open and a
 * stale keyboard would then answer a request nobody is waiting for any more. A
 * press in any of those chats settles the request once.
 */

import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'

import {
  CHAT_PAGE_SIZE,
  MenuStore,
  asRichMarkdown,
  assistantText,
  botCommands,
  botMessages,
  commandPayload,
  localizeRestartReason,
  describeStreamFrame,
  flattenReason,
  headerBlock,
  isAllowedUser,
  parseCommand,
  renderAccessConfirm,
  renderAccessMenu,
  renderApproval,
  renderChatList,
  renderWorkspaceList,
  workspaceLabel,
  workspaceStatus,
  renderEffortMenu,
  renderFastMenu,
  renderGreeting,
  renderModelMenu,
  accessNeedsConfirm,
  presetLabel,
  renderQuestion,
  renderRestartConfirm,
  renderStatus,
  renderStatusFacts,
  renderSettings,
  renderContextTiersMenu,
  renderAgentPresetsMenu,
  renderSettingsKeyboard,
  agentPresetDisplayName,
  formatContextStatusLine,
  formatTokenCount,
  tierLabelFromTokens,
  normalizeContextTiers,
  resolvePreferredContextTier,
  contextPressureUsed,
  readContextPreference,
  shortPath,
  shortTitle,
  turnEndNote,
  userEchoText,
} from './bot.js'
import {
  MAX_DOWNLOAD_BYTES,
  MAX_MESSAGE_LENGTH,
  MAX_RICH_MESSAGE_LENGTH,
  answerCallbackQuery,
  deleteMessage,
  downloadFile,
  editMessageText,
  getFile,
  sendChatAction,
  sendMessage,
  sendMessageDraft,
  sendRichMessage,
  setMyCommands,
  splitMessage,
} from './telegram.js'

/** Where the chat-to-Session binding lives; a grant record of this plugin. */
export const CHAT_RECORD = 'mobile-access/telegram-chats'

/**
 * Where a confirmed `/restart` remembers the chat that should be told the app
 * is back. A record of its own, so a chat binding written a moment later cannot
 * erase it and a binding read cannot mistake it for a Session id.
 */
export const RESTART_NOTICE_RECORD = 'mobile-access/telegram-restart'

/**
 * How long a restart note stays worth sending, in milliseconds.
 *
 * The app is back within seconds when the restart worked. A note older than
 * this was left behind by a restart that never returned, and announcing it when
 * the operator starts the app by hand would claim a restart that did not happen.
 */
export const RESTART_NOTICE_TTL_MS = 10 * 60 * 1000

/** How often a growing draft may be replaced, in milliseconds. */
const DRAFT_INTERVAL_MS = 1_200

/** How much of a draft the platform accepts, kept under the 4096-character cap. */
const DRAFT_TEXT_LIMIT = 3_600

/** How often the "typing…" status is refreshed; it lapses after about five seconds. */
const TYPING_INTERVAL_MS = 4_500

/**
 * How many Session events may wait for the stored bindings to be read.
 *
 * A turn logs a handful of events, so this covers several turns and a slow read
 * of the credential record; a Host whose record never resolves drops the oldest
 * beyond it rather than growing without bound.
 */
const QUEUED_EVENT_LIMIT = 200

/**
 * How many times a refused binding read is tried again.
 *
 * The store can still be opening its file while the Host boots, so a couple of
 * retries are worth it. A record that is corrupt for another reason is not:
 * after these the bot stays quiet until an inbound update asks again, rather
 * than writing a warning every second for the life of the process.
 */
const BINDINGS_ATTEMPTS = 5

/**
 * How long to wait before re-reading bindings the credential store refused.
 *
 * The store can still be opening its file while the Host boots; one retry a
 * second later is enough to cover it without spinning on a broken record.
 */
const BINDINGS_RETRY_MS = 1_000

/** Read timeout for the controller calls that back one chat message. */
const READ_TIMEOUT_MS = 20_000

/**
 * How many of this bot's own prompt ids are remembered.
 *
 * One turn produces at most a handful, and an id only has to survive until its
 * message is committed, which is seconds. The cap is what keeps a long-running
 * Host from growing the set forever.
 */
const OWN_PROMPT_LIMIT = 200

/**
 * How long the model catalog behind a message header may be reused, in milliseconds.
 *
 * One turn produces a prompt header and an answer header seconds apart, and the
 * catalog is what names the model and lists its thinking levels; reading it twice
 * per turn would ask the provider the same question twice.
 */
const HEADER_CATALOG_TTL_MS = 30_000

/**
 * How long a header may wait for that catalog, in milliseconds.
 *
 * The provider behind it can answer over the network, and a header is a caption:
 * the message it belongs to must not be held back by a slow catalog, so a read
 * that takes longer is dropped and the fields it would have filled stay unknown.
 */
const HEADER_CATALOG_TIMEOUT_MS = 3_000

/**
 * One live bot.
 *
 * Constructed once the services it needs are mounted; `start()` attaches the
 * Host listeners and returns the disposer.
 */
export class TelegramBot {
  /**
   * @param options.ctx - context carrying `credentials`, `sessionController`,
   *   `fileUploads` and `userQuestions`.
   * @param options.readToken - re-reads the bot token; the Settings form can
   *   replace it while this Host runs, so it is never cached here.
   * @param options.readUsers - re-reads the allowed Telegram user ids.
   * @param options.readArchive - the Host's archive, or undefined when the
   *   deployment has none; read on every use because archiving happens elsewhere.
   * @param options.readEcho - whether a turn the operator did not start from
   *   Telegram is mirrored: the prompt, the typing indicator, the live draft and
   *   the final answer. A prompt this bot submitted is answered either way. Read
   *   on every turn, because the switch is flipped in Settings while this Host runs.
   * @param options.readMuted - whether a Session's notifications are muted on the
   *   Host, the same record the page and the phone read. A muted Session is not
   *   mirrored, but a prompt this bot submitted is still answered: the operator
   *   is waiting in that chat, and that answer is a reply, not a notification.
   *   Read at the moment a message would leave, so a mute applies without a restart.
   * @param options.readTeamHidden - the team workspace DS Bot is hiding from
   *   Classic Agent mode, `{ workspaceId, sessionIds }`, or undefined when that
   *   switch is off or this Host has no such roster. Read when a list is drawn.
   *   A throw lists every chat: a broken answer must not empty the picker.
   * @param options.logger - host logger; every failure that costs a message is reported here.
   */
  constructor ({
    ctx,
    readToken,
    readUsers,
    readArchive = () => undefined,
    readEcho = async () => false,
    readMuted = async () => false,
    readTeamHidden = () => undefined,
    logger,
  }) {
    this.ctx = ctx
    this.readToken = readToken
    this.readUsers = readUsers
    this.readArchive = readArchive
    this.readEcho = readEcho
    this.readMuted = readMuted
    this.readTeamHidden = readTeamHidden
    this.logger = logger
    this.bindings = new Map()
    this.chats = new Map()
    this.locales = new Map()
    this.workspaces = new Map()
    this.turns = new Map()
    this.approvals = new Map()
    this.questions = new Map()
    this.typed = new Map()
    this.menus = new MenuStore()
    // Prompts this bot submitted itself, kept by request id. The Host records a
    // browser prompt's own id as the message source, so an echo can tell its own
    // input from something another client typed — otherwise every Telegram
    // message would come straight back to the chat that sent it.
    this.ownPrompts = new Set()
    // Prompts this bot submitted whose `turn/start` has not been logged yet,
    // counted per Session. The mirror switch does not apply to them: the chat is
    // waiting for the answer to what it just sent. The Host usually logs the
    // turn before the message, so the count stays empty and the open turn is
    // armed directly; this only covers the other order.
    this.telegramPending = new Map()
    this.draftCounter = 0
    this.promptCounter = 0
    this.loading = undefined
    // Until the stored bindings are read back, a Session has no chat and its
    // events would look like a stranger's: they wait in `queued` instead.
    this.bindingsReady = false
    this.queued = []
    // Unbound Sessions resolve the allowlist asynchronously. The tail keeps one
    // Session's events in log order, so the answer cannot leave before the turn opens.
    this.mirrorTail = new Map()
    this.retrying = false
    this.bindingAttempts = 0
    this.announcedFor = ''
    this.started = false
    // Set synchronously when a confirmation is accepted, and left set when the
    // service accepts the restart. A second press must not call `restart` again
    // and must not delete the note the accepted request stored.
    this.restartInFlight = false
    // The last model catalog read for a header, with the moment it was read: a
    // turn draws two headers, and the second must not interrogate the provider again.
    this.headerCatalog = { at: 0, groups: [] }
    // Context windows already asked of a provider, by `provider\u0000model`: the
    // window of a model does not change while the Host runs, and the request is
    // the expensive part of the fallback that reads it.
    this.headerWindows = new Map()
    /** Chats with an in-flight settings write, keyed by `${chatId}:${kind}`. */
    this.settingsBusy = new Set()
  }

  /**
   * Attach the Host listeners.
   *
   * @returns a disposer that detaches them; calling it twice is harmless.
   */
  start () {
    if (this.started) return () => {}
    this.started = true
    const offs = [
      // `global: true` is load-bearing. A Session publishes its events through a
      // carrier tagged with the Session's scope key, and Cordis drops a tagged
      // listener unless the listener's own context belongs to that scope or an
      // ancestor of it. This bundle owns no Session — the agents are composed
      // under the core's scopes — so without the flag the listener mounts,
      // receives nothing, and every mirror of a turn silently disappears.
      this.ctx.on('session/event', (session, event) => {
        this.onSessionEvent(session, event)
      }, { global: true }),
      this.ctx.on('agent/assistant-stream', (payload) => {
        this.onStream(payload)
      }),
      this.ctx.on('approval/request', (request, next) => this.onApproval(request, next)),
      this.ctx.on('user-questions/request', (request, next) => this.onQuestion(request, next)),
    ]
    // A Host start empties every in-memory map while the chats bound to Sessions
    // live on disk. Read them back now: waiting for the first inbound update
    // would drop the mirror of every turn in a bound Session until the operator
    // happened to write to the bot. Events logged during the read are held in
    // `queued` and replayed as soon as the map is known.
    void this.loadBindings()
    void this.announce()
    // A restart confirmed before this process exited left the chat id here.
    // Delivering it is part of starting, not of the first update: the operator
    // may not write to the bot, and the message is how they learn the app is back.
    void this.deliverPendingNotice()
    return () => {
      this.started = false
      for (const off of offs) {
        if (typeof off === 'function') off()
      }
    }
  }

  /**
   * Publish the command menu for both languages Telegram can pick.
   *
   * Best effort: a refused publish costs only the menu above the input field,
   * and the commands themselves keep working. The cache key is the token plus
   * the command set, so a restart service that appears or disappears publishes
   * again and a second call with the same set does not.
   */
  async announce () {
    const token = await this.token()
    const restart = this.restartOffered()
    const access = this.accessOffered()
    const commands = botCommands({ restart, access })
    // The token is part of the key and nowhere else: a log of the key would
    // reprint the bot token, which this process is not allowed to do.
    const key = token === '' ? '' : `${token}\u0000${commands.join(',')}`
    if (token === '' || this.announcedFor === key) return
    try {
      // The list without `language_code` is the fallback every client shows, so a
      // failure here leaves the menu unset and is worth retrying next start.
      const plain = await setMyCommands({
        token,
        commands: commandPayload(botMessages('en', { restart, access }), { restart, access }),
      })
      if (!plain.ok) {
        this.warn(`could not publish the command menu: ${plain.description}`)
        return
      }
      const russian = await setMyCommands({
        token,
        commands: commandPayload(botMessages('ru', { restart, access }), { restart, access }),
        languageCode: 'ru',
      })
      // Russian is an extra, not the fallback: English stays the menu a client
      // with no Russian preference sees, so a refusal here is reported and the
      // cache still records the publish rather than re-spending both calls.
      if (!russian.ok) this.warn(`could not publish the Russian command menu: ${russian.description}`)
      this.announcedFor = key
    } catch (cause) {
      this.warn(`could not publish the command menu: ${firstLine(cause)}`)
    }
  }

  /**
   * Answer one Telegram update.
   *
   * @param update - a classified update from `readUpdate`.
   */
  async handle (update) {
    // A start that could not reach Telegram leaves the note. The next update
    // is the retry: waiting for another process start would usually outlive
    // the ten-minute note.
    await this.deliverPendingNotice()
    // Before the update is acted on, so a service that just became available
    // is already in the menu the client shows for this chat.
    await this.announce()
    await this.loadBindings()
    if (update.kind === 'callback') return this.onCallback(update)
    if (update.kind === 'message') return this.onMessage(update)
  }

  /* ------------------------------------------------------------------ binding */

  /**
   * Read the stored bindings once per process, then replay what waited.
   *
   * Called from `start()`, so a restart knows its chats again before any turn
   * ends, and from `handle()`, so the first update of a freshly mounted Host
   * waits for the same read instead of racing it.
   */
  async loadBindings () {
    this.loading ??= (async () => {
      const read = await this.readBindings()
      if (!read) return false
      this.bindingsReady = true
      const waiting = this.queued
      this.queued = []
      for (const { session, event } of waiting) this.onSessionEvent(session, event)
      return true
    })()
    const read = await this.loading
    // A read that failed is not cached for the life of the process: the
    // credential store can still be busy while the Host boots, and a successful
    // read a second later is better than a bot that stays blind until a restart.
    // The events it could not sort yet stay queued, and a retry is scheduled so
    // they do not have to wait for the operator to write to the bot.
    if (!read) {
      this.loading = undefined
      this.bindingAttempts += 1
      this.retryBindings()
    }
    return read
  }

  /** Try the failed binding read again, a moment later, a few times at most. */
  retryBindings () {
    if (this.retrying || !this.started) return
    if (this.bindingAttempts >= BINDINGS_ATTEMPTS) return
    this.retrying = true
    const timer = setTimeout(() => {
      this.retrying = false
      if (this.started) void this.loadBindings()
    }, BINDINGS_RETRY_MS)
    timer.unref?.()
  }

  /**
   * Load the chat-to-Session map from the credential record.
   *
   * @returns true when the record was read, however empty it turned out to be.
   */
  async readBindings () {
    try {
      const record = await this.ctx.credentials.readRecord(CHAT_RECORD)
      const { chats, locales, workspaces } = knownOf(record)
      for (const [chatId, sessionId] of Object.entries(chats)) {
        this.bindings.set(chatId, sessionId)
        this.chats.set(sessionId, chatId)
      }
      for (const [chatId, workspaceId] of Object.entries(workspaces)) {
        this.workspaces.set(chatId, workspaceId)
      }
      // A turn started from the desktop window has no update of its own, so the
      // language of the mirror has to outlive the process: otherwise the first
      // message after every restart speaks English to a chat that never did.
      for (const [chatId, locale] of Object.entries(locales)) this.locales.set(chatId, locale)
      return true
    } catch (cause) {
      // A corrupt record costs the remembered chat, not the bot: the next choice
      // binds again and the record is rewritten with a valid shape.
      this.warn(`could not read the chat bindings: ${firstLine(cause)}`)
      return false
    }
  }

  /**
   * Point one chat at one Session, in memory and on disk.
   *
   * @param chatId - Telegram chat.
   * @param sessionId - Session it now works in.
   */
  async bind (chatId, sessionId) {
    const previous = this.bindings.get(chatId)
    this.bindings.set(chatId, sessionId)
    if (previous !== undefined && previous !== sessionId) this.chats.delete(previous)
    this.chats.set(sessionId, chatId)
    await this.rememberChats()
  }

  /**
   * Write the chat map and the languages back to the credential record.
   *
   * One record holds both, because both are facts about a chat rather than about
   * the bot: a failed write costs a remembered choice, never a running turn, so it
   * is reported and otherwise ignored.
   */
  async rememberChats () {
    const chats = Object.fromEntries(this.bindings)
    const locales = Object.fromEntries(this.locales)
    const workspaces = Object.fromEntries(this.workspaces)
    try {
      await this.ctx.credentials.modifyRecord(CHAT_RECORD, (current) => {
        // Merge rather than overwrite: a chat bound in another process, or a
        // language written a moment earlier, must survive this write.
        const known = knownOf(current)
        return Promise.resolve({
          kind: 'grant',
          payload: {
            version: 1,
            chats: { ...known.chats, ...chats },
            locales: { ...known.locales, ...locales },
            workspaces: { ...known.workspaces, ...workspaces },
          },
        })
      })
    } catch (cause) {
      this.warn(`could not remember the chat binding: ${firstLine(cause)}`)
    }
  }

  /* ------------------------------------------------------------------ messages */

  /**
   * Handle an incoming chat message.
   *
   * @param update - `readUpdate` message branch.
   */
  async onMessage (update) {
    const chatId = update.chatId
    if (chatId === '') return
    // Rooms, strangers and an unreadable allowlist stop here, before a locale
    // is stored: writing that record would already be work for a chat the bot
    // must not touch.
    if (!(await this.admit(update))) return
    // `/help` is this table's `help` string, so the restart line is added here
    // and only here: a callback does not print the command list.
    const messages = botMessages(update.locale, {
      restart: this.restartOffered(),
      access: this.accessOffered(),
    })
    const known = this.locales.get(chatId)
    this.locales.set(chatId, update.locale)
    // Written once per chat, not on every message: a language rarely changes, and
    // the mirror needs it after a restart, before any update has arrived.
    if (known !== update.locale) void this.rememberChats()
    // An edited message would otherwise run the same prompt twice: Telegram
    // resends the whole message, and the turn it started still stands.
    if (update.edited === true) return
    const command = parseCommand(update.text)
    if (command.command !== '') return this.onCommand(command, update, messages)
    const pending = this.typed.get(chatId)
    if (pending !== undefined) {
      this.typed.delete(chatId)
      if (typeof update.text === 'string' && update.text.trim() !== '') {
        await pending.deliver(update.text.trim())
        return
      }
    }
    await this.onPrompt(update, messages)
  }

  /**
   * Run one `/command`.
   *
   * @param command - `parseCommand` result.
   * @param update - the message carrying it.
   * @param messages - the sender's table.
   */
  async onCommand (command, update, messages) {
    const chatId = update.chatId
    switch (command.command) {
      case 'chats': return this.showChats(chatId, messages, command.rest)
      case 'archive': return this.showArchive(chatId, messages, command.rest)
      case 'workspace': return this.showWorkspaces(chatId, messages, command.rest)
      case 'new': return this.newChat(chatId, messages)
      case 'model': return this.showModels(chatId, messages)
      case 'access': return this.showAccess(chatId, messages)
      case 'status': return this.showStatus(chatId, messages)
      case 'settings': return this.showSettings(chatId, messages)
      case 'stop': return this.stopTurn(chatId, messages)
      case 'restart': return this.askRestart(chatId, messages)
      default: return this.greeting(chatId, messages)
    }
  }

  /** Send the greeting, with the buttons that need no typing. */
  async greeting (chatId, messages) {
    const view = renderGreeting({ hasChat: this.bindings.has(chatId), messages })
    await this.say(chatId, view.text, view.markup)
  }

  /**
   * List the Sessions this chat may switch to.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @param pageArg - the command argument, a page number; empty opens the first page.
   */
  async showChats (chatId, messages, pageArg) {
    await this.showChatList(chatId, messages, false, pageArg)
  }

  /**
   * List the chats the Host has archived.
   *
   * They are kept apart because the Host refuses a step in an archived Session:
   * offering one next to the live chats would hand the user a button that can
   * only fail. Picking one here restores it and binds the chat to it.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @param pageArg - the command argument, a page number; empty opens the first page.
   */
  async showArchive (chatId, messages, pageArg) {
    await this.showChatList(chatId, messages, true, pageArg)
  }

  /**
   * Render one of the two chat lists.
   *
   * The menu keeps every chat that passed the filter, not one page of them.
   * The buttons address that array by index, and a later page redraws this
   * same menu, so `pickChat` does not learn about pages. A page argument
   * (`/chats 3`) only chooses which window to draw first.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @param archived - list the archived chats instead of the live ones.
   * @param pageArg - the command argument, when the command named a page.
   */
  async showChatList (chatId, messages, archived, pageArg) {
    // Both lists are built from the archive, so neither can be trusted without
    // it. The archive used to be optional, and a Host that could not answer it
    // fell back to listing every Session — which put the archived ones (the very
    // ones the user had put away) back among the live chats and made `/chats`
    // read as "more chats than I have". Refusing is the honest answer: without
    // the set, an archived chat cannot be told apart from a live one.
    const archivedIds = this.archivedIds()
    if (archivedIds === undefined) {
      await this.say(chatId, archived ? messages.archiveUnavailable : messages.chatsUnavailable)
      return
    }
    // A blank Session holds no history and no title of its own, so it would
    // appear as an unnamed "Chat" row and make the list read as more chats than
    // the window shows. The one this Telegram chat is bound to stays, because
    // `/new` followed by `/chats` must still show where the conversation is.
    // The same exception keeps a bound team chat visible, so it can be left.
    const bound = this.bindings.get(chatId)
    const hiddenIds = new Set(this.teamHidden()?.sessionIds ?? [])
    let items
    try {
      const answer = await this.ctx.sessionController.list({}, AbortSignal.timeout(READ_TIMEOUT_MS))
      // Not sliced. Cutting at ten used to make every chat past it unreachable,
      // and the number on a button is the index `pickChat` already reads.
      items = (answer.items ?? [])
        .filter((item) => item.origin !== 'subagent')
        .filter((item) => item.blank !== true || String(item.sessionId) === bound)
        .filter((item) => archivedIds.has(String(item.sessionId)) === archived)
        .filter((item) => !hiddenIds.has(String(item.sessionId)) || String(item.sessionId) === bound)
        .map((item) => ({ sessionId: item.sessionId, title: titleOf(item) }))
    } catch (cause) {
      await this.say(chatId, `${messages.sendFailed}: ${firstLine(cause)}`)
      return
    }
    const menuId = this.menus.put(chatId, { kind: 'chats', archived, items })
    const view = renderChatList({
      sessions: items,
      currentSessionId: this.bindings.get(chatId),
      menuId,
      messages,
      archived,
      total: items.length,
      page: typeof pageArg === 'string' ? pageArg : 1,
      pageSize: CHAT_PAGE_SIZE,
    })
    await this.say(chatId, view.text, view.markup)
  }

  /**
   * List the workspaces this Host has registered.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @param pageArg - the command argument, a page number; empty opens the first page.
   */
  async showWorkspaces (chatId, messages, pageArg) {
    const registry = this.workspaceRegistry()
    if (registry === undefined) {
      await this.say(chatId, messages.workspacesUnavailable)
      return
    }
    let items
    try {
      const listed = registry.list()
      const hiddenWorkspaceId = this.teamHidden()?.workspaceId
      items = Array.isArray(listed)
        ? listed.filter((entry) => entry !== null && typeof entry === 'object' && typeof entry.id === 'string'
          && entry.id !== hiddenWorkspaceId)
        : []
    } catch (cause) {
      await this.say(chatId, `${messages.sendFailed}: ${firstLine(cause)}`)
      return
    }
    const home = homedir()
    const menuId = this.menus.put(chatId, { kind: 'workspaces', items, home })
    const currentPath = await this.currentWorkspacePath(chatId)
    const view = renderWorkspaceList({
      workspaces: items,
      currentSessionId: this.bindings.get(chatId),
      currentPath,
      home,
      menuId,
      messages,
      total: items.length,
      page: typeof pageArg === 'string' ? pageArg : 1,
      pageSize: CHAT_PAGE_SIZE,
    })
    await this.say(chatId, view.text, view.markup)
  }

  /**
   * Draw another page of a chat list into the message that held the button.
   *
   * No new menu: the list is already stored, and a fresh id on every page would
   * push the one the buttons still point at out of the cap. A menu that has
   * expired, or that was sent to a different chat, is refused and the message
   * stays as it is.
   *
   * @param update - the callback update.
   * @param menuId - menu the button belongs to.
   * @param pageArg - the page the button names.
   * @param messages - the sender's table.
   */
  async showChatPage (update, menuId, pageArg, messages) {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'chats' || !Array.isArray(menu.items)) {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    const view = renderChatList({
      sessions: menu.items,
      currentSessionId: this.bindings.get(update.chatId),
      menuId,
      messages,
      archived: menu.archived === true,
      total: menu.items.length,
      page: typeof pageArg === 'string' ? pageArg : 1,
      pageSize: CHAT_PAGE_SIZE,
    })
    await this.answerCall(update.callbackId, undefined)
    await this.deliver(update.chatId, view.text, view.markup, update.messageId)
  }

  /**
   * Draw another page of a workspace list into the message that held the button.
   *
   * @param update - the callback update.
   * @param menuId - menu the button belongs to.
   * @param pageArg - the page the button names.
   * @param messages - the sender's table.
   */
  async showWorkspacePage (update, menuId, pageArg, messages) {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'workspaces' || !Array.isArray(menu.items)) {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    const home = typeof menu.home === 'string' ? menu.home : homedir()
    const currentPath = await this.currentWorkspacePath(update.chatId)
    const view = renderWorkspaceList({
      workspaces: menu.items,
      currentSessionId: this.bindings.get(update.chatId),
      currentPath,
      home,
      menuId,
      messages,
      total: menu.items.length,
      page: typeof pageArg === 'string' ? pageArg : 1,
      pageSize: CHAT_PAGE_SIZE,
    })
    await this.answerCall(update.callbackId, undefined)
    await this.deliver(update.chatId, view.text, view.markup, update.messageId)
  }

  /**
   * Start (or reuse) a blank Session and bind the chat to it.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   */
  async newChat (chatId, messages) {
    await this.say(chatId, messages.newCreating)
    try {
      const workspaceId = this.workspaceIdForNew(chatId)
      const created = workspaceId === undefined
        ? await this.ctx.sessionController.create({})
        : await this.ctx.sessionController.create({ workspaceId })
      await this.bind(chatId, created.sessionId)
      await this.say(chatId, messages.newReady)
    } catch (cause) {
      const code = typeof cause?.code === 'string' ? cause.code : ''
      if (code === 'session/workspace-attach-failed') {
        await this.say(chatId, messages.workspaceAttachFailed)
        return
      }
      await this.say(chatId, `${messages.newFailed}: ${firstLine(cause)}`)
    }
  }

  /** Show the model menu, with the selection the bound Session has now. */
  async showModels (chatId, messages) {
    await this.sendModels(chatId, messages)
  }

  /** Show the permission preset menu for the bound Session. */
  async showAccess (chatId, messages) {
    if (this.accessOffered() !== true) return
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.startNoChats)
      return
    }
    await this.sendAccess(chatId, messages, sessionId)
  }

  /**
   * Render and send the permission preset menu.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @param sessionId - bound Session.
   * @param options.edit - message to replace instead of sending a new one.
   */
  async sendAccess (chatId, messages, sessionId, options = {}) {
    const service = this.lookup('permissionPresets')
    if (service === undefined) return
    let catalog
    try {
      catalog = service.catalog()
    } catch (cause) {
      await this.say(chatId, `${messages.accessFailed}: ${firstLine(cause)}`)
      return
    }
    const optionsList = Array.isArray(catalog?.options)
      ? catalog.options.filter((entry) => entry !== null && typeof entry === 'object' && entry.value !== 'custom')
      : []
    const currentValue = await this.currentPermission(sessionId)
    const menuId = this.menus.put(chatId, { kind: 'access', options: optionsList })
    const view = renderAccessMenu({ options: optionsList, currentValue, menuId, messages })
    await this.deliver(chatId, view.text, view.markup, options.edit)
  }

  /**
   * Render and send the model menu.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @param options.edit - message to replace instead of sending a new one.
   */
  async sendModels (chatId, messages, options = {}) {
    let catalog
    let current
    try {
      catalog = await this.ctx.sessionController.modelCatalog()
      current = await this.currentModel(chatId)
    } catch (cause) {
      await this.say(chatId, `${messages.modelFailed}: ${firstLine(cause)}`)
      return
    }
    const access = this.accessOffered() ? await this.accessStrip(chatId, messages) : undefined
    const menuId = this.menus.put(chatId, { kind: 'models', entries: [], current })
    const view = renderModelMenu({ groups: catalog.groups ?? [], current, menuId, messages, access })
    const entry = this.menus.get(menuId, chatId)
    if (entry !== undefined) entry.entries = view.entries
    await this.deliver(chatId, view.text, view.markup, options.edit)
  }

  /**
   * The model selection recorded for the bound Session, when there is one.
   *
   * @param chatId - Telegram chat.
   * @returns `{ provider, model, reasoningEffort? }`, or undefined.
   */
  async currentModel (chatId) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return undefined
    try {
      const value = await this.ctx.sessionController.projections(
        { sessionId },
        AbortSignal.timeout(READ_TIMEOUT_MS),
      )
      const selection = value?.values?.modelSelection?.next
      if (selection === null || typeof selection !== 'object') return undefined
      if (typeof selection.provider !== 'string' || typeof selection.model !== 'string') return undefined
      return selection
    } catch {
      // The menu opens on the default when the projection cannot be read.
      return undefined
    }
  }

  /**
   * The header a mirrored message carries, read from the Session it belongs to.
   *
   * A phone shows one chat and nothing else, so every mirrored message repeats the
   * five facts the desktop window keeps in its status bar: the workspace, the
   * model, its context window, thinking and fast mode. Each fact comes from the
   * place that owns it, and each may be genuinely unknown — a Session that has not
   * sent a request yet has no measured window, and a provider that declares no
   * settings namespace has no fast switch — in which case the renderer prints the
   * unknown word rather than a guess.
   *
   * Nothing here may cost the message: every lookup is bounded and swallowed.
   * The caller names the Session when the chat is only an audience — an
   * allowlisted account following a desktop Session — because that chat may be
   * bound to a different conversation, and its binding must not caption this one.
   * With no Session to caption, the message goes out without a header.
   *
   * @param chatId - Telegram chat.
   * @param kind - `'prompt'` or `'answer'`; the two are drawn differently.
   * @param sessionId - Session the message belongs to. Defaults to the chat's binding.
   * @returns `{ markdown, plain }`, or undefined when there is no Session to caption.
   */
  async headerFor (chatId, kind, sessionId = this.bindings.get(chatId)) {
    try {
      if (sessionId === undefined) return undefined
      const messages = this.messagesFor(chatId)
      const values = await this.projectionValues(sessionId)
      // A Session shows the model it selected; before the first selection the
      // deployment default is what the turn actually runs on, so it is the truth
      // here rather than a missing value.
      const selection = modelSelectionOf(values?.modelSelection?.next) ?? this.defaultSelection()
      const known = await this.describeModel(selection)
      return headerBlock({
        kind,
        workspace: shortPath(workspaceOf(values) ?? this.defaultWorkspace(), homedir()),
        model: selection === undefined
          ? undefined
          : { id: selection.model, name: known?.name, provider: selection.provider },
        contextWindow: await this.contextWindowOf(selection, values),
        reasoning: reasoningOf(known?.reasoning, selection),
        fast: this.fastOf(selection),
      }, messages)
    } catch (cause) {
      // A header is a caption. If reading one of the five facts goes wrong in a
      // way no single lookup swallowed, the message loses its header rather than
      // its body.
      this.warn(`could not build a message header: ${firstLine(cause)}`)
      return undefined
    }
  }

  /**
   * A service this plugin did not declare, or undefined when it is not there.
   *
   * The bot is mounted with a narrow injection: it declares only the three
   * services it cannot run without, and reads everything else — the catalog, the
   * settings, the workspace — through this optional lookup, which is the sanctioned
   * way to ask for something that may be absent. A context without `get` at all is
   * a test double, and it is answered the same way a missing service is.
   *
   * @param name - service name.
   * @returns the service, or undefined.
   */
  lookup (name) {
    try {
      return typeof this.ctx.get === 'function' ? this.ctx.get(name) : undefined
    } catch {
      return undefined
    }
  }

  /**
   * The projection values of one Session, or undefined when they cannot be read.
   *
   * @param sessionId - Session to read.
   * @returns the wire view of every registered projection, keyed by name.
   */
  async projectionValues (sessionId) {
    try {
      const value = await this.ctx.sessionController.projections(
        { sessionId },
        AbortSignal.timeout(READ_TIMEOUT_MS),
      )
      const values = value?.values
      return values === null || typeof values !== 'object' ? undefined : values
    } catch {
      return undefined
    }
  }

  /**
   * The model the deployment runs on when a Session has not chosen one.
   *
   * @returns `{ provider, model, reasoningEffort? }`, or undefined.
   */
  defaultSelection () {
    try {
      return modelSelectionOf(this.lookup('agentDefaultModel')?.currentSelection?.())
    } catch {
      return undefined
    }
  }

  /**
   * The workspace a Session runs in when its projection names none.
   *
   * @returns the directory, or undefined.
   */
  defaultWorkspace () {
    try {
      const directory = this.lookup('workingDirectory')?.defaultDirectory
      return typeof directory === 'string' ? directory : undefined
    } catch {
      return undefined
    }
  }

  /**
   * The workspace registry when this Host exposes one through the archive hook.
   *
   * @returns the registry, or undefined when `list()` cannot be called.
   */
  workspaceRegistry () {
    const registry = this.readArchive()
    if (registry === undefined || typeof registry.list !== 'function') return undefined
    return registry
  }

  /**
   * The team workspace currently hidden from Classic Agent mode, if any.
   *
   * Read on every list. A missing roster and a throw both mean "hide nothing":
   * the picker must not go empty because DS Bot could not be asked.
   *
   * @returns `{ workspaceId, sessionIds }`, or undefined.
   */
  teamHidden () {
    let value
    try {
      value = this.readTeamHidden()
    } catch (cause) {
      this.warn(`could not read the hidden team workspace: ${firstLine(cause)}`)
      return undefined
    }
    if (value === null || typeof value !== 'object') return undefined
    if (typeof value.workspaceId !== 'string' || value.workspaceId === '') return undefined
    const sessionIds = []
    if (Array.isArray(value.sessionIds)) {
      for (const id of value.sessionIds) {
        if (typeof id === 'string' && id !== '') sessionIds.push(id)
      }
    }
    return { workspaceId: value.workspaceId, sessionIds }
  }

  /** Whether this Session is one the hidden team workspace accounts for. */
  teamChatHidden (sessionId) {
    return this.teamHidden()?.sessionIds.includes(sessionId) === true
  }

  /** Whether this workspace is the one Classic Agent mode is hiding. */
  teamWorkspaceHidden (workspaceId) {
    const hidden = this.teamHidden()?.workspaceId
    return typeof hidden === 'string' && hidden !== '' && workspaceId === hidden
  }

  /**
   * The workspace a `/new` should target from the bound Session or remembered id.
   *
   * A workspace the team hide covers is not a place to open another chat: that
   * chat would vanish from `/chats` as soon as it was created.
   *
   * @param chatId - Telegram chat.
   * @returns a registry id, or undefined for `create({})`.
   */
  workspaceIdForNew (chatId) {
    const hiddenId = this.teamHidden()?.workspaceId
    const open = (id) => typeof id === 'string' && id !== '' && id !== hiddenId
    const registry = this.workspaceRegistry()
    const sessionId = this.bindings.get(chatId)
    if (registry !== undefined && sessionId !== undefined) {
      try {
        const listed = registry.list()
        if (Array.isArray(listed)) {
          const found = listed.find((entry) => Array.isArray(entry?.sessionIds) && entry.sessionIds.includes(sessionId))
          if (open(found?.id)) return found.id
        }
      } catch (cause) {
        this.warn(`could not read the workspace list for /new: ${firstLine(cause)}`)
      }
    }
    const remembered = this.workspaces.get(chatId)
    if (!open(remembered) || registry === undefined) return undefined
    try {
      if (typeof registry.get === 'function') {
        const entry = registry.get(remembered)
        if (entry !== undefined && entry !== null) return remembered
      } else {
        const listed = registry.list()
        if (Array.isArray(listed) && listed.some((entry) => entry?.id === remembered)) return remembered
      }
    } catch (cause) {
      this.warn(`could not resolve the remembered workspace for /new: ${firstLine(cause)}`)
    }
    return undefined
  }

  /**
   * The directory the bound Session is in, for marking the current workspace.
   *
   * @param chatId - Telegram chat.
   * @returns the absolute path, or undefined.
   */
  async currentWorkspacePath (chatId) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return undefined
    const values = await this.projectionValues(sessionId)
    return workspaceOf(values) ?? this.defaultWorkspace()
  }

  /**
   * The catalog row behind one selection, for its display name and its levels.
   *
   * The catalog is what the model menu already reads, so it is the same answer a
   * person sees there. It is cached briefly and waited on only briefly: it is a
   * caption, and the provider behind it can answer over the network.
   *
   * @param selection - the selection in effect, when there is one.
   * @returns `{ name?, reasoning? }`, or undefined when the catalog cannot say.
   */
  async describeModel (selection) {
    if (selection === undefined) return undefined
    if (Date.now() - this.headerCatalog.at >= HEADER_CATALOG_TTL_MS) {
      const catalog = await within(() => this.ctx.sessionController.modelCatalog(), HEADER_CATALOG_TIMEOUT_MS)
      if (Array.isArray(catalog?.groups)) this.headerCatalog = { at: Date.now(), groups: catalog.groups }
    }
    for (const group of this.headerCatalog.groups) {
      if (group?.id !== selection.provider) continue
      const row = (Array.isArray(group.models) ? group.models : [])
        .find((candidate) => candidate?.id === selection.model)
      if (row === undefined) return undefined
      return { name: typeof row.name === 'string' ? row.name : undefined, reasoning: row.reasoning }
    }
    return undefined
  }

  /**
   * The context window of one selection, in tokens.
   *
   * The measured pressure of the Session is the honest number once a request has
   * run, because it is the window that request was actually given. Before that —
   * the very first prompt of a chat — the provider's own description of the model
   * is the only source, so it is asked once per selection and kept.
   *
   * @param selection - the selection in effect, when there is one.
   * @param values - the Session's projection values.
   * @returns the window in tokens, or undefined.
   */
  async contextWindowOf (selection, values) {
    const measured = values?.contextPressure?.contextWindow
    if (isTokenCount(measured)) return measured
    if (selection === undefined) return undefined
    const key = `${selection.provider}\u0000${selection.model}`
    if (this.headerWindows.has(key)) return this.headerWindows.get(key)
    const llm = this.lookup('llm')
    if (llm === undefined || typeof llm.resolveModelInfo !== 'function') return undefined
    const info = await within(() => llm.resolveModelInfo(selection.provider, selection.model), HEADER_CATALOG_TIMEOUT_MS)
    const window = info?.context?.contextWindow
    if (!isTokenCount(window)) return undefined
    this.headerWindows.set(key, window)
    return window
  }

  /**
   * Whether the provider's fast mode is on for one selection.
   *
   * Fast mode is not a DSH field: it is an option of the provider's own settings
   * namespace, which the LLM registry declares for providers that have one. That
   * directory therefore decides whether the switch exists at all, its volatile
   * live catalog decides whether this model has it, and the stored `modelOptions`
   * decides whether it is on. A catalog that has not loaded is unknown, not off.
   *
   * @param selection - the selection in effect, when there is one.
   * @returns `{ offered, on? }`, or undefined when it cannot be read.
   */
  fastOf (selection) {
    if (selection === undefined) return undefined
    try {
      const llm = this.lookup('llm')
      if (llm === undefined || typeof llm.listConfigurableProviders !== 'function') return undefined
      const directory = llm.listConfigurableProviders()
      // A directory that cannot be read says nothing about this provider, so the
      // answer is unknown; only a directory that answered without it proves the
      // provider has no settings namespace and therefore no options.
      if (!Array.isArray(directory)) return undefined
      const entry = directory.find((candidate) => candidate?.provider === selection.provider)
      if (entry === undefined) return { offered: false }
      const settings = this.lookup('settings')
      if (settings === undefined || typeof settings.describe !== 'function') return undefined
      const rows = settings.describe({ redactSecrets: true })
      const row = (Array.isArray(rows) ? rows : []).find((candidate) => candidate?.ns === entry.settingsNs)
      const config = pathOf(row?.value, entry.settingsPath)
      if (config === null || typeof config !== 'object') return undefined
      const catalog = Array.isArray(config.liveCatalog) ? config.liveCatalog : undefined
      if (catalog === undefined) return undefined
      const model = catalog.find((candidate) => candidate?.id === selection.model)
      if (model?.hasFast !== true) return { offered: false }
      return { offered: true, on: config.modelOptions?.[selection.model]?.fast === true }
    } catch {
      return undefined
    }
  }

  /** Report what the bound Session is doing. */
  async showStatus (chatId, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.startNoChats)
      return
    }
    let session
    let state
    try {
      const answer = await this.ctx.sessionController.list({}, AbortSignal.timeout(READ_TIMEOUT_MS))
      const item = (answer.items ?? []).find((candidate) => candidate.sessionId === sessionId)
      session = item === undefined ? { sessionId, title: '' } : { sessionId, title: titleOf(item) }
    } catch {
      session = { sessionId, title: '' }
    }
    try {
      state = await this.ctx.sessionController.state({ sessionId }, AbortSignal.timeout(READ_TIMEOUT_MS))
    } catch {
      state = undefined
    }
    const facts = await this.collectFacts(chatId, messages)
    const offered = await this.settingsOffered(chatId)
    const menuId = this.menus.put(chatId, { kind: 'settings', sessionId, offered })
    const view = renderStatus({
      session,
      state,
      model: facts?.model,
      workspace: facts?.workspace,
      facts,
      messages,
      keyboard: true,
      menuId,
      offered,
    })
    await this.say(chatId, view.text, view.markup)
  }

  /** Whether optional Host services needed for `/settings` are registered yet. */
  settingsServicesReady () {
    const llm = this.lookup('llm')
    const settings = this.lookup('settings')
    return llm !== undefined && settings !== undefined
      && typeof llm.listConfigurableProviders === 'function'
      && typeof settings.describe === 'function'
  }

  /** Show the chat settings overview and shortcuts into its submenus. */
  async showSettings (chatId, messages, options = {}) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.startNoChats)
      return
    }
    if (!this.settingsServicesReady()) {
      const loading = messages.settingsServicesLoading
      const text = typeof options.banner === 'string' && options.banner !== ''
        ? `${options.banner}\n\n${loading}`
        : loading
      await this.deliver(chatId, text, undefined, options.edit)
      return
    }
    const facts = await this.collectFacts(chatId, messages)
    let offered = await this.settingsOffered(chatId)
    if (options.edit !== undefined) {
      const frozen = options.frozenOffered ?? this.menus.latestSettingsOffered(chatId)
      if (frozen !== undefined) offered = frozen
    }
    const model = facts?.model
    const tier = this.contextTierOf(model)
    let contextMenuId
    if (offered.context === true && (!Array.isArray(tier?.tiers) || tier.tiers.length < 2)) {
      offered = { ...offered, context: false }
    }
    if (offered.context === true && tier?.tiers !== undefined) {
      contextMenuId = this.menus.put(chatId, {
        kind: 'context-tiers',
        sessionId,
        selection: model,
        tiers: tier.tiers,
        fallbackId: tier.fallback,
        fallbackLabelReliable: tier.fallbackLabelReliable,
        explicitTier: tier.explicit,
      })
    }
    const menuId = this.menus.put(chatId, { kind: 'settings', sessionId, offered, contextMenuId })
    const view = renderSettings({ facts, menuId, messages, offered, contextMenuId })
    let text = view.text
    if (typeof options.banner === 'string' && options.banner !== '') {
      text = `${options.banner}\n\n${text}`
    }
    await this.deliver(chatId, text, view.markup, options.edit)
  }

  /** Redraw the settings overview in place. */
  async refreshSettings (chatId, messages, edit, banner, frozenOffered) {
    await this.showSettings(chatId, messages, { edit, banner, frozenOffered })
  }

  /** Cancel the running turn of the bound Session. */
  async stopTurn (chatId, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.stopNoSession)
      return
    }
    let running = true
    try {
      const state = await this.ctx.sessionController.state({ sessionId }, AbortSignal.timeout(READ_TIMEOUT_MS))
      running = state?.running === true
    } catch {
      running = true
    }
    if (!running) {
      await this.say(chatId, messages.stopNothing)
      return
    }
    try {
      this.ctx.sessionController.cancel({ sessionId })
      await this.say(chatId, messages.stopAsked)
    } catch (cause) {
      await this.say(chatId, `${messages.sendFailed}: ${firstLine(cause)}`)
    }
  }

  /**
   * Send one prompt into the bound Session.
   *
   * @param update - the message carrying it.
   * @param messages - the sender's table.
   */
  async onPrompt (update, messages) {
    const chatId = update.chatId
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.startNoChats)
      return
    }
    // The Host's own `agent/pre-step` gate refuses a step in an archived Session,
    // so a prompt here would only produce a silent refusal. Say why instead, and
    // point at the two ways out.
    if (this.isArchived(sessionId)) {
      await this.say(chatId, messages.chatArchived)
      return
    }
    let content
    try {
      content = await this.promptContent(update, sessionId, messages)
    } catch (cause) {
      await this.say(chatId, `${messages.attachmentFailed}: ${firstLine(cause)}`)
      return
    }
    if (content === undefined) return
    if (content.length === 0) {
      await this.say(chatId, messages.unsupported)
      return
    }
    // The id is kept, not discarded: the Host records it on the message it
    // commits, so an echo can recognise this chat's own input and stay quiet.
    // It is remembered before the call, because the message can be committed
    // before `prompt()` resolves.
    const requestId = randomUUID()
    this.ownPrompts.add(requestId)
    if (this.ownPrompts.size > OWN_PROMPT_LIMIT) {
      // A bounded set: the oldest id is the least likely to still be in flight,
      // and an id that was forgotten only costs one echo of own input.
      const oldest = this.ownPrompts.values().next().value
      if (oldest !== undefined) this.ownPrompts.delete(oldest)
    }
    try {
      // The public controller method takes a cancellation signal for the
      // admission read; the bound is the same as for every other read here.
      await this.ctx.sessionController.prompt({
        requestId,
        sessionId,
        mode: 'queue',
        content,
      }, AbortSignal.timeout(READ_TIMEOUT_MS))
    } catch (cause) {
      this.ownPrompts.delete(requestId)
      await this.reportPromptFailure(chatId, cause, messages)
      return
    }
    void this.chatAction(chatId)
  }

  /**
   * Turn one message into prompt parts, downloading its attachment first.
   *
   * A photo and an image document are staged as images, so the turn sees them
   * the way the desktop window would; any other document is staged as a file.
   *
   * @param update - the message.
   * @param sessionId - Session the attachment is staged for.
   * @param messages - the sender's table.
   * @returns the parts, an empty list when there is nothing to send, or
   *   undefined when the refusal has been reported already.
   */
  async promptContent (update, sessionId, messages) {
    const parts = []
    const text = typeof update.caption === 'string' && update.caption !== ''
      ? update.caption
      : typeof update.text === 'string' ? update.text : ''
    if (text.trim() !== '') parts.push({ type: 'text', text })
    const attachment = update.photo ?? update.document
    if (attachment === undefined) return parts
    if (attachment.fileSize !== undefined && attachment.fileSize > MAX_DOWNLOAD_BYTES) {
      await this.say(update.chatId, messages.attachmentTooLarge)
      return undefined
    }
    const token = await this.token()
    if (token === '') return undefined
    const described = await getFile({ token, fileId: attachment.fileId })
    if (!described.ok) {
      this.warn(`could not resolve an attachment: ${described.description}`)
      await this.say(update.chatId, messages.attachmentFailed)
      return undefined
    }
    const downloaded = await downloadFile({ token, path: described.path })
    if (!downloaded.ok) {
      const text = downloaded.code === 'too-large' ? messages.attachmentTooLarge : messages.attachmentFailed
      await this.say(update.chatId, text)
      return undefined
    }
    const name = update.photo !== undefined ? 'photo.jpg' : attachment.name
    const mediaType = update.photo !== undefined
      ? 'image/jpeg'
      : typeof update.document?.mimeType === 'string' ? update.document.mimeType : ''
    // Both staging calls reject rather than return a failure: an unreadable type
    // arrives as a thrown `session/attachment-invalid`, and a cancelled upload
    // rethrows the abort. The refusal is reported in the chat either way.
    let receiptId
    try {
      if (mediaType.startsWith('image/')) {
        try {
          const image = await this.ctx.fileUploads.uploadImageStream({
            sessionId,
            data: once(downloaded.data),
            mediaType,
            name,
          })
          receiptId = image.receiptId
        } catch (cause) {
          // A type this deployment refuses as an image is still a document; the
          // turn reads it as a file rather than failing the message.
          this.warn(`could not stage an image, trying it as a file: ${firstLine(cause)}`)
        }
      }
      if (receiptId === undefined) {
        const file = await this.ctx.fileUploads.uploadStream({ sessionId, data: once(downloaded.data), name })
        receiptId = file.receiptId
      }
    } catch (cause) {
      this.warn(`could not stage an attachment: ${firstLine(cause)}`)
      await this.say(update.chatId, `${messages.attachmentFailed}: ${firstLine(cause)}`)
      return undefined
    }
    parts.push({ type: 'file', receiptId })
    return parts
  }

  /**
   * Say why a prompt was refused, in the sender's words.
   *
   * @param chatId - Telegram chat.
   * @param cause - the thrown value.
   * @param messages - the sender's table.
   */
  async reportPromptFailure (chatId, cause, messages) {
    const code = typeof cause?.code === 'string' ? cause.code : ''
    if (code === 'session/agent-busy') {
      await this.say(chatId, messages.busyHint)
      return
    }
    if (code === 'session/not-found') {
      this.bindings.delete(chatId)
      await this.say(chatId, messages.startNoChats)
      return
    }
    if (code === 'session/attachment-invalid') {
      const reason = typeof cause?.data?.reason === 'string' ? cause.data.reason : firstLine(cause)
      await this.say(chatId, `${messages.attachmentFailed}: ${reason}`)
      return
    }
    await this.say(chatId, `${messages.sendFailed}: ${firstLine(cause)}`)
  }

  /* ------------------------------------------------------------------ callbacks */

  /**
   * Handle one pressed inline button.
   *
   * Every branch answers the callback query, because the platform keeps the
   * button spinning until it does. A press the gate refuses is answered with
   * an empty payload, so the spinner stops and no text is shown.
   *
   * @param update - `readUpdate` callback branch.
   */
  async onCallback (update) {
    // Same gate as a message. The empty callback answer is what stops the
    // spinner; the toast text is how a room would learn it had reached the bot.
    if (!(await this.admit(update))) return
    const messages = botMessages(update.locale, {
      restart: this.restartOffered(),
      access: this.accessOffered(),
    })
    const [kind, id, ...rest] = String(update.data ?? '').split(':')
    if (kind === 'y') {
      await this.pickApproval(update.callbackId, id, rest[0], messages)
      return
    }
    if (kind === 'q') {
      await this.pickQuestion(update.callbackId, update, id, rest, messages)
      return
    }
    if (kind === 'a') {
      await this.answerCall(update.callbackId, undefined)
      await this.runAction(id, update.chatId, messages)
      return
    }
    if (kind === 'c') {
      await this.pickChat(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 'g') {
      await this.showChatPage(update, id, rest[0], messages)
      return
    }
    if (kind === 'w') {
      await this.pickWorkspace(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 'u') {
      await this.showWorkspacePage(update, id, rest[0], messages)
      return
    }
    if (kind === 'n') {
      // The page chip is not a choice. The platform still demands a payload, so
      // the press is acknowledged and nothing else happens — unless the menu
      // has expired or belongs to another chat, which is the same refusal as
      // any other button on it.
      const menu = this.menus.get(id, update.chatId)
      await this.answerCall(update.callbackId,
        menu?.kind === 'chats' || menu?.kind === 'workspaces' ? undefined : messages.menuStale)
      return
    }
    if (kind === 'm') {
      await this.pickModel(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 'r') {
      await this.pickEffort(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 'p') {
      await this.pickAccess(update, id, rest[0], messages)
      return
    }
    if (kind === 'd') {
      await this.onAccessConfirm(update, id, rest[0], messages)
      return
    }
    if (kind === 'f') {
      await this.pickFast(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 's') {
      await this.pickSettingsAction(update, id, rest[0], messages)
      return
    }
    if (kind === 'k') {
      await this.pickContextTier(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 'e') {
      await this.pickAgentPreset(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 't') {
      await this.pickTeamToggle(update.callbackId, update, id, rest[0], messages)
      return
    }
    if (kind === 'x') {
      await this.onRestartChoice(update, id, rest[0], messages)
      return
    }
    await this.answerCall(update.callbackId, messages.menuStale)
  }

  /**
   * Ask whether to restart, or say why it cannot be done.
   *
   * A direct `/restart` with no service, or with one that reports itself
   * unavailable, answers with the reason and does not offer the button: a
   * button that can only fail is worse than the sentence.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   */
  async askRestart (chatId, messages) {
    const refusal = this.restartRefusal(messages)
    if (refusal !== undefined) {
      await this.say(chatId, refusal)
      return
    }
    const menuId = this.menus.put(chatId, { kind: 'restart-confirm' })
    const view = renderRestartConfirm({ menuId, messages })
    await this.say(chatId, view.text, view.markup)
  }

  /**
   * Whether `appRestart` currently says a restart can run.
   *
   * The service is optional. A Host without the restart plugin, a disposed
   * plugin, or a `status` that throws all read as "not offered": the menu then
   * omits `/restart` and the bot keeps answering everything else.
   *
   * @returns true only for `status().available === true`.
   */
  restartOffered () {
    const service = this.lookup('appRestart')
    if (service === undefined || typeof service.status !== 'function') return false
    try {
      return service.status()?.available === true
    } catch (cause) {
      this.warn(`could not read whether a restart is available: ${firstLine(cause)}`)
      return false
    }
  }

  /**
   * Whether `permissionPresets` is composed and both the catalog and the write
   * path are available.
   *
   * @returns true only when `catalog()` and `setPreset()` exist.
   */
  accessOffered () {
    const service = this.lookup('permissionPresets')
    return service !== undefined
      && typeof service.catalog === 'function'
      && typeof service.setPreset === 'function'
  }

  /**
   * What the model menu says about permission mode: a button label, when the
   * chat is bound and a preset can be named, or nothing when access is absent.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @returns `{ label }`, or undefined when no access row belongs in the menu.
   */
  async accessStrip (chatId, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return undefined
    const currentValue = await this.currentPermission(sessionId)
    if (currentValue === undefined) return { label: messages.headerUnknown }
    if (currentValue === 'custom') return { label: messages.accessCustom }
    return { label: presetLabel(currentValue, undefined, messages) }
  }

  /**
   * The permission preset shown in the UI for one Session.
   *
   * @param sessionId - Session to read.
   * @returns `permissions.currentValue`, or undefined when it cannot be read.
   */
  async currentPermission (sessionId) {
    const values = await this.projectionValues(sessionId)
    const current = values?.permissions?.currentValue
    return typeof current === 'string' && current !== '' ? current : undefined
  }

  /**
   * The permission mode of one Session, in the sender's words.
   *
   * @param sessionId - Session to read.
   * @param messages - the sender's table.
   * @returns one line for a confirmation or status reply.
   */
  async accessModeLine (sessionId, messages) {
    const currentValue = await this.currentPermission(sessionId)
    if (currentValue === undefined) return messages.headerUnknown
    if (currentValue === 'custom') return messages.accessCustom
    return presetLabel(currentValue, undefined, messages)
  }

  /**
   * Which optional settings rows exist on this Host for one chat.
   *
   * @param chatId - Telegram chat.
   * @returns flags for context tiers, agent presets, teamwork and access.
   */
  async settingsOffered (chatId) {
    const model = await this.currentModel(chatId)
    const tier = this.contextTierOf(model)
    return {
      context: Array.isArray(tier?.tiers) && tier.tiers.length >= 2,
      agentPreset: this.agentPresetsOffered(),
      team: this.agentTeamsOffered(),
      access: this.accessOffered(),
    }
  }

  /**
   * Whether `agentPresets` exposes a catalog the bot can list.
   *
   * @returns true when `catalog` exists.
   */
  agentPresetsOffered () {
    const service = this.lookup('agentPresets')
    return service !== undefined
      && (typeof service.list === 'function' || typeof service.catalog === 'function')
  }

  /**
   * Whether teamwork can be toggled for the bound agent.
   *
   * @returns true when `setEnabled` exists.
   */
  agentTeamsOffered () {
    const service = this.lookup('agentTeams')
    return service !== undefined && typeof service.setEnabled === 'function'
  }

  /**
   * Facts for `/status` and `/settings`, read from projections and services.
   *
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   * @returns a facts object for {@link renderStatusFacts}.
   */
  async collectFacts (chatId, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return undefined
    let session
    try {
      const answer = await this.ctx.sessionController.list({}, AbortSignal.timeout(READ_TIMEOUT_MS))
      const item = (answer.items ?? []).find((candidate) => candidate.sessionId === sessionId)
      session = item === undefined ? { sessionId, title: '' } : { sessionId, title: titleOf(item) }
    } catch {
      session = { sessionId, title: '' }
    }
    const values = await this.projectionValues(sessionId)
    const model = await this.currentModel(chatId)
    const workspace = shortPath(workspaceOf(values) ?? this.defaultWorkspace(), homedir())
    const known = await this.describeModel(model)
    const contextTier = this.contextTierOf(model)
    const reliableSelected = contextTier?.explicit !== undefined
      || contextTier?.fallbackLabelReliable === true
    let contextTierLabel = messages.headerUnknown
    if (reliableSelected && contextTier?.selected !== undefined) {
      contextTierLabel = tierTokens(contextTier.tiers, contextTier.selected)
        ?? contextTier.selected
    }
    const contextWindow = await this.contextWindowOf(model, values)
    if (!reliableSelected && isTokenCount(contextWindow)) {
      contextTierLabel = formatTokenCount(contextWindow)
    } else if (contextTierLabel === messages.headerUnknown && isTokenCount(contextWindow)) {
      contextTierLabel = formatTokenCount(contextWindow)
    }
    const pressure = values?.contextPressure
    let selectedTokens
    if (reliableSelected && contextTier?.selected !== undefined && Array.isArray(contextTier.tiers)) {
      const row = contextTier.tiers.find((candidate) => candidate?.id === contextTier.selected)
      const tok = row?.tokens ?? row?.contextWindow
      if (isTokenCount(tok)) selectedTokens = tok
    }
    const contextStatusLine = formatContextStatusLine({
      selected: reliableSelected && contextTierLabel !== messages.headerUnknown ? contextTierLabel : undefined,
      selectedTokens,
      measured: isTokenCount(pressure?.contextWindow) ? pressure.contextWindow : contextWindow,
      used: pressure,
      trustSelected: reliableSelected,
    }, messages)
    const facts = {
      session,
      workspace: workspace === '' ? undefined : workspace,
      model,
      modelName: typeof known?.name === 'string' && known.name !== '' ? known.name : undefined,
      contextTierLabel,
      contextStatusLine,
      reasoning: reasoningOf(known?.reasoning, model),
      fast: this.fastOf(model),
    }
    if (this.accessOffered()) {
      facts.access = await this.accessModeLine(sessionId, messages)
    }
    if (values !== undefined && Object.hasOwn(values, 'agentPreset')) {
      const raw = values.agentPreset
      const preset = raw === null
        ? null
        : (typeof raw === 'string' && raw !== ''
          ? raw
          : (typeof raw?.currentValue === 'string' && raw.currentValue !== '' ? raw.currentValue : undefined))
      if (preset === null) {
        const catalog = await this.readAgentPresets()
        const defaultId = typeof catalog?.defaultId === 'string' && catalog.defaultId !== ''
          ? catalog.defaultId
          : (typeof this.lookup('agentPresets')?.defaultId === 'string' ? this.lookup('agentPresets').defaultId : undefined)
        facts.agentPreset = defaultId === undefined
          ? messages.presetDefaultUnknown
          : messages.presetDefaultMark.replace('{mode}', agentPresetDisplayName(defaultId, messages))
      } else if (preset !== undefined) {
        facts.agentPreset = agentPresetDisplayName(preset, messages)
      }
    }
    if (values !== undefined && Object.hasOwn(values, 'agentTeam')) {
      const team = values.agentTeam?.enabled
      if (typeof team === 'boolean') {
        facts.agentTeam = team
        facts.teamEnabled = team
      }
    }
    return facts
  }

  /**
   * Workspace id for the bound Session from the registry, without remembered fallback.
   *
   * @param sessionId - bound Session.
   * @returns workspace id when listed in the registry.
   */
  workspaceForBoundSession (sessionId) {
    const registry = this.workspaceRegistry()
    if (registry === undefined || sessionId === undefined) return undefined
    try {
      const listed = registry.list()
      if (!Array.isArray(listed)) return undefined
      const found = listed.find((entry) => Array.isArray(entry?.sessionIds) && entry.sessionIds.includes(sessionId))
      if (found !== undefined && typeof found.id === 'string' && found.id !== '') return found.id
    } catch (cause) {
      this.warn(`could not read the workspace list for settings: ${firstLine(cause)}`)
    }
    return undefined
  }

  /**
   * Agent preset catalog rows from `list()` or `catalog()`.
   *
   * @returns `{ presets, defaultId? }`, or undefined when unreadable.
   */
  async readAgentPresets () {
    const service = this.lookup('agentPresets')
    if (service === undefined) return undefined
    try {
      if (typeof service.list === 'function') {
        const answer = await Promise.resolve(service.list())
        const presets = Array.isArray(answer?.presets) ? answer.presets : (Array.isArray(answer) ? answer : [])
        const defaultId = typeof answer?.defaultId === 'string' ? answer.defaultId : undefined
        return { presets, defaultId }
      }
      if (typeof service.catalog === 'function') {
        const catalog = await Promise.resolve(service.catalog())
        const presets = Array.isArray(catalog?.presets)
          ? catalog.presets
          : (Array.isArray(catalog?.options) ? catalog.options : [])
        const defaultId = typeof catalog?.defaultId === 'string' ? catalog.defaultId : undefined
        return { presets, defaultId }
      }
    } catch (cause) {
      this.warn(`could not read agent presets: ${firstLine(cause)}`)
    }
    return undefined
  }

  /**
   * The context tier in effect for one selection.
   *
   * @param selection - `{ provider, model }`.
   * @returns `{ offered, selected?, tiers? }`, or undefined when unreadable.
   */
  contextTierOf (selection) {
    if (selection === undefined) return undefined
    try {
      const pack = this.readProviderConfig(selection.provider)
      if (pack === undefined) return undefined
      const catalog = Array.isArray(pack.config?.liveCatalog) ? pack.config.liveCatalog : undefined
      if (catalog === undefined) return undefined
      const row = catalog.find((candidate) => candidate?.id === selection.model)
      const rawTiers = Array.isArray(row?.contextTiers) ? row.contextTiers : []
      const tiers = normalizeContextTiers(rawTiers)
      if (tiers.length === 0) return { offered: false }
      const baseRoot = pack.baseRoot
      const userRoot = pack.userRoot
      const userOptions = userRoot !== null && typeof userRoot === 'object' ? userRoot.modelOptions : undefined
      const baseOptions = baseRoot !== null && typeof baseRoot === 'object' ? baseRoot.modelOptions : undefined
      const merged = mergedModelLayer(userOptions, baseOptions, selection.model)
      const saved = typeof merged?.context === 'string' && merged.context !== '' ? merged.context : undefined
      const pref = readContextPreference(pack.config)
      const fallback = resolvePreferredContextTier(tiers, pref.preference)
      const explicit = saved !== undefined && tiers.some((candidate) => candidate.id === saved)
        ? saved
        : undefined
      const selected = explicit ?? fallback
      return {
        offered: true,
        selected,
        explicit,
        fallback,
        fallbackLabelReliable: pref.fallbackLabelReliable,
        tiers,
      }
    } catch {
      return undefined
    }
  }

  /**
   * Read one provider's settings layer for menus and writes.
   *
   * @param provider - provider id; defaults to the first configurable row.
   * @returns config roots and the directory entry, or undefined.
   */
  readProviderConfig (provider) {
    const llm = this.lookup('llm')
    const settings = this.lookup('settings')
    if (llm === undefined || settings === undefined
      || typeof llm.listConfigurableProviders !== 'function'
      || typeof settings.describe !== 'function') return undefined
    const directory = llm.listConfigurableProviders()
    if (!Array.isArray(directory)) return undefined
    const entry = provider === undefined
      ? directory[0]
      : directory.find((candidate) => candidate?.provider === provider)
    if (entry === undefined) return undefined
    const rows = settings.describe({ redactSecrets: true })
    const row = (Array.isArray(rows) ? rows : []).find((candidate) => candidate?.ns === entry.settingsNs)
    const config = pathOf(row?.value, entry.settingsPath)
    if (config === null || typeof config !== 'object') return undefined
    const userRoot = pathOf(row?.user, entry.settingsPath)
    const baseRoot = pathOf(row?.base, entry.settingsPath)
    return { entry, row, config, userRoot, baseRoot }
  }

  /**
   * Switch one Session to a named preset, waking a cold Session when needed.
   *
   * The write is {@link PermissionPresetService.setPreset} on
   * `packages/interaction/permission-presets/src/index.ts:326`. When the Host
   * reports no live Session, the current route is restored with
   * `sessionController.selectModel` from `modelSelection.next`
   * (`packages/api/session-controller/src/index.ts:289-291`,
   * `packages/api/session-controller/src/commands.ts:172`) and the preset is
   * written once more.
   *
   * @param sessionId - live or cold Session.
   * @param preset - catalog value to install.
   * @returns `{ currentValue }` from `setPreset`.
   */
  async applyPreset (sessionId, preset) {
    const permissionPresets = this.lookup('permissionPresets')
    if (permissionPresets === undefined) throw new Error('permission presets are unavailable')
    const write = (name) => Promise.resolve(permissionPresets.setPreset({ sessionId, preset: name }))
    try {
      return await write(preset)
    } catch (cause) {
      if (!isNoLiveSessionError(cause)) throw cause
      const selection = modelSelectionOf((await this.projectionValues(sessionId))?.modelSelection?.next)
      if (selection === undefined) throw markColdAccessFailure(cause)
      try {
        await this.ctx.sessionController.selectModel({ sessionId, ...selection })
      } catch (selectCause) {
        throw markColdAccessFailure(selectCause)
      }
      try {
        return await write(preset)
      } catch (retryCause) {
        throw markColdAccessFailure(retryCause)
      }
    }
  }

  /**
   * Record one permission preset and say what took effect.
   *
   * @param chatId - Telegram chat.
   * @param preset - catalog value.
   * @param messages - the sender's table.
   * @returns `{ ok, text }`.
   */
  async writeAccess (chatId, preset, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return { ok: false, text: messages.startNoChats }
    try {
      const settled = await this.applyPreset(sessionId, preset)
      const actual = typeof settled?.currentValue === 'string'
        ? settled.currentValue
        : await this.currentPermission(sessionId)
      const label = actual === 'custom'
        ? messages.accessCustom
        : presetLabel(actual, undefined, messages)
      if (actual === preset) return { ok: true, text: `${messages.accessSet}: ${label}` }
      const requested = presetLabel(preset, undefined, messages)
      return {
        ok: true,
        text: messages.accessDiffers.replace('{actual}', label).replace('{requested}', requested),
      }
    } catch (cause) {
      const line = firstLine(cause)
      return {
        ok: false,
        text: cause?.coldAccess === true ? `${line}\n\n${messages.accessColdHint}` : line,
      }
    }
  }

  /**
   * Open the confirmation or write one permission preset from an access menu.
   */
  async pickAccess (update, menuId, index, messages) {
    const menu = this.menus.take(menuId, update.chatId)
    if (menu?.kind !== 'access') {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    const option = menu.options[Number(index)]
    if (option === undefined || typeof option.value !== 'string') {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    if (accessNeedsConfirm(option.value)) {
      await this.answerCall(update.callbackId, undefined)
      const label = presetLabel(option.value, option.name, messages)
      const confirmId = this.menus.put(update.chatId, { kind: 'access-confirm', preset: option.value })
      const view = renderAccessConfirm({ menuId: confirmId, messages, mode: label })
      await this.deliver(update.chatId, view.text, view.markup, update.messageId)
      return
    }
    await this.reportAccessOutcome(update, await this.writeAccess(update.chatId, option.value, messages), messages)
  }

  /**
   * Confirm or cancel a full-access request, or refuse a stale press.
   */
  async onAccessConfirm (update, menuId, index, messages) {
    const menu = this.menus.take(menuId, update.chatId)
    if (menu?.kind !== 'access-confirm') {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    if (index === '1') {
      const sessionId = this.bindings.get(update.chatId)
      const mode = sessionId === undefined
        ? messages.headerUnknown
        : await this.accessModeLine(sessionId, messages)
      const text = messages.accessCancelled.replace('{mode}', mode)
      await this.answerCall(update.callbackId, undefined)
      await this.dismiss(update.chatId, update.messageId, text)
      return
    }
    if (index !== '0' || typeof menu.preset !== 'string') {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    await this.reportAccessOutcome(update, await this.writeAccess(update.chatId, menu.preset, messages), messages)
  }

  /**
   * Answer a callback and either replace the message on success or edit it with
   * the full error while the popup stays within Telegram's limit.
   *
   * @param update - the callback update.
   * @param outcome - `{ ok, text }` from {@link TelegramBot.writeAccess}.
   * @param messages - the sender's table.
   */
  async reportAccessOutcome (update, outcome, messages) {
    if (outcome.ok) {
      await this.answerCall(update.callbackId, outcome.text)
      await this.dismiss(update.chatId, update.messageId, outcome.text)
      return
    }
    await this.answerCall(update.callbackId, accessPopupText(outcome.text, messages))
    await this.editPlain(update.chatId, update.messageId, outcome.text, null)
  }

  /**
   * The sentence a `/restart` shows when a restart must not run, or undefined
   * when the button should be offered.
   *
   * @param messages - the sender's table.
   * @returns the refusal, in the sender's language, or undefined.
   */
  restartRefusal (messages) {
    const service = this.lookup('appRestart')
    const fallback = messages.restartUnavailable.replace('{reason}', messages.restartNoService)
    if (service === undefined || typeof service.status !== 'function') return fallback
    try {
      const status = service.status()
      if (status?.available === true) return undefined
      const reason = typeof status?.reason === 'string' && status.reason.trim() !== ''
        ? status.reason.trim()
        : messages.restartNoService
      return messages.restartUnavailable.replace('{reason}', localizeRestartReason(messages, reason))
    } catch (cause) {
      return messages.restartUnavailable.replace('{reason}', localizeRestartReason(messages, firstLine(cause)))
    }
  }

  /**
   * Act on the restart confirmation, or refuse it.
   *
   * The menu record has to exist, belong to this chat and be a restart
   * confirmation. Anything else — a stale id, another chat's menu, or the id
   * of a chat list — is `menuStale`, and the restart service is not called.
   * `menus.get` already drops an expired record and a record stored for a
   * different chat, so those arrive here as a missing menu.
   *
   * A press that does confirm runs in one order and each step is awaited: the
   * callback is answered, the chat is told the restart is underway, the chat id
   * is stored, and only then is the service asked. The service's `restart` is
   * asynchronous; not awaiting it would race the process exit against the write.
   *
   * @param update - the callback update.
   * @param menuId - menu id from the payload.
   * @param index - button index; the only button is `0`.
   * @param messages - the sender's table.
   */
  async onRestartChoice (update, menuId, index, messages) {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'restart-confirm' || index !== '0') {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    // Consume before the first await. A second tap of this button is handled
    // only once this function yields, and by then the record is gone, so it
    // cannot start another restart or delete the note this one is about to store.
    this.menus.take(menuId, update.chatId)
    if (this.restartInFlight === true) {
      await this.answerCall(update.callbackId, messages.restarting)
      return
    }
    this.restartInFlight = true
    await this.answerCall(update.callbackId, undefined)
    // The button stays on the message until the keyboard is dropped. The record
    // is already gone, so a tap that lands before this edit still cannot restart.
    await this.editPlain(update.chatId, update.messageId, messages.restartAsk, null)
    await this.say(update.chatId, messages.restarting)
    try {
      await this.writePendingNotice(update.chatId)
    } catch (cause) {
      // No note was stored, so there is nothing to delete. Restarting anyway
      // would quit the app with no way to say it came back.
      this.restartInFlight = false
      this.warn(`could not remember the restart notice: ${firstLine(cause)}`)
      await this.say(update.chatId, `${messages.restartFailed}: ${firstLine(cause)}`)
      return
    }
    const service = this.lookup('appRestart')
    if (service === undefined || typeof service.restart !== 'function') {
      this.restartInFlight = false
      await this.clearPendingNotice()
      await this.say(update.chatId, messages.restartUnavailable.replace('{reason}', messages.restartNoService))
      return
    }
    let result
    try {
      result = await service.restart({ via: 'telegram' })
    } catch (cause) {
      // The process is still up. Leaving the note would make the next start
      // say the app came back, which it did not.
      this.restartInFlight = false
      await this.clearPendingNotice()
      await this.say(update.chatId, `${messages.restartFailed}: ${firstLine(cause)}`)
      return
    }
    if (result?.ok !== true) {
      this.restartInFlight = false
      await this.clearPendingNotice()
      const text = typeof result?.text === 'string' && result.text.trim() !== ''
        ? result.text
        : messages.restartFailed
      await this.say(update.chatId, text)
      return
    }
    // Accepted. The flag stays set and the note stays stored: the process is
    // about to exit, and a later refusal must not erase this note. If this
    // process is still here when the note expires, dropping the note also
    // drops the flag, so another /restart can run.
  }

  /**
   * Remember which chat confirmed a restart, and when.
   *
   * @param chatId - Telegram chat to tell once the app is back.
   */
  async writePendingNotice (chatId) {
    const at = Date.now()
    await this.ctx.credentials.modifyRecord(RESTART_NOTICE_RECORD, () => Promise.resolve({
      kind: 'grant',
      payload: { version: 1, chatId: String(chatId), at, pid: process.pid },
    }))
  }

  /**
   * Forget the restart note. An absent record is not an error.
   *
   * This is `CredentialProvider.deleteRecord`: removing a missing record is a
   * no-op, and a `modifyRecord` that returns undefined leaves the entry where
   * it is, so it cannot remove the note.
   */
  async clearPendingNotice () {
    try {
      await this.ctx.credentials.deleteRecord(RESTART_NOTICE_RECORD)
    } catch (cause) {
      this.warn(`could not drop the restart notice: ${firstLine(cause)}`)
    }
  }

  /**
   * The stored restart note, when it is one this bot wrote.
   *
   * A record in some other shape is deleted: this key belongs to the note, and
   * a foreign payload would otherwise be re-read on every start.
   *
   * @returns `{ chatId, at }`, or undefined when there is nothing to send.
   */
  async readPendingNotice () {
    let record
    try {
      record = await this.ctx.credentials.readRecord(RESTART_NOTICE_RECORD)
    } catch (cause) {
      this.warn(`could not read the restart notice: ${firstLine(cause)}`)
      return undefined
    }
    if (record === undefined) return undefined
    const notice = noticeOf(record)
    if (notice === undefined) {
      await this.clearPendingNotice()
      return undefined
    }
    return notice
  }

  /**
   * Tell the chat that confirmed a restart that the app is back, then forget it.
   *
   * A note older than {@link RESTART_NOTICE_TTL_MS} is deleted with nothing
   * sent. The bindings are read first so the message uses the language that
   * chat last wrote in, which lives in the same store.
   */
  deliverPendingNotice () {
    // start() does not await this, and the first update can arrive while that
    // attempt is still in flight. One run at a time, so the chat is not told
    // twice that the app is back.
    if (this.deliveringNotice !== undefined) return this.deliveringNotice
    const run = this.deliverPendingNoticeOnce().finally(() => {
      if (this.deliveringNotice === run) this.deliveringNotice = undefined
    })
    this.deliveringNotice = run
    return run
  }

  async deliverPendingNoticeOnce () {
    try {
      await this.loadBindings()
      const notice = await this.readPendingNotice()
      if (notice === undefined) return
      if (Date.now() - notice.at > RESTART_NOTICE_TTL_MS) {
        await this.clearPendingNotice()
        // The helper did not leave this process. The note was the only record
        // that a restart was underway, and it has expired, so /restart may be
        // asked again instead of answering "Перезапускаю…" forever.
        this.restartInFlight = false
        return
      }
      // The bot can be started again inside the process that wrote the note,
      // for instance when a setting changes. That is not the app coming back,
      // so the note stays until a process with a different id reads it.
      if (notice.pid === process.pid) return
      const messages = botMessages(this.locales.get(notice.chatId) ?? '')
      const sent = await this.say(notice.chatId, messages.restartOnline)
      // A chat that could not be reached keeps the note, so the next attempt
      // tries again. Deleting it here would lose the only copy.
      if (sent?.ok === true) await this.clearPendingNotice()
    } catch (cause) {
      this.warn(`could not deliver the restart notice: ${firstLine(cause)}`)
    }
  }

  /**
   * Run one of the greeting buttons.
   *
   * @param action - `new`, `chats`, `model`, `status` or `stop`.
   * @param chatId - Telegram chat.
   * @param messages - the sender's table.
   */
  async runAction (action, chatId, messages) {
    if (action === 'new') return this.newChat(chatId, messages)
    if (action === 'chats') return this.showChats(chatId, messages)
    if (action === 'archive') return this.showArchive(chatId, messages)
    if (action === 'model') return this.showModels(chatId, messages)
    if (action === 'status') return this.showStatus(chatId, messages)
    if (action === 'stop') return this.stopTurn(chatId, messages)
    if (action === 'access') return this.showAccess(chatId, messages)
    if (action === 'settings') return this.showSettings(chatId, messages)
    await this.say(chatId, messages.menuStale)
  }

  /** Switch the chat to the Session behind one button. */
  async pickChat (callbackId, update, menuId, index, messages) {
    const menu = this.menus.get(menuId, update.chatId)
    const picked = menu?.kind === 'chats' ? menu.items[Number(index)] : undefined
    if (picked === undefined) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    // A list drawn before the hide switched on can still name a team chat.
    // Binding to it would put the conversation back into the workspace the
    // operator asked not to see. The chat already bound stays pressable.
    if (this.teamChatHidden(picked.sessionId) && String(picked.sessionId) !== this.bindings.get(update.chatId)) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    // A chat picked out of the archive is restored first: binding to an archived
    // Session would leave the chat in a state where every turn is refused.
    if (menu.archived === true && !(await this.unarchive(picked.sessionId))) {
      await this.answerCall(callbackId, messages.archiveUnavailable)
      return
    }
    await this.bind(update.chatId, picked.sessionId)
    const note = menu.archived === true ? messages.archiveRestored : messages.chosen
    const line = `${note}: ${shortTitle(picked.title, messages)}`
    await this.answerCall(callbackId, line)
    await this.dismiss(update.chatId, update.messageId, line)
  }

  /** Start a new chat in one workspace and bind this Telegram chat to it. */
  async pickWorkspace (callbackId, update, menuId, index, messages) {
    const menu = this.menus.get(menuId, update.chatId)
    const entry = menu?.kind === 'workspaces' ? menu.items[Number(index)] : undefined
    if (entry === undefined || typeof entry.id !== 'string' || this.teamWorkspaceHidden(entry.id)) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const home = typeof menu.home === 'string' ? menu.home : homedir()
    if (workspaceStatus(entry) === 'missing-dir') {
      await this.answerCall(callbackId, messages.workspaceMissingDir)
      await this.dismiss(update.chatId, update.messageId, messages.workspaceMissingDir)
      return
    }
    const chatId = update.chatId
    const bound = this.bindings.get(chatId)
    if (
      bound !== undefined
      && Array.isArray(entry.sessionIds)
      && entry.sessionIds.includes(bound)
    ) {
      const title = workspaceLabel(entry, home)
      const path = shortPath(typeof entry.path === 'string' ? entry.path : '', home)
      const line = `${messages.workspaceAlreadyHere}: ${title} — ${path}`
      await this.answerCall(callbackId, line)
      await this.dismiss(update.chatId, update.messageId, line)
      return
    }
    try {
      const created = await this.ctx.sessionController.create({ workspaceId: entry.id })
      this.workspaces.set(chatId, entry.id)
      await this.bind(chatId, created.sessionId)
      const title = workspaceLabel(entry, home)
      const path = shortPath(typeof entry.path === 'string' ? entry.path : '', home)
      const line = `${messages.workspaceChosen}: ${title} — ${path}`
      await this.answerCall(callbackId, line)
      await this.dismiss(update.chatId, update.messageId, line)
    } catch (cause) {
      const code = typeof cause?.code === 'string' ? cause.code : ''
      // One answer, after the outcome is known. Deleting the menu would drop
      // the only copy of a failure, so the list is edited down to that sentence.
      if (code === 'session/workspace-attach-failed') {
        await this.answerCall(callbackId, messages.workspaceAttachFailed)
        await this.editPlain(update.chatId, update.messageId, messages.workspaceAttachFailed, null)
        return
      }
      const reason = code === 'workspace/not-found'
        ? messages.workspaceNotFound
        : `${messages.workspaceCreateFailed}: ${firstLine(cause)}`
      await this.answerCall(callbackId, reason)
      await this.editPlain(update.chatId, update.messageId, reason, null)
    }
  }

  /**
   * Drop one Session from the Host's archive.
   *
   * @param sessionId - Session to restore.
   * @returns true once the archive no longer holds it.
   */
  async unarchive (sessionId) {
    const registry = this.readArchive()
    if (typeof registry?.unarchiveSession !== 'function') return false
    try {
      await registry.unarchiveSession(sessionId)
      return true
    } catch (cause) {
      this.warn(`could not restore an archived chat: ${firstLine(cause)}`)
      return false
    }
  }

  /**
   * Either select the model at once or open its thinking levels.
   *
   * @param callbackId - press to acknowledge.
   * @param update - the callback update, for the chat and the message.
   * @param menuId - menu the button belongs to.
   * @param index - position in `entries`.
   * @param messages - the sender's table.
   */
  async pickModel (callbackId, update, menuId, index, messages) {
    const chatId = update.chatId
    const menu = this.menus.get(menuId, chatId)
    const entry = menu?.kind === 'models' ? menu.entries[Number(index)] : undefined
    if (entry === undefined) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const efforts = entry.model.reasoning?.efforts ?? []
    if (efforts.length === 0) {
      const outcome = await this.select(chatId, { provider: entry.provider, model: entry.model.id }, messages)
      await this.finishModelPick(callbackId, update, entry, { provider: entry.provider, model: entry.model.id }, outcome, messages)
      return
    }
    await this.answerCall(callbackId, undefined)
    const nextId = this.menus.put(chatId, { kind: 'efforts', entry, current: menu.current })
    const view = renderEffortMenu({ entry, current: menu.current, menuId: nextId, messages })
    await this.deliver(chatId, view.text, view.markup, update.messageId)
  }

  /** Select the thinking level of the model chosen a step earlier. */
  async pickEffort (callbackId, update, menuId, index, messages) {
    const chatId = update.chatId
    const menu = this.menus.get(menuId, chatId)
    const entry = menu?.kind === 'efforts' ? menu.entry : undefined
    const effort = entry === undefined ? undefined : (entry.model.reasoning?.efforts ?? [])[Number(index)]
    if (entry === undefined || effort === undefined) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const selection = { provider: entry.provider, model: entry.model.id, reasoningEffort: effort.id }
    const outcome = await this.select(chatId, selection, messages)
    await this.finishModelPick(callbackId, update, entry, selection, outcome, messages, {
      okLabel: messages.modelSetEffort,
      okLine: `${messages.modelSetEffort}: ${entry.model.name} · ${effort.name}`,
    })
  }

  /**
   * One settings-menu shortcut: model, access, presets or refresh.
   *
   * @param update - callback update.
   * @param menuId - menu id from the payload.
   * @param action - `m`, `a`, `e` or `r`.
   * @param messages - the sender's table.
   */
  async pickSettingsAction (update, menuId, action, messages) {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'settings') {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    const boundSettings = this.bindings.get(update.chatId)
    if (menu.sessionId !== undefined && menu.sessionId !== boundSettings) {
      await this.answerCall(update.callbackId, messages.menuStale)
      return
    }
    await this.answerCall(update.callbackId, undefined)
    if (action === 'a') {
      await this.showAccess(update.chatId, messages)
      return
    }
    if (action === 'm') {
      await this.showModels(update.chatId, messages)
      return
    }
    if (action === 'e') {
      await this.sendAgentPresets(update.chatId, messages, { settingsMessageId: update.messageId })
      return
    }
    if (action === 'r') {
      await this.refreshSettings(update.chatId, messages, update.messageId, undefined, menu.offered)
      return
    }
    await this.say(update.chatId, messages.menuStale)
  }

  /** Open the context tier list for the bound Session's model. */
  async openContextFromSettings (chatId, messages, options = {}) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.startNoChats)
      return
    }
    const model = await this.currentModel(chatId)
    const tier = this.contextTierOf(model)
    if (!Array.isArray(tier?.tiers) || tier.tiers.length < 2) {
      await this.say(chatId, messages.contextFailed)
      return
    }
    const values = await this.projectionValues(sessionId)
    const used = contextPressureUsed(values?.contextPressure)
    const menuId = this.menus.put(chatId, {
      kind: 'context-tiers',
      sessionId,
      selection: model,
      tiers: tier.tiers,
      fallbackId: tier.fallback,
      fallbackLabelReliable: tier.fallbackLabelReliable,
      explicitTier: tier.explicit,
    })
    const view = renderContextTiersMenu({
      tiers: tier.tiers,
      selected: tier.selected,
      fallbackId: tier.fallback,
      explicitTier: tier.explicit,
      fallbackLabelReliable: tier.fallbackLabelReliable,
      menuId,
      messages,
      usedTokens: used,
      modelId: model?.model,
    })
    await this.deliver(chatId, view.text, view.markup, options.edit)
  }

  /** Open the agent preset list for the bound Session. */
  async sendAgentPresets (chatId, messages, options = {}) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) {
      await this.say(chatId, messages.startNoChats)
      return
    }
    const catalog = await this.readAgentPresets()
    const presets = catalog?.presets
    if (!Array.isArray(presets) || presets.length === 0) {
      await this.say(chatId, messages.presetFailed)
      return
    }
    const values = await this.projectionValues(sessionId)
    const raw = values?.agentPreset
    const current = typeof raw === 'string' && raw !== ''
      ? raw
      : (typeof raw?.currentValue === 'string' && raw.currentValue !== '' ? raw.currentValue : undefined)
    let started = false
    try {
      const listed = await this.ctx.sessionController.list({}, AbortSignal.timeout(READ_TIMEOUT_MS))
      const item = (listed.items ?? []).find((candidate) => candidate.sessionId === sessionId)
      started = item?.blank !== true
    } catch {
      started = false
    }
    const menuId = this.menus.put(chatId, {
      kind: 'agent-presets',
      sessionId,
      started,
      presets,
      settingsMessageId: options.settingsMessageId,
    })
    const view = renderAgentPresetsMenu({ presets, current, menuId, messages, started })
    await this.deliver(chatId, view.text, view.markup, options.edit)
  }

  /** Claim the per-chat settings busy flag; returns false when already taken. */
  claimSettingsBusy (busyKey) {
    if (this.settingsBusy.has(busyKey)) return false
    this.settingsBusy.add(busyKey)
    return true
  }

  /** Write one context tier for the model in the context-tier menu. */
  async pickContextTier (callbackId, update, menuId, index, messages) {
    if (index === 'nav') {
      const menu = this.menus.get(menuId, update.chatId)
      if (menu?.kind !== 'context-tiers') {
        await this.answerCall(callbackId, messages.menuStale)
        return
      }
      const boundNav = this.bindings.get(update.chatId)
      if (menu.sessionId !== undefined && menu.sessionId !== boundNav) {
        await this.answerCall(callbackId, messages.menuStale)
        return
      }
      await this.answerCall(callbackId, undefined)
      await this.openContextFromSettings(update.chatId, messages, { edit: update.messageId })
      return
    }
    const busyKey = `${update.chatId}:k`
    if (!this.claimSettingsBusy(busyKey)) {
      await this.answerCall(callbackId, messages.settingsBusy)
      return
    }
    try {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'context-tiers') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const bound = this.bindings.get(update.chatId)
    if (menu.sessionId !== undefined && menu.sessionId !== bound) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const current = await this.currentModel(update.chatId)
    const saved = menu.selection
    if (current !== undefined && saved !== undefined
      && (current.provider !== saved.provider || current.model !== saved.model)) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    let tier
    let tierId
    if (index === 'd') {
      const fallbackId = typeof menu.fallbackId === 'string' ? menu.fallbackId : undefined
      if (fallbackId === undefined) {
        await this.answerCall(callbackId, messages.menuStale)
        return
      }
      tier = menu.tiers.find((row) => row.id === fallbackId) ?? { id: fallbackId }
      tierId = null
    } else {
      tier = menu.tiers[Number(index)]
      tierId = tier?.default === true
        ? null
        : (typeof tier?.id === 'string' && tier.id !== '' ? tier.id : null)
      if (tier === undefined || (tier.default !== true && typeof tier.id !== 'string')) {
        await this.answerCall(callbackId, messages.menuStale)
        return
      }
    }
    const selection = menu.selection
    if (selection === undefined) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
      const outcome = await this.setContextTier(selection, tierId, messages)
      await this.answerCall(callbackId, outcome.ok ? undefined : outcome.text)
      if (!outcome.ok) return
      const reliableDefault = menu.fallbackLabelReliable === true
      const label = tierId === null
        ? (reliableDefault
          ? (tierLabelFromTokens(tier) ?? messages.headerDefault)
          : messages.contextDefaultPlain)
        : (tierTokens(menu.tiers, tierId) ?? tierId)
      const values = bound === undefined ? undefined : await this.projectionValues(bound)
      const used = contextPressureUsed(values?.contextPressure)
      const tierTokensCount = tier.tokens ?? tier.contextWindow
      const small = tierId === null
        ? (reliableDefault && isTokenCount(used) && isTokenCount(tierTokensCount) && tierTokensCount < used)
        : (isTokenCount(used) && isTokenCount(tierTokensCount) && tierTokensCount < used)
      const modelName = typeof selection?.model === 'string' ? selection.model : messages.headerUnknown
      const fill = { model: modelName, tier: label }
      const line = small
        ? messages.contextSetSmall
          .replace('{model}', fill.model)
          .replace('{tier}', fill.tier)
          .replace('{used}', isTokenCount(used) ? formatTokenCount(used) : String(used))
        : messages.contextSet.replace('{model}', fill.model).replace('{tier}', fill.tier)
      await this.refreshSettings(update.chatId, messages, update.messageId, line)
    } finally {
      this.settingsBusy.delete(busyKey)
    }
  }

  /** Apply one agent preset to the bound chat. */
  async pickAgentPreset (callbackId, update, menuId, index, messages) {
    const busyKey = `${update.chatId}:e`
    if (!this.claimSettingsBusy(busyKey)) {
      await this.answerCall(callbackId, messages.settingsBusy)
      return
    }
    try {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'agent-presets') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const boundPreset = this.bindings.get(update.chatId)
    if (menu.sessionId !== undefined && menu.sessionId !== boundPreset) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const preset = menu.presets[Number(index)]
    if (preset === undefined || typeof preset.id !== 'string') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    if (preset.broken === true) {
      await this.answerCall(callbackId, messages.presetBroken)
      return
    }
    if (this.agentPresetsOffered() !== true) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
      const outcome = await this.applyAgentPreset(update.chatId, preset.id, messages, { started: menu.started === true })
      await this.answerCall(callbackId, outcome.ok ? undefined : outcome.text)
      if (!outcome.ok) return
      const ack = outcome.text ?? messages.presetSetHere
      // The list is a new message. Writing settings onto it left the original
      // card behind and looked like a second /settings. Edit the card that
      // opened the list, and drop the list.
      const homeId = menu.settingsMessageId
      if (homeId !== undefined && homeId !== update.messageId) {
        await this.refreshSettings(update.chatId, messages, homeId, ack)
        await this.dismiss(update.chatId, update.messageId, ack)
      } else {
        await this.refreshSettings(update.chatId, messages, update.messageId, ack)
      }
    } finally {
      this.settingsBusy.delete(busyKey)
    }
  }

  /** Toggle teamwork for the agent behind the bound Session. */
  async pickTeamToggle (callbackId, update, menuId, index, messages) {
    if (index !== '0' && index !== '1') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const busyKey = `${update.chatId}:t`
    if (!this.claimSettingsBusy(busyKey)) {
      await this.answerCall(callbackId, messages.settingsBusy)
      return
    }
    const wanted = index === '1'
    try {
    const menu = this.menus.get(menuId, update.chatId)
    if (menu?.kind !== 'settings') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const boundTeam = this.bindings.get(update.chatId)
    if (menu.sessionId !== undefined && menu.sessionId !== boundTeam) {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
      const outcome = await this.setTeamEnabled(update.chatId, wanted, messages)
      await this.answerCall(callbackId, outcome.ok ? undefined : outcome.text)
      if (!outcome.ok) return
      const stateWord = wanted === true ? messages.headerOn : messages.headerOff
      let line = messages.teamSet.replace('{state}', stateWord)
      if (wanted === true) line += ` ${messages.teamCostNote}`
      const sessionId = this.bindings.get(update.chatId)
      if (sessionId !== undefined) {
        try {
          const run = await this.ctx.sessionController.state({ sessionId }, AbortSignal.timeout(READ_TIMEOUT_MS))
          if (run?.running === true) line += `\n${messages.teamNextStep}`
        } catch { /* state unknown */ }
      }
      await this.refreshSettings(update.chatId, messages, update.messageId, line)
    } finally {
      this.settingsBusy.delete(busyKey)
    }
  }

  /**
   * Write a context tier through provider `modelOptions.context`.
   *
   * @param selection - `{ provider, model }`.
   * @param tier - tier id to select.
   * @param messages - the sender's table.
   * @returns `{ ok, text? }`.
   */
  async setContextTier (selection, tier, messages) {
    const settings = this.lookup('settings')
    const llm = this.lookup('llm')
    if (settings === undefined || llm === undefined
      || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function'
      || typeof llm.listConfigurableProviders !== 'function') {
      return { ok: false, text: messages.contextFailed }
    }
    const entry = llm.listConfigurableProviders().find((candidate) => candidate?.provider === selection.provider)
    if (entry === undefined) return { ok: false, text: messages.contextFailed }
    const wanted = typeof tier === 'string' && tier !== '' ? tier : null
    const writeOnce = async () => {
      const rows = settings.describe({ redactSecrets: true })
      const row = (Array.isArray(rows) ? rows : []).find((candidate) => candidate?.ns === entry.settingsNs)
      if (row === undefined) throw new Error('provider settings are unreadable')
      const userRoot = pathOf(row?.user, entry.settingsPath)
      const baseRoot = pathOf(row?.base, entry.settingsPath)
      const userOptions = userRoot !== null && typeof userRoot === 'object' ? userRoot.modelOptions : undefined
      const baseOptions = baseRoot !== null && typeof baseRoot === 'object' ? baseRoot.modelOptions : undefined
      const sparse = sparseModelOptionField(
        userOptions !== null && typeof userOptions === 'object' ? userOptions : {},
        baseOptions !== null && typeof baseOptions === 'object' ? baseOptions : {},
        selection.model,
        'context',
        wanted,
      )
      const modelOptionsPath = [...entry.settingsPath, 'modelOptions']
      const op = Object.keys(sparse).length === 0
        ? { op: 'unset', path: modelOptionsPath }
        : { op: 'set', path: modelOptionsPath, value: sparse }
      await settings.mutate(entry.settingsNs, [op], row.revision)
      this.headerWindows.delete(`${selection.provider}\u0000${selection.model}`)
      const after = settings.describe({ redactSecrets: true })
      const afterRow = (Array.isArray(after) ? after : []).find((candidate) => candidate?.ns === entry.settingsNs)
      const merged = pathOf(afterRow?.value, entry.settingsPath)
      const mergedOptions = merged !== null && typeof merged === 'object' ? merged.modelOptions : undefined
      const entryOpts = mergedOptions !== null && typeof mergedOptions === 'object'
        ? mergedOptions[selection.model]
        : undefined
      const tierState = this.contextTierOf(selection)
      const fallbackId = tierState?.fallback
      const actual = entryOpts !== null && typeof entryOpts === 'object' && typeof entryOpts.context === 'string'
        ? entryOpts.context
        : fallbackId
      if (wanted !== null && actual !== wanted) {
        const label = tierTokens(this.contextTierOf(selection)?.tiers, actual) ?? actual
        return { ok: false, text: `${messages.contextUnchanged}: ${label}` }
      }
      return { ok: true }
    }
    try {
      return await writeOnce()
    } catch (cause) {
      if (!settingsConflict(cause)) {
        return { ok: false, text: `${messages.contextFailed}: ${firstLine(cause)}` }
      }
      try {
        return await writeOnce()
      } catch (again) {
        return { ok: false, text: `${messages.contextRefused}: ${firstLine(again)}` }
      }
    }
  }

  /**
   * Start or reuse a Session with one agent preset and bind the chat to it.
   *
   * @param chatId - Telegram chat.
   * @param presetId - catalog preset id.
   * @param messages - the sender's table.
   * @returns `{ ok, text? }`.
   */
  async applyAgentPreset (chatId, presetId, messages, options = {}) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return { ok: false, text: messages.startNoChats }
    const catalog = await this.readAgentPresets()
    const presets = catalog?.presets
    if (!Array.isArray(presets) || !presets.some((row) => row?.id === presetId)) {
      return { ok: false, text: messages.menuStale }
    }
    let summary
    try {
      const listed = await this.ctx.sessionController.list({}, AbortSignal.timeout(READ_TIMEOUT_MS))
      summary = (listed.items ?? []).find((candidate) => candidate.sessionId === sessionId)
    } catch {
      summary = undefined
    }
    const blankAtPress = summary?.blank === true
    const mode = agentPresetDisplayName(presetId, messages)
    const workspaceId = this.workspaceForBoundSession(sessionId)
    const cwd = workspaceId === undefined && typeof summary?.cwd === 'string' && summary.cwd !== ''
      ? summary.cwd
      : undefined
    if (workspaceId === undefined && cwd === undefined) {
      return { ok: false, text: messages.presetNoPlace }
    }
    const createRequest = { agentPreset: presetId }
    if (workspaceId !== undefined) createRequest.workspaceId = workspaceId
    else if (cwd !== undefined) createRequest.cwd = cwd
    if (blankAtPress === true) createRequest.sessionId = sessionId
    let created
    try {
      created = await this.ctx.sessionController.create(createRequest)
    } catch (cause) {
      const code = cause !== null && typeof cause === 'object' && typeof cause.code === 'string' ? cause.code : ''
      if (settingsConflict(cause) || code.includes('CONFLICT') || code.includes('conflict')) {
        return {
          ok: false,
          text: messages.presetNotApplied
            .replace('{mode}', mode)
            .replace('{actual}', firstLine(cause)),
        }
      }
      return { ok: false, text: `${messages.presetFailed}: ${firstLine(cause)}` }
    }
    const actualPreset = typeof created?.agentPreset === 'string' ? created.agentPreset : undefined
    const actualLabel = actualPreset === undefined
      ? messages.headerUnknown
      : agentPresetDisplayName(actualPreset, messages)
    const targetSessionId = typeof created?.sessionId === 'string' ? created.sessionId : sessionId
  const mismatch = actualPreset !== presetId
    if (targetSessionId === sessionId) {
      if (mismatch) {
        return {
          ok: false,
          text: messages.presetNotApplied.replace('{mode}', mode).replace('{actual}', actualLabel),
        }
      }
      return { ok: true, text: messages.presetSetHere.replace('{mode}', mode) }
    }
    try {
      await this.bind(chatId, targetSessionId)
    } catch (cause) {
      return { ok: false, text: `${messages.presetFailed}: ${firstLine(cause)}` }
    }
    if (mismatch) {
      return {
        ok: true,
        text: messages.presetNotAppliedNew.replace('{mode}', mode).replace('{actual}', actualLabel),
      }
    }
    return { ok: true, text: messages.presetNewChat.replace('{mode}', mode) }
  }

  /**
   * Turn teamwork on or off for the agent behind one chat.
   *
   * @param chatId - Telegram chat.
   * @param on - desired state.
   * @param messages - the sender's table.
   * @returns `{ ok, text? }`.
   */
  async setTeamEnabled (chatId, on, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return { ok: false, text: messages.startNoChats }
    const teams = this.lookup('agentTeams')
    if (teams === undefined || typeof teams.setEnabled !== 'function') {
      return { ok: false, text: messages.teamFailed }
    }
    let found
    const signal = AbortSignal.timeout(READ_TIMEOUT_MS)
    try {
      if (typeof this.ctx.sessionController?.resolveAgent === 'function') {
        found = await this.ctx.sessionController.resolveAgent(sessionId, signal)
      } else {
        const resolver = this.lookup('resolveAgent')
        if (typeof resolver?.resolveAgent === 'function') {
          found = await Promise.resolve(resolver.resolveAgent(sessionId))
        }
      }
    } catch (cause) {
      return { ok: false, text: `${messages.teamFailed}: ${firstLine(cause)}` }
    }
    if (found !== null && typeof found === 'object' && 'error' in found) {
      return { ok: false, text: `${messages.teamFailed}: ${firstLine(found.error)}` }
    }
    const agent = found !== null && typeof found === 'object' ? found.agent : undefined
    if (agent === undefined || agent === null) {
      return { ok: false, text: messages.teamFailed }
    }
    try {
      await Promise.resolve(teams.setEnabled(agent, on === true))
      return { ok: true }
    } catch (cause) {
      return { ok: false, text: `${messages.teamFailed}: ${firstLine(cause)}` }
    }
  }

  /** Toggle fast mode for the model chosen in the fast menu. */
  async pickFast (callbackId, update, menuId, index, messages) {
    if (index !== '0' && index !== '1') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const menu = this.menus.take(menuId, update.chatId)
    if (menu?.kind !== 'fast') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    const requestedOn = index === '1'
    const outcome = await this.setFast(menu.selection, requestedOn, messages, menu.entry.model.name)
    if (!outcome.ok) {
      await this.answerCall(callbackId, outcome.text)
      return
    }
    const label = outcome.on === true ? messages.fastSetOn : messages.fastSetOff
    const line = `${label}: ${menu.entry.model.name}`
    await this.answerCall(callbackId, line)
    await this.dismiss(update.chatId, update.messageId, line)
  }

  /**
   * After a model is selected, either open fast mode or close the menu.
   *
   * @param callbackId - press to acknowledge.
   * @param update - the callback update.
   * @param entry - catalog row for the model.
   * @param selection - what was written on the Session.
   * @param outcome - result of {@link select}.
   * @param messages - the sender's table.
   * @param options.okLabel - short acknowledgment when fast is not offered.
   * @param options.okLine - message text when fast is not offered.
   */
  async finishModelPick (callbackId, update, entry, selection, outcome, messages, options = {}) {
    const okLabel = options.okLabel ?? messages.modelSet
    const okLine = options.okLine ?? `${messages.modelSet}: ${entry.model.name}`
    if (!outcome.ok) {
      await this.answerCall(callbackId, outcome.text)
      return
    }
    const fast = this.fastOf(selection)
    if (fast?.offered === true) {
      await this.answerCall(callbackId, undefined)
      const menuId = this.menus.put(update.chatId, { kind: 'fast', entry, selection })
      const view = renderFastMenu({
        entry,
        on: fast.on === true,
        modelSetLine: okLine,
        menuId,
        messages,
      })
      await this.deliver(update.chatId, view.text, view.markup, update.messageId)
      return
    }
    await this.answerCall(callbackId, okLabel)
    await this.dismiss(update.chatId, update.messageId, okLine)
  }

  /**
   * Write fast mode for one model through the provider settings namespace.
   *
   * Only `modelOptions` is touched; on a revision conflict the write is tried once more.
   *
   * @param selection - `{ provider, model }`.
   * @param on - whether fast mode should be on.
   * @param messages - the sender's table.
   * @param modelName - display name for replies.
   * @returns `{ ok, text?, on? }` where `on` is the merged fast state after a successful write.
   */
  async setFast (selection, on, messages, modelName) {
    const settings = this.lookup('settings')
    const llm = this.lookup('llm')
    if (settings === undefined || llm === undefined
      || typeof settings.describe !== 'function' || typeof settings.mutate !== 'function'
      || typeof llm.listConfigurableProviders !== 'function') {
      return { ok: false, text: messages.fastFailed }
    }
    const entry = llm.listConfigurableProviders().find((candidate) => candidate?.provider === selection.provider)
    if (entry === undefined) return { ok: false, text: messages.fastFailed }
    const displayName = typeof modelName === 'string' && modelName !== '' ? modelName : selection.model
    const wantedOn = on === true
    const writeOnce = async () => {
      const rows = settings.describe({ redactSecrets: true })
      const row = (Array.isArray(rows) ? rows : []).find((candidate) => candidate?.ns === entry.settingsNs)
      if (row === undefined) throw new Error('provider settings are unreadable')
      const config = pathOf(row?.value, entry.settingsPath)
      if (config === null || typeof config !== 'object') throw new Error('provider settings are unreadable')
      const userRoot = pathOf(row?.user, entry.settingsPath)
      const baseRoot = pathOf(row?.base, entry.settingsPath)
      const userOptions = userRoot !== null && typeof userRoot === 'object' ? userRoot.modelOptions : undefined
      const baseOptions = baseRoot !== null && typeof baseRoot === 'object' ? baseRoot.modelOptions : undefined
      const sparse = sparseModelOptionField(
        userOptions !== null && typeof userOptions === 'object' ? userOptions : {},
        baseOptions !== null && typeof baseOptions === 'object' ? baseOptions : {},
        selection.model,
        'fast',
        wantedOn,
      )
      const modelOptionsPath = [...entry.settingsPath, 'modelOptions']
      const op = Object.keys(sparse).length === 0
        ? { op: 'unset', path: modelOptionsPath }
        : { op: 'set', path: modelOptionsPath, value: sparse }
      await settings.mutate(entry.settingsNs, [op], row.revision)
      const after = settings.describe({ redactSecrets: true })
      const afterRow = (Array.isArray(after) ? after : []).find((candidate) => candidate?.ns === entry.settingsNs)
      const merged = pathOf(afterRow?.value, entry.settingsPath)
      const mergedOptions = merged !== null && typeof merged === 'object' ? merged.modelOptions : undefined
      const entryOpts = mergedOptions !== null && typeof mergedOptions === 'object'
        ? mergedOptions[selection.model]
        : undefined
      const actualOn = entryOpts !== null && typeof entryOpts === 'object' && entryOpts.fast === true
      if (actualOn !== wantedOn) {
        const label = actualOn === true ? messages.fastUnchangedOn : messages.fastUnchangedOff
        return { ok: false, text: `${label}: ${displayName}` }
      }
      return { ok: true, on: actualOn }
    }
    try {
      return await writeOnce()
    } catch (cause) {
      if (!settingsConflict(cause)) {
        return { ok: false, text: `${messages.fastFailed}: ${firstLine(cause)}` }
      }
      try {
        return await writeOnce()
      } catch (again) {
        return { ok: false, text: `${messages.fastRefused}: ${firstLine(again)}` }
      }
    }
  }

  /**
   * Record one model selection on the bound Session.
   *
   * @param chatId - Telegram chat.
   * @param selection - `{ provider, model, reasoningEffort? }`.
   * @param messages - the sender's table.
   * @returns `{ ok, text }`, the text being why not when `ok` is false.
   */
  async select (chatId, selection, messages) {
    const sessionId = this.bindings.get(chatId)
    if (sessionId === undefined) return { ok: false, text: messages.startNoChats }
    try {
      await this.ctx.sessionController.selectModel({ sessionId, ...selection })
      return { ok: true, text: messages.modelSet }
    } catch (cause) {
      return { ok: false, text: `${messages.modelFailed}: ${firstLine(cause)}` }
    }
  }

  /** Answer one approval prompt. */
  async pickApproval (callbackId, requestId, action, messages) {
    const entry = this.approvals.get(requestId)
    if (entry === undefined) {
      await this.answerCall(callbackId, messages.approvalGone)
      return
    }
    this.approvals.delete(requestId)
    entry.settle(action === 'a' ? 'allowed-once' : 'rejected')
    await this.answerCall(callbackId, messages.approvalAnswered)
    // Every copy carried the same question. The one that was pressed and the
    // ones that were not all lose their buttons, each in its own language.
    for (const copy of entry.copies) {
      const wording = this.messagesFor(copy.chatId)
      await this.editPlain(copy.chatId, copy.messageId, `${copy.text}\n\n${wording.approvalAnswered}`, null)
    }
  }

  /** Answer one option of a user question. */
  async pickQuestion (callbackId, update, requestId, rest, messages) {
    const entry = this.questions.get(requestId)
    const index = Number(rest[0])
    const at = Number(rest[1])
    const waiter = entry?.current
    if (entry === undefined || waiter === undefined || waiter.index !== index) {
      await this.answerCall(callbackId, messages.approvalGone)
      return
    }
    const option = (entry.questions[index]?.options ?? [])[at]
    if (option === undefined || typeof option.label !== 'string') {
      await this.answerCall(callbackId, messages.menuStale)
      return
    }
    entry.current = undefined
    this.clearTyped(entry)
    waiter.settle({ id: entry.questions[index].id, selected: [option.label] })
    await this.answerCall(callbackId, messages.questionsAnswered)
    await this.retireQuestionCopies(entry, update, (wording) => `${wording.questionsAnswered}: ${option.label}`)
  }

  /* ------------------------------------------------------------------ approvals */

  /**
   * Offer an approval in the chats of the owner.
   *
   * The chat bound to the asking Session is preferred, and an unbound Session —
   * one started on the desktop window, usually — is asked of every account on
   * the allowlist, so a blocked turn is never left waiting for a window nobody
   * is looking at. The first press settles it; the other copies lose their
   * buttons. Only when no permitted chat exists at all does the next answerer
   * take the request. A send that reaches nobody is the same case: the chain
   * still owes an answer.
   *
   * @param request - the approval request.
   * @param next - the rest of the chain.
   * @returns the outcome for this request.
   */
  async onApproval (request, next) {
    try {
      const target = await this.promptChats(request.agent)
      if (target === undefined) return await next()
      if (request.signal?.aborted === true) return 'cancelled'
      const requestId = this.nextPromptId()
      // Only a prompt that is not this chat's own conversation needs naming:
      // otherwise every approval would repeat the title of the chat it is in.
      const chatName = target.own ? undefined : await this.promptName(request.agent)
      const copies = []
      for (const chatId of target.chatIds) {
        const messages = this.messagesFor(chatId)
        const view = renderApproval({
          requestId,
          toolName: request.toolName,
          reason: request.reason,
          displayReason: flattenReason(request.displayReason, this.locales.get(chatId) ?? ''),
          chatName,
          messages,
        })
        const sent = await this.say(chatId, view.text, view.markup)
        if (sent?.ok === true) copies.push({ chatId, messageId: sent.messageId, text: view.text })
      }
      if (copies.length === 0) return await next()
      const outcome = await new Promise((resolve) => {
        this.approvals.set(requestId, { copies, settle: resolve })
        request.signal?.addEventListener('abort', () => {
          if (this.approvals.delete(requestId)) resolve('cancelled')
        }, { once: true })
      })
      return outcome
    } catch (cause) {
      this.warn(`could not ask for an approval: ${firstLine(cause)}`)
      return await next()
    }
  }

  /* ------------------------------------------------------------------ questions */

  /**
   * Ask the Agent's questions in a chat of the owner.
   *
   * The button press answers one question; a question that accepts several
   * answers is answered by typing, because a chat keyboard cannot express a
   * set. A timed ask whose window closed keeps its buttons live: the answer then
   * goes through the questions projection, which is what settles the tool call.
   *
   * The chats are chosen exactly as an approval's are: the bound one first,
   * every allowlisted account otherwise.
   *
   * @param request - the user-questions request.
   * @param next - the rest of the chain.
   * @returns the answers, or the next answerer's result.
   */
  async onQuestion (request, next) {
    try {
      const target = await this.promptChats(request.agent)
      if (target === undefined) return await next()
      if (request.signal?.aborted === true) return await next()
      const requestId = this.nextPromptId()
      const entry = {
        chatIds: target.chatIds,
        copies: [],
        messages: this.messagesFor(target.chatIds[0]),
        chatName: target.own ? '' : await this.promptName(request.agent),
        questions: request.questions,
        answers: [],
        current: undefined,
        late: undefined,
        done: false,
        resolve: undefined,
        reject: undefined,
      }
      const promise = new Promise((resolve, reject) => {
        entry.resolve = resolve
        entry.reject = reject
      })
      this.questions.set(requestId, entry)
      request.signal?.addEventListener('abort', () => {
        if (entry.done) return
        if (request.wait?.callId !== undefined && request.agent !== undefined) {
          // The tool already returned "pending"; a later press still settles it.
          entry.late = { agent: request.agent, callId: request.wait.callId }
          entry.reject(new Error('the question was answered after the ask window closed'))
          return
        }
        entry.done = true
        this.questions.delete(requestId)
        entry.reject(new Error('the question was cancelled'))
      }, { once: true })
      void this.askAll(entry, requestId)
      return await promise
    } catch (cause) {
      this.warn(`could not ask a question: ${firstLine(cause)}`)
      return await next()
    }
  }

  /**
   * Walk the questions one at a time and settle the request.
   *
   * @param entry - the request entry registered by {@link onQuestion}.
   * @param requestId - its id in `questions`.
   */
  async askAll (entry, requestId) {
    try {
      for (const [index, question] of entry.questions.entries()) {
        entry.answers.push(await this.askOne(entry, question, index, requestId))
      }
      if (entry.late !== undefined) {
        // The tool call is already parked in the projection, so the answer is a
        // steered reply rather than the return value of this promise.
        await this.ctx.userQuestions.answer(entry.late.agent, entry.late.callId, { answers: entry.answers })
        for (const chatId of entry.chatIds) {
          await this.say(chatId, this.messagesFor(chatId).questionsAnswered)
        }
      }
      entry.done = true
      this.questions.delete(requestId)
      this.clearTyped(entry)
      entry.resolve({ answers: entry.answers })
    } catch (cause) {
      entry.done = true
      this.questions.delete(requestId)
      this.clearTyped(entry)
      entry.reject(cause)
    }
  }

  /**
   * Ask one question and wait for its answer.
   *
   * @param entry - the request entry.
   * @param question - one `AskUserQuestionItem`.
   * @param index - its position, which the button payload names.
   * @param requestId - the request id the payload names.
   * @returns the answer for this question.
   */
  async askOne (entry, question, index, requestId) {
    return await new Promise((resolve) => {
      entry.current = { index, settle: resolve }
      entry.copies = []
      void (async () => {
        for (const chatId of entry.chatIds) {
          const messages = this.messagesFor(chatId)
          const view = renderQuestion({
            requestId,
            question,
            index,
            chatName: entry.chatName,
            messages,
          })
          // A typed reply is the only way to name several options, so it is offered
          // for exactly those questions rather than swallowing every message.
          // Every chat that was asked can type: the first reply settles it.
          if (question.multiSelect === true) {
            this.typed.set(chatId, {
              deliver: async (text) => {
                if (entry.current?.index !== index) return
                const settle = entry.current.settle
                entry.current = undefined
                this.clearTyped(entry)
                const answer = typedAnswer(question, text)
                const picked = answer.selected.length > 0 ? answer.selected.join(', ') : (answer.custom ?? text)
                await this.retireQuestionCopies(entry, undefined, (wording) => `${wording.questionsAnswered}: ${picked}`)
                settle(answer)
              },
            })
          }
          if (entry.current?.index !== index) return
          const sent = await this.say(chatId, view.text, view.markup)
          if (sent?.ok === true) entry.copies.push({ chatId, messageId: sent.messageId, text: view.text })
        }
        // Nobody could be asked, so the promise must not wait forever: the
        // chain still has other front ends, and a rejected ask falls through to them.
        if (entry.copies.length === 0 && entry.current?.index === index) {
          entry.current = undefined
          resolve(Promise.reject(new Error('the question reached no chat')))
        }
      })()
    })
  }

  /**
   * Drop the buttons on every copy of a question that was just answered.
   *
   * The chat that was pressed is edited at the message Telegram named. The other
   * copies are edited at the ids stored when they were sent. Each chat keeps the
   * wording it was asked in.
   *
   * @param entry - the question entry.
   * @param update - the callback, when a button was pressed. Absent for a typed answer.
   * @param suffixFor - the closing line, in one chat's wording.
   */
  async retireQuestionCopies (entry, update, suffixFor) {
    for (const copy of entry.copies ?? []) {
      const pressed = update !== undefined && String(copy.chatId) === String(update.chatId)
      const messageId = pressed ? update.messageId : copy.messageId
      const wording = this.messagesFor(copy.chatId)
      await this.editPlain(copy.chatId, messageId, `${copy.text}\n\n${suffixFor(wording)}`, null)
    }
  }

  /** Forget a typed answer waiting in any chat that was asked. */
  clearTyped (entry) {
    for (const chatId of entry.chatIds ?? []) this.typed.delete(chatId)
  }

  /* ------------------------------------------------------------------ turn events */

  /**
   * Mirror one committed Session event into the chats that follow it.
   *
   * A bound Session reports to its own chat. A Session with no binding — one
   * started on the desktop, usually — reports to every account on the allowlist,
   * so two phones the owner listed both see the prompt and the answer. That
   * lookup is asynchronous, and the events of one Session stay in log order:
   * the answer must not leave before the turn is open.
   *
   * @param session - Session that logged the event.
   * @param event - the committed event.
   */
  onSessionEvent (session, event) {
    // A turn that starts while the bindings are still being read must not look
    // like a stranger's: held here, it is replayed by `loadBindings` a moment
    // later, when the Session either has a chat or provably has none.
    if (!this.bindingsReady) {
      // The queue is bounded because a Host that never finishes reading its
      // record would otherwise grow it on every event; the oldest are the ones
      // whose answers already went stale.
      if (this.queued.length < QUEUED_EVENT_LIMIT) this.queued.push({ session, event })
      return
    }
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return
    const bound = this.chats.get(sessionId)
    if (bound !== undefined) {
      this.dispatchMirror(session, event, [bound])
      return
    }
    const previous = this.mirrorTail.get(sessionId) ?? Promise.resolve()
    const run = previous
      .catch(() => {})
      .then(() => this.dispatchUnbound(session, event))
    this.mirrorTail.set(sessionId, run)
    void run.finally(() => {
      if (this.mirrorTail.get(sessionId) === run) this.mirrorTail.delete(sessionId)
    })
  }

  /**
   * Deliver one event of a Session that has no chat of its own.
   *
   * A subagent is a step inside a parent turn. The parent already carries the
   * prompt and the answer, and announcing the step as well would make the owner
   * read the same work twice.
   *
   * @param session - Session that logged the event.
   * @param event - the committed event.
   */
  async dispatchUnbound (session, event) {
    if (this.isSubagent(session)) return
    // An unbound Session has no chat the operator is reading: its mirror is an
    // announcement, which is exactly what a mute silences.
    if (await this.muted(session.id)) return
    const owners = await this.ownerChatIds()
    if (owners === undefined || owners.length === 0) return
    // Wait for the send. The next event of this Session — the answer, usually —
    // must not overtake the prompt in the chat.
    await this.dispatchMirror(session, event, owners)
  }

  /**
   * Apply one event to a known set of chats.
   *
   * @param session - Session that logged the event.
   * @param event - the committed event.
   * @param chatIds - chats that follow this Session.
   */
  dispatchMirror (session, event, chatIds) {
    const type = event?.type
    if (type === 'turn/start') {
      this.turnStarted(session.id, chatIds)
      return
    }
    if (type === 'user/message') return this.userMessage(event.data, chatIds, session.id)
    if (type === 'assistant/message') {
      const state = this.turns.get(session.id)
      if (state === undefined) return
      const text = assistantText(event.data?.message)
      // Only the last message that says something is kept: a turn that ran tools
      // logs several messages, and the one that speaks to the operator is the
      // final one. An empty message — reasoning only, or a tool call with no
      // prose — must not erase an answer an earlier message already produced.
      if (text.trim() !== '') state.answer = text
      return
    }
    if (type === 'turn/end') return this.turnEnded(session.id, event)
  }

  /**
   * Whether a Session is a subagent's.
   *
   * The Host names the origin on the session header. A double sometimes puts the
   * same fact on the session itself. Either form is enough.
   *
   * @param session - a Session, or the agent session a prompt carries.
   * @returns true when the work is a step inside a parent turn.
   */
  isSubagent (session) {
    return session?.header?.origin === 'subagent' || session?.origin === 'subagent'
  }

  /**
   * Whether a Session's notifications are muted on the Host.
   *
   * Read when a message would leave rather than when the turn started: a mute
   * pressed during a turn must silence the answer that turn is about to produce.
   * A read that fails answers "audible" — the list is a courtesy, and a broken
   * store must not silence a bot the operator is using.
   *
   * @param sessionId - Session the message belongs to.
   * @returns whether the mirror must stay quiet about it.
   */
  async muted (sessionId) {
    try {
      return (await this.readMuted(sessionId)) === true
    } catch {
      return false
    }
  }

  /**
   * Mirror one message the user sent into DSH from this Host.
   *
   * The switch is off by default and the chat may have been unbound or its
   * account removed from the allowlist since: all of that is re-read here rather
   * than trusted from when the turn began. A message this bot itself submitted
   * is skipped — it is already in the chat it came from, and echoing it back
   * would put every prompt there twice.
   *
   * `user/message` also carries messages nobody typed: injected context, goal
   * continuation rounds, plan-mode notes and skill invocations. They are
   * user-role messages with a `source.kind` of their own, so only `kind: 'user'`
   * — a person writing a prompt — is echoed.
   *
   * @param data - the `user/message` payload.
   * @param chatIds - chats that follow the Session that logged it.
   * @param sessionId - that Session, named on the header even when no chat is bound to it.
   */
  userMessage (data, chatIds, sessionId) {
    const source = data?.source
    if (source === null || typeof source !== 'object' || source.kind !== 'user') return
    const rpcId = typeof source.rpcId === 'string' ? source.rpcId : undefined
    if (rpcId !== undefined) {
      if (this.ownPrompts.has(rpcId)) {
        // The id is consumed: this chat already shows the prompt. The turn it
        // belongs to is still answered here when the mirror is off — the switch
        // only decides whether a prompt typed somewhere else is copied in.
        this.ownPrompts.delete(rpcId)
        this.noteTelegramTurn(sessionId)
        return
      }
    }
    return (async () => {
      try {
        if (!(await this.readEcho())) return
      } catch {
        return
      }
      // A muted chat is not copied anywhere: the same record silences the page
      // and the phone, and a prompt typed on this machine is no different from an
      // answer there.
      if (await this.muted(sessionId)) return
      for (const chatId of chatIds) {
        const messages = this.messagesFor(chatId)
        const text = userEchoText(data, messages)
        // Nothing was typed and nothing was attached: every chat would say the
        // same empty thing, so the walk stops rather than repeating the check.
        if (text === '') return
        if (!(await this.chatPermitted(chatId))) continue
        await this.sendAnswer(chatId, text, 'prompt', sessionId)
      }
    })()
  }

  /**
   * Deliver this turn to its chats.
   *
   * Sticky for a prompt this bot submitted: the mirror being off must not clear
   * it, and a decision that reads the switch afterwards must not either. Once
   * the turn has closed, the flag still records that the answer should be sent,
   * but the typing indicator and the draft are not started after the fact.
   *
   * @param state - the turn.
   */
  armTurn (state, source = 'mirror') {
    // Why the turn is delivered matters under a mute: the mirror keeps quiet,
    // while a prompt typed in Telegram is still answered. A turn armed by the
    // mirror that a Telegram prompt then claims is upgraded, because the chat is
    // waiting for that answer.
    if (source === 'telegram') state.source = 'telegram'
    else if (state.source === undefined) state.source = 'mirror'
    if (state.deliver === true) return
    state.deliver = true
    if (state.closed === true) return
    state.typing = state.chatIds.map((chatId) => this.startTyping(chatId))
    if (state.reasoning !== '') this.scheduleDraft(state)
  }

  /**
   * Remember that a turn of this Session was typed in Telegram.
   *
   * The Host logs `turn/start` before the `user/message` that carries the prompt,
   * so the usual call finds the turn already open and arms it. A message that
   * arrives first waits until that turn opens: otherwise a switch that is off
   * would drop the answer to the prompt this chat just sent.
   *
   * @param sessionId - Session the prompt was submitted to.
   */
  noteTelegramTurn (sessionId) {
    const state = this.turns.get(sessionId)
    if (state !== undefined) {
      this.armTurn(state, 'telegram')
      return
    }
    const pending = this.telegramPending.get(sessionId) ?? 0
    if (pending < OWN_PROMPT_LIMIT) this.telegramPending.set(sessionId, pending + 1)
  }

  /**
   * Open the bookkeeping for one turn. A second opener for the same Session
   * replaces the first rather than losing the typing timer.
   *
   * Typing and the draft wait until the turn is armed. A prompt this bot
   * submitted arms it outright. Every other turn — a desktop prompt, a goal
   * round — is armed only while the mirror is on. The read starts here, before
   * the answer exists, so the indicator can run for a turn that will be copied
   * and stay dark for one that will not. A Telegram prompt logged before this
   * event is consumed now; one logged after it arms the open turn.
   *
   * @param sessionId - Session that started a turn.
   * @param chatIds - chats it reports to.
   */
  turnStarted (sessionId, chatIds) {
    const previous = this.turns.get(sessionId)
    if (previous !== undefined) {
      // The replaced turn must not start typing from a decision that is still
      // reading the switch. Its answer was already handed off, or never will be.
      previous.closed = true
      this.closeTurn(previous)
    }
    const state = {
      sessionId,
      chatIds,
      reasoning: '',
      draftId: this.nextDraftId(),
      draftAt: 0,
      draftTimer: undefined,
      answer: '',
      // Filled in by {@link armTurn}. An unarmed turn stays quiet: no typing
      // status and no draft until the mirror, or a Telegram prompt, says so.
      typing: [],
      deliver: undefined,
      // Why the turn is delivered: the mirror or a prompt typed in this chat. A
      // mute silences the first and keeps the second, so the difference outlives
      // the decision that armed the turn.
      source: undefined,
      decision: undefined,
      closed: false,
    }
    this.turns.set(sessionId, state)
    const waiting = this.telegramPending.get(sessionId) ?? 0
    if (waiting > 0) {
      if (waiting === 1) this.telegramPending.delete(sessionId)
      else this.telegramPending.set(sessionId, waiting - 1)
      this.armTurn(state, 'telegram')
    }
    state.decision = (async () => {
      if (state.deliver === true) return
      let on = false
      try {
        on = await this.readEcho()
        // A muted chat is not mirrored: the page and the phone read the same
        // record, so an answer nobody was told about must not arrive here either.
        if (on) on = !(await this.muted(sessionId))
      } catch {
        // An unreadable switch is a switch that is off. A broken grant must not
        // turn a silent card into a chat that repeats every desktop turn.
        on = false
      }
      if (state.deliver === true) return
      if (on) this.armTurn(state)
      else state.deliver = false
    })()
  }

  /** Release the timers a turn held. */
  closeTurn (state) {
    for (const stop of state.typing ?? []) {
      if (typeof stop === 'function') stop()
    }
    if (state.draftTimer !== undefined) clearTimeout(state.draftTimer)
  }

  /**
   * Report the end of a turn: the answer, then why it stopped.
   *
   * One message, not one per model step. A turn that ran tools logs several
   * assistant messages, and the chat asked a question once: the intermediate
   * narrations are the working, and only the last message that said something is
   * the answer. The same rule is what the push notification already uses.
   *
   * @param sessionId - Session whose turn closed.
   * @param event - the `turn/end` event.
   */
  turnEnded (sessionId, event) {
    const state = this.turns.get(sessionId)
    if (state === undefined) return
    this.turns.delete(sessionId)
    state.closed = true
    this.closeTurn(state)
    const reason = event.data?.reason
    return (async () => {
      if (state.decision !== undefined) {
        try {
          await state.decision
        } catch {
          // The decision reports its own failure by leaving the turn unarmed.
        }
      }
      // A prompt typed in Telegram armed the turn on its own. Anything else is
      // the mirror, and a switch that is off — or that cannot be read — sends
      // nothing: no answer, no "no answer" line, no cancel note.
      if (state.deliver !== true) return
      // A muted chat keeps the mirror quiet even if the mute was pressed after
      // this turn began. The one exception is the chat's own prompt: the operator
      // asked from Telegram and is waiting there for the answer.
      if (state.source !== 'telegram' && await this.muted(sessionId)) return
      // An account may have been removed from the allowlist while the turn ran:
      // that chat is skipped rather than handed to a stranger who was once
      // allowed. Asked now, not when the turn started. One chat losing access
      // does not silence the others that still have it.
      for (const chatId of state.chatIds) {
        if (!(await this.chatPermitted(chatId))) continue
        const messages = this.messagesFor(chatId)
        const note = turnEndNote(reason, messages)
        if (state.answer !== '') await this.sendAnswer(chatId, state.answer, 'answer', state.sessionId)
        if (state.answer === '' && reason?.kind === 'completed') {
          await this.say(chatId, messages.noAnswer)
        }
        if (note !== '') await this.say(chatId, note)
      }
    })()
  }

  /**
   * Follow the reasoning of a live attempt into the ephemeral draft bubble.
   *
   * @param payload - `{ agent, frame }` from `agent/assistant-stream`.
   */
  onStream (payload) {
    const sessionId = payload?.agent?.session?.id
    if (typeof sessionId !== 'string') return
    const state = this.turns.get(sessionId)
    if (state === undefined) return
    const described = describeStreamFrame(payload.frame)
    if (described.kind !== 'chunk' || described.reasoning === '') return
    state.reasoning += described.reasoning
    // An unarmed turn is one the mirror is keeping quiet. The text is kept so
    // that arming a moment later — the switch was on, or the prompt was ours —
    // still publishes what was thought before the decision resolved.
    if (state.deliver === true) this.scheduleDraft(state)
  }

  /**
   * Send the draft now, or in a moment when it was sent a moment ago.
   *
   * @param state - the running turn.
   */
  scheduleDraft (state) {
    const wait = DRAFT_INTERVAL_MS - (Date.now() - state.draftAt)
    if (wait <= 0) {
      void this.sendDraft(state)
      return
    }
    if (state.draftTimer !== undefined) return
    state.draftTimer = setTimeout(() => {
      state.draftTimer = undefined
      void this.sendDraft(state)
    }, wait)
    state.draftTimer.unref?.()
  }

  /**
   * Replace the draft bubble with the reasoning collected so far.
   *
   * A draft is ephemeral by design: it is re-sent on every update and vanishes a
   * short while after the last one, which is exactly the live "thinking" bubble
   * the chat should show. The answer itself is a real message.
   *
   * @param state - the running turn.
   */
  async sendDraft (state) {
    // A draft scheduled just as the switch resolved to off must not leave.
    if (state.deliver !== true) return
    // Nor does a thinking bubble of a chat that was muted while the turn ran.
    if (state.source !== 'telegram' && await this.muted(state.sessionId)) return
    const token = await this.token()
    if (token === '') return
    const body = state.reasoning.length > DRAFT_TEXT_LIMIT
      ? `…${state.reasoning.slice(-DRAFT_TEXT_LIMIT)}`
      : state.reasoning
    state.draftAt = Date.now()
    for (const chatId of state.chatIds) {
      // The allowlist may have changed since the draft was scheduled.
      if (!(await this.chatPermitted(chatId))) continue
      const messages = this.messagesFor(chatId)
      const text = body === '' ? messages.thinking : `${messages.thinkingTitle}\n\n${body}`
      const answer = await sendMessageDraft({ token, chatId, draftId: state.draftId, text })
      if (!answer.ok && answer.code !== 'rate-limited') {
        this.warn(`could not update the thinking draft: ${answer.description}`)
      }
    }
  }

  /**
   * Send one mirrored message: as a rich body when it fits, plain text otherwise.
   *
   * The header travels with it, because the chat has no status bar of its own.
   * Both renderings are prepared before the choice of transport: a body that has
   * to go out as plain text takes the header's plain rendering, so the reader
   * never sees `**` and backticks as literal characters.
   *
   * @param chatId - Telegram chat.
   * @param text - the prose of one assistant message, or one mirrored prompt.
   * @param kind - `'prompt'` or `'answer'`, which the header draws differently.
   * @param sessionId - Session the header captions. Omitted, the chat's binding is used.
   */
  async sendAnswer (chatId, text, kind, sessionId) {
    const token = await this.token()
    if (token === '') return
    const header = await this.headerFor(chatId, kind, sessionId)
    if (header !== undefined) {
      const markdown = `${header.markdown}\n\n${text}`
      if (asRichMarkdown(markdown, MAX_RICH_MESSAGE_LENGTH).rich) {
        const answer = await sendRichMessage({ token, chatId, markdown })
        if (answer.ok) return
        // A body the platform refused is sent as plain text: losing the markup is
        // better than losing the answer.
        this.warn(`rich message refused, falling back to plain text: ${answer.description}`)
      }
      await this.sendChunks(chatId, `${header.plain}\n\n${text}`, token)
      return
    }
    const rich = asRichMarkdown(text, MAX_RICH_MESSAGE_LENGTH)
    if (rich.rich) {
      const answer = await sendRichMessage({ token, chatId, markdown: rich.markdown })
      if (answer.ok) return
      // A body the platform refused is sent as plain text: losing the markup is
      // better than losing the answer.
      this.warn(`rich message refused, falling back to plain text: ${answer.description}`)
    }
    await this.sendChunks(chatId, text, token)
  }

  /**
   * Send one long body as the plain messages it has to be split into.
   *
   * @param chatId - Telegram chat.
   * @param text - the whole body.
   * @param token - the bot token, already read.
   */
  async sendChunks (chatId, text, token) {
    const chunks = splitMessage(text, MAX_MESSAGE_LENGTH)
    for (const chunk of chunks) {
      const answer = await sendMessage({ token, chatId, text: chunk })
      // A chunk the chat refused stops the rest: retrying would either duplicate
      // a delivered part or lose the order, so one warning is the whole report.
      if (!answer.ok) {
        this.warn(`could not send an answer: ${answer.description}`)
        return
      }
    }
  }

  /* ------------------------------------------------------------------ plumbing */

  /** The bot token in effect, or an empty string. */
  async token () {
    try {
      const value = await this.readToken()
      return typeof value === 'string' ? value : ''
    } catch (cause) {
      this.warn(`could not read the bot token: ${firstLine(cause)}`)
      return ''
    }
  }

  /**
   * Whether one Telegram account may talk to this bot.
   *
   * @param userId - `from.id` of the update.
   * @returns false for everybody when the list cannot be read.
   */
  async allowed (userId) {
    return (await this.accessDecision(userId)) === 'allow'
  }

  /**
   * How the allowlist treats one account.
   *
   * `unreadable` stays apart from `denied` so the log can name a broken record.
   * Both still admit nobody, and neither is a reason to send a sentence.
   *
   * @param userId - `from.id` of the update.
   * @returns `allow`, `denied` or `unreadable`.
   */
  async accessDecision (userId) {
    try {
      return isAllowedUser(userId, await this.readUsers()) ? 'allow' : 'denied'
    } catch (cause) {
      this.warn(`allowlist unreadable: could not read the allowed Telegram accounts: ${firstLine(cause)}`)
      return 'unreadable'
    }
  }

  /**
   * Whether this update may run.
   *
   * A group, supergroup or channel would show the workspace to everyone in the
   * room, and the allowlist names people, not rooms. An account the list does
   * not name, and a list that cannot be read, are the same: nothing is sent
   * and nothing runs. A pressed button is acknowledged with an empty answer so
   * Telegram stops the spinner; that answer carries no text.
   *
   * @param update - classified message or callback.
   * @returns true only for an allowlisted account in a private chat.
   */
  async admit (update) {
    if (update.chatType !== 'private') {
      // A group chat would show the workspace to everybody in it, and the
      // allowlist names people, not rooms. The refusal is logged, not sent.
      this.warn('private only')
      await this.quietCallback(update)
      return false
    }
    const decision = await this.accessDecision(update.userId)
    if (decision === 'unreadable') {
      // accessDecision already logged the reason. Nothing is sent and nothing runs.
      await this.quietCallback(update)
      return false
    }
    if (decision === 'denied') {
      this.warn('denied')
      await this.quietCallback(update)
      return false
    }
    return true
  }

  /**
   * Acknowledge a refused button press without a toast.
   *
   * Telegram spins the button until `answerCallbackQuery` arrives. An empty
   * answer stops the spinner and shows no text, which is the whole reply a
   * room or a stranger is allowed to get. A message has nothing to acknowledge.
   *
   * @param update - classified update.
   */
  async quietCallback (update) {
    if (update.kind !== 'callback' || update.callbackId === '') return
    await this.answerCall(update.callbackId, undefined)
  }

  /**
   * Whether one chat may still be shown output nobody asked for right now.
   *
   * A turn, an approval and a question all outlive the update that started them,
   * and the allowlist can be edited in Settings while they run. Only private
   * chats are served, and a private chat's id is the account's id, so this list
   * also decides whether a chat still receives background messages: removing an
   * id stops the next draft and the next answer instead of waiting for the turn
   * to finish.
   *
   * @param chatId - Telegram chat.
   * @returns true while the chat's account is still on the list.
   */
  async chatPermitted (chatId) {
    return await this.allowed(chatId)
  }

  /**
   * The archived Session ids, or undefined when this Host cannot say.
   *
   * The archive is the Workspace registry's own set, the same one the Host's
   * `agent/pre-step` gate reads to refuse a step in an archived Session. It is
   * an optional service, and the registry activates while the Host boots, so it
   * is read through `ctx.get` on every call rather than captured once. A missing
   * registry is not "nothing is archived": it means the set is unknown, and the
   * chat lists refuse to draw rather than show archived chats as live ones.
   *
   * @returns a set of ids, or undefined.
   */
  archivedIds () {
    const ids = this.readArchive()?.archivedSessionIds
    if (!Array.isArray(ids)) return undefined
    return new Set(ids.map(String))
  }

  /**
   * Whether one Session is archived right now.
   *
   * @param sessionId - Session to check.
   * @returns true only when the archive says so.
   */
  isArchived (sessionId) {
    const ids = this.archivedIds()
    return ids !== undefined && ids.has(String(sessionId))
  }

  /** The chat bound to one Agent's Session, when there is one. */
  chatOfAgent (agent) {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string') return undefined
    return this.chats.get(sessionId)
  }

  /**
   * The chats that should be shown a prompt from one Agent.
   *
   * A prompt is a decision the workspace cannot take on its own, and the turn
   * behind it stays blocked for as long as nobody answers. So the chat bound to
   * the asking Session is only the first choice: whenever no chat is bound — a
   * Session started on the desktop window, or one whose binding was dropped —
   * the prompt goes to every account the allowlist names. That is the same list
   * the owner edits in Settings, so the fallback cannot reach a stranger, and
   * its order makes delivery stable across prompts and restarts. A private
   * chat's id is the account's id, which is why an allowlisted account is also
   * an addressable chat.
   *
   * A subagent's request is left to the other front ends. It is a step inside a
   * parent turn rather than a decision of its own, and the Host already shows it
   * under the parent's card; announcing it here would ask the same thing twice.
   *
   * @param agent - the asking Agent, as the request carries it.
   * @returns `{ chatIds, own }` — `own` when the chat is the Session's own — or
   * undefined when no permitted chat exists and the chain must answer instead.
   */
  async promptChats (agent) {
    if (this.isSubagent(agent?.session)) return undefined
    const bound = this.chatOfAgent(agent)
    if (bound !== undefined) {
      // A binding outlives an allowlist edit, so the chat is asked again — and a
      // chat that lost its access is the end of the line rather than a reason to
      // try another account: removing one is how the owner stops being asked.
      return (await this.chatPermitted(bound)) ? { chatIds: [bound], own: true } : undefined
    }
    const owners = await this.ownerChatIds()
    if (owners === undefined || owners.length === 0) return undefined
    return { chatIds: owners, own: false }
  }

  /**
   * Every account the allowlist names, in the order Settings stores them.
   *
   * An unreadable list is `undefined` rather than empty. Empty means the owner
   * named nobody. The two stay apart so a prompt can fall through to the other
   * front ends, and a mirror stays quiet, without treating a broken record as
   * an empty one.
   *
   * @returns the chat ids, an empty list, or undefined when the list cannot be read.
   */
  async ownerChatIds () {
    let users
    try {
      users = await this.readUsers()
    } catch (cause) {
      this.warn(`could not read the allowed Telegram accounts: ${firstLine(cause)}`)
      return undefined
    }
    const ids = []
    const seen = new Set()
    for (const entry of Array.isArray(users) ? users : []) {
      const id = String(entry)
      if (id === '' || seen.has(id)) continue
      seen.add(id)
      if (await this.chatPermitted(id)) ids.push(id)
    }
    return ids
  }

  /**
   * How a prompt names the Session it came from.
   *
   * A chat only needs this when the prompt is not its own conversation: without
   * it the owner would be answering a question with no way to tell which window
   * is waiting. The title is the Session's own, so it is the same word the
   * desktop tabs show; a Session that has none yet is named by its short id
   * rather than by a guess.
   *
   * @param agent - the asking Agent.
   * @returns a one-line name, never empty for a Session that has an id.
   */
  async promptName (agent) {
    const sessionId = agent?.session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return ''
    const values = await this.projectionValues(sessionId)
    const title = typeof values?.title === 'string' ? values.title.replace(/\s+/g, ' ').trim() : ''
    if (title !== '') return title.length > 48 ? `${title.slice(0, 47)}…` : title
    return sessionId.replace(/^session-/, '').slice(0, 8)
  }

  /** The wording of one chat, in the last language its user wrote in. */
  messagesFor (chatId) {
    return botMessages(this.locales.get(chatId) ?? '', {
      restart: this.restartOffered(),
      access: this.accessOffered(),
    })
  }

  /** A short id for one prompt's buttons; ASCII only, so it fits the payload limit. */
  nextPromptId () {
    this.promptCounter = (this.promptCounter + 1) % 1_000_000
    return this.promptCounter.toString(36)
  }

  /** A non-zero draft id, as the Bot API requires. */
  nextDraftId () {
    this.draftCounter = (this.draftCounter + 1) % 2_000_000_000
    return this.draftCounter + 1
  }

  /**
   * Repeat the "typing" status while a turn runs.
   *
   * The indicator lasts a few seconds on the client, so it is refreshed on a
   * timer; the allowlist is re-read on each beat because a turn outlives the
   * update that started it and an account can be removed while it runs.
   */
  startTyping (chatId) {
    const beat = () => {
      void this.chatPermitted(chatId).then((ok) => {
        if (ok) void this.chatAction(chatId)
      })
    }
    beat()
    const timer = setInterval(beat, TYPING_INTERVAL_MS)
    timer.unref?.()
    return () => clearInterval(timer)
  }

  /** Show the typing status once. */
  async chatAction (chatId) {
    const token = await this.token()
    if (token === '') return
    await sendChatAction({ token, chatId })
  }

  /**
   * Send one text message.
   *
   * @param chatId - Telegram chat.
   * @param text - the body.
   * @param markup - inline keyboard, when the message carries buttons.
   * @returns the Bot API result, or undefined when no token is configured.
   */
  async say (chatId, text, markup) {
    const token = await this.token()
    if (token === '') {
      this.warn('a bot message was dropped because no bot token is configured')
      return undefined
    }
    const answer = await sendMessage({ token, chatId, text, replyMarkup: markup })
    if (!answer.ok) this.warn(`could not send a bot message: ${answer.description}`)
    return answer
  }

  /**
   * Send a message, or replace one when the caller named it.
   *
   * @param chatId - Telegram chat.
   * @param text - the body.
   * @param markup - inline keyboard.
   * @param messageId - message to replace, when there is one.
   */
  async deliver (chatId, text, markup, messageId) {
    if (messageId === undefined) {
      await this.say(chatId, text, markup)
      return
    }
    await this.editPlain(chatId, messageId, text, markup)
  }

  /** Replace one message, dropping its keyboard when `markup` is null. */
  async editPlain (chatId, messageId, text, markup) {
    const token = await this.token()
    if (token === '' || messageId === undefined) return
    const answer = await editMessageText({ token, chatId, messageId, text, replyMarkup: markup })
    // Editing to the text a message already has is a refusal Telegram reports
    // like any other; it is the one that means the message is already right.
    if (!answer.ok && !isUnchanged(answer)) {
      this.warn(`could not replace a bot message: ${answer.description}`)
    }
  }

  /**
   * Remove a selection screen after a choice.
   *
   * Delete is the outcome. A message Telegram will not delete — older than 48
   * hours, or any other refusal — is edited down to `text` instead. Neither
   * path tells the chat that the delete failed, and neither path is logged
   * with an id or the message body.
   *
   * @param chatId - Telegram chat.
   * @param messageId - the selection screen.
   * @param text - the short result, used only when the delete is refused.
   */
  async dismiss (chatId, messageId, text) {
    if (await this.removeMessage(chatId, messageId)) return
    await this.editPlain(chatId, messageId, text, null)
  }

  /**
   * Delete one message, or report that it is still there.
   *
   * @param chatId - Telegram chat.
   * @param messageId - message to delete.
   * @returns true when Telegram deleted it.
   */
  async removeMessage (chatId, messageId) {
    const token = await this.token()
    if (token === '' || messageId === undefined) return false
    const answer = await deleteMessage({ token, chatId, messageId })
    return answer.ok === true
  }

  /** Retire the spinner on a pressed button. */
  async answerCall (callbackId, text) {
    const token = await this.token()
    if (token === '') return
    // A press Telegram no longer knows about (a stale menu) is harmless, but any
    // other refusal leaves the spinner turning in the chat, which is worth one
    // line.
    const answer = await answerCallbackQuery({ token, callbackId, text })
    if (!answer.ok) this.warn(`could not answer a button press: ${answer.description}`)
  }

  /** Report a failure that cost a message but not the bot. */
  warn (message) {
    try {
      this.logger?.warn?.(`mobile access: telegram bot: ${message}`)
    } catch {
      // Logging is best effort and must not break an update.
    }
  }
}

/**
 * Build the bot for one mounted Host.
 *
 * @param options - see {@link TelegramBot}.
 * @returns the bot, not yet started.
 */
export function createTelegramBot (options) {
  return new TelegramBot(options)
}

/**
 * The chat map of a stored record, refusing a shape this plugin does not own.
 *
 * @param record - the credential record, when there is one.
 * @returns chat id to Session id.
 */
/**
 * The chats and languages a stored record holds, tolerating a record written
 * before languages were stored at all.
 *
 * @param record - the credential record, or undefined when there is none.
 * @returns `{ chats, locales }`.
 */
function knownOf (record) {
  if (record === undefined) return { chats: {}, locales: {}, workspaces: {} }
  const chats = record?.payload?.chats
  if (record.kind !== 'grant' || chats === null || typeof chats !== 'object') {
    throw new Error(`${CHAT_RECORD} holds a record in an unexpected format; delete it to start over`)
  }
  const valid = {}
  for (const [chatId, sessionId] of Object.entries(chats)) {
    if (typeof sessionId === 'string' && sessionId !== '') valid[chatId] = sessionId
  }
  const stored = record?.payload?.locales
  const locales = {}
  if (stored !== null && typeof stored === 'object') {
    for (const [chatId, locale] of Object.entries(stored)) {
      if (typeof locale === 'string') locales[chatId] = locale
    }
  }
  const storedWorkspaces = record?.payload?.workspaces
  const workspaces = {}
  if (storedWorkspaces !== null && typeof storedWorkspaces === 'object') {
    for (const [chatId, workspaceId] of Object.entries(storedWorkspaces)) {
      if (typeof workspaceId === 'string' && workspaceId !== '') workspaces[chatId] = workspaceId
    }
  }
  return { chats: valid, locales, workspaces }
}

/**
 * The restart note in a stored record, or undefined when the record is not one.
 *
 * @param record - the credential record.
 * @returns `{ chatId, at, pid }`. `pid` is absent when the record did not store one.
 */
function noticeOf (record) {
  if (record?.kind !== 'grant') return undefined
  const payload = record.payload
  if (payload === null || typeof payload !== 'object') return undefined
  const chatId = typeof payload.chatId === 'string' ? payload.chatId : ''
  const at = payload.at
  if (chatId === '' || typeof at !== 'number' || !Number.isFinite(at)) return undefined
  const pid = payload.pid
  return {
    chatId,
    at,
    pid: Number.isInteger(pid) && pid > 0 ? pid : undefined,
  }
}

/**
 * The title a Session list row shows.
 *
 * A summary carries no title of its own — the text lives in the `title`
 * projection — so it is read from the summary hints and left empty when the
 * Session has none yet, which the renderer replaces with a neutral word.
 *
 * @param item - one `SessionSummary`.
 * @returns the title, or an empty string.
 */
function titleOf (item) {
  const title = item?.projections?.values?.title
  return typeof title === 'string' ? title : ''
}

/**
 * One attachment as the stream the upload service takes.
 *
 * @param bytes - the downloaded body.
 * @returns an async iterable yielding it once.
 */
async function* once (bytes) {
  yield bytes
}

/**
 * The answer a typed reply gives to one question.
 *
 * A reply naming every option exactly is a selection; anything else is free
 * text, which the question may accept as its own `custom` answer.
 *
 * @param question - the question being answered.
 * @param text - what the user typed.
 * @returns `{ id, selected, custom? }`.
 */
function typedAnswer (question, text) {
  const labels = (question.options ?? [])
    .map((option) => option?.label)
    .filter((label) => typeof label === 'string')
  const parts = text.split(/[,;\n]/).map((part) => part.trim()).filter((part) => part !== '')
  const selected = []
  for (const part of parts) {
    const hit = labels.find((label) => label.toLowerCase() === part.toLowerCase())
    if (hit !== undefined && !selected.includes(hit)) selected.push(hit)
  }
  if (selected.length > 0 && selected.length === parts.length) {
    return { id: question.id, selected }
  }
  return { id: question.id, selected: [], custom: text }
}

/**
 * The model selection in one projection value, when it is usable.
 *
 * @param value - `modelSelection.next`, or anything shaped like it.
 * @returns `{ provider, model, reasoningEffort? }`, or undefined.
 */
function modelSelectionOf (value) {
  if (value === null || typeof value !== 'object') return undefined
  if (typeof value.provider !== 'string' || value.provider === '') return undefined
  if (typeof value.model !== 'string' || value.model === '') return undefined
  return value
}

/**
 * The working directory a Session reports, when it reports one.
 *
 * The projection's wire view is the bare path rather than an object, which is
 * what a new reader gets wrong first.
 *
 * @param values - the Session's projection values.
 * @returns the directory, or undefined.
 */
function workspaceOf (values) {
  const value = values?.workingDirectory
  return typeof value === 'string' && value !== '' ? value : undefined
}

/**
 * Whether a value is a context window worth printing.
 *
 * @param value - any projection value.
 * @returns true for a positive finite number.
 */
function isTokenCount (value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * The thinking state behind one catalogue row and one selection.
 *
 * Three cases differ and are kept apart: a model whose catalogue row carries no
 * `reasoning` has no thinking switch at all; a model that offers levels but
 * whose Session never chose one runs at the provider's `defaultEffort`; and a
 * Session that did choose reports the level it chose. The level is matched
 * against the row to use the provider's own name for it, which is what the
 * desktop menu shows.
 *
 * @param reasoning - the catalogue row's `reasoning`, when it has one.
 * @param selection - the selection in effect, when there is one.
 * @returns `{ offered, off?, effort?, effortName? }`, or undefined when unknown.
 */
function reasoningOf (reasoning, selection) {
  if (selection === undefined) return undefined
  if (reasoning === undefined || reasoning === null) return { offered: false }
  const efforts = Array.isArray(reasoning.efforts) ? reasoning.efforts : []
  if (efforts.length === 0) return { offered: false }
  const chosen = typeof selection.reasoningEffort === 'string' && selection.reasoningEffort !== ''
    ? selection.reasoningEffort
    : undefined
  const effort = chosen ?? (typeof reasoning.defaultEffort === 'string' ? reasoning.defaultEffort : undefined)
  if (effort === undefined) return { offered: true }
  const row = efforts.find((candidate) => candidate?.id === effort)
  return {
    offered: true,
    ...effort === 'off' ? { off: true } : {},
    effort,
    ...typeof row?.name === 'string' && row.name !== '' ? { effortName: row.name } : {},
  }
}

/** Whether `modelOptions[modelId].fast` is on in one layer (absent counts as off). */
function modelFastOn (modelOptions, modelId) {
  const layer = modelOptions !== null && typeof modelOptions === 'object' ? modelOptions : {}
  const entry = layer[modelId]
  return entry !== null && typeof entry === 'object' && entry.fast === true
}

/**
 * Build the user-layer `modelOptions` patch for a fast toggle.
 *
 * Merged fast must become `wantedOn`. When the base layer already yields that
 * value, drop `fast` from the user record (pathOps skips unchanged fields and
 * uses unset when a draft key disappears — ProviderEditor.tsx #L149-L157,
 * #L308-L349 on dsh-v0.2.3-alpha.2). Otherwise set explicit `fast: true|false`.
 *
 * @param userOptions - user-layer `modelOptions`.
 * @param baseOptions - base-layer `modelOptions`.
 * @param modelId - model being edited.
 * @param wantedOn - merged fast state the user chose.
 * @returns the next user-layer sparse map (empty means unset `modelOptions`).
 */
/** Merge user over base for one model's sparse options layer. */
function mergedModelLayer (userOptions, baseOptions, modelId) {
  const base = baseOptions !== null && typeof baseOptions === 'object' ? baseOptions : {}
  const user = userOptions !== null && typeof userOptions === 'object' ? userOptions : {}
  const entry = user[modelId] ?? base[modelId]
  if (entry === null || typeof entry !== 'object') return undefined
  return { ...base[modelId], ...user[modelId] }
}

/**
 * Build the user-layer `modelOptions` patch for one field on one model.
 *
 * @param userOptions - user-layer `modelOptions`.
 * @param baseOptions - base-layer `modelOptions`.
 * @param modelId - model being edited.
 * @param field - `fast` or `context`.
 * @param wanted - value the merged layer should carry; `null` drops the field.
 * @returns the next user-layer sparse map (empty means unset `modelOptions`).
 */
function sparseModelOptionField (userOptions, baseOptions, modelId, field, wanted) {
  const next = {}
  for (const [id, options] of Object.entries(userOptions)) {
    if (options !== null && typeof options === 'object') next[id] = { ...options }
  }
  const mergedBase = mergedModelLayer(undefined, baseOptions, modelId)
  const baseValue = field === 'fast'
    ? modelFastOn(baseOptions, modelId)
    : (typeof mergedBase?.context === 'string' && mergedBase.context !== ''
      ? mergedBase.context
      : readContextPreference(null).preference)
  const equals = field === 'fast'
    ? baseValue === wanted
    : (wanted === null
      ? (mergedModelLayer(userOptions, baseOptions, modelId)?.context === undefined
        || mergedModelLayer(userOptions, baseOptions, modelId)?.context === baseValue)
      : baseValue === wanted)
  if (equals) {
    const prior = next[modelId]
    if (prior === undefined) return next
    const { [field]: dropped, ...rest } = prior
    void dropped
    if (Object.keys(rest).length === 0) delete next[modelId]
    else next[modelId] = rest
    return next
  }
  if (wanted === null) {
    const prior = next[modelId]
    if (prior === undefined) return next
    const { [field]: dropped, ...rest } = prior
    void dropped
    if (Object.keys(rest).length === 0) delete next[modelId]
    else next[modelId] = rest
    return next
  }
  next[modelId] = { ...(next[modelId] ?? {}), [field]: wanted }
  return next
}

/** Backward-compatible fast toggle helper. */
function sparseModelOptions (userOptions, baseOptions, modelId, wantedOn) {
  return sparseModelOptionField(userOptions, baseOptions, modelId, 'fast', wantedOn)
}

/**
 * A human label for one context tier id.
 *
 * @param tiers - catalog tiers.
 * @param id - selected tier id.
 * @returns a short label such as `200k`, or undefined.
 */
function tierTokens (tiers, id) {
  const list = Array.isArray(tiers) ? tiers : []
  const row = list.find((candidate) => candidate?.id === id)
  if (row === undefined) return undefined
  if (typeof row.label === 'string' && row.label !== '') return row.label
  if (typeof row.name === 'string' && row.name !== '') return row.name
  const tokens = row.tokens ?? row.contextWindow
  if (isTokenCount(tokens)) return formatTokenCount(tokens)
  if (typeof id === 'string' && id !== '') return id
  return undefined
}

/**
 * Whether a settings write failed because the expected revision was stale.
 *
 * This bot calls `settings.mutate` in-process through `lookup('settings')`, so
 * the service throws `SettingsConflictError` with `code: 'SETTINGS_CONFLICT'`
 * intact. Across `@Remote`, the controller rewrites that to `RemoteError` code
 * `settings/conflict` instead; this function does not see that shape here.
 *
 * @param cause - the thrown value.
 * @returns true when one re-read and retry is appropriate.
 */
function settingsConflict (cause) {
  if (cause === null || typeof cause !== 'object') return false
  return cause.code === 'SETTINGS_CONFLICT' || cause.name === 'SettingsConflictError'
}

/**
 * One value out of a settings object, along a declared path.
 *
 * A provider declares where its own options sit inside its settings namespace —
 * the cursor provider keeps them at the root, but the directory allows a nested
 * path — so the path is walked rather than assumed empty.
 *
 * @param value - the row's redacted `value`.
 * @param path - the provider's `settingsPath`.
 * @returns the value at that path, or null when the walk fails.
 */
function pathOf (value, path) {
  let current = value
  for (const key of Array.isArray(path) ? path : []) {
    if (current === null || typeof current !== 'object') return null
    current = current[key]
  }
  return current === undefined ? null : current
}

/**
 * Wait for work to finish, or give up on it after a while.
 *
 * A header is a caption: whatever the work would have said is worth less than the
 * message it decorates, so a slow answer is abandoned rather than awaited. The
 * work is given as a function rather than a promise so that a call which throws
 * before returning anything is caught by the same rule. Abandoned work is left to
 * settle on its own.
 *
 * @param work - a function producing the promise to wait for.
 * @param ms - how long to wait, in milliseconds.
 * @returns its value, or undefined when it was too slow or threw.
 */
async function within (work, ms) {
  let timer
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => { resolve(undefined) }, ms)
    timer.unref?.()
  })
  let pending
  try {
    pending = Promise.resolve(work())
  } catch {
    clearTimeout(timer)
    return undefined
  }
  try {
    return await Promise.race([pending.catch(() => undefined), timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Whether a Host error is the permission preset refusal for a cold Session.
 *
 * Thrown at `packages/interaction/permission-presets/src/index.ts:367`
 * (tag `dsh-v0.2.3-alpha.2`) as
 * `RemoteError('gateway/bad-request', 'permission: no live session "…", …)`.
 * That wire code is shared with many other refusals and this error has no
 * dedicated code or name, so the bot recognises it by the message text.
 *
 * @param cause - thrown by `permissionPresets.setPreset`.
 * @returns true when the Session must be resumed first.
 */
function isNoLiveSessionError (cause) {
  return firstLine(cause).toLowerCase().includes('no live session')
}

/**
 * Text for a failed access write in the callback popup (200 characters max).
 *
 * @param full - body written onto the message by {@link TelegramBot.reportAccessOutcome}.
 * @param messages - the sender's table.
 * @returns a line that fits the Bot API callback limit.
 */
function accessPopupText (full, messages) {
  const value = typeof full === 'string' ? full : ''
  return [...value].length <= 200 ? value : messages.accessNotChanged
}

/**
 * Mark an error so {@link TelegramBot.writeAccess} appends the cold-session hint.
 *
 * @param cause - error from `setPreset` or `selectModel` on the wake-up path.
 * @returns the same error, flagged for the caller.
 */
function markColdAccessFailure (cause) {
  if (cause !== null && typeof cause === 'object') {
    Object.defineProperty(cause, 'coldAccess', { value: true })
    return cause
  }
  const error = new Error(firstLine(cause))
  Object.defineProperty(error, 'coldAccess', { value: true })
  return error
}

/**
 * First line of a thrown value, for a report that has to stay one line.
 *
 * @param cause - any thrown value.
 * @returns a single-line message.
 */
function firstLine (cause) {
  const message = cause instanceof Error ? cause.message : String(cause)
  return message.split('\n').find((line) => line.trim() !== '') ?? 'unknown error'
}

/**
 * Whether a refusal only says the message already carries this text.
 *
 * Telegram answers an edit that changes nothing with `400 MESSAGE_NOT_MODIFIED`.
 * That is the desired state, not a failure: a menu pressed twice, or a prompt
 * replaced by the same body, must not be logged as a lost message.
 *
 * @param answer - a `{ ok: false, ... }` Bot API result.
 * @returns true when the refusal is about an unchanged message.
 */
function isUnchanged (answer) {
  return answer?.ok === false && answer.code === 'not-modified'
}
