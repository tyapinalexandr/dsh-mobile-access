/**
 * Host half of the mobile-access bundle.
 *
 * Publishes the running GUI on this machine's tailnet name through
 * `tailscale serve`, which terminates TLS and forwards to the local listener
 * while preserving the original `Host`. Because that forwarded authority is not
 * loopback, Connection's browser-trust fence only accepts it once the authority
 * is in `ctx.connection.trustedHosts`.
 *
 * The second publication needs no Tailscale at all: a phone on the same Wi-Fi
 * dials this machine's private IPv4 address. The harness listener binds exactly
 * one concrete address — loopback in the Desktop profile — and its config
 * refuses a wildcard, so this bundle opens its own listener on that address and
 * forwards every request and WebSocket upgrade to the harness one, keeping the
 * original `Host`. That header decides both the trust fence and the Token
 * provider's cookie audience, so the local authority is declared in
 * `trustedHosts` exactly like the tailnet name, and a second tokenized entry
 * link is minted for it. The hop adds no TLS: the link and the cookie travel
 * over the local network in the clear, which the README and Settings state.
 *
 * The authority is added to that array at runtime, right before the handler is
 * published, because it only exists once the Tailscale CLI answers: no patch
 * expression can name it ahead of time. Overriding the `connection` row in the
 * bundle patch would also work, but a patch replaces the row's whole config, so
 * every recomposition reloads the transport, and the reload waits for in-flight
 * peer scopes; a browser session polling this plugin's own route during an
 * install made that wait self-referential. The array is read on every request,
 * so a runtime entry protects the forwarded authority without touching the
 * transport's lifecycle. That field is not part of the documented
 * `HostConnectionHandle`, so the entry is verified with an admission probe
 * instead of trusted blindly: a rejected authority is reported in Settings
 * rather than published as a link that answers 403.
 *
 * The tokenized link comes from `webserver/entry-url`, the documented seam the
 * Token provider contributes to; Connection stopped exposing `authenticatedUrl`
 * in 0.2.2-rc.2. The provider appends the launch token to the base URL it is
 * given, so passing `ENTRY_PATH` keeps the first hop out of Connection's index
 * handler.
 *
 * The Settings section reads that link from one exact Fetch route. Exact routes
 * bypass the Gateway access checks and are reachable only by the owner Peer, so
 * the launch token never widens its audience.
 *
 * The phone opens the link on the plain web server first, through `ENTRY_PATH`.
 * Connection mints its browser cookie with `SameSite=Strict`, so a `GET /` that
 * a camera app or a chat client started is a cross-site navigation and the
 * browser withholds the cookie the token exchange just set; the follow-up
 * request for `./` then answers 401. A document served from our own origin
 * first turns that follow-up into a same-site navigation, which does carry the
 * cookie. That document is answered from a `webserver/request` waterfall
 * listener, which the web server runs before route selection and admission:
 * a named route cannot serve it, because every route now defaults to
 * `auth: 'required'` and the fence rejects an untrusted `Host` even on an
 * anonymous one. The entry document is a constant: it forwards its own query
 * string, so no request data reaches the markup.
 *
 * An installed app lands on the first wall too. Chrome installs from the
 * manifest the web server already publishes; that manifest's `start_url` is
 * `./`, so the app's first navigation is `/`. The operating system starts it,
 * not a link on this site, so the browser marks that navigation as cross-site
 * as well, and Connection's fence answers a cross-site request with the same
 * bare `forbidden` — a page the app then shows with nothing to click. That one
 * navigation is therefore sent on to `ENTRY_PATH` instead, which the app can
 * load and which then reloads `/` same-origin, exactly as the tokenized link
 * does. Only a top-level navigation is diverted: a subresource request for `/`
 * is not an app starting up, and a `302` would only turn one failure into
 * another. The query string is preserved, so an app shortcut keeps its
 * parameters; a `token` one never reaches this listener anyway, because the
 * Token provider activates before this bundle and answers it first.
 *
 * The same document is where a successful Google sign-in lands, for the same
 * reason. Google returns the browser to `CALLBACK_PATH` as a cross-site
 * navigation; the callback itself is admitted, but a `303` from it straight to
 * `/` would leave the browser making that cross-site request for the app, which
 * Connection's fence answers with a bare `forbidden` before any listener here
 * runs. Landing on `/mobile` instead keeps the first request cross-site but on a
 * page this plugin owns, and the `location.replace` it then performs is
 * same-origin.
 *
 * The third publication is the one a phone uses when it is nowhere near this
 * network: Tailscale Funnel on the same HTTPS port. Funnel terminates TLS on
 * Tailscale's edge and forwards to the same listener, but it drops the tailnet
 * identity headers `serve` adds — a Funnel request carries no
 * `tailscale-user-login`, so nothing there proves who is calling. The
 * authority is still the tailnet name, so the fence admits it unchanged.
 *
 * Two things therefore stand in front of the public link. The first is a client
 * allow list, `MOBILE_ACCESS_ALLOW_IPS`: its addresses are read from
 * `x-forwarded-for`, the one header Tailscale rewrites with the address it
 * accepted the connection from, so a caller cannot choose it. It exists to keep
 * a publication under test private and is not an authentication mechanism.
 * Requests that carry that header are the ones reaching us through a proxy;
 * a loopback or local-network request carries none, and the tailnet's own
 * devices present a `100.64.0.0/10` address.
 *
 * The second is the sign-in: a Google OAuth authorization-code flow with PKCE,
 * restricted to the addresses this workspace belongs to. It is the only
 * credential the public link accepts; the launch-token link is not published
 * for it. Google's `id_token` arrives over TLS from the token endpoint, which
 * is why no signature check is needed, but its `aud`, `iss`, `exp` and
 * `email_verified` claims are still checked. A successful sign-in becomes a
 * cookie this plugin signs itself — `dsh-mobile-auth-*`, named after the
 * authority — and Connection's authentication registry accepts it through a
 * provider that verifies that cookie synchronously and hands back the one
 * owner Peer.
 *
 * Every request through the listener is dispatched by `webserver/request`
 * before route selection, so this listener both gates and answers the sign-in
 * pages; it is registered first, because a gate that runs after a handler has
 * answered is not a gate. The same gate is applied to `webserver/upgrade`,
 * which is where a websocket would otherwise slip past it.
 *
 * @module @local/dsh-mobile-access
 */

import childProcess from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { Readable } from 'node:stream'
import { promisify } from 'node:util'
import {
  addressAllowed,
  clientAddress,
  cookieNameFor,
  decodeSecret,
  decodeToken,
  deriveKey,
  encodeSecret,
  encodeToken,
  headerValue,
  parseAllowList,
  parseCookies,
  sessionCookie,
} from './access.js'
import {
  admittedEmail,
  authorizationUrl,
  createPkce,
  decodeIdToken,
  TOKEN_ENDPOINT,
} from './google.js'
import { createLanBridge, detectLanAddress } from './lan.js'
import { encode } from './qr.js'
import { createTelegramBot } from './bot-runtime.js'
import { assistantText, botMessages, flattenReason, isAllowedUser, parseAllowlist } from './bot.js'
import {
  PUSH_BODY_LIMIT,
  PUSH_TTL_SECONDS,
  buildPushRequest,
  generateVapidKeys,
  pushSubject,
  readSubscription,
} from './push.js'
import { isMuted, muteRecord, readMuteRecord, readMuteRequest, toggledMute } from './mute.js'
import {
  COMMAND_MENU_BUTTON,
  deleteWebhook,
  getChatMenuButton,
  getWebhookInfo,
  setChatMenuButton,
  maskBotToken,
  normaliseBotToken,
  readBotIdentity,
  setWebhook,
  sendMessage,
  answerCallbackQuery,
} from './telegram.js'
import {
  MINI_APP_BODY_LIMIT,
  MINI_APP_CHECK_PATH,
  MINI_APP_PATH,
  MINI_APP_TEXTS,
  describeInitDataFailure,
  miniAppMessages,
  renderMiniAppHtml,
  verifyInitData,
} from './miniapp.js'
import {
  DEFAULT_ALLOWED_UPDATES,
  describeWebhook,
  newWebhookSecret,
  normaliseWebhookBase,
  readUpdate,
  verifyWebhookSecret,
  webhookUrl,
  WEBHOOK_PATH,
} from './webhook.js'

/** Stable Cordis plugin name. */
export const name = 'mobile-access'

/**
 * The Host must be served by Connection over the web server, and the sign-in
 * cookie's signing secret lives in the persistent credential store.
 */
export const inject = ['webServer', 'connection', 'connection.authentication', 'credentials', 'loader']

/**
 * Run one external command the way `promisify(execFile)` does.
 *
 * The function is read from `node:child_process` on each call. Production
 * never replaces that export, so this is `execFile`, the same call as before.
 * A test replaces it before `apply` and can then prove the real Tailscale
 * binary was not spawned: a binding captured at import time would ignore the
 * replacement, and a machine with Tailscale installed would publish for real.
 *
 * @param file - executable.
 * @param args - arguments.
 * @param options - `execFile` options.
 * @returns `{ stdout, stderr }`.
 */
export function runCli (file, args, options) {
  return promisify(childProcess.execFile)(file, args, options)
}

const execFileAsync = runCli

/**
 * Test double for the Tailscale CLI, when a test has installed one.
 *
 * Absent in production, so every publication command stays on `execFile`.
 * @type {((file: string, args: readonly string[], options: object) => Promise<{ stdout?: string }>) | undefined}
 */
let tailscaleCommandOverride

/**
 * Install the Tailscale CLI runner tests use.
 *
 * Cordis calls `apply(ctx, config)`, and that second argument is the plugin
 * config, so the runner cannot live there. Production never calls this; the
 * publication then uses `execFile`, as before. Pass nothing to restore that.
 *
 * @param runner - `(file, args, options) => Promise<{ stdout }>`, the same
 *   shape as promisified `execFile`, or `undefined` to use the real CLI again.
 */
export function setTailscaleCommand (runner) {
  tailscaleCommandOverride = typeof runner === 'function' ? runner : undefined
}

/** HTTPS port `tailscale serve` publishes on the tailnet. */
const HTTPS_PORT = Number.parseInt(process.env.DSH_MOBILE_HTTPS_PORT ?? '8443', 10)

/**
 * Ports tried for the local-network listener, in order.
 *
 * Only a busy port moves on to the next candidate; `0` lets the OS pick a free
 * one so a machine with a crowded port range still gets a working link.
 * `DSH_MOBILE_LAN_PORT` replaces the list with that one port, for a firewall or
 * a router rule that only knows one number.
 */
const LAN_PORTS = (() => {
  const configured = process.env.DSH_MOBILE_LAN_PORT
  if (configured !== undefined && configured !== '') {
    const port = Number.parseInt(configured, 10)
    if (Number.isInteger(port) && port > 0 && port <= 65535) return [port]
  }
  return [8443, 8080, 8899, 0]
})()

/** Exact Fetch route the Settings section reads. */
const ROUTE_PATH = '/api/mobile-access'

/** Exact Fetch route that saves and checks the Google OAuth client. */
const OAUTH_ROUTE_PATH = '/api/mobile-access/google'

/**
 * Exact Fetch route that saves, checks and forgets the Telegram bot token.
 *
 * A route of its own for the same reason the OAuth one has one: saving the
 * token starts or replaces a bot, which is not something a status read does.
 */
const TELEGRAM_ROUTE_PATH = '/api/mobile-access/telegram'

/**
 * Exact Fetch route that stores the gesture switches.
 *
 * Apart from the status route because a POST there republishes the links, and
 * apart from the bot route because a swipe preference is not a bot setting: a
 * workspace with no token still has a chat list to open.
 */
const GESTURES_ROUTE_PATH = '/api/mobile-access/gestures'

/**
 * Exact Fetch route that stores and drops one browser's push subscription.
 *
 * A route of its own for the same reason the OAuth and Telegram ones are apart:
 * subscribing is a write, and a `POST` on the status route is the republish
 * button. Exact routes answer only the owner Peer, so a subscription arrives
 * from a browser that is already signed in and from nowhere else.
 */
const PUSH_ROUTE_PATH = '/api/mobile-access/push'

/**
 * Exact Fetch route that reads and changes the muted chats and workspaces.
 *
 * Apart from the status route because a `POST` there republishes the links: the
 * page asks for the mute list on load and after every focus, and a read that
 * republished would spend a Tailscale call each time the tab came back.
 */
export const NOTIFICATION_ROUTE_PATH = '/api/mobile-access/notifications'

/**
 * Exact Fetch route that streams one file to the browser.
 *
 * The preview's Download link used `api/file`, which serves images and every
 * other file through the image byte limit (50 MiB) and reads the whole body
 * into one buffer. A larger file answers 413, and the browser's download shelf
 * shows that as the site being unavailable. This route is the download: no size
 * cap, a stream from disk, and still only the owner Peer, because an exact
 * Fetch route is not reachable by anyone else.
 */
export const FILE_ROUTE_PATH = '/api/mobile-access/file'

/**
 * First page the phone loads: the same-origin document that forwards the launch
 * token to Connection's index. See the module comment for why it exists.
 */
const ENTRY_PATH = '/mobile'

/**
 * The two colours the app's own window is painted with.
 *
 * Dark is DSH's dark base, the value its boot screen and app frame already use,
 * so the window, the splash and the app agree instead of meeting at a seam.
 * Light is the plain white the app paints in its light theme.
 */
const DARK_BACKGROUND = '#151517'
const LIGHT_BACKGROUND = '#ffffff'

/**
 * The entry document; it is constant and reads the query string itself.
 *
 * It is painted like the app instead of the browser's white default: this page
 * stays up while the token travels to Connection's index, and a white flash here
 * is the same light band the manifest removes. `light-dark()` follows the system
 * scheme, so the one moment this page is visible is the moment the app behind it
 * has the matching brightness; the text colour is set with it because a dark
 * canvas with the default black text is unreadable.
 */
