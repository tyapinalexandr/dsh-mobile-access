/**
 * Telegram Bot API: the one place that knows how to talk to it.
 *
 * The plugin ships no Telegram library, so this module is the whole client:
 * request shaping, the `ok` envelope, `429` back-off and the file/URL naming
 * rules of the Bot API. Everything else — which chats to answer, how a turn is
 * rendered — is decided by `bot.js` from data, so the rules there can be read
 * without a network.
 *
 * The token is a secret and never appears in a message this module returns: an
 * error carries the Bot API `description`, which the platform writes itself.
 */

/** Origin of the cloud Bot API; a self-hosted server would replace this one value. */
export const BOT_API_ORIGIN = 'https://api.telegram.org'

/** Longest text one `sendMessage` or `editMessageText` accepts, after entity parsing. */
export const MAX_MESSAGE_LENGTH = 4096

/** Longest `callback_data` a button may carry, in bytes. */
export const MAX_CALLBACK_BYTES = 64

/**
 * Longest body one rich message accepts, in UTF-8 characters.
 *
 * This is the single number that makes rich messages worth the extra method:
 * an answer that would be cut into eight plain messages fits one rich one.
 */
export const MAX_RICH_MESSAGE_LENGTH = 32768

/**
 * Header Telegram attaches to a webhook delivery.
 *
 * The secret in it is the only thing that proves a request comes from Telegram:
 * the route answers anonymously, because the Bot API has no cookie to send.
 */
export const WEBHOOK_SECRET_HEADER = 'x-telegram-bot-api-secret-token'

/**
 * The `reply_markup` fragment of a Bot API call, or nothing.
 *
 * The Bot API refuses a JSON `null` here ("object expected as reply markup"),
 * so dropping a keyboard is spelled as an empty inline keyboard — the one
 * value it reads as "no buttons". `undefined` means "leave the message's
 * buttons alone" and is sent as no field at all.
 */
function markupParam (replyMarkup) {
  if (replyMarkup === undefined) return {}
  return { reply_markup: replyMarkup === null ? { inline_keyboard: [] } : replyMarkup }
}

/** Default HTTP budget for one ordinary method call. */
const DEFAULT_TIMEOUT_MS = 15_000

/** Budget for a file download, which is a body transfer rather than a call. */
const DOWNLOAD_TIMEOUT_MS = 60_000

/** What a bot may download: the cloud Bot API caps bot downloads at 20 MB. */
export const MAX_DOWNLOAD_BYTES = 20 * 1024 * 1024

/** Telegram's own `Update` object, as far as this plugin reads it. */
const TOKEN_PATTERN = /^[\x21-\x7e]+$/

/**
 * Accept a pasted token or reject it with a reason.
 *
 * The Bot API documents the token as a numeric prefix, a colon and an opaque
 * suffix, and says nothing about their lengths, so this checks the two things
 * a paste can break — a lost colon and stray whitespace — instead of a shape
 * the platform is free to change.
 *
 * @param value - whatever was typed into the Settings field.
 * @returns `{ ok: true, token }` with the trimmed token, or `{ ok: false, problem }`.
 */
export function normaliseBotToken (value) {
  if (typeof value !== 'string') return { ok: false, problem: 'The token is missing.' }
  const token = value.trim()
  if (token === '') return { ok: false, problem: 'The token is empty.' }
  // A token never contains whitespace: a line break or a space is what a copy
  // out of the BotFather message picks up when it spans two lines.
  if (/\s/.test(token)) return { ok: false, problem: 'The token contains a space or a line break; paste it as one word.' }
  if (!TOKEN_PATTERN.test(token)) return { ok: false, problem: 'The token contains characters the Bot API never uses.' }
  const colon = token.indexOf(':')
  if (colon <= 0 || colon === token.length - 1) {
    return { ok: false, problem: 'A bot token looks like 123456789:AA…- and this one has no single colon with both parts.' }
  }
  if (token.indexOf(':', colon + 1) !== -1) return { ok: false, problem: 'A bot token has exactly one colon.' }
  if (!/^\d+$/.test(token.slice(0, colon))) {
    return { ok: false, problem: 'The part before the colon is the bot id, which is a number.' }
  }
  return { ok: true, token }
}

