/**
 * What the Telegram bot says and how it decides, without a network.
 *
 * Every function here is pure: it turns an `Update` or a piece of Session data
 * into text and buttons, and returns data. The polling loop, the throttled
 * edits and the calls to `sessionController` live in `bot-runtime.js`, so the
 * wording and the menu layout can be tested by calling functions.
 *
 * Button payloads are the one place where a wire limit reaches the design: the
 * Bot API allows 64 *bytes* of `callback_data`, and a Session id is longer than
 * that on its own. A menu therefore carries an index into a list the runtime
 * keeps, addressed by a short menu id, never the id of the thing itself.
 */

import { MAX_CALLBACK_BYTES } from './telegram.js'

/**
 * A restart-plugin reason in the sender's language, when this bot knows that sentence.
 *
 * The plugin writes a fixed English sentence for the two ordinary refusals and
 * one sentence that names the executable it could not find. A Russian chat
 * would otherwise read that English inside «Перезапуск недоступен:». Anything
 * else — a helper error, a pid, a path the bot has not seen — stays as the
 * plugin wrote it.
 *
 * @param messages - a table from {@link botMessages}.
 * @param reason - `status().reason`, or the text of a thrown error.
 * @returns the reason to put after the colon.
 */
export function localizeRestartReason (messages, reason) {
  if (typeof reason !== 'string' || messages?.restartUnavailable !== RU.restartUnavailable) return reason
  const known = RESTART_REASONS_RU.get(reason)
  if (known !== undefined) return known
  const prefix = 'The restart plugin could not locate the app executable from '
  if (reason.startsWith(prefix) && reason.endsWith('.')) {
    return `плагин перезапуска не нашёл исполняемый файл приложения: ${reason.slice(prefix.length, -1)}`
  }
  return reason
}

const RESTART_REASONS_RU = new Map([
  [
    'Restarting the app is supported in the macOS and Windows desktop apps only.',
    'перезапуск есть только в настольных приложениях для macOS и Windows',
  ],
  [
    'Restarting works only inside the DeepSeek Harness desktop app, because it restarts that app.',
    'перезапуск работает только внутри настольного приложения DeepSeek Harness, потому что перезапускает именно его',
  ],
])

/**
 * Commands published with `setMyCommands`; the Bot API allows at most 100.
 *
 * The order here is the order the menu shows, so it is the order of use: the two
 * commands a turn needs first, then the two that describe it, then the two lists
 * and the help. `/start` is deliberately absent — Telegram sends it when a chat
 * is opened, but it prints the same greeting `/help` does, and an entry that adds
 * nothing to `/help` is one tap of noise.
 *
 * `/restart` is not one of those everyday commands. It is inserted in front of
 * `/help` only while the caller says a restart can run, so help stays last and a
 * Host without the restart plugin keeps the menu it has always had.
 *
 * @param options.restart - include `/restart`.
 * @param options.access - include `/access`.
 * @returns a fresh list; callers may reorder it without touching the next call.
 */
export function botCommands ({ restart = false, access = false } = {}) {
  const commands = ['new', 'workspace', 'stop', 'model', 'status', 'settings', 'chats', 'archive']
  if (access === true) commands.push('access')
  if (restart === true) commands.push('restart')
  commands.push('help')
  return commands
}

/** How long a rendered menu stays addressable by its callback buttons. */
export const MENU_TTL_MS = 30 * 60 * 1000

/** How many menus one chat may hold before the oldest is dropped. */
export const MENU_CAP = 8

/**
 * How many chats one page of `/chats` or `/archive` shows.
 *
 * A phone keyboard longer than this stops being a list you can scan, so the
 * chats past it stay in the same menu and turn up as the next page.
 */
export const CHAT_PAGE_SIZE = 10

/**
 * Wording in the two languages this plugin already speaks.
 *
 * Telegram reports the sender's own `language_code`, so the bot answers in the
 * language of the person typing rather than in the Host's locale. Anything that
 * is not Russian falls back to English.
 *
 * @param locale - a Telegram `language_code`, such as `ru`.
 * @param options.restart - mention `/restart` in the help text. The command is
 *   absent from the menu unless a restart can run, and a help line for a command
 *   the menu does not list would advertise something the chat cannot do.
 * @param options.access - mention `/access` in the help text when permission
 *   presets are offered.
 * @returns the table of strings for that sender.
 */
export function botMessages (locale, { restart = false, access = false } = {}) {
  const russian = typeof locale === 'string' && locale.toLowerCase().startsWith('ru')
  const table = russian ? RU : EN
  if (restart !== true && access !== true) return table
  const lines = table.help.split('\n')
  if (access === true) {
    const modelAt = lines.findIndex((line) => line.startsWith('/model '))
    if (modelAt !== -1 && !lines.some((line) => line.startsWith('/access '))) {
      lines.splice(modelAt + 1, 0, table.accessCommand)
    }
  }
  if (restart === true) {
    const at = lines.findIndex((line) => line.startsWith('/help '))
    if (at !== -1) lines.splice(at, 0, table.restartCommand)
  }
  return { ...table, help: lines.join('\n') }
}

const EN = {
  help: [
    'I am the bot for this workspace: every message you send is a turn in the chosen chat, and the answer comes back here.',
    '',
    '/new — start a new chat',
    '/workspace — choose the working directory',
    '/stop — stop the running turn',
    '/model — choose the model and the thinking level',
    '/status — what this chat is doing',
    '/settings — chat settings',
    '/chats — pick the chat to work in',
    '/archive — open an archived chat',
    '/help — this text',
  ].join('\n'),
  startNoChats: 'No chat is chosen yet. Send /new to start one, or /chats to pick an existing one.',
  chatsTitle: 'Chats',
  chatsPage: 'Page {page} of {pages} · {total} in all',
  chatsPageLabel: 'p. {page}/{pages}',
  chatsEmpty: 'There are no chats yet. /new starts one.',
  chatsHint: 'Tap a chat to work in it. /archive opens the archived ones.',
  archiveTitle: 'Archived chats',
  archiveEmpty: 'There are no archived chats.',
  archiveHint: 'Tap a chat to restore it and work in it.',
  archiveRestored: 'Restored and chosen',
  archiveUnavailable: 'This Host does not expose the archive, so archived chats cannot be listed.',
  chatsUnavailable: 'The chat list is unavailable: this Host does not expose the archive, so an archived chat could not be told apart from a live one. Try again later.',
  chatArchived: 'This chat is archived, so the Host will not run a turn in it. Send /archive to restore it or /chats to pick another one.',
  current: 'current',
  chosen: 'Now working in',
  menuStale: 'This menu is out of date. Send the command again.',
  newCreating: 'Starting a new chat…',
  newReady: 'New chat ready. Send a message.',
  newFailed: 'Could not start a chat',
  modelTitle: 'Models',
  modelEmpty: 'No model is available right now.',
  modelHint: 'Tap a model. Its thinking level is chosen in the next step.',
  modelNoReasoning: 'This model has no thinking level.',
  modelChooseEffort: 'Thinking level for',
  modelEffortHint: 'Tap a level. It applies to the next turn, not the running one.',
  modelSet: 'Model set',
  modelSetEffort: 'Thinking level set',
  modelFailed: 'Could not change the model',
  accessCommand: '/access — permission mode for this chat',
  accessMenuButton: 'Access',
  accessTitle: 'Permission mode',
  accessHint: 'Tap a mode. It applies to the bound chat in DSH.',
  accessSet: 'Permission mode set',
  accessFailed: 'Could not change permission mode',
  accessCustom: 'Current: custom preset',
  accessColdHint: 'Permission mode can be changed when the chat is active — send a message or open the chat in DSH.',
  accessConfirmAsk: 'Enable «{mode}»? The agent may change files and run commands beyond the workspace.',
  accessConfirmYes: 'Yes, enable',
  accessCancel: 'Cancel',
  accessNotChanged: 'Permission mode not changed',
  accessCancelled: 'Cancelled. Permission mode: {mode}',
  accessDiffers: 'Permission mode: {actual} (requested: {requested}, DSH applied a different one)',
  accessReadOnly: 'Read only',
  accessWorkspaceWrite: 'Workspace write',
  accessFullAccess: 'Full access',
  accessAuto: 'Auto review EXP',
  fastTitle: '⚡ Fast: On / Off',
  fastScope: 'Applies to this model in every chat.',
  fastOn: 'On',
  fastOff: 'Off',
  fastHint: 'Tap On or Off.',
  fastSetOn: 'Fast mode on for',
  fastSetOff: 'Fast mode off for',
  fastUnchangedOn: 'Fast mode did not change: currently on for',
  fastUnchangedOff: 'Fast mode did not change: currently off for',
  fastRefused:
    'Could not change fast mode: provider settings changed or are busy. Nothing was changed, try again',
  fastFailed: 'Could not change fast mode',
  statusIdle: 'Waiting for a message.',
  statusUnknown: 'Turn state is unknown.',
  statusRunning: 'A turn is running.',
  statusQueued: 'Queued messages',
  statusChat: 'Chat',
  statusModel: 'Model',
  statusDefaultModel: 'from the chat default',
  stopNothing: 'Nothing is running in this chat.',
  stopAsked: 'Stopping…',
  stopNoSession: 'No chat is chosen yet.',
  thinking: 'Thinking…',
  noAnswer: 'The turn ended without an answer.',
  echoUser: 'Your message:',
  echoImage: 'Image:',
  echoFile: 'File:',
  headerPrompt: 'prompt',
  headerAnswer: 'answer',
  headerWorkspace: 'Workspace',
  headerModel: 'Model',
  headerContext: 'Context window',
  headerReasoning: 'Thinking',
  headerFast: 'Fast mode',
  headerOn: 'on',
  headerOff: 'off',
  headerDefault: 'provider default',
  headerNever: 'not offered',
  headerUnknown: 'unknown',
  failedTurn: 'The turn failed',
  cancelled: 'The turn was cancelled.',
  interrupted: 'The turn was interrupted.',
  busyHint: 'A turn is already running in this chat. Tap /stop to cancel it.',
  unsupported: 'That kind of message is not handled here; send text, a photo or a file.',
  thinkingTitle: 'Thinking',
  approvalTitle: 'Approval needed',
  approvalTool: 'Tool',
  approvalAllow: 'Allow once',
  approvalReject: 'Reject',
  approvalGone: 'This approval has expired. Wait for the next prompt.',
  approvalAnswered: 'Answered',
  questionsTitle: 'Question',
  questionsAnswered: 'Answered',
  questionCustom: 'Type your answer as a message.',
  attachmentFailed: 'Could not download the attachment',
  attachmentTooLarge: 'The file is too large for the bot to download.',
  denied: 'This bot only answers its owner. Ask the owner to allow this account.',
  privateOnly: 'Write to me in a private chat: a group would show this workspace to everyone in it.',
  sendFailed: 'Could not reach the chat',
  menuChatsButton: 'Chats',
  menuArchiveButton: 'Archive',
  menuNewButton: 'New chat',
  menuModelButton: 'Model',
  menuStatusButton: 'Status',
  menuStopButton: 'Stop',
  restartCommand: '/restart — restart DSH; running turns will be interrupted',
  restartAsk: 'Restart DSH? Running turns will be interrupted.',
  restartYes: 'Yes, restart',
  restarting: 'Restarting…',
  restartOnline: 'DSH is back online',
  restartUnavailable: 'Restart is unavailable: {reason}',
  restartNoService: 'the restart service is not installed',
  restartFailed: 'Could not restart DSH',
  workspacesTitle: 'Workspaces',
  workspacesEmpty: 'There are no registered workspaces yet. Add a folder in the DSH window.',
  workspacesHint: 'Tap a workspace to start a new chat in it.',
  workspacesUnavailable: 'The workspace list is unavailable.',
  workspaceChosen: 'New chat in',
  workspaceAlreadyHere: 'Already in this workspace',
  workspaceMissingDir: 'This folder is missing on disk, so a chat cannot be started there.',
  workspaceAttachFailed:
    'A chat was created on the Host but could not be attached to this workspace. This Telegram chat is still bound to the previous one.',
  workspaceNotFound: 'This workspace was not found. Send /workspace again.',
  workspaceCreateFailed: 'Could not start a chat in this workspace',
  settingsCommand: '/settings — chat settings',
  settingsTitle: '⚙️ Chat settings',
  settingsArea: 'area',
  settingsFastMark: 'fast',
  settingsRefresh: '🔄 Refresh',
  settingsBusy: 'The previous tap is still being handled.',
  settingsServicesLoading: 'Services are still loading. Try again in a few seconds.',
  botRuntimeLoading: 'The bot is still loading. Try again in a moment.',
  settingsHandleFailed: 'Could not handle that. Try again in a moment.',
  settingsModelButton: '🧠 Model and thinking',
  contextButton: '🪟 Window: {tier} ⌄ (all chats)',
  presetButton: '🤖 Mode: {mode} ⌄',
  teamButtonOn: '👥 Agent teamwork: off → on',
  teamButtonOff: '👥 Agent teamwork: on → off',
  settingsAccessButton: '🔐 Access: {mode}',
  contextTitle: 'Context window for {model}',
  contextScope: 'Changes this model in every chat, including the DSH window.',
  contextDefault: 'Default ({tier})',
  contextDefaultPlain: 'Default',
  contextHint: 'Tap a size.',
  contextSmallWarn:
    '⚠️ smaller than the current fill (~{used}): DSH may compact history on the next step',
  contextSet: 'Window for {model}: {tier} — in every chat on this model.',
  contextSetSmall:
    'Window for {model}: {tier} — in every chat. ⚠️ Smaller than this chat\'s fill (~{used}); chats with long histories may be compacted.',
  contextPending: '{from} → {to} from the next request',
  contextUsed: '~{used} used',
  contextFailed: 'Could not change the context window',
  contextRefused:
    'Could not change the window: provider settings changed or are busy. Nothing was changed, try again',
  contextUnchanged: 'Context window did not change: currently',
  presetTitle: 'Agent mode',
  presetHint: 'Tap a mode.',
  presetStartedHint:
    'The mode is fixed by the first message. Pick a mode and I will start a new chat in the same workspace; its model and access will be the defaults.',
  presetNewChat: 'New chat in «{mode}». The previous chat is unchanged.',
  presetSetHere: 'Agent mode: {mode}',
  presetNotAppliedNew:
    'A new chat was created, but «{mode}» was not applied (DSH: {actual}). The previous chat is unchanged.',
  presetNotApplied: '«{mode}» was not applied (DSH: {actual}).',
  presetBroken: 'unavailable',
  presetFailed: 'Could not change the agent mode',
  presetNoPlace: 'Could not tell this chat\'s workspace; the mode was not changed.',
  teamSet: 'Agent teamwork: {state}',
  teamNextStep: 'Takes effect from the agent\'s next step.',
  teamCostNote: 'More agents means more tokens.',
  teamLabel: 'Agent teamwork',
  teamFailed: 'Could not change agent teamwork',
  menuSettingsButton: 'Chat settings',
  statusContext: 'Context window',
  statusReasoning: 'Thinking',
  statusFast: 'Fast mode',
  statusAccess: 'Access',
  statusAgentMode: 'Agent mode',
  presetStandard: 'Standard mode',
  presetPtc: 'PTC mode',
  presetMinimal: 'Minimal mode',
  presetCordis: 'Creator mode',
  presetDefaultMark: '{mode} (default)',
  presetDefaultUnknown: 'default',
}

