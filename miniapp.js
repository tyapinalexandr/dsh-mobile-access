/**
 * The Mini App shell served inside Telegram.
 *
 * Telegram hands a Mini App a signed `initData` string, not a cookie: the page
 * opens with no session of its own, and the only identity it gets is the one
 * Telegram signed with the bot token. That makes verification the whole security
 * story here — the webview runs the same workspace as the desktop window, so an
 * unsigned launch must be refused before any page is rendered.
 *
 * The page is deliberately a shell: it proves the launch is genuine and says so,
 * and the chat itself stays in the ordinary chat, which works on every Telegram
 * client. A webview that half-renders a conversation is worse than one that
 * tells the user to keep talking in the chat.
 */

import { createHmac, timingSafeEqual } from 'node:crypto'

/** Title shown in the webview's own header and in the page. */
export const MINI_APP_TITLE = 'DeepSeek Harness'

/** How long one signed launch stays usable, in seconds: one day, as Telegram expects. */
export const MINI_APP_MAX_AGE_SECONDS = 86_400

/** The Telegram SDK the page loads to size itself and close cleanly. */
const TELEGRAM_SDK = 'https://telegram.org/js/telegram-web-app.js'

/**
 * Verify one Mini App launch.
 *
 * Telegram signs the launch fields with a key derived from the bot token: first
 * HMAC-SHA256 over the token with the literal `WebAppData`, then over the sorted
 * `key=value` lines with that key. The comparison is constant-time, and the
 * result is refused rather than corrected on any deviation — a launch that does
 * not verify belongs to nobody, and guessing whose it was is how a webview ends
 * up showing one owner's workspace to another account.
 *
 * @param options.initData - the raw `initData` string from the webview.
 * @param options.token - the bot token currently in effect.
 * @param options.maxAgeSeconds - how old a launch may be; defaults to one day.
 * @param options.now - clock in milliseconds, for tests.
 * @returns `{ ok: true, user, authDate, queryId? }` or `{ ok: false, reason }`,
 *   where reason is `missing`, `malformed`, `stale` or `bad-signature`.
 */
export function verifyInitData (options) {
  try {
    const { initData, token, maxAgeSeconds = MINI_APP_MAX_AGE_SECONDS, now = Date.now() } = options ?? {}
    if (typeof initData !== 'string' || initData === '') return { ok: false, reason: 'missing' }

    const fields = new Map()
    for (const pair of initData.split('&')) {
      const separator = pair.indexOf('=')
      if (separator < 1) return { ok: false, reason: 'malformed' }
      const key = decodeURIComponent(pair.slice(0, separator).replace(/\+/g, ' '))
      const value = decodeURIComponent(pair.slice(separator + 1).replace(/\+/g, ' '))
      // One field per key, and no control characters: a duplicate or an injected
      // newline would change the signed line the comparison is made against.
      if (fields.has(key) || /[=\r\n]/.test(key) || /[\r\n]/.test(value)) {
        return { ok: false, reason: 'malformed' }
      }
      fields.set(key, value)
    }

    const hash = fields.get('hash')
    if (hash?.length !== 64 || /[^0-9a-f]/i.test(hash)) return { ok: false, reason: 'malformed' }
    fields.delete('hash')

    if (typeof token !== 'string' || token === '') return { ok: false, reason: 'bad-signature' }
    const dataCheckString = [...fields.keys()].sort().map((key) => `${key}=${fields.get(key)}`).join('\n')
    const key = createHmac('sha256', 'WebAppData').update(token).digest()
    const expected = createHmac('sha256', key).update(dataCheckString).digest()
    if (!timingSafeEqual(expected, Buffer.from(hash, 'hex'))) return { ok: false, reason: 'bad-signature' }

    const date = fields.get('auth_date')
    const authDate = Number(date)
    if (!date || /[^0-9]/.test(date) || !Number.isSafeInteger(authDate)) return { ok: false, reason: 'malformed' }
    if (!Number.isFinite(now) || !Number.isFinite(maxAgeSeconds) || maxAgeSeconds < 0) {
      return { ok: false, reason: 'malformed' }
    }
    // Refuse a replay beyond the window, and a launch from the future beyond a
    // minute of clock skew, which is a sign the payload was not made here.
    const age = now / 1000 - authDate
    if (age > maxAgeSeconds || age < -60) return { ok: false, reason: 'stale' }

    let user
    if (fields.has('user')) {
      user = JSON.parse(fields.get('user'))
      if (user === null || typeof user !== 'object' || Array.isArray(user)) {
        return { ok: false, reason: 'malformed' }
      }
    }
    const queryId = fields.get('query_id')
    return { ok: true, user, authDate, queryId: typeof queryId === 'string' && queryId !== '' ? queryId : undefined }
  } catch {
    // A payload that does not even decode is not a launch; nothing about it is
    // worth remembering, so the caller gets one settled reason.
    return { ok: false, reason: 'malformed' }
  }
}