/**
 * A preview of a stored token, for the form that cannot read it back.
 *
 * The prefix is the bot id, which the Bot API shows in every bot link, so it is
 * not a secret; the suffix is. The tail is kept short enough that the preview
 * cannot be used as a token on its own.
 *
 * @param token - the token to describe.
 * @returns text safe to render, or an empty string for a value that is not a token.
 */
export function maskBotToken (token) {
  const parsed = normaliseBotToken(token)
  if (!parsed.ok) return ''
  const colon = parsed.token.indexOf(':')
  const id = parsed.token.slice(0, colon)
  const secret = parsed.token.slice(colon + 1)
  const tail = secret.length > 4 ? secret.slice(-4) : ''
  return `${id}:••••${tail}`
}

/**
 * Build the URL of one Bot API method.
 *
 * The token is part of the path, exactly as the platform defines it, so this
 * URL is never logged or reported to a browser.
 *
 * @param token - bot token.
 * @param method - method name, such as `getMe`.
 * @returns the absolute URL.
 */
export function botApiUrl (token, method) {
  return `${BOT_API_ORIGIN}/bot${token}/${method}`
}

/**
 * Call one Bot API method.
 *
 * The envelope is turned into a tagged result rather than an exception: every
 * caller here is a loop that has to decide between retrying, reporting and
 * giving up, and a thrown value would make that decision look like a bug.
 *
 * @param options.token - bot token.
 * @param options.method - Bot API method name.
 * @param options.params - JSON body; omitted for methods that take none.
 * @param options.timeoutMs - HTTP budget, default 15 s.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, result }`, or `{ ok: false, code, description, retryAfter }`.
 */
export async function callBotApi ({ token, method, params, timeoutMs, signal, fetchImpl }) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const budget = timeoutMs ?? DEFAULT_TIMEOUT_MS
  // The caller's cancellation and the request budget are both reasons to give
  // up; one signal has to carry either.
  const timeout = AbortSignal.timeout(budget)
  const composed = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  let response
  try {
    response = await doFetch(botApiUrl(token, method), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(params ?? {}),
      signal: composed,
    })
  } catch (cause) {
    if (signal?.aborted === true) return { ok: false, code: 'aborted', description: 'the request was cancelled' }
    return { ok: false, code: 'network', description: transportProblem(cause, token) }
  }
  let payload
  try {
    payload = await response.json()
  } catch {
    return { ok: false, code: 'malformed', description: `HTTP ${String(response.status)} with no JSON body` }
  }
  if (payload !== null && typeof payload === 'object' && payload.ok === true) {
    return { ok: true, result: payload.result }
  }
  const description = typeof payload?.description === 'string' ? payload.description : `HTTP ${String(response.status)}`
  const errorCode = Number(payload?.error_code ?? response.status)
  const retryAfter = Number(payload?.parameters?.retry_after)
  // An edit that changes nothing is the platform's way of saying the message is
  // already right. It gets a code of its own so a caller can tell it apart from
  // a refusal that lost a message.
  const unchanged = description.toLowerCase().includes('message is not modified')
  return {
    ok: false,
    code: unchanged
      ? 'not-modified'
      : retryAfter > 0 ? 'rate-limited' : errorCode === 401 || errorCode === 404 ? 'unauthorized' : 'failed',
    status: errorCode,
    description,
    ...(retryAfter > 0 ? { retryAfter } : {}),
  }
}

/**
 * Identify the bot behind a token.
 *
 * `getMe` is the Bot API's own token check: it costs one request, changes
 * nothing visible, and answers with the bot identity the Settings form can
 * show so the operator sees which bot was saved.
 *
 * @param token - token to verify.
 * @param options.timeoutMs - HTTP budget.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, bot: { id, username, name } }` or `{ ok: false, code, description }`.
 */
