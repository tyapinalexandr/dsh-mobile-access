/**
 * Where Telegram delivers updates, and what one delivery is allowed to ask for.
 *
 * The bot is reached over a webhook rather than by polling, so this module owns
 * the decisions that make that safe and testable without a Host: which public
 * address is a legal webhook target, and what a single `Update` means.
 *
 * Two platform limits shape everything here. Telegram delivers only to an HTTPS
 * URL on one of four ports, and it carries no cookie — the sole proof that a
 * request comes from Telegram is the secret header it echoes back, which is why
 * the receiver answers anonymously and compares that header itself.
 */

import { randomBytes, timingSafeEqual } from 'node:crypto'
import { WEBHOOK_SECRET_HEADER } from './telegram.js'

/**
 * Path of the receiver, under the plugin's own API prefix.
 *
 * A single fixed path, because the URL is registered with Telegram once and
 * cannot be rediscovered later; the published base is appended in front of it.
 */
export const WEBHOOK_PATH = '/api/mobile-access/telegram/webhook'

/**
 * Ports Telegram is documented to deliver to.
 *
 * A webhook URL on any other port is accepted by `setWebhook` and then never
 * called, which is the failure that looks like a working bot: the call succeeds,
 * the bot stays silent, and nothing says why. This is checked before a URL is
 * registered, so the card explains it instead.
 */
export const WEBHOOK_PORTS = new Set([443, 80, 88, 8443])

/** Update kinds this bot acts on; anything else is never sent to it. */
export const DEFAULT_ALLOWED_UPDATES = ['message', 'callback_query']

/** Secret length in characters; the Bot API allows 1–256 of `A-Za-z0-9_-`. */
const SECRET_LENGTH = 32

/**
 * Mint a webhook secret.
 *
 * base64url is already the alphabet Telegram accepts, and 32 characters carry
 * 192 bits — far more than guessing against a public endpoint would need. The
 * value is generated rather than configured: it is written to both ends by this
 * plugin and never shown to a browser.
 *
 * @returns the secret, `A-Za-z0-9_-` only.
 */
export function newWebhookSecret () {
  return randomBytes(24).toString('base64url').slice(0, SECRET_LENGTH)
}

/**
 * Accept or reject one configured public base URL.
 *
 * The base says where Telegram should dial *this* Host, so the rules are the
 * platform's rather than a general URL grammar: HTTPS only (a plain-HTTP webhook
 * needs an uploaded certificate and an explicit `ip_address`, which this plugin
 * does not offer), one of the four deliverable ports, and no query, fragment or
 * credentials, which Telegram would either drop or leak where the receiver
 * never sees them.
 *
 * @param value - text from the setting, such as `https://example.dedyn.io`.
 * @returns `{ ok: true, base, host, port }` with the normalised prefix, or `{ ok: false, problem }`.
 */
export function normaliseWebhookBase (value) {
  if (typeof value !== 'string') return { ok: false, problem: 'The webhook address is missing.' }
  const text = value.trim()
  if (text === '') return { ok: false, problem: 'The webhook address is empty.' }
  let url
  try {
    url = new URL(text)
  } catch {
    return { ok: false, problem: 'That is not a URL; it should look like https://example.dedyn.io.' }
  }
  if (url.protocol !== 'https:') {
    return { ok: false, problem: 'Telegram delivers a webhook only over HTTPS.' }
  }
  if (url.username !== '' || url.password !== '') {
    return { ok: false, problem: 'The webhook address must not carry a user name or password.' }
  }
  if (url.search !== '' || url.hash !== '') {
    return { ok: false, problem: 'The webhook address must not carry a query or a fragment.' }
  }
  // A path prefix is kept: a reverse proxy may mount this Host under one, and
  // the receiver path is appended to whatever the operator wrote.
  const port = url.port === '' ? 443 : Number.parseInt(url.port, 10)
  if (!WEBHOOK_PORTS.has(port)) {
    return {
      ok: false,
      problem: `Telegram delivers a webhook only to ports 80, 88, 443 and 8443, and this address uses ${String(port)}.`,
    }
  }
  const prefix = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '')
  return { ok: true, base: `${url.origin}${prefix}`, host: url.hostname, port }
}

/**
 * The exact URL to register with Telegram.
 *
 * @param base - the `base` from {@link normaliseWebhookBase}.
 * @returns the receiver URL.
 */
export function webhookUrl (base) {
  return `${String(base)}${WEBHOOK_PATH}`
}

/**
 * Compare a delivery's secret header in constant time.
 *
 * A plain `===` answers faster for a wrong first character than for a wrong
 * last one, which is enough to recover a secret character by character. When no
 * secret is configured every delivery is refused: a receiver that accepted
 * anything would answer whoever guessed the path.
 *
 * @param headers - request headers.
 * @param secret - the secret both ends hold.
 * @returns true only for an exact match of a configured secret.
 */
