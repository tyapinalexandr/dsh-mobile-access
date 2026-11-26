// Drives the real apply() of this plugin against a fake Cordis context and
// asserts what the internet side admits. No `tailscale` command runs.
//
// The plugin reads its settings from the environment at import time, so one
// process covers one configuration; test/run.mjs starts it once per mode.
//
//   MOBILE_ACCESS_ALLOW_IPS   client allow list, `''` for none
//   MOBILE_ACCESS_GOOGLE_*    OAuth client; empty means the sign-in is unset

process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID ??= 'cid.apps.googleusercontent.com'
process.env.MOBILE_ACCESS_GOOGLE_CLIENT_SECRET ??= 'shh'
process.env.MOBILE_ACCESS_GOOGLE_EMAILS ??= 'owner@example.com'
process.env.MOBILE_ACCESS_ALLOW_IPS ??= '206.245.128.190'
// Pin the Wi-Fi port so the test never competes for the real one.
process.env.DSH_MOBILE_LAN_PORT ??= '65500'

import assert from 'node:assert/strict'
import { encodeToken, deriveKey, cookieNameFor, encodeSecret, headerValue } from '../access.js'
const ALLOW_IPS = process.env.MOBILE_ACCESS_ALLOW_IPS
const SIGN_IN = process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID !== ''
  && process.env.MOBILE_ACCESS_GOOGLE_CLIENT_SECRET !== ''
const OWNER = process.env.MOBILE_ACCESS_GOOGLE_EMAILS
// The Funnel visitor the assertions dial as, and one the default list refuses.
const ADMITTED = '206.245.128.190'
const STRANGER = '1.1.1.1'
const TAILNET = '100.96.94.78'

const secret = encodeSecret(Buffer.alloc(32, 5))
const sessionKey = deriveKey(Buffer.alloc(32, 5), 'session')

const requestListeners = []
const upgradeListeners = []
const indexInjectListeners = []
let statusRoute
let oauthRoute
let provider

// The bundle patch disables the shipped picker row and this plugin mounts the
// browse backend itself, so `apply()` needs a Loader. These stand in for the
// parts it uses: a row store, `create`, `resolve` and `remove`.
//
// `faults` are handed to the first `create` calls in order. They stand for a
// live recomposition, where the outgoing backend still holds the
// `directoryPicker` service and the incoming one is refused with
// `service "directoryPicker" has been registered at <NativeDirectoryPicker>`.
// The real loader keeps such a row with a failed fiber and never retries it, so
// the plugin has to remove the row and try again.
const HOLD = 'service "directoryPicker" has been registered at <NativeDirectoryPicker>'
const pickerFaults = [HOLD]
const pickerRows = []
const pickerCreated = []
const pickerDisposed = []
const loader = {
  store: Object.create(null),
  async create (options) {
    const id = options.id ?? `row-${String(pickerRows.length + 1)}`
    pickerCreated.push({ id, name: options.name })
    const fault = pickerFaults.shift()
    const entry = {
      id,
      options,
      // A row whose start rejected keeps a fiber that rethrows on `await()`;
      // one whose import failed has no fiber at all. Both are load failures.
      fiber: {
        await: async () => { if (fault !== undefined) throw new Error(fault) },
        dispose: () => {
          if (entry.disposed) return Promise.resolve()
          entry.disposed = true
          pickerDisposed.push(id)
          return Promise.resolve()
        },
      },
    }
    loader.store[id] = entry
    pickerRows.push(entry)
    return id
  },
  resolve (id) {
    const entry = loader.store[id]
    if (entry === undefined) throw new Error(`cannot resolve entry ${id}`)
    return entry
  },
  remove (id) {
    const entry = loader.resolve(id)
    delete loader.store[id]
    // `EntryGroup.remove` disposes the row it drops without awaiting it, which
    // is the race this plugin works around.
    void entry.fiber?.dispose()
    return entry
  },
}

// Stands in for dsh-credentials-local: a ref resolves from the values the form
// saved first, then from the launch environment, which is the order the real
// provider's `file` and `env` layers have.
const savedRefs = new Map()
const SECRET_REF = 'MOBILE_ACCESS_GOOGLE_CLIENT_SECRET'
// Same shape the provider returns: the file layer is masked, the environment
// layer is only reported as present.
const maskSaved = (value) => (value.length < 12 ? '••••' : `${value.slice(0, 5)}••••${value.slice(-4)}`)

// Effects that returned a promise instead of a disposer: their setup is still
// running when `apply()` resolves, and the test joins them where it matters.
const effectTasks = []