export async function readBotIdentity (token, options = {}) {
  const answer = await callBotApi({ token, method: 'getMe', timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS, fetchImpl: options.fetchImpl })
  if (!answer.ok) return answer
  const bot = answer.result
  if (bot === null || typeof bot !== 'object' || bot.is_bot !== true) {
    return { ok: false, code: 'malformed', description: 'getMe did not answer with a bot' }
  }
  const id = Number(bot.id)
  const rawUsername = typeof bot.username === 'string' ? bot.username.trim() : ''
  return {
    ok: true,
    bot: {
      id: Number.isFinite(id) ? id : undefined,
      username: rawUsername === '' ? undefined : rawUsername,
      name: typeof bot.first_name === 'string' ? bot.first_name : undefined,
    },
  }
}

/**
 * Point the bot at this Host's webhook receiver.
 *
 * The secret is generated here and sent twice: to Telegram, which returns it in
 * a header on every delivery, and to the receiver, which compares. Without it
 * the route would answer any POST, because the Bot API carries no cookie and the
 * receiver has to be reachable anonymously.
 *
 * @param options.token - bot token.
 * @param options.url - public HTTPS URL of the receiver.
 * @param options.secretToken - 1–256 characters of `A-Za-z0-9_-`.
 * @param options.allowedUpdates - update kinds the bot acts on.
 * @param options.dropPendingUpdates - discard updates queued before this call.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function setWebhook ({ token, url, secretToken, allowedUpdates, dropPendingUpdates = false, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'setWebhook',
    params: {
      url,
      secret_token: secretToken,
      allowed_updates: allowedUpdates,
      drop_pending_updates: dropPendingUpdates,
      // One connection: the receiver is a single Host behind a funnel, and a
      // wider pool buys nothing but more concurrent edits of one message.
      max_connections: 1,
    },
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * What Telegram currently believes about this bot's webhook.
 *
 * Read for diagnostics only: `pending_update_count` and `last_error_message`
 * are how a bot that answers nothing explains itself.
 *
 * @param options.token - bot token.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, info }` or the tagged failure.
 */
export async function getWebhookInfo ({ token, fetchImpl }) {
  const answer = await callBotApi({ token, method: 'getWebhookInfo', fetchImpl })
  if (!answer.ok) return answer
  const info = answer.result
  if (info === null || typeof info !== 'object') {
    return { ok: false, code: 'malformed', description: 'getWebhookInfo did not answer with an object' }
  }
  return {
    ok: true,
    info: {
      url: typeof info.url === 'string' ? info.url : '',
      pending: Number(info.pending_update_count) || 0,
      lastError: typeof info.last_error_message === 'string' ? info.last_error_message : undefined,
      lastErrorAt: Number(info.last_error_date) || undefined,
    },
  }
}

/**
 * Send one rich message from Markdown.
 *
 * The Markdown mode of the platform is GFM-shaped, so a model answer passes
 * through without escaping: tables, code fences and headings arrive as such.
 * Media may only be a separate block, so an answer that embeds an image is sent
 * as plain text instead — the caller decides that, this function does not.
 *
 * @param options.token - bot token.
 * @param options.chatId - target chat.
 * @param options.markdown - rich message body, within {@link MAX_RICH_MESSAGE_LENGTH}.
 * @param options.replyMarkup - inline keyboard, when the message carries buttons.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, messageId }`, or the tagged failure.
 */
export async function sendRichMessage ({ token, chatId, markdown, replyMarkup, signal, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'sendRichMessage',
    params: {
      chat_id: chatId,
      rich_message: { markdown: clipRich(markdown) },
      ...markupParam(replyMarkup),
    },
    signal,
    fetchImpl,
  })
  if (!answer.ok) return answer
  const messageId = Number(answer.result?.message_id)
  return { ok: true, messageId: Number.isFinite(messageId) ? messageId : undefined }
}