const ENTRY_DOCUMENT = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="${DARK_BACKGROUND}" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="${LIGHT_BACKGROUND}" media="(prefers-color-scheme: light)">
<title>DeepSeek Harness</title>
<style>html{color-scheme:light dark;background:light-dark(${LIGHT_BACKGROUND},${DARK_BACKGROUND})}body{color:light-dark(#0f1115,#e9e9ec)}</style>
<body style="margin:0;font:16px/1.5 -apple-system,system-ui,sans-serif;padding:2rem">
<p>Signing in…</p>
<script>location.replace('/' + location.search)</script>
`

/**
 * Where the Tailscale CLI lives on a stock macOS install. PATH is the last
 * resort: an app-launched process may inherit a PATH without `/usr/local/bin`.
 */
const CLI_CANDIDATES = [
  '/usr/local/bin/tailscale',
  '/opt/homebrew/bin/tailscale',
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/usr/bin/tailscale',
]

const EXEC_OPTIONS = { encoding: 'utf8', timeout: 20000 }

/**
 * A bare `host[:port]` authority: the only shape Connection accepts, because it
 * parses each entry with WHATWG URL rules and rejects schemes and paths.
 */
const AUTHORITY_PATTERN = /^[A-Za-z0-9.-]+(:\d{1,5})?$/

/** How often the plugin looks for the listener's port before it binds. */
const POLL_INTERVAL_MS = 250

/** A failed publication is retried this many times, then waits for a manual retry. */
const RETRY_LIMIT = 4
const RETRY_INTERVAL_MS = 15000

/**
 * How often a published handler re-checks that the authority is still admitted.
 *
 * The fence reads the list on every request, so the entry holds only while this
 * Connection service instance is the one answering. A reload of the connection
 * row (another plugin's install, a patch edit) builds a new instance from config
 * and with it a new list; this plugin is not told, and would otherwise keep
 * reporting itself published while the link answers 403.
 */
const HEALTH_INTERVAL_MS = 30000

/**
 * How long the Settings check may wait for Google before reporting the client
 * unreachable. A check runs on one click, so it is kept well under a browser's
 * own patience rather than the 20 s the Tailscale CLI gets.
 */
const CHECK_TIMEOUT_MS = 10000

/**
 * Ports Tailscale Funnel may publish on. `funnel` refuses every other port, so
 * a serve port outside this set is published for the tailnet only.
 */
const FUNNEL_PORTS = new Set([443, 8443, 10000])

/**
 * Backend half of the directory picker this bundle pins to its browse face.
 *
 * It is mounted here rather than written as a patch row because the row it
 * replaces cannot be waited for from a patch: a group applies a patch as one
 * `Promise.all` of creates and removes, and a remove disposes the outgoing
 * fiber without awaiting it. The `directoryPicker` that fiber still owns then
 * makes this one fail with a duplicate-service error, and nothing retries the
 * failed entry. An effect can wait, so this plugin mounts it.
 */
const PICKER_PACKAGE = '@deepseek-ai/dsh-host-directory-picker-browse'

/** Loader row of that mount; stable so a retry finds and replaces its own row. */
const PICKER_ENTRY = 'mobile-access-directory-picker'

/**
 * How long the mount waits for the outgoing picker to release the seam.
 *
 * The wait is only ever needed on a live recomposition: at boot the replaced row
 * is disabled before anything mounts, so the first attempt succeeds.
 */
const PICKER_ATTEMPTS = 20
const PICKER_INTERVAL_MS = 150

/**
 * The one failure worth retrying: Cordis refuses a second provider of a service.
 *
 * `ReflectService.provide` decides this by reading its own store, without asking
 * whether the owning fiber is still active, so a picker that is on its way out
 * still blocks the incoming one. Everything else — a package that is not
 * installed, a config the backend rejects — answers the same way every time.
 */
const PICKER_HOLD_PATTERN = /has been registered at/

/**
 * Client allow list of the public publication, `MOBILE_ACCESS_ALLOW_IPS`.
 *
 * Tailscale rewrites `x-forwarded-for` with the address it accepted the
 * connection from, so the list is read from that header and nowhere else. It
 * keeps a publication under test private; it is not authentication, which is
 * the Google sign-in below.
 *
 * An empty value — the default — removes the list instead of locking everybody
 * out: the Google sign-in is what decides who gets in, and a plugin must not
 * ship somebody else's address as its factory setting.
 */
const DEFAULT_ALLOW_IPS = ''
const ALLOW_IPS = (process.env.MOBILE_ACCESS_ALLOW_IPS ?? DEFAULT_ALLOW_IPS).trim()
/** Parsed allow list, or undefined when the operator emptied it on purpose. */
const ALLOWED_CLIENTS = ALLOW_IPS === '' ? undefined : parseAllowList(ALLOW_IPS)

/**
 * Tailnet clients, admitted without the allow list.
 *
 * These addresses can only belong to devices in this tailnet, so `serve` — and
 * the launch-token link it carries — keeps working while the public publication
 * is restricted.
 */
const TAILNET_CLIENTS = parseAllowList('100.64.0.0/10')

/** Tailnet IPv6 prefix; Tailscale hands every node an address under it. */
const TAILNET_IPV6_PREFIX = 'fd7a:115c:a1e0:'

/** Cookie prefix of this plugin's own signed session. */
const AUTH_COOKIE_PREFIX = 'dsh-mobile-auth-'

/**
 * Cookie prefix of a sign-in in progress.
 *
 * It holds the PKCE verifier, which is what makes an intercepted callback URL
 * useless on its own, and the nonce the browser started with. It is scoped to
 * the callback path so it rides one request instead of every one.
 */
const STATE_COOKIE_PREFIX = 'dsh-mobile-state-'

/** Path that starts a Google sign-in. */
const LOGIN_PATH = '/mobile/login'

/** Path Google redirects back to; it must match the OAuth client exactly. */
const CALLBACK_PATH = '/mobile/oauth/callback'

/**
 * Files a browser reads before it will offer to install the page as an app.
 *
 * Chrome fetches the manifest and the icons without credentials, so a gate that
 * demands a session answers 401 and the install prompt never appears. The
 * frontend already serves exactly these paths as anonymous — only the page
 * itself needs a session — so this list mirrors that decision instead of
 * widening it. None of them carries data: they are the same bytes for every
 * visitor.
 */
const INSTALL_ASSETS = new Set([
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-maskable-512.png',
  '/apple-touch-icon.png',
  '/favicon.svg',
  '/favicon-dark.svg',
  // DS Bot's branding replaces the manifest link and the icons in the index
  // with its own files under /ds-bot/. They are install metadata the browser
  // fetches without credentials just like the root-level ones, so the public
  // gate must let them through as well.
  '/ds-bot/manifest.webmanifest',
  '/ds-bot/icon.svg',
  '/ds-bot/icon-192.png',
  '/ds-bot/icon-512.png',
  '/ds-bot/icon-maskable-512.png',
  '/ds-bot/apple-touch-icon.png',
])

/** Path of the install manifest this plugin answers itself. */
const MANIFEST_PATH = '/manifest.webmanifest'

/**
 * The install manifest, answered here instead of the frontend's copy.
 *
 * The shipped manifest paints the app window white before the page renders
 * (`background_color`) and tints the installed window frame white
 * (`theme_color`); on a dark app that is the light band that shows around it. No
 * request-time hook rewrites the frontend's file — it serves the bytes itself —
 * so the one path is answered from a `webserver/request` listener instead, which
 * the web server runs before route selection. Every field mirrors the shipped
 * manifest: the icons are the files the frontend already serves from the same
 * directory, and `start_url` stays `./` so the entry rules keep applying.
 */
const MANIFEST = {
  name: 'DeepSeek Harness',
  short_name: 'DSH',
  start_url: './',
  scope: './',
  display: 'standalone',
  background_color: DARK_BACKGROUND,
  theme_color: DARK_BACKGROUND,
  icons: [
    { src: 'icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
}

const MANIFEST_BODY = JSON.stringify(MANIFEST)

const SERVICE_WORKER_PATH = '/sw.js'

/**
 * The worker itself: it shows notifications and fetches nothing.
 *
 * It exists for two reasons. Android Chrome refuses `new Notification()` with
 * `Illegal constructor. Use ServiceWorkerRegistration.showNotification()
 * instead.`, so an open page on a phone cannot raise one at all — only a
 * registration can. The page still detects the finished turn, because that
 * needs the live session list the page holds, and hands the words to this
 * worker to show. And a page that is closed, discarded or asleep detects
 * nothing at all, which is what the `push` handler covers: those deliveries
 * arrive here with no page involved.
 *
 * It registers no `fetch` handler on purpose: with one it would sit between the
 * app and every one of its own files, which is not its job and would risk a
 * stale copy being served.
 *
 * A click cannot carry a URL the app understands, because a chat has no address
 * of its own, so the chat is named to the open window through `postMessage`.
 * Windows are matched with `includeUncontrolled` because a worker that activated
 * moments ago controls no page yet and would otherwise find nothing to focus.
 */
const SERVICE_WORKER_BODY = `self.addEventListener('install', () => { void self.skipWaiting() })
self.addEventListener('activate', (event) => { event.waitUntil(self.clients.claim()) })
// Background delivery, with no page involved: the Host encrypted the JSON and
// the push service kept it until this worker could run.
self.addEventListener('push', (event) => {
  let message = {}
  if (event.data !== null && event.data !== undefined) {
    try {
      const parsed = event.data.json()
      if (parsed !== null && typeof parsed === 'object') message = parsed
    } catch {
      // Not JSON: the generic wording goes out rather than nothing at all.
    }
  }
  const title = typeof message.title === 'string' && message.title !== '' ? message.title : 'DeepSeek Harness'
  const body = typeof message.body === 'string' ? message.body : ''
  const tag = typeof message.tag === 'string' ? message.tag : ''
  const sessionId = typeof message.sessionId === 'string' ? message.sessionId : ''
  const options = { body, data: { sessionId, tag } }
  if (tag !== '') options.tag = tag
  event.waitUntil(self.registration.showNotification(title, options))
})

// The browser can rotate or revoke a subscription on its own. Re-subscribing
// needs the Host's public key, which only a page holds, so the open pages are
// asked to do it rather than a key being guessed at here.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    for (const client of windows) client.postMessage({ type: 'push-resubscribe' })
  })())
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const data = event.notification.data
  const sessionId = data && typeof data.sessionId === 'string' ? data.sessionId : ''
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const target = windows.find((client) => client.focused) ?? windows[0]
    if (target === undefined) {
      // No window is open to be told, so the app itself is the most that can be
      // done; it reopens with the chat list the user can pick from.
      await self.clients.openWindow(self.registration.scope)
      return
    }
    await target.focus()
    if (sessionId !== '') target.postMessage({ type: 'open-session', sessionId })
  })())
})
`

/**
 * The window colour, per scheme, for a document that is already open.
 *
 * The manifest tints the window before the page loads and only on install;
 * `theme-color` is what a running window and a browser tab read. Both tags are
 * scoped to a scheme on purpose: a browser reads one tag per document, and a tag
 * without `media` always matches, so an unscoped tag would shadow the other for
 * good. With both scoped, exactly one applies and the frame follows the operating
 * system, which is the scheme the app itself defaults to.
 *
 * The dark tag comes first because a browser that ignores `media` here takes the
 * first tag it finds: that one then matches the dark appearance this app is
 * normally seen in, rather than turning a dark window white.
 */
const THEME_COLOR_MARKUP = `<meta name="theme-color" content="${DARK_BACKGROUND}" media="(prefers-color-scheme: dark)">`
  + `<meta name="theme-color" content="${LIGHT_BACKGROUND}" media="(prefers-color-scheme: light)">`

/**
 * Root paint and the phone's home-indicator strip.
 *
 * Two separate problems, both outside the app's own boxes. The layout viewport
 * ends above the home indicator unless the document asks for the whole screen,
 * and the band left below it is the `html` canvas, which the app never paints:
 * it paints `body`. So the root takes the app's own theme, and `body` keeps its
 * controls out from under the system gesture.
 *
 * The root rule reads what the theme plugin's boot script already recorded rather
 * than sniffing the scheme alone, so an in-app theme choice outranks the
 * operating system. That script writes the preference itself — `light`, `dark`
 * or `system` — into `data-ds-theme-source`, so the two attribute rules cover the
 * explicit choices and the media query covers `system` and the frame before the
 * script runs. Matching the preference rather than the resolved `body` attribute
 * keeps the root correct even for the instant between the two.
 *
 * `box-sizing` is set because `body` is `height: 100%` here: without it the
 * padding would push the app below the fold instead of lifting it.
 *
 * The desktop shell is the one client that re-opens that canvas: on macOS it
 * makes the window translucent so its native vibrancy shows through, and clears
 * the root to `transparent`. Nothing paints the strip above the app's own boxes,
 * so it shows bare vibrancy — a lighter, warmer band over the app's theme. That
 * shell rule is `(0,1,1)` and this sheet lands in `<head>` *before* the app's
 * stylesheets, so the same colours are restated under a `(0,2,0)` scope for
 * `data-platform="darwin"`: specificity, not source order, keeps the root.
 */
const ROOT_STYLE = `html{background-color:${DARK_BACKGROUND}}\n`
  + `@media (prefers-color-scheme: light){html{background-color:${LIGHT_BACKGROUND}}}\n`
  + `html[data-ds-theme-source="light"]{background-color:${LIGHT_BACKGROUND}}\n`
  + `html[data-ds-theme-source="dark"]{background-color:${DARK_BACKGROUND}}\n`
  + 'body{box-sizing:border-box;padding-bottom:env(safe-area-inset-bottom,0px)}\n'
  + `:root[data-platform="darwin"]{background-color:${DARK_BACKGROUND}}\n`
  + `@media (prefers-color-scheme: light){:root[data-platform="darwin"]{background-color:${LIGHT_BACKGROUND}}}\n`
  + `:root[data-platform="darwin"][data-ds-theme-source="light"]{background-color:${LIGHT_BACKGROUND}}\n`
  + `:root[data-platform="darwin"][data-ds-theme-source="dark"]{background-color:${DARK_BACKGROUND}}\n`

/** A viewport that fills the screen, for a document that has no viewport tag. */
const VIEWPORT_CONTENT = 'width=device-width, initial-scale=1, viewport-fit=cover'

/** The document's own viewport declaration, whichever spacing it uses. */
const VIEWPORT_TAG = /<meta\b[^>]*\bname=["']viewport["'][^>]*>/i

/** Credential record that holds the session-signing secret. */
const SECRET_RECORD = 'mobile-access/session'

/** How long a signed-in browser stays signed in. */
const SESSION_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

/** How long a started sign-in may wait for the round trip through Google. */
const STATE_MAX_AGE_MS = 10 * 60 * 1000

/**
 * Credential references holding the Google OAuth client.
 *
 * The client id and the secret are both stored as references rather than read
 * from the environment once: the Settings form saves them here, and the store is
 * re-read on every use, so a corrected client takes effect on the next request
 * instead of at the next Host restart. A reference stored in the file layer
 * outranks the environment, while an untouched reference still falls through to
 * `MOBILE_ACCESS_GOOGLE_*` in `.env`.
 *
 * The id is not a secret — Google puts it in every authorization URL — but the
 * secret is, so it is written here and never echoed back to the browser.
 */
const GOOGLE_CLIENT_ID_REF = 'MOBILE_ACCESS_GOOGLE_CLIENT_ID'
const GOOGLE_CLIENT_SECRET_REF = 'MOBILE_ACCESS_GOOGLE_CLIENT_SECRET'

/**
 * Credential reference holding the Telegram bot token.
 *
 * Stored rather than read from the environment only, so the Settings form can
 * save a token without a Host restart and the store outranks `.env` while an
 * untouched reference still falls through to `MOBILE_ACCESS_TELEGRAM_BOT_TOKEN`.
 * The whole token is the authentication secret, so it is never echoed back to a
 * browser — only the bot id and a short tail, which cannot be used as a token.
 */
const TELEGRAM_TOKEN_REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'

/**
 * How long one `getMe` check may wait before Settings reports it unreachable.
 * Deliberately shorter than an ordinary call: the check answers to a click, and
 * a request that is still silent after this long is not worth the wait.
 */
const TELEGRAM_CHECK_TIMEOUT_MS = 10_000

/**
 * Credential record holding the webhook secret, and nothing else.
 *
 * A record rather than a reference because the secret is generated here, never
 * typed by the operator, and must survive a restart: Telegram keeps the copy it
 * was given, and a Host that minted a new one on boot would refuse every
 * delivery while looking correctly configured. The value is never shown to a
 * browser — the Settings card says only whether the receiver is armed.
 */
const TELEGRAM_WEBHOOK_RECORD = 'mobile-access/telegram-webhook'

/**
 * Credential record holding the Telegram accounts allowed to use the bot.
 *
 * A record rather than a credential reference because the value is a list, not
 * a secret: the Settings form writes it and the card reads it back, which a
 * reference cannot do (a stored reference is only ever reported masked). The
 * ids themselves are not secret — they are the operator's own account, and
 * knowing one grants nothing without the bot token.
 *
 * An empty list admits nobody. That is the safe direction: a bot whose owner has
 * not named an account must not answer the first stranger who finds it.
 */
const TELEGRAM_USERS_RECORD = 'mobile-access/telegram-users'

/**
 * Credential record holding the bot's echo setting.
 *
 * One flag, kept as a record of its own rather than a field of the allowlist so
 * that turning it on cannot rewrite who the bot answers: the two are edited in
 * different gestures, and a save of one must never silently change the other.
 *
 * Absent means off. A bot that mirrors a conversation into a chat the operator
 * did not ask for would be surprising in the one direction that matters: chat
 * content leaving the machine, so the switch is opt-in.
 */
const TELEGRAM_ECHO_RECORD = 'mobile-access/telegram-echo'

/**
 * Credential record holding the gesture switches.
 *
 * A record of its own, like the echo grant, so saving the bot token or the
 * allowlist cannot turn a swipe off as a side effect. The two are edited in
 * different places and a save of one must never silently change the other.
 *
 * Absent means every switch is on. The gestures are how a phone opens the chat
 * list; a missing record must not take that away, which is the opposite default
 * from the echo grant (that one ships chat content off the machine).
 */
const GESTURE_RECORD = 'mobile-access/ui-gestures'

/**
 * The switches, in the order the Settings card renders them.
 *
 * The client carries the same list. A key that exists on only one side would
 * be a switch the page can show and the Host cannot store, or the reverse.
 */
const GESTURE_FLAG_KEYS = ['edgeSwipe', 'swipeAnywhere', 'rightPanelSwipe', 'trackpadSwipe', 'backInApp', 'settingsSwipe']

/**
 * Credential record holding the Web Push keypair and the subscribed browsers.
 *
 * One record for both halves because they belong together: the private key signs
 * every delivery to every subscription, and a keypair regenerated without the
 * subscriptions would leave every phone subscribed to a sender that no longer
 * exists. The private key never leaves this machine; only the public half is
 * reported to a browser, as the `applicationServerKey` a subscription is made
 * with.
 *
 * A subscription is a push service endpoint plus the two keys that encrypt for
 * that browser. None of it is a secret of this Host — it can only be used to
 * deliver to the one browser that minted it — but it is kept in the credential
 * store anyway, because losing it silently stops that phone's notifications.
 */
const PUSH_RECORD = 'mobile-access/push'

/**
 * Chats and workspaces whose notifications are off.
 *
 * Its own record rather than a field on the push one: the mute list survives
 * dropping the keypair (a phone that unsubscribed today may subscribe again
 * tomorrow, and its muted chats are still muted), and a record the mute list
 * cannot read must not break push the way a broken push record does.
 */
const NOTIFICATION_RECORD = 'mobile-access/notifications'

/**
 * How many muted chats are asked for their titles when the page reads the list.
 *
 * Every title is a Session-controller read, and the card only needs enough rows
 * to recognise what it is unmuting; the rest keep their ids and can still be
 * unmuted from the page's own chat list.
 */
const MUTE_TITLE_LIMIT = 40

/**
 * How long one push delivery may wait for the push service.
 *
 * Short on purpose: a notification that arrives after the operator has already
 * picked up the phone is worth nothing, and a slow service must not hold a turn's
 * cleanup while it thinks. The push service keeps the message itself for
 * {@link PUSH_TTL_SECONDS}, so a phone that is briefly offline still gets it.
 */
const PUSH_TIMEOUT_MS = 10_000

/**
 * How long a finished turn waits before a push is sent for it.
 *
 * A page that is open handles the finished turn itself — and does it better: it
 * suppresses the banner for the chat the user is reading, and its click opens the
 * chat directly. So the delivery waits a moment for that page to say it has dealt
 * with the turn, and only then falls back to the push service. The wait is
 * bounded by the page's own preview grace, which is 1500 ms.
 */
const PUSH_PAGE_GRACE_MS = 2_500

/**
 * How long a push notification may wait for the chat's name.
 *
 * The name is read from the Session controller, which is a separate service and
 * may be busy; a notification is not worth holding for it, so a slow read falls
 * back to the unnamed form rather than delaying the delivery.
 */
const PUSH_TITLE_TIMEOUT_MS = 2_000

/**
 * Public address Telegram should dial, when the operator routes it themselves.
 *
 * `MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE=https://vatanuki.dedyn.io` sends
 * deliveries through the operator's own VPN node or router rule instead of the
 * Funnel authority this Host publishes on its own. Read from the environment
 * rather than the credential store because it is not a secret and is a property
 * of the deployment, like the port numbers above.
 */
const WEBHOOK_BASE_ENV = 'MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE'

/** Largest delivery body accepted; one `Update` is a few kilobytes. */
const WEBHOOK_BODY_LIMIT = 64 * 1024

/**
 * Google accounts allowed to become the owner, `MOBILE_ACCESS_GOOGLE_EMAILS`.
 *
 * An address list is not a secret and the form does not edit it, so it keeps
 * being read once from the environment.
 */
const GOOGLE_EMAILS = (process.env.MOBILE_ACCESS_GOOGLE_EMAILS ?? '')
  .split(/[\s,]+/)
  .filter((value) => value !== '')

/**
 * Locate the Tailscale CLI.
 * @returns an absolute path when a known install exists, otherwise `tailscale` for PATH lookup.
 */
function resolveCli () {
  for (const candidate of CLI_CANDIDATES) {
    if (existsSync(candidate)) return candidate
  }
  return 'tailscale'
}

/**
 * Read this node's tailnet DNS name.
 * @param cli - Tailscale CLI path.
 * @param runCommand - runs the CLI. Production passes `execFile`.
 * @returns the fully qualified name without the trailing dot, or an empty string when absent.
 */
async function readTailnetName (cli, runCommand) {
  const { stdout } = await runCommand(cli, ['status', '--json'], EXEC_OPTIONS)
  const status = JSON.parse(stdout)
  const raw = String(status?.Self?.DNSName ?? '')
  return raw.endsWith('.') ? raw.slice(0, -1) : raw
}

/**
 * Declare the forwarded tailnet authority to Connection's browser-trust fence.
 *
 * Connection keeps the configured entries in one array and re-reads it for every
 * request, so a late entry protects the authority without reloading the
 * transport. The entry is never removed: withdrawing it while a browser still
 * holds the page would turn its next request into a 403, and the array belongs
 * to Connection, not to this plugin.
 *
 * The array is a documented config value but not a member of
 * `HostConnectionHandle`, so its presence is checked rather than assumed; the
 * caller confirms the grant with {@link admitAuthority}.
 *
 * @param ctx - host context carrying the `connection` service.
 * @param authority - bare `host:port` the fence must accept.
 * @returns whether the array accepted the entry; a shape Connection would reject throws.
 */
function trustAuthority (ctx, authority) {
  if (!AUTHORITY_PATTERN.test(authority)) {
    throw new Error(`${JSON.stringify(authority)} is not a bare host[:port] authority`)
  }
  const trusted = ctx.connection?.trustedHosts
  if (!Array.isArray(trusted)) return false
  if (trusted.includes(authority)) return true
  // A frozen array would mean Connection changed its contract; fail loudly there.
  trusted.push(authority)
  return true
}

/**
 * Ask Connection whether it would admit a request for this authority.
 *
 * The policy is `anonymous` so the answer isolates the Host/Origin fence: that
 * is exactly the check the phone's later API calls have to pass, and it needs no
 * credential of its own. Emitting the same event the web server uses keeps this
 * probe honest if the fence gains another listener.
 *
 * The scheme is part of the probe: the fence compares Host and Origin through
 * WHATWG normalization, whose default ports differ per scheme, so only the
 * scheme the phone actually uses answers honestly.
 *
 * @param ctx - host context carrying `webServer` and `connection`.
 * @param authority - bare `host:port` the phone will dial.
 * @param secure - whether the phone dials `https:` rather than `http:`.
 * @returns true only when the fence admits that authority.
 */
function admitAuthority (ctx, authority, secure) {
  const url = new URL(`${secure ? 'https:' : 'http:'}//${authority}/`)
  const admission = ctx.bail(ctx.webServer, 'webserver/authorize', {
    headers: { host: authority, origin: url.origin },
    method: 'GET',
    url,
    transport: 'http',
  }, 'anonymous')
  return admission?.kind === 'allow'
}

/**
 * Whether a request may receive the entry document.
 *
 * The document holds no secret, but it must not become a page this listener
 * happily serves on any Host a rebound browser sends: only the authority the
 * serve handler publishes, plus loopback for a local check, get it. Every other
 * request continues down the pipeline and receives the fence's usual answer.
 *
 * @param host - verbatim `Host` header of the request.
 * @param authorities - the bare `host:port` values currently published, in any
 *   number: the tailnet one and the local-network one are served from the same
 *   document.
 * @returns true when this listener owns the document for that host.
 */
function entryHostAllowed (host, authorities) {
  if (typeof host !== 'string' || host === '') return false
  const name = host.toLowerCase()
  if (authorities.some((authority) => name === authority.toLowerCase())) return true
  const hostname = name.startsWith('[') ? name.slice(0, name.indexOf(']') + 1) : name.split(':')[0]
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
}

/**
 * Whether the browser says this request came from somewhere other than us.
 *
 * This repeats the second half of Connection's own check on purpose: it is the
 * half that runs *after* the Host is accepted, so a request it flags is refused
 * with a bare `forbidden` and nothing here ever sees it. A document opened by the
 * operating system reports `sec-fetch-site: cross-site`; a document in a sandbox
 * sends the literal `null` as `Origin`, which is not a URL at all. The Host is
 * compared under the Origin's scheme, as the fence does, so an omitted default
 * port is not mistaken for a different authority.
 *
 * @param headers - request headers.
 * @returns true when the fence would refuse this request on its browser markers.
 */
function foreignBrowserSource (headers) {
  if (headerValue(headers, 'sec-fetch-site') === 'cross-site') return true
  const origin = headerValue(headers, 'origin')
  if (origin === undefined) return false
  let source
  try {
    source = new URL(origin)
  } catch {
    return true
  }
  if (source.protocol !== 'http:' && source.protocol !== 'https:') return true
  const host = headerValue(headers, 'host')
  if (typeof host !== 'string' || host === '') return true
  try {
    return new URL(`${source.protocol}//${host}`).host !== source.host
  } catch {
    return true
  }
}

/**
 * Obtain the tokenized entry URL for this authority.
 *
 * Connection no longer mints one itself; the Token provider contributes to
 * `webserver/entry-url` and appends its process launch token to the base URL it
 * receives. Because the token is only exchanged for a cookie on `/`, a plain
 * root URL would be rejected by `SameSite=Strict` after a cross-site open, so
 * the base URL is this plugin's own entry document instead.
 *
 * @param ctx - host context carrying `webServer`.
 * @param baseUrl - the entry document's URL on the forwarded authority.
 * @returns the tokenized URL, or undefined when no provider offered one.
 */
function tokenizedEntryUrl (ctx, baseUrl) {
  const entries = []
  ctx.emit(ctx.webServer, 'webserver/entry-url', baseUrl, entries)
  const root = new URL(baseUrl)
  const entry = entries.find((candidate) => {
    let url
    try {
      url = new URL(candidate.url)
    } catch {
      return false
    }
    // Same origin and path, exactly one non-empty token: any other entry may
    // carry a credential this plugin must not republish.
    return url.origin === root.origin
      && url.pathname === root.pathname
      && url.searchParams.getAll('token').length === 1
      && Boolean(url.searchParams.get('token'))
  })
  return entry?.url
}

/**
 * Point the tailnet HTTPS port at the local listener.
 * @param cli - Tailscale CLI path.
 * @param target - local origin with the listening port, for example `http://127.0.0.1:51234`.
 * @param runCommand - runs the CLI. Production passes `execFile`.
 */
async function publishServe (cli, target, runCommand) {
  await runCommand(
    cli,
    ['serve', '--bg', '--yes', `--https=${String(HTTPS_PORT)}`, target],
    EXEC_OPTIONS,
  )
}

/**
 * Drop our handler for the tailnet HTTPS port. A missing handler exits non-zero
 * with "handler does not exist", which is already the desired end state.
 * @param cli - Tailscale CLI path.
 * @param runCommand - runs the CLI. Production passes `execFile`.
 */
async function withdrawServe (cli, runCommand) {
  try {
    await runCommand(cli, ['serve', `--https=${String(HTTPS_PORT)}`, 'off'], EXEC_OPTIONS)
  } catch {
    // Nothing was published, or another process already removed it.
  }
}

/**
 * Read which ports Tailscale currently funnels.
 *
 * `serve status --json` reports an `AllowFunnel` map keyed by `dns:port`, and
 * `null` when no port is public. Funnel is configured on the serve record, so a
 * later `serve --bg` for the same port silently drops it: this is what proves
 * the public half is really up rather than assumed.
 *
 * @param cli - Tailscale CLI path.
 * @param runCommand - runs the CLI. Production passes `execFile`.
 * @returns the funnelled authorities, empty when the field is absent.
 */
async function funnelledAuthorities (cli, runCommand) {
  const { stdout } = await runCommand(cli, ['serve', 'status', '--json'], EXEC_OPTIONS)
  const status = JSON.parse(stdout)
  const allowed = status?.AllowFunnel
  if (allowed === null || typeof allowed !== 'object') return []
  return Object.entries(allowed)
    .filter(([, value]) => value === true)
    .map(([key]) => key)
}

/**
 * Make the tailnet HTTPS port reachable from the internet.
 *
 * Funnel replaces the `serve` handler's exposure rather than adding to it, so it
 * is applied after every `serve --bg`; the caller confirms with
 * {@link funnelledAuthorities}.
 *
 * @param cli - Tailscale CLI path.
 * @param target - local origin to forward to, the same one `serve` uses.
 * @param runCommand - runs the CLI. Production passes `execFile`.
 */
async function publishFunnel (cli, target, runCommand) {
  await runCommand(
    cli,
    ['funnel', '--bg', '--yes', `--https=${String(HTTPS_PORT)}`, target],
    EXEC_OPTIONS,
  )
}

/**
 * Stop funnelling our port, leaving the tailnet handler alone.
 * @param cli - Tailscale CLI path.
 * @param runCommand - runs the CLI. Production passes `execFile`.
 */
async function withdrawFunnel (cli, runCommand) {
  try {
    await runCommand(cli, ['funnel', `--https=${String(HTTPS_PORT)}`, 'off'], EXEC_OPTIONS)
  } catch {
    // The port was not funnelled; that is the desired end state.
  }
}

/**
 * Whether a request came from a device in this tailnet.
 *
 * `serve` forwards the dialling node's address, so a client outside the
 * `100.64.0.0/10` range and outside this node's IPv6 prefix came in from the
 * internet, through Funnel.
 *
 * @param address - normalized client address, or undefined without a proxy.
 * @returns true for a tailnet address.
 */
function tailnetClient (address) {
  if (address === undefined) return false
  if (addressAllowed(TAILNET_CLIENTS, address)) return true
  return address.startsWith(TAILNET_IPV6_PREFIX)
}

/**
 * Decide whether the client-address allow list admits this request.
 *
 * A request without `x-forwarded-for` never crossed a proxy: it is loopback or
 * the local-network bridge, which the tailnet and Wi-Fi links already cover and
 * which this list must not lock out.
 *
 * @param headers - request headers.
 * @returns the refused client address, or undefined when the request may proceed.
 */
function refusedClient (headers) {
  const address = clientAddress(headers)
  if (address === undefined) return undefined
  if (tailnetClient(address)) return undefined
  if (ALLOWED_CLIENTS === undefined) return undefined
  if (addressAllowed(ALLOWED_CLIENTS, address)) return undefined
  return address
}

/**
 * Whether a request came in from the internet rather than from this tailnet.
 *
 * Both arrive through the same Tailscale proxy, which always writes
 * `x-forwarded-for`; only that header decides. A loopback or local-network
 * request carries no such header and is never treated as public, and a tailnet
 * address is still a device the operator owns.
 *
 * @param headers - request headers.
 * @returns true when the client is a Funnel visitor.
 */
function arrivesFromInternet (headers) {
  const address = clientAddress(headers)
  return address !== undefined && !tailnetClient(address)
}

/**
 * Whether a request is the return hop from Google.
 *
 * Only this hop, and not the start of a sign-in, is exempt from the address
 * list: the account has already been chosen by the time Google redirects back,
 * and a phone on a mobile network may have been handed a different address
 * during the round trip. Fencing that hop refused a browser that had just
 * finished signing in, which is the one thing the owner cannot recover from on
 * a phone.
 *
 * @param pathname - request path.
 * @returns true for the callback route.
 */
function googleReturn (pathname) {
  return pathname === CALLBACK_PATH
}

/**
 * Whether a request carries a valid session cookie for an authority.
 *
 * The authority is resolved by the caller, not read here: a proxy may rewrite
 * `Host`, and the cookie must be looked up under the same spelling that minted
 * it.
 *
 * @param authority - canonical authority the request arrived for.
 * @param headers - request headers.
 * @param secret - signing secret loaded at activation.
 * @returns the admitted address, or undefined when the browser must sign in.
 */
function signedInClient (authority, headers, secret) {
  const jar = parseCookies(headerValue(headers, 'cookie'))
  const value = jar[cookieNameFor(AUTH_COOKIE_PREFIX, authority)]
  if (value === undefined) return undefined
  const claims = decodeToken(value, deriveKey(secret, 'session'))
  if (claims === undefined || claims.authority !== authority) return undefined
  return typeof claims.email === 'string' ? claims.email : ''
}