const RU = {
  help: [
    'Я бот этого рабочего пространства: каждое ваше сообщение — ход в выбранном чате, ответ приходит сюда.',
    '',
    '/new — новый чат',
    '/workspace — выбрать рабочую директорию',
    '/stop — остановить текущий ход',
    '/model — модель и уровень размышления',
    '/status — что происходит в чате',
    '/settings — настройки чата',
    '/chats — выбрать чат',
    '/archive — открыть архивный чат',
    '/help — справка',
  ].join('\n'),
  startNoChats: 'Чат пока не выбран. Отправьте /new, чтобы начать новый, или /chats, чтобы выбрать существующий.',
  chatsTitle: 'Чаты',
  chatsPage: 'Страница {page} из {pages} · всего {total}',
  chatsPageLabel: 'стр. {page}/{pages}',
  chatsEmpty: 'Чатов ещё нет. /new начинает новый.',
  chatsHint: 'Нажмите на чат, чтобы работать в нём. /archive открывает архивные.',
  archiveTitle: 'Архивные чаты',
  archiveEmpty: 'Архивных чатов нет.',
  archiveHint: 'Нажмите на чат, чтобы вернуть его из архива и работать в нём.',
  archiveRestored: 'Возвращён из архива и выбран',
  archiveUnavailable: 'Этот Host не отдаёт архив, поэтому архивные чаты не показать.',
  chatsUnavailable: 'Список чатов недоступен: Host не отдаёт архив, поэтому архивный чат не отличить от обычного. Попробуйте позже.',
  chatArchived: 'Этот чат в архиве, и Host не станет выполнять в нём ход. Отправьте /archive, чтобы вернуть его, или /chats, чтобы выбрать другой.',
  current: 'текущий',
  chosen: 'Теперь работаем в чате',
  menuStale: 'Меню устарело. Отправьте команду заново.',
  newCreating: 'Начинаю новый чат…',
  newReady: 'Новый чат готов. Отправляйте сообщение.',
  newFailed: 'Не удалось начать чат',
  modelTitle: 'Модели',
  modelEmpty: 'Сейчас нет доступной модели.',
  modelHint: 'Нажмите модель. Уровень размышления выбирается следующим шагом.',
  modelNoReasoning: 'У этой модели нет уровня размышления.',
  modelChooseEffort: 'Уровень размышления для',
  modelEffortHint: 'Нажмите уровень. Он применится к следующему ходу, а не к текущему.',
  modelSet: 'Модель выбрана',
  modelSetEffort: 'Уровень размышления выбран',
  modelFailed: 'Не удалось сменить модель',
  accessCommand: '/access — режим доступа в этом чате',
  accessMenuButton: 'Доступ',
  accessTitle: 'Режим доступа',
  accessHint: 'Нажмите режим. Он применится к привязанному чату в DSH.',
  accessSet: 'Режим доступа выбран',
  accessFailed: 'Не удалось сменить режим доступа',
  accessCustom: 'Текущий: свой набор',
  accessColdHint: 'Режим доступа можно сменить, когда чат активен — отправьте сообщение или откройте чат в DSH.',
  accessConfirmAsk: 'Включить режим «{mode}»? Агент сможет менять файлы и запускать команды шире рабочей области.',
  accessConfirmYes: 'Да, включить',
  accessCancel: 'Отмена',
  accessNotChanged: 'Режим доступа не изменён',
  accessCancelled: 'Отменено. Режим доступа: {mode}',
  accessDiffers: 'Режим доступа: {actual} (запрошен: {requested}, DSH применил другой)',
  accessReadOnly: 'Только чтение',
  accessWorkspaceWrite: 'Запись в рабочей области',
  accessFullAccess: 'Полный доступ',
  accessAuto: 'Auto review EXP',
  fastTitle: '⚡ Быстрый: Вкл / Выкл',
  fastScope: 'Действует на эту модель во всех чатах.',
  fastOn: 'Вкл',
  fastOff: 'Выкл',
  fastHint: 'Нажмите Вкл или Выкл.',
  fastSetOn: 'Быстрый режим: вкл для',
  fastSetOff: 'Быстрый режим: выкл для',
  fastUnchangedOn: 'Быстрый режим не изменился: сейчас вкл для',
  fastUnchangedOff: 'Быстрый режим не изменился: сейчас выкл для',
  fastRefused:
    'Не удалось изменить Быстрый режим: настройки провайдера изменились или заняты. Ничего не изменено, попробуйте ещё раз',
  fastFailed: 'Не удалось изменить Быстрый режим',
  statusIdle: 'Ожидает сообщения.',
  statusUnknown: 'Состояние хода неизвестно.',
  statusRunning: 'Идёт ход.',
  statusQueued: 'Сообщений в очереди',
  statusChat: 'Чат',
  statusModel: 'Модель',
  statusDefaultModel: 'по умолчанию в чате',
  stopNothing: 'В этом чате ничего не выполняется.',
  stopAsked: 'Останавливаю…',
  stopNoSession: 'Чат пока не выбран.',
  thinking: 'Думаю…',
  noAnswer: 'Ход закончился без ответа.',
  echoUser: 'Ваше сообщение:',
  echoImage: 'Изображение:',
  echoFile: 'Файл:',
  headerPrompt: 'запрос',
  headerAnswer: 'ответ',
  headerWorkspace: 'Рабочая область',
  headerModel: 'Модель',
  headerContext: 'Контекстное окно',
  headerReasoning: 'Размышление',
  headerFast: 'Быстрый режим',
  headerOn: 'включено',
  headerOff: 'выключено',
  headerDefault: 'по умолчанию',
  headerNever: 'не предлагается',
  headerUnknown: 'неизвестно',
  failedTurn: 'Ход завершился ошибкой',
  cancelled: 'Ход отменён.',
  interrupted: 'Ход прерван.',
  busyHint: 'В этом чате уже идёт ход. Нажмите /stop, чтобы отменить его.',
  unsupported: 'Такие сообщения я пока не обрабатываю; пришлите текст, фото или файл.',
  thinkingTitle: 'Размышления',
  approvalTitle: 'Нужно подтверждение',
  approvalTool: 'Инструмент',
  approvalAllow: 'Разрешить один раз',
  approvalReject: 'Отклонить',
  approvalGone: 'Подтверждение устарело. Дождитесь следующего запроса.',
  approvalAnswered: 'Ответ отправлен',
  questionsTitle: 'Вопрос',
  questionsAnswered: 'Ответ отправлен',
  questionCustom: 'Напишите ответ обычным сообщением.',
  attachmentFailed: 'Не удалось скачать вложение',
  attachmentTooLarge: 'Файл слишком велик, бот не может его скачать.',
  denied: 'Этот бот отвечает только владельцу. Попросите владельца разрешить этот аккаунт.',
  privateOnly: 'Пишите мне в личном чате: в группе это рабочее пространство увидят все её участники.',
  sendFailed: 'Не удалось связаться с чатом',
  menuChatsButton: 'Чаты',
  menuArchiveButton: 'Архив',
  menuNewButton: 'Новый чат',
  menuModelButton: 'Модель',
  menuStatusButton: 'Состояние',
  menuStopButton: 'Стоп',
  restartCommand: '/restart — перезапустить DSH; идущие ходы прервутся',
  restartAsk: 'Перезапустить DSH? Идущие ходы прервутся',
  restartYes: 'Да, перезапустить',
  restarting: 'Перезапускаю…',
  restartOnline: 'DSH снова в сети',
  restartUnavailable: 'Перезапуск недоступен: {reason}',
  restartNoService: 'служба перезапуска не установлена',
  restartFailed: 'Не удалось перезапустить DSH',
  workspacesTitle: 'Рабочие области',
  workspacesEmpty: 'Зарегистрированных рабочих областей нет. Добавьте папку в окне DSH.',
  workspacesHint: 'Нажмите область, чтобы начать в ней новый чат.',
  workspacesUnavailable: 'Список рабочих областей недоступен.',
  workspaceChosen: 'Новый чат в',
  workspaceAlreadyHere: 'Уже в этой рабочей области',
  workspaceMissingDir: 'Этой папки нет на диске, поэтому здесь нельзя начать чат.',
  workspaceAttachFailed:
    'Чат на Host создан, но к этой области не прикреплён. Этот Telegram-чат по-прежнему привязан к прежнему.',
  workspaceNotFound: 'Область не найдена, откройте /workspace заново.',
  workspaceCreateFailed: 'Не удалось начать чат в этой области',
  settingsCommand: '/settings — настройки чата',
  settingsTitle: '⚙️ Настройки чата',
  settingsArea: 'область',
  settingsFastMark: 'fast',
  settingsRefresh: '🔄 Обновить',
  settingsBusy: 'Предыдущее нажатие ещё выполняется.',
  settingsServicesLoading: 'Сервисы ещё загружаются. Повторите через несколько секунд.',
  botRuntimeLoading: 'Бот ещё загружается. Повторите чуть позже.',
  settingsHandleFailed: 'Не удалось обработать запрос. Повторите чуть позже.',
  settingsModelButton: '🧠 Модель и размышление',
  contextButton: '🪟 Окно: {tier} ⌄ (все чаты)',
  presetButton: '🤖 Режим: {mode} ⌄',
  teamButtonOn: '👥 Совместная работа: выкл → вкл',
  teamButtonOff: '👥 Совместная работа: вкл → выкл',
  settingsAccessButton: '🔐 Доступ: {mode}',
  contextTitle: 'Контекстное окно для {model}',
  contextScope: 'Меняется для этой модели во всех чатах, включая окно DSH.',
  contextDefault: 'По умолчанию ({tier})',
  contextDefaultPlain: 'По умолчанию',
  contextHint: 'Нажмите размер.',
  contextSmallWarn:
    '⚠️ меньше текущей заполненности (~{used}): DSH может сжать историю на следующем шаге',
  contextSet: 'Окно для {model}: {tier} — во всех чатах этой модели.',
  contextSetSmall:
    'Окно для {model}: {tier} — во всех чатах. ⚠️ Это меньше, чем занято в этом чате (~{used}); в чатах с большой историей DSH может её сжать.',
  contextPending: '{from} → {to} со следующего запроса',
  contextUsed: 'занято ~{used}',
  contextFailed: 'Не удалось изменить контекстное окно',
  contextRefused:
    'Не удалось изменить окно: настройки провайдера изменились или заняты. Ничего не изменено, попробуйте ещё раз',
  contextUnchanged: 'Контекстное окно не изменилось: сейчас',
  presetTitle: 'Режим агента',
  presetHint: 'Нажмите режим.',
  presetStartedHint:
    'Режим фиксируется первым сообщением. Выберите режим — начну новый чат в той же рабочей области; модель и доступ в нём будут по умолчанию.',
  presetNewChat: 'Новый чат в режиме «{mode}». Прежний чат не изменился.',
  presetSetHere: 'Режим агента: {mode}',
  presetNotAppliedNew:
    'Создан новый чат, но режим «{mode}» в нём не применён (DSH: {actual}). Прежний чат не изменился.',
  presetNotApplied: 'Режим «{mode}» не применён (DSH: {actual}).',
  presetBroken: 'недоступен',
  presetFailed: 'Не удалось сменить режим агента',
  presetNoPlace: 'Не удалось определить рабочую область этого чата, режим не изменён.',
  teamSet: 'Совместная работа агентов: {state}',
  teamNextStep: 'Действует со следующего шага агента.',
  teamCostNote: 'Больше агентов — выше расход токенов.',
  teamLabel: 'Совместная работа агентов',
  teamFailed: 'Не удалось изменить совместную работу агентов',
  menuSettingsButton: 'Настройки чата',
  statusContext: 'Контекстное окно',
  statusReasoning: 'Размышление',
  statusFast: 'Быстрый',
  statusAccess: 'Доступ',
  statusAgentMode: 'Режим агента',
  presetStandard: 'Стандартный режим',
  presetPtc: 'Режим PTC',
  presetMinimal: 'Минимальный режим',
  presetCordis: 'Режим автора',
  presetDefaultMark: '{mode} (по умолчанию)',
  presetDefaultUnknown: 'по умолчанию',
}