/**
 * Stream a partial rich message while the answer is still being produced.
 *
 * A draft is ephemeral — the platform drops it about thirty seconds after the
 * last update — so every chunk is a fresh call, and the finished answer must be
 * sent again with {@link sendRichMessage} to persist. `draft_id` is non-zero by
 * contract and identifies the bubble that gets replaced in place.
 *
 * @param options.token - bot token.
 * @param options.chatId - target chat.
 * @param options.draftId - non-zero identifier of the growing bubble.
 * @param options.markdown - content so far.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function sendRichMessageDraft ({ token, chatId, draftId, markdown, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'sendRichMessageDraft',
    params: { chat_id: chatId, draft_id: draftId, rich_message: { markdown: clipRich(markdown) } },
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Stream a partial plain-text message.
 *
 * Used for the thinking bubble, which the user asked to see as its own message:
 * an empty text is documented to render as a placeholder, so the bubble appears
 * the moment a turn starts and is filled in as reasoning arrives.
 *
 * @param options.token - bot token.
 * @param options.chatId - target chat.
 * @param options.draftId - non-zero identifier of the growing bubble.
 * @param options.text - reasoning so far.
 * @param options.canStop - whether the client offers a stop button for this draft.
 * @param options.keepOnStop - keep the draft visible after it is stopped.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function sendMessageDraft ({ token, chatId, draftId, text, canStop, keepOnStop, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'sendMessageDraft',
    params: {
      chat_id: chatId,
      draft_id: draftId,
      text: clipMessage(text),
      ...(canStop === undefined ? {} : { can_stop: canStop }),
      ...(keepOnStop === undefined ? {} : { keep_on_stop: keepOnStop }),
    },
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Send one text message.
 *
 * @param options.token - bot token.
 * @param options.chatId - target chat.
 * @param options.text - message text, already within the platform limit.
 * @param options.replyMarkup - inline keyboard, when the message carries buttons.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, messageId }`, or the tagged failure.
 */
export async function sendMessage ({ token, chatId, text, replyMarkup, disablePreview = true, signal, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'sendMessage',
    params: {
      chat_id: chatId,
      text: clipMessage(text),
      // Plain text on purpose: the model's answer is not Telegram markup, and
      // escaping it as MarkdownV2 would mangle code and punctuation.
      link_preview_options: { is_disabled: disablePreview },
      ...markupParam(replyMarkup),
    },
    signal,
    fetchImpl,
  })
  if (!answer.ok) return answer
  const messageId = Number(answer.result?.message_id)
  return { ok: true, messageId: Number.isFinite(messageId) ? messageId : undefined }
}