// The smallest context `apply()` needs. `bail` denies every admission probe, so
// publication stops before the Tailscale CLI would be spawned.
//
// `webServer` mirrors the real service where the plugin touches it: `tapIndex`
// keeps the transforms so the test can render an index the way the web server
// does (rows first, then taps), and `emit` below has to deliver
// `webserver/index-inject` into a table of its own rather than into the upgrade
// listeners, which is where the single bucket used to put every event.
const indexTaps = []
const ctx = {
  loader,
  webServer: {
    port: 65501,
    host: '127.0.0.1',
    protocol: 'http:',
    tapIndex: (transform) => {
      indexTaps.push(transform)
      return () => {
        const at = indexTaps.indexOf(transform)
        if (at !== -1) indexTaps.splice(at, 1)
      }
    },
  },
  connection: {
    trustedHosts: [],
    createPeer: (options) => ({ id: 'owner-peer', principal: options.principal }),
    fetch: {
      register: (definition) => {
        if (definition.path === '/api/mobile-access') statusRoute = definition.fetch
        else if (definition.path === '/api/mobile-access/google') oauthRoute = definition
        else throw new Error(`unexpected route ${definition.path}`)
        return () => {}
      },
    },
    authentication: { register: (candidate) => { provider = candidate; return () => {} } },
  },
  credentials: {
    resolve: async (ref) => {
      if (savedRefs.has(ref)) return { value: savedRefs.get(ref), source: 'file' }
      const ambient = process.env[ref]
      if (typeof ambient === 'string' && ambient !== '') return { value: ambient, source: 'env' }
      return undefined
    },
    describe: async (ref) => {
      if (savedRefs.has(ref)) return { configured: true, source: 'file', writable: true, masked: maskSaved(savedRefs.get(ref)) }
      const ambient = process.env[ref]
      if (typeof ambient === 'string' && ambient !== '') return { configured: true, source: 'env', writable: true }
      return { configured: false, writable: true }
    },
    set: async (ref, value) => {
      // The real provider refuses an empty value; the plugin must call unset.
      if (value === '') throw new Error(`an empty value cannot be stored for ${ref}`)
      savedRefs.set(ref, value)
    },
    unset: async (ref) => { savedRefs.delete(ref) },
    modifyRecord: async (_key, mutate) => {
      // Hand back a fixed secret so the test can sign a cookie with the same key.
      await mutate(undefined)
      return { kind: 'grant', payload: { version: 1, secret } }
    },
  },
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  // Real `Fiber.effect` accepts a synchronous disposer, an async one, or a
  // promise that resolves to one. `apply()` uses the last shape for the picker
  // mount, so the stub has to keep that promise and hand it back for disposal
  // instead of dropping it.
  effect: (run) => {
    const result = run()
    if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
      const pending = Promise.resolve(result)
      effectTasks.push(pending)
      return () => pending.then((dispose) => { if (typeof dispose === 'function') return dispose() })
    }
    return () => { if (typeof result === 'function') return result() }
  },
  on: (name, listener, prepend) => {
    // `webserver/index-inject` is the one event here with its own subscriber list:
    // the real server emits it while rendering an index, and the plugin fills a
    // fresh table on every render rather than at activation.
    const bucket = name === 'webserver/request'
      ? requestListeners
      : name === 'webserver/index-inject' ? indexInjectListeners : upgradeListeners
    if (prepend === true) bucket.unshift(listener)
    else bucket.push(listener)
    return () => {}
  },
  bail: () => ({ kind: 'deny' }),
  emit: (_scope, name, table, peer) => {
    if (name !== 'webserver/index-inject') return
    for (const listener of [...indexInjectListeners]) listener(table, peer)
  },
  get: () => undefined,
}

// The Token provider would exchange a valid `/?token=` for a cookie. Its row
// activates before this bundle in the profile, so its listener is already in the
// pipeline when this one adds its own: the stub is registered first to keep that
// order, and a request it answers never reaches the listeners below.
let tokenExchanges = 0
requestListeners.push((request, response, next) => {
  const url = new URL(request.url ?? '/', 'http://dsh.invalid')
  if (!url.searchParams.has('token')) return next()
  tokenExchanges += 1
  response.writeHead(303, { location: './' })
  response.end()
  return undefined
})

const { apply, mountBrowsePicker } = await import('../index.js')
await apply(ctx)

// The picker backend is mounted by the plugin, not by a patch row, so it mounts
// here against the fault above: the first attempt meets the outgoing picker
// still holding the service, the second one succeeds. This is the recomposition
// that used to leave the whole bundle unactivatable.
await Promise.all(effectTasks)
assert.equal(pickerCreated.length, 2, 'the held seam is waited out once, not given up on')
assert.equal(pickerCreated[0].name, '@deepseek-ai/dsh-host-directory-picker-browse')
assert.deepEqual(pickerDisposed, ['mobile-access-directory-picker'], 'the failed row is removed before the retry')
assert.equal(pickerRows[pickerRows.length - 1].disposed, undefined, 'the row that did start is left alone')
assert.ok(pickerRows.slice(0, -1).every((row) => row.disposed), 'every failed attempt is disposed of')
assert.deepEqual(Object.keys(loader.store), ['mobile-access-directory-picker'], 'only one picker row is left mounted')

const status = await (await statusRoute({ method: 'GET' })).json()
const authority = status.authority
assert.equal(typeof authority, 'string', 'the tailnet authority should be known after the first pass')
const lanAuthority = status.lan.authority