/**
 * The `setMyCommands` payload for one locale.
 *
 * Command names are ASCII and identical in both languages; only the
 * description follows the locale, which is why this is derived from the same
 * table the bot answers with.
 *
 * @param messages - a table from {@link botMessages}, built with the same
 *   `restart` flag so `/restart` has a description instead of its bare name.
 * @param options.restart - include `/restart`. Must match the help text.
 * @param options.access - include `/access`. Must match the help text.
 * @returns `{ command, description }` pairs within the platform limits.
 */
export function commandPayload (messages, { restart = false, access = false } = {}) {
  const describe = (command) => {
    const line = messages.help.split('\n').find((line) => line.startsWith(`/${command} `))
    // A command with no help line still needs a description: the Bot API refuses
    // an empty one, and the bare name is better than dropping the entry.
    if (line === undefined) return command
    // The help line is "`/chats` — pick the chat", so what follows the name is a
    // separator and then the description. Copying the separator in is what made
    // every menu entry read "— pick the chat".
    return line.slice(command.length + 1).replace(/^\s*[\u2014\u2013-]+\s*/, '').trim() || command
  }
  return botCommands({ restart, access }).map((command) => ({ command, description: describe(command).slice(0, 256) }))
}

/**
 * Split a message into a command and its argument.
 *
 * Telegram writes commands as `/name` or `/name@this_bot`, and the mention form
 * is what a group chat sends when several bots are present, so the suffix is
 * dropped rather than compared. A message that is not a command is returned
 * with `command: ''` and the whole text as `rest`.
 *
 * @param text - message text, possibly empty.
 * @returns `{ command, rest }`, both trimmed.
 */
export function parseCommand (text) {
  const value = typeof text === 'string' ? text.trim() : ''
  if (!value.startsWith('/')) return { command: '', rest: value }
  const space = value.search(/\s/)
  const head = space === -1 ? value : value.slice(0, space)
  const rest = space === -1 ? '' : value.slice(space).trim()
  const at = head.indexOf('@')
  const name = (at === -1 ? head : head.slice(0, at)).slice(1).toLowerCase()
  return { command: name, rest }
}

/**
 * One inline button whose payload is known to fit.
 *
 * The limit is bytes, not characters, and a cut in the middle of a UTF-8
 * sequence would be invalid JSON for the Bot API, so the payload is built from
 * ASCII ids only and the length is asserted here rather than at send time.
 *
 * @param text - button label.
 * @param data - callback payload.
 * @returns the Bot API `InlineKeyboardButton`.
 */
export function button (text, data) {
  const payload = Buffer.byteLength(data, 'utf8')
  if (payload > MAX_CALLBACK_BYTES) {
    throw new Error(`callback_data is ${String(payload)} bytes; the Bot API allows ${String(MAX_CALLBACK_BYTES)}`)
  }
  return { text, callback_data: data }
}

/**
 * A keyboard of one button per row, which keeps long titles readable on a
 * phone: two columns would truncate the names this bot shows.
 *
 * @param rows - buttons already built by {@link button}.
 * @returns the Bot API `InlineKeyboardMarkup`, or undefined when there are none.
 */
export function keyboard (rows) {
  if (rows.length === 0) return undefined
  return { inline_keyboard: rows.map((row) => (Array.isArray(row) ? row : [row])) }
}

/**
 * Keep a chat title short enough to sit on one button.
 *
 * @param title - the Session title, possibly empty.
 * @param messages - the sender's table, for the fallback word.
 * @returns one line, at most 48 characters.
 */
export function shortTitle (title, messages) {
  const value = typeof title === 'string' ? title.replace(/\s+/g, ' ').trim() : ''
  if (value === '') return messages.statusChat
  return value.length > 48 ? `${value.slice(0, 47)}…` : value
}

/**
 * A reason a prompt shows, in one reader's language.
 *
 * An approval request carries a locale map rather than one sentence, because
 * every front end shows the same request in its own language; an older producer
 * may still send a plain string.
 *
 * @param value - `displayReason`, as the request carries it.
 * @param locale - a language tag, such as `ru` or `ru-RU`; empty means "the map's own fallback".
 * @returns the sentence, or an empty string when the map has nothing usable.
 */
export function flattenReason (value, locale) {
  if (typeof value === 'string') return value
  if (value === null || typeof value !== 'object') return ''
  const exact = typeof locale === 'string' && locale !== '' ? value[locale] : undefined
  if (typeof exact === 'string' && exact !== '') return exact
  const short = typeof locale === 'string' ? locale.split('-')[0] : ''
  const near = short === '' ? undefined : value[short]
  if (typeof near === 'string' && near !== '') return near
  return typeof value.en === 'string' ? value.en : ''
}

/**
 * The page a list argument asks for, clamped to the pages that exist.
 *
 * `/chats 2` is how someone opens a page directly. A number past the end is the
 * last page, and anything that is not a whole number — including no argument —
 * is the first page, so a typo never has to be explained.
 *
 * @param rest - the command argument, or the page field of a callback.
 * @param pageCount - how many pages the list has.
 * @returns a page in `1..pageCount`, or 1 when there is nothing to page.
 */
export function chatListPage (rest, pageCount) {
  const pages = Number.isInteger(pageCount) && pageCount > 0 ? pageCount : 1
  const text = typeof rest === 'string' ? rest.trim() : ''
  if (!/^\d+$/.test(text)) return 1
  const asked = Number(text)
  if (!Number.isFinite(asked) || asked < 1) return 1
  return Math.min(asked, pages)
}

/**
 * The chat list and the buttons that switch to one of them.
 *
 * The same renderer draws both lists, because they differ only in their wording:
 * `/chats` shows the chats a turn may run in and `/archive` the ones the Host has
 * archived. Keeping them apart is not cosmetic — the Host refuses a step in an
 * archived Session, so a chat it would silently refuse must not sit in the list
 * someone picks from day to day.
 *
 * One page is drawn. The buttons still carry the index into the whole list the
 * menu stored, not into the page: `pickChat` reads that index and does not know
 * which page the press came from.
 *
 * @param options.sessions - the whole filtered list, already reduced to
 *   `{ sessionId, title }`, because a summary carries no title of its own.
 * @param options.currentSessionId - the chat this conversation is bound to.
 * @param options.menuId - id of the menu being rendered, the first half of every payload.
 * @param options.messages - the sender's table.
 * @param options.archived - render the archived list instead of the active one.
 * @param options.total - how many chats the list holds; defaults to `sessions.length`.
 * @param options.page - the page to draw, a number or the raw command argument.
 * @param options.pageSize - chats on one page. Defaults to {@link CHAT_PAGE_SIZE}.
 * @returns `{ text, markup }`.
 */