/**
 * Delete one message this bot sent.
 *
 * A message older than 48 hours, or any other refusal, comes back as a tagged
 * failure. The caller decides whether to leave a short line in its place.
 *
 * @param options.token - bot token.
 * @param options.chatId - chat holding the message.
 * @param options.messageId - message to delete.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function deleteMessage ({ token, chatId, messageId, signal, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'deleteMessage',
    params: { chat_id: chatId, message_id: messageId },
    signal,
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Replace the text of a message this bot sent.
 *
 * Telegram refuses an edit whose text did not change, so the caller compares
 * before asking; this function only reports what happened.
 *
 * @param options.token - bot token.
 * @param options.chatId - chat holding the message.
 * @param options.messageId - message to edit.
 * @param options.text - replacement text.
 * @param options.replyMarkup - replacement keyboard, or `null` to keep the current one.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function editMessageText ({ token, chatId, messageId, text, replyMarkup, signal, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'editMessageText',
    params: {
      chat_id: chatId,
      message_id: messageId,
      text: clipMessage(text),
      link_preview_options: { is_disabled: true },
      ...markupParam(replyMarkup),
    },
    signal,
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Retire the spinner on a pressed inline button.
 *
 * The platform keeps showing progress on the button until this answers, even
 * when the press needs no visible reply, so every callback path calls it.
 *
 * @param options.token - bot token.
 * @param options.callbackId - `callback_query.id` of the press.
 * @param options.text - short note to show, when one is useful.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function answerCallbackQuery ({ token, callbackId, text, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'answerCallbackQuery',
    params: {
      callback_query_id: callbackId,
      ...(typeof text === 'string' && text !== '' ? { text } : {}),
    },
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Show "typing…" in a chat for the few seconds the platform allows.
 *
 * The status expires by itself, which is why the caller refreshes it on a
 * timer instead of clearing it.
 *
 * @param options.token - bot token.
 * @param options.chatId - target chat.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function sendChatAction ({ token, chatId, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'sendChatAction',
    params: { chat_id: chatId, action: 'typing' },
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Publish the command list the client shows when the chat is opened.
 *
 * @param options.token - bot token.
 * The same chat menu can be published once per language, and each client is
 * shown the list matching its own setting; a publish without `languageCode` is
 * the fallback for every locale that has none of its own.
 *
 * @param options.commands - `{ command, description }` pairs.
 * @param options.languageCode - the locale this list is for, when it is not the fallback.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function setMyCommands ({ token, commands, languageCode, fetchImpl }) {
  const params = { commands }
  // The wire spelling is `language_code`; Telegram ignores an unknown field
  // rather than refusing it, so a camelCase name silently publishes the list
  // into the fallback slot and leaves the per-language one untouched.
  if (typeof languageCode === 'string' && languageCode !== '') params.language_code = languageCode
  const answer = await callBotApi({ token, method: 'setMyCommands', params, fetchImpl })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * The button next to the chat's input field: the bot's command list.
 *
 * It is the only thing the Bot API can put there, and `commands` is the whole of
 * what it can say — it opens the list published by `setMyCommands`, which is
 * where this bot's commands live. A Web App button is the other value the API
 * accepts, and it would spend the one affordance the chat has on a page that
 * Telegram already links from the bot's profile.
 */
export const COMMAND_MENU_BUTTON = Object.freeze({ type: 'commands' })

/**
 * Write one chat's menu button, or the value every chat inherits.
 *
 * The button lives in the chat's own chrome, and a chat that once received a
 * value of its own keeps it: writing the inherited value reports success either
 * way, so a chat can only be found out by {@link getChatMenuButton}.
 *
 * @param options.token - bot token.
 * @param options.button - a Bot API `MenuButton`; `{ type: 'default' }` restores the platform one.
 * @param options.chatId - one chat to write; omit for the value chats inherit.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function setChatMenuButton ({ token, button = COMMAND_MENU_BUTTON, chatId, fetchImpl }) {
  const params = { menu_button: button }
  // Without `chat_id` this sets the value a chat inherits only while it has no
  // override of its own, so a chat that was set once keeps that override forever.
  if (chatId !== undefined && String(chatId) !== '') params.chat_id = chatId
  const answer = await callBotApi({ token, method: 'setChatMenuButton', params, fetchImpl })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * What one chat's menu button currently is.
 *
 * It is read rather than assumed because `setChatMenuButton` without a `chat_id`
 * only sets the inherited value: a chat that once had a button of its own keeps
 * it, and nothing in a successful set call says so.
 *
 * @param options.token - bot token.
 * @param options.chatId - the chat to read.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, button }` or the tagged failure.
 */
export async function getChatMenuButton ({ token, chatId, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'getChatMenuButton',
    params: chatId === undefined ? {} : { chat_id: chatId },
    fetchImpl,
  })
  if (!answer.ok) return answer
  const button = answer.result
  if (button === null || typeof button !== 'object') {
    return { ok: false, code: 'malformed', description: 'getChatMenuButton did not answer with an object' }
  }
  return { ok: true, button }
}