/** HTML-escape one interpolated value. */
function escapeHtml (value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * One sentence per settled launch outcome, in the two languages this plugin
 * already speaks.
 *
 * Shared with the check route, which answers in words rather than in a status
 * code: the page only displays what the Host decided, so the two cannot drift.
 * Three of these never come from the Host — the page says them itself while it
 * has no verdict yet, so they live in the same table and cannot fall behind.
 */
const EN = {
  ready: 'This window is connected. Keep talking in the chat: answers arrive there.',
  denied: 'This Telegram account is not allowed to open the workspace.',
  closed: "Open this window from the bot's row in the chat list: the Open button there launches it.",
  launch: 'Checking this launch with the workspace…',
  // A launch that failed verification is not still being checked: saying so
  // would leave the window waiting on an answer that will never come.
  refused: "This launch could not be verified. Open the window again from the bot's row in the chat list.",
  openChat: 'Open the chat',
  outside: "This page only works inside Telegram. Open it from the bot's row in the chat list.",
  unreachable: 'The workspace did not answer. Try again from the chat.',
}

const RU = {
  ready: 'Это окно подключено. Продолжайте в чате: ответы приходят туда.',
  denied: 'Этому аккаунту Telegram нельзя открывать рабочее пространство.',
  closed: 'Откройте это окно из строки бота в списке чатов: кнопка «Открыть» запускает его.',
  launch: 'Проверяем запуск в рабочем пространстве…',
  refused: 'Этот запуск не удалось проверить. Откройте окно снова из строки бота в списке чатов.',
  openChat: 'Открыть чат',
  outside: 'Эта страница работает только внутри Telegram. Откройте её из строки бота в списке чатов.',
  unreachable: 'Рабочее пространство не ответило. Попробуйте ещё раз из чата.',
}

/** English wording, the fallback for every language this plugin does not speak. */
export const MINI_APP_TEXTS = EN

/**
 * Wording for one launch.
 *
 * Telegram reports the sender's `language_code` inside the signed `initData`, so
 * the verdict is written in the language of the person who opened the window —
 * the same rule the bot follows for its messages. Anything that is not Russian
 * falls back to English, so a language this plugin has not been translated into
 * still gets a complete page rather than a half-translated one.
 *
 * @param locale - a Telegram `language_code`, such as `ru`.
 * @returns the table of strings for that sender.
 */
export function miniAppMessages (locale) {
  return typeof locale === 'string' && locale.toLowerCase().startsWith('ru') ? RU : EN
}

/**
 * The page the webview loads.
 *
 * Self-contained on purpose: no bundler, no fonts to fetch, and the only network
 * requests are Telegram's own SDK and this Host. It follows the webview's colour
 * scheme, because a white page inside a dark chat reads as a broken one.
 *
 * The page does not trust itself. A `ready` state is only ever rendered by the
 * server after it verified the signed launch, so a launch that arrived without
 * one gets the `launch` page and its script, which sends `initData` back for a
 * verdict instead of claiming the window is connected.
 *
 * @param options.title - page heading; defaults to {@link MINI_APP_TITLE}.
 * @param options.script - SDK source; overridable for tests and offline use.
 * @param options.state - `ready`, `denied`, `closed` or `launch`.
 * @param options.checkPath - where the `launch` page sends `initData`.
 * @param options.chatUrl - the bot's chat, linked once the launch is accepted.
 * @returns a complete HTML document.
 */
export function renderMiniAppHtml ({
  title = MINI_APP_TITLE,
  script = TELEGRAM_SDK,
  state = 'ready',
  checkPath = MINI_APP_CHECK_PATH,
  chatUrl,
} = {}) {
  const heading = escapeHtml(typeof title === 'string' && title !== '' ? title : MINI_APP_TITLE)
  const source = escapeHtml(String(script))
  const texts = MINI_APP_TEXTS
  const description = texts[state] ?? texts.ready
  const launched = state === 'launch'
  const link = typeof chatUrl === 'string' && chatUrl !== ''
    ? `\n    <p><a id="ma-chat" href="${escapeHtml(chatUrl)}">${escapeHtml(texts.openChat)}</a></p>`
    : ''
  const body = launched ? launchScript(escapeHtml(String(checkPath))) : ''

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${heading}</title>
  <style>
    :root { color-scheme: light dark }
    body { margin: 0; background: #17212b; color: #e6e9ec; font: 1rem/1.5 system-ui, -apple-system, sans-serif }
    @media (prefers-color-scheme: light) { body { background: #ffffff; color: #1a1a1a } }
    main { box-sizing: border-box; max-width: 40rem; margin: 0 auto; padding: 1.5rem 1.25rem }
    h1 { margin: 0 0 .75rem; font-size: clamp(1.35rem, 5vw, 1.75rem) }
    p { margin: 0 0 .75rem; opacity: .85 }
    a { color: #4ea1ff }
  </style>
  <script src="${source}"></script>
</head>
<body>
  <main>
    <h1>${heading}</h1>
    <p id="ma-state">${escapeHtml(description)}</p>${link}
  </main>
  <script>${body}</script>
</body>
</html>`
}

/**
 * The script the `launch` page runs: hand `initData` back for a verdict.
 *
 * Nothing here decides access — it only displays the answer, and that answer is
 * the one produced by verifying the signature on the Host.
 *
 * The language is picked in the browser, not on the server: the signed launch
 * travels in the URL fragment, which a server never sees, so only the page knows
 * who opened it. Telegram's `language_code` wins, the browser's own language is
 * the fallback, and anything this plugin does not speak falls back to English.
 *
 * @param checkPath - already-escaped path of the check route.
 * @returns script source, without the surrounding tags.
 */
function launchScript (checkPath) {
  return [
    `const texts = ${scriptJson({ en: EN, ru: RU })}`,
    'const app = window.Telegram && window.Telegram.WebApp',
    'if (app) { app.ready(); app.expand() }',
    'const line = document.getElementById("ma-state")',
    'const initData = app && typeof app.initData === "string" ? app.initData : ""',
    // Read the sender as Telegram already parsed it; the signature is still only
    // ever checked by the Host, so this is a display hint and nothing more.
    'const sender = app && app.initDataUnsafe && app.initDataUnsafe.user',
    'const locale = (sender && typeof sender.language_code === "string" ? sender.language_code : "")\n'
      + '  || navigator.language || ""',
    'const words = locale.toLowerCase().startsWith("ru") ? texts.ru : texts.en',
    // The document is served in English before anybody is known, so the two
    // pieces of it that carry words are corrected here, not left half-translated.
    'document.documentElement.lang = words === texts.ru ? "ru" : "en"',
    'const chat = document.getElementById("ma-chat")',
    'if (chat) chat.textContent = words.openChat',
    'line.textContent = words.launch',
    'if (initData === "") {',
    '  line.textContent = words.outside',
    '} else {',
    '  fetch("' + checkPath + '", { method: "POST", headers: { "content-type": "text/plain;charset=utf-8" }, body: initData })',
    '    .then((answer) => answer.json())',
    '    .then((answer) => { line.textContent = typeof answer.text === "string" ? answer.text : "" })',
    '    .catch(() => { line.textContent = words.unreachable })',
    '}',
  ].join('\n')
}

/**
 * One value as a JavaScript literal that cannot end its own `<script>` block.
 *
 * The values are constants from this module, but a table that grew an angle
 * bracket would otherwise be able to close the inline script and run whatever
 * followed it.
 */
function scriptJson (value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')
}

/**
 * A launch failure, worded for the log.
 *
 * The reason alone would name the check; this says what it means, and never
 * quotes the payload, which carries the signed user and is not a log line.
 *
 * @param reason - one of the {@link verifyInitData} failure reasons.
 * @returns a sentence to log.
 */
export function describeInitDataFailure (reason) {
  switch (reason) {
    case 'missing':
      return 'the launch parameters are missing'
    case 'malformed':
      return 'the launch parameters are not a signed Telegram payload'
    case 'stale':
      return 'the launch parameters have expired'
    case 'bad-signature':
      return 'the launch parameters were not signed by this bot'
    default:
      return 'the launch parameters were refused'
  }
}

/** Where the Mini App page itself is served. */
export const MINI_APP_PATH = '/mobile/app'

/** Where the page sends `initData` for a verdict. */
export const MINI_APP_CHECK_PATH = '/mobile/app/check'

/** Largest launch payload accepted; a real one is under a kilobyte. */
export const MINI_APP_BODY_LIMIT = 8 * 1024