export function renderChatList ({
  sessions,
  currentSessionId,
  menuId,
  messages,
  archived = false,
  total,
  page = 1,
  pageSize = CHAT_PAGE_SIZE,
}) {
  const title = archived ? messages.archiveTitle : messages.chatsTitle
  const hint = archived ? messages.archiveHint : messages.chatsHint
  const all = Array.isArray(sessions) ? sessions : []
  if (all.length === 0) {
    return { text: archived ? messages.archiveEmpty : messages.chatsEmpty, markup: undefined }
  }
  const count = typeof total === 'number' && Number.isFinite(total) && total >= 0 ? total : all.length
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : CHAT_PAGE_SIZE
  const pages = Math.max(1, Math.ceil(count / size))
  const asked = typeof page === 'number' ? String(page) : page
  const current = chatListPage(asked, pages)
  const start = (current - 1) * size
  const visible = all.slice(start, start + size)
  // `{page}` includes its closing brace, so it is not a prefix of `{pages}`
  // (`'{pages}'.includes('{page}')` is false). Filling `{pages}` first is the
  // order here; the reverse leaves both tokens intact too.
  const fill = (template) => template
    .replace('{pages}', String(pages))
    .replace('{page}', String(current))
    .replace('{total}', String(count))
  // One page is the whole list, so it does not announce "page 1 of 1".
  const lines = pages > 1 ? [title, fill(messages.chatsPage), ''] : [title, '']
  const rows = []
  visible.forEach((session, offset) => {
    const index = start + offset
    const isCurrent = session.sessionId === currentSessionId
    const mark = isCurrent ? ` · ${messages.current}` : ''
    const label = `${String(index + 1)}. ${shortTitle(session.title, messages)}`
    lines.push(`${label}${mark}`)
    rows.push(button(`${label}${isCurrent ? ' ✓' : ''}`, `c:${menuId}:${String(index)}`))
  })
  lines.push('', hint)
  // The row exists only past one page. The arrows are the neighbouring pages
  // of this same menu; the chip between them has to carry a payload because
  // the platform requires one, and pressing it does nothing.
  if (pages > 1) {
    const nav = []
    if (current > 1) nav.push(button('◀', `g:${menuId}:${String(current - 1)}`))
    nav.push(button(fill(messages.chatsPageLabel), `n:${menuId}`))
    if (current < pages) nav.push(button('▶', `g:${menuId}:${String(current + 1)}`))
    rows.push(nav)
  }
  return { text: lines.join('\n'), markup: keyboard(rows) }
}

/**
 * Whether one workspace registry row names a directory that is missing on disk.
 *
 * @param entry - one workspace from `list()`.
 * @returns `'ok'`, `'missing-dir'`, or another status string the Host reports.
 */
export function workspaceStatus (entry) {
  if (typeof entry?.status === 'function') {
    try {
      const value = entry.status()
      return typeof value === 'string' && value !== '' ? value : 'ok'
    } catch {
      return 'ok'
    }
  }
  return 'ok'
}

/**
 * The title one workspace row shows when its registry title is empty.
 *
 * @param entry - one workspace from `list()`.
 * @param home - home directory for {@link shortPath}, when known.
 * @returns a display title.
 */
export function workspaceLabel (entry, home) {
  const title = typeof entry?.title === 'string' ? entry.title.replace(/\s+/g, ' ').trim() : ''
  if (title !== '') return title
  const path = typeof entry?.path === 'string' ? entry.path : ''
  const shortened = shortPath(path, home)
  return shortened === '' ? (typeof entry?.id === 'string' ? entry.id : '') : shortened
}

/**
 * Whether the bound Session already belongs to this workspace row.
 *
 * @param entry - one workspace from `list()`.
 * @param currentSessionId - the chat's bound Session, when there is one.
 * @param currentPath - effective cwd for rows outside `sessionIds`.
 * @param home - home directory for path comparison.
 * @returns true when the row is already the working directory.
 */
export function workspaceIsCurrent (entry, currentSessionId, currentPath, home) {
  if (
    typeof currentSessionId === 'string'
    && currentSessionId !== ''
    && Array.isArray(entry?.sessionIds)
    && entry.sessionIds.includes(currentSessionId)
  ) {
    return true
  }
  const path = typeof entry?.path === 'string' ? entry.path : ''
  if (path === '' || typeof currentPath !== 'string' || currentPath === '') return false
  return path === currentPath || shortPath(path, home) === currentPath
}

/**
 * One workspace button label, within the platform's 64-character limit.
 *
 * @param entry - one workspace from `list()`.
 * @param home - home directory for {@link shortPath}.
 * @param all - the whole list, used to detect duplicate titles.
 * @returns a label that fits one button.
 */
export function workspaceButtonLabel (entry, home, all) {
  const title = workspaceLabel(entry, home)
  const count = all.filter((row) => workspaceLabel(row, home) === title).length
  let label = title
  if (count > 1) {
    const path = shortPath(typeof entry?.path === 'string' ? entry.path : '', home)
    label = path === '' ? title : `${title} · ${path}`
  }
  return label.length > 64 ? `${label.slice(0, 63)}…` : label
}

/**
 * The workspace list and the buttons that start a chat in one of them.
 *
 * @param options.workspaces - the whole registry list in registry order.
 * @param options.currentSessionId - the chat this conversation is bound to.
 * @param options.currentPath - effective cwd for the current mark.
 * @param options.home - home directory for {@link shortPath}.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @param options.total - how many workspaces the list holds.
 * @param options.page - the page to draw.
 * @param options.pageSize - workspaces on one page.
 * @returns `{ text, markup }`.
 */
export function renderWorkspaceList ({
  workspaces,
  currentSessionId,
  currentPath,
  home,
  menuId,
  messages,
  total,
  page = 1,
  pageSize = CHAT_PAGE_SIZE,
}) {
  const all = Array.isArray(workspaces) ? workspaces : []
  if (all.length === 0) {
    return { text: messages.workspacesEmpty, markup: undefined }
  }
  const count = typeof total === 'number' && Number.isFinite(total) && total >= 0 ? total : all.length
  const size = Number.isInteger(pageSize) && pageSize > 0 ? pageSize : CHAT_PAGE_SIZE
  const pages = Math.max(1, Math.ceil(count / size))
  const asked = typeof page === 'number' ? String(page) : page
  const current = chatListPage(asked, pages)
  const start = (current - 1) * size
  const visible = all.slice(start, start + size)
  const fill = (template) => template
    .replace('{pages}', String(pages))
    .replace('{page}', String(current))
    .replace('{total}', String(count))
  const lines = pages > 1 ? [messages.workspacesTitle, fill(messages.chatsPage), ''] : [messages.workspacesTitle, '']
  const rows = []
  visible.forEach((entry, offset) => {
    const index = start + offset
    const missing = workspaceStatus(entry) === 'missing-dir'
    const isCurrent = workspaceIsCurrent(entry, currentSessionId, currentPath, home)
    const title = workspaceLabel(entry, home)
    const path = shortPath(typeof entry?.path === 'string' ? entry.path : '', home)
    const mark = isCurrent ? ` · ${messages.current}` : ''
    const line = `${String(index + 1)}. ${title} — ${path}${mark}`
    lines.push(line)
    if (!missing) {
      const suffix = isCurrent ? ' ✓' : ''
      rows.push(button(`${workspaceButtonLabel(entry, home, all)}${suffix}`, `w:${menuId}:${String(index)}`))
    }
  })
  lines.push('', messages.workspacesHint)
  if (pages > 1) {
    const nav = []
    if (current > 1) nav.push(button('◀', `u:${menuId}:${String(current - 1)}`))
    nav.push(button(fill(messages.chatsPageLabel), `n:${menuId}`))
    if (current < pages) nav.push(button('▶', `u:${menuId}:${String(current + 1)}`))
    rows.push(nav)
  }
  return { text: lines.join('\n'), markup: keyboard(rows) }
}

/**
 * The model list, one button per model.
 *
 * A model that offers thinking levels leads to a second menu, so its payload
 * says so: the runtime decides between "select now" and "ask the level" by
 * looking at the same catalog this menu was built from.
 *
 * @param options.groups - `ModelCatalog.groups`.
 * @param options.current - the selection in effect, when one is known.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @param options.access - when offered, the last row is the access shortcut;
 *   `{ label }` for a button, or `{ hint }` when the mode cannot be changed yet.
 * @returns `{ text, markup, entries }` where `entries` maps a payload index to a model.
 */
export function renderModelMenu ({ groups, current, menuId, messages, access }) {
  const entries = []
  for (const group of groups) {
    for (const model of group.models) entries.push({ provider: group.id, providerName: group.name, model })
  }
  if (entries.length === 0) return { text: messages.modelEmpty, markup: undefined, entries }
  const lines = [`${messages.modelTitle}: ${String(entries.length)}`, '']
  const rows = []
  entries.forEach((entry, index) => {
    const isCurrent = current !== undefined && current.provider === entry.provider && current.model === entry.model.id
    const efforts = entry.model.reasoning?.efforts?.length ?? 0
    lines.push(`${String(index + 1)}. ${entry.model.name} — ${entry.providerName}${isCurrent ? ` · ${messages.current}` : ''}`)
    const suffix = efforts === 0 ? '' : ' ⌄'
    rows.push(button(`${entry.model.name}${isCurrent ? ' ✓' : ''}${suffix}`, `m:${menuId}:${String(index)}`))
  })
  lines.push('', messages.modelHint)
  if (access !== undefined) {
    if (typeof access.hint === 'string' && access.hint !== '') {
      lines.push('', access.hint)
    } else if (typeof access.label === 'string' && access.label !== '') {
      rows.push(button(`🔐 ${messages.accessMenuButton}: ${access.label}`, 'a:access'))
    }
  }
  return { text: lines.join('\n'), markup: keyboard(rows), entries }
}

const PRESET_VALUE_TO_KEY = new Map([
  ['read-only', 'accessReadOnly'],
  ['workspace-write', 'accessWorkspaceWrite'],
  ['danger-full-access', 'accessFullAccess'],
  ['auto', 'accessAuto'],
])

/** Presets that may be written from the access menu without a confirmation step. */
const ACCESS_IMMEDIATE = new Set(['read-only', 'workspace-write'])

/**
 * Whether one catalog value needs the access confirmation menu before `setPreset`.
 *
 * @param value - `catalog().options[].value`.
 * @returns false only for {@link ACCESS_IMMEDIATE}.
 */
export function accessNeedsConfirm (value) {
  return !ACCESS_IMMEDIATE.has(value)
}

/**
 * The label of one permission preset in the sender's language.
 *
 * Known values are translated; anything the catalog carries under another name
 * keeps that name so a profile-specific preset is not invented here.
 *
 * @param value - `catalog().options[].value`.
 * @param fallbackName - `name` from the catalog when the value is not one of the four known ones.
 * @param messages - the sender's table.
 * @returns a one-line title for a button.
 */
export function presetLabel (value, fallbackName, messages) {
  const key = typeof value === 'string' ? PRESET_VALUE_TO_KEY.get(value) : undefined
  if (key !== undefined && typeof messages[key] === 'string') return messages[key]
  if (typeof fallbackName === 'string' && fallbackName !== '') return fallbackName
  return typeof value === 'string' ? value : ''
}

/**
 * The permission preset list and the buttons that switch to one of them.
 *
 * Only `catalog().options` appear, in catalog order. The tick follows
 * `projections.permissions.currentValue`; when that value is `custom`, a note
 * says so and nothing in the list is marked current.
 *
 * @param options.options - `catalog().options` without `custom`.
 * @param options.currentValue - `permissions.currentValue`, when known.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup }`.
 */
export function renderAccessMenu ({ options, currentValue, menuId, messages }) {
  const rows = []
  const list = Array.isArray(options) ? options : []
  const lines = [messages.accessTitle, '']
  if (currentValue === 'custom') {
    lines.push(messages.accessCustom, '')
  }
  list.forEach((option, index) => {
    if (option === null || typeof option !== 'object' || typeof option.value !== 'string') return
    const label = presetLabel(option.value, option.name, messages)
    const isCurrent = currentValue === option.value
    lines.push(`${String(index + 1)}. ${label}${isCurrent ? ` · ${messages.current}` : ''}`)
    rows.push(button(`${label}${isCurrent ? ' ✓' : ''}`, `p:${menuId}:${String(index)}`))
  })
  lines.push('', messages.accessHint)
  return { text: lines.join('\n'), markup: keyboard(rows) }
}

/**
 * The confirmation shown before a raised preset is written.
 *
 * `d:<menuId>:0` confirms; `d:<menuId>:1` cancels. The runtime stores the
 * menu as `kind: 'access-confirm'`. The letter `x` belongs to restart
 * confirmation and must not be reused here.
 *
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @param options.mode - display name of the preset being confirmed.
 * @returns `{ text, markup }`.
 */