/**
 * Drop a webhook so long polling is allowed again.
 *
 * The platform refuses `getUpdates` while a webhook is set, and a token reused
 * from another host often still has one. Pending updates are kept: they are
 * the messages the operator already sent.
 *
 * @param options.token - bot token.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function deleteWebhook ({ token, fetchImpl }) {
  const answer = await callBotApi({ token, method: 'deleteWebhook', params: { drop_pending_updates: false }, fetchImpl })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Replace the body of a message this bot sent, as rich Markdown.
 *
 * Kept apart from {@link editMessageText} because the two take different fields:
 * the platform accepts `text` or `rich_message`, never both, and it refuses an
 * edit whose content did not change, so the caller compares before asking.
 *
 * @param options.token - bot token.
 * @param options.chatId - chat holding the message.
 * @param options.messageId - message to edit.
 * @param options.markdown - replacement rich body.
 * @param options.replyMarkup - replacement keyboard, or `null` to drop it.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true }` or the tagged failure.
 */
export async function editMessageRichMarkdown ({ token, chatId, messageId, markdown, replyMarkup, signal, fetchImpl }) {
  const answer = await callBotApi({
    token,
    method: 'editMessageText',
    params: {
      chat_id: chatId,
      message_id: messageId,
      rich_message: { markdown: clipRich(markdown) },
      ...markupParam(replyMarkup),
    },
    signal,
    fetchImpl,
  })
  if (!answer.ok) return answer
  return { ok: true }
}

/**
 * Resolve a `file_id` into the path the file is served under.
 *
 * @param options.token - bot token.
 * @param options.fileId - `file_id` from an incoming photo or document.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, fileId, size, path }` or the tagged failure.
 */
export async function getFile ({ token, fileId, fetchImpl }) {
  const answer = await callBotApi({ token, method: 'getFile', params: { file_id: fileId }, fetchImpl })
  if (!answer.ok) return answer
  const file = answer.result
  const path = typeof file?.file_path === 'string' ? file.file_path : ''
  if (path === '') return { ok: false, code: 'malformed', description: 'getFile did not answer with a file_path' }
  const size = Number(file.file_size)
  return { ok: true, fileId, path, size: Number.isFinite(size) && size > 0 ? size : undefined }
}

/**
 * Download a file the Bot API just described.
 *
 * The URL carries the token, exactly as every other Bot API call does, so the
 * bytes are used here and the URL is never reported. The documented bot limit —
 * 20 MB — is applied before the transfer, because a larger body cannot be
 * attached to a turn anyway.
 *
 * @param options.token - bot token.
 * @param options.path - `file_path` from {@link getFile}.
 * @param options.signal - caller cancellation.
 * @param options.fetchImpl - fetch to use, for tests.
 * @returns `{ ok: true, data: Uint8Array, contentType }` or the tagged failure.
 */
export async function downloadFile ({ token, path, signal, fetchImpl }) {
  const doFetch = fetchImpl ?? globalThis.fetch
  const timeout = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)
  const composed = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  let response
  try {
    response = await doFetch(`${BOT_API_ORIGIN}/file/bot${token}/${path}`, { signal: composed })
  } catch (cause) {
    if (signal?.aborted === true) return { ok: false, code: 'aborted', description: 'the download was cancelled' }
    return { ok: false, code: 'network', description: transportProblem(cause, token) }
  }
  if (!response.ok) {
    // A refused download answers with an envelope, but the body is not needed:
    // the status is what tells the caller to re-ask for a `file_id`.
    return {
      ok: false,
      code: response.status === 401 || response.status === 404 ? 'unauthorized' : 'failed',
      status: response.status,
      description: `HTTP ${String(response.status)}`,
    }
  }
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > MAX_DOWNLOAD_BYTES) {
    return { ok: false, code: 'too-large', description: `the file is ${String(declared)} bytes, above the ${String(MAX_DOWNLOAD_BYTES)}-byte bot limit` }
  }
  const buffered = await response.arrayBuffer()
  if (buffered.byteLength > MAX_DOWNLOAD_BYTES) {
    return { ok: false, code: 'too-large', description: `the file is ${String(buffered.byteLength)} bytes, above the ${String(MAX_DOWNLOAD_BYTES)}-byte bot limit` }
  }
  return {
    ok: true,
    data: new Uint8Array(buffered),
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
  }
}