// A route handler takes a buffered Request, so the tests hand it the same shape
// the Fetch transport would.
const oauthRequest = (body) => new Request('http://dsh.invalid/api/mobile-access/google', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const makeResponse = () => {
  const response = { status: undefined, headers: undefined, body: undefined, ended: false }
  response.writeHead = (code, headers) => { response.status = code; response.headers = headers ?? {} }
  response.end = (body) => { response.ended = true; response.body = body }
  return response
}

// A waterfall as Cordis dispatches it: outermost first, `next()` continues.
const drive = async (request) => {
  const response = makeResponse()
  let reached = false
  const step = async (index) => {
    if (index >= requestListeners.length) { reached = true; return }
    let advanced = false
    const next = async () => { if (advanced) return; advanced = true; await step(index + 1) }
    await requestListeners[index](request, response, next)
    // A listener that neither continued nor answered would hang a real request;
    // count it as reached so a failure is reported against the gate.
    if (!advanced && response.status === undefined) reached = true
  }
  await step(0)
  return { response, reached }
}

const driveUpgrade = async (request) => {
  const chunks = []
  const socket = { destroyed: false, end: (data) => chunks.push(String(data)) }
  let reached = false
  const step = async (index) => {
    if (index >= upgradeListeners.length) { reached = true; return }
    let advanced = false
    const next = async () => { if (advanced) return; advanced = true; await step(index + 1) }
    await upgradeListeners[index](request, socket, Buffer.alloc(0), undefined, next)
  }
  await step(0)
  return { reached, chunks }
}

// What Tailscale forwards for a visitor arriving through Funnel: the client
// address in `x-forwarded-for`, no tailnet identity headers.
const publicHeaders = (extra = {}) => ({
  host: authority,
  'x-forwarded-host': authority,
  'x-forwarded-proto': 'https',
  'x-forwarded-for': ADMITTED,
  'tailscale-funnel-request': '?1',
  accept: 'text/html,application/xhtml+xml',
  ...extra,
})

const sessionCookie = () => {
  const value = encodeToken({ authority, email: OWNER, expiresAt: Date.now() + 60000 }, sessionKey)
  return `${cookieNameFor('dsh-mobile-auth-', authority)}=${value}`
}

// A browser without a session is sent to the sign-in page.
const expectSignInRedirect = async (headers = publicHeaders()) => {
  const { response, reached } = await drive({ method: 'GET', url: '/', headers })
  assert.equal(reached, false, 'nothing below the gate may answer')
  assert.equal(response.status, 302)
  assert.equal(response.headers.location, '/mobile/login')
}

// 1. A tokenized link from the internet never reaches the Token provider.
{
  const { response, reached } = await drive({ method: 'GET', url: '/?token=launch', headers: publicHeaders() })
  assert.equal(tokenExchanges, 0, 'the launch token must not be exchanged on the public path')
  assert.equal(reached, false)
  assert.equal(response.status, 302)
  assert.equal(response.headers.location, '/mobile/login')
}

// 2. The entry document is not handed out either.
{
  const { response, reached } = await drive({ method: 'GET', url: '/mobile?token=launch', headers: publicHeaders() })
  assert.equal(reached, false)
  assert.equal(response.status, 302)
  assert.equal(response.headers.location, '/mobile/login')
}

// 3. A browser navigation is redirected; an API call is refused, not sent into
// HTML where the client would only report a parse error.
{
  await expectSignInRedirect()
  const { response } = await drive({
    method: 'POST',
    url: '/api/chat',
    headers: publicHeaders({ accept: '*/*', 'content-type': 'application/json' }),
  })
  assert.equal(response.status, 401)
}

// 4. The sign-in hops are answered by the sign-in handler, not by the gate.
if (SIGN_IN) {
  const { response } = await drive({ method: 'GET', url: '/mobile/login', headers: publicHeaders() })
  assert.equal(response.status, 302)
  assert.match(String(response.headers.location), /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth/)
  assert.equal(response.headers['referrer-policy'], 'no-referrer')
  const cookie = String(response.headers['set-cookie'])
  assert.match(cookie, /Path=\/mobile/, 'the state cookie rides the sign-in routes only')
  assert.match(cookie, /HttpOnly/)
  assert.match(cookie, /Secure/, 'the public hop is TLS through the proxy')
  // Without its state cookie the callback is refused by the sign-in handler:
  // a redirect into the sign-in page would loop.
  const callback = await drive({ method: 'GET', url: '/mobile/oauth/callback?code=x&state=y', headers: publicHeaders() })
  assert.equal(callback.response.status, 403)
  assert.doesNotMatch(String(callback.response.headers.location ?? ''), /\/mobile\/login/)
} else {
  // No OAuth client: the hop explains the missing value and admits nobody.
  const { response, reached } = await drive({ method: 'GET', url: '/mobile/login', headers: publicHeaders() })
  assert.equal(reached, false)
  assert.equal(response.status, 403)
  assert.equal(response.headers.location, undefined)
}

// 5. A signed-in browser passes the gate and is proved to Connection.
{
  const headers = publicHeaders({ cookie: sessionCookie() })
  const { response, reached } = await drive({ method: 'GET', url: '/', headers })
  assert.equal(reached, true, 'a signed-in browser must reach the app')
  assert.equal(response.status, undefined)
  const api = await drive({ method: 'GET', url: '/api/sessions', headers: { ...headers, accept: '*/*' } })
  assert.equal(api.reached, true)
  assert.deepEqual(provider.authenticate({ headers }), { id: 'owner-peer', principal: { kind: 'owner' } })
}

// 6. A cookie minted for another authority is not a session here.
{
  const foreign = encodeToken({ authority: 'evil.example:8443', email: OWNER, expiresAt: Date.now() + 60000 }, sessionKey)
  const name = cookieNameFor('dsh-mobile-auth-', authority)
  const { response } = await drive({ method: 'GET', url: '/', headers: publicHeaders({ cookie: `${name}=${foreign}` }) })
  assert.equal(response.status, 302)
}

// 7. The client allow list decides who may start a sign-in.
{
  const headers = publicHeaders({ 'x-forwarded-for': STRANGER })
  if (ALLOW_IPS === '') {
    // No list: a stranger reaches the sign-in gate, which still admits nobody.
    await expectSignInRedirect(headers)
    const login = await drive({ method: 'GET', url: '/mobile/login', headers })
    assert.equal(login.response.status, SIGN_IN ? 302 : 403)
  } else {
    const { response, reached } = await drive({ method: 'GET', url: '/', headers })
    assert.equal(response.status, 403)
    assert.equal(reached, false)
    assert.match(String(response.headers['content-type']), /text\/html/,
      'the refusal is a page that names the setting')
    assert.match(String(response.body), /MOBILE_ACCESS_ALLOW_IPS/,
      'the refusal says which setting to change')
    const login = await drive({ method: 'GET', url: '/mobile/login', headers })
    assert.equal(login.response.status, 403, 'the allow list fences the start of a sign-in')
  }
}

// 7b. The address list decides who may *start* a sign-in, not who may finish
//     one. A phone on a mobile network changes address mid-flow; fencing that
//     hop left the browser on a bare `forbidden` right after Google.
{
  const moved = '212.192.11.29'
  // The return hop is answered by the sign-in handler whatever the address.
  const callback = await drive({
    method: 'GET', url: '/mobile/oauth/callback?code=x&state=y',
    headers: publicHeaders({ 'x-forwarded-for': moved }),
  })
  assert.equal(callback.reached, false)
  assert.doesNotMatch(String(callback.response.body ?? '').trim(), /^forbidden$/,
    'the return from Google must not be a bare forbidden')
  // Starting a sign-in is still fenced when the list is set.
  if (ALLOW_IPS !== '') {
    const login = await drive({
      method: 'GET', url: '/mobile/login',
      headers: publicHeaders({ 'x-forwarded-for': moved }),
    })
    assert.equal(login.response.status, 403)
    assert.match(String(login.response.headers['content-type']), /text\/html/,
      'the refusal explains itself instead of printing one word')
    assert.match(String(login.response.body), /MOBILE_ACCESS_ALLOW_IPS/)
  }
  // A session that already exists survives the address change.
  if (SIGN_IN) {
    const { reached } = await drive({
      method: 'GET', url: '/',
      headers: publicHeaders({ 'x-forwarded-for': moved, cookie: sessionCookie() }),
    })
    assert.equal(reached, true, 'a signed-in browser keeps working after its address changes')
    if (ALLOW_IPS !== '') {
      const socket = await driveUpgrade({
        headers: publicHeaders({ 'x-forwarded-for': moved, cookie: sessionCookie() }),
      })
      assert.equal(socket.reached, true, 'a websocket from a signed-in browser survives it too')
    }
  }
}

// 7c. Headers reach a resource handler as a Fetch `Headers`, not as the
//     `node:http` bag. Reading one as the other hid the client address and the
//     cookie, so the entry document answered 401 and showed the pairing page.
{
  const bag = { host: authority, cookie: 'a=b' }
  const fetchHeaders = new Headers({ host: authority, cookie: 'a=b' })
  assert.equal(headerValue(bag, 'host'), authority)
  assert.equal(headerValue(fetchHeaders, 'host'), authority, 'a Fetch Headers must be readable')
  assert.equal(headerValue(fetchHeaders, 'cookie'), 'a=b')
  assert.equal(headerValue(fetchHeaders, 'x-forwarded-for'), undefined)
  // The Session provider is handed the same shape, so a `Headers` must also
  // prove a session; otherwise the entry document answers 401 for a browser
  // that is in fact signed in.
  const proved = provider.authenticate({
    headers: new Headers({ host: authority, cookie: sessionCookie() }),
  })
  assert.deepEqual(proved, { id: 'owner-peer', principal: { kind: 'owner' } },
    'a Fetch Headers must prove the session to Connection')
}

// 7d. The hop that hands out the session must not send the browser to `/`.
//     Google returns to the callback as a cross-site navigation, and
//     Connection's browser-trust fence answers a cross-site `GET /` with a bare
//     `forbidden` — before this plugin's gate runs, so no code here could soften
//     it. The landing page is therefore this plugin's own entry document: the
//     navigation it starts to `/` is same-origin, which the fence admits.
if (SIGN_IN) {
  const nonce = 'nonce-for-7d'
  const clientId = process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID
  const pending = encodeToken({
    nonce, verifier: 'v'.repeat(43), authority, clientId, expiresAt: Date.now() + 60000,
  }, deriveKey(Buffer.alloc(32, 5), 'state'))
  const stateName = cookieNameFor('dsh-mobile-state-', authority)
  const claims = {
    aud: clientId,
    iss: 'https://accounts.google.com',
    exp: Math.floor(Date.now() / 1000) + 300,
    email: OWNER,
    email_verified: true,
  }
  const idToken = `header.${Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url')}.signature`
  const realFetch = globalThis.fetch
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/oauth2\.googleapis\.com\/token$/)
    return new Response(JSON.stringify({ id_token: idToken }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  try {
    const { response, reached } = await drive({
      method: 'GET',
      url: `/mobile/oauth/callback?code=abc&state=${nonce}`,
      headers: publicHeaders({ cookie: `${stateName}=${pending}` }),
    })
    assert.equal(reached, false, 'the sign-in handler answers this hop')
    assert.equal(response.status, 303)
    assert.notEqual(response.headers.location, '/',
      'a redirect straight to `/` lands as a cross-site navigation, which the fence refuses')
    assert.equal(response.headers.location, '/mobile', 'the browser lands on the entry document')
    const cookies = [response.headers['set-cookie']].flat().join('\n')
    assert.match(cookies, /dsh-mobile-auth-/, 'this hop hands out the session cookie')
    // That document is served by this plugin, so the fence never sees the
    // cross-site hop at all. The browser arrives with the cookie the hop above
    // set, which `SameSite=Lax` still sends on a top-level GET.
    const session = /^(dsh-mobile-auth-[^=]+=[^;]+)/m.exec(cookies)?.[1]
    assert.equal(typeof session, 'string')
    const landing = await drive({
      method: 'GET',
      url: '/mobile',
      headers: publicHeaders({ cookie: session, 'sec-fetch-site': 'cross-site' }),
    })
    assert.equal(landing.response.status, 200, 'the landing page answers a cross-site navigation')
    assert.match(String(landing.response.body), /location\.replace\('\/'/)
    // And what it then asks for, `/`, is a same-origin navigation the fence
    // admits: the gate lets it through to the app.
    const app = await drive({
      method: 'GET', url: '/', headers: publicHeaders({ cookie: session, 'sec-fetch-site': 'same-origin' }),
    })
    assert.equal(app.reached, true, 'the same-origin navigation after the landing page reaches the app')
  } finally {
    globalThis.fetch = realFetch
  }
}

// 7e. Chrome fetches the manifest and the icons without credentials before it
//     offers to install the page as an app. A 401 there is why the published
//     site could not be installed: the frontend serves these paths as
//     anonymous, and the gate was answering for them first.
{
  // The manifest is answered by this plugin rather than by the frontend, so it
  // is checked in the appearance case below; the rest must reach the app.
  const assets = [
    '/icon-192.png',
    '/icon-512.png',
    '/icon-maskable-512.png',
    '/apple-touch-icon.png',
    '/favicon.svg',
    '/favicon-dark.svg',
  ]
  for (const path of assets) {
    const { response, reached } = await drive({
      method: 'GET',
      url: path,
      headers: publicHeaders({ accept: '*/*', 'sec-fetch-dest': 'manifest', 'sec-fetch-site': 'same-origin' }),
    })
    assert.equal(reached, true, `${path} must reach the app so the page can be installed`)
    assert.equal(response.status, undefined, `${path} must not be answered by the gate`)
  }
  const manifest = await drive({
    method: 'GET',
    url: '/manifest.webmanifest',
    headers: publicHeaders({ accept: '*/*', 'sec-fetch-dest': 'manifest', 'sec-fetch-site': 'same-origin' }),
  })
  assert.equal(manifest.response.status, 200, 'the manifest is answered instead of being gated')
  assert.equal(manifest.response.headers['content-type'], 'application/manifest+json; charset=utf-8')
  // Installing is the point: a manifest answered without its required fields is
  // worse than one painted in the wrong colour.
  const shipped = JSON.parse(manifest.response.body)
  assert.equal(shipped.start_url, './')
  assert.equal(shipped.scope, './')
  assert.equal(shipped.display, 'standalone')
  assert.equal(shipped.icons.length, 3)
  // The window and the frame, which the shipped file painted white.
  assert.equal(shipped.background_color, '#151517')
  assert.equal(shipped.theme_color, '#151517')
  const head = await drive({
    method: 'HEAD', url: '/icon-192.png', headers: publicHeaders({ accept: 'image/*' }),
  })
  assert.equal(head.reached, true, 'the same paths answer HEAD as well')
  // The exemption sits behind the address list, so it cannot be used to read
  // the publication from an address the owner excluded.
  if (ALLOW_IPS !== '') {
    const stranger = await drive({
      method: 'GET', url: '/manifest.webmanifest', headers: publicHeaders({ 'x-forwarded-for': STRANGER, accept: '*/*' }),
    })
    assert.equal(stranger.reached, false, 'a refused address must not read the manifest either')
    assert.equal(stranger.response.status, 403)
  }
  // The page itself stays gated: only the install files are public.
  await expectSignInRedirect()
  for (const path of ['/', '/mobile', '/assets/index.js', '/api/sessions']) {
    const { reached } = await drive({
      method: 'GET', url: path, headers: publicHeaders({ accept: '*/*' }),
    })
    assert.equal(reached, false, `${path} must not be exempted with the install files`)
  }
}

// 7f. An installed app starts at the manifest's `start_url`, which is `/`, and
//     the operating system performs that navigation, so the browser reports a
//     foreign source for it. Connection's fence answers exactly those requests
//     with a bare `forbidden` before any listener here runs, which is the page an
//     installed app showed with nothing to click. The gate sends that one
//     navigation to the entry document instead: the reload it performs reports
//     the site itself, so it is never diverted a second time and the app opens.
if (SIGN_IN) {
  const cookie = sessionCookie()
  const launchHeaders = publicHeaders({
    cookie,
    'sec-fetch-site': 'cross-site',
    'sec-fetch-dest': 'document',
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  })
  const launch = await drive({ method: 'GET', url: '/', headers: launchHeaders })
  assert.equal(launch.reached, false, 'the app launch must not reach the fence')
  assert.equal(launch.response.status, 302, 'the app launch is not refused with a bare word')
  assert.equal(launch.response.headers.location, '/mobile', 'it lands on the entry document')
  // The same document, carrying no session: an app that was installed before it
  // signed in still has to be able to start and show the sign-in page.
  const anonymous = await drive({
    method: 'GET', url: '/', headers: { ...launchHeaders, cookie: '' },
  })
  assert.equal(anonymous.reached, false)
  assert.equal(anonymous.response.status, 302, 'an app without a session is not refused either')
  assert.equal(anonymous.response.headers.location, '/mobile/login', 'it is sent to sign in')
  // `Origin` is the other way a browser reports that a document is not ours; a
  // sandboxed one sends the literal `null`, which is not a URL at all.
  for (const origin of ['null', 'https://example.com']) {
    const foreign = await drive({
      method: 'GET',
      url: '/',
      headers: { ...publicHeaders({ cookie }), origin, 'sec-fetch-site': 'same-origin' },
    })
    assert.equal(foreign.reached, false, `an ${origin} source must not reach the fence`)
    assert.equal(foreign.response.status, 302)
    assert.equal(foreign.response.headers.location, '/mobile')
  }
  // The query string travels with the redirect, so an app shortcut that carries
  // parameters keeps them on the entry page it lands on. `token` is not used
  // here: the Token provider activates before this bundle and answers that
  // parameter itself, before any listener below sees it.
  const tokenized = await drive({
    method: 'GET',
    url: '/?source=app',
    headers: { host: authority, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document' },
  })
  assert.equal(tokenized.response.headers.location, '/mobile?source=app')
  // And what the entry document then asks for is left alone: a same-origin
  // navigation is the one the fence admits.
  const reload = await drive({ method: 'GET', url: '/', headers: publicHeaders({ cookie, 'sec-fetch-site': 'same-origin' }) })
  assert.equal(reload.reached, true, 'the reload after the entry document reaches the app')
  // A subresource request for `/` is not a launch: a redirect would only hide a
  // real refusal behind a page load.
  const subresource = await drive({
    method: 'GET',
    url: '/',
    headers: publicHeaders({ cookie, 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'script' }),
  })
  assert.equal(subresource.reached, true, 'a subresource request is not diverted')
}

// 7g. The window colour and the root paint, which no route answers: the app's
//     index is a static file the frontend renders, so the only way to change it
//     is the web server's injection hooks. This renders an index the way
//     `renderIndex` does — rows first, then the raw transforms — and asserts the
//     markup a phone needs.
{
  // The frontend's own index, cut down to what the assertions read: its
  // viewport spelling is the one that has to be rewritten in place.
  const index = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>DeepSeek Harness</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`
  // The theme plugin subscribes first in a real profile and pushes its boot
  // style there; the plugin's own rows are what this case adds.
  const rows = [{ kind: 'style', text: ':root{color-scheme:light}body{background-color:#fff}' }]
  ctx.emit(ctx.webServer, 'webserver/index-inject', rows, undefined)
  assert.equal(rows.length, 3, 'the plugin contributes a colour tag and a root style')
  let head = ''
  for (const row of rows) {
    if (row.kind !== 'html' && row.kind !== 'style') continue
    if (row.kind === 'style') head += `<style>${row.text}</style>`
    else head += row.html
  }
  const styled = index.replace(/<head(?:\s[^>]*)?>/i, (open) => `${open}${head}`)
  let rendered = styled
  for (const transform of indexTaps) rendered = transform(rendered)

  // The window and the tab: dark unless the system asks for light. Both tags are
  // scoped, because an unscoped one always matches and would shadow the other.
  assert.match(rendered, /<meta name="theme-color" content="#151517" media="\(prefers-color-scheme: dark\)">/,
    'a dark window colour is declared')
  assert.match(rendered, /<meta name="theme-color" content="#ffffff" media="\(prefers-color-scheme: light\)">/)
  // The canvas under the home indicator, which the app's own boxes never paint.
  assert.match(rendered, /html\{background-color:#151517\}/, 'the root is painted dark')
  assert.match(rendered, /prefers-color-scheme: light\)\{html\{background-color:#ffffff\}\}/)
  assert.match(rendered, /body\{box-sizing:border-box;padding-bottom:env\(safe-area-inset-bottom,0px\)\}/)
  // An in-app choice outranks the system, and a light choice stays light. The
  // preference itself is stored, so both explicit choices are matched directly.
  assert.match(rendered, /html\[data-ds-theme-source="light"\]\{background-color:#ffffff\}/)
  assert.match(rendered, /html\[data-ds-theme-source="dark"\]\{background-color:#151517\}/)
  // The desktop shell clears `html` to `transparent` on macOS (`(0,1,1)`), which
  // would leave the strip above the app showing native vibrancy. `:root` scopes
  // the same three theme steps at `(0,2,0)`, so the order of the sheets stops
  // mattering, and every step has to be there or a mode keeps the bare window.
  assert.match(rendered, /:root\[data-platform="darwin"\]\{background-color:#151517\}/,
    'the macOS root is painted, overriding the shell transparency')
  assert.match(rendered, /prefers-color-scheme: light\)\{:root\[data-platform="darwin"\]\{background-color:#ffffff\}\}/)
  assert.match(rendered, /:root\[data-platform="darwin"\]\[data-ds-theme-source="light"\]\{background-color:#ffffff\}/)
  assert.match(rendered, /:root\[data-platform="darwin"\]\[data-ds-theme-source="dark"\]\{background-color:#151517\}/)

  // `viewport-fit=cover` is what lets the layout reach under the home indicator.
  // The document's own tag is rewritten, not duplicated.
  const covers = rendered.match(/<meta[^>]*name="viewport"[^>]*>/g) ?? []
  assert.equal(covers.length, 1, 'the viewport tag is rewritten in place, not added')
  assert.match(covers[0], /viewport-fit=cover/)
  assert.match(covers[0], /width=device-width, initial-scale=1, viewport-fit=cover/)

  // A tag that already decides is left alone, and one without an attribute is
  // replaced rather than left uncovered.
  const decideTag = index.replace(
    'width=device-width, initial-scale=1',
    'width=device-width,initial-scale=1.0,viewport-fit=contain',
  )
  const decided = indexTaps.reduce((html, transform) => transform(html), decideTag)
  assert.match(decided, /viewport-fit=contain/, 'a document that sets viewport-fit keeps it')
  assert.equal((decided.match(/viewport-fit/g) ?? []).length, 1)

  const bare = indexTaps.reduce((html, transform) => transform(html), '<!doctype html>\n<head>\n<title>x</title>')
  assert.match(bare, /<head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">/,
    'an index without a viewport tag gets one')
  // No index here has one, but the entry document is the other place a phone
  // lands, and it has to agree with the manifest. Read over loopback: a public
  // navigation is the sign-in page's business, not this document's.
  const entry = await drive({ method: 'GET', url: '/mobile', headers: { host: '127.0.0.1:65501', accept: 'text/html' } })
  assert.equal(entry.response.status, 200)
  assert.match(String(entry.response.body), /viewport-fit=cover/, 'the entry document covers the screen too')
  assert.match(String(entry.response.body), /<meta name="theme-color" content="#151517" media="\(prefers-color-scheme: dark\)">/)
  assert.doesNotMatch(String(entry.response.body), /<body[^>]*background:#ffffff/,
    'the entry document is never white before the system scheme is known')
}

// 8. A tailnet device keeps the launch-token link: that is serve, not Funnel.
{
  const before = tokenExchanges
  const { response } = await drive({
    method: 'GET', url: '/?token=launch', headers: publicHeaders({ 'x-forwarded-for': TAILNET }),
  })
  assert.equal(tokenExchanges, before + 1, 'a tailnet device is admitted to the token exchange')
  assert.equal(response.status, 303)
}

// 9. Loopback and the Wi-Fi bridge carry no x-forwarded-for and stay open.
{
  const { reached } = await drive({ method: 'GET', url: '/', headers: { host: '127.0.0.1:65501' } })
  assert.equal(reached, true)
  const before = tokenExchanges
  const lan = await drive({ method: 'GET', url: '/?token=launch', headers: { host: lanAuthority, accept: 'text/html' } })
  assert.equal(tokenExchanges, before + 1, 'the Wi-Fi bridge keeps the launch-token link')
  assert.equal(lan.response.status, 303)
}

// 10. Websockets: a socket never passes the request pipeline, so the upgrade
// path is gated on its own.
{
  const refused = await driveUpgrade({ headers: publicHeaders() })
  assert.equal(refused.reached, false)
  assert.match(refused.chunks.join(''), /^HTTP\/1\.1 401/)
  const allowed = await driveUpgrade({ headers: publicHeaders({ cookie: sessionCookie() }) })
  assert.equal(allowed.reached, true)
}

// 11. The status route reports both fences, so Settings can explain itself.
assert.equal(status.public.allowIps, ALLOW_IPS)
assert.equal(status.public.signIn, SIGN_IN)
if (!SIGN_IN) assert.match(String(status.public.signInMessage), /MOBILE_ACCESS_GOOGLE_CLIENT_ID/)

// 12. Saving a client stores both values and makes the sign-in usable at once,
//     with no restart: the payload and the sign-in hop read the store live.
{
  assert.ok(oauthRoute !== undefined, 'the OAuth client route should be registered')
  assert.deepEqual(oauthRoute.methods, ['POST'], 'that route must not answer a GET')

  // The check spends one request to Google; the spy answers it per case.
  const realFetch = globalThis.fetch
  const replies = []
  const asked = []
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), body: String(init?.body ?? '') })
    const reply = replies.shift()
    if (reply === undefined) throw new Error('unexpected outbound fetch')
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'content-type': 'application/json' },
    })
  }

  try {
    const savedId = 'fresh.apps.googleusercontent.com'
    const savedSecret = 'GOCSPX-abcdefghijklmnop'
    const save = await (await oauthRoute.fetch(oauthRequest({ action: 'save', clientId: savedId, clientSecret: savedSecret }))).json()
    assert.equal(save.ok, true, 'a save should succeed')
    assert.equal(savedRefs.get('MOBILE_ACCESS_GOOGLE_CLIENT_ID'), savedId)
    assert.equal(savedRefs.get(SECRET_REF), savedSecret)
    assert.equal(save.google.clientIdConfigured, true)
    assert.equal(save.google.secretConfigured, true)
    // The answer describes the secret, it never repeats it.
    assert.equal(save.google.secretMasked, maskSaved(savedSecret))
    assert.equal(JSON.stringify(save).includes(savedSecret), false, 'the secret must not travel back')
    assert.equal(save.signIn, true, 'saving both values turns the sign-in on immediately')
    assert.equal(save.signInMessage, undefined)
    assert.match(String(save.callback), new RegExp(`^https://${authority}/mobile/oauth/callback$`))

    // The status route reports the saved client, still without the secret.
    const after = await (await statusRoute({ method: 'GET' })).json()
    assert.equal(after.public.google.clientId, savedId)
    assert.equal(after.public.google.clientIdSource, 'file')
    assert.equal(after.public.google.secretConfigured, true)
    assert.equal(after.public.google.secretMasked, maskSaved(savedSecret))
    assert.equal(after.public.google.callback, save.callback)
    assert.equal(after.public.signIn, true)
    assert.equal(JSON.stringify(after).includes(savedSecret), false)

    // The live effect: the next sign-in is minted with the saved client, not
    // with whatever the environment held at activation.
    const hop = await drive({ method: 'GET', url: '/mobile/login', headers: publicHeaders() })
    assert.equal(hop.response.status, 302, 'a saved client must make the sign-in hop work')
    assert.match(String(hop.response.headers.location), new RegExp(`client_id=${savedId}`))

    // An empty secret keeps the stored one: the form cannot erase it by accident.
    const keep = await (await oauthRoute.fetch(oauthRequest({ action: 'save', clientId: savedId, clientSecret: '' }))).json()
    assert.equal(keep.ok, true)
    assert.equal(savedRefs.get(SECRET_REF), savedSecret, 'an empty field must not clear the secret')

    // An empty id clears the stored one. What takes over is the launch
    // environment, which the provider layers below the file: the cleared value
    // is never resurrected from the store, but an ambient one still applies.
    const ambientId = process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID
    const clear = await (await oauthRoute.fetch(oauthRequest({ action: 'save', clientId: '' }))).json()
    assert.equal(clear.ok, true)
    assert.equal(savedRefs.has('MOBILE_ACCESS_GOOGLE_CLIENT_ID'), false)
    if (ambientId === '') {
      assert.equal(clear.signIn, false, 'with nothing stored and nothing ambient the sign-in is off')
      assert.match(String(clear.signInMessage), /MOBILE_ACCESS_GOOGLE_CLIENT_ID/)
    } else {
      assert.equal(clear.signIn, true, 'the ambient client still applies after the stored id is cleared')
      assert.equal(clear.google.clientId, ambientId)
      assert.equal(clear.google.clientIdSource, 'env')
    }

    // Check: an explicit pair is tried at the token endpoint and the answer is
    // classified, whichever way Google words it.
    const cases = [
      {
        reply: { status: 401, body: { error: 'invalid_client', error_description: 'The OAuth client was not found.' } },
        status: 'client-id',
        ok: false,
      },
      { reply: { status: 401, body: { error: 'invalid_client', error_description: 'Unauthorized' } }, status: 'secret', ok: false },
      { reply: { status: 400, body: { error: 'invalid_grant', error_description: 'Bad Request' } }, status: 'ok', ok: true },
      { reply: { status: 400, body: { error: 'redirect_uri_mismatch', error_description: 'Bad Request' } }, status: 'redirect', ok: false },
    ]
    for (const item of cases) {
      replies.push(item.reply)
      const answer = await (await oauthRoute.fetch(oauthRequest({
        action: 'check',
        clientId: 'probe.apps.googleusercontent.com',
        clientSecret: 'probe-secret',
      }))).json()
      assert.equal(answer.status, item.status, `expected ${item.status}, got ${String(answer.status)}`)
      assert.equal(answer.ok, item.ok)
      assert.match(String(answer.callback), /^https:\/\//)
    }
    // The probe names the client the form supplied and nothing else.
    assert.equal(asked.length, cases.length)
    assert.match(asked[0].url, /^https:\/\/oauth2\.googleapis\.com\/token$/)
    assert.match(asked[0].body, /client_id=probe\.apps\.googleusercontent\.com/)
    assert.match(asked[0].body, /grant_type=authorization_code/)

    // A check with neither a saved nor an ambient client is refused, not sent.
    // The launch environment is cleared for this case: in the modes that have
    // one, it would supply the client and the probe would go out.
    const ambient = {
      id: process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID,
      secret: process.env[SECRET_REF],
    }
    process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID = ''
    process.env[SECRET_REF] = ''
    const before = asked.length
    try {
      const missing = await (await oauthRoute.fetch(oauthRequest({ action: 'check' }))).json()
      assert.equal(missing.ok, false)
      assert.equal(missing.status, 'missing')
      assert.equal(asked.length, before, 'nothing is sent without both values')
    } finally {
      process.env.MOBILE_ACCESS_GOOGLE_CLIENT_ID = ambient.id
      process.env[SECRET_REF] = ambient.secret
    }

    // An unreachable Google is reported, not thrown.
    globalThis.fetch = async () => { throw new Error('connect ECONNREFUSED') }
    const down = await (await oauthRoute.fetch(oauthRequest({ action: 'check', clientId: 'x', clientSecret: 'y' }))).json()
    assert.equal(down.ok, false)
    assert.equal(down.status, 'unreachable')
    assert.match(String(down.detail), /ECONNREFUSED/)

    // A body that is not JSON, and an unknown action, are refused rather than
    // crashing the handler.
    const broken = await oauthRoute.fetch(new Request('http://dsh.invalid/api/mobile-access/google', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    }))
    assert.equal(broken.status, 400)
    const unknown = await oauthRoute.fetch(oauthRequest({ action: 'delete' }))
    assert.equal(unknown.status, 400)
  } finally {
    globalThis.fetch = realFetch
  }
}

// The picker mount has two more outcomes the recomposition above does not cover:
// a seam that never frees, and a failure that waiting cannot cure. Both must
// leave no row behind — a retained row with no live fiber is exactly what turns
// the bundle's report into `failed` — and neither may throw out of the effect.
async function pickerScenarios () {
  const fresh = (faults) => {
    const rows = []
    return {
      rows,
      loader: {
        store: Object.create(null),
        async create (options) {
          const fault = faults.shift()
          const row = { options, disposed: false, fiber: undefined }
          // A package that does not import leaves the row without a fiber at all.
          if (fault !== 'NO_FIBER') {
            row.fiber = {
              await: async () => { if (fault !== undefined) throw new Error(fault) },
              dispose: () => { row.disposed = true; return Promise.resolve() },
            }
          }
          rows.push(row)
          this.store[options.id] = row
          return options.id
        },
        resolve (id) {
          const row = this.store[id]
          if (row === undefined) throw new Error(`cannot resolve entry ${id}`)
          return row
        },
        remove (id) {
          const row = this.resolve(id)
          delete this.store[id]
          void row.fiber?.dispose()
        },
      },
    }
  }

  // The outgoing picker never lets go: the mount gives up after its attempts,
  // says why, and removes the row so the rest of the bundle still activates.
  const stuck = fresh(Array.from({ length: 40 }, () => HOLD))
  const warnings = []
  const disposeStuck = await mountBrowsePicker({
    loader: stuck.loader,
    logger: { warn: (line) => warnings.push(line) },
  })
  assert.equal(stuck.rows.length, 20, 'the held seam is retried a bounded number of times')
  assert.deepEqual(Object.keys(stuck.loader.store), [], 'a picker that never started leaves no row behind')
  assert.ok(stuck.rows.every((row) => row.disposed), 'every abandoned attempt is disposed of')
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /directory picker did not start/)
  assert.match(warnings[0], /has been registered at/, 'the warning names the cause')
  await disposeStuck()

  // A failure that waiting cannot cure is not retried: one attempt, then the
  // same quiet give-up.
  const broken = fresh(['failed to import @deepseek-ai/dsh-host-directory-picker-browse'])
  const brokenWarnings = []
  await mountBrowsePicker({
    loader: broken.loader,
    logger: { warn: (line) => brokenWarnings.push(line) },
  })
  assert.equal(broken.rows.length, 1, 'a missing package is not retried')
  assert.deepEqual(Object.keys(broken.loader.store), [])
  assert.match(brokenWarnings[0], /failed to import/)

  // A row with no fiber at all is reported the same way rather than passing for
  // a mount: the loader only sets `fiber` once the import succeeded.
  const unimported = fresh(['NO_FIBER'])
  const unimportedWarnings = []
  await mountBrowsePicker({
    loader: unimported.loader,
    logger: { warn: (line) => unimportedWarnings.push(line) },
  })
  assert.equal(unimported.rows.length, 1)
  assert.deepEqual(Object.keys(unimported.loader.store), [])
  assert.match(unimportedWarnings[0], /failed to import/)

  // A healthy mount is left mounted, and its disposer removes it.
  const healthy = fresh([])
  const disposeHealthy = await mountBrowsePicker({ loader: healthy.loader, logger: { warn: () => {} } })
  assert.deepEqual(Object.keys(healthy.loader.store), ['mobile-access-directory-picker'])
  assert.equal(healthy.rows[0].disposed, false)
  await disposeHealthy()
  assert.deepEqual(Object.keys(healthy.loader.store), [], 'unloading the plugin removes the row')
  assert.equal(healthy.rows[0].disposed, true, 'and joins its teardown')
}

await pickerScenarios()

console.log(`gate: ${ALLOW_IPS === '' ? 'no allow list' : `allow list ${ALLOW_IPS}`}, `
  + `sign-in ${SIGN_IN ? 'on' : 'off'} — OK`)