export function renderAccessConfirm ({ menuId, messages, mode }) {
  const label = typeof mode === 'string' && mode !== '' ? mode : messages.headerUnknown
  return {
    text: messages.accessConfirmAsk.replace('{mode}', label),
    markup: keyboard([
      button(messages.accessConfirmYes, `d:${menuId}:0`),
      button(messages.accessCancel, `d:${menuId}:1`),
    ]),
  }
}

/**
 * The thinking levels of one model.
 *
 * @param options.entry - the model chosen in the first menu.
 * @param options.current - the selection in effect, for the tick.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup, efforts }`.
 */
export function renderEffortMenu ({ entry, current, menuId, messages }) {
  const efforts = entry.model.reasoning?.efforts ?? []
  if (efforts.length === 0) return { text: messages.modelNoReasoning, markup: undefined, efforts }
  const lines = [`${messages.modelChooseEffort} ${entry.model.name}:`, '']
  const rows = []
  efforts.forEach((effort, index) => {
    const isCurrent = current !== undefined && current.reasoningEffort === effort.id
    lines.push(`${String(index + 1)}. ${effort.name}${isCurrent ? ` · ${messages.current}` : ''}`)
    rows.push(button(`${effort.name}${isCurrent ? ' ✓' : ''}`, `r:${menuId}:${String(index)}`))
  })
  lines.push('', messages.modelEffortHint)
  return { text: lines.join('\n'), markup: keyboard(rows), efforts }
}

/**
 * Whether fast mode is on for one model in the provider menu.
 *
 * @param options.entry - the model the earlier steps chose.
 * @param options.on - whether fast mode is on for that model now.
 * @param options.modelSetLine - confirmation that the model (and effort) is already chosen.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup }`.
 */
export function renderFastMenu ({ entry, on, modelSetLine, menuId, messages }) {
  const lines = [
    messages.fastTitle,
    messages.fastScope,
    '',
    modelSetLine ?? `${messages.modelSet}: ${entry.model.name}`,
    '',
    messages.fastHint,
  ]
  const rows = [[
    button(`${messages.fastOff}${on === true ? '' : ' ✓'}`, `f:${menuId}:0`),
    button(`${messages.fastOn}${on === true ? ' ✓' : ''}`, `f:${menuId}:1`),
  ]]
  return { text: lines.join('\n'), markup: keyboard(rows) }
}

/**
 * A model answer as a rich Markdown body, when it is worth a rich message.
 *
 * The body is returned unchanged: the platform's Markdown is GFM-shaped, so a
 * code fence or a table in the answer survives. Only the reason to fall back is
 * decided here — a body with no formatting at all reads well as plain text, and
 * a body embedding an image would be refused, because media may only be a
 * separate block.
 *
 * @param text - the answer.
 * @param limit - rich body limit, in characters.
 * @returns `{ rich: true, markdown }` or `{ rich: false, reason }`.
 */
export function asRichMarkdown (text, limit) {
  const value = typeof text === 'string' ? text : ''
  if (value === '') return { rich: false, reason: 'empty' }
  if ([...value].length > limit) return { rich: false, reason: 'too-long' }
  // An image the platform must fetch is only legal as its own block; a body
  // mixing one with prose would be refused as a whole.
  if (/!\[[^\]]*\]\(/.test(value)) return { rich: false, reason: 'media' }
  return { rich: true, markdown: value }
}

/**
 * A token count the way the Settings pages print it: `200k`, `1M`, `512`.
 *
 * @param value - a context window in tokens, when one is known.
 * @returns the number with its unit, or an empty string when there is none.
 */
export function tokenText (value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
  const [scale, unit] = value >= 1_000_000 ? [1_000_000, 'M'] : value >= 1_000 ? [1_000, 'k'] : [1, '']
  return `${String(Math.round((value / scale) * 10) / 10)}${unit}`
}

/** @see tokenText */
export const formatTokenCount = tokenText

const AGENT_PRESET_NAME_KEYS = new Map([
  ['standard', 'presetStandard'],
  ['ptc', 'presetPtc'],
  ['minimal', 'presetMinimal'],
  ['cordis', 'presetCordis'],
])

/**
 * The display name of one agent preset id in the sender's language.
 *
 * @param id - preset id from `agentPresets`.
 * @param messages - the sender's table.
 * @returns a one-line label.
 */
export function agentPresetDisplayName (id, messages) {
  const key = typeof id === 'string' ? AGENT_PRESET_NAME_KEYS.get(id) : undefined
  if (key !== undefined && typeof messages[key] === 'string') return messages[key]
  return typeof id === 'string' && id !== '' ? id : messages.headerUnknown
}

/**
 * @param value - token count.
 * @returns true when `value` is a positive finite number.
 */
function finiteTokens (value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * Catalog context tiers in display order with stable ids.
 *
 * @param tiers - raw catalog tiers.
 * @returns normalized tier rows.
 */
/**
 * Token count for a provider context tier id such as `200k` or `1m`.
 *
 * @param id - tier id.
 * @returns tokens, or undefined when unknown.
 */
export function contextTierIdToTokens (id) {
  if (typeof id !== 'string' || id === '') return undefined
  const match = /^(\d+(?:\.\d+)?)([km])?$/i.exec(id)
  if (match === null) return undefined
  let amount = Number(match[1])
  if (!Number.isFinite(amount)) return undefined
  const suffix = match[2]?.toLowerCase()
  if (suffix === 'k') amount *= 1000
  else if (suffix === 'm') amount *= 1_000_000
  return Math.round(amount)
}

export function normalizeContextTiers (tiers) {
  const list = Array.isArray(tiers) ? tiers : []
  const out = []
  for (const tier of list) {
    if (typeof tier === 'string' && tier !== '') {
      const tokens = contextTierIdToTokens(tier)
      out.push({
        id: tier,
        ...(tokens !== undefined ? { tokens } : {}),
        label: tier,
      })
      continue
    }
    if (tier === null || typeof tier !== 'object') continue
    const id = typeof tier.id === 'string' ? tier.id : ''
    if (id === '' && tier.default !== true) continue
    out.push(tier)
  }
  return out
}

/**
 * Pick the tier the provider would use for one preference (`max`, an id, or unknown).
 *
 * @param tiers - raw or normalized catalog tiers.
 * @param preference - config or environment preference.
 * @returns tier id, or undefined when the catalog is empty.
 */
export function resolvePreferredContextTier (tiers, preference) {
  const normalized = normalizeContextTiers(tiers)
  if (normalized.length === 0) return undefined
  const pref = typeof preference === 'string' && preference !== '' ? preference.toLowerCase() : 'max'
  // Same end state as an unknown tier id: walk to the smallest catalog row (provider default for `min`).
  if (pref === 'min') {
    let smallest = normalized[0]
    for (const row of normalized) {
      const rowTok = row.tokens ?? Number.POSITIVE_INFINITY
      const smallTok = smallest.tokens ?? Number.POSITIVE_INFINITY
      if (rowTok < smallTok) smallest = row
    }
    return typeof smallest.id === 'string' ? smallest.id : undefined
  }
  if (pref === 'max') {
    let best = normalized[0]
    for (const row of normalized) {
      const rowTok = row.tokens ?? 0
      const bestTok = best.tokens ?? 0
      if (rowTok > bestTok) best = row
    }
    return typeof best.id === 'string' ? best.id : undefined
  }
  const hit = normalized.find((row) => typeof row.id === 'string' && row.id.toLowerCase() === pref)
  if (hit !== undefined) return hit.id
  let smallest = normalized[0]
  for (const row of normalized) {
    const rowTok = row.tokens ?? Number.POSITIVE_INFINITY
    const smallTok = smallest.tokens ?? Number.POSITIVE_INFINITY
    if (rowTok < smallTok) smallest = row
  }
  return typeof smallest.id === 'string' ? smallest.id : undefined
}

/**
 * Global context preference from env or provider config (`min`, `max`, or a tier id).
 *
 * Mirrors cursor-dsh-provider `preferredContext` (src/models.ts:101–110): env overrides
 * `config.context`; when neither is set, preference is unknown — do not invent a tier label.
 *
 * @param config - provider settings root from `settings.describe`.
 * @param envValue - `DSH_CURSOR_CONTEXT` when set.
 * @returns preference string and whether a default-tier label is trustworthy.
 */
export function readContextPreference (config, envValue = process.env.DSH_CURSOR_CONTEXT) {
  if (typeof envValue === 'string' && envValue.trim() !== '') {
    const preference = envValue.trim().toLowerCase()
    return { preference, fallbackLabelReliable: true }
  }
  const raw = config !== null && typeof config === 'object' && typeof config.context === 'string'
    ? config.context.trim()
    : ''
  if (raw !== '') {
    return { preference: raw.toLowerCase(), fallbackLabelReliable: true }
  }
  return { preference: 'max', fallbackLabelReliable: false }
}

/** Button/line label for the «default» context tier row. */
export function formatContextDefaultLabel (messages, tierLabel, fallbackLabelReliable) {
  if (fallbackLabelReliable === true && typeof tierLabel === 'string' && tierLabel !== '') {
    return messages.contextDefault.replace('{tier}', tierLabel)
  }
  return messages.contextDefaultPlain
}

/**
 * Fill level from DSH `contextPressure` (alpha.2 projection).
 *
 * @param pressure - `values.contextPressure`.
 * @returns token count, or undefined.
 */
export function contextPressureUsed (pressure) {
  if (pressure === null || typeof pressure !== 'object') return undefined
  const raw = pressure.projectedTokens ?? pressure.pressureTokens
  return finiteTokens(raw) ? raw : undefined
}

/**
 * Short label for one tier from its token count or catalog fields.
 *
 * @param tier - one catalog tier.
 * @returns a label such as `200k`, or undefined.
 */
export function tierLabelFromTokens (tier) {
  if (tier === null || typeof tier !== 'object') return undefined
  if (typeof tier.label === 'string' && tier.label !== '') return tier.label
  if (typeof tier.name === 'string' && tier.name !== '') return tier.name
  const tokens = tier.tokens ?? tier.contextWindow
  if (finiteTokens(tokens)) return formatTokenCount(tokens)
  const id = typeof tier.id === 'string' ? tier.id : ''
  return id === '' ? undefined : id
}

/**
 * One context-window status line for `/status` and `/settings`.
 *
 * @param options.selected - selected tier label.
 * @param options.measured - measured window in tokens.
 * @param options.used - `contextPressure` or `{ percent }`.
 * @param options.pending - pending tokens.
 * @param options.messages - message count in the Session.
 * @param messages - the sender's table.
 * @returns one line fragment without the field name.
 */
export function formatContextStatusLine (
  { selected, selectedTokens, measured, used, messages: messageCount, trustSelected = true },
  messages,
) {
  const parts = []
  const trust = trustSelected !== false
  const sel = trust && typeof selected === 'string' && selected !== '' ? selected : undefined
  const measTok = finiteTokens(measured) ? measured : undefined
  const measLabel = measTok !== undefined ? formatTokenCount(measTok) : undefined
  const selTok = trust && finiteTokens(selectedTokens) ? selectedTokens : undefined
  const pending = trust && measTok !== undefined && selTok !== undefined && measTok !== selTok
  if (pending && sel !== undefined && measLabel !== undefined) {
    parts.push(messages.contextPending.replace('{from}', measLabel).replace('{to}', sel))
  } else if (sel !== undefined) {
    parts.push(sel)
  } else if (measLabel !== undefined) {
    parts.push(measLabel)
  }
  const usedTok = used !== null && typeof used === 'object'
    ? contextPressureUsed(used)
    : (finiteTokens(used) ? used : undefined)
  if (finiteTokens(usedTok)) {
  const usedLabel = formatTokenCount(usedTok)
  const usedPart = messages.contextUsed.replace('{used}', usedLabel)
  parts.push(usedPart)
    let cap = selTok ?? measTok
    if (!finiteTokens(cap) && used !== null && typeof used === 'object') {
      cap = used.contextWindow
    }
    if (finiteTokens(cap)) {
      const pct = (usedTok / cap) * 100
      if (Number.isFinite(pct)) parts.push(`(${Math.round(pct)}%)`)
    }
  }
  return parts.length > 0 ? parts.join(' · ') : messages.headerUnknown
}

/**
 * A directory as a phone-sized chat shows it: the home directory becomes `~`.
 *
 * The full path is what tells one checkout from another, so it is not shortened
 * further than this — a workspace called `default-workspace` exists in more than
 * one place on a machine.
 *
 * @param value - the Session's working directory, when it has one.
 * @param home - the home directory to abbreviate, when it is known.
 * @returns the path to print, or an empty string.
 */
export function shortPath (value, home) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (text === '') return ''
  const root = typeof home === 'string' ? home.trim().replace(/\/+$/, '') : ''
  if (root === '') return text
  if (text === root) return '~'
  if (text.startsWith(`${root}/`)) return `~${text.slice(root.length)}`
  return text
}