export function verifyWebhookSecret (headers, secret) {
  if (typeof secret !== 'string' || secret === '') return false
  const raw = headers?.[WEBHOOK_SECRET_HEADER]
  const value = Array.isArray(raw) ? raw[0] : raw
  if (typeof value !== 'string' || value === '') return false
  const given = Buffer.from(value, 'utf8')
  const expected = Buffer.from(secret, 'utf8')
  if (given.length !== expected.length) return false
  return timingSafeEqual(given, expected)
}

/**
 * The sender's own language.
 *
 * Telegram reports `language_code` on the user, not on the chat, and a group has
 * several; the sender is the one being answered.
 *
 * @param from - `Update.message.from` or `callback_query.from`.
 * @returns the locale, or an empty string.
 */
function localeOf (from) {
  return typeof from?.language_code === 'string' ? from.language_code : ''
}

/**
 * One `Update`, reduced to what this bot acts on.
 *
 * Kinds the bot does not handle are reported as `ignored` rather than dropped
 * silently: the receiver acknowledges every delivery, and the difference between
 * a message and an ignored kind decides whether an answer is owed.
 *
 * @param update - the Bot API `Update` object.
 * @returns a flat intent, or `{ kind: 'ignored' }`.
 */
export function readUpdate (update) {
  if (update === null || typeof update !== 'object') return { kind: 'ignored' }
  if (typeof update.callback_query === 'object' && update.callback_query !== null) {
    const query = update.callback_query
    const chatId = query.message?.chat?.id
    return {
      kind: 'callback',
      callbackId: typeof query.id === 'string' ? query.id : '',
      data: typeof query.data === 'string' ? query.data : '',
      chatId: chatId === undefined ? '' : String(chatId),
      chatType: typeof query.message?.chat?.type === 'string' ? query.message.chat.type : '',
      messageId: query.message?.message_id,
      userId: String(query.from?.id ?? ''),
      locale: localeOf(query.from),
    }
  }
  // An edit is not a new turn: answering it would run the prompt twice for a
  // typo the user fixed, so it is reduced like a message and flagged.
  const edited = typeof update.edited_message === 'object' && update.edited_message !== null
  const raw = edited ? update.edited_message : update.message
  if (raw === null || typeof raw !== 'object') return { kind: 'ignored' }
  const photo = Array.isArray(raw.photo) ? raw.photo[raw.photo.length - 1] : undefined
  const document = typeof raw.document === 'object' && raw.document !== null ? raw.document : undefined
  return {
    kind: 'message',
    edited,
    chatId: String(raw.chat?.id ?? ''),
    chatType: typeof raw.chat?.type === 'string' ? raw.chat.type : '',
    messageId: raw.message_id,
    userId: String(raw.from?.id ?? ''),
    locale: localeOf(raw.from),
    text: typeof raw.text === 'string' ? raw.text : '',
    caption: typeof raw.caption === 'string' ? raw.caption : '',
    photo: photo === undefined || typeof photo !== 'object' ? undefined : {
      fileId: String(photo.file_id ?? ''),
      fileSize: Number(photo.file_size) || undefined,
    },
    document: document === undefined ? undefined : {
      fileId: String(document.file_id ?? ''),
      name: typeof document.file_name === 'string' ? document.file_name : '',
      mimeType: typeof document.mime_type === 'string' ? document.mime_type : '',
      fileSize: Number(document.file_size) || undefined,
    },
  }
}

/**
 * What the Settings card says about the webhook Telegram currently holds.
 *
 * Built from `getWebhookInfo` and the URL this Host wants, so a leftover webhook
 * from another machine — the usual reason a bot answers nothing — is named
 * instead of left as a silent mismatch.
 *
 * @param options.info - `getWebhookInfo` value, when that call succeeded.
 * @param options.wanted - the URL this Host registers, when it has one.
 * @param options.problem - why this Host cannot register one, when it cannot.
 * @returns `{ state, url, pending, lastError, message }` for the card.
 */
export function describeWebhook ({ info, wanted, problem }) {
  if (problem !== undefined) return { state: 'unavailable', url: wanted, pending: 0, message: problem }
  if (info === undefined) return { state: 'unknown', url: wanted, pending: 0, message: undefined }
  if (info.url === '') {
    return {
      state: 'none',
      url: wanted,
      pending: info.pending,
      lastError: info.lastError,
      message: 'Telegram holds no webhook for this bot, so no message reaches the Host.',
    }
  }
  if (wanted !== undefined && info.url !== wanted) {
    return {
      state: 'elsewhere',
      url: wanted,
      pending: info.pending,
      lastError: info.lastError,
      message: `Telegram delivers this bot to ${info.url} instead of ${wanted}; saving the token again overwrites it.`,
    }
  }
  return {
    state: 'ready',
    url: wanted,
    pending: info.pending,
    lastError: info.lastError,
    message: undefined,
  }
}