/**
 * Cut text to what one message accepts.
 *
 * Telegram counts UTF-16 code units after entity parsing; this client sends
 * plain text, so the platform limit is the only rule. A cut is marked, because
 * a silently shortened answer reads like a broken model.
 *
 * @param text - the text to send.
 * @param limit - platform limit, default {@link MAX_MESSAGE_LENGTH}.
 * @returns text that fits.
 */
export function clipMessage (text, limit = MAX_MESSAGE_LENGTH) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (value.length <= limit) return value
  const marker = '…'
  return `${value.slice(0, limit - marker.length)}${marker}`
}

/**
 * Cut a rich message body to what one rich message accepts.
 *
 * The platform counts UTF-8 characters here, not UTF-16 code units, so a cut is
 * applied to code points: slicing a surrogate pair would ship a lone half and
 * the whole message would be refused. A body with fewer than the documented
 * number of characters can still be refused for block or nesting limits, which
 * is why the caller keeps a plain-text fallback.
 *
 * @param text - the body to send.
 * @param limit - platform limit, default {@link MAX_RICH_MESSAGE_LENGTH}.
 * @returns text that fits.
 */
export function clipRich (text, limit = MAX_RICH_MESSAGE_LENGTH) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  const points = [...value]
  if (points.length <= limit) return value
  return `${points.slice(0, limit - 1).join('')}…`
}

/**
 * Split a long plain-text answer into messages the platform accepts.
 *
 * A cut prefers a line break near the limit so a code block or a list is not
 * broken mid-token, and never returns an empty chunk.
 *
 * @param text - the answer.
 * @param limit - platform limit per message.
 * @returns between one and many chunks, none empty.
 */
export function splitMessage (text, limit = MAX_MESSAGE_LENGTH) {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (value === '') return ['']
  if (value.length <= limit) return [value]
  const chunks = []
  let rest = value
  while (rest.length > limit) {
    // Prefer the last line break in the window, then the last space: a chunk
    // ending mid-word is harder to read than one ending a line early.
    const window = rest.slice(0, limit)
    const newline = window.lastIndexOf('\n')
    const space = window.lastIndexOf(' ')
    const at = newline > limit / 2 ? newline + 1 : space > limit / 2 ? space + 1 : limit
    chunks.push(rest.slice(0, at))
    rest = rest.slice(at)
  }
  if (rest !== '') chunks.push(rest)
  return chunks
}

/**
 * First line of a thrown value, for a report that has to stay one line.
 * @param cause - any thrown value.
 * @returns a single-line message.
 */
function firstLine (cause) {
  const message = cause instanceof Error ? cause.message : String(cause)
  return message.split('\n').find((line) => line.trim() !== '') ?? 'unknown error'
}

/**
 * A transport failure described without the request URL.
 *
 * A `fetch` rejection often quotes the target URL, and every Bot API URL has the
 * token in its path. This text is rendered in Settings and written to the log,
 * so the token is removed before either sees it: the reason is what matters, the
 * address is not worth a leaked credential.
 *
 * @param cause - the value `fetch` rejected with.
 * @param token - the token the request carried.
 * @returns a single-line reason that cannot contain the token.
 */
function transportProblem (cause, token) {
  const described = firstLine(cause)
  if (typeof token !== 'string' || token === '') return described
  const colon = token.indexOf(':')
  const secret = colon === -1 ? token : token.slice(colon + 1)
  const redacted = described.split(token).join('<token>').split(secret).join('<token>')
  return redacted.trim() === '' ? 'the Bot API could not be reached' : redacted
}