/**
 * Whether thinking is on, and at which level.
 *
 * Three states are not the same thing and are not collapsed into one: a model
 * that offers no levels has thinking off by design, a model whose level was
 * never chosen runs at the provider's default (which is on, not off), and a
 * model the catalog does not describe is unknown rather than either of them.
 *
 * @param reasoning - `{ offered, off?, effort, effortName }`, or undefined when unknown.
 * @param messages - the sender's table.
 * @returns one line fragment.
 */
function reasoningText (reasoning, messages) {
  if (reasoning === undefined || reasoning === null) return messages.headerUnknown
  if (reasoning.offered === false) return messages.headerNever
  const level = typeof reasoning.effortName === 'string' && reasoning.effortName !== ''
    ? reasoning.effortName
    : reasoning.effort
  // A level spelled `off` is the provider's own way of saying thinking is
  // turned off, so it reads as the switch rather than as a level called "off".
  if (reasoning.off === true || level === 'off') return messages.headerOff
  if (typeof level === 'string' && level !== '') return `${messages.headerOn} · ${level}`
  return messages.headerDefault
}

/**
 * Whether the provider's fast mode is on.
 *
 * An absent `fast` option means off, so a model that offers the switch and has
 * no stored choice is reported as off rather than unknown; a model whose
 * request parameters carry no `fast` at all cannot be in fast mode.
 *
 * @param fast - `{ offered, on }`, or undefined when unknown.
 * @param messages - the sender's table.
 * @returns one line fragment.
 */
function fastText (fast, messages) {
  if (fast === undefined || fast === null) return messages.headerUnknown
  if (fast.offered === false) return messages.headerNever
  return fast.on === true ? messages.headerOn : messages.headerOff
}