/**
 * Whether Connection would prove this request to be an operator.
 *
 * A browser may hold a credential this plugin did not mint: the Token provider
 * writes its own cookie for a launch link, and asking only for this plugin's
 * cookie would send such a browser to a sign-in it does not need. The registry
 * is the same one Connection consults, so its answer is the answer that matters.
 *
 * @param ctx - host context owning the authentication registry.
 * @param request - the request being dispatched.
 * @returns true when some registered provider admits the request.
 */
function admittedByConnection (ctx, request) {
  const registry = ctx.connection?.authentication
  if (typeof registry?.authenticate !== 'function') return false
  return registry.authenticate(request)?.peer !== undefined
}

/**
 * Read the session-signing secret, creating it on first use.
 *
 * The record belongs to this plugin's own credential key, so it outlives a Host
 * restart and every browser cookie stays valid across one. A foreign or
 * truncated payload is an error rather than a silent re-key: re-keying would
 * sign out every phone without saying so.
 *
 * @param credentials - the persistent credential provider.
 * @returns the secret bytes.
 */
async function loadSigningSecret (credentials) {
  const generated = encodeSecret(randomBytes(32))
  const record = await credentials.modifyRecord(SECRET_RECORD, (current) => {
    if (current !== undefined) {
      if (current.kind !== 'grant' || typeof current.payload?.secret !== 'string') {
        throw new Error(`${SECRET_RECORD} holds a credential in an unexpected format; delete it to re-create the secret`)
      }
      return Promise.resolve(undefined)
    }
    return Promise.resolve({ kind: 'grant', payload: { version: 1, secret: generated } })
  })
  const secret = decodeSecret(record?.payload?.secret)
  if (secret === undefined) throw new Error(`${SECRET_RECORD} does not hold a usable signing secret`)
  return secret
}

/**
 * Read the webhook secret, creating it on first use.
 *
 * The value is minted here rather than configured: Telegram is given a copy when
 * the webhook is registered and echoes it back in a header on every delivery, so
 * both ends have to agree and the operator never needs to see it. It lives in a
 * record of its own because it must survive a restart — a Host that minted a
 * fresh secret on boot would refuse every delivery while looking correctly
 * configured.
 *
 * @param credentials - the persistent credential provider.
 * @returns the secret, `A-Za-z0-9_-` only.
 */
async function loadWebhookSecret (credentials) {
  const generated = newWebhookSecret()
  const record = await credentials.modifyRecord(TELEGRAM_WEBHOOK_RECORD, (current) => {
    if (current !== undefined) {
      if (current.kind !== 'grant' || typeof current.payload?.secret !== 'string' || current.payload.secret === '') {
        throw new Error(`${TELEGRAM_WEBHOOK_RECORD} holds a record in an unexpected format; delete it to re-create the secret`)
      }
      return Promise.resolve(undefined)
    }
    return Promise.resolve({ kind: 'grant', payload: { version: 1, secret: generated } })
  })
  const secret = record?.payload?.secret
  if (typeof secret !== 'string' || secret === '') {
    throw new Error(`${TELEGRAM_WEBHOOK_RECORD} does not hold a usable webhook secret`)
  }
  return secret
}

/**
 * Read the Telegram accounts allowed to use the bot.
 *
 * A record that cannot be read as a list is an error rather than an empty list:
 * "nobody allowed" and "the list is broken" both close the bot, but only one of
 * them is something the owner should fix.
 *
 * @param credentials - the persistent credential provider.
 * @returns the allowed ids, in stored order.
 */
async function readTelegramUsers (credentials) {
  const record = await credentials.readRecord(TELEGRAM_USERS_RECORD)
  if (record === undefined) return []
  const users = record?.payload?.users
  if (record.kind !== 'grant' || !Array.isArray(users)) {
    throw new Error(`${TELEGRAM_USERS_RECORD} holds a record in an unexpected format; save the list again to replace it`)
  }
  return users.map((entry) => String(entry)).filter((entry) => entry !== '')
}

/**
 * Replace the allowed Telegram accounts.
 *
 * Written through `modifyRecord` for the same reason every other record is: it
 * is the one serialised write path, so a save from two windows cannot leave a
 * half-merged list behind.
 *
 * @param credentials - the persistent credential provider.
 * @param users - the ids to store; an empty list is stored as such.
 */
async function writeTelegramUsers (credentials, users) {
  await credentials.modifyRecord(TELEGRAM_USERS_RECORD, () => Promise.resolve({
    kind: 'grant',
    payload: { version: 1, users },
  }))
}

/**
 * Read the bot's echo setting.
 *
 * Absent is off, and a record this plugin did not write is also off rather than
 * an error: the setting only decides whether a turn typed outside Telegram is
 * copied into the chat, so an unreadable one must leave that copy quiet, not
 * broken. Reading it must not throw: it is asked while a turn is being delivered,
 * and the answer to a prompt typed in Telegram does not depend on this flag.
 *
 * @param credentials - the persistent credential provider.
 * @returns whether turns that were not typed in Telegram are mirrored.
 */
async function readTelegramEcho (credentials) {
  try {
    const record = await credentials.readRecord(TELEGRAM_ECHO_RECORD)
    return record?.kind === 'grant' && record?.payload?.echo === true
  } catch {
    return false
  }
}

/**
 * Store the bot's echo setting.
 *
 * @param credentials - the persistent credential provider.
 * @param echo - whether turns that were not typed in Telegram are mirrored.
 */
async function writeTelegramEcho (credentials, echo) {
  await credentials.modifyRecord(TELEGRAM_ECHO_RECORD, () => Promise.resolve({
    kind: 'grant',
    payload: { version: 1, echo: echo === true },
  }))
}

/**
 * The six gesture switches, each defaulting on.
 *
 * Only an explicit `false` is off. A missing key, a value this plugin did not
 * write, and a record that is not a grant all read as on: the alternative is a
 * phone whose chat list can no longer be opened by the gesture it had, because
 * a record got into a shape we do not recognise.
 *
 * @param {object | undefined} payload - the stored payload, if it was a grant.
 * @returns the six flags.
 */
function gestureFlagsFrom (payload) {
  const flags = {}
  for (const key of GESTURE_FLAG_KEYS) flags[key] = payload?.[key] !== false
  return flags
}

/**
 * Read the gesture switches.
 *
 * A store that throws is reported as the defaults rather than as a failure of
 * the status route: the card is one block among several, and a broken gesture
 * record must not take the links and the bot card down with it.
 *
 * @param credentials - the persistent credential provider.
 * @returns the six flags, each a boolean.
 */
async function readGestureFlags (credentials) {
  try {
    const record = await credentials.readRecord(GESTURE_RECORD)
    if (record?.kind !== 'grant') return gestureFlagsFrom(undefined)
    return gestureFlagsFrom(record.payload)
  } catch {
    return gestureFlagsFrom(undefined)
  }
}

/**
 * Store the switches this request changed.
 *
 * The patch is merged inside `modifyRecord`, against the record that write
 * sees, not against a copy read a moment earlier. Two devices saving different
 * switches would otherwise both succeed, and the later full payload would put
 * the other switch back. The stored payload is still the whole set: a later
 * read must not mistake a key this save did not mention for "still the default".
 *
 * A record that is not a grant is replaced. A foreign kind reads as all on,
 * and a save is the moment it becomes a grant this plugin understands.
 *
 * @param credentials - the persistent credential provider.
 * @param patch - the flags this request set, and only those.
 * @returns the six flags now stored.
 */
async function writeGestureFlags (credentials, patch) {
  const record = await credentials.modifyRecord(GESTURE_RECORD, (current) => {
    const base = current?.kind === 'grant' ? gestureFlagsFrom(current.payload) : gestureFlagsFrom(undefined)
    const flags = { ...base }
    for (const key of GESTURE_FLAG_KEYS) {
      if (typeof patch?.[key] === 'boolean') flags[key] = patch[key]
    }
    const payload = { version: 1 }
    for (const key of GESTURE_FLAG_KEYS) payload[key] = flags[key] === true
    return Promise.resolve({ kind: 'grant', payload })
  })
  return gestureFlagsFrom(record?.payload)
}

/**
 * The muted chats and workspaces now stored.
 *
 * A store that throws, and a record this plugin did not write, both answer the
 * empty list plus the reason: the mute list is a courtesy, and a phone that
 * hears nothing because a record got into an unknown shape would be the worse
 * failure. The status route reports the reason, the delivery path ignores it and
 * speaks.
 *
 * @param credentials - the persistent credential provider.
 * @returns `{ sessions, workspaces }`, plus `problem` when the record could not be read.
 */
async function readMuteState (credentials) {
  try {
    const record = await credentials.readRecord(NOTIFICATION_RECORD)
    const mute = readMuteRecord(record)
    if (mute !== undefined) return mute
    if (record === undefined) return { sessions: [], workspaces: [] }
    return {
      sessions: [],
      workspaces: [],
      problem: `${NOTIFICATION_RECORD} holds a record in an unexpected format; mute a chat again to replace it`,
    }
  } catch (cause) {
    return { sessions: [], workspaces: [], problem: firstLine(cause) }
  }
}

/**
 * Mute or unmute one chat or workspace, against the record the write sees.
 *
 * The whole record is rebuilt inside `modifyRecord`, not from a copy read a
 * moment earlier: two devices pressing different mutes would otherwise both
 * succeed, and the later full payload would put the other one back. A record
 * this plugin did not write is replaced, which is also what the reported problem
 * tells the operator to do by pressing again.
 *
 * @param credentials - the persistent credential provider.
 * @param request - `{ kind, id, muted }` from {@link readMuteRequest}.
 * @returns the lists now stored.
 */
async function toggleMute (credentials, request) {
  const record = await credentials.modifyRecord(NOTIFICATION_RECORD, (current) => {
    const mute = readMuteRecord(current) ?? { sessions: [], workspaces: [] }
    return Promise.resolve(muteRecord(toggledMute(mute, request.kind, request.id, request.muted)))
  })
  return readMuteRecord(record) ?? { sessions: [], workspaces: [] }
}

/**
 * Most browsers one Host delivers to.
 *
 * A ceiling rather than a policy: the endpoint is unique per browser profile, so
 * the ordinary count is one or two. A page that subscribed in a loop would
 * otherwise grow every push payload until the push service refuses it.
 */
const PUSH_SUBSCRIPTION_LIMIT = 32

/**
 * Decode one stored push record.
 *
 * A payload this plugin did not write — or one from a future version — is not
 * repaired here: a keypair silently replaced would invalidate every subscription
 * already made with the old public key, which looks exactly like a broken phone.
 * The caller decides whether that is an error or an empty state.
 *
 * @param record - whatever the credential store returned.
 * @returns the keypair and the usable subscriptions, or undefined when the shape is foreign.
 */
function readPushRecord (record) {
  if (record === undefined) return undefined
  if (record.kind !== 'grant') return undefined
  const payload = record.payload
  if (payload === null || typeof payload !== 'object') return undefined
  if (typeof payload.publicKey !== 'string' || payload.publicKey === '') return undefined
  if (typeof payload.privateKey !== 'string' || payload.privateKey === '') return undefined
  const stored = Array.isArray(payload.subscriptions) ? payload.subscriptions : []
  return {
    keys: { publicKey: payload.publicKey, privateKey: payload.privateKey },
    // A subscription the browser has since revoked still looks well-formed, so
    // nothing is dropped here on a guess: a refused endpoint is removed on the
    // first delivery the push service refuses.
    subscriptions: stored.map((entry) => readSubscription(entry)).filter((entry) => entry !== undefined),
  }
}

/**
 * The stored VAPID keypair and subscriptions, without creating either.
 *
 * Read on every delivery rather than cached: a phone that subscribed a minute
 * ago must get the next notification, and a page that unsubscribed must stop
 * getting them, both without a Host restart.
 *
 * @param credentials - the persistent credential provider.
 * @returns the keys and subscriptions; both empty when nothing was stored yet.
 * @throws when the record exists but cannot be read as a push record.
 */
async function readPushState (credentials) {
  const record = await credentials.readRecord(PUSH_RECORD)
  if (record === undefined) return { keys: undefined, subscriptions: [] }
  const decoded = readPushRecord(record)
  if (decoded === undefined) {
    throw new Error(`${PUSH_RECORD} holds a record in an unexpected format; delete it to re-create the keypair`)
  }
  return decoded
}

/**
 * The keypair, minted on first use.
 *
 * A browser cannot subscribe without the public key, so the first subscription
 * is what creates the pair. It lives in the credential store because the phone's
 * subscription is bound to it: a pair regenerated on boot would make every
 * stored subscription undeliverable.
 *
 * @param credentials - the persistent credential provider.
 * @returns the keypair and subscriptions in effect.
 */
async function ensurePushState (credentials) {
  const generated = generateVapidKeys()
  const record = await credentials.modifyRecord(PUSH_RECORD, (current) => {
    if (current === undefined) {
      return Promise.resolve({
        kind: 'grant',
        payload: { version: 1, ...generated, subscriptions: [] },
      })
    }
    if (readPushRecord(current) === undefined) {
      throw new Error(`${PUSH_RECORD} holds a record in an unexpected format; delete it to re-create the keypair`)
    }
    return Promise.resolve(undefined)
  })
  const decoded = readPushRecord(record)
  if (decoded === undefined) throw new Error(`${PUSH_RECORD} does not hold a usable keypair`)
  return decoded
}

/**
 * Store one browser's subscription, replacing any earlier one for the endpoint.
 *
 * Keyed by endpoint rather than appended: Chrome re-issues the same endpoint on
 * every `subscribe()`, and an appended copy would deliver the same notification
 * twice. A page that re-subscribes after the keys rotated also replaces the entry
 * instead of keeping a copy that no longer decrypts.
 *
 * @param credentials - the persistent credential provider.
 * @param subscription - a validated `{ endpoint, keys }`.
 * @returns the state after the write.
 */
async function savePushSubscription (credentials, subscription) {
  const record = await credentials.modifyRecord(PUSH_RECORD, (current) => {
    const decoded = readPushRecord(current)
    if (decoded === undefined) {
      throw new Error(`${PUSH_RECORD} holds a record in an unexpected format; delete it to re-create the keypair`)
    }
    const others = decoded.subscriptions.filter((entry) => entry.endpoint !== subscription.endpoint)
    return Promise.resolve({
      kind: 'grant',
      payload: {
        version: 1,
        ...decoded.keys,
        // Newest first, so a browser dropped by the ceiling is the one that
        // subscribed longest ago rather than the one in the operator's hand.
        subscriptions: [subscription, ...others].slice(0, PUSH_SUBSCRIPTION_LIMIT),
      },
    })
  })
  const decoded = readPushRecord(record)
  if (decoded === undefined) throw new Error(`${PUSH_RECORD} does not hold a usable keypair`)
  return decoded
}

/**
 * Forget one browser's subscription.
 *
 * @param credentials - the persistent credential provider.
 * @param endpoint - the push service URL to drop.
 * @returns the state after the write; unchanged when nothing matched.
 */
async function deletePushSubscription (credentials, endpoint) {
  const record = await credentials.modifyRecord(PUSH_RECORD, (current) => {
    const decoded = readPushRecord(current)
    if (decoded === undefined) return Promise.resolve(undefined)
    const kept = decoded.subscriptions.filter((entry) => entry.endpoint !== endpoint)
    if (kept.length === decoded.subscriptions.length) return Promise.resolve(undefined)
    return Promise.resolve({
      kind: 'grant',
      payload: { version: 1, ...decoded.keys, subscriptions: kept },
    })
  })
  return readPushRecord(record) ?? { keys: undefined, subscriptions: [] }
}

/**
 * Read a delivery body, refusing one larger than any `Update`.
 *
 * The web server hands a route handler a live `IncomingMessage` and reads
 * nothing on its own, so the body is consumed here. The limit is applied while
 * reading rather than afterwards: an unbounded body would otherwise be buffered
 * in full before the check that rejects it.
 *
 * @param request - the incoming request.
 * @param limit - largest body accepted, in bytes.
 * @returns the body as text.
 */
async function readWebhookBody (request, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) {
      const error = new Error(`the delivery body is larger than ${String(limit)} bytes`)
      error.code = 'too-large'
      throw error
    }
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

/**
 * Exchange an authorization code for Google's identity token.
 *
 * The code is useless to anyone else: PKCE binds it to the verifier this Host
 * generated, and the client secret is known only here.
 *
 * The client is a parameter rather than a module constant because it can change
 * while the Host runs: the Settings form saves it to the credential store, and
 * the store is re-read on every use.
 *
 * @param options.code - authorization code from the callback.
 * @param options.redirectUri - exactly the URI the sign-in started with.
 * @param options.verifier - PKCE verifier stored with the sign-in state.
 * @param options.clientId - OAuth client id in effect.
 * @param options.clientSecret - OAuth client secret in effect.
 * @returns Google's token response.
 */
async function exchangeCode ({ code, redirectUri, verifier, clientId, clientSecret }) {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
    code_verifier: verifier,
  })
  const response = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  })
  const payload = await response.json().catch(() => undefined)
  if (!response.ok) {
    const reason = payload?.error_description ?? payload?.error ?? `HTTP ${String(response.status)}`
    throw new Error(`Google refused the code exchange: ${String(reason)}`)
  }
  return payload
}

/**
 * Read one credential.
 *
 * The store is authoritative and already consults the environment layers, so a
 * value saved by the Settings form outranks the launching environment and `.env`
 * without this code knowing about either.
 *
 * @param credentials - the mounted credential provider.
 * @param ref - reference to read.
 * @returns the trimmed non-empty value, or an empty string.
 */
async function readCredential (credentials, ref) {
  const resolved = await credentials.resolve(ref)
  const value = resolved?.value
  if (typeof value === 'string' && value.trim() !== '') return value.trim()
  return ''
}

/**
 * The Google OAuth client currently in effect.
 *
 * Read on every use rather than at activation: the Settings form writes both
 * values to the credential store, and a corrected client must take effect on
 * the next sign-in instead of at the next Host restart.
 *
 * @param ctx - host context carrying `credentials`.
 * @returns the client id and secret; either is empty while unconfigured.
 */
async function readGoogleClient (ctx) {
  const [clientId, clientSecret] = await Promise.all([
    readCredential(ctx.credentials, GOOGLE_CLIENT_ID_REF),
    readCredential(ctx.credentials, GOOGLE_CLIENT_SECRET_REF),
  ])
  return { clientId, clientSecret }
}

/**
 * Presence facts for one credential, safe to send to a browser.
 *
 * `describe` never returns the value itself: a stored credential comes back as a
 * provider-masked preview, and the source says which layer answered. A store that
 * refuses is reported as unconfigured with the reason, not thrown: the form has
 * to render either way.
 *
 * @param credentials - the mounted credential provider.
 * @param ref - reference to describe.
 * @returns configured/source/masked plus an optional problem.
 */
async function describeCredential (credentials, ref) {
  try {
    const info = await credentials.describe(ref)
    return {
      configured: info?.configured === true,
      source: typeof info?.source === 'string' ? info.source : undefined,
      writable: info?.writable !== false,
      masked: typeof info?.masked === 'string' ? info.masked : undefined,
    }
  } catch (cause) {
    return { configured: false, writable: false, problem: firstLine(cause) }
  }
}

/**
 * Ask Google whether it knows this OAuth client and accepts its secret.
 *
 * The check spends no sign-in and reveals no secret: it sends the client to the
 * token endpoint with a deliberately unusable authorization code. Google
 * authenticates the client first, so the answer separates the three cases it can
 * be — unknown id, wrong secret, accepted client:
 *
 *   - `invalid_client` + "not found" → no such client id;
 *   - any other `invalid_client`    → the id exists but the secret is wrong;
 *   - any other refusal (`invalid_grant`, `invalid_request`,
 *     `redirect_uri_mismatch`)      → the client and secret were accepted, and
 *     the code is what Google disliked — which is what this code is for.
 *
 * The token endpoint does not answer whether the redirect URI is registered; a
 * `redirect_uri_mismatch` here is a bonus report, not a check the sign-in can
 * rely on. That is stated in the Settings hint.
 *
 * @param options.clientId - client id to test.
 * @param options.clientSecret - client secret to test.
 * @param options.redirectUri - registered callback, or undefined when unknown.
 * @returns `{ ok, status, detail }`, where status is `ok`, `client-id`, `secret`,
 *   `redirect` or `unreachable`.
 */
async function checkGoogleClient ({ clientId, clientSecret, redirectUri }) {
  // A code that can never be redeemed, and a verifier shaped the way Google
  // requires: a malformed one would be refused before the client is read.
  const code = randomBytes(24).toString('base64url')
  const { verifier } = createPkce()
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
    client_secret: clientSecret,
    code_verifier: verifier,
  })
  if (typeof redirectUri === 'string' && redirectUri !== '') body.set('redirect_uri', redirectUri)
  let response
  try {
    response = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    })
  } catch (cause) {
    return { ok: false, status: 'unreachable', detail: firstLine(cause) }
  }
  const payload = await response.json().catch(() => undefined)
  const error = typeof payload?.error === 'string' ? payload.error : ''
  const description = typeof payload?.error_description === 'string' ? payload.error_description : ''
  const detail = description !== '' ? description : error !== '' ? error : `HTTP ${String(response.status)}`
  if (response.ok) return { ok: true, status: 'ok', detail }
  if (error === 'invalid_client') {
    const missing = /not found|unknown/i.test(description)
    return { ok: false, status: missing ? 'client-id' : 'secret', detail }
  }
  if (error === 'redirect_uri_mismatch') return { ok: false, status: 'redirect', detail }
  // The client and its secret passed: the code is what Google refused.
  return { ok: true, status: 'ok', detail }
}

/**
 * Escape text for the small standalone pages this plugin writes itself.
 *
 * The bodies carry values this plugin did not author — a Google error string, a
 * client address — so they are escaped rather than trusted.
 *
 * @param value - any value to render as text.
 * @returns HTML with the significant characters replaced.
 */
function escapeHtml (value) {
  return String(value).replace(/[&<>"']/g, (character) => {
    switch (character) {
      case '&': return '&amp;'
      case '<': return '&lt;'
      case '>': return '&gt;'
      case '"': return '&quot;'
      default: return '&#39;'
    }
  })
}

/**
 * Answer a request with a short page a phone can read.
 *
 * @param response - the Node response.
 * @param options.status - HTTP status.
 * @param options.title - first line.
 * @param options.body - explanation.
 * @param options.headers - extra headers.
 */
function writePage (response, { status, title, body, headers = {} }) {
  const html = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<body style="margin:0;font:16px/1.5 -apple-system,system-ui,sans-serif;padding:2rem">
<h1 style="font-size:1.15rem">${escapeHtml(title)}</h1>
<p>${escapeHtml(body)}</p>
`
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'text/html; charset=utf-8',
    'referrer-policy': 'no-referrer',
    ...headers,
  })
  response.end(html)
}

/**
 * Put `viewport-fit=cover` into the document's viewport declaration.
 *
 * The index is the frontend's own file, so the tag is already there and must be
 * edited rather than added: a browser reads the first `viewport` tag and ignores
 * the rest, and this runs after the frontend's `<base>` insertion has already
 * happened. Only `viewport-fit` is touched — the rest of the content is the
 * document's, and a shell that changes it keeps working. A document with no
 * viewport tag gets one, so the rule still holds if the shell stops shipping it
 * (the entry and error pages are built elsewhere and are not passed through here).
 *
 * @param html - index document.
 * @returns the same document with a covering viewport.
 */
function coverViewport (html) {
  const tag = VIEWPORT_TAG.exec(html)
  if (tag === null) {
    return html.replace(/<head(?:\s[^>]*)?>/i, (open) => `${open}<meta name="viewport" content="${VIEWPORT_CONTENT}">`)
  }
  // A tag without a `content` attribute cannot be extended, so it is replaced.
  const content = /\bcontent\s*=\s*("([^"]*)"|'([^']*)')/i.exec(tag[0])
  if (content === null) {
    return html.replace(tag[0], `<meta name="viewport" content="${VIEWPORT_CONTENT}">`)
  }
  const value = content[2] ?? content[3] ?? ''
  if (/(?:^|[,\s])viewport-fit\s*=/i.test(value)) {
    // The document already decides; changing someone else's choice is not ours.
    return html
  }
  const next = `${value.trim().replace(/,\s*$/, '')}, viewport-fit=cover`
  const quote = content[0].at(content[0].indexOf('=') + 1)
  return html.replace(tag[0], tag[0].replace(content[0], `content=${quote}${next}${quote}`))
}

/**
 * Scheme the browser used, as the terminating proxy reported it.
 *
 * The listener in front of a Funnel request speaks plain HTTP; only the proxy is
 * TLS. The OAuth redirect URI must therefore be built from what the browser
 * dialled, not from what this process accepted.
 *
 * @param headers - request headers.
 * @param fallback - scheme to assume for a direct request.
 * @returns `https` or `http`.
 */
function requestScheme (headers, fallback) {
  const forwarded = headerValue(headers, 'x-forwarded-proto')
  if (forwarded === 'https') return 'https'
  if (forwarded === 'http') return 'http'
  return fallback
}

/**
 * Address of the harness web server as a client should dial it.
 *
 * A listener configured for a wildcard is unreachable as written, so the hop
 * falls back to loopback, which it always accepts.
 * @param host - the web server's configured bind address.
 * @returns an address literal a request can actually be sent to.
 */
function upstreamHost (host) {
  if (typeof host !== 'string' || host === '' || host === '0.0.0.0' || host === '::' || host === '*') {
    return '127.0.0.1'
  }
  return host
}

/**
 * Origin `tailscale serve` should forward to for this listener.
 * @param host - the web server's configured bind address.
 * @returns a loopback origin when the server binds every interface.
 */
function targetOrigin (host) {
  const bound = upstreamHost(host)
  return bound.includes(':') ? `http://[${bound}]` : `http://${bound}`
}

