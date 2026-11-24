/**
 * Host half of the mobile-access bundle.
 *
 * Publishes the running GUI on this machine's tailnet name through
 * `tailscale serve`, which terminates TLS and forwards to the local listener
 * while preserving the original `Host`. Because that forwarded authority is not
 * loopback, Connection's browser-trust fence only accepts it once the authority
 * is in `ctx.connection.trustedHosts`.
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
 * @module @local/dsh-mobile-access
 */

import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { promisify } from 'node:util'
import { encode } from './qr.js'

/** Stable Cordis plugin name. */
export const name = 'mobile-access'

/** The Host must be served by Connection over the web server. */
export const inject = ['webServer', 'connection']

const execFileAsync = promisify(execFile)

/** HTTPS port `tailscale serve` publishes on the tailnet. */
const HTTPS_PORT = Number.parseInt(process.env.DSH_MOBILE_HTTPS_PORT ?? '8443', 10)

/** Exact Fetch route the Settings section reads. */
const ROUTE_PATH = '/api/mobile-access'

/**
 * First page the phone loads: the same-origin document that forwards the launch
 * token to Connection's index. See the module comment for why it exists.
 */
const ENTRY_PATH = '/mobile'

/** The entry document; it is constant and reads the query string itself. */
const ENTRY_DOCUMENT = `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>DeepSeek Harness</title>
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
    throw new Error(`tailscale reported ${JSON.stringify(authority)}, which is not a bare host[:port] authority`)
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
 * @param ctx - host context carrying `webServer` and `connection`.
 * @param authority - bare `host:port` the phone will dial.
 * @returns true only when the fence admits that authority.
 */
function admitAuthority (ctx, authority) {
  const url = new URL(`https://${authority}/`)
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
 * @param authority - bare `host:port` currently published, if any.
 * @returns true when this listener owns the document for that host.
 */
function entryHostAllowed (host, authority) {
  if (typeof host !== 'string' || host === '') return false
  const name = host.toLowerCase()
  if (authority !== undefined && name === authority.toLowerCase()) return true
  const hostname = name.startsWith('[') ? name.slice(0, name.indexOf(']') + 1) : name.split(':')[0]
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]'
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
 * Origin `tailscale serve` should forward to for this listener.
 * @param host - the web server's configured bind address.
 * @returns a loopback origin when the server binds every interface.
 */
function targetOrigin (host) {
  if (typeof host !== 'string' || host === '' || host === '0.0.0.0' || host === '::' || host === '*') {
    return 'http://127.0.0.1'
  }
  return host.includes(':') ? `http://[${host}]` : `http://${host}`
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
 * Install the tailnet publication, the entry document and the Settings route.
 * @param ctx - host Cordis context with `webServer` and `connection`.
 */
export function apply (ctx) {
  /** What the Settings section renders. */
  const view = {
    state: 'starting',
    authority: undefined,
    url: undefined,
    qr: undefined,
    message: undefined,
  }

  /** Local origin currently forwarded by our serve handler, once published. */
  let publishedTarget
  let announced = false
  // Serialize publications: the poll, the status route and the retry button share one tail.
  let queue = Promise.resolve()

  const fail = (cause, authority) => {
    Object.assign(view, {
      state: 'error',
      authority,
      url: undefined,
      qr: undefined,
      message: firstLine(cause),
    })
    return view
  }

  const settle = async () => {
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
      return fail(cause)
    }
    if (dns === '') return fail(new Error('Tailscale reports no tailnet DNS name for this node.'))
    const authority = `${dns}:${String(HTTPS_PORT)}`
    // Trust first, publish second: the authority is unreachable until the serve
    // handler exists, while the reverse order would reject the first requests
    // that race the publication.
    let granted
    try {
      granted = trustAuthority(ctx, authority)
    } catch (cause) {
      return fail(cause, authority)
    }
    if (!granted) {
      return fail(new Error(
        `This Connection build does not expose the trustedHosts list, so ${authority} cannot be admitted and the `
        + 'link would answer 403. Add the tailnet name to the connection row of the profile patch instead.',
      ), authority)
    }
    if (!admitAuthority(ctx, authority)) {
      return fail(new Error(
        `Connection still refuses ${authority} after the runtime grant, so the phone would receive 403 on every `
        + 'API call. Add the tailnet name to the connection row of the profile patch instead.',
      ), authority)
    }
    // No token means the Token provider is not mounted: publishing would hand out
    // a link nobody can sign in with.
    const url = tokenizedEntryUrl(ctx, `https://${authority}${ENTRY_PATH}`)
    if (url === undefined) {
      return fail(new Error(
        'No tokenized entry URL was offered for this authority, so the link cannot sign a phone in. '
        + 'Mount the authentication-token provider, then retry.',
      ), authority)
    }
    try {
      await publishServe(cli, target)
    } catch (cause) {
      return fail(cause, authority)
    }
    publishedTarget = target
    Object.assign(view, { state: 'serving', authority, url, qr: qrPayload(url), message: undefined })
    return view
  }

  const enqueue = () => {
    queue = queue.then(settle, settle)
    return queue
  }

  /** Status payload for the Settings section; never cached by the browser. */
  const payload = () => Response.json({
    ok: view.state === 'serving',
    state: view.state,
    authority: view.authority,
    url: view.url,
    qr: view.qr,
    message: view.message,
  }, { headers: { 'cache-control': 'no-store' } })

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE_PATH,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method === 'POST') {
        // An explicit retry forgets the previous failure and republishes.
        publishedTarget = undefined
        view.state = 'starting'
        await enqueue()
      } else {
        await queue
      }
      return payload()
    },
  }), 'mobile-access: settings route')

  // A `webserver/request` listener answers before route selection and admission,
  // which is what the entry document needs: it holds no secret, it must load
  // before any cookie exists, and a route would be refused with 403 on an
  // untrusted `Host` even when declared anonymous. It is served only for the
  // published authority, so it does not answer arbitrary hosts.
  ctx.on('webserver/request', (request, response, next) => {
    /* v8 ignore next -- node:http always supplies url on server requests. */
    const url = new URL(request.url ?? '/', 'http://dsh.invalid')
    if (url.pathname !== ENTRY_PATH) return next()
    if (!entryHostAllowed(request.headers?.host, view.authority)) return next()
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

  ctx.effect(() => {
    let timer
    let stopped = false
    let attempts = 0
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
        if (view.state === 'serving') {
          // Re-ask the fence itself rather than trusting our own bookkeeping: an
          // entry this plugin added is not guaranteed to outlive a reload.
          if (!admitAuthority(ctx, view.authority)) {
            publishedTarget = undefined
            view.state = 'starting'
            timer = setTimeout(tick, POLL_INTERVAL_MS)
            timer.unref?.()
            return
          }
          attempts = 0
          if (!announced) {
            announced = true
            try {
              // The authority only; the tokenized link stays in Settings.
              ctx.logger.info(`mobile access: serving https://${view.authority}/ from the tailnet`)
            } catch {
              // Logging is best effort and must not break publication.
            }
          }
          timer = setTimeout(tick, HEALTH_INTERVAL_MS)
          timer.unref?.()
          return
        }
        attempts += 1
        if (attempts > RETRY_LIMIT) return
        timer = setTimeout(tick, RETRY_INTERVAL_MS)
        timer.unref?.()
      })
    }
    tick()
    return () => {
      stopped = true
      clearTimeout(timer)
      if (publishedTarget === undefined) return undefined
      publishedTarget = undefined
      return withdrawServe(resolveCli())
    }
  }, 'mobile-access: tailscale serve lifecycle')
}