/** Characters GFM would format if they appeared raw in a rich caption. */
const HEADER_MARKDOWN_ESCAPE = /[\\`*_[\]~]/g

/**
 * The folder a header names, rather than the path that leads to it.
 *
 * `shortPath` has already folded the home directory into `~`. The caption keeps
 * only the last segment — `dsh-mobile-access` — because a status line at the top
 * of every message has no room for the path. `/status` still prints the path.
 *
 * @param workspace - shortened working directory, or empty when none is known.
 * @param unknown - the word for a missing directory.
 * @returns the folder name.
 */
function headerWorkspace (workspace, unknown) {
  const text = typeof workspace === 'string' ? workspace.trim().replace(/\/+$/, '') : ''
  if (text === '') return unknown
  const slash = text.lastIndexOf('/')
  const name = slash === -1 ? text : text.slice(slash + 1)
  return name === '' ? unknown : name
}

/**
 * Provider and one model token for the header.
 *
 * The id is the short token a selection is known by (`grok-4.7`). The catalog
 * name is used only when the selection has no id, so the line stays one word.
 *
 * @param model - `{ id, name?, provider? }`, when a selection is known.
 * @param unknown - the word for a missing model.
 * @returns `{ provider?, token }`.
 */
function headerModel (model, unknown) {
  const id = typeof model?.id === 'string' ? model.id.trim() : ''
  const name = typeof model?.name === 'string' ? model.name.trim() : ''
  const provider = typeof model?.provider === 'string' ? model.provider.trim() : ''
  const token = id !== '' ? id : name
  return {
    provider: provider === '' ? undefined : provider,
    token: token === '' ? unknown : token,
  }
}

/**
 * Thinking as one word: the level's own name, or the status when there is no level.
 *
 * A chosen level used to be printed as "on · High". The caption keeps the level
 * alone. Off, unavailable and unknown keep the words the rest of the bot uses.
 *
 * @param reasoning - `{ offered, off?, effort, effortName }`, or undefined when unknown.
 * @param messages - the sender's table.
 * @returns one word.
 */
function headerReasoning (reasoning, messages) {
  if (reasoning === undefined || reasoning === null) return messages.headerUnknown
  if (reasoning.offered === false) return messages.headerNever
  const level = typeof reasoning.effortName === 'string' && reasoning.effortName !== ''
    ? reasoning.effortName
    : reasoning.effort
  if (reasoning.off === true || level === 'off') return messages.headerOff
  if (typeof level === 'string' && level !== '') return level
  return messages.headerDefault
}

/**
 * `fast` when fast mode is on, nothing otherwise.
 *
 * The caption names fast mode only while it is on. Off is the ordinary case, and
 * "not offered" or "unknown" is not a fact about the mirrored message: a model
 * with no such switch would put a word in every header for something it cannot
 * do, and an unreadable switch would caption every message with the reader's
 * ignorance. The status line still spells each of those states out.
 *
 * @param fast - `{ offered, on }`, or undefined when unknown.
 * @param messages - the sender's table.
 * @returns the token, or undefined unless fast mode is on.
 */
function headerFast (fast, messages) {
  if (fast === undefined || fast === null || fast.on !== true) return undefined
  return messages.settingsFastMark
}

/**
 * Keep one caption token from being read as Markdown.
 *
 * @param value - one fact, already a string.
 * @returns the same text with GFM markers escaped.
 */
function escapeHeaderToken (value) {
  return String(value).replace(HEADER_MARKDOWN_ESCAPE, '\\$&')
}

/**
 * The header above a mirrored prompt and above the answer to it.
 *
 * A chat that is not the window cannot see the window's own status bar, so each
 * mirrored message carries the same facts in the same order, as one ordinary
 * line: which kind of message it is, the workspace folder, the provider, the
 * model, the context window, the thinking level, and `fast` when fast mode is
 * on. Nothing is enlarged — no heading, no highlight, no quote — because the
 * line is a caption and the message under it is the text.
 *
 * The two kinds differ by the word and by the colour mark. The platform colours
 * text only through one highlight span and offers no way to pick the colour, so
 * the mark is an emoji: blue for what came in, green for what came out.
 * Anything not known is printed as unknown instead of being guessed. Fast mode
 * is the exception: it is named only while it is on, because off, not offered
 * and unreadable are all states a model may simply not have.
 *
 * Two renderings are returned because a fact may contain a character GFM would
 * format, and the plain-text fallback must not show that escape as a character.
 *
 * @param options.kind - `'prompt'` or `'answer'`.
 * @param options.workspace - the Session's working directory, already shortened.
 * @param options.model - `{ id, name?, provider? }`, when a selection is known.
 * @param options.contextWindow - the window in tokens, when it is known.
 * @param options.reasoning - `{ offered, effort?, effortName? }` as above.
 * @param options.fast - `{ offered, on }` as above.
 * @param messages - the sender's table.
 * @returns `{ markdown, plain }`, both ending without a trailing newline.
 */
export function headerBlock ({ kind, workspace, model, contextWindow, reasoning, fast }, messages) {
  const unknown = messages.headerUnknown
  const directory = headerWorkspace(workspace, unknown)
  const named = headerModel(model, unknown)
  const window = tokenText(contextWindow)
  const thinking = headerReasoning(reasoning, messages)
  const speed = headerFast(fast, messages)
  const head = kind === 'prompt'
    ? `\u{1F535} ${messages.headerPrompt}`
    : `\u{1F7E2} ${messages.headerAnswer}`
  const parts = [head, directory]
  if (named.provider !== undefined) parts.push(named.provider)
  parts.push(named.token)
  parts.push(window === '' ? unknown : window)
  parts.push(thinking)
  if (speed !== undefined) parts.push(speed)
  const plain = parts.join(' • ')
  const markdown = parts
    .map((part, index) => (index === 0 ? part : escapeHeaderToken(part)))
    .join(' • ')
  return { markdown, plain }
}

/**
 * The always-available buttons under the help and start messages.
 *
 * @param messages - the sender's table.
 * @returns `{ text, markup }` for the greeting.
 */
export function renderGreeting ({ hasChat, messages }) {
  const rows = [button(messages.menuNewButton, 'a:new')]
  // Status and stop only mean something once a chat is chosen, so they are not
  // offered before that: pressing them would only answer with a refusal. The
  // order follows the published command menu, so a button and its slash command
  // sit in the same place whether the chat has a chosen Session or not.
  if (hasChat) {
    rows.push(button(messages.menuStopButton, 'a:stop'))
  }
  rows.push(button(messages.menuModelButton, 'a:model'))
  if (hasChat) {
    rows.push(button(messages.menuStatusButton, 'a:status'))
  }
  rows.push(button(messages.menuChatsButton, 'a:chats'))
  rows.push(button(messages.menuArchiveButton, 'a:archive'))
  return {
    text: hasChat ? messages.help : `${messages.startNoChats}\n\n${messages.help}`,
    markup: keyboard(rows),
  }
}

/**
 * The confirmation a `/restart` shows before anything is restarted.
 *
 * One button, and its payload is `x:<menuId>:0`. The letter is unused by the
 * other menus (`a`, `c`, `m`, `r`, `y`, `q`); `d`, `p`, `f`, `g`, `n`, `s`, `k`,
 * `e` and `t` are reserved for other commands and must not be taken here. The
 * runtime stores
 * the menu as `kind: 'restart-confirm'`, and a press whose record is anything
 * else is stale rather than a restart.
 *
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup }`.
 */
export function renderRestartConfirm ({ menuId, messages }) {
  return {
    text: messages.restartAsk,
    markup: keyboard([button(messages.restartYes, `x:${menuId}:0`)]),
  }
}

/**
 * Extra fact lines for `/status` and `/settings`.
 *
 * @param options.facts - values from {@link collectFacts} on the runtime side.
 * @param options.messages - the sender's table.
 * @returns lines without the chat title and running state.
 */
export function renderStatusFacts ({ facts, messages }) {
  const lines = []
  const directory = typeof facts?.workspace === 'string' && facts.workspace !== ''
    ? facts.workspace
    : messages.headerUnknown
  lines.push(`${messages.statusChat}: ${shortTitle(facts?.session?.title, messages)}`)
  lines.push(`${messages.headerWorkspace}: ${directory}`)
  const modelId = facts?.model?.model
  lines.push(`${messages.statusModel}: ${typeof modelId === 'string' && modelId !== '' ? modelId : messages.statusDefaultModel}`)
  const contextLine = typeof facts?.contextStatusLine === 'string' && facts.contextStatusLine !== ''
    ? facts.contextStatusLine
    : messages.headerUnknown
  lines.push(`${messages.statusContext}: ${contextLine}`)
  lines.push(`${messages.statusReasoning}: ${reasoningText(facts?.reasoning, messages)}`)
  lines.push(`${messages.statusFast}: ${fastText(facts?.fast, messages)}`)
  if (facts?.access !== undefined) {
    lines.push(`${messages.statusAccess}: ${facts.access}`)
  }
  if (facts?.agentPreset !== undefined) {
    lines.push(`${messages.statusAgentMode}: ${facts.agentPreset}`)
  }
  if (facts?.agentTeam !== undefined) {
    lines.push(`${messages.teamLabel}: ${facts.agentTeam === true ? messages.headerOn : messages.headerOff}`)
  }
  return lines
}

/**
 * Inline keyboard for `/status` and related menus.
 *
 * @param options.menuId - id when the settings row opens a submenu store.
 * @param options.messages - the sender's table.
 * @param options.offered - which optional rows exist in the settings store.
 * @returns Bot API markup, or undefined when empty.
 */
export function renderSettingsKeyboard ({ menuId, messages, offered = {} }) {
  const rows = []
  rows.push(button(messages.menuSettingsButton, 'a:settings'))
  return keyboard(rows)
}

/**
 * One model line for `/settings`: name, then window, effort and fast when each is known.
 *
 * @param facts - collected values for the bound chat.
 * @param messages - the sender's table.
 * @returns the line, with no label in front of the name.
 */
function settingsModelLine (facts, messages) {
  const named = typeof facts?.modelName === 'string' && facts.modelName !== ''
    ? facts.modelName
    : (typeof facts?.model?.model === 'string' && facts.model.model !== ''
      ? facts.model.model
      : messages.statusDefaultModel)
  const parts = [named]
  const window = typeof facts?.contextTierLabel === 'string' ? facts.contextTierLabel : ''
  if (window !== '' && window !== messages.headerUnknown) parts.push(window)
  const reasoning = facts?.reasoning
  if (reasoning !== undefined && reasoning !== null && reasoning.offered !== false && reasoning.off !== true) {
    const level = typeof reasoning.effortName === 'string' && reasoning.effortName !== ''
      ? reasoning.effortName
      : reasoning.effort
    if (typeof level === 'string' && level !== '' && level !== 'off') parts.push(level)
  }
  if (facts?.fast?.offered === true && facts.fast.on === true) parts.push(messages.settingsFastMark)
  return parts.join(' · ')
}

/**
 * The settings overview and the buttons into its submenus.
 *
 * The text is the short card. `/status` keeps the labelled lines from
 * {@link renderStatusFacts}. The buttons and their order are the shortcuts.
 *
 * @param options.facts - collected values for the bound chat.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @param options.offered - which optional buttons to draw.
 * @returns `{ text, markup }`.
 */
export function renderSettings ({ facts, menuId, messages, offered = {}, contextMenuId }) {
  const lines = [
    messages.settingsTitle,
    '',
    shortTitle(facts?.session?.title, messages),
  ]
  const known = (value) => typeof value === 'string' && value !== '' && value !== messages.headerUnknown
  if (known(facts?.workspace)) lines.push(`${messages.settingsArea}: ${facts.workspace}`)
  const modelLine = settingsModelLine(facts, messages)
  if (modelLine !== '') lines.push(modelLine)
  if (known(facts?.access)) lines.push(facts.access)
  if (known(facts?.agentPreset)) lines.push(facts.agentPreset)
  if (facts?.agentTeam !== undefined) {
    lines.push(`${messages.teamLabel}: ${facts.agentTeam === true ? messages.headerOn : messages.headerOff}`)
  }
  const rows = []
  rows.push(button(messages.settingsModelButton, `s:${menuId}:m`))
  if (offered.context === true && typeof contextMenuId === 'string' && contextMenuId !== '') {
    const tier = typeof facts?.contextTierLabel === 'string' && facts.contextTierLabel !== ''
      ? facts.contextTierLabel
      : messages.headerUnknown
    const label = messages.contextButton.replace('{tier}', tier)
    rows.push(button(label, `k:${contextMenuId}:nav`))
  }
  if (offered.agentPreset === true) {
    const mode = typeof facts?.agentPreset === 'string' && facts.agentPreset !== ''
      ? facts.agentPreset
      : messages.headerUnknown
    rows.push(button(messages.presetButton.replace('{mode}', mode), `s:${menuId}:e`))
  }
  if (offered.access === true) {
    const access = typeof facts?.access === 'string' && facts.access !== ''
      ? facts.access
      : messages.headerUnknown
    rows.push(button(messages.settingsAccessButton.replace('{mode}', access), `s:${menuId}:a`))
  }
  if (offered.team === true) {
    const on = facts?.teamEnabled === true
    rows.push(button(on ? messages.teamButtonOff : messages.teamButtonOn, `t:${menuId}:${on ? '0' : '1'}`))
  }
  rows.push(button(messages.settingsRefresh, `s:${menuId}:r`))
  return { text: lines.join('\n'), markup: rows.length === 0 ? undefined : keyboard(rows) }
}

/**
 * Context window sizes offered for the current model.
 *
 * @param options.tiers - catalog tiers in display order.
 * @param options.selected - selected tier id, when known.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup, tiers }`.
 */
export function renderContextTiersMenu ({
  tiers, selected, fallbackId, explicitTier, fallbackLabelReliable, menuId, messages, usedTokens, modelId,
}) {
  const list = normalizeContextTiers(tiers)
  const model = typeof modelId === 'string' && modelId !== '' ? modelId : messages.headerUnknown
  const lines = [messages.contextTitle.replace('{model}', model), '', messages.contextScope, '']
  const anyTierBelowFill = finiteTokens(usedTokens) && list.some((tier) => {
    const tierTokens = tier.tokens ?? tier.contextWindow
    return finiteTokens(tierTokens) && tierTokens < usedTokens
  })
  if (anyTierBelowFill) {
    lines.push(messages.contextSmallWarn.replace('{used}', formatTokenCount(usedTokens)), '')
  }
  const rows = []
  if (typeof fallbackId === 'string' && fallbackId !== '') {
    const fbRow = list.find((row) => row.id === fallbackId)
    const fbLabel = tierLabelFromTokens(fbRow) ?? fallbackId
    const defaultLabel = formatContextDefaultLabel(messages, fbLabel, fallbackLabelReliable)
    const defaultCurrent = explicitTier === undefined
    lines.splice(3, 0, `· ${defaultLabel}${defaultCurrent ? ` · ${messages.current}` : ''}`, '')
    rows.push(button(
      `${defaultLabel}${defaultCurrent ? ' ✓' : ''}`,
      `k:${menuId}:d`,
    ))
  }
  list.forEach((tier, index) => {
    const id = typeof tier.id === 'string' ? tier.id : ''
    if (id === '' && tier.default !== true) return
    const label = tierLabelFromTokens(tier) ?? id
    const isCurrent = explicitTier === id
    const tierTokens = tier.tokens ?? tier.contextWindow
    const warn = finiteTokens(usedTokens) && finiteTokens(tierTokens) && tierTokens < usedTokens
    const prefix = warn ? '⚠️ ' : ''
    lines.push(`${String(index + 1)}. ${prefix}${label}${isCurrent ? ` · ${messages.current}` : ''}`)
    rows.push(button(`${prefix}${label}${isCurrent ? ' ✓' : ''}`, `k:${menuId}:${String(index)}`))
  })
  lines.push('', messages.contextHint)
  return { text: lines.join('\n'), markup: keyboard(rows), tiers: list }
}

/**
 * Agent mode presets offered for the bound chat.
 *
 * @param options.presets - catalog entries in catalog order.
 * @param options.current - current preset id, when known.
 * @param options.menuId - id of the menu being rendered.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup, presets }`.
 */
export function renderAgentPresetsMenu ({ presets, current, menuId, messages, started = false }) {
  const list = Array.isArray(presets) ? presets : []
  const lines = [messages.presetTitle, '']
  if (started === true) lines.push(messages.presetStartedHint, '')
  const rows = []
  list.forEach((preset, index) => {
    if (preset === null || typeof preset !== 'object') return
    const id = typeof preset.id === 'string' ? preset.id : ''
    if (id === '') return
    const label = typeof preset.name === 'string' && preset.name !== ''
      ? preset.name
      : agentPresetDisplayName(id, messages)
    const isCurrent = current === id
    lines.push(`${String(index + 1)}. ${label}${isCurrent ? ` · ${messages.current}` : ''}`)
    rows.push(button(`${label}${isCurrent ? ' ✓' : ''}`, `e:${menuId}:${String(index)}`))
  })
  lines.push('', messages.presetHint)
  return { text: lines.join('\n'), markup: keyboard(rows), presets: list }
}

/**
 * What `/status` prints.
 *
 * @param options.session - the bound Session summary, when there is one.
 * @param options.state - `SessionState` from the controller, when it answered.
 * @param options.model - the selection in effect, when known.
 * @param options.workspace - the Session directory, already shortened for display.
 * @param options.facts - optional extra facts for the extended block.
 * @param options.messages - the sender's table.
 * @returns one message text, or `{ text, markup }` when a keyboard is requested.
 */
export function renderStatus ({ session, state, model, workspace, facts, messages, keyboard: withKeyboard = false, menuId, offered }) {
  if (session === undefined) return messages.startNoChats
  const mergedFacts = facts ?? {
    session,
    workspace,
    model,
  }
  const lines = renderStatusFacts({ facts: mergedFacts, messages })
  if (state === undefined) {
    lines.push(messages.statusUnknown)
  } else {
    lines.push(state.running === true ? messages.statusRunning : messages.statusIdle)
    const queued = Array.isArray(state.queue) ? state.queue.length : 0
    if (queued > 0) lines.push(`${messages.statusQueued}: ${String(queued)}`)
  }
  const text = lines.join('\n')
  if (withKeyboard !== true) return text
  return {
    text,
    markup: renderSettingsKeyboard({ menuId, messages, offered }),
  }
}

/**
 * Describe one user message for a chat that did not send it.
 *
 * The echo exists so the operator can see, on a phone, what was typed into DSH
 * from anywhere else. Only prose is quoted; an attachment is named because the
 * chat cannot show the file itself, and the wording says which kind it was. A
 * message with neither prose nor a named attachment returns an empty string,
 * which the caller reads as "nothing worth saying".
 *
 * `kind: 'user'` covers more than a person typing: injected context, goal
 * continuation rounds and plan-mode notes are user-role messages too. Those are
 * filtered out by the caller, which alone can see the message source; this
 * function describes whatever it is handed.
 *
 * @param message - a `user/message` payload, or anything shaped like it.
 * @param messages - the chat's table of strings.
 * @returns the body to send, or an empty string when there is nothing to echo.
 */
export function userEchoText (message, messages) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  const parts = []
  const notes = []
  for (const part of content) {
    if (part === null || typeof part !== 'object') continue
    if (part.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '') {
      parts.push(part.text)
      continue
    }
    // A file block names its bytes and a display name, and nothing else: there is
    // no MIME type here, so the note names the file rather than pretending to
    // know what it is.
    if (part.type === 'file') {
      const name = typeof part.attachment?.name === 'string' ? part.attachment.name : ''
      notes.push(name === '' ? `${messages.echoFile} ?` : `${messages.echoFile} ${name}`)
      continue
    }
    if (part.type === 'image') {
      const name = typeof part.attachment?.name === 'string' ? part.attachment.name : ''
      notes.push(name === '' ? messages.echoImage : `${messages.echoImage} ${name}`)
    }
  }
  const text = parts.join('\n\n')
  if (text === '' && notes.length === 0) return ''
  const head = `${messages.echoUser}\n`
  if (notes.length === 0) return head + text
  if (text === '') return head + notes.join('\n')
  return head + text + '\n\n' + notes.join('\n')
}

/**
 * The text of one assistant message, however its parts are shaped.
 *
 * A message carries a list of parts and only some of them are prose: reasoning
 * and tool traffic must not be forwarded to a chat that asked a question. The
 * walk is tolerant on purpose — the part types are the Session's own, and a
 * type this bot has never seen must be skipped rather than crash a turn.
 *
 * @param message - an `assistant/message` payload, or anything shaped like it.
 * @returns the prose, joined without a separator between adjacent parts.
 */
