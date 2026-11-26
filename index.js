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

import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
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

/** Stable Cordis plugin name. */
export const name = 'mobile-access'

/**
 * The Host must be served by Connection over the web server, and the sign-in
 * cookie's signing secret lives in the persistent credential store.
 */
export const inject = ['webServer', 'connection', 'connection.authentication', 'credentials', 'loader']

const execFileAsync = promisify(execFile)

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
 * @returns the fully qualified name without the trailing dot, or an empty string when absent.
 */
async function readTailnetName (cli) {
  const { stdout } = await execFileAsync(cli, ['status', '--json'], EXEC_OPTIONS)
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
 */
async function publishServe (cli, target) {
  await execFileAsync(
    cli,
    ['serve', '--bg', '--yes', `--https=${String(HTTPS_PORT)}`, target],
    EXEC_OPTIONS,
  )
}

/**
 * Drop our handler for the tailnet HTTPS port. A missing handler exits non-zero
 * with "handler does not exist", which is already the desired end state.
 * @param cli - Tailscale CLI path.
 */
async function withdrawServe (cli) {
  try {
    await execFileAsync(cli, ['serve', `--https=${String(HTTPS_PORT)}`, 'off'], EXEC_OPTIONS)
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
 * @returns the funnelled authorities, empty when the field is absent.
 */
async function funnelledAuthorities (cli) {
  const { stdout } = await execFileAsync(cli, ['serve', 'status', '--json'], EXEC_OPTIONS)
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
 */
async function publishFunnel (cli, target) {
  await execFileAsync(
    cli,
    ['funnel', '--bg', '--yes', `--https=${String(HTTPS_PORT)}`, target],
    EXEC_OPTIONS,
  )
}

/**
 * Stop funnelling our port, leaving the tailnet handler alone.
 * @param cli - Tailscale CLI path.
 */
async function withdrawFunnel (cli) {
  try {
    await execFileAsync(cli, ['funnel', `--https=${String(HTTPS_PORT)}`, 'off'], EXEC_OPTIONS)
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

/**
 * Install the tailnet and public publications, the sign-in, the entry document
 * and the Settings route.
 *
 * @param ctx - host Cordis context with `webServer`, `connection`,
 *   `credentials` and `loader`.
 */
export async function apply (ctx) {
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
      if (!(await funnelledAuthorities(cli)).includes(authority)) {
        await publishFunnel(cli, target)
        if (!(await funnelledAuthorities(cli)).includes(authority)) {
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

  const settleTailnet = async () => {
    const port = ctx.webServer.port
    if (port === undefined) {
      // The listener has not bound yet; the poll publishes once it does.
      return view
    }
    const target = `${targetOrigin(ctx.webServer.host)}:${String(port)}`
    if (publishedTarget === target && view.state === 'serving') return view
    const cli = resolveCli()
    let dns
    try {
      dns = await readTailnetName(cli)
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
      await publishServe(cli, target)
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
    const port = ctx.webServer.port
    if (port === undefined) return lanView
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
        created = await openBridge(address, upstreamHost(ctx.webServer.host), port)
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

  /** Status payload for the Settings section; never cached by the browser. */
  const payload = async () => {
    const signIn = await signInState()
    const signInProblemText = signIn.problem
    const google = await googleState()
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
  ctx.on('webserver/request', (request, response, next) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return next()
    const headers = request.headers ?? {}
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== '/') return next()
    const destination = headerValue(headers, 'sec-fetch-dest')
    if (destination !== undefined && destination !== 'document') return next()
    if (!foreignBrowserSource(headers)) return next()
    const authorities = [view.authority, lanView.authority].filter((value) => typeof value === 'string')
    if (!entryHostAllowed(headers.host, authorities)) return next()
    response.writeHead(302, {
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
      location: `${ENTRY_PATH}${url.search}`,
    })
    response.end()
    return undefined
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
    if ((request.method === 'GET' || request.method === 'HEAD') && INSTALL_ASSETS.has(url.pathname)) {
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
      if (ctx.webServer.port === undefined) {
        // No listen event exists on the web server: poll until it binds.
        timer = setTimeout(tick, POLL_INTERVAL_MS)
        timer.unref?.()
        return
      }
      void enqueue().then(() => {
        if (stopped) return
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
      if (publishedTarget === undefined) return dropped
      publishedTarget = undefined
      const cli = resolveCli()
      // The public half is withdrawn explicitly: this plugin turned Funnel on, so
      // it turns it off rather than leaving a machine reachable from the internet
      // after the plugin is gone.
      return Promise.all([dropped, withdrawFunnel(cli), withdrawServe(cli)])
    }
  }, 'mobile-access: publication lifecycle')

  ctx.effect(() => mountBrowsePicker(ctx), 'mobile-access: directory picker backend')
}

/**
 * Mount the browse directory picker as a Loader row.
 *
 * The bundle patch disables the shipped `directory-picker-auto` row; the backend
 * that takes its place is mounted here, for the reason given at
 * {@link PICKER_PACKAGE}. The surface half is a patch row and needs no help.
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