/**
 * Open the local-network listener on the first port that is free.
 *
 * Only a busy port is skipped: any other failure (an address this machine no
 * longer holds, a refused bind) is the real answer and is reported as is, so a
 * misconfigured `DSH_MOBILE_LAN_PORT` cannot hide behind the fallbacks.
 *
 * @param address - IPv4 literal to bind.
 * @param upstreamAddress - address the harness web server actually bound.
 * @param upstreamPort - port of the harness web server to forward to.
 * @returns the bridge, with the port it actually bound.
 */
async function openBridge (address, upstreamAddress, upstreamPort) {
  let failure
  for (const port of LAN_PORTS) {
    try {
      return await createLanBridge({ address, port, upstream: { host: upstreamAddress, port: upstreamPort } })
    } catch (cause) {
      if (cause?.code === 'EADDRINUSE' || cause?.code === 'EACCES') {
        failure = cause
        continue
      }
      throw cause
    }
  }
  throw new Error(`no free port for the local-network listener on ${address} (tried ${LAN_PORTS.join(', ')}): ${firstLine(failure)}`)
}

/**
 * Render the link as a scalable QR code.
 * @param text - the tokenized entry URL.
 * @returns a unit-cell path and the side length of the square view box.
 */
function qrPayload (text) {
  const grid = encode(text, 'M')
  const quiet = 2
  const size = grid.length
  const parts = []
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      if (grid[y][x]) parts.push(`M${String(x + quiet)} ${String(y + quiet)}h1v1h-1z`)
    }
  }
  return { total: size + quiet * 2, path: parts.join('') }
}

/**
 * First line of a thrown value, for display in Settings.
 * @param cause - any thrown value.
 * @returns a single-line message.
 */
function firstLine (cause) {
  const message = cause instanceof Error ? cause.message : String(cause)
  const stderr = typeof cause === 'object' && cause !== null ? cause.stderr : undefined
  const text = typeof stderr === 'string' && stderr.trim() !== '' ? stderr : message
  return text.split('\n').find((line) => line.trim() !== '') ?? 'unknown error'
}

/** Error class or name only — never log {@link firstLine} from webhook handling. */
function errorKind (cause) {
  if (cause instanceof Error) {
    const name = typeof cause.name === 'string' && cause.name !== '' ? cause.name : undefined
    const ctor = typeof cause.constructor?.name === 'string' ? cause.constructor.name : undefined
    return name ?? ctor ?? 'Error'
  }
  if (cause === null) return 'null'
  return typeof cause
}

/**
 * Write through the same logger line shape as the Telegram bot runtime.
 *
 * On DSH hosts the plugin `ctx.logger` and the bot’s own operational lines
 * share this channel; plain `mobile access: Telegram …` lines did not show up in
 * host logs during live runs.
 *
 * @param logger - host logger from `apply` or the injected bot context.
 * @param message - single-line payload; never includes secrets or error text.
 */
function logTelegramBot (logger, message) {
  try {
    logger?.warn?.(`mobile access: telegram bot: ${message}`)
  } catch {
    // Best effort and must not break delivery handling.
  }
}

/**
 * Whether `path` is one the download link is allowed to name.
 *
 * The same shapes the page refuses: a relative path, a network prefix, and a
 * control character. An absolute path is the file itself, so there is no root
 * to escape from; the route stays owner-only.
 *
 * @param {unknown} path
 * @returns {path is string}
 */
function isDownloadPath (path) {
  if (typeof path !== 'string' || path === '') return false
  if (!/^([/\\]|[A-Za-z]:[/\\])/u.test(path)) return false
  if (/^[/\\]{2}/u.test(path)) return false
  if (/[\u0000-\u001f\u007f]/u.test(path)) return false
  return true
}

/**
 * `Content-Disposition` for a download, naming the file the path ends with.
 *
 * Quotes and backslashes in the legacy filename are replaced so the header
 * stays one line. `filename*` keeps the original name, including characters
 * the quoted form cannot carry.
 *
 * @param {string} filePath
 * @returns {string}
 */