export function assistantText (message) {
  const content = message?.content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const part of content) {
    if (part === null || typeof part !== 'object') continue
    if (typeof part.text === 'string' && (part.type === 'text' || part.type === 'output_text')) parts.push(part.text)
  }
  return parts.join('')
}

/**
 * Prose out of one live stream chunk.
 *
 * The stream frames carry provider-shaped chunks, so the text is found wherever
 * it sits in the delta instead of at one fixed path. Anything that looks like
 * reasoning or a tool call is skipped: this text is shown in a chat.
 *
 * @param value - a `SessionAssistantStreamFrame` or its `chunk` payload.
 * @returns the text of this frame, or an empty string.
 */
export function chunkText (value) {
  const found = []
  const visit = (node, depth) => {
    if (depth > 6 || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1)
      return
    }
    // A reasoning or tool part is a different kind of delta; forwarding it would
    // show the user the model's private scratchpad.
    if (node.type === 'reasoning' || node.type === 'tool-call' || node.type === 'tool_call' || node.type === 'thinking') return
    if (typeof node.text === 'string') {
      found.push(node.text)
      return
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'reasoning' || key === 'reasoning_content' || key === 'tool_calls') continue
      visit(child, depth + 1)
    }
  }
  visit(value, 0)
  return found.join('')
}

/**
 * Reasoning out of one live stream chunk.
 *
 * The mirror image of {@link chunkText}: exactly the deltas the answer skips are
 * what the thinking bubble shows, because the user asked to see the process as
 * it happens rather than as a footnote at the end.
 *
 * @param value - a `SessionAssistantStreamFrame` or its `chunk` payload.
 * @returns the reasoning text of this frame, or an empty string.
 */
export function chunkReasoning (value) {
  const found = []
  const visit = (node, depth, inReasoning) => {
    if (depth > 6 || node === null || typeof node !== 'object') return
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1, inReasoning)
      return
    }
    const reasoning = inReasoning
      || node.type === 'reasoning'
      || node.type === 'reasoning-delta'
      || node.type === 'thinking'
    if (reasoning && typeof node.text === 'string') {
      found.push(node.text)
      return
    }
    if (typeof node.reasoning === 'string') {
      found.push(node.reasoning)
      return
    }
    for (const [key, child] of Object.entries(node)) {
      if (key === 'reasoning_content' && typeof child === 'string') {
        found.push(child)
        continue
      }
      visit(child, depth + 1, reasoning || key === 'reasoning')
    }
  }
  visit(value, 0, false)
  return found.join('')
}

/**
 * What one `assistant-stream` frame asks the chat to show.
 *
 * Kept here rather than in the runtime so the frame shapes are decided in one
 * place: a `start` frame opens the bubbles, `chunk` fills them, and `end` says
 * whether the answer was committed or abandoned.
 *
 * @param frame - `AssistantStreamFrame`.
 * @returns `{ kind, text, reasoning, committed }`, all strings possibly empty.
 */
export function describeStreamFrame (frame) {
  const kind = typeof frame?.type === 'string' ? frame.type : ''
  if (kind === 'start') return { kind, text: '', reasoning: '', committed: undefined }
  if (kind === 'end') {
    // The terminal frame reports an `outcome`, not a reason: `committed` means the
    // log holds the same content as a message, `abandoned` means the attempt was
    // dropped and its text must not be forwarded as the answer.
    const outcome = typeof frame.outcome?.kind === 'string' ? frame.outcome.kind : ''
    return { kind, text: '', reasoning: '', committed: outcome === 'committed' }
  }
  const chunk = frame?.chunk ?? frame
  return { kind: 'chunk', text: chunkText(chunk), reasoning: chunkReasoning(chunk), committed: undefined }
}

/**
 * The keyboard answer for one approval request.
 *
 * Only one-shot outcomes are offered: the durable "always allow" answer is a
 * policy decision the mobile card makes, and a chat message cannot show the
 * scope it would apply to.
 *
 * @param options.requestId - short id the runtime keeps for this prompt.
 * @param options.chatName - the Session the request came from, when it is not
 * the chat's own; the chat then says which conversation it is being asked about.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup }`.
 */
export function renderApproval ({ requestId, toolName, reason, displayReason, chatName, messages }) {
  const lines = [messages.approvalTitle]
  if (typeof chatName === 'string' && chatName !== '') lines.push(`${messages.statusChat}: ${chatName}`)
  if (typeof toolName === 'string' && toolName !== '') lines.push(`${messages.approvalTool}: ${toolName}`)
  const detail = typeof displayReason === 'string' && displayReason !== ''
    ? displayReason
    : typeof reason === 'string' && reason !== '' ? reason : ''
  if (detail !== '') lines.push('', detail)
  const rows = [
    button(messages.approvalAllow, `y:${requestId}:a`),
    button(messages.approvalReject, `y:${requestId}:r`),
  ]
  return { text: lines.join('\n'), markup: keyboard(rows) }
}

/**
 * One user question, as a message with one button per option.
 *
 * A question that allows several answers cannot be expressed by inline buttons
 * alone, so the text names that and the runtime accepts a typed reply: a bot
 * that silently dropped multi-select questions would lose the answer.
 *
 * @param options.requestId - short id the runtime keeps for this prompt.
 * @param options.question - one `AskUserQuestionItem`.
 * @param options.index - position in the request, for the payload.
 * @param options.chatName - the Session the request came from, when it is not
 * the chat's own; see {@link renderApproval}.
 * @param options.messages - the sender's table.
 * @returns `{ text, markup }`, with no markup for a free-form question.
 */
export function renderQuestion ({ requestId, question, index, chatName, messages }) {
  const head = typeof question?.header === 'string' && question.header !== '' ? question.header : messages.questionsTitle
  const lines = [head]
  if (typeof chatName === 'string' && chatName !== '') lines.push(`${messages.statusChat}: ${chatName}`)
  lines.push('', typeof question?.question === 'string' ? question.question : '')
  if (typeof question?.detail === 'string' && question.detail !== '') lines.push('', question.detail)
  const options = Array.isArray(question?.options) ? question.options : []
  const rows = []
  options.forEach((option, at) => {
    if (typeof option?.label !== 'string' || option.label === '') return
    rows.push(button(option.label, `q:${requestId}:${String(index)}:${String(at)}`))
  })
  if (question?.multiSelect === true) lines.push('', messages.questionCustom)
  return { text: lines.join('\n'), markup: keyboard(rows) }
}

/**
 * Parse the Settings textarea of allowed Telegram accounts.
 *
 * One account per line, blanks and `#` comments ignored, so an operator can keep
 * a note beside an id. Anything that is not a positive integer is reported
 * rather than dropped: a silently ignored id looks like a working allowlist.
 *
 * @param text - textarea contents.
 * @returns `{ ids, invalid }`, ids deduplicated and in the order typed.
 */
export function parseAllowlist (text) {
  const ids = []
  const invalid = []
  const seen = new Set()
  for (const raw of String(text ?? '').split(/[\n,]/)) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const digits = line.startsWith('@') ? '' : line
    if (!/^\d+$/.test(digits) || digits === '0') {
      invalid.push(line)
      continue
    }
    if (seen.has(digits)) continue
    seen.add(digits)
    ids.push(digits)
  }
  return { ids, invalid }
}

/**
 * Whether a Telegram user id may talk to this bot.
 *
 * An empty allowlist admits nobody: the bot is owner-only by design, and a
 * missing list must not turn into "everyone" the first time the token is pasted.
 *
 * @param userId - `from.id` of the sender.
 * @param allowed - ids from the allowlist setting.
 * @returns true only for an exact match.
 */
export function isAllowedUser (userId, allowed) {
  const id = String(userId ?? '')
  if (id === '') return false
  return Array.isArray(allowed) && allowed.some((entry) => String(entry) === id)
}

/**
 * Why a turn ended, in the sender's words.
 *
 * @param reason - `TurnEndReason`.
 * @param messages - the sender's table.
 * @returns a line worth sending, or an empty string for a normal finish.
 */
export function turnEndNote (reason, messages) {
  if (reason === undefined || reason === null) return ''
  const kind = typeof reason === 'object' && typeof reason.kind === 'string' ? reason.kind : ''
  if (kind === 'completed') return ''
  if (kind === 'aborted') return messages.cancelled
  if (kind === 'interrupted') return messages.interrupted
  if (kind === 'error') {
    const failure = reason.error
    const detail = typeof failure?.message === 'string' ? failure.message : ''
    return detail === '' ? messages.failedTurn : `${messages.failedTurn}: ${detail}`
  }
  if (kind === 'max-tokens') return messages.failedTurn
  if (kind === 'blocked') return messages.failedTurn
  return ''
}

/**
 * A bounded, per-chat store of rendered menus.
 *
 * Buttons stay live for as long as the platform keeps the message, which is
 * days, so the list behind them has to survive a while and still be capped: the
 * oldest menu of a chat is dropped when a newer one arrives.
 */
export class MenuStore {
  constructor ({ ttlMs = MENU_TTL_MS, cap = MENU_CAP, now = () => Date.now() } = {}) {
    this.ttlMs = ttlMs
    this.cap = cap
    this.now = now
    this.byId = new Map()
    this.counter = 0
  }

  /**
   * Remember one menu and return the id its buttons carry.
   *
   * @param chatId - chat the menu was sent to, so one chat cannot press another's buttons.
   * @param value - whatever the buttons index into.
   * @returns the short menu id.
   */
  put (chatId, value) {
    this.counter += 1
    const id = `${String(chatId)}.${this.counter.toString(36)}`
    this.byId.set(id, { chatId, value, at: this.now() })
    this.sweep(chatId)
    return id
  }

  /**
   * Read one menu back.
   *
   * @param id - menu id from a callback payload.
   * @param chatId - chat that pressed the button.
   * @returns the value, or undefined when the menu is gone or belongs elsewhere.
   */
  get (id, chatId) {
    const entry = this.byId.get(id)
    if (entry === undefined) return undefined
    if (this.now() - entry.at > this.ttlMs) {
      this.byId.delete(id)
      return undefined
    }
    if (entry.chatId !== chatId) return undefined
    return entry.value
  }

  /**
   * Read one menu and forget it.
   *
   * `get` leaves the record, which is what a list wants: the same menu is
   * pressed again to pick a different row. A confirmation must not stay
   * pressable, and the forget has to happen before the caller awaits anything,
   * because the next update is handled only after the first await.
   *
   * @param id - menu id from a callback payload.
   * @param chatId - chat that pressed the button.
   * @returns the value, or undefined when the menu is gone or belongs elsewhere.
   */
  take (id, chatId) {
    const value = this.get(id, chatId)
    if (value !== undefined) this.byId.delete(id)
    return value
  }

  /**
   * `offered` from the newest live settings menu in one chat.
   *
   * @param chatId - chat being edited in place.
   * @returns the flags stored with that message, or undefined.
   */
  latestSettingsOffered (chatId) {
    let best
    const at = this.now()
    for (const entry of this.byId.values()) {
      if (entry.chatId !== chatId || entry.value?.kind !== 'settings') continue
      if (at - entry.at > this.ttlMs) continue
      if (best === undefined || entry.at > best.at) best = entry
    }
    const offered = best?.value?.offered
    return offered !== undefined && typeof offered === 'object' ? { ...offered } : undefined
  }

  /** Drop expired menus, then the oldest ones above the cap, for one chat. */
  sweep (chatId) {
    const at = this.now()
    for (const [id, entry] of this.byId) {
      if (at - entry.at > this.ttlMs) this.byId.delete(id)
    }
    const mine = [...this.byId.entries()].filter(([, entry]) => entry.chatId === chatId)
    while (mine.length > this.cap) {
      const oldest = mine.shift()
      if (oldest !== undefined) this.byId.delete(oldest[0])
    }
  }
}