function downloadDisposition (filePath) {
  const name = basename(filePath)
  const ascii = name.replace(/[^ -~]/g, '_').replace(/["\\]/g, '_')
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`
}

/**
 * A short plain answer for a download the route will not start.
 *
 * @param {number} status
 * @param {string} text
 * @returns {Response}
 */
function downloadRefusal (status, text) {
  return new Response(text, {
    status,
    headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' },
  })
}

/**
 * Stream one regular file with no size cap.
 *
 * `HEAD` reports the length and sends no body, so a client can learn the size
 * without reading it. `GET` hands the disk stream to the response: the Fetch
 * bridge writes each chunk as it arrives and waits when the socket is full,
 * so the file is not assembled in memory first.
 *
 * @param {Request} request
 * @returns {Promise<Response>}
 */
export async function serveOwnedFile (request) {
  const filePath = new URL(request.url).searchParams.get('path')
  if (!isDownloadPath(filePath)) return downloadRefusal(400, 'absolute path required')
  let info
  try {
    info = await stat(filePath)
  } catch (cause) {
    const code = typeof cause === 'object' && cause !== null ? cause.code : undefined
    if (code === 'ENOENT') return downloadRefusal(404, 'not found')
    if (code === 'EACCES' || code === 'EPERM') return downloadRefusal(403, 'unreadable')
    return downloadRefusal(500, 'unreadable')
  }
  if (!info.isFile()) return downloadRefusal(403, 'not a regular file')
  const headers = {
    'cache-control': 'no-store',
    'content-type': 'application/octet-stream',
    'content-length': String(info.size),
    'content-disposition': downloadDisposition(filePath),
    'x-content-type-options': 'nosniff',
  }
  if (request.method === 'HEAD') return new Response(null, { headers })
  const nodeStream = createReadStream(filePath)
  const abort = () => { nodeStream.destroy() }
  if (request.signal.aborted) nodeStream.destroy()
  else request.signal.addEventListener('abort', abort, { once: true })
  nodeStream.once('close', () => { request.signal.removeEventListener('abort', abort) })
  return new Response(Readable.toWeb(nodeStream), { headers })
}

/**
 * Install the tailnet and public publications, the sign-in, the entry document
 * and the Settings route.
 *
 * @param ctx - host Cordis context with `webServer`, `connection`,
 *   `credentials` and `loader`. Cordis also passes the plugin config as a
 *   second argument; it is not read here.
 */
export async function apply (ctx) {
  /**
   * How one Tailscale CLI invocation is run.
   *
   * One runner for `status`, `serve` and `funnel`. The default is `execFile`:
   * a missing CLI still fails the publication instead of inventing a tailnet
   * name. A test may have installed another runner with `setTailscaleCommand`.
   */
  const runCommand = tailscaleCommandOverride ?? execFileAsync

  /**
   * Secret that signs this plugin's own cookies.
   *
   * Read once, because the authentication provider runs synchronously on every
   * request and cannot await the credential store. A failure here disables the
   * Google sign-in only: the token links keep working, and the Settings card
   * says why.
   */
  let sessionSecret
  let secretProblem
  try {
    sessionSecret = await loadSigningSecret(ctx.credentials)
  } catch (cause) {
    secretProblem = firstLine(cause)
  }

  /**
   * The owner every signed-in browser acts as.
   *
   * One Peer for all of them, as the Token provider does: the cookie names the
   * address that signed in, not a separate operator, and this workspace has one
   * owner.
   */
  const ownerPeer = ctx.connection.createPeer({ principal: { kind: 'owner' } })

  /**
   * The OAuth client the sign-in would use right now, and why it cannot be
   * offered.
   *
   * Resolved on every call rather than remembered: the Settings form writes both
   * values to the credential store, and saving them is what turns the sign-in on,
   * with no restart.
   *
   * @returns the client in effect and a sentence naming what is missing, when
   *   something is.
   */
  const signInState = async () => {
    const { clientId, clientSecret } = await readGoogleClient(ctx)
    const configured = clientId !== '' && clientSecret !== ''
    let problem
    if (!configured) {
      problem = 'Save the Google OAuth Client ID and Client secret in the "Google sign-in" card of this section '
        + '(or set MOBILE_ACCESS_GOOGLE_CLIENT_ID and MOBILE_ACCESS_GOOGLE_CLIENT_SECRET): without them the internet '
        + 'link cannot sign anybody in.'
    } else if (GOOGLE_EMAILS.length === 0) {
      problem = 'Set MOBILE_ACCESS_GOOGLE_EMAILS to the Google address allowed in, then restart DeepSeek Harness.'
    } else if (sessionSecret === undefined) {
      problem = `The sign-in secret could not be loaded: ${String(secretProblem)}`
    }
    return { clientId, clientSecret, configured, problem }
  }

  /** What the Settings section renders for the tailnet publication. */
  const view = {
    state: 'starting',
    authority: undefined,
    url: undefined,
    qr: undefined,
    message: undefined,
    /**
     * The public half of the same authority: Funnel plus the Google sign-in.
     *
     * Kept apart from `state` because the two fail apart — Funnel is a Tailscale
     * setting that a later `serve` can drop, while the tailnet link keeps working
     * either way.
     */
    public: { state: 'starting', url: undefined, message: undefined },
  }

  /**
   * The local-network publication, tracked apart from `view` on purpose: it
   * needs no Tailscale, so a missing CLI or a node signed out of the tailnet
   * must not report the Wi-Fi link as failed.
   */
  const lanView = {
    state: 'starting',
    authority: undefined,
    url: undefined,
    qr: undefined,
    message: undefined,
  }

  /** Local origin currently forwarded by our serve handler, once published. */
  let publishedTarget
  /**
   * Whether the public link has been reported in the log.
   *
   * Not a publication flag: whether Funnel is up is re-read from Tailscale on
   * every pass, never taken from this plugin's memory.
   */
  let announcedPublic = false
  /** The bound local-network listener and the address it listens on. */
  let bridge
  let lanAddress
  /** Port of the harness listener the bridge forwards to, when it is open. */
  let lanUpstream
  /**
   * Failed attempts per publication.
   *
   * Counted apart so one half cannot starve the other: a machine with no
   * Tailscale must keep its Wi-Fi link, and a half that keeps failing must stop
   * spawning a CLI process every interval, while its sibling stays up.
   */
  const attempts = { tailnet: 0, lan: 0 }
  let announced = false
  let announcedLan = false
  // Serialize publications: the poll, the status route and the retry button share one tail.
  let queue = Promise.resolve()

  /**
   * Record a failure for the Settings section, dropping the link it replaces.
   * @param target - `view` or `lanView`.
   * @param cause - any thrown value.
   * @param authority - the authority the publication was about, when known.
   */
  const markFailed = (target, cause, authority) => {
    Object.assign(target, {
      state: 'error',
      authority,
      url: undefined,
      qr: undefined,
      message: firstLine(cause),
    })
    if (target === view) {
      // The public half has no authority of its own: without the tailnet
      // publication it has nothing to ride on, and a card left on `starting`
      // would promise a link that is not coming.
      Object.assign(view.public, { state: 'error', url: undefined, message: firstLine(cause) })
    }
    return target
  }

  /**
   * Drop the local-network listener.
   *
   * A publication that cannot hand out a working link must not leave a port
   * answering 403, and a network that went away must not keep a socket bound to
   * an address this machine no longer holds.
   */
  const closeBridge = async () => {
    const active = bridge
    bridge = undefined
    lanAddress = undefined
    lanUpstream = undefined
    if (active !== undefined) await active.close()
  }

  /**
   * Publish the public half of the tailnet authority.
   *
   * Funnel rides on the serve record of the same port, so it is applied after
   * every `serve --bg`, and the record itself is then read back: `funnel` can
   * report success while `AllowFunnel` still lacks the port, and the Settings
   * card must not claim a public link that does not exist.
   *
   * A port Funnel cannot publish on is not an error: the tailnet link keeps
   * working and the card says why the public half is unavailable.
   */
  const settleFunnel = async () => {
    const target = publishedTarget
    const authority = view.authority
    if (view.state !== 'serving' || target === undefined || typeof authority !== 'string') return
    if (!FUNNEL_PORTS.has(HTTPS_PORT)) {
      Object.assign(view.public, {
        state: 'error',
        url: undefined,
        message: `Tailscale Funnel publishes only on ports 443, 8443 and 10000, so ${authority} stays on the tailnet.`,
      })
      return
    }
    const cli = resolveCli()
    try {
      // Read before writing: on the steady path this is one short CLI call, and
      // it catches a Funnel another `serve` invocation silently downgraded.
      if (!(await funnelledAuthorities(cli, runCommand)).includes(authority)) {
        await publishFunnel(cli, target, runCommand)
        if (!(await funnelledAuthorities(cli, runCommand)).includes(authority)) {
          throw new Error(`Tailscale reports ${authority} as tailnet-only after enabling Funnel for it.`)
        }
      }
    } catch (cause) {
      Object.assign(view.public, { state: 'error', url: undefined, message: firstLine(cause) })
      return
    }
    Object.assign(view.public, {
      state: 'serving',
      url: `https://${authority}${LOGIN_PATH}`,
      message: undefined,
    })
  }

  // A reload disposes this fiber while a publication is still awaiting the
  // Tailscale CLI. Reading the required service then throws, and an unhandled
  // rejection is a fatal load failure. Treat a stopped fiber like a listener
  // that has not bound yet.
  const readWebServer = () => {
    try {
      return ctx.webServer
    } catch (error) {
      if (error instanceof Error && error.message.includes('inactive context')) return undefined
      throw error
    }
  }

  const settleTailnet = async () => {
    const server = readWebServer()
    const port = server?.port
    if (server === undefined || port === undefined) {
      // The listener has not bound yet; the poll publishes once it does.
      return view
    }
    const target = `${targetOrigin(server.host)}:${String(port)}`
    if (publishedTarget === target && view.state === 'serving') return view
    const cli = resolveCli()
    let dns
    try {
      dns = await readTailnetName(cli, runCommand)
    } catch (cause) {
      return markFailed(view, cause)
    }
    if (dns === '') return markFailed(view, new Error('Tailscale reports no tailnet DNS name for this node.'))
    const authority = `${dns}:${String(HTTPS_PORT)}`
    // Trust first, publish second: the authority is unreachable until the serve
    // handler exists, while the reverse order would reject the first requests
    // that race the publication.
    let granted
    try {
      granted = trustAuthority(ctx, authority)
    } catch (cause) {
      return markFailed(view, cause, authority)
    }
    if (!granted) {
      return markFailed(view, new Error(
        `This Connection build does not expose the trustedHosts list, so ${authority} cannot be admitted and the `
        + 'link would answer 403. Add the tailnet name to the connection row of the profile patch instead.',
      ), authority)
    }
    if (!admitAuthority(ctx, authority, true)) {
      return markFailed(view, new Error(
        `Connection still refuses ${authority} after the runtime grant, so the phone would receive 403 on every `
        + 'API call. Add the tailnet name to the connection row of the profile patch instead.',
      ), authority)
    }
    // No token means the Token provider is not mounted: publishing would hand out
    // a link nobody can sign in with.
    const url = tokenizedEntryUrl(ctx, `https://${authority}${ENTRY_PATH}`)
    if (url === undefined) {
      return markFailed(view, new Error(
        'No tokenized entry URL was offered for this authority, so the link cannot sign a phone in. '
        + 'Mount the authentication-token provider, then retry.',
      ), authority)
    }
    try {
      await publishServe(cli, target, runCommand)
    } catch (cause) {
      return markFailed(view, cause, authority)
    }
    publishedTarget = target
    Object.assign(view, { state: 'serving', authority, url, qr: qrPayload(url), message: undefined })
    return view
  }

  /**
   * Open the local-network listener and mint its entry link.
   *
   * The listener itself is harmless until the fence accepts the authority it
   * publishes: every request it forwards is judged by the same Host and Origin
   * checks as a loopback one, so a missing grant costs the link, not the
   * isolation. The listener is therefore bound first and withdrawn again when
   * the grant or the token is missing.
   */
  const settleLan = async () => {
    const server = readWebServer()
    const port = server?.port
    if (server === undefined || port === undefined) return lanView
    const address = detectLanAddress()
    if (address === undefined) {
      // The network this link was built for is gone, or this machine never had
      // one; either way there is no address to hand out. Report it rather than
      // leaving the card waiting forever.
      await closeBridge()
      return markFailed(lanView, new Error('This machine is on no private IPv4 network, so a phone on the same Wi-Fi has no address to dial.'))
    }
    if (bridge !== undefined && lanAddress === address && lanUpstream === port) {
      if (lanView.state === 'serving') return lanView
    } else {
      // A different address means the machine changed networks; the old socket
      // is bound to an address that no longer exists. A different port means the
      // harness listener restarted, and the bridge would forward into nothing.
      await closeBridge()
      let created
      try {
        created = await openBridge(address, upstreamHost(server.host), port)
      } catch (cause) {
        return markFailed(lanView, cause)
      }
      bridge = created
      lanAddress = address
      lanUpstream = port
    }
    const authority = bridge.origin.slice('http://'.length)
    // Trust first, publish second, as for the tailnet: a link handed out before
    // the fence admits its authority answers 403.
    let granted
    try {
      granted = trustAuthority(ctx, authority)
    } catch (cause) {
      await closeBridge()
      return markFailed(lanView, cause, authority)
    }
    if (!granted) {
      await closeBridge()
      return markFailed(lanView, new Error(
        `This Connection build does not expose the trustedHosts list, so ${authority} cannot be admitted and the `
        + 'link would answer 403. Add the address to the connection row of the profile patch instead.',
      ), authority)
    }
    if (!admitAuthority(ctx, authority, false)) {
      await closeBridge()
      return markFailed(lanView, new Error(
        `Connection still refuses ${authority} after the runtime grant, so the phone would receive 403 on every `
        + 'API call. Add the address to the connection row of the profile patch instead.',
      ), authority)
    }
    const url = tokenizedEntryUrl(ctx, `${bridge.origin}${ENTRY_PATH}`)
    if (url === undefined) {
      await closeBridge()
      return markFailed(lanView, new Error(
        'No tokenized entry URL was offered for this authority, so the link cannot sign a phone in. '
        + 'Mount the authentication-token provider, then retry.',
      ), authority)
    }
    Object.assign(lanView, { state: 'serving', authority, url, qr: qrPayload(url), message: undefined })
    return lanView
  }

  /**
   * Run both publications on one tail.
   *
   * The tailnet half gets a retry budget: each attempt spawns the Tailscale CLI,
   * and a failed one waits for an explicit retry instead of repeating forever.
   *
   * The local-network half is not budgeted. Its failure is usually transient —
   * the machine is between networks for a while, or has no address yet — and
   * recovering costs one socket, so it keeps being retried at the slow health
   * pace even after its fast attempts are spent. That is what lets a laptop
   * change networks and get its Wi-Fi link back without a manual retry.
   *
   * @param options.force - forget the budgets, for the retry button.
   */
  const settle = async ({ force = false } = {}) => {
    if (force) {
      attempts.tailnet = 0
      attempts.lan = 0
    }
    if (attempts.tailnet <= RETRY_LIMIT) {
      await settleTailnet()
      attempts.tailnet = view.state === 'serving' ? 0 : attempts.tailnet + 1
      // After settleTailnet, never before: a `serve --bg` on the same port drops
      // Funnel, so the public half has to be re-applied on every pass.
      await settleFunnel()
    }
    await settleLan()
    attempts.lan = lanView.state === 'serving' ? 0 : attempts.lan + 1
    return view
  }

  const enqueue = (options) => {
    const run = () => settle(options)
    queue = queue.then(run, run)
    return queue
  }

  /**
   * Presence facts for the two OAuth values, without ever reading the secret
   * back into the browser.
   *
   * The id is not a secret and is echoed so the form can show what is saved; the
   * secret only ever comes back as the provider's masked preview.
   *
   * @returns `{ clientId, secret }`, each `{ configured, source, masked, writable }`.
   */
  const googleState = async () => {
    const [id, secret] = await Promise.all([
      describeCredential(ctx.credentials, GOOGLE_CLIENT_ID_REF),
      describeCredential(ctx.credentials, GOOGLE_CLIENT_SECRET_REF),
    ])
    return { clientId: id, secret }
  }

  /**
   * The Telegram bot token currently in effect, and where it came from.
   *
   * Read on every call for the same reason the OAuth client is: the Settings
   * form writes the credential store, and a saved token has to take effect
   * without restarting the Host. The value itself never leaves this function —
   * only the masked preview, which names the bot id and four tail characters.
   *
   * @returns `{ token, configured, source, masked, writable, problem }`.
   */
  const telegramState = async () => {
    const described = await describeCredential(ctx.credentials, TELEGRAM_TOKEN_REF)
    let token = ''
    if (described.configured) {
      try {
        token = await readCredential(ctx.credentials, TELEGRAM_TOKEN_REF)
      } catch (cause) {
        return { token: '', ...described, problem: firstLine(cause) }
      }
    }
    // A stored value that is not a token is reported as unconfigured: the bot
    // cannot start from it, and saying "configured" would explain nothing.
    const parsed = token === '' ? undefined : normaliseBotToken(token)
    if (parsed !== undefined && !parsed.ok) {
      return { token: '', configured: false, source: described.source, writable: described.writable, problem: parsed.problem }
    }
    return {
      token: parsed === undefined ? '' : parsed.token,
      configured: parsed !== undefined,
      source: described.source,
      writable: described.writable,
      // The provider masks only a value this machine stores; an environment
      // layer reports presence alone, so a `.env` token gets no preview either.
      // The mask names the bot id and four tail characters, never the secret.
      masked: parsed === undefined || described.source !== 'file' ? undefined : maskBotToken(parsed.token),
    }
  }

  /**
   * The flat block the Settings form reads, built in one place so the status
   * route and the save answer cannot drift apart.
   *
   * The saved id is echoed because it is public; the secret is reported as
   * presence and a provider-masked preview only.
   *
   * @param google - `{ clientId, secret }` descriptors.
   * @param clientId - the id currently in effect.
   * @param callback - the redirect URI the OAuth client must have registered.
   * @returns the `public.google` object.
   */
  const googleFacts = (google, clientId, callback) => ({
    clientId,
    clientIdConfigured: google.clientId.configured,
    clientIdSource: google.clientId.source,
    clientIdWritable: google.clientId.writable,
    secretConfigured: google.secret.configured,
    secretSource: google.secret.source,
    secretWritable: google.secret.writable,
    secretMasked: google.secret.masked,
    callback,
  })

  /**
   * What `getMe` said about the saved token, once it has been asked.
   *
   * Only a display fact — the bot's `@username` — so Settings can show which bot
   * is connected. It is dropped whenever the token is replaced or forgotten, and
   * never holds the token itself.
   */
  let botIdentity

  /**
   * The allowlist as the card shows it.
   *
   * A record the store cannot read is reported as broken rather than as an empty
   * list: both close the bot, but only one of them is fixed by saving the list
   * again, and the card has to say which it is.
   *
   * @returns `{ users, problem? }`.
   */
  const telegramUsersFacts = async () => {
    try {
      return { users: await readTelegramUsers(ctx.credentials) }
    } catch (cause) {
      return { users: [], problem: firstLine(cause) }
    }
  }

  /**
   * The `public.telegram` block: presence, masked preview, and which bot answered.
   *
   * Built here so the status route and the save answer report the same shape.
   * The token itself has no field in this object and must not gain one: the form
   * writes it, nothing reads it back.
   *
   * @param state - `{ configured, source, masked, writable, problem }` from {@link telegramState}.
   * @returns the block the card renders.
   */
  const telegramFacts = async (state) => ({
    configured: state.configured === true,
    source: state.source,
    masked: state.masked,
    writable: state.writable,
    problem: state.problem,
    username: botIdentity?.username,
    name: botIdentity?.name,
    // The Telegram accounts the bot answers. Echoed because the card has to show
    // what is stored in the very field the operator edits; an id is not a secret,
    // and without it the form could not tell an empty list from a broken one.
    users: await telegramUsersFacts(),
    // Whether turns the operator did not start from Telegram are mirrored.
    // A prompt written in the chat is answered either way. Reported so the card
    // has one source of truth for the switch it shows, and off when the store
    // cannot say otherwise.
    echo: await readTelegramEcho(ctx.credentials),
    // Where Telegram is told to deliver, and whether that arrangement is in
    // place: a saved token with no webhook is a bot that never answers, and the
    // card has to say so rather than showing the token as working.
    webhook: {
      state: webhookView.state,
      url: webhookView.url,
      source: webhookView.source,
      message: webhookView.message,
      // Named so the card can explain where to point the setting, without
      // shipping the value itself.
      baseVariable: WEBHOOK_BASE_ENV,
    },
  })

  /**
   * Learn which bot the stored token belongs to, once.
   *
   * Called at activation and after a successful check, so the card can name the
   * bot without every status read spending a request. A token saved while this
   * Host runs is named by the save answer itself; one saved earlier is named
   * here, and a token that is absent or refused simply leaves no name.
   *
   * @returns the identity, or undefined when there is none to learn.
   */
  const loadBotIdentity = async () => {
    try {
      const { token, configured } = await telegramState()
      if (configured !== true) {
        botIdentity = undefined
        return undefined
      }
      const answer = await readBotIdentity(token, { timeoutMs: TELEGRAM_CHECK_TIMEOUT_MS })
      botIdentity = answer.ok ? answer.bot : undefined
    } catch {
      // A store or network failure here costs only the name on the card.
      botIdentity = undefined
    }
    return botIdentity
  }

  /**
   * The webhook secret, minted on first use and then kept for the process.
   *
   * Both ends must hold the same value: it is written to Telegram when the
   * webhook is registered and echoed back in a header on every delivery. It is
   * cached because the receiver checks it on each delivery, and a store read per
   * update would be the slowest part of answering a message.
   *
   * @returns the secret, or undefined when the store refused one.
   */
  let webhookSecret
  let webhookSecretProblem
  const ensureWebhookSecret = async () => {
    if (webhookSecret !== undefined) return webhookSecret
    try {
      webhookSecret = await loadWebhookSecret(ctx.credentials)
      webhookSecretProblem = undefined
      return webhookSecret
    } catch (cause) {
      webhookSecretProblem = firstLine(cause)
      return undefined
    }
  }

  /**
   * What this Host last arranged with Telegram, as the Settings card reports it.
   *
   * `state` is `idle` when there is no token to arrange anything for, `serving`
   * when Telegram was told where to deliver, and `error` with a `message` when it
   * could not be told — which is the difference between "the bot is silent" and
   * "the bot was never reachable", and the only place that difference is visible.
   *
   * `bot` records which bot the arrangement belongs to. A webhook and a chat menu
   * button live on the bot, not on this Host, so a token swapped for another
   * bot's has to register them again; a regenerated token for the same bot leaves
   * them in place, which is why the key is the id alone.
   */
  const webhookView = {
    state: 'idle',
    url: undefined,
    source: undefined,
    message: undefined,
    bot: undefined,
  }

  /**
   * Which bot a token belongs to, as a cache key.
   *
   * The identity the Bot API uses is the number before the colon; it appears in
   * every bot link and is not a secret. The suffix is never part of a key, so no
   * cache can leak it and a regenerated token still matches its own bot.
   */
  const botKeyOf = (token) => {
    const colon = token.indexOf(':')
    return colon === -1 ? token : token.slice(0, colon)
  }

  /**
   * The address Telegram is told to dial, or the reason there is none.
   *
   * Two sources, in this order: `MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE`, for an
   * owner who publishes through a router or a VPN node, and the Funnel authority,
   * which is the one address this Host has already proved reachable from the
   * internet. Neither is guessed at: an address Telegram cannot dial leaves a
   * saved token that looks configured and answers nothing.
   */
  const webhookAddress = () => {
    const configured = process.env[WEBHOOK_BASE_ENV]
    if (typeof configured === 'string' && configured.trim() !== '') {
      const parsed = normaliseWebhookBase(configured)
      if (!parsed.ok) return { problem: `${WEBHOOK_BASE_ENV}: ${parsed.problem}` }
      return {
        base: parsed.base,
        host: parsed.host,
        port: parsed.port,
        url: webhookUrl(parsed.base),
        source: 'env',
      }
    }
    const authority = view.authority
    if (typeof authority !== 'string' || authority === '') {
      return {
        problem: 'No public address is published yet, so Telegram has nowhere to deliver. '
          + `Set ${WEBHOOK_BASE_ENV} to an HTTPS address that reaches this Host.`,
      }
    }
    if (view.public.state !== 'serving') {
      return {
        problem: `Tailscale Funnel is not serving https://${authority}/, so Telegram cannot reach it. `
          + `Set ${WEBHOOK_BASE_ENV}, or fix the Funnel publication.`,
      }
    }
    const parsed = normaliseWebhookBase(`https://${authority}`)
    if (!parsed.ok) return { problem: `The published address cannot carry a webhook: ${parsed.problem}` }
    return {
      base: parsed.base,
      host: parsed.host,
      port: parsed.port,
      url: webhookUrl(parsed.base),
      source: 'funnel',
    }
  }

  /**
   * Register the receiver URL with Telegram, or withdraw it, once.
   *
   * Serialised because the lifecycle tick and a Settings save can arrive
   * together, and two `setWebhook` calls racing would leave the losing answer
   * reported. Every outcome is recorded instead of thrown: a bot that cannot be
   * reached is a fact the card must show, not a reason to fail activation.
   *
   * @returns the reported view.
   */
  let webhookPending
  // The input-row button is repaired on a slow beat, not on every tick: each pass
  // costs a `getChatMenuButton` per allowlisted chat, and the tick repeats on the
  // health interval. Kept outside the serialised body so the answer outlives one
  // pass.
  const MENU_RECHECK_MS = 60 * 1000
  let menuCheckedFor
  let menuCheckedAt = 0
  const settleWebhook = () => {
    const run = async () => {
      const state = await telegramState()
      if (state.configured !== true) {
        // No token, nothing to register for; a webhook left from an earlier token
        // is deleted where that token is still known (see the settings route).
        Object.assign(webhookView, {
          state: 'idle',
          url: undefined,
          source: undefined,
          message: undefined,
          bot: undefined,
          menuBot: undefined,
        })
        return webhookView
      }
      // Which bot this arrangement belongs to: a webhook and a menu button live
      // on the bot, not on this Host, so a swap to another bot's token has to
      // register them again even when the public address is unchanged.
      const bot = botKeyOf(state.token)
      const address = webhookAddress()
      if (address.problem !== undefined) {
        Object.assign(webhookView, { state: 'error', url: undefined, source: undefined, message: address.problem })
        return webhookView
      }
      // Telegram dials the operator's own name, so the Connection fence has to
      // admit that authority — otherwise the route answers 403 and the bot looks
      // mute while Telegram reports the deliveries as successful.
      const authority = address.port === 443 ? address.host : `${address.host}:${String(address.port)}`
      try {
        if (!trustAuthority(ctx, authority)) {
          Object.assign(webhookView, {
            state: 'error',
            url: address.url,
            source: address.source,
            message: `This Connection build does not expose the trustedHosts list, so ${authority} cannot be `
              + 'admitted; add it to the connection row of the profile patch instead.',
          })
          return webhookView
        }
      } catch (cause) {
        Object.assign(webhookView, { state: 'error', url: address.url, source: address.source, message: firstLine(cause) })
        return webhookView
      }
      // Two different buttons are in play, and only one of them is this Host's to
      // write. The one beside the input field takes exactly one value from the
      // Bot API, so it is spent on the command list: the commands this bot
      // publishes are only discoverable there, while the Mini App also hangs off
      // the bot's profile as its Main Web App — a @BotFather setting, not an API
      // call, which is why the chat-list button is not written here.
      //
      // A chat uses its own button when it has one, and only falls back to the
      // value set without a `chat_id`. So setting the inherited button once is not
      // enough: a chat that received an override — or lost its button to a client
      // reset — keeps answering `default`, and the set call that created the
      // inherited value reports success either way. The allowlisted chats are
      // read back and repaired, on a slow beat rather than every tick.
      //
      // Arranged after the webhook and retried on its own, so a refused button is
      // fixed on the next beat without spending a `setWebhook` on every tick and
      // resetting the delivery queue.
      const settleMenu = async (token) => {
        const chats = await readTelegramUsers(ctx.credentials).catch((cause) => {
          logTelegramBot(ctx.logger, `could not read the allowed Telegram accounts: ${errorKind(cause)}`)
          return []
        })
        // The identity of one check: another bot or another allowlist makes the
        // previous answer meaningless.
        const identity = `${bot}\n${chats.join(',')}`
        if (menuCheckedFor === identity && Date.now() - menuCheckedAt < MENU_RECHECK_MS) return
        menuCheckedFor = identity
        menuCheckedAt = Date.now()
        if (webhookView.menuBot !== bot) {
          const menu = await setChatMenuButton({ token, button: COMMAND_MENU_BUTTON })
          if (menu.ok) Object.assign(webhookView, { menuBot: bot })
          else logTelegramBot(ctx.logger, `refused the command menu button: ${menu.description}`)
        }
        for (const chatId of chats) {
          const current = await getChatMenuButton({ token, chatId })
          if (!current.ok) {
            logTelegramBot(ctx.logger, `could not read the menu button of one chat: ${current.description}`)
            continue
          }
          if (current.button.type === 'commands') continue
          const fixed = await setChatMenuButton({ token, chatId, button: COMMAND_MENU_BUTTON })
          if (!fixed.ok) {
            logTelegramBot(ctx.logger, `refused the command menu button in one chat: ${fixed.description}`)
          }
        }
      }
      // Already arranged for this exact URL and this bot: the tick calls this every
      // beat, and re-registering would spend a Bot API call and reset the delivery
      // queue.
      if (webhookView.state === 'serving' && webhookView.url === address.url && webhookView.bot === bot) {
        await settleMenu(state.token)
        return webhookView
      }
      const secret = await ensureWebhookSecret()
      if (secret === undefined) {
        Object.assign(webhookView, {
          state: 'error', url: address.url, source: address.source, message: webhookSecretProblem,
        })
        return webhookView
      }
      const answer = await setWebhook({
        token: state.token,
        url: address.url,
        secretToken: secret,
        allowedUpdates: DEFAULT_ALLOWED_UPDATES,
      })
      if (!answer.ok) {
        Object.assign(webhookView, {
          state: 'error',
          url: address.url,
          source: address.source,
          message: `Telegram refused the webhook: ${answer.description}`,
        })
        return webhookView
      }
      Object.assign(webhookView, {
        state: 'serving', url: address.url, source: address.source, message: undefined, bot,
      })
      await settleMenu(state.token)
      return webhookView
    }
    webhookPending = (webhookPending ?? Promise.resolve()).then(run, run)
    return webhookPending
  }

  /**
   * Withdraw the webhook this Host registered, if one is still known.
   *
   * Used when the token is forgotten and when the plugin is disposed: Telegram
   * would otherwise keep redelivering to a path that no longer answers, which
   * looks exactly like a broken bot. Best effort — the token may be gone.
   *
   * A webhook lives on the bot, not on this Host, so holding the token is not
   * proof of authorship: another installation with the same token (a disposable
   * test profile, a second machine) registers the same bot and expects to keep
   * receiving updates. Withdrawing blindly silences that installation, which is
   * exactly the broken bot this call exists to prevent. The withdrawal is
   * therefore limited to the arrangement this process made itself: nothing is
   * deleted unless the recorded view names this bot and Telegram still reports
   * the URL that was written. A stale arrangement from an earlier process is
   * repaired by the lifecycle tick, which re-registers the same URL instead of
   * destroying another Host's delivery.
   */
  const clearWebhook = async () => {
    const forget = () => Object.assign(webhookView, {
      state: 'idle', url: undefined, source: undefined, message: undefined, bot: undefined, menuBot: undefined,
    })
    const state = await telegramState().catch(() => undefined)
    if (state === undefined || state.configured !== true) {
      forget()
      return
    }
    const owned = webhookView.bot !== undefined
      && webhookView.bot === botKeyOf(state.token)
      && typeof webhookView.url === 'string'
    if (!owned) {
      forget()
      return
    }
    const registered = await getWebhookInfo({ token: state.token }).catch(() => undefined)
    if (registered === undefined || registered.ok !== true || registered.info.url !== webhookView.url) {
      // Telegram points elsewhere now, so what would be deleted is no longer the
      // arrangement this process made.
      forget()
      return
    }
    try {
      await deleteWebhook({ token: state.token })
    } catch {
      // A withdrawal that failed costs a redelivery, not a working bot.
    }
    forget()
  }

  /**
   * The bot runtime, once the services it needs are mounted.
   *
   * Undefined until then: the receiver still acknowledges deliveries, but an
   * update that arrives without a runtime is refused loudly rather than acted on
   * halfway.
   */
  let botRuntime

  /**
   * Tell the sender something went wrong without details — used when the runtime
   * is not mounted yet or `handle` threw before answering.
   *
   * @param update - classified update from {@link readUpdate}.
   * @param path - log tag: `premount` or `handle`.
   */
  const briefWebhookReply = async (update, path) => {
    if (update.kind !== 'message' && update.kind !== 'callback') return
    const chatType = update.chatType || ''
    if (chatType !== 'private') {
      logTelegramBot(ctx.logger, `brief webhook reply suppressed path=${path} reason=not-private`)
      return
    }
    let allowed
    try {
      allowed = await readTelegramUsers(ctx.credentials)
    } catch {
      logTelegramBot(ctx.logger, 'brief webhook reply allowlist unreadable')
      return
    }
    if (allowed !== undefined && !isAllowedUser(update.userId, allowed)) {
      logTelegramBot(ctx.logger, `brief webhook reply suppressed path=${path} reason=not-allowlisted`)
      return
    }
    let token = ''
    try {
      token = (await telegramState()).token
    } catch (cause) {
      logTelegramBot(ctx.logger, `brief webhook reply token state failed path=${path} error=${errorKind(cause)}`)
    }
    if (token === '') {
      logTelegramBot(ctx.logger, `brief webhook reply skipped path=${path} reason=no-token`)
      return
    }
    const messages = botMessages(update.locale)
    const text = path === 'premount' ? messages.botRuntimeLoading : messages.settingsHandleFailed
    try {
      if (update.kind === 'callback' && update.callbackId !== '') {
        await answerCallbackQuery({ token, callbackId: update.callbackId, text })
      } else if (update.kind === 'message' && update.chatId !== '') {
        await sendMessage({ token, chatId: update.chatId, text })
      }
    } catch {
      // Best effort: the HTTP response is already acknowledged.
    }
  }

  /**
   * The bot runtime, mounted once the services it talks to exist.
   *
   * It needs the Session controller (prompt, cancel, model selection), the file
   * uploads (photos and documents become turn attachments) and the question
   * service (approvals and `ask-user` prompts are asked in the chat). Those are
   * separate plugins and may be mounted after this one, so the runtime is built
   * from an injected context rather than from `apply`'s own: a bot that started
   * before them would refuse every message for the first turns of a boot.
   *
   * A Session reports to the chat bound to it. A Session with no binding reports
   * to every allowlisted account, so a desktop turn is not silent. `readToken`
   * re-reads the credential store on every call, so a token saved in Settings
   * starts working without a restart.
   */
  ctx.inject(['sessionController', 'fileUploads', 'userQuestions'], (botCtx) => {
    const runtime = createTelegramBot({
      ctx: botCtx,
      readToken: async () => (await telegramState()).token,
      readUsers: () => readTelegramUsers(ctx.credentials),
      // Read on every prompt and every finished turn, so a switch flipped in
      // Settings takes effect without a restart. Never rejects: an unreadable
      // setting leaves the bot quiet rather than costing an answer.
      readEcho: () => readTelegramEcho(ctx.credentials),
      // The same mute record the page and the push path read: a chat silenced in
      // the GUI must not keep mirroring into Telegram. Read when a message would
      // leave rather than cached, so a mute applies to the turn already running.
      readMuted: (sessionId) => mutedNow(sessionId),
      // The same switch that hides the team workspace from Classic Agent mode.
      // Absent on a Host without DS Bot, and then every chat stays listed.
      readTeamHidden: () => {
        const roster = ctx.get('dsBotRoster')
        if (typeof roster?.hiddenTeamWorkspace !== 'function') return undefined
        return roster.hiddenTeamWorkspace()
      },
      // The archive is the Workspace registry's own set, the same one the Host's
      // step gate reads. It is read through the outer context because the
      // injected context names only the three services the bot cannot work
      // without, and the registry may still be starting: `ctx.get` answers
      // undefined until its fiber is active, which is why the runtime asks again
      // on every list instead of storing the answer.
      readArchive: () => ctx.get('workspaceRegistry'),
      logger: ctx.logger,
    })
    botCtx.effect(() => {
      const stop = runtime.start()
      botRuntime = runtime
      return () => {
        // Cleared before stopping: a delivery that arrives while the listeners
        // are being removed must see "no runtime" and say so, not reach a bot
        // whose services are already gone.
        if (botRuntime === runtime) botRuntime = undefined
        stop()
      }
    })
  })

  /**
   * Answer one Telegram delivery.
   *
   * The rules are the platform's: a `POST` only, a constant-time comparison of
   * the secret header (a delivery that does not carry the secret never reaches a
   * parser), a body limit applied while reading, and an acknowledgement written
   * before the update is handled — Telegram redelivers an update whose delivery
   * did not answer in time, and a slow turn would then run twice.
   */
  const handleWebhookDelivery = async (request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' })
      response.end('method not allowed\n')
      return
    }
    const secret = await ensureWebhookSecret()
    if (secret === undefined || !verifyWebhookSecret(request.headers, secret)) {
      // No body and no detail: whoever guessed the path learns only that they
      // guessed wrong, not which part of it was wrong.
      response.writeHead(401, { 'cache-control': 'no-store' })
      response.end()
      return
    }
    let text
    try {
      text = await readWebhookBody(request, WEBHOOK_BODY_LIMIT)
    } catch (cause) {
      const tooLarge = cause?.code === 'too-large'
      response.writeHead(tooLarge ? 413 : 400, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      response.end(tooLarge ? 'too large\n' : 'unreadable body\n')
      return
    }
    let update
    try {
      update = JSON.parse(text)
    } catch {
      response.writeHead(400, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      response.end('not json\n')
      return
    }
    response.writeHead(200, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
    response.end('ok\n')
    const update_ = readUpdate(update)
    if (update_.kind === 'ignored') return
    const runtime = botRuntime
    if (runtime === undefined) {
      logTelegramBot(ctx.logger, `update ${update_.kind} arrived before bot runtime mounted`)
      await briefWebhookReply(update_, 'premount')
      return
    }
    try {
      await runtime.handle(update_)
    } catch (cause) {
      runtime.warn(`update handle failed path=handle error=${errorKind(cause)}`)
      await briefWebhookReply(update_, 'handle')
    }
  }

  /**
   * The `push` block: whether this Host can deliver, and to how many browsers.
   *
   * `supported` is about the Host, not the phone: it is true once a keypair
   * exists or can be minted, which is what a browser needs before it can
   * subscribe. The browser's own share — an HTTPS origin with a service worker —
   * is answered by the page, because only it can see `navigator.serviceWorker`.
   *
   * The public key is reported because `pushManager.subscribe()` takes it as
   * `applicationServerKey`; the private half has no field here and must not gain
   * one.
   *
   * @returns the block the notification card renders.
   */
  const pushFacts = async () => {
    try {
      const state = await readPushState(ctx.credentials)
      return {
        supported: true,
        publicKey: state.keys?.publicKey,
        subscriptions: state.subscriptions.length,
      }
    } catch (cause) {
      // A broken record closes pushing rather than the whole card: the page still
      // notifies while it is open, and the message says what to delete.
      return { supported: false, publicKey: undefined, subscriptions: 0, problem: firstLine(cause) }
    }
  }

  /**
   * The last non-empty assistant message of each running turn.
   *
   * `turn/end` carries the reason and nothing else, so the words have to be kept
   * from the `assistant/message` events that precede it. Entries are dropped when
   * the turn ends, and a new turn in the same chat starts empty, so the map holds
   * one string per chat that is answering at this moment.
   */
  const pushAnswers = new Map()

  /**
   * When an open page last said it had dealt with a finished turn, per chat.
   *
   * An open page already notices the finished turn — and does it better, since it
   * knows whether the operator is reading that chat — so its report is what keeps
   * the phone from being woken for an answer already on screen. The report is a
   * courtesy: a page that cannot send it costs a duplicate, and both notifications
   * carry the same tag, so the browser replaces one with the other.
   */
  const pushHandled = new Map()

  /**
   * Deliver one notification to every subscribed browser.
   *
   * Refused endpoints are dropped from the record as they are met: a browser that
   * cleared its data keeps an endpoint that no longer exists, and a push service
   * answers 404 or 410 for exactly that case. Any other failure is counted and
   * left alone — a service having a bad minute must not unsubscribe a phone.
   *
   * @param message - JSON body for the worker: `{ title, body, sessionId }`.
   * @returns how many subscriptions were delivered to, refused as gone, or failed.
   */
  const deliverPush = async (message) => {
    const counts = { sent: 0, gone: 0, failed: 0 }
    let state
    try {
      state = await readPushState(ctx.credentials)
    } catch (cause) {
      ctx.logger.warn(`mobile access: push notifications are unavailable: ${firstLine(cause)}`)
      counts.failed = 1
      return counts
    }
    if (state.keys === undefined || state.subscriptions.length === 0) return counts
    const subject = pushSubject(view.public.url === undefined ? undefined : view.authority)
    for (const subscription of state.subscriptions) {
      let request
      try {
        request = buildPushRequest({ subscription, keys: state.keys, subject, message })
      } catch (cause) {
        ctx.logger.warn(`mobile access: a push message could not be encrypted: ${firstLine(cause)}`)
        counts.failed += 1
        continue
      }
      let response
      try {
        response = await fetch(request.url, {
          method: 'POST',
          headers: request.headers,
          body: request.body,
          signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
        })
      } catch (cause) {
        ctx.logger.warn(`mobile access: a push delivery failed: ${firstLine(cause)}`)
        counts.failed += 1
        continue
      }
      if (response.ok) {
        counts.sent += 1
        continue
      }
      if (response.status === 404 || response.status === 410) {
        counts.gone += 1
        try {
          await deletePushSubscription(ctx.credentials, subscription.endpoint)
        } catch (cause) {
          ctx.logger.warn(`mobile access: a dead push subscription could not be dropped: ${firstLine(cause)}`)
        }
        continue
      }
      ctx.logger.warn(`mobile access: a push service refused a message with HTTP ${String(response.status)}`)
      counts.failed += 1
    }
    return counts
  }

  /**
   * The chat name a notification carries.
   *
   * The projection the chat list renders, read on demand rather than from a
   * cached copy: a chat renamed a moment ago must be announced under its new
   * name. A Host without the Session controller simply has no name to offer, and
   * the phone shows its own fallback.
   *
   * @param session - the Session whose turn ended.
   * @returns the title, or an empty string when there is none.
   */
  const titleOf = async (session) => {
    try {
      const controller = ctx.get('sessionController')
      if (controller !== undefined && typeof controller.projections === 'function') {
        const value = await controller.projections(
          { sessionId: session.id },
          AbortSignal.timeout(PUSH_TITLE_TIMEOUT_MS),
        )
        if (value?.kind === 'sequenced') {
          const title = value.values?.title
          if (typeof title === 'string' && title.trim() !== '') return title.trim()
        }
      }
    } catch {
      // A title is a courtesy; the answer's own words are the real news.
    }
    try {
      const titles = ctx.get('sessionTitle')
      if (titles !== undefined && typeof titles.get === 'function') {
        const snapshot = titles.get(session)
        if (typeof snapshot?.title === 'string' && snapshot.title.trim() !== '') return snapshot.title.trim()
      }
    } catch {
      // Same: an optional service that refused costs only the heading.
    }
    return ''
  }

  /**
   * The workspaces that account for one chat.
   *
   * The registry is what says a chat belongs to a workspace — its projected
   * `sessionIds` are already filtered by the canonical cwd index — so a workspace
   * mute silences exactly the chats that workspace shows. It is looked up on each
   * delivery rather than cached: a chat opened in a muted workspace a minute ago
   * must be silent on its first finished turn, and one that moved out must speak
   * again, both without a Host restart.
   *
   * @param sessionId - the chat a notification is about.
   * @returns the ids of the workspaces containing it; empty when none or when the registry is unavailable.
   */
  const workspaceIdsOf = (sessionId) => {
    try {
      const registry = ctx.get('workspaceRegistry')
      if (registry === undefined || typeof registry.list !== 'function') return []
      return registry
        .list()
        .filter((workspace) => Array.isArray(workspace.sessionIds) && workspace.sessionIds.includes(sessionId))
        .map((workspace) => workspace.id)
    } catch {
      // A registry that refused costs the workspace share of the mute list only:
      // a muted chat of its own stays muted.
      return []
    }
  }

  /**
   * Whether a chat's notifications are off, read at the moment it would speak.
   *
   * Read on every delivery rather than cached: a mute pressed a minute ago must
   * apply to the next finished turn without a restart, and the page's own banner
   * consults the same record, so the two halves agree.
   *
   * @param sessionId - the chat about to announce an answer or a prompt.
   * @returns whether the notification must stay silent.
   */
  const mutedNow = async (sessionId) => {
    const mute = await readMuteState(ctx.credentials)
    return isMuted(mute, sessionId, workspaceIdsOf(sessionId))
  }

  /**
   * The mute lists as both the card and the page need them.
   *
   * The workspaces are all of them, muted or not, because the card offers a
   * switch for each; the chats are only the muted ones, because the card's job is
   * to bring them back. `effective` carries the chats a muted workspace silences
   * at read time, which is the answer for a session the page's own snapshot does
   * not contain yet (a chat archived into a muted workspace, for example).
   *
   * @returns the block the status route and the notification route both report.
   */
  const notificationFacts = async () => {
    const mute = await readMuteState(ctx.credentials)
    let workspaces = []
    try {
      const registry = ctx.get('workspaceRegistry')
      if (registry !== undefined && typeof registry.list === 'function') workspaces = registry.list()
    } catch {
      workspaces = []
    }
    const effective = new Set(mute.sessions)
    const workspaceList = workspaces.map((workspace) => {
      const muted = mute.workspaces.includes(workspace.id)
      if (muted) for (const id of workspace.sessionIds) effective.add(id)
      return { id: workspace.id, title: workspace.title, muted }
    })
    const titled = mute.sessions.slice(0, MUTE_TITLE_LIMIT)
    const mutedChats = await Promise.all(titled.map(async (id) => ({ id, title: await titleOf({ id }) })))
    for (const id of mute.sessions.slice(MUTE_TITLE_LIMIT)) mutedChats.push({ id, title: '' })
    return {
      sessions: [...mute.sessions],
      workspaces: [...mute.workspaces],
      effective: [...effective],
      workspaceList,
      mutedChats,
      ...(mute.problem === undefined ? {} : { problem: mute.problem }),
    }
  }

  /** Status payload for the Settings section; never cached by the browser. */
  const payload = async () => {
    const signIn = await signInState()
    const signInProblemText = signIn.problem
    const google = await googleState()
    const telegram = await telegramState()
    // The one URI the OAuth client must have registered: the Funnel sign-in
    // page's own origin, read over TLS. Reported so the form can show it and the
    // console can be filled in from here without guessing the hostname.
    const callback = typeof view.authority === 'string'
      ? `https://${view.authority}${CALLBACK_PATH}`
      : undefined
    return Response.json({
      // Either link is usable on its own, so the summary follows the whole.
      ok: view.state === 'serving' || lanView.state === 'serving',
      state: view.state,
      authority: view.authority,
      url: view.url,
      qr: view.qr,
      message: view.message,
      // The public half: Funnel, the client allow list and the Google sign-in.
      // Funnel is applied whether or not the sign-in is ready — the gate is what
      // refuses an unsigned browser — so the block reports both apart: whether
      // the internet is answered, and whether anybody can be let in.
      public: {
        state: view.public.state,
        url: view.public.url,
        message: view.public.message,
        allowIps: ALLOW_IPS,
        signIn: signInProblemText === undefined,
        signInMessage: signInProblemText,
        // What the sign-in would use right now, so the form can show what is
        // stored without shipping the secret back.
        google: googleFacts(google, signIn.clientId, callback),
      },
      lan: {
        state: lanView.state,
        authority: lanView.authority,
        url: lanView.url,
        qr: lanView.qr,
        message: lanView.message,
      },
      // The bot's own block, apart from the publications: it needs no listener
      // and no certificate, only outbound access to the Bot API.
      telegram: await telegramFacts(telegram),
      // Background delivery: whether this Host has a keypair to make
      // subscriptions with, and how many browsers are subscribed.
      push: await pushFacts(),
      // The gesture switches, so the page can put back what was stored without
      // a second route for the read. Absent in the store is reported as on.
      gestures: await readGestureFlags(ctx.credentials),
      // Which chats and workspaces are muted, so the card can show and undo
      // them; the page reads the same block on its own route, without the
      // publications this one republishes.
      notifications: await notificationFacts(),
    }, { headers: { 'cache-control': 'no-store' } })
  }

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE_PATH,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method === 'POST') {
        // An explicit retry forgets the previous failure and republishes. The
        // local-network listener survives a retry: only its reported failure is
        // cleared, because its socket is still the one this machine holds.
        publishedTarget = undefined
        view.state = 'starting'
        if (lanView.state === 'error') lanView.state = 'starting'
        await enqueue({ force: true })
      } else {
        await queue
      }
      return payload()
    },
  }), 'mobile-access: settings route')

  /**
   * Save and check the Google OAuth client.
   *
   * A route of its own, apart from the status route, because a `POST` there is
   * the retry button: saving a client must not republish anything, and checking
   * one must not spawn the Tailscale CLI.
   *
   * Exact routes are reachable only by the owner Peer, so the secret never
   * crosses a wider audience — and the response carries it back only as the
   * provider's masked preview.
   *
   * The body is JSON: `{ action: 'save' | 'check', clientId?, clientSecret? }`.
   * An empty `clientId` clears it; an empty `clientSecret` leaves the stored one
   * alone, so a form that shows only a masked preview cannot erase the secret by
   * submitting blank.
   */
  ctx.effect(() => ctx.connection.fetch.register({
    path: OAUTH_ROUTE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const reply = (body, status = 200) => Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store' },
      })
      let body
      try {
        body = await request.json()
      } catch {
        return reply({ ok: false, message: 'The request body is not JSON.' }, 400)
      }
      if (body === null || typeof body !== 'object') return reply({ ok: false, message: 'Empty request.' }, 400)
      const action = typeof body.action === 'string' ? body.action : ''
      if (action !== 'save' && action !== 'check') {
        return reply({ ok: false, message: 'Unknown action.' }, 400)
      }
      const typedId = typeof body.clientId === 'string' ? body.clientId.trim() : undefined
      const typedSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : undefined
      // The one URI Google must have registered: the Funnel sign-in page's
      // origin, which is the tailnet authority read over TLS. Reported to the
      // form so the value can be copied into the Google console as is.
      const callback = typeof view.authority === 'string'
        ? `https://${view.authority}${CALLBACK_PATH}`
        : undefined
      const credentials = ctx.credentials

      if (action === 'save') {
        if (typeof credentials.set !== 'function' || typeof credentials.unset !== 'function') {
          return reply({ ok: false, message: 'The mounted credential provider cannot store values, so they cannot be saved here.' }, 503)
        }
        const written = []
        try {
          if (typedId !== undefined) {
            if (typedId === '') {
              await credentials.unset(GOOGLE_CLIENT_ID_REF)
              written.push(GOOGLE_CLIENT_ID_REF)
            } else {
              await credentials.set(GOOGLE_CLIENT_ID_REF, typedId)
              written.push(GOOGLE_CLIENT_ID_REF)
            }
          }
          if (typedSecret !== undefined && typedSecret !== '') {
            await credentials.set(GOOGLE_CLIENT_SECRET_REF, typedSecret)
            written.push(GOOGLE_CLIENT_SECRET_REF)
          }
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        // The form renders from this answer, so it carries the same block the
        // status route reports rather than a shape of its own.
        const signIn = await signInState()
        return reply({
          ok: true,
          saved: written,
          google: googleFacts(await googleState(), signIn.clientId, callback),
          signIn: signIn.problem === undefined,
          signInMessage: signIn.problem,
          callback,
        })
      }

      // Check: an explicit value in the body wins, so a client can be tried
      // before it is saved; otherwise the stored one is checked.
      const saved = await readGoogleClient(ctx)
      const clientId = typedId !== undefined && typedId !== '' ? typedId : saved.clientId
      const clientSecret = typedSecret !== undefined && typedSecret !== '' ? typedSecret : saved.clientSecret
      if (clientId === '' || clientSecret === '') {
        return reply({
          ok: false,
          status: 'missing',
          detail: 'Enter both the client id and the client secret, or save them first.',
        }, 400)
      }
      const result = await checkGoogleClient({ clientId, clientSecret, redirectUri: callback })
      return reply({ ...result, callback })
    },
  }), 'mobile-access: oauth client route')

  /**
   * Save, check and forget the Telegram bot token.
   *
   * A route of its own for the reason the OAuth one is apart: a `POST` on the
   * status route is the retry button, and saving a token is not a publication
   * action. Exact routes are reachable only by the owner Peer, so the token
   * travels from this form and nowhere else — and no answer carries it back,
   * only the bot id and four tail characters, which cannot be used as a token.
   *
   * The body is JSON: `{ action: 'save' | 'check' | 'forget' | 'users' | 'echo' }`,
   * with `token` for the first three and the value to store for the last two. A
   * save with an empty `token` clears the stored one, which is how the form
   * offers "stop using this bot" without a separate switch.
   */
  // The saved token is named on the card without spending a request per read:
  // one lookup at activation is enough, and a later save replaces the answer.
  // It is fire-and-forget because a slow Bot API must not delay the plugin's
  // own activation, and it never rejects (see {@link loadBotIdentity}).
  ctx.effect(() => { void loadBotIdentity() })

  ctx.effect(() => ctx.connection.fetch.register({
    path: TELEGRAM_ROUTE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const reply = (body, status = 200) => Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store' },
      })
      let body
      try {
        body = await request.json()
      } catch {
        return reply({ ok: false, message: 'The request body is not JSON.' }, 400)
      }
      if (body === null || typeof body !== 'object') return reply({ ok: false, message: 'Empty request.' }, 400)
      const action = typeof body.action === 'string' ? body.action : ''
      if (action !== 'save' && action !== 'check' && action !== 'forget' && action !== 'users' && action !== 'echo') {
        return reply({ ok: false, message: 'Unknown action.' }, 400)
      }
      const typed = typeof body.token === 'string' ? body.token : undefined
      const credentials = ctx.credentials

      if (action === 'users') {
        // The allowlist is what decides who the bot answers, so it is kept on a
        // route of its own terms: saved as text, reported back as the list that
        // was actually stored, and refused whole when any line is not an id.
        if (typeof credentials.modifyRecord !== 'function') {
          return reply({ ok: false, message: 'The mounted credential provider cannot store values, so the list cannot be saved here.' }, 503)
        }
        const text = typeof body.users === 'string' ? body.users : ''
        const parsed = parseAllowlist(text)
        if (parsed.invalid.length > 0) {
          return reply({
            ok: false,
            status: 'invalid',
            invalid: parsed.invalid,
            message: `These lines are not Telegram user ids: ${parsed.invalid.join(', ')}`,
          }, 400)
        }
        try {
          await writeTelegramUsers(credentials, parsed.ids)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        return reply({ ok: true, telegram: await telegramFacts(await telegramState()) })
      }

      if (action === 'echo') {
        // A single flag, so there is no text to parse and nothing to refuse: the
        // body either asks for it or does not, and anything else is off. It is
        // stored on its own record so a save here never touches the allowlist.
        if (typeof credentials.modifyRecord !== 'function') {
          return reply({ ok: false, message: 'The mounted credential provider cannot store values, so the setting cannot be saved here.' }, 503)
        }
        try {
          await writeTelegramEcho(credentials, body.echo === true)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        return reply({ ok: true, telegram: await telegramFacts(await telegramState()) })
      }

      if (action === 'forget') {
        if (typeof credentials.unset !== 'function') {
          return reply({ ok: false, message: 'The mounted credential provider cannot store values, so nothing can be forgotten here.' }, 503)
        }
        // Withdraw first, while the old token can still be used: a webhook left
        // pointing at this Host keeps Telegram redelivering to a bot that no
        // longer exists here.
        await clearWebhook()
        try {
          await credentials.unset(TELEGRAM_TOKEN_REF)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        botIdentity = undefined
        const state = await telegramState()
        return reply({ ok: true, telegram: await telegramFacts(state) })
      }

      if (action === 'save') {
        if (typeof credentials.set !== 'function' || typeof credentials.unset !== 'function') {
          return reply({ ok: false, message: 'The mounted credential provider cannot store values, so the token cannot be saved here.' }, 503)
        }
        if (typed === undefined) return reply({ ok: false, message: 'The token is missing.' }, 400)
        if (typed.trim() === '') {
          // An empty field is the way to stop using the bot: the store holds no
          // empty value, so this is an `unset` and not a write.
          await clearWebhook()
          try {
            await credentials.unset(TELEGRAM_TOKEN_REF)
          } catch (cause) {
            return reply({ ok: false, message: firstLine(cause) }, 500)
          }
          botIdentity = undefined
          return reply({ ok: true, telegram: await telegramFacts(await telegramState()) })
        }
        // A syntactically wrong paste is refused before anything is stored: a
        // token that cannot start a bot would sit in Settings looking saved.
        const parsed = normaliseBotToken(typed)
        if (!parsed.ok) return reply({ ok: false, message: parsed.problem }, 400)
        // The Bot API itself is the judge of whether the token works. Saving a
        // token it refuses would turn a typo into a silent bot that never
        // answers, so the check comes first and its answer decides the save.
        const identity = await readBotIdentity(parsed.token, { timeoutMs: TELEGRAM_CHECK_TIMEOUT_MS })
        if (!identity.ok) {
          return reply({
            ok: false,
            status: identity.code,
            detail: identity.description,
            message: identity.code === 'network'
              ? `The Bot API is unreachable from this machine: ${identity.description}`
              : `Telegram refused the token: ${identity.description}`,
          }, identity.code === 'network' ? 502 : 400)
        }
        // A webhook lives on the bot, so a token for a different bot would leave
        // the previous bot still delivering into this Host: its updates would be
        // answered with the new token. It is withdrawn while its own token is
        // still readable, and the cached arrangement is forgotten because it
        // belonged to that bot.
        const previous = await telegramState()
        if (previous.configured === true && botKeyOf(previous.token) !== botKeyOf(parsed.token)) {
          try {
            await deleteWebhook({ token: previous.token })
          } catch {
            // A failed withdrawal costs a stray delivery, not the new bot.
          }
          Object.assign(webhookView, {
            state: 'idle', url: undefined, source: undefined, message: undefined, bot: undefined, menuBot: undefined,
          })
        }
        try {
          await credentials.set(TELEGRAM_TOKEN_REF, parsed.token)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        botIdentity = identity.bot
        // Immediately, so the card can say whether Telegram now knows where to
        // deliver: the answer is part of what a save reports, not a later guess.
        await settleWebhook()
        return reply({ ok: true, bot: identity.bot, telegram: await telegramFacts(await telegramState()) })
      }

      // Check: an explicit value in the body wins, so a token can be tried
      // before it is saved; otherwise the stored one is checked.
      const stored = await telegramState()
      const candidate = typed !== undefined && typed.trim() !== '' ? typed.trim() : stored.token
      if (candidate === '') {
        return reply({
          ok: false,
          status: 'missing',
          detail: 'Enter a bot token, or save one first.',
        }, 400)
      }
      const parsed = normaliseBotToken(candidate)
      if (!parsed.ok) return reply({ ok: false, status: 'format', detail: parsed.problem }, 400)
      const identity = await readBotIdentity(parsed.token, { timeoutMs: TELEGRAM_CHECK_TIMEOUT_MS })
      if (!identity.ok) {
        return reply({ ok: false, status: identity.code, detail: identity.description })
      }
      // A check of the stored token is also the moment its identity is learned,
      // so the card can name the bot without another round trip.
      if (typed === undefined || typed.trim() === '') botIdentity = identity.bot
      // And it is the one place a Bot API read of the delivery address belongs:
      // an explicit gesture, not every status read. It names a webhook left by
      // another machine, which is the usual reason a token looks right and the
      // bot still answers nothing.
      const address = webhookAddress()
      const info = await getWebhookInfo({ token: parsed.token })
      const delivery = describeWebhook({
        info: info.ok ? info.info : undefined,
        wanted: address.url,
        problem: address.problem,
      })
      return reply({
        ok: true,
        status: 'ok',
        detail: `@${identity.bot.username ?? identity.bot.id ?? '?'}`,
        bot: identity.bot,
        delivery,
        telegram: await telegramFacts(await telegramState()),
      })
    },
  }), 'mobile-access: telegram bot route')

  /**
   * Store one gesture switch, or several.
   *
   * The body is `{ action: 'gestures', flag, value }` for the card, which flips
   * exactly one switch, or `{ action: 'gestures', edgeSwipe, ... }` for a caller
   * that already holds the set. Anything that is not a boolean is ignored, and
   * a flag this plugin does not know is refused rather than stored under a name
   * the card will never show.
   *
   * The answer carries the stored set and nothing else: there is no secret in
   * this record, and the card reads the same object back from the status route.
   */
  ctx.effect(() => ctx.connection.fetch.register({
    path: GESTURES_ROUTE_PATH,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const reply = (body, status = 200) => Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store' },
      })
      if (request.method === 'GET') {
        return reply({ ok: true, gestures: await readGestureFlags(ctx.credentials) })
      }
      let body
      try {
        body = await request.json()
      } catch {
        return reply({ ok: false, message: 'The request body is not JSON.' }, 400)
      }
      if (body === null || typeof body !== 'object') return reply({ ok: false, message: 'Empty request.' }, 400)
      const action = typeof body.action === 'string' ? body.action : ''
      if (action !== 'gestures') return reply({ ok: false, message: 'Unknown action.' }, 400)
      const credentials = ctx.credentials
      if (typeof credentials.modifyRecord !== 'function') {
        return reply({ ok: false, message: 'The mounted credential provider cannot store values, so the setting cannot be saved here.' }, 503)
      }
      const patch = {}
      if (typeof body.flag === 'string') {
        if (!GESTURE_FLAG_KEYS.includes(body.flag)) {
          return reply({ ok: false, message: 'Unknown gesture.' }, 400)
        }
        patch[body.flag] = body.value === true
      } else {
        for (const key of GESTURE_FLAG_KEYS) {
          if (typeof body[key] === 'boolean') patch[key] = body[key]
        }
        if (Object.keys(patch).length === 0) return reply({ ok: false, message: 'The gesture is missing.' }, 400)
      }
      try {
        const stored = await writeGestureFlags(credentials, patch)
        return reply({ ok: true, gestures: stored })
      } catch (cause) {
        return reply({ ok: false, message: firstLine(cause) }, 500)
      }
    },
  }), 'mobile-access: gesture flags')

  /**
   * Subscribe, unsubscribe and test one browser's push delivery.
   *
   * A route of its own, like the OAuth and Telegram ones, because a `POST` on the
   * status route is the republish button. Exact routes answer only the owner
   * Peer, so a subscription arrives from a browser that is already signed in —
   * and a subscription is exactly the credential that lets this Host deliver to
   * that browser, so it must not cross a wider audience.
   *
   * The body is JSON: `{ action: 'subscribe', subscription }`,
   * `{ action: 'unsubscribe', endpoint }` or `{ action: 'test' }`.
   */
  ctx.effect(() => ctx.connection.fetch.register({
    path: PUSH_ROUTE_PATH,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const reply = (body, status = 200) => Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store' },
      })
      let body
      try {
        body = await request.json()
      } catch {
        return reply({ ok: false, message: 'The request body is not JSON.' }, 400)
      }
      if (body === null || typeof body !== 'object') return reply({ ok: false, message: 'Empty request.' }, 400)
      const action = typeof body.action === 'string' ? body.action : ''
      if (action !== 'subscribe' && action !== 'unsubscribe' && action !== 'test'
        && action !== 'handled' && action !== 'key') {
        return reply({ ok: false, message: 'Unknown action.' }, 400)
      }
      // The page's own report, answered before the credential checks: it says what
      // it has already shown, which needs no keypair and must not be refused just
      // because the record is broken.
      if (action === 'handled') {
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
        if (sessionId === '') return reply({ ok: false, message: 'The session id is missing.' }, 400)
        pushHandled.set(sessionId, Date.now())
        return reply({ ok: true })
      }
      const credentials = ctx.credentials
      if (typeof credentials.modifyRecord !== 'function' || typeof credentials.readRecord !== 'function') {
        return reply({ ok: false, message: 'The mounted credential provider cannot store values, so push cannot be arranged here.' }, 503)
      }

      if (action === 'key') {
        // The public key a browser needs before it can subscribe at all. It used
        // to be reported only once a subscription existed, which made subscribing
        // impossible: the button waited for a key that the first subscription was
        // supposed to create. Minting it here breaks that circle, and the pair is
        // still created once — a browser that asks twice gets the same key.
        try {
          await ensurePushState(credentials)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        const facts = await pushFacts()
        if (facts.supported !== true || typeof facts.publicKey !== 'string') {
          return reply({ ok: false, message: facts.problem ?? 'This Host cannot arrange push.' }, 500)
        }
        return reply({ ok: true, push: facts })
      }

      if (action === 'subscribe') {
        // Validated before anything is stored: an endpoint that is not HTTPS or
        // keys of the wrong size would fail at send time with an error that says
        // nothing about which browser sent it.
        const subscription = readSubscription(body.subscription)
        if (subscription === undefined) {
          return reply({ ok: false, status: 'invalid', message: 'That push subscription is not usable.' }, 400)
        }
        try {
          // Minting the keypair here, not at boot: the first subscription is what
          // makes it necessary, and a browser that subscribes before the pair
          // exists would otherwise be handed a key that cannot sign.
          await ensurePushState(credentials)
          await savePushSubscription(credentials, subscription)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        return reply({ ok: true, push: await pushFacts() })
      }

      if (action === 'unsubscribe') {
        const endpoint = typeof body.endpoint === 'string' ? body.endpoint : ''
        if (endpoint === '') return reply({ ok: false, message: 'The endpoint is missing.' }, 400)
        try {
          await deletePushSubscription(credentials, endpoint)
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
        return reply({ ok: true, push: await pushFacts() })
      }

      // Test: one notification to every subscribed browser, so the operator can
      // see whether the arrangement works without waiting for a turn to finish.
      const state = await pushFacts()
      if (state.subscriptions === 0) {
        return reply({ ok: false, status: 'empty', message: 'No browser is subscribed yet.' }, 400)
      }
      try {
        const delivered = await deliverPush({
          title: 'DeepSeek Harness',
          body: 'Push notifications are working.',
          sessionId: '',
        })
        // A push service that refused or could not be reached is not a success: the
        // button exists to prove the path, so the answer has to be the truth about it.
        if (delivered.sent === 0) {
          return reply({
            ok: false,
            status: delivered.failed > 0 ? 'failed' : 'gone',
            message: delivered.failed > 0
              ? 'The push service could not be reached.'
              : 'The push service no longer knows this subscription; subscribe again.',
            push: await pushFacts(),
          }, 502)
        }
        return reply({ ok: true, delivered: delivered.sent, push: await pushFacts() })
      } catch (cause) {
        return reply({ ok: false, message: firstLine(cause) }, 500)
      }
    },
  }), 'mobile-access: push route')

  /**
   * Read and change the muted chats and workspaces.
   *
   * A route of its own, apart from the status route: the page asks for the mute
   * list when it loads and whenever it comes back to the foreground, and a `GET`
   * on the status route would republish the links each time the phone woke. The
   * body is JSON for a change — `{ action: 'mute' | 'unmute', kind: 'session' |
   * 'workspace', id }` — and the answer carries the whole list back, so the card
   * and the row markers update from one round trip.
   *
   * Exact routes answer only the owner Peer, which is the same audience the push
   * subscription route accepts: the mute list is stored on this machine and
   * belongs to nobody else.
   */
  ctx.effect(() => ctx.connection.fetch.register({
    path: NOTIFICATION_ROUTE_PATH,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const reply = (body, status = 200) => Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store' },
      })
      if (request.method !== 'POST') {
        try {
          return reply({ ok: true, notifications: await notificationFacts() })
        } catch (cause) {
          return reply({ ok: false, message: firstLine(cause) }, 500)
        }
      }
      let body
      try {
        body = await request.json()
      } catch {
        return reply({ ok: false, message: 'The request body is not JSON.' }, 400)
      }
      const change = readMuteRequest(body)
      if (change === undefined) return reply({ ok: false, message: 'Unknown notification action.' }, 400)
      const credentials = ctx.credentials
      if (typeof credentials.modifyRecord !== 'function' || typeof credentials.readRecord !== 'function') {
        return reply({ ok: false, message: 'The mounted credential provider cannot store values, so notifications cannot be muted here.' }, 503)
      }
      // A workspace that is no longer registered cannot be muted: the card would
      // then offer to bring sound back to a row that has disappeared. Unknown is
      // reported only when the registry can answer at all — an unavailable one is
      // not a reason to refuse a mute the operator pressed.
      if (change.kind === 'workspace') {
        let known
        try {
          const registry = ctx.get('workspaceRegistry')
          if (registry !== undefined && typeof registry.get === 'function') known = registry.get(change.id) !== undefined
        } catch {
          known = undefined
        }
        if (known === false) return reply({ ok: false, message: 'That workspace is unknown.' }, 404)
      }
      try {
        await toggleMute(credentials, change)
      } catch (cause) {
        return reply({ ok: false, message: firstLine(cause) }, 500)
      }
      try {
        return reply({ ok: true, notifications: await notificationFacts() })
      } catch (cause) {
        return reply({ ok: false, message: firstLine(cause) }, 500)
      }
    },
  }), 'mobile-access: notification settings route')

  /**
   * Download one file of any size.
   *
   * The preview link points here instead of `api/file`. That route caps every
   * read at the image byte limit and buffers the body; this one streams the
   * file and stops only when the disk does. `GET` and `HEAD` match what a
   * browser download issues. Exact routes answer only the owner Peer.
   */
  ctx.effect(() => ctx.connection.fetch.register({
    path: FILE_ROUTE_PATH,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: (request) => serveOwnedFile(request),
  }), 'mobile-access: file download')

  /**
   * Announce a finished turn to the subscribed browsers.
   *
   * The page does this while it is open and awake, from the session list it
   * already holds; this listener is what covers the other half — a minimised
   * window, a discarded tab, a sleeping phone — which is the whole point of Web
   * Push and needs no page at all.
   *
   * The words are collected from `assistant/message` as they are logged, because
   * `turn/end` carries only the reason: the answer is finished before the turn is
   * closed. Only the last message is kept — a turn that ran tools has several, and
   * the one that speaks to the operator is the final one.
   *
   * `global: true` is load-bearing, not decoration. A session publishes its events
   * through a carrier that carries the session's scope key, and Cordis drops a
   * tagged listener unless the listener's own context belongs to that scope or an
   * ancestor of it. This bundle owns no session — the agents are composed under
   * the core's own scopes — so without the flag the listener mounts, receives
   * nothing, and every push silently disappears while the page-open path keeps
   * working. That is exactly how it failed before: a turn ended, the page drew its
   * own banner, the phone asleep drew none.
   */
  ctx.on('session/event', (session, event) => {
    const type = event?.type
    if (type === 'turn/start') {
      pushAnswers.delete(session.id)
      return
    }
    if (type === 'assistant/message') {
      const text = assistantText(event.data?.message).trim()
      // An empty message (reasoning only, or a tool call with no prose) must not
      // erase the answer an earlier message of the same turn already produced.
      if (text !== '') pushAnswers.set(session.id, text)
      return
    }
    if (type !== 'turn/end') return
    const answer = pushAnswers.get(session.id) ?? ''
    pushAnswers.delete(session.id)
    // A subagent's turn is not the answer the operator is waiting for: it ends
    // several times per parent turn and each one would arrive as news. The header
    // records it at creation and never changes, which is why it is read here
    // rather than guessed from the parent.
    if (session?.header?.origin === 'subagent') return
    const reason = event.data?.reason
    const endedAt = Date.now()
    const sessionId = session.id
    void (async () => {
      // A muted chat is not news, whatever the turn produced: the same record
      // silences the page's own banner, so the phone must not draw the one the
      // window was told to skip.
      if (await mutedNow(sessionId)) return
      const title = await titleOf(session)
      const body = answer === ''
        ? (typeof reason?.kind === 'string' && reason.kind !== 'completed' ? `The turn ended: ${reason.kind}.` : 'The answer is ready.')
        : answer.slice(0, PUSH_BODY_LIMIT)
      // An open page hears the same event and usually draws the notification
      // itself, with the suppression and click handling only a page has. It gets
      // a moment to say so; a page that is closed, discarded or asleep says
      // nothing, and that is exactly the case this delivery exists for.
      await new Promise((resolve) => setTimeout(resolve, PUSH_PAGE_GRACE_MS))
      const handledAt = pushHandled.get(sessionId)
      pushHandled.delete(sessionId)
      if (handledAt !== undefined && handledAt >= endedAt) return
      try {
        await deliverPush({ title, body, sessionId, tag: `dsh-answer:${sessionId}` })
      } catch (cause) {
        ctx.logger.warn(`mobile access: a push notification failed: ${firstLine(cause)}`)
      }
    })()
  }, { global: true })

  /**
   * The chat a prompt belongs to, or undefined when it belongs to none.
   *
   * A prompt reaches the waterfall from the Agent that asks it, so the Session is
   * one hop away and the header is what says who is asking. A subagent's prompt is
   * not the operator's to answer: it is a step inside a parent turn, and waking a
   * phone for it would interrupt the very turn it belongs to.
   *
   * @param request - an approval or user-questions request.
   * @returns `{ session, sessionId }`, or undefined.
   */
  const promptSessionOf = (request) => {
    const session = request?.agent?.session
    const sessionId = session?.id
    if (typeof sessionId !== 'string' || sessionId === '') return undefined
    if (session?.header?.origin === 'subagent') return undefined
    return { session, sessionId }
  }

  /**
   * Announce a prompt that is now waiting for the operator.
   *
   * A prompt is the one event a finished-answer notification cannot cover. The
   * turn is still running — often it is blocked on this very answer — so nothing
   * ends, nothing is logged as an answer, and a phone whose page is closed hears
   * nothing at all. That is exactly how a question went unanswered for an hour:
   * the workspace asked, the screen was asleep, and the only copy of the question
   * was in a window nobody had open.
   *
   * The wording is English on purpose, matching the sentences the finished-answer
   * delivery already composes in this file: the Host has no locale to consult —
   * a locale service exists only in the client — so a guessed language would be
   * worse than a consistent one. What the prompt itself says is passed through
   * verbatim, and that is the part the operator reads.
   *
   * No `pushHandled` suppression here, unlike a finished turn: a prompt has no
   * page report to wait for, because the page draws no banner of its own for it.
   * What the grace does catch is the one case where a banner would be noise — a
   * prompt answered within two and a half seconds was answered by someone already
   * looking at it. A prompt still waiting after that belongs to nobody who is at a
   * screen, which is the case this exists for; a decision that takes longer and
   * arrives while the operator is watching costs one redundant banner, and that is
   * the cheaper of the two mistakes.
   *
   * @param request - the prompt.
   * @param body - the sentence the notification carries.
   * @param pending - the waterfall below this listener; it settles when the prompt
   * does, which is how an immediate answer is recognised.
   */
  const announcePrompt = (request, body, pending) => {
    const target = promptSessionOf(request)
    if (target === undefined) return
    if (request?.signal?.aborted === true) return
    const text = typeof body === 'string' ? body.trim() : ''
    if (text === '') return
    let settled = false
    const markSettled = () => { settled = true }
    if (pending !== undefined && typeof pending.then === 'function') {
      // Both outcomes mean the same thing here: answered, refused or cancelled,
      // the prompt stopped waiting, so there is nothing left to announce.
      pending.then(markSettled, markSettled)
    }
    if (typeof request?.signal?.addEventListener === 'function') {
      request.signal.addEventListener('abort', markSettled, { once: true })
    }
    const timer = setTimeout(() => {
      if (settled) return
      void (async () => {
        try {
          // A muted chat is muted for prompts too: the operator asked not to be
          // woken by this chat, and a confirmation is still this chat speaking.
          if (await mutedNow(target.sessionId)) return
          const name = (await titleOf(target.session)) || 'DeepSeek Harness'
          // One tag per chat: a prompt replaces the previous one for that chat, so
          // asking twice does not leave two banners to dismiss. The chat still
          // travels in `sessionId`, which is what a press needs to open it.
          await deliverPush({
            title: name,
            body: text.slice(0, PUSH_BODY_LIMIT),
            sessionId: target.sessionId,
            tag: `dsh-prompt:${target.sessionId}`,
          })
        } catch (cause) {
          ctx.logger.warn(`mobile access: a prompt notification failed: ${firstLine(cause)}`)
        }
      })()
    }, PUSH_PAGE_GRACE_MS)
    // A waiting prompt holds a timer for a couple of seconds and nothing else:
    // the Host owns the process either way, so there is nothing to keep alive.
    timer.unref?.()
  }

  /**
   * The words of an approval request, as a notification body.
   *
   * The tool name is the fact the desktop window shows first, and the reason is
   * the sentence that makes the decision possible; both fit the body limit. The
   * locale map is flattened with no preferred language, which lands on `en` — the
   * only entry every producer is required to provide.
   *
   * @param request - the approval request.
   * @returns one paragraph, or an empty string when the request says nothing.
   */
  const approvalPushBody = (request) => {
    const messages = botMessages('en')
    const lines = [messages.approvalTitle]
    if (typeof request?.toolName === 'string' && request.toolName !== '') {
      lines.push(`${messages.approvalTool}: ${request.toolName}`)
    }
    const detail = flattenReason(request?.displayReason, '')
      || (typeof request?.reason === 'string' ? request.reason : '')
    if (detail !== '') lines.push(detail)
    return lines.join('\n')
  }

  /**
   * The words of a user-questions request, as a notification body.
   *
   * The options are named on the lock screen because that is what makes the
   * question answerable from a glance — "which of these three" needs the three.
   * A request of several questions shows the position, so the operator knows that
   * answering this one is the first of more rather than the whole of it.
   *
   * Only the first question is quoted: the body is 200 bytes, and a banner that
   * cut a question in the middle of its own words would be worse than one that
   * names the first and lets the press open the chat.
   *
   * @param request - the questions request.
   * @returns one paragraph, or an empty string when there is nothing to ask.
   */
  const questionPushBody = (request) => {
    const questions = Array.isArray(request?.questions) ? request.questions : []
    const first = questions[0]
    const asked = typeof first?.question === 'string' ? first.question.trim() : ''
    if (asked === '') return ''
    const position = questions.length > 1 ? ` (1/${String(questions.length)})` : ''
    const options = (Array.isArray(first?.options) ? first.options : [])
      .map((option) => (typeof option?.label === 'string' ? option.label.trim() : ''))
      .filter((label) => label !== '')
      .slice(0, 3)
    const lines = [`${botMessages('en').questionsTitle}${position}`, asked]
    if (options.length > 0) lines.push(options.join(' / '))
    return lines.join('\n')
  }

  // Prepended so the prompt is announced before any answerer further down the
  // chain can settle it — the Telegram bot does exactly that when a chat is bound.
  // Every path still settles the request itself by handing `next()` on: a prompt
  // listener that answers or swallows the request would take the decision away
  // from the window that is asking for it. The promise `next()` returns is also
  // what says the prompt is over, so it is what cancels a pending announcement.
  ctx.on('approval/request', (request, next) => {
    const pending = next()
    try {
      announcePrompt(request, approvalPushBody(request), pending)
    } catch (cause) {
      ctx.logger.warn(`mobile access: an approval could not be announced: ${firstLine(cause)}`)
    }
    return pending
  }, { prepend: true })

  ctx.on('user-questions/request', (request, next) => {
    const pending = next()
    try {
      announcePrompt(request, questionPushBody(request), pending)
    } catch (cause) {
      ctx.logger.warn(`mobile access: a question could not be announced: ${firstLine(cause)}`)
    }
    return pending
  }, { prepend: true })

  /**
   * The receiver Telegram dials.
   *
   * A web server route rather than a Connection fetch route, and not by
   * preference: Connection answers its own fetch routes only to the owner Peer,
   * and Telegram is a stranger — its delivery would be refused with 403 before
   * any code of this plugin ran. So the route is declared anonymous (the secret
   * header is the admission) and it is exempted from the internet gate below,
   * which would otherwise redirect the delivery into the sign-in page.
   *
   * The handler answers `200` before acting on the update, deliberately: a
   * delivery Telegram considers unanswered is redelivered, and a slow turn would
   * then start twice.
   */
  ctx.effect(() => {
    // A host build without `register` has no way to answer a public path; the
    // bot then reports itself unreachable instead of pretending.
    if (typeof ctx.webServer.register !== 'function') {
      Object.assign(webhookView, {
        state: 'error',
        message: 'This web server build offers no route registration, so Telegram deliveries cannot be received.',
      })
      return () => {}
    }
    return ctx.webServer.register({
      kind: 'exact',
      path: WEBHOOK_PATH,
      auth: 'anonymous',
      handler: (request, response) => handleWebhookDelivery(request, response),
    })
  }, 'mobile-access: telegram webhook route')

  /**
   * Answer one Mini App launch.
   *
   * The webview carries no cookie, so the signed `initData` string is the whole
   * admission: it is verified against the bot token in effect, and the account
   * in it is then checked against the same allowlist the bot itself uses. A
   * launch that fails either is answered with a sentence, never with the page —
   * the workspace behind this webview is the owner's.
   *
   * The answer is words rather than a status code because the page displays it
   * verbatim; the status still distinguishes a refusal (`403`) from a broken
   * payload (`400`) for anyone reading the network log.
   */
  const handleMiniAppCheck = async (request, response) => {
    const reply = (status, state, text) => {
      response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json; charset=utf-8' })
      response.end(JSON.stringify({ ok: status === 200, state, text }))
    }
    if (request.method !== 'POST') {
      response.writeHead(405, { allow: 'POST', 'content-type': 'text/plain; charset=utf-8' })
      response.end('method not allowed\n')
      return
    }
    let initData
    try {
      initData = await readWebhookBody(request, MINI_APP_BODY_LIMIT)
    } catch {
      reply(400, 'refused', MINI_APP_TEXTS.refused)
      return
    }
    const state = await telegramState()
    const verified = verifyInitData({ initData, token: state.token })
    if (!verified.ok) {
      // The reason names the check, not the payload: the log is not the place for
      // a signed user object.
      logTelegramBot(ctx.logger, `Mini App launch refused reason=${String(verified.reason)}`)
      reply(400, 'refused', MINI_APP_TEXTS.refused)
      return
    }
    // Only a verified launch may choose the language, and it chooses it by the
    // same `language_code` the bot already answers in. An unsigned payload gets
    // English because nothing about it is trusted, not even its locale.
    const texts = miniAppMessages(verified.user?.language_code)
    let allowed
    try {
      allowed = await readTelegramUsers(ctx.credentials)
    } catch (cause) {
      logTelegramBot(ctx.logger, `Mini App allowlist unreadable: ${errorKind(cause)}`)
      reply(403, 'denied', texts.denied)
      return
    }
    if (!isAllowedUser(verified.user?.id, allowed)) {
      reply(403, 'denied', texts.denied)
      return
    }
    reply(200, 'ready', texts.ready)
  }

  /**
   * Serve the Mini App page and its launch check.
   *
   * Registered as server routes rather than as Connection fetch routes for the
   * same reason the webhook is: Telegram's webview is not the owner Peer, so
   * Connection would refuse it with `403` before the page could run its check.
   * Both paths are exempted from the internet gate below, which would otherwise
   * send the webview to a Google sign-in it cannot complete.
   */
  ctx.effect(() => {
    if (typeof ctx.webServer.register !== 'function') return () => {}
    const offs = [
      ctx.webServer.register({
        kind: 'exact',
        path: MINI_APP_PATH,
        auth: 'anonymous',
        handler: (request, response) => {
          if (request.method !== 'GET' && request.method !== 'HEAD') {
            response.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' })
            response.end('method not allowed\n')
            return
          }
          // Always the `launch` page: the fragment holding the signed fields never
          // reaches the server, so only the check below can settle the launch.
          const html = renderMiniAppHtml({
            state: 'launch',
            chatUrl: typeof botIdentity?.username === 'string' && botIdentity.username !== ''
              ? `https://t.me/${botIdentity.username}`
              : undefined,
          })
          response.writeHead(200, {
            'cache-control': 'no-store',
            'content-type': 'text/html; charset=utf-8',
            // The address is public; nothing in the page is worth a referrer.
            'referrer-policy': 'no-referrer',
          })
          response.end(request.method === 'HEAD' ? undefined : html)
        },
      }),
      ctx.webServer.register({
        kind: 'exact',
        path: MINI_APP_CHECK_PATH,
        auth: 'anonymous',
        handler: (request, response) => handleMiniAppCheck(request, response),
      }),
    ]
    return () => {
      for (const off of offs) {
        if (typeof off === 'function') off()
      }
    }
  }, 'mobile-access: telegram mini app')

  // A `webserver/request` listener answers before route selection and admission,
  // which is what the entry document needs: it holds no secret, it must load
  // before any cookie exists, and a route would be refused with 403 on an
  // untrusted `Host` even when declared anonymous. It is served only for the
  // published authorities, so it does not answer arbitrary hosts. Both
  // publications need it: the LAN phone arrives with a different `Host`.
  ctx.on('webserver/request', (request, response, next) => {
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== ENTRY_PATH) return next()
    const authorities = [view.authority, lanView.authority].filter((value) => typeof value === 'string')
    if (!entryHostAllowed(request.headers?.host, authorities)) return next()
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' })
      response.end('method not allowed\n')
      return undefined
    }
    response.writeHead(200, {
      'cache-control': 'no-store',
      'content-type': 'text/html; charset=utf-8',
      // The token is in this URL; never forward it to another origin.
      'referrer-policy': 'no-referrer',
    })
    response.end(request.method === 'HEAD' ? undefined : ENTRY_DOCUMENT)
    return undefined
  })

  // An installed app opens `/` on its first launch, and the operating system
  // performs that navigation rather than a link on this origin, so the browser
  // reports a foreign source: `sec-fetch-site: cross-site`, or an `Origin` that
  // is not this site (a sandboxed document sends the literal `null`). Those are
  // exactly the requests Connection's fence refuses, and it refuses them before
  // any listener runs, with a bare `forbidden` the app window then shows with
  // nothing to click. The entry document is the answer that works: it belongs to
  // this plugin, it is served on the published authority, and the reload it
  // performs is same-origin, exactly as for the tokenized link.
  //
  // The condition is the browser's report, not a probe of the fence, and that is
  // what keeps the redirect finite: the reload from the entry document carries
  // the opposite report, so it is never diverted again. A refusal with another
  // cause is left alone on purpose — an untrusted `Host` is refused for `/mobile`
  // as well, so diverting it would only loop between two refusals.
  //
  // The query string travels along, so an app shortcut that carries parameters
  // keeps them on the entry page. A `token` parameter is the exception, and not
  // because of this listener: the Token provider activates before this bundle in
  // every profile that has it, so it answers a tokenized `/` itself and the token
  // is still exchanged. A subresource request for `/` is not a launch and is left
  // alone: a redirect would only move the failure somewhere else.
  //
  // The second reason to divert is the absence of the foreign report. A browser
  // on the tailnet publication — the address the phone dials, served on the same
  // HTTPS port — is no proxy stranger: Tailscale forwards the device's own
  // `100.64.0.0/10` address, so the internet gate above treats it as a device of
  // this tailnet and lets the navigation through, and the app route then needs a
  // session that the device may not have. Connection's fence answers its own
  // `unauthorized` for that, one word on a blank page with nothing to click,
  // which is what a freshly installed app showed on its first launch. Such a
  // navigation is sent to the sign-in page instead, the one page that can create
  // the session it lacks. Only the tailnet authority is treated this way: the
  // local-network publication and loopback are documented as needing no sign-in,
  // and only `/` is diverted — the sign-in routes, the install files and the
  // service worker live on other paths.
  ctx.on('webserver/request', (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next()
    const headers = request.headers ?? {}
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== '/') return next()
    const destination = headerValue(headers, 'sec-fetch-dest')
    if (destination !== undefined && destination !== 'document') return next()
    const authorities = [view.authority, lanView.authority].filter((value) => typeof value === 'string')
    if (!entryHostAllowed(headers.host, authorities)) return next()
    const divert = (location) => {
      response.writeHead(302, {
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        location,
      })
      response.end()
      return undefined
    }
    if (foreignBrowserSource(headers)) return divert(`${ENTRY_PATH}${url.search}`)
    // A navigation the browser did not mark, which only a document can be: an
    // API call to `/` carries neither marker and must keep its own refusal.
    if (destination === undefined && !(headerValue(headers, 'accept') ?? '').includes('text/html')) return next()
    const host = headerValue(headers, 'host')
    const tailnet = typeof view.authority === 'string' && typeof host === 'string'
      && host.toLowerCase() === view.authority.toLowerCase()
    if (!tailnet) return next()
    // A tailnet device without a session is not refused with one word: it is
    // shown the page that can sign it in. Without a signing secret nothing could
    // verify a session at all, and the refusal downstream explains itself.
    if (sessionSecret === undefined) return next()
    if (signedInClient(view.authority, headers, sessionSecret) !== undefined) return next()
    // A launch-link cookie is a session too, just one this plugin did not mint.
    if (admittedByConnection(ctx, request)) return next()
    return divert(LOGIN_PATH)
  })

  // The install manifest is answered here, not by the frontend's copy:
  // `background_color` paints the installed window before the page renders and
  // `theme_color` tints its frame, and the shipped file has both white, which is
  // the light band an installed app shows around a dark page. No request-time
  // hook rewrites the frontend's bytes — it serves the file itself — so the one
  // path is answered from a listener, which the web server runs before route
  // selection and admission.
  //
  // No `Host` check, unlike the entry document above: these bytes are already
  // anonymous and identical for every visitor — the frontend serves them to any
  // `Host` — and the file carries no secret, so it must not become the one asset
  // a Funnel visitor cannot read. Chrome also fetches it without credentials, so
  // a refusal here would cancel the install prompt itself.
  //
  // The internet gate above runs first (it is prepended) and already lets this
  // path through to the app, which is what keeps the order honest: a refused
  // address is answered 403 and never reaches this listener.
  ctx.on('webserver/request', (request, response, next) => {
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== MANIFEST_PATH) return next()
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' })
      response.end('method not allowed\n')
      return undefined
    }
    response.writeHead(200, {
      // A cached manifest would keep the old window colour alive after an
      // update, and the file is a few hundred bytes.
      'cache-control': 'no-cache',
      'content-type': 'application/manifest+json; charset=utf-8',
    })
    response.end(request.method === 'HEAD' ? undefined : MANIFEST_BODY)
    return undefined
  })

  // The service worker, for the notifications an open page cannot raise on a
  // phone.
  //
  // Served from a listener like the manifest, and for the same reason: the file
  // is this plugin's, not the frontend's, and a request-time listener runs before
  // route selection. It sits behind the address list but ahead of the sign-in,
  // because a browser fetches a worker script as a subresource of the page and
  // treats any redirect, let alone a redirect to an HTML sign-in page, as a
  // failed registration: the page would then quietly fall back to `new
  // Notification()`, which Android refuses. The exemption is exactly one path
  // and it carries no data.
  //
  // `no-cache` rather than an immutable answer: the browser revalidates the
  // worker on every page load, so a fixed worker reaches an open tab instead of
  // waiting out a cache entry.
  ctx.on('webserver/request', (request, response, next) => {
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== SERVICE_WORKER_PATH) return next()
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' })
      response.end('method not allowed\n')
      return undefined
    }
    response.writeHead(200, {
      'cache-control': 'no-cache',
      'content-type': 'text/javascript; charset=utf-8',
    })
    response.end(request.method === 'HEAD' ? undefined : SERVICE_WORKER_BODY)
    return undefined
  })

  // The document itself, for a window that is already open.
  //
  // The manifest only decides the colour of the window frame and the splash, and
  // only after installation; `theme-color` is what a running window and a
  // browser tab read on every load. The rows land in `<head>` after the theme
  // plugin's own boot style, which is what lets the root rules below win.
  ctx.on('webserver/index-inject', (table) => {
    table.push({ kind: 'html', placement: 'head', html: THEME_COLOR_MARKUP })
    table.push({ kind: 'style', text: ROOT_STYLE })
  })

  // `viewport-fit=cover` is what makes the layout viewport reach under the home
  // indicator; without it the strip below `env(safe-area-inset-bottom)` is the
  // browser's own background and no CSS can paint it. It belongs in the
  // document's viewport tag, so it is rewritten rather than added: a second tag
  // would be ignored, and the first one is the shipped shell's.
  ctx.effect(() => {
    // An older web server has no index hook; the manifest and `theme-color`
    // still fix the window, so this is skipped rather than failing the plugin.
    if (typeof ctx.webServer.tapIndex !== 'function') return () => {}
    return ctx.webServer.tapIndex(coverViewport)
  }, 'mobile-access: viewport')

  /**
   * Whether a header value names an authority this plugin publishes.
   *
   * A port may be missing: a proxy is free to forward `x-forwarded-host` without
   * one, and the hostname is then still the same host.
   *
   * @param value - verbatim header value.
   * @returns the published authority it names, or undefined.
   */
  const matchPublished = (value) => {
    if (typeof value !== 'string' || value === '') return undefined
    const name = value.toLowerCase()
    const host = name.split(':')[0]
    return [view.authority, lanView.authority].find((authority) => {
      if (typeof authority !== 'string') return false
      const known = authority.toLowerCase()
      return known === name || known.split(':')[0] === host
    })
  }

  /**
   * The authority this request was addressed to, when this plugin publishes it.
   *
   * `Host` first, `x-forwarded-host` second: a proxy may rewrite the former.
   * The canonical spelling is returned rather than the header's, so a cookie
   * minted on one hop is found on the next even if the two spellings differ.
   *
   * @param headers - request headers.
   * @returns the published authority, or undefined.
   */
  const publishedAuthority = (headers) => matchPublished(headerValue(headers, 'host'))
    ?? matchPublished(headerValue(headers, 'x-forwarded-host'))

  /**
   * The redirect URI Google must see, in the spelling the browser dialled.
   * @param authority - published authority the request arrived for.
   * @param headers - request headers.
   * @returns `scheme://authority` plus the callback path.
   */
  const redirectUri = (authority, headers) => {
    const scheme = requestScheme(headers, ctx.webServer.protocol === 'https:' ? 'https' : 'http')
    return `${scheme}://${String(authority)}${CALLBACK_PATH}`
  }

  /**
   * Finish a sign-in: check the state, then exchange the code.
   *
   * @param options.response - the Node response.
   * @param options.url - parsed request URL.
   * @param options.headers - request headers.
   * @param options.authority - the authority the sign-in belongs to.
   * @param options.secure - whether the browser used TLS.
   * @param options.stateKey - key the sign-in cookie is signed with.
   * @param options.clearState - `Set-Cookie` value that drops the sign-in cookie.
   * @returns undefined, having answered the request.
   */
  const settleCallback = async ({ response, url, headers, authority, secure, stateKey, clearState }) => {
    const pending = decodeToken(
      parseCookies(headerValue(headers, 'cookie'))[cookieNameFor(STATE_COOKIE_PREFIX, authority)],
      stateKey,
    )
    const again = 'Open the public link again and choose the account on the page it shows.'
    if (pending === undefined || pending.authority !== authority) {
      writePage(response, {
        status: 403,
        title: 'Sign-in did not start here',
        body: again,
        headers: { 'set-cookie': clearState },
      })
      return undefined
    }
    if (url.searchParams.get('state') !== pending.nonce) {
      writePage(response, {
        status: 403,
        title: 'Sign-in did not match',
        body: `The answer from Google belongs to another sign-in attempt. ${again}`,
        headers: { 'set-cookie': clearState },
      })
      return undefined
    }
    return settleCode({ response, url, headers, authority, secure, clearState, pending })
  }

  /**
   * Exchange the code and hand the browser its session cookie.
   *
   * @param options.response - the Node response.
   * @param options.url - parsed request URL.
   * @param options.headers - request headers.
   * @param options.authority - the authority the sign-in belongs to.
   * @param options.secure - whether the browser used TLS.
   * @param options.clearState - `Set-Cookie` value that drops the sign-in cookie.
   * @param options.pending - the verified sign-in cookie.
   * @returns undefined, having answered the request.
   */
  const settleCode = async ({ response, url, headers, authority, secure, clearState, pending }) => {
    const refusal = url.searchParams.get('error')
    if (typeof refusal === 'string' && refusal !== '') {
      writePage(response, {
        status: 403,
        title: 'Google refused the sign-in',
        body: url.searchParams.get('error_description') ?? refusal,
        headers: { 'set-cookie': clearState },
      })
      return undefined
    }
    const code = url.searchParams.get('code')
    if (typeof code !== 'string' || code === '') {
      writePage(response, {
        status: 400,
        title: 'No authorization code',
        body: 'Google returned no code to exchange.',
        headers: { 'set-cookie': clearState },
      })
      return undefined
    }
    let email
    try {
      // Both values are read now, not at activation: a client saved in Settings
      // applies from the next sign-in. The id that started this one rides the
      // state cookie so the exchange names the same client even if Settings was
      // edited mid-flight; a cookie minted before that field existed falls back
      // to the stored one.
      const current = await readGoogleClient(ctx)
      const clientId = typeof pending.clientId === 'string' && pending.clientId !== ''
        ? pending.clientId
        : current.clientId
      const tokens = await exchangeCode({
        code,
        redirectUri: redirectUri(authority, headers),
        verifier: pending.verifier,
        clientId,
        clientSecret: current.clientSecret,
      })
      const admitted = admittedEmail(decodeIdToken(tokens?.id_token), {
        clientId,
        emails: GOOGLE_EMAILS,
      })
      if (!admitted.ok) throw new Error(admitted.reason)
      email = admitted.email
    } catch (cause) {
      writePage(response, {
        status: 403,
        title: 'Sign-in was refused',
        body: firstLine(cause),
        headers: { 'set-cookie': clearState },
      })
      return undefined
    }
    const expiresAt = Date.now() + SESSION_MAX_AGE_MS
    const session = encodeToken({ authority, email, expiresAt }, deriveKey(sessionSecret, 'session'))
    // Not straight to `/`: Google returns the browser here as a cross-site
    // navigation, and Connection's browser-trust fence refuses a cross-site
    // `GET /` with a bare `forbidden` before this plugin's gate runs. The entry
    // document is answered by this plugin's own listener, and the navigation it
    // starts to `/` is same-origin, which the fence admits. It is the same
    // reason the launch-token link opens there; see the module comment.
    response.writeHead(303, {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      location: ENTRY_PATH,
      'set-cookie': [
        sessionCookie(cookieNameFor(AUTH_COOKIE_PREFIX, authority), session, {
          expiresAt,
          maxAgeSeconds: SESSION_MAX_AGE_MS / 1000,
          secure,
          path: '/',
        }),
        clearState,
      ],
    })
    response.end()
    return undefined
  }

  /**
   * Sign-in pages of the public link.
   *
   * They are answered here rather than as routes: a Funnel request carries no
   * session cookie yet, and a route behind `auth` would refuse the very hop that
   * creates one.
   */
  ctx.on('webserver/request', async (request, response, next) => {
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== LOGIN_PATH && url.pathname !== CALLBACK_PATH) return next()
    const headers = request.headers ?? {}
    const authority = publishedAuthority(headers)
    // Only the tailnet authority signs in: it is the one whose redirect URI is
    // registered with Google, and the Wi-Fi link needs no sign-in at all.
    if (authority === undefined || authority !== view.authority) return next()
    if (request.method !== 'GET') {
      response.writeHead(405, { allow: 'GET', 'content-type': 'text/plain; charset=utf-8' })
      response.end('method not allowed\n')
      return undefined
    }
    // The sign-in is offered from what the store holds right now, so a client
    // saved in Settings starts working on the next tap of the link.
    const { clientId, problem } = await signInState()
    if (problem !== undefined) {
      writePage(response, { status: 403, title: 'Sign-in is not configured', body: problem })
      return undefined
    }
    const secure = requestScheme(headers, ctx.webServer.protocol === 'https:' ? 'https' : 'http') === 'https'
    const stateCookie = cookieNameFor(STATE_COOKIE_PREFIX, authority)
    const stateKey = deriveKey(sessionSecret, 'state')
    const clearState = sessionCookie(stateCookie, '', {
      expiresAt: 0, maxAgeSeconds: 0, secure, path: ENTRY_PATH,
    })
    if (url.pathname === LOGIN_PATH) {
      const { verifier, challenge } = createPkce()
      const nonce = randomBytes(16).toString('base64url')
      const expiresAt = Date.now() + STATE_MAX_AGE_MS
      // The verifier stays in this browser and never in a URL, so seeing the
      // callback is not enough to complete the exchange. The client id rides
      // along so the exchange names the client this URL was minted with, even
      // if Settings is edited while the sign-in is in flight.
      const state = encodeToken({ nonce, verifier, authority, clientId, expiresAt }, stateKey)
      response.writeHead(302, {
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        location: authorizationUrl({ clientId, redirectUri: redirectUri(authority, headers), state: nonce, challenge }),
        'set-cookie': sessionCookie(stateCookie, state, {
          expiresAt,
          maxAgeSeconds: STATE_MAX_AGE_MS / 1000,
          secure,
          // Both sign-in routes live under this path, so the verifier rides one
          // request instead of every request to the harness.
          path: ENTRY_PATH,
        }),
      })
      response.end()
      return undefined
    }
    return settleCallback({ request, response, url, headers, authority, secure, stateKey, clearState })
  })

  /**
   * Prove a signed-in browser to Connection.
   *
   * The provider is synchronous, so the secret was loaded once at activation.
   * It hands back the one owner Peer, as the Token provider does for its own
   * cookie: the session names the address that signed in, not another operator.
   *
   * The token cookie keeps working alongside this one, which is what leaves the
   * tailnet and Wi-Fi links usable without a sign-in.
   */
  if (sessionSecret !== undefined) {
    const key = sessionSecret
    ctx.effect(() => ctx.connection.authentication.register({
      authenticate (request) {
        const headers = request.headers ?? {}
        const authority = publishedAuthority(headers)
        if (authority === undefined) return undefined
        const email = signedInClient(authority, headers, key)
        return email === undefined ? undefined : ownerPeer
      },
    }), 'mobile-access: session authentication')
  }

  /**
   * Keep the public link behind the Google session, and let the address list
   * decide who may start a sign-in.
   *
   * Registered first: a listener that runs after a handler has written its
   * response is not a gate. The upgrade path is gated too, because a websocket
   * never passes through the request pipeline.
   *
   * A request without `x-forwarded-for` did not cross a proxy — loopback, or the
   * local-network bridge — and is left to the fence above it. A request from the
   * internet gets nothing but the two sign-in hops until it presents a session
   * cookie, so the launch token cannot stand in for the Google account.
   *
   * The address list is checked last, not first. A mobile network hands the
   * phone a new address while a sign-in is in flight, so fencing the two hops or
   * an established session refused the very browser that was mid-sign-in and
   * left it on a bare `forbidden` with no way forward. The list therefore
   * narrows who may *start* a sign-in; an account Google already admitted keeps
   * working when its address changes, which is what makes the list usable on a
   * phone. It never decided identity — the Google account does.
   */
  ctx.on('webserver/request', (request, response, next) => {
    const headers = request.headers ?? {}
    if (!arrivesFromInternet(headers)) return next()
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    const authority = publishedAuthority(headers)
    // A Telegram delivery carries no cookie and no browser, so nothing below can
    // admit it: it is let through to its own route, where the secret header is
    // the admission. The path alone is not enough — the route refuses a delivery
    // whose secret does not match.
    if (url.pathname === WEBHOOK_PATH) return next()
    // The Mini App runs inside Telegram's webview, which has no Google session and
    // cannot complete a sign-in: the signed launch and the allowlist are its
    // admission. The check verifies the signature before it answers anything.
    if (url.pathname === MINI_APP_PATH || url.pathname === MINI_APP_CHECK_PATH) return next()
    const signedIn = authority !== undefined && sessionSecret !== undefined
      && signedInClient(authority, headers, sessionSecret) !== undefined
    // A sign-in that already succeeded is not re-judged by the address list: the
    // Google account decided identity, and a phone changes address mid-flow.
    if (signedIn) return next()
    if (googleReturn(url.pathname)) return next()
    const refused = refusedClient(headers)
    if (refused !== undefined) {
      // A page, not a bare word: a refusal the owner cannot read is a bug report.
      writePage(response, {
        status: 403,
        title: 'This address is not allowed',
        body: `Requests from ${refused} are not in MOBILE_ACCESS_ALLOW_IPS. `
          + 'Add that address to the list in ~/.dsh/.env and restart DeepSeek Harness, '
          + 'or clear the list so that the Google sign-in alone decides who gets in.',
      })
      return undefined
    }
    // The install assets answer whoever asks: Chrome reads them without the
    // session cookie, and the browser cannot install a page whose manifest it
    // was refused. They stay behind the address list, which decides reachability
    // of this publication as a whole.
    //
    // The service worker is here for a different reason and with the same
    // ordering: a browser registers it as a subresource, and a redirect for that
    // fetch is a failed registration rather than a way to sign in. Behind the
    // address list it still cannot be pulled from an excluded network.
    if ((request.method === 'GET' || request.method === 'HEAD')
      && (INSTALL_ASSETS.has(url.pathname) || url.pathname === SERVICE_WORKER_PATH)) {
      return next()
    }
    if (url.pathname === LOGIN_PATH) return next()
    // A browser navigation is sent to the sign-in page; an API call, a module or
    // an upload is not a navigation, and a redirect to HTML would only hide the
    // refusal behind a parse error.
    const accept = headerValue(headers, 'accept') ?? ''
    if ((request.method === 'GET' || request.method === 'HEAD') && accept.includes('text/html')) {
      response.writeHead(302, {
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
        location: LOGIN_PATH,
      })
      response.end()
      return undefined
    }
    response.writeHead(401, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
    response.end('sign-in required\n')
    return undefined
  }, true)

  ctx.on('webserver/upgrade', (request, socket, _head, _peer, next) => {
    const headers = request.headers ?? {}
    const open = (status, body) => {
      socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nCache-Control: no-store\r\n`
        + 'Content-Type: text/plain; charset=utf-8\r\n'
        + `Content-Length: ${String(Buffer.byteLength(body))}\r\n\r\n${body}`)
      return undefined
    }
    if (!arrivesFromInternet(headers)) return next()
    const authority = publishedAuthority(headers)
    const signedIn = authority !== undefined && sessionSecret !== undefined
      && signedInClient(authority, headers, sessionSecret) !== undefined
    if (signedIn) return next()
    // A websocket cannot be redirected into the sign-in page: it is refused, and
    // the page reloads it once the cookie exists. The address list is checked
    // here too, and last, so a socket from an admitted session survives the
    // address change that a phone on a mobile network goes through.
    if (refusedClient(headers) !== undefined) return open('403 Forbidden', 'address not allowed')
    return open('401 Unauthorized', 'sign-in required')
  }, true)

  ctx.effect(() => {
    let timer
    let stopped = false
    const tick = () => {
      if (stopped) return
      const server = readWebServer()
      if (server === undefined) return
      if (server.port === undefined) {
        // No listen event exists on the web server: poll until it binds.
        timer = setTimeout(tick, POLL_INTERVAL_MS)
        timer.unref?.()
        return
      }
      void enqueue().then(() => {
        if (stopped) return
        // The address Telegram dials depends on the publications just settled:
        // a boot without a published authority has none to offer, and one that
        // has just come up must be told about it without a manual retry.
        void settleWebhook()
        // Re-ask the fence itself rather than trusting our own bookkeeping: an
        // entry this plugin added is not guaranteed to outlive a reload.
        const tailnetHolds = view.state !== 'serving'
          || (typeof view.authority === 'string' && admitAuthority(ctx, view.authority, true))
        const lanHolds = lanView.state !== 'serving'
          || (typeof lanView.authority === 'string' && admitAuthority(ctx, lanView.authority, false))
        if (!tailnetHolds) {
          // The serve handler may still be up; forgetting the target republishes it.
          publishedTarget = undefined
          view.state = 'starting'
        }
        if (!lanHolds) lanView.state = 'starting'
        if (!announced && view.state === 'serving') {
          announced = true
          try {
            // The authority only; the tokenized link stays in Settings.
            ctx.logger.info(`mobile access: serving https://${view.authority}/ from the tailnet`)
          } catch {
            // Logging is best effort and must not break publication.
          }
        }
        if (!announcedLan && lanView.state === 'serving') {
          announcedLan = true
          try {
            ctx.logger.info(`mobile access: serving http://${lanView.authority}/ from the local network`)
          } catch {
            // Logging is best effort and must not break publication.
          }
        }
        if (!announcedPublic && view.public.state === 'serving') {
          announcedPublic = true
          try {
            // The sign-in page, not a tokenized link: that one carries a secret
            // and stays in Settings.
            ctx.logger.info(`mobile access: serving ${String(view.public.url)} from the internet`)
          } catch {
            // Logging is best effort and must not break publication.
          }
        }
        // Count failures per publication: a machine without Tailscale must not
        // make the Wi-Fi link retry faster than needed, and a half that has used
        // all its attempts must not keep the whole loop at the fast pace either.
        // Both halves keep being tried, the exhausted one on the slow beat: a
        // laptop that joins another network gets its Wi-Fi link back on its own.
        const wantsFast = (name, state) => state !== 'serving' && attempts[name] <= RETRY_LIMIT
        const retrying = wantsFast('tailnet', view.state) || wantsFast('lan', lanView.state)
        timer = setTimeout(tick, retrying ? RETRY_INTERVAL_MS : HEALTH_INTERVAL_MS)
        timer.unref?.()
      }).catch((error) => {
        if (stopped) return
        if (error instanceof Error && error.message.includes('inactive context')) return
        const message = error instanceof Error ? error.message : String(error)
        try {
          ctx.logger.warn(`mobile access: publication failed: ${message}`)
        } catch {
          // The fiber may already be gone; the failure must not become fatal.
        }
      })
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
      // The listener first: it points at a port that is about to disappear, and
      // nothing is gained by leaving it bound while the tailnet handler is
      // withdrawn.
      const dropped = closeBridge().catch(() => undefined)
      // The webhook goes too: this Host is what answered it, and Telegram would
      // otherwise keep delivering into a path nothing serves.
      const cleared = clearWebhook().catch(() => undefined)
      if (publishedTarget === undefined) return Promise.all([dropped, cleared])
      publishedTarget = undefined
      const cli = resolveCli()
      // The public half is withdrawn explicitly: this plugin turned Funnel on, so
      // it turns it off rather than leaving a machine reachable from the internet
      // after the plugin is gone.
      return Promise.all([dropped, cleared, withdrawFunnel(cli, runCommand), withdrawServe(cli, runCommand)])
    }
  }, 'mobile-access: publication lifecycle')

  ctx.effect(() => mountBrowsePicker(ctx), 'mobile-access: directory picker backend')
}

/**
 * Mount the browse directory picker as a Loader row.
 *
 * The bundle patch disables the shipped `directory-picker-auto` row; the backend
 * that takes its place is mounted here, for the reason given at
 * {@link PICKER_PACKAGE}. The browse dialog stays registered by the client row
 * in the patch, and this bundle's browser half occupies the directory-flow holes
 * that the disabled adaptive row no longer fills.
 *
 * At boot the replaced row is disabled before this plugin activates, so the
 * first attempt succeeds. On a live recomposition the outgoing backend may still
 * hold the `directoryPicker` seam for a few turns: the loader disposes a removed
 * entry without awaiting it, so the incoming backend is refused with a
 * duplicate-service error until that disposal completes.
 *
 * @param ctx - host Cordis context with `loader`.
 * @returns a disposer that removes the row and joins its teardown.
 */
export async function mountBrowsePicker (ctx) {
  const unmount = async () => {
    const entry = ctx.loader.store[PICKER_ENTRY]
    if (entry === undefined) return
    const disposal = entry.fiber?.dispose()
    ctx.loader.remove(PICKER_ENTRY)
    await disposal
  }
  let failure
  for (let attempt = 1; attempt <= PICKER_ATTEMPTS; attempt += 1) {
    try {
      // Whatever an earlier attempt left behind goes first: the loader never
      // retries a retained entry, so creating over a live id would reuse the
      // failed one instead of mounting a fresh one.
      await unmount()
      await ctx.loader.create({ id: PICKER_ENTRY, name: PICKER_PACKAGE })
      const entry = ctx.loader.resolve(PICKER_ENTRY)
      // An entry whose import failed keeps no fiber: creating it is not loading
      // it, so this is the only place the failure shows up.
      if (entry.fiber === undefined) throw new Error(`failed to import ${PICKER_PACKAGE}`)
      await entry.fiber.await()
      failure = undefined
      break
    } catch (cause) {
      failure = cause
      // Only a held seam is worth waiting out: a missing package or a broken one
      // answers the same way on every attempt.
      if (!PICKER_HOLD_PATTERN.test(firstLine(cause))) break
      if (attempt === PICKER_ATTEMPTS) break
      await new Promise((resolve) => { setTimeout(resolve, PICKER_INTERVAL_MS) })
    }
  }
  if (failure !== undefined) {
    // A failed row left in the loader turns the whole bundle's report into
    // `failed`, so it is removed. The rest of the plugin keeps serving: a
    // missing picker breaks "add workspace", not the link or the sign-in.
    await unmount()
    try {
      ctx.logger.warn(`mobile access: the browse directory picker did not start (${firstLine(failure)}); adding a workspace will not offer to browse folders`)
    } catch {
      // Logging is best effort and must not break publication.
    }
  }
  return unmount
}
