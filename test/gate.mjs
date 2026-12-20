// Drives the real apply() of this plugin against a fake Cordis context and
// asserts what the internet side admits. The Tailscale CLI is a fixture: no
// real `tailscale` binary runs.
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
// The bot token is a secret with no fixture: cleared so a token exported in the
// developer's own shell cannot make the suite dial the Bot API.
process.env.MOBILE_ACCESS_TELEGRAM_BOT_TOKEN = ''
// Pin the Wi-Fi port so the test never competes for the real one.
process.env.DSH_MOBILE_LAN_PORT ??= '65500'

import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { createDecipheriv, createECDH, createHmac, hkdfSync } from 'node:crypto'
import { encodeToken, deriveKey, cookieNameFor, encodeSecret, headerValue } from '../access.js'
import { cordisLikeInjectContext } from './cordis-like-ctx.mjs'

// Installed before `index.js` is imported. The publication reads `execFile`
// from this export at call time, so a missed injection cannot spawn the binary
// `resolveCli()` finds on a machine that has Tailscale installed. Anything that
// is not the Tailscale CLI is passed through unchanged.
const realExecFile = childProcess.execFile
const realCliCalls = []
childProcess.execFile = function guardedExecFile (file, args, options, callback) {
  const command = typeof file === 'string' ? file : ''
  const base = command.split(/[\\/]/).at(-1) ?? ''
  // The Mac app binary is `Tailscale`, not `tailscale`. A case-sensitive check
  // would let that path through and spawn it.
  if (base.toLowerCase() === 'tailscale') {
    realCliCalls.push({ file: command, args: Array.isArray(args) ? [...args] : [] })
    const error = Object.assign(new Error('the real tailscale CLI must not be invoked from tests'), { code: 'ENOENT' })
    const done = typeof callback === 'function' ? callback : typeof options === 'function' ? options : undefined
    if (done !== undefined) done(error)
    return undefined
  }
  return realExecFile.call(this, file, args, options, callback)
}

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
// `session/event` is emitted by the Session itself, not by the web server, so it
// needs a list of its own: the fallback bucket below is for upgrade requests and
// would otherwise hand a session event to `driveUpgrade`.
const sessionListeners = []
// Event names the plugin subscribes to with `{ global: true }`.
const globalListeners = new Set()
// Event names it subscribes to ahead of everyone else. A prompt listener that
// is merely appended waits behind the Telegram bot, which settles the request
// the moment a chat is bound — the phone would then learn about a question that
// no longer needs answering.
const prependedListeners = new Set()
// The two prompt waterfalls. They get buckets of their own because a prompt
// listener takes `(request, next)` rather than a web request, and because the
// order matters here: this bundle prepends itself so the announcement reaches a
// phone before the Telegram bot settles the prompt.
const approvalListeners = []
const questionListeners = []
const indexInjectListeners = []
let statusRoute
let oauthRoute
let telegramRoute
let pushRoute
let notificationRoute
let gesturesRoute
let fileRoute
let webhookRoute
let miniAppRoute
let miniAppCheckRoute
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
// Grant records written through `modifyRecord`, keyed by their record key.
const records = new Map()
// The two records this plugin mints on first use; both must hand back the same
// value the test signs its cookie and its webhook deliveries with.
const FIXED_RECORDS = new Map([
  ['mobile-access/session', { kind: 'grant', payload: { version: 1, secret } }],
  ['mobile-access/telegram-webhook', { kind: 'grant', payload: { version: 1, secret } }],
])
const SECRET_REF = 'MOBILE_ACCESS_GOOGLE_CLIENT_SECRET'
// Same shape the provider returns: the file layer is masked, the environment
// layer is only reported as present.
const maskSaved = (value) => (value.length < 12 ? '••••' : `${value.slice(0, 5)}••••${value.slice(-4)}`)

// Effects that returned a promise instead of a disposer: their setup is still
// running when `apply()` resolves, and the test joins them where it matters.
const effectTasks = []

// `apply()` mounts the Telegram bot from an injected context, because the bot
// needs the Session controller, the upload service and the question service, and
// those may activate after this bundle. Cordis runs such a callback only once
// every named service exists; this fake provides none of them, so the request is
// recorded here and the runtime stays unmounted on purpose.
const injections = []

// Services the plugin reads without naming them in an injection: `ctx.get`
// answers whatever the block put here, and `undefined` for the rest, which is
// exactly what a Host without that service returns.
const optionalServices = new Map()

// The smallest context `apply()` needs. `bail` denies every admission probe, so
// publication stops before `serve` or `funnel` would be spawned. `status` is
// answered by the fixture passed to `apply`, not by a Tailscale install.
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
    // The webhook is a web server route, not a Connection fetch route: Telegram
    // is not the owner Peer, so Connection would refuse its delivery with 403.
    // The stub keeps the registered route so the test can hand it a delivery.
    register: (route) => {
      if (route.path === '/api/mobile-access/telegram/webhook') webhookRoute = route
      else if (route.path === '/mobile/app') miniAppRoute = route
      else if (route.path === '/mobile/app/check') miniAppCheckRoute = route
      else throw new Error(`unexpected web server route ${route.path}`)
      return () => {}
    },
  },
  connection: {
    trustedHosts: [],
    createPeer: (options) => ({ id: 'owner-peer', principal: options.principal }),
    fetch: {
      register: (definition) => {
        if (definition.path === '/api/mobile-access') statusRoute = definition.fetch
        else if (definition.path === '/api/mobile-access/google') oauthRoute = definition
        else if (definition.path === '/api/mobile-access/telegram') telegramRoute = definition
        else if (definition.path === '/api/mobile-access/push') pushRoute = definition
        else if (definition.path === '/api/mobile-access/notifications') notificationRoute = definition
        else if (definition.path === '/api/mobile-access/gestures') gesturesRoute = definition
        else if (definition.path === '/api/mobile-access/file') fileRoute = definition
        else throw new Error(`unexpected route ${definition.path}`)
        return () => {}
      },
    },
    authentication: {
      register: (candidate) => { provider = candidate; return () => {} },
      // The real registry walks every provider in registration order and hands
      // back the first Peer. The Token provider activates before this bundle, so
      // its launch cookie wins; otherwise the session provider registered by
      // `apply()` gets its turn.
      authenticate: (request) => {
        const jar = headerValue(request.headers ?? {}, 'cookie') ?? ''
        const token = jar.split(';').map((pair) => pair.trim()).find((pair) => /^dsh-auth-[A-Za-z0-9_-]{43}=/.test(pair))
        if (token !== undefined) return { peer: { id: 'owner-peer' } }
        const peer = provider?.authenticate(request)
        return peer === undefined ? { rejection: 401 } : { peer }
      },
    },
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
    // Records are kept for real: the bot stores its chat bindings and its
    // allowlist there, and a stub that dropped them could not tell a saved list
    // from an empty one. The two signing records are answered with the fixed
    // secret the test signs cookies with, so their generated value never leaks
    // into an assertion.
    modifyRecord: async (key, mutate) => {
      const fixed = FIXED_RECORDS.get(key)
      const current = fixed === undefined ? records.get(key) : fixed
      const next = await mutate(current)
      const record = next === undefined ? current : next
      if (fixed === undefined) {
        if (record === undefined) records.delete(key)
        else records.set(key, record)
      }
      return record
    },
    readRecord: async (key) => records.get(key) ?? FIXED_RECORDS.get(key),
    deleteRecord: async (key) => { records.delete(key) },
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
  on: (name, listener, options) => {
    // `webserver/index-inject` is the one event here with its own subscriber list:
    // the real server emits it while rendering an index, and the plugin fills a
    // fresh table on every render rather than at activation.
    const bucket = name === 'webserver/request'
      ? requestListeners
      : name === 'webserver/index-inject' ? indexInjectListeners
        : name === 'session/event' ? sessionListeners
          : name === 'approval/request' ? approvalListeners
            : name === 'user-questions/request' ? questionListeners : upgradeListeners
    // `session/event` is published through a scope carrier, so a listener without
    // `global: true` is dropped by Cordis before it ever runs: the bundle owns no
    // session and therefore sits outside the scope that publishes. The option is
    // recorded for the assertion below, because a listener that mounts and then
    // never fires is invisible to any behavioural test.
    if (options?.global === true) globalListeners.add(name)
    // Cordis reads a boolean shorthand as `prepend` and an object's own flag the
    // same way. A prompt listener that is not prepended would be announced only
    // after any answerer before it had already settled the request, which is the
    // whole ordering this bundle relies on.
    if (options === true || options?.prepend === true) {
      prependedListeners.add(name)
      bucket.unshift(listener)
    } else bucket.push(listener)
    return () => {
      const at = bucket.indexOf(listener)
      if (at !== -1) bucket.splice(at, 1)
    }
  },
  bail: () => ({ kind: 'deny' }),
  emit: (_scope, name, table, peer) => {
    if (name !== 'webserver/index-inject') return
    for (const listener of [...indexInjectListeners]) listener(table, peer)
  },
  get: (name) => optionalServices.get(name),
  inject: (deps, callback) => {
    injections.push({ deps, callback })
    return () => {}
  },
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

// Every Tailscale invocation the publication makes. The fixture records them
// and never spawns `file`, even when that path is a real install. A command
// other than the read-only status queries is refused here so it cannot fall
// through to the binary; the assertions at the end of the file reject it too.
const tailscaleCalls = []
const tailscaleCommand = async (file, args) => {
  tailscaleCalls.push({ file: String(file), args: [...args] })
  if (args[0] === 'status' && args.includes('--json')) {
    return { stdout: JSON.stringify({ Self: { DNSName: 'fixture.tailnet.ts.net.' } }) }
  }
  if (args[0] === 'serve' && args.includes('status') && args.includes('--json')) {
    return { stdout: JSON.stringify({ AllowFunnel: null }) }
  }
  throw new Error(`the fixture refuses tailscale ${args.join(' ')}`)
}

const { apply, mountBrowsePicker, runCli, setTailscaleCommand } = await import('../index.js')
// Cordis passes the plugin config as apply's second argument, so the fixture
// is installed beside that, not inside it.
setTailscaleCommand(tailscaleCommand)
await apply(ctx)
assert.deepEqual(fileRoute.methods, ['GET', 'HEAD'], 'a file download is a read, not a form post')
assert.equal(fileRoute.requestBody, 'buffered')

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
assert.match(String(authority), /^fixture\.tailnet\.ts\.net:\d+$/, 'the tailnet name comes from the fixture')
const lanAuthority = status.lan.authority

// A route handler takes a buffered Request, so the tests hand it the same shape
// the Fetch transport would.
const oauthRequest = (body) => new Request('http://dsh.invalid/api/mobile-access/google', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

// The bot route takes the same buffered Request shape; the Bot API itself is
// replaced per case by the spy in the scenario below, so no request leaves here.
const telegramRequest = (body) => new Request('http://dsh.invalid/api/mobile-access/telegram', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const gesturesRequest = (body) => new Request('http://dsh.invalid/api/mobile-access/gestures', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

const pushRequest = (body) => new Request('http://dsh.invalid/api/mobile-access/push', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
})

const notificationRequest = (method, body) => new Request('http://dsh.invalid/api/mobile-access/notifications', {
  method,
  ...body === undefined
    ? {}
    : { headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) },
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

// A prompt is a waterfall, not a request chain: the listener that answers is the
// one that returns without calling `next()`. Driving it by hand is what lets the
// assertions see both facts that matter — what the phone was told, and whether
// anything downstream was given the chance to decide.
//
// `hold` stands for the answerer at the end of the chain. A real one waits for the
// operator, sometimes for hours; the default settles at once, which is the
// "somebody answered immediately" case that must not wake anybody.
const drivePrompt = (bucket, request, options = {}) => {
  let release = () => {}
  const terminal = options.hold === true
    ? new Promise((resolve) => { release = resolve })
    : Promise.resolve(undefined)
  const state = { reached: false }
  const step = async (index) => {
    if (index >= bucket.length) { state.reached = true; return terminal }
    let advanced = false
    const next = async () => { if (advanced) return undefined; advanced = true; return step(index + 1) }
    return bucket[index](request, next)
  }
  return { answer: step(0), release, state }
}

// Read back what a phone would see in a push body. The assertions are about the
// wording the operator reads, and the only way to know it is to open the record
// the way the browser does: the RFC 8291 derivation, from the subscription's own
// private key and auth secret down to the plaintext.
const openPush = (body, subscription, agent) => {
  const salt = body.subarray(0, 16)
  const asPublic = body.subarray(21, 86)
  const shared = agent.computeSecret(asPublic)
  const uaPublic = agent.getPublicKey()
  const authSecret = Buffer.from(subscription.keys.auth, 'base64url')
  const ikm = Buffer.from(hkdfSync(
    'sha256',
    shared,
    authSecret,
    Buffer.concat([Buffer.from('WebPush: info\x00'), uaPublic, asPublic]),
    32,
  ))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\x00'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\x00'), 12))
  const sealed = body.subarray(86)
  const decipher = createDecipheriv('aes-128-gcm', cek, nonce)
  decipher.setAuthTag(sealed.subarray(sealed.length - 16))
  const opened = Buffer.concat([decipher.update(sealed.subarray(0, sealed.length - 16)), decipher.final()])
  // The last byte is the record delimiter; the message is everything before it.
  const text = opened.subarray(0, opened.length - 1).toString('utf8')
  return JSON.parse(text)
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
    // DS Bot's branding points the index at these instead of the root files.
    '/ds-bot/manifest.webmanifest',
    '/ds-bot/icon.svg',
    '/ds-bot/icon-192.png',
    '/ds-bot/icon-512.png',
    '/ds-bot/icon-maskable-512.png',
    '/ds-bot/apple-touch-icon.png',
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

// 7e-bis. Android Chrome refuses `new Notification()` (`Illegal constructor. Use
//        ServiceWorkerRegistration.showNotification() instead.`), so the page
//        hands the words to a service worker. The browser fetches that script as
//        a subresource of the page and treats a redirect for it as a failed
//        registration — which is why the gate must let it through, and why the
//        path is answered here rather than by the frontend.
{
  const worker = await drive({
    method: 'GET',
    url: '/sw.js',
    headers: publicHeaders({ accept: '*/*', 'sec-fetch-dest': 'serviceworker', 'sec-fetch-site': 'same-origin' }),
  })
  assert.equal(worker.response.status, 200, 'the notification worker is answered instead of being gated')
  assert.equal(worker.response.headers['content-type'], 'text/javascript; charset=utf-8')
  // Revalidated on every page load: a worker left in a long-lived cache would
  // keep an old body alive after an update.
  assert.equal(worker.response.headers['cache-control'], 'no-cache')
  const body = String(worker.response.body)
  assert.match(body, /notificationclick/, 'the worker handles a click on its notification')
  assert.match(body, /showNotification|postMessage/, 'the worker can report the click back')
  assert.match(body, /includeUncontrolled/, 'a worker that just activated must still find the open page')
  // No `fetch` listener: with one the worker would proxy every asset of the app,
  // which is not its job and risks serving a stale copy.
  assert.doesNotMatch(body, /addEventListener\(['"]fetch['"]/, 'the worker must not intercept fetches')
  const workerHead = await drive({ method: 'HEAD', url: '/sw.js', headers: publicHeaders({ accept: '*/*' }) })
  assert.equal(workerHead.response.status, 200, 'the worker path answers HEAD as well')
  assert.equal(workerHead.response.body, undefined, 'a HEAD answer carries no body')
  // Only reads are exempted from the gate, so a write never reaches the worker
  // path from the internet at all.
  const workerPost = await drive({ method: 'POST', url: '/sw.js', headers: publicHeaders({ accept: '*/*' }) })
  assert.equal(workerPost.reached, false, 'a write must not be admitted on the worker path')
  assert.equal(workerPost.response.status, 401, 'a write is refused rather than served')
  // The listener still refuses a write on a path it does answer: loopback and the
  // Wi-Fi bridge never see the gate.
  const localPost = await drive({
    method: 'POST', url: '/sw.js', headers: { host: '127.0.0.1:65501', accept: '*/*' },
  })
  assert.equal(localPost.response.status, 405, 'the worker is only ever read')
  assert.equal(localPost.response.headers.allow, 'GET, HEAD')
  // Behind the address list, exactly like the install files: an excluded network
  // must not pull the worker either.
  if (ALLOW_IPS !== '') {
    const stranger = await drive({
      method: 'GET', url: '/sw.js', headers: publicHeaders({ 'x-forwarded-for': STRANGER, accept: '*/*' }),
    })
    assert.equal(stranger.reached, false, 'a refused address must not read the worker either')
    assert.equal(stranger.response.status, 403)
  }
  // And a signed-in visitor gets it too, because a subresource fetch carries the
  // session cookie only by luck of the request mode; either way it must not 302.
  const signedIn = await drive({
    method: 'GET',
    url: '/sw.js',
    headers: publicHeaders({ accept: '*/*', cookie: sessionCookie(), 'sec-fetch-dest': 'serviceworker' }),
  })
  assert.equal(signedIn.response.status, 200, 'a signed-in page reads the same worker')

  // The body is run the way a worker runs it, with `self` standing in for the
  // worker scope: a click has to focus the page and name the chat, because a
  // notification whose click does nothing is the same dead end as one that never
  // appeared.
  const listeners = new Map()
  const posted = []
  const focused = []
  const page = (focusedNow) => ({
    focused: focusedNow,
    focus: async () => { focused.push(focusedNow); return { focused: true } },
    postMessage: (message) => { posted.push(message) },
  })
  const background = page(false)
  const foreground = page(true)
  let claimed = false
  const workerSelf = {
    addEventListener: (type, handler) => { listeners.set(type, handler) },
    skipWaiting: () => {},
    clients: {
      claim: async () => { claimed = true },
      matchAll: async (options) => {
        assert.equal(options.includeUncontrolled, true, 'a worker that just activated controls no page yet')
        return [background, foreground]
      },
      openWindow: async () => { throw new Error('a window was open to focus') },
    },
    registration: { scope: 'https://example.test/' },
  }
  // The body is the artifact under test, so it is executed rather than grepped.
  new Function('self', body)(workerSelf)
  assert.ok(listeners.has('install') && listeners.has('activate') && listeners.has('notificationclick'))
  await listeners.get('activate')({ waitUntil: (task) => task })
  assert.equal(claimed, true, 'the worker must claim the pages it now controls')
  let closed = false
  let waited
  listeners.get('notificationclick')({
    notification: { data: { sessionId: 'chat-7' }, close: () => { closed = true } },
    waitUntil: (task) => { waited = task },
  })
  await waited
  assert.equal(closed, true, 'a clicked notification is dismissed')
  assert.deepEqual(focused, [true], 'the click focuses the window the user is in')
  assert.deepEqual(posted, [{ type: 'open-session', sessionId: 'chat-7' }], 'the click names the chat to open')
  // A notification with no session (the Settings test) still focuses the app and
  // must not ask it to open anything.
  posted.length = 0
  listeners.get('notificationclick')({
    notification: { data: undefined, close: () => {} },
    waitUntil: (task) => { waited = task },
  })
  await waited
  assert.deepEqual(posted, [], 'a test notification has no chat to open')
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

// 7f-bis. A tailnet device that launches the installed app has no session yet,
//     and the internet gate above lets that navigation through: Tailscale
//     forwards the device's own `100.64.0.0/10` address, so it is not a Funnel
//     visitor and no fence here diverts it. Connection's own fence then answers
//     `unauthorized` — one word on a blank page with nothing to click, which is
//     what a freshly installed app showed on its first launch. `/` is sent to
//     the sign-in page instead, and only while there is no session to use.
if (SIGN_IN) {
  const tailnet = (extra = {}) => publicHeaders({
    'x-forwarded-for': TAILNET,
    'sec-fetch-site': 'none',
    'sec-fetch-dest': 'document',
    ...extra,
  })
  const anonymous = await drive({ method: 'GET', url: '/', headers: tailnet() })
  assert.equal(anonymous.reached, false, 'an app launch without a session must not reach the fence')
  assert.equal(anonymous.response.status, 302, 'and it must not be refused with a bare word')
  assert.equal(anonymous.response.headers.location, '/mobile/login', 'it is sent to the page that can sign it in')
  assert.equal(anonymous.response.headers['referrer-policy'], 'no-referrer')
  // The same launch once the sign-in has happened: the app answers it.
  const launch = await drive({ method: 'GET', url: '/', headers: tailnet({ cookie: sessionCookie() }) })
  assert.equal(launch.reached, true, 'a signed-in app launch reaches the app')
  // The sign-in page sits on another path, so the diversion cannot loop.
  const login = await drive({ method: 'GET', url: '/mobile/login', headers: tailnet() })
  assert.equal(login.response.status, 302, 'the sign-in page is not diverted to itself')
  assert.match(String(login.response.headers.location), /^https:\/\/accounts\.google\.com\//)
  // The rest of the launch path is untouched: the entry document is this
  // plugin's own page and is exactly where the sign-in hop lands.
  const entry = await drive({ method: 'GET', url: '/mobile', headers: tailnet() })
  assert.equal(entry.response.status, 200, 'the entry document still answers an unsigned app')
  // Loopback and the local-network publication are documented as needing no
  // sign-in, so neither may be sent to Google.
  const loopback = await drive({
    method: 'GET', url: '/', headers: { host: '127.0.0.1:65501', 'sec-fetch-dest': 'document' },
  })
  assert.equal(loopback.reached, true, 'loopback is never diverted')
  const lan = await drive({
    method: 'GET', url: '/', headers: { host: lanAuthority, 'sec-fetch-dest': 'document' },
  })
  assert.equal(lan.reached, true, 'the local-network publication is never diverted either')
  // A call for `/` that is not a navigation keeps whatever the host answers: a
  // redirect would turn a refused API call into an HTML parse error.
  const api = await drive({
    method: 'GET', url: '/', headers: tailnet({ accept: '*/*', 'sec-fetch-dest': undefined }),
  })
  assert.equal(api.reached, true, 'a non-navigation call is left to the host')
  // A launch link signed the browser in with a credential this plugin did not
  // mint, and only the authentication registry can see it: asking for this
  // plugin's own cookie alone would send that browser to a needless sign-in.
  const launchCookie = `dsh-auth-${'a'.repeat(43)}=v1.abc`
  const signedByToken = await drive({ method: 'GET', url: '/', headers: tailnet({ cookie: launchCookie }) })
  assert.equal(signedByToken.reached, true, 'a launch-link cookie is a session too')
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

// 13. The bot token is proved by `getMe` before it is stored, and it never
//     travels back to the browser: only the bot id and a four-character tail.
{
  assert.ok(telegramRoute !== undefined, 'the bot token route should be registered')
  assert.deepEqual(telegramRoute.methods, ['POST'], 'that route must not answer a GET')

  const REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  // Deliberately not shaped like anything BotFather issues: every Bot API call
  // here is a recorder, and a realistic literal in a public repository is a
  // secret someone will eventually paste into a scanner.
  const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const SECRET = TOKEN.slice(TOKEN.indexOf(':') + 1)
  const MASK = `${TOKEN.slice(0, TOKEN.indexOf(':'))}:••••${SECRET.slice(-4)}`
  const BOT = { id: 424242, is_bot: true, first_name: 'Mobile', username: 'mobile_access_bot' }

  const before = await (await statusRoute({ method: 'GET' })).json()
  assert.equal(before.telegram.configured, false, 'a fresh install has no bot')
  assert.equal(before.telegram.masked, undefined, 'and nothing to mask')
  assert.equal(JSON.stringify(before).includes('MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'), false)

  // The Bot API is replaced per case, so nothing leaves this machine.
  const realFetch = globalThis.fetch
  const asked = []
  const replies = []
  globalThis.fetch = async (url, init) => {
    asked.push({ url: String(url), body: String(init?.body ?? '') })
    const reply = replies.shift()
    if (reply === undefined) throw new Error('unexpected outbound fetch')
    if (reply.thrown !== undefined) throw new Error(reply.thrown)
    return new Response(JSON.stringify(reply.body), {
      status: reply.status,
      headers: { 'content-type': 'application/json' },
    })
  }

  try {
    // A paste that cannot be a token is refused before anything is sent or
    // stored: a saved typo would be a bot that never answers.
    for (const broken of ['no-colon', '12:34:56', 'abc:def', '123:', ':abc', 'aaa bbb:c']) {
      const answer = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: broken }))).json()
      assert.equal(answer.ok, false, `${broken} must be refused`)
      assert.equal(typeof answer.message, 'string')
      assert.equal(asked.length, 0, 'a malformed token is not sent anywhere')
      assert.equal(savedRefs.has(REF), false, 'and it is not stored')
    }

    // A check with nothing saved and nothing typed is answered without a request.
    const missing = await (await telegramRoute.fetch(telegramRequest({ action: 'check' }))).json()
    assert.equal(missing.ok, false)
    assert.equal(missing.status, 'missing')
    assert.equal(asked.length, 0)

    // Saving asks Telegram who the bot is, and stores the token only once it
    // answered. The answer names the bot and masks the token.
    replies.push({ status: 200, body: { ok: true, result: BOT } })
    const save = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: `  ${TOKEN}  ` }))).json()
    assert.equal(save.ok, true, 'a valid token should save')
    assert.equal(savedRefs.get(REF), TOKEN, 'the surrounding whitespace is trimmed, not stored')
    assert.equal(asked.length, 1)
    assert.equal(asked[0].url, `https://api.telegram.org/bot${TOKEN}/getMe`, 'the check is getMe, and nothing else')
    assert.equal(save.bot.username, 'mobile_access_bot')
    assert.equal(save.telegram.configured, true)
    assert.equal(save.telegram.masked, MASK)
    assert.equal(save.telegram.username, 'mobile_access_bot')
    // The whole secret is absent from the answer, not merely the masked form.
    assert.equal(JSON.stringify(save).includes(SECRET), false)

    // The status route reports the same block, so a reload does not lose the name.
    const after = await (await statusRoute({ method: 'GET' })).json()
    assert.equal(after.telegram.configured, true)
    assert.equal(after.telegram.source, 'file')
    assert.equal(after.telegram.masked, MASK)
    assert.equal(after.telegram.username, 'mobile_access_bot')
    assert.equal(JSON.stringify(after).includes(SECRET), false)
    assert.equal(asked.length, 1, 'a status read does not spend a Bot API request')

    // A token Telegram dislikes is reported and the stored one is left alone.
    replies.push({ status: 401, body: { ok: false, error_code: 401, description: 'Unauthorized' } })
    const rejected = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: '999:refused' }))).json()
    assert.equal(rejected.ok, false)
    assert.equal(rejected.status, 'unauthorized')
    assert.match(String(rejected.detail), /Unauthorized/)
    assert.equal(savedRefs.get(REF), TOKEN, 'a refused token must not replace the working one')

    // An unreachable Bot API is a transport failure, reported apart from a bad
    // token, and it also leaves the store untouched.
    replies.push({ status: 0, body: {}, thrown: 'connect ECONNREFUSED' })
    const down = await telegramRoute.fetch(telegramRequest({ action: 'save', token: '999:whatever' }))
    assert.equal(down.status, 502)
    const downBody = await down.json()
    assert.equal(downBody.status, 'network')
    assert.match(String(downBody.detail), /ECONNREFUSED/)
    assert.equal(savedRefs.get(REF), TOKEN)

    // A check of the stored token asks again and names the bot; it does not
    // rewrite the store. It also asks where the bot is delivered, because a
    // token that works with a webhook left elsewhere is the usual silent bot.
    // The wanted URL comes from the configured base, because this test publishes
    // nothing: without one the card would say the delivery address is unknown.
    process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE = 'https://hook.example'
    replies.push({ status: 200, body: { ok: true, result: BOT } })
    replies.push({ status: 200, body: { ok: true, result: { url: '', pending_update_count: 0 } } })
    const check = await (await telegramRoute.fetch(telegramRequest({ action: 'check' }))).json()
    assert.equal(check.ok, true)
    assert.equal(check.status, 'ok')
    assert.equal(check.detail, '@mobile_access_bot')
    assert.equal(savedRefs.get(REF), TOKEN)
    assert.equal(check.delivery.state, 'none', 'a bot with no webhook is named as such')
    assert.equal(
      check.delivery.url,
      'https://hook.example/api/mobile-access/telegram/webhook',
      'the wanted URL is the configured base plus the receiver path',
    )
    assert.equal(asked.at(-1).url, `https://api.telegram.org/bot${TOKEN}/getWebhookInfo`)

    // A check of an explicit value is tried without storing it.
    replies.push({ status: 200, body: { ok: true, result: { ...BOT, username: 'other_bot' } } })
    replies.push({
      status: 200,
      body: { ok: true, result: { url: 'https://elsewhere.example/hook', pending_update_count: 3 } },
    })
    const probe = await (await telegramRoute.fetch(telegramRequest({ action: 'check', token: '555:probe' }))).json()
    assert.equal(probe.status, 'ok')
    assert.equal(savedRefs.get(REF), TOKEN, 'checking must not save')
    assert.equal(probe.delivery.state, 'elsewhere', 'a webhook held by another machine is reported')
    assert.equal(probe.delivery.pending, 3)
    assert.equal(asked.at(-2).url, 'https://api.telegram.org/bot555:probe/getMe')
    // Back to an unpublished Host: forgetting must not need a delivery address.
    delete process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE

    // Forgetting drops the token and the remembered identity.
    const forgot = await (await telegramRoute.fetch(telegramRequest({ action: 'forget' }))).json()
    assert.equal(forgot.ok, true)
    assert.equal(savedRefs.has(REF), false)
    assert.equal(forgot.telegram.configured, false)
    assert.equal(forgot.telegram.masked, undefined)
    assert.equal(forgot.telegram.username, undefined)

    // Saving an empty field is the same act, so the form needs no extra switch.
    const cleared = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: '  ' }))).json()
    assert.equal(cleared.ok, true)
    assert.equal(savedRefs.has(REF), false)

    // A body that is not JSON, and an unknown action, are refused rather than
    // crashing the handler.
    const brokenBody = await telegramRoute.fetch(new Request('http://dsh.invalid/api/mobile-access/telegram', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: 'not json',
    }))
    assert.equal(brokenBody.status, 400)
    const unknown = await telegramRoute.fetch(telegramRequest({ action: 'delete' }))
    assert.equal(unknown.status, 400)
  } finally {
    globalThis.fetch = realFetch
    savedRefs.delete(REF)
  }
}

// 13b. A token for another bot takes the arrangement with it.
//
// A webhook and a chat menu button live on the bot, not on this Host. Leaving
// the previous webhook in place would have that bot keep delivering into this
// receiver, where its updates would be answered with the new token, while the
// new bot itself receives nothing.
{
  const REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  const FIRST = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const SECOND = '515151:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const BOT = { id: 424242, is_bot: true, first_name: 'Mobile', username: 'mobile_access_bot' }
  const OTHER = { id: 515151, is_bot: true, first_name: 'Other', username: 'other_bot' }

  process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE = 'https://hook.example'
  // The lifecycle tick would land its own `setWebhook` in the recorder below and
  // take a reply meant for this block, so the port is parked: with no port there
  // is no address to publish and the tick only re-polls.
  const parkedPort = ctx.webServer.port
  ctx.webServer.port = undefined

  const realFetch = globalThis.fetch
  const asked = []
  const replies = []
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    const body = JSON.parse(String(init?.body ?? '{}'))
    asked.push({ url: target, method: target.slice(target.lastIndexOf('/') + 1), body })
    const reply = replies.shift()
    if (reply === undefined) throw new Error(`unexpected outbound fetch: ${target}`)
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const ok = (result) => ({ ok: true, result })
  const methods = () => asked.map((call) => call.method)

  try {
    // The first save proves the token, then arranges the delivery: this Host now
    // has an address Telegram can dial, so the webhook and the Mini App button
    // are registered for it at once.
    replies.push(ok(BOT), ok(true), ok(true))
    const first = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: FIRST }))).json()
    assert.equal(first.ok, true)
    assert.deepEqual(methods(), ['getMe', 'setWebhook', 'setChatMenuButton'])
    assert.equal(asked[1].url, `https://api.telegram.org/bot${FIRST}/setWebhook`)
    assert.equal(asked[1].body.url, 'https://hook.example/api/mobile-access/telegram/webhook')
    assert.equal(asked[1].body.secret_token, secret, 'the receiver secret is what Telegram is given')
    // The button beside the input field has one value worth spending on it: the
    // command list. A Web App there would hide the commands the bot publishes,
    // and the Mini App already hangs off the bot's profile as its Main Web App.
    assert.equal(asked[2].body.menu_button.type, 'commands')

    // A token for another bot withdraws the previous webhook first, with the
    // token that still owns it, and registers both arrangement pieces again even
    // though the public address did not change.
    asked.length = 0
    replies.push(ok(OTHER), ok(true), ok(true), ok(true))
    const second = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: SECOND }))).json()
    assert.equal(second.ok, true)
    assert.deepEqual(methods(), ['getMe', 'deleteWebhook', 'setWebhook', 'setChatMenuButton'])
    assert.equal(asked[1].url, `https://api.telegram.org/bot${FIRST}/deleteWebhook`, 'the old bot is told to stop')
    assert.equal(asked[2].url, `https://api.telegram.org/bot${SECOND}/setWebhook`)
    assert.equal(asked[3].url, `https://api.telegram.org/bot${SECOND}/setChatMenuButton`)

    // A regenerated token for the same bot keeps both: the id before the colon
    // is the same bot, so the arrangement already belongs to it.
    asked.length = 0
    replies.push(ok(OTHER))
    const regenerated = await (await telegramRoute.fetch(telegramRequest({
      action: 'save',
      token: '515151:REGENERATED-TOKEN-NOT-A-REAL-SECRET',
    }))).json()
    assert.equal(regenerated.ok, true)
    assert.deepEqual(methods(), ['getMe'], 'the webhook and the menu button are left in place')
  } finally {
    globalThis.fetch = realFetch
    ctx.webServer.port = parkedPort
    delete process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE
    savedRefs.delete(REF)
  }
}

// 13c. A chat that lost its menu button keeps it lost to a plain set.
//
// `setChatMenuButton` without a `chat_id` writes the value a chat inherits only
// while it has no button of its own. A chat that once had one — or that a client
// reset to `default`, or that still carries the Mini App from an earlier release
// — answers its own value, and the successful set says nothing about it. So the
// allowlisted chats are read back and repaired one by one.
{
  const REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const BOT = { id: 424242, is_bot: true, first_name: 'Mobile', username: 'mobile_access_bot' }

  process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE = 'https://hook.example'
  savedRefs.set(REF, TOKEN)
  // Two allowed chats: one has no button of its own, the other already carries
  // the command list. Only the first may cost a set call.
  records.set('mobile-access/telegram-users', {
    kind: 'grant',
    payload: { version: 1, users: ['41', '42'] },
  })

  const realFetch = globalThis.fetch
  const asked = []
  const replies = []
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    const body = JSON.parse(String(init?.body ?? '{}'))
    asked.push({ url: target, method: target.slice(target.lastIndexOf('/') + 1), body })
    const reply = replies.shift()
    if (reply === undefined) throw new Error(`unexpected outbound fetch: ${target}`)
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const ok = (result) => ({ ok: true, result })

  try {
    replies.push(
      ok(BOT),
      ok(true), // setWebhook
      ok(true), // the inherited menu button
      ok({ type: 'default' }), // chat 41: no button of its own
      ok(true), // ...so it is given one
      ok({ type: 'commands' }), // chat 42 is already right
    )
    const saved = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: TOKEN }))).json()
    assert.equal(saved.ok, true)

    const repairs = asked.filter((call) => call.method === 'setChatMenuButton' && call.body.chat_id !== undefined)
    assert.equal(repairs.length, 1, 'only the chat without a button is written')
    assert.equal(repairs[0].body.chat_id, '41')
    assert.equal(repairs[0].body.menu_button.type, 'commands', 'and it is the command list, not the Mini App')

    // The reading is per chat, so a chat with a correct button is left alone
    // rather than rewritten on every beat.
    const reads = asked.filter((call) => call.method === 'getChatMenuButton').map((call) => call.body.chat_id)
    assert.deepEqual(reads, ['41', '42'])
  } finally {
    globalThis.fetch = realFetch
    delete process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE
    savedRefs.delete(REF)
    records.delete('mobile-access/telegram-users')
  }
}

// 13d. Forgetting the token leaves another Host's webhook alone.
//
// A webhook lives on the bot, not on this Host, so holding the token is not proof
// that this process wrote the arrangement: a second installation with the same
// token — a disposable test profile, a second machine — registers the same bot and
// expects to keep receiving updates. Withdrawing on every forget silences that
// installation, which is exactly the mute bot the withdrawal exists to prevent.
// Nothing is deleted unless this process recorded a registration for this bot and
// Telegram still reports that URL.
{
  const REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const BOT = { id: 424242, is_bot: true, first_name: 'Mobile', username: 'mobile_access_bot' }

  // Parked for the same reason as 13b: the lifecycle tick would otherwise land
  // its own calls in the recorder below and take a reply meant for this block.
  const parkedPort = ctx.webServer.port
  ctx.webServer.port = undefined

  const realFetch = globalThis.fetch
  const asked = []
  const replies = []
  const answer = (result) => new Response(JSON.stringify(result), {
    status: 200, headers: { 'content-type': 'application/json' },
  })
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    const method = target.slice(target.lastIndexOf('/') + 1)
    const body = JSON.parse(String(init?.body ?? '{}'))
    asked.push({ url: target, method, body })
    // The command-menu repair belongs to block 13c, and whether it runs here
    // depends on what that block left behind. It is answered generically so the
    // explicit replies below line up only with the delivery calls this block is
    // about.
    if (method === 'getChatMenuButton') return answer({ ok: true, result: { type: 'commands' } })
    if (method === 'setChatMenuButton') return answer({ ok: true, result: true })
    const reply = replies.shift()
    if (reply === undefined) throw new Error(`unexpected outbound fetch: ${target}`)
    return answer(reply)
  }
  const ok = (result) => ({ ok: true, result })
  const methods = () => asked.map((call) => call.method)
  const registeredAt = () => asked.findIndex((call) => call.method === 'setWebhook')

  try {
    // A Host with no public address registers nothing, so there is no
    // arrangement of its own to withdraw when the token is forgotten.
    delete process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE
    replies.push(ok(BOT))
    const unaddressed = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: TOKEN }))).json()
    assert.equal(unaddressed.ok, true)
    assert.equal(registeredAt(), -1, 'a Host with no address registers no webhook')
    asked.length = 0
    const silentForget = await (await telegramRoute.fetch(telegramRequest({ action: 'forget' }))).json()
    assert.equal(silentForget.ok, true)
    assert.deepEqual(methods(), [], 'and forgetting it deletes nothing it never registered')
    assert.equal(savedRefs.has(REF), false)

    // The arrangement is this Host's, but Telegram now reports a different URL:
    // the delivery belongs to someone else, and deleting it would delete their bot.
    process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE = 'https://hook.example'
    replies.push(ok(BOT), ok(true))
    const publishing = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: TOKEN }))).json()
    assert.equal(publishing.ok, true)
    assert.equal(registeredAt() >= 0, true, 'a published Host registers a webhook')
    const ownUrl = asked[registeredAt()].body.url
    assert.equal(ownUrl, 'https://hook.example/api/mobile-access/telegram/webhook')
    asked.length = 0
    replies.push(ok({ url: 'https://elsewhere.example/hook', pending_update_count: 0 }))
    const takenOver = await (await telegramRoute.fetch(telegramRequest({ action: 'forget' }))).json()
    assert.equal(takenOver.ok, true)
    assert.deepEqual(methods(), ['getWebhookInfo'], 'the current owner is asked, and nothing is deleted')
    assert.equal(savedRefs.has(REF), false, 'the token is still forgotten')

    // This Host's own arrangement, still in place: the withdrawal it exists for.
    replies.push(ok(BOT), ok(true))
    const republishing = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: TOKEN }))).json()
    assert.equal(republishing.ok, true)
    asked.length = 0
    replies.push(ok({ url: ownUrl, pending_update_count: 0 }), ok(true))
    const withdrawn = await (await telegramRoute.fetch(telegramRequest({ action: 'forget' }))).json()
    assert.equal(withdrawn.ok, true)
    assert.deepEqual(methods(), ['getWebhookInfo', 'deleteWebhook'], 'its own webhook is withdrawn')
    assert.equal(asked.at(-1).url, `https://api.telegram.org/bot${TOKEN}/deleteWebhook`)
  } finally {
    globalThis.fetch = realFetch
    ctx.webServer.port = parkedPort
    delete process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE
    savedRefs.delete(REF)
  }
}

// 14. The receiver Telegram dials.
//
// It is a web server route and not a Connection fetch route because Connection
// answers its own routes only to the owner Peer, and Telegram is a stranger: its
// delivery would be refused with 403 before this plugin's code ran. So the
// admission is the secret header, and the internet gate has to let the path
// through to reach it at all.
{
  assert.ok(webhookRoute !== undefined, 'the webhook route should be registered')
  assert.equal(webhookRoute.kind, 'exact')
  assert.equal(webhookRoute.auth, 'anonymous', 'the secret header is the admission, not a session')

  // The secret is the one this test's credential stub hands out, so a correct
  // and an incorrect delivery can both be produced without touching the store.
  const good = secret

  // A body arrives as a live stream, because the web server reads nothing on its
  // own and the handler has to consume it.
  const delivery = (body, header, method = 'POST') => {
    const text = typeof body === 'string' ? body : JSON.stringify(body)
    const stream = (async function * () { yield Buffer.from(text, 'utf8') })()
    return {
      method,
      headers: header === undefined ? {} : { 'x-telegram-bot-api-secret-token': header },
      [Symbol.asyncIterator]: () => stream,
    }
  }
  const send = async (request) => {
    const response = makeResponse()
    await webhookRoute.handler(request, response)
    return response
  }

  const message = { update_id: 1, message: { message_id: 5, chat: { id: 42, type: 'private' }, from: { id: 42 }, text: '/status' } }

  // The path itself is not the admission: a delivery without the secret, with a
  // wrong one, or with one of the wrong length is refused and learns nothing.
  for (const header of [undefined, 'wrong', `${good}x`]) {
    const refused = await send(delivery(message, header))
    assert.equal(refused.status, 401, `a delivery with ${String(header)} must be refused`)
    assert.equal(refused.body, undefined, 'and it learns nothing about why')
  }

  // Only a POST is a delivery.
  const wrongMethod = await send(delivery(message, good, 'GET'))
  assert.equal(wrongMethod.status, 405)
  assert.equal(wrongMethod.headers.allow, 'POST')

  // A body that is not JSON, and one larger than any Update, are refused rather
  // than buffered in full.
  const notJson = await send(delivery('not json', good))
  assert.equal(notJson.status, 400)
  const huge = await send(delivery(`{"update_id":1,"pad":"${'x'.repeat(70 * 1024)}"}`, good))
  assert.equal(huge.status, 413)

  // An update this bot does not act on is still acknowledged: Telegram redelivers
  // anything it considers unanswered.
  const ignored = await send(delivery({ update_id: 2 }, good))
  assert.equal(ignored.status, 200)

  // A message is acknowledged before it is handled; while no runtime is mounted
  // the sender is told to wait — not left in silence.
  const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const TOKEN_REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  const premountOutbound = []
  const premountFetch = globalThis.fetch
  savedRefs.set(TOKEN_REF, TOKEN)
  records.set('mobile-access/telegram-users', { kind: 'grant', payload: { version: 1, users: ['42'] } })
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    const method = target.slice(target.lastIndexOf('/') + 1)
    premountOutbound.push({ method, body: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }
  const warnings = []
  const realWarn = ctx.logger.warn
  ctx.logger.warn = (line) => warnings.push(String(line))
  try {
    const accepted = await send(delivery(message, good))
    assert.equal(accepted.status, 200)
  } finally {
    ctx.logger.warn = realWarn
    globalThis.fetch = premountFetch
    savedRefs.delete(TOKEN_REF)
    records.delete('mobile-access/telegram-users')
  }
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /mobile access: telegram bot:.*arrived before bot runtime mounted/)
  assert.match(String(premountOutbound.at(-1)?.body?.text ?? ''), /still loading|ещё загружается/i)

  // The internet gate lets this one path through, or Telegram would be redirected
  // into a sign-in page it cannot use.
  const { reached } = await drive({
    method: 'POST',
    url: '/api/mobile-access/telegram/webhook',
    headers: publicHeaders({ accept: '*/*', 'content-type': 'application/json' }),
  })
  assert.equal(reached, true, 'a delivery must not be diverted by the sign-in gate')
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

// 15. The accounts the bot answers, and the Mini App that proves a launch.
//
// Both are owner-only surfaces: the allowlist decides who the bot talks to, and
// the Mini App page renders the owner's workspace inside a webview that carries
// no session of its own, so the signed launch is the only identity it has.
{
  const REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  // A recorder answers every call in this block, so the literal only has to be
  // shaped like a token: printable, one colon, no spaces.
  const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'

  // The allowlist starts empty, and an empty list is reported as such rather
  // than as a missing field: the card has to tell "closed" from "unchanged".
  const start = await (await statusRoute({ method: 'GET' })).json()
  assert.deepEqual(start.telegram.users, { users: [] }, 'no saved list reads as an empty one')

  // A line that cannot be an id refuses the whole save: silently dropping it
  // would leave a list that answers fewer people than the operator typed.
  for (const body of ['me', '@someone', '0', '1 2', '-5']) {
    const refused = await (await telegramRoute.fetch(telegramRequest({ action: 'users', users: body }))).json()
    assert.equal(refused.ok, false, `${body} must be refused`)
    assert.equal(refused.status, 'invalid')
    assert.deepEqual(refused.invalid, [body])
  }
  assert.equal(records.has('mobile-access/telegram-users'), false, 'a refused list is not stored')

  // A real list is stored, deduplicated, with comments and blanks ignored, and
  // read back through the same block the card renders.
  const saved = await (await telegramRoute.fetch(telegramRequest({
    action: 'users',
    users: '# owner\n42\n\n 42 \n777\n',
  }))).json()
  assert.equal(saved.ok, true)
  assert.deepEqual(saved.telegram.users, { users: ['42', '777'] })

  // The record is a grant of its own, so the token save cannot overwrite it.
  assert.deepEqual(records.get('mobile-access/telegram-users').payload, { version: 1, users: ['42', '777'] })

  // A stored list this plugin does not own is reported as broken rather than as
  // an empty one: the two close the bot differently.
  records.set('mobile-access/telegram-users', { kind: 'grant', payload: { version: 2, ids: ['42'] } })
  const broken = await (await statusRoute({ method: 'GET' })).json()
  assert.deepEqual(broken.telegram.users.users, [])
  assert.match(String(broken.telegram.users.problem), /unexpected format/)
  records.delete('mobile-access/telegram-users')

  // Mirroring is off until it is asked for, and it lives on a record of its own:
  // a save of the allowlist or of the token must not be able to switch it on or
  // off as a side effect.
  assert.equal(start.telegram.echo, false, 'a fresh install mirrors nothing')
  const echoed = await (await telegramRoute.fetch(telegramRequest({ action: 'echo', echo: true }))).json()
  assert.equal(echoed.ok, true)
  assert.equal(echoed.telegram.echo, true, 'the save answers with the new value')
  assert.deepEqual(records.get('mobile-access/telegram-echo').payload, { version: 1, echo: true })
  const readBack = await (await statusRoute({ method: 'GET' })).json()
  assert.equal(readBack.telegram.echo, true, 'and the card reads it back from the status block')
  const stopper = await (await telegramRoute.fetch(telegramRequest({ action: 'echo', echo: false }))).json()
  assert.equal(stopper.telegram.echo, false)
  // Anything that is not a request for it is off: a missing or misshapen flag
  // must not leave a chat repeating a conversation nobody asked to mirror.
  const vague = await (await telegramRoute.fetch(telegramRequest({ action: 'echo', echo: 'yes' }))).json()
  assert.equal(vague.telegram.echo, false)
  // A record this plugin did not write is off rather than a failure: the switch
  // only decides whether to mirror, so a broken one has to stay quiet.
  records.set('mobile-access/telegram-echo', { kind: 'grant', payload: { version: 9, mirror: true } })
  const foreign = await (await statusRoute({ method: 'GET' })).json()
  assert.equal(foreign.telegram.echo, false)
  records.delete('mobile-access/telegram-echo')

  // Gesture switches default on and live on their own record, so a bot save
  // cannot turn a swipe off. Absent is on: the phone's chat list stays reachable.
  assert.deepEqual(start.gestures, {
    edgeSwipe: true,
    swipeAnywhere: true,
    rightPanelSwipe: true,
    trackpadSwipe: true,
    backInApp: true,
    settingsSwipe: true,
  }, 'a fresh install leaves every gesture on')
  const gestured = await (await gesturesRoute.fetch(gesturesRequest({
    action: 'gestures', flag: 'edgeSwipe', value: false,
  }))).json()
  assert.equal(gestured.ok, true)
  assert.equal(gestured.gestures.edgeSwipe, false)
  assert.equal(gestured.gestures.swipeAnywhere, true, 'one switch does not reset the others')
  assert.deepEqual(records.get('mobile-access/ui-gestures').payload, {
    version: 1,
    edgeSwipe: false,
    swipeAnywhere: true,
    rightPanelSwipe: true,
    trackpadSwipe: true,
    backInApp: true,
    settingsSwipe: true,
  })
  const gesturesOnly = await (await gesturesRoute.fetch(new Request('http://dsh.invalid/api/mobile-access/gestures', {
    method: 'GET',
  }))).json()
  assert.deepEqual(gesturesOnly.gestures, gestured.gestures, 'GET returns the switches and nothing the status page carries')
  assert.equal(gesturesOnly.authority, undefined)
  const gesturesRead = await (await statusRoute({ method: 'GET' })).json()
  assert.equal(gesturesRead.gestures.edgeSwipe, false, 'the card reads the switch back from status')
  const unknownGesture = await (await gesturesRoute.fetch(gesturesRequest({
    action: 'gestures', flag: 'nope', value: false,
  }))).json()
  assert.equal(unknownGesture.ok, false)
  assert.equal(records.get('mobile-access/ui-gestures').payload.edgeSwipe, false, 'a refused flag is not stored')
  // A second device can commit another switch after this request has decided
  // what to write and before the store applies it. The save has to merge into
  // the record the callback is given, or the later payload puts that switch back.
  const modifyRecord = ctx.credentials.modifyRecord
  try {
    ctx.credentials.modifyRecord = async (key, mutate) => {
      if (key === 'mobile-access/ui-gestures') {
        const current = records.get(key)
        records.set(key, {
          kind: 'grant',
          payload: { ...current.payload, trackpadSwipe: false },
        })
      }
      return modifyRecord(key, mutate)
    }
    const raced = await (await gesturesRoute.fetch(gesturesRequest({
      action: 'gestures', flag: 'swipeAnywhere', value: false,
    }))).json()
    assert.equal(raced.ok, true)
    assert.equal(raced.gestures.swipeAnywhere, false)
    assert.equal(raced.gestures.edgeSwipe, false, 'the switch this request did not touch stays off')
    assert.equal(raced.gestures.trackpadSwipe, false, 'a switch committed before the write is kept')
    assert.equal(raced.gestures.backInApp, true)
    assert.deepEqual(records.get('mobile-access/ui-gestures').payload, {
      version: 1,
      edgeSwipe: false,
      swipeAnywhere: false,
      rightPanelSwipe: true,
      trackpadSwipe: false,
      backInApp: true,
      settingsSwipe: true,
    })
  } finally {
    ctx.credentials.modifyRecord = modifyRecord
  }
  // A record this plugin did not write stays at the defaults rather than
  // failing the status read: the links and the bot card must still render.
  records.set('mobile-access/ui-gestures', { kind: 'note', payload: { edgeSwipe: false } })
  const foreignGestures = await (await statusRoute({ method: 'GET' })).json()
  assert.equal(foreignGestures.gestures.edgeSwipe, true)
  records.delete('mobile-access/ui-gestures')

  // The Mini App page is served to anyone, because the fragment carrying the
  // signed launch never reaches the server: the page itself decides nothing, it
  // sends the launch back. Saying "connected" before that check would be a lie.
  assert.ok(miniAppRoute !== undefined, 'the Mini App page should be registered')
  assert.equal(miniAppRoute.auth, 'anonymous')
  assert.equal(miniAppCheckRoute.auth, 'anonymous')
  const pageResponse = makeResponse()
  await miniAppRoute.handler({ method: 'GET', url: '/mobile/app', headers: {} }, pageResponse)
  assert.equal(pageResponse.status, 200)
  assert.match(String(pageResponse.headers['content-type']), /text\/html/)
  const pageBody = String(pageResponse.body)
  assert.match(pageBody, /Checking this launch/)
  // The page ships the wording of every verdict so it can answer in the
  // sender's language, so the verdict it *shows* is what this looks at: the
  // paragraph must still say it is checking, not that anything is connected.
  const shown = /<p id="ma-state">([^<]*)<\/p>/.exec(pageBody)
  assert.ok(shown !== null, 'the page should show one state paragraph')
  assert.match(shown[1], /Checking this launch/)
  assert.equal(/is connected/.test(shown[1]), false, 'the page must not claim a verdict')

  // A page that is not a GET is refused, and a HEAD carries no body.
  const wrongMethod = makeResponse()
  await miniAppRoute.handler({ method: 'POST', url: '/mobile/app', headers: {} }, wrongMethod)
  assert.equal(wrongMethod.status, 405)
  const head = makeResponse()
  await miniAppRoute.handler({ method: 'HEAD', url: '/mobile/app', headers: {} }, head)
  assert.equal(head.status, 200)
  assert.equal(head.body, undefined)

  // The check verifies Telegram's signature, so a launch is signed here exactly
  // as the webview would present it.
  const signInitData = (token, fields, authDate = Math.floor(Date.now() / 1000)) => {
    const all = { ...fields, auth_date: String(authDate) }
    const dataCheckString = Object.keys(all).sort().map((key) => `${key}=${all[key]}`).join('\n')
    const key = createHmac('sha256', 'WebAppData').update(token).digest()
    const hash = createHmac('sha256', key).update(dataCheckString).digest('hex')
    return new URLSearchParams({ ...all, hash }).toString()
  }
  const check = async (initData) => {
    const stream = (async function * () {
      yield Buffer.from(initData, 'utf8')
    })()
    const request = {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      [Symbol.asyncIterator]: () => stream,
    }
    const response = makeResponse()
    await miniAppCheckRoute.handler(request, response)
    return { status: response.status, body: JSON.parse(String(response.body)) }
  }

  // No token is saved yet, so nothing can verify: the launch is refused rather
  // than admitted, which is the direction that matters.
  savedRefs.delete(REF)
  const noToken = await check(signInitData(TOKEN, { user: JSON.stringify({ id: 42 }) }))
  assert.equal(noToken.status, 400)
  assert.equal(noToken.body.ok, false)

  savedRefs.set(REF, TOKEN)

  // Wrong signature, stale timestamp, undecodable body: all refused, and all
  // answered with the same sentence, which quotes no payload.
  // A refused launch must not answer with the "checking" sentence: the page
  // shows that text verbatim, so it would sit in a check that never finishes.
  const forged = await check(signInitData('999:other', {
    user: JSON.stringify({ id: 42, language_code: 'ru' }),
  }))
  assert.equal(forged.status, 400)
  assert.equal(forged.body.state, 'refused')
  assert.match(forged.body.text, /could not be verified/)
  assert.equal(String(forged.body.text).includes('Checking'), false)
  // An unsigned payload does not choose its language either: nothing in it is
  // trusted, not even a field that would only affect the wording.
  assert.equal(/[а-яА-Я]/.test(forged.body.text), false, 'an unsigned launch gets the fallback language')
  const stale = await check(signInitData(TOKEN, { user: JSON.stringify({ id: 42 }) }, 1000))
  assert.equal(stale.status, 400)
  assert.equal(stale.body.state, 'refused')
  const garbage = await check('not-a-launch')
  assert.equal(garbage.status, 400)
  assert.equal(garbage.body.state, 'refused')
  assert.match(garbage.body.text, /could not be verified/)

  // A signed launch from an account the allowlist names is admitted; the same
  // launch from anybody else is refused, whatever the signature says.
  records.set('mobile-access/telegram-users', { kind: 'grant', payload: { version: 1, users: ['42'] } })
  const admitted = await check(signInitData(TOKEN, { user: JSON.stringify({ id: 42, first_name: 'Owner' }) }))
  assert.equal(admitted.status, 200)
  assert.equal(admitted.body.ok, true)
  assert.equal(admitted.body.state, 'ready')
  assert.equal(JSON.stringify(admitted.body).includes('Owner'), false, 'the launch payload is not echoed back')

  // The verdict follows the sender's own `language_code`, exactly as the chat
  // does: the same signed launch in Russian gets Russian words.
  const russian = await check(signInitData(TOKEN, {
    user: JSON.stringify({ id: 42, language_code: 'ru' }),
  }))
  assert.equal(russian.status, 200)
  assert.equal(russian.body.state, 'ready')
  assert.match(russian.body.text, /[а-яА-Я]/)

  const stranger = await check(signInitData(TOKEN, { user: JSON.stringify({ id: 43, language_code: 'ru' }) }))
  assert.equal(stranger.status, 403)
  assert.equal(stranger.body.state, 'denied')
  assert.match(stranger.body.text, /[а-яА-Я]/, 'a refusal is written in the sender\'s language too')

  // An empty allowlist admits nobody, and that is not an error to the launch.
  records.delete('mobile-access/telegram-users')
  const nobody = await check(signInitData(TOKEN, { user: JSON.stringify({ id: 42 }) }))
  assert.equal(nobody.status, 403)
  assert.equal(nobody.body.state, 'denied')

  // Both paths are let through the internet gate: the webview can neither hold a
  // session cookie nor complete a Google sign-in.
  for (const path of ['/mobile/app', '/mobile/app/check']) {
    const { reached } = await drive({ method: 'GET', url: path, headers: publicHeaders({ accept: 'text/html' }) })
    assert.equal(reached, true, `${path} must not be diverted to the sign-in page`)
  }

  savedRefs.delete(REF)
}

// 16. The seam between the receiver and the bot behind it.
//
// Section 14 proved that a delivery is admitted, acknowledged and dropped while
// nothing is mounted; this one proves where it goes once something is. `apply()`
// mounts the bot from an injected context, because the Session controller, the
// upload service and the question service may activate after this bundle — the
// fake context records that request instead of satisfying it, so the callback is
// invoked here the way Cordis would, and a real delivery is then pushed through
// the registered route. The Bot API is replaced by a recorder for the whole
// block, so no token leaves the machine.
{
  const REF = 'MOBILE_ACCESS_TELEGRAM_BOT_TOKEN'
  // Section 15 already proved the store; this block only needs a readable token.
  const TOKEN = '424242:TEST-TOKEN-NOT-A-REAL-BOT-SECRET'
  const CHAT = 42

  assert.equal(injections.length, 1, 'the runtime is requested exactly once')
  assert.deepEqual(injections[0].deps, ['sessionController', 'fileUploads', 'userQuestions'])

  // Settle the fire-and-forget work: the bot answers a delivery with several
  // `await`s of its own, and the router acknowledges before dispatching.
  const settle = async () => {
    for (let i = 0; i < 12; i += 1) await new Promise((resolve) => setImmediate(resolve))
  }

  const controller = { created: 0, prompts: [], cancelled: [] }
  const HANDLE_PROBE_MESSAGE = 'GATE_PROBE_HANDLE_FAIL_DO_NOT_LOG_THIS_CONTENT'
  // The archive is an optional service: the plugin reads it through `ctx.get`
  // from the outer context, so the fake has to answer it there. Without this
  // entry the block would only ever exercise the no-archive path.
  const archive = { ids: ['session-2'], restores: [] }
  optionalServices.set('workspaceRegistry', {
    get archivedSessionIds () { return [...archive.ids] },
    async unarchiveSession (sessionId) {
      archive.restores.push(sessionId)
      archive.ids = archive.ids.filter((id) => id !== sessionId)
    },
  })
  let disposeBot
  const botCtx = cordisLikeInjectContext({
    credentials: ctx.credentials,
    sessionController: {
      async create () { controller.created += 1; return { sessionId: 'session-1' } },
      async list () {
        return {
          items: [
            { sessionId: 'session-1', projections: { values: { title: 'Alpha' } } },
            // Archived: the Host refuses a step in it, so it must not appear in
            // the day-to-day list and must be reachable only through `/archive`.
            { sessionId: 'session-2', projections: { values: { title: 'Beta' } } },
          ],
        }
      },
      async state () { return { running: false, queue: [] } },
      async projections () { return { values: { modelSelection: { next: undefined } } } },
      async modelCatalog () { return { groups: [] } },
      async selectModel () {},
      cancel (request) { controller.cancelled.push(request) },
      async prompt (request, signal) {
        if (typeof signal?.throwIfAborted !== 'function') throw new TypeError('prompt needs a cancellation signal')
        controller.prompts.push(request)
      },
    },
    // Neither service is reached by the commands this block sends; a call would
    // mean the bot staged something it was never given.
    fileUploads: {
      async uploadImageStream () { throw new Error('no image should be staged here') },
      async uploadStream () { throw new Error('no file should be staged here') },
    },
    userQuestions: { async answer () { return true } },
    logger: ctx.logger,
    get (name) { return optionalServices.get(name) },
    on: () => () => {},
    // The bot is started from inside this effect, which is the point of the
    // injection: the disposer it returns is what unmounts the seam.
    effect: (run) => {
      disposeBot = run()
      return () => {}
    },
  })

  // The lifecycle tick registers a webhook as soon as a token is readable, and a
  // background `setWebhook` would land in the recorder below and in the
  // assertions meant for the bot. A tick with no port only re-polls, so the port
  // is parked for the length of this block and restored afterwards.
  const parkedPort = ctx.webServer.port
  ctx.webServer.port = undefined

  // The token is stored before the mount point runs, because the runtime reads it
  // while starting to publish its command menu.
  savedRefs.set(REF, TOKEN)
  records.set('mobile-access/telegram-users', { kind: 'grant', payload: { version: 1, users: [String(CHAT)] } })

  const realFetch = globalThis.fetch
  const outbound = []
  globalThis.fetch = async (url, init) => {
    const target = String(url)
    const method = target.slice(target.lastIndexOf('/') + 1)
    outbound.push({ method, body: JSON.parse(String(init?.body ?? '{}')) })
    return new Response(JSON.stringify({ ok: true, result: { message_id: outbound.length } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
  }

  const LOG_HYGIENE_CMD = 'GATE_LOG_HYGIENE_CMD_X9Z'
  const warnings = []
  const allLoggerLines = []
  const realWarn = ctx.logger.warn
  const realInfo = ctx.logger.info
  const realError = ctx.logger.error
  const recordLoggerLine = (line) => { allLoggerLines.push(String(line)) }
  ctx.logger.warn = (line) => {
    const text = String(line)
    recordLoggerLine(text)
    warnings.push(text)
  }
  ctx.logger.info = (line) => { recordLoggerLine(line); realInfo(line) }
  ctx.logger.error = (line) => { recordLoggerLine(line); realError(line) }

  // One delivery, shaped as Telegram sends it: a live body stream and the secret
  // header the route admits.
  const deliver = async (update) => {
    const text = JSON.stringify(update)
    const stream = (async function * () { yield Buffer.from(text, 'utf8') })()
    const response = makeResponse()
    await webhookRoute.handler({
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': secret },
      [Symbol.asyncIterator]: () => stream,
    }, response)
    return response
  }
  let counter = 100
  const from = (id, locale) => ({ id, language_code: locale })
  const message = (text, options = {}) => {
    const update = {
      update_id: (counter += 1),
      message: {
        message_id: counter,
        chat: { id: options.chatId ?? CHAT, type: options.chatType ?? 'private' },
        from: from(options.userId ?? CHAT, options.locale ?? 'ru'),
        text,
      },
    }
    if (options.edited === true) {
      update.edited_message = update.message
      delete update.message
    }
    return update
  }

  const sentTexts = () => outbound.filter((call) => call.method === 'sendMessage').map((call) => call.body.text)

  try {
    injections[0].callback(botCtx)
    await settle()

    // Mounting is what publishes the command menu, in both languages.
    const published = outbound.filter((call) => call.method === 'setMyCommands')
    assert.equal(published.length, 2, 'the command menu is published for both languages')
    assert.equal(published[0].body.language_code, undefined, 'the fallback list carries no language')
    assert.equal(published[1].body.language_code, 'ru')
    assert.equal(published[0].body.commands.length > 0, true, 'and it is not empty')

    // Cordis-strict inject ctx: /status and /settings must answer with real content,
    // not silence and not the generic webhook failure line.
    const unboundStatus = 'Чат пока не выбран'
    outbound.length = 0
    await deliver(message('/status'))
    await settle()
    assert.ok(sentTexts().length > 0, '/status must send a message under strict inject ctx')
    assert.doesNotMatch(
      sentTexts().join('\n'),
      /Could not handle that|Не удалось обработать/,
      '/status is not answered with the generic handle-failure line',
    )
    assert.match(sentTexts().at(-1), new RegExp(unboundStatus), '/status tells the owner to pick or start a chat')
    outbound.length = 0
    await deliver(message('/settings'))
    await settle()
    assert.ok(sentTexts().length > 0, '/settings must send a message under strict inject ctx')
    assert.doesNotMatch(
      sentTexts().join('\n'),
      /Could not handle that|Не удалось обработать/,
      '/settings is not answered with the generic handle-failure line',
    )
    assert.match(sentTexts().at(-1), new RegExp(unboundStatus), '/settings tells the owner to pick or start a chat')
    outbound.length = 0

    // `/new` from the allowed owner reaches the Session controller, binds the
    // chat to the Session it created, and answers in Russian as the sender does.
    const started = await deliver(message('/new'))
    assert.equal(started.status, 200, 'the delivery is acknowledged before it is handled')
    await settle()
    assert.equal(controller.created, 1, 'the command reached the Session controller')
    const created = sentTexts()
    assert.equal(created.length, 2, 'the chat is told the chat is starting and then ready')
    assert.match(created[0], /Начинаю новый чат/)
    assert.match(created[1], /Новый чат готов/)
    assert.deepEqual(
      records.get('mobile-access/telegram-chats')?.payload?.chats,
      { '42': 'session-1' },
      'the binding is remembered for the next delivery',
    )

    outbound.length = 0
    await deliver(message('/status'))
    await settle()
    assert.ok(sentTexts().length > 0, '/status after /new must not stay silent under strict inject ctx')
    assert.match(sentTexts().at(-1), /Alpha/, 'bound /status names the session')
    assert.doesNotMatch(sentTexts().at(-1), new RegExp(unboundStatus), 'bound /status is not the unbound refusal')
    outbound.length = 0
    await deliver(message('/settings'))
    await settle()
    assert.ok(sentTexts().length > 0, '/settings after /new must not stay silent under strict inject ctx')
    assert.match(
      sentTexts().at(-1),
      /Сервисы ещё загружаются|Services are still loading/i,
      'bound /settings answers while optional Host services are absent',
    )
    outbound.length = 0

    // A plain message is a turn in the bound Session, with the text as its part.
    outbound.length = 0
    await deliver(message('привет'))
    await settle()
    assert.equal(controller.prompts.length, 1, 'the text reached the Session')
    assert.equal(controller.prompts[0].sessionId, 'session-1')
    assert.equal(controller.prompts[0].mode, 'queue')
    assert.deepEqual(controller.prompts[0].content, [{ type: 'text', text: 'привет' }])
    assert.equal(typeof controller.prompts[0].requestId, 'string')
    assert.equal(
      outbound.some((call) => call.method === 'sendChatAction'),
      true,
      'the chat is told the turn is being worked on',
    )

    // The allowlist is applied per delivery, not once at mount: another account
    // is answered with nothing and starts nothing, and a group stays silent too.
    outbound.length = 0
    await deliver(message('привет', { userId: 43 }))
    await settle()
    assert.equal(controller.prompts.length, 1, 'a stranger starts no turn')
    assert.deepEqual(outbound, [], 'a stranger makes no Bot API call')

    outbound.length = 0
    await deliver(message('привет', { chatId: -100500, chatType: 'group' }))
    await settle()
    assert.equal(controller.prompts.length, 1, 'a group chat starts no turn')
    assert.deepEqual(outbound, [], 'a group makes no Bot API call')

    outbound.length = 0
    await deliver(message('правка', { userId: 43, edited: true }))
    await settle()
    assert.equal(controller.prompts.length, 1, 'an edited stranger starts no turn')
    assert.deepEqual(outbound, [], 'an edited stranger makes no Bot API call')

    outbound.length = 0
    await deliver(message('правка', { chatId: -100500, chatType: 'group', edited: true }))
    await settle()
    assert.equal(controller.prompts.length, 1, 'an edited group message starts no turn')
    assert.deepEqual(outbound, [], 'an edited group message makes no Bot API call')

    const promptsBeforeEdit = controller.prompts.length
    outbound.length = 0
    await deliver(message('правка', { edited: true }))
    await settle()
    assert.equal(controller.prompts.length, promptsBeforeEdit, 'an edited message from the owner starts no turn')
    assert.deepEqual(outbound, [], 'an edited message from the owner makes no Bot API call')

    // The archive is wired through `ctx.get('workspaceRegistry')`, which only the
    // outer context can answer: an injected context names three services and this
    // is not one of them. `/chats` must therefore leave the archived Session out
    // — the Host refuses a step in it — while `/archive` still reaches it.
    outbound.length = 0
    await deliver(message('/chats'))
    await settle()
    const chatsText = sentTexts().join('\n')
    assert.match(chatsText, /Alpha/, 'a live chat is offered')
    assert.equal(/Beta/.test(chatsText), false, 'an archived chat is not offered as a live one')

    outbound.length = 0
    await deliver(message('/archive'))
    await settle()
    const archiveText = sentTexts().join('\n')
    assert.match(archiveText, /Beta/, 'the archived chat is reachable through /archive')
    assert.equal(/Alpha/.test(archiveText), false, 'the archive lists only the archived chats')

    // Picking it restores it in the Host's archive before binding: binding to a
    // Session the Host still considers archived would leave every turn refused.
    const archivedRow = outbound
      .filter((call) => call.method === 'sendMessage')
      .at(-1)?.body?.reply_markup?.inline_keyboard?.[0]?.[0]
    assert.equal(typeof archivedRow?.callback_data, 'string', 'the archived chat has a button')
    outbound.length = 0
    await deliver({
      update_id: (counter += 1),
      callback_query: {
        id: 'cb-archive',
        data: archivedRow.callback_data,
        from: from(CHAT, 'ru'),
        message: { message_id: counter, chat: { id: CHAT, type: 'private' } },
      },
    })
    await settle()
    assert.deepEqual(archive.restores, ['session-2'], 'the pick restored the chat in the Host')
    assert.deepEqual(
      records.get('mobile-access/telegram-chats')?.payload?.chats,
      { '42': 'session-2' },
      'and the conversation moved to it',
    )

    // A chat the Host archives while the conversation is bound to it refuses the
    // next turn out loud, instead of handing the Host a message it will drop.
    archive.ids = ['session-2']
    const before = controller.prompts.length
    outbound.length = 0
    await deliver(message('после архивации'))
    await settle()
    assert.equal(controller.prompts.length, before, 'an archived chat runs no turn')
    assert.match(sentTexts().join('\n'), /в архиве/, 'and says why')

    // With no registry to read, the set of archived Sessions is unknown rather
    // than empty. Listing every Session then put the archived ones back among
    // the live chats — the complaint `/chats` was fixed for — so the list is
    // refused instead of drawn from a guess.
    optionalServices.delete('workspaceRegistry')
    outbound.length = 0
    await deliver(message('/chats'))
    await settle()
    const unknown = sentTexts().join('\n')
    assert.match(unknown, /не отдаёт архив/, 'the refusal names the missing archive')
    assert.equal(/Alpha/.test(unknown), false, 'and no chat is listed from an unknown archive')
    assert.equal(
      outbound.some((call) => call.body?.reply_markup?.inline_keyboard !== undefined),
      false,
      'and nothing is offered to press',
    )
    archive.ids = ['session-2']
    optionalServices.set('workspaceRegistry', {
      get archivedSessionIds () { return [...archive.ids] },
      async unarchiveSession (sessionId) {
        archive.restores.push(sessionId)
        archive.ids = archive.ids.filter((id) => id !== sessionId)
      },
    })

    // A thrown handler logs the error class on the same channel as the bot, and
    // answers allowlisted private chats briefly without leaking details.
    const { createTelegramBot } = await import('../bot-runtime.js')
    const handleProto = Object.getPrototypeOf(createTelegramBot({
      ctx: botCtx,
      readToken: async () => TOKEN,
      readUsers: async () => [String(CHAT)],
      logger: ctx.logger,
    }))
    const realHandle = handleProto.handle
    handleProto.handle = async function () {
      throw new Error(HANDLE_PROBE_MESSAGE)
    }
    outbound.length = 0
    warnings.length = 0
    try {
      const failed = await deliver(message('/status'))
      assert.equal(failed.status, 200)
      await settle()
      assert.match(warnings.join('\n'), /mobile access: telegram bot:.*handle failed/)
      assert.doesNotMatch(warnings.join('\n'), new RegExp(HANDLE_PROBE_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      assert.match(warnings.join('\n'), /error=Error/)
      assert.match(sentTexts().join('\n'), /Could not handle that|Не удалось обработать/)

      outbound.length = 0
      warnings.length = 0
      await deliver(message('/status', { chatId: -100500, chatType: 'group' }))
      await settle()
      assert.equal(
        sentTexts().some((line) => /Could not handle|Не удалось обработать/.test(line)),
        false,
        'handle failures stay silent in group chats',
      )
      assert.match(warnings.join('\n'), /handle failed/)
    } finally {
      handleProto.handle = realHandle
    }

    // Unmounting clears the seam before it stops the bot: a delivery that arrives
    // while the runtime is torn down is acknowledged; an allowlisted private sender
    // is told to wait (nothing is queued for later replay).
    //
    // Brief-reply and premount log asserts below hit the same `ctx.logger` the bot
    // receives from `index.js:2844` (`logTelegramBot` and `runtime.warn`, `bot-runtime.js:3862`).
    assert.equal(typeof disposeBot, 'function', 'the runtime hands back a disposer')
    disposeBot()
    outbound.length = 0
    warnings.length = 0
    const afterDisposal = await deliver(message('/new'))
    assert.equal(afterDisposal.status, 200, 'the receiver keeps acknowledging')
    await settle()
    assert.equal(controller.created, 1, 'and nothing reaches the Session controller')
    assert.match(sentTexts().join('\n'), /still loading|ещё загружается/i)
    assert.match(warnings.join('\n'), /mobile access: telegram bot:.*arrived before bot runtime mounted/)

    outbound.length = 0
    warnings.length = 0
    await deliver({
      update_id: (counter += 1),
      callback_query: {
        id: 'cb-premount-private',
        data: 'k:0',
        from: from(CHAT, 'ru'),
        message: { message_id: counter, chat: { id: CHAT, type: 'private' } },
      },
    })
    await settle()
    assert.equal(
      outbound.some((call) => (
        call.method === 'answerCallbackQuery'
        && /still loading|ещё загружается/i.test(String(call.body?.text ?? ''))
      )),
      true,
      'cb-premount-private: premount brief callback answers allowlisted private chats',
    )
    assert.match(warnings.join('\n'), /arrived before bot runtime mounted/)

    const briefLoadingText = (call) => {
      const text = String(call.body?.text ?? '')
      return /still loading|ещё загружается|Could not handle|Не удалось обработать/i.test(text)
    }

    const realReadRecord = ctx.credentials.readRecord
    outbound.length = 0
    warnings.length = 0
    ctx.credentials.readRecord = async (key) => {
      if (key === 'mobile-access/telegram-users') throw new Error('grant store cold')
      return realReadRecord(key)
    }
    try {
      await deliver(message('/status'))
      await settle()
      assert.equal(
        outbound.some((call) => call.method === 'sendMessage' && briefLoadingText(call)),
        false,
        'grant-store-cold: allowlisted owner gets no reply when the allowlist is unreadable',
      )
      assert.match(warnings.join('\n'), /allowlist unreadable/)
      outbound.length = 0
      warnings.length = 0
      await deliver(message('/status', { userId: 43 }))
      await settle()
      assert.equal(
        outbound.some((call) => call.method === 'sendMessage' && briefLoadingText(call)),
        false,
        'grant-store-cold-stranger: stranger gets no reply when the allowlist is unreadable',
      )
      assert.match(warnings.join('\n'), /allowlist unreadable/)
    } finally {
      ctx.credentials.readRecord = realReadRecord
    }

    outbound.length = 0
    warnings.length = 0
    savedRefs.delete(REF)
    await deliver(message('/status'))
    await settle()
    assert.equal(
      outbound.some((call) => call.method === 'sendMessage' && briefLoadingText(call)),
      false,
      'premount-no-token: no reply when the bot token is not configured',
    )
    assert.match(warnings.join('\n'), /reason=no-token/)
    savedRefs.set(REF, TOKEN)

    outbound.length = 0
    warnings.length = 0
    await deliver(message('/new', { chatId: -100500, chatType: 'group' }))
    await settle()
    assert.equal(
      sentTexts().some((line) => /still loading|ещё загружается|Could not handle|Не удалось обработать/.test(line)),
      false,
      'premount brief replies stay silent in group chats',
    )
    assert.match(warnings.join('\n'), /arrived before bot runtime mounted/)

    const briefUserText = (call) => {
      const text = String(call.body?.text ?? '')
      return /still loading|ещё загружается|Could not handle|Не удалось обработать/.test(text)
    }
    outbound.length = 0
    warnings.length = 0
    await deliver({
      update_id: (counter += 1),
      callback_query: {
        id: 'cb-premount-group',
        data: 'k:0',
        from: from(CHAT, 'ru'),
        message: { message_id: counter, chat: { id: -100500, type: 'group' } },
      },
    })
    await settle()
    assert.equal(
      outbound.some((call) => (
        (call.method === 'sendMessage' || call.method === 'answerCallbackQuery') && briefUserText(call)
      )),
      false,
      'premount brief callback replies stay silent in group chats (webhook.js:166 chatType)',
    )
    assert.match(warnings.join('\n'), /arrived before bot runtime mounted/)

    outbound.length = 0
    warnings.length = 0
    await deliver(message('/new', { userId: 43 }))
    await settle()
    assert.equal(
      sentTexts().some((line) => /still loading|ещё загружается|Could not handle|Не удалось обработать/.test(line)),
      false,
      'premount brief replies stay silent outside the allowlist',
    )
    assert.match(warnings.join('\n'), /arrived before bot runtime mounted/)

    // Lifecycle probes for log lines the webhook receiver does not hit on its own:
    // settleMenu runs from the Settings save handler even while the web port is
    // parked for this block.
    process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE = 'https://hook.example'
    const TELEGRAM_BOT_ME = { id: 424242, is_bot: true, first_name: 'Mobile', username: 'mobile_access_bot' }
    const botApiOk = (result) => ({ ok: true, result })
    const botApiFail = (description) => ({ ok: false, description })
    const botApiReplies = []
    const fetchWithBotApi = globalThis.fetch
    globalThis.fetch = async (url, init) => {
      const target = String(url)
      if (target.includes('api.telegram.org')) {
        const reply = botApiReplies.shift()
        if (reply === undefined) throw new Error(`unexpected Bot API call: ${target}`)
        return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return fetchWithBotApi(url, init)
    }
    try {
      botApiReplies.push(botApiOk(TELEGRAM_BOT_ME), botApiOk(true), botApiFail('gate-menu-button-refused'))
      const menuArrangement = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: TOKEN }))).json()
      assert.equal(menuArrangement.ok, true, 'telegram-log-hygiene: menu-button probe save succeeds')
      const menuRefusedLine = allLoggerLines.find((line) => (
        /refused the command menu button:/.test(line) && !/in one chat/.test(line)
      ))
      assert.ok(menuRefusedLine, 'telegram-log-hygiene: command menu button refused logged (index.js:2666)')
      assert.match(menuRefusedLine, /^mobile access: telegram bot:/, 'telegram-log-hygiene: inherited menu button refused uses new prefix (index.js:2666)')

      const readRecordSettle = ctx.credentials.readRecord
      ctx.credentials.readRecord = async (key) => {
        if (key === 'mobile-access/telegram-users') throw new Error('settle-allowlist-probe')
        return readRecordSettle(key)
      }
      botApiReplies.push(botApiOk(TELEGRAM_BOT_ME))
      const allowlistArrangement = await (await telegramRoute.fetch(telegramRequest({ action: 'save', token: TOKEN }))).json()
      assert.equal(allowlistArrangement.ok, true, 'telegram-log-hygiene: settleMenu allowlist probe save succeeds')
      ctx.credentials.readRecord = readRecordSettle
      const allowlistLine = allLoggerLines.find((line) => /could not read the allowed Telegram accounts/i.test(line))
      assert.ok(allowlistLine, 'telegram-log-hygiene: settleMenu allowlist read failed logged (index.js:2654)')
      assert.match(allowlistLine, /^mobile access: telegram bot:/, 'telegram-log-hygiene: settleMenu allowlist line uses new prefix (index.js:2654)')
    } finally {
      globalThis.fetch = fetchWithBotApi
      delete process.env.MOBILE_ACCESS_TELEGRAM_WEBHOOK_BASE
    }

    outbound.length = 0
    await deliver(message(LOG_HYGIENE_CMD))
    await settle()

    const signInitDataHygiene = (token, fields, authDate = Math.floor(Date.now() / 1000)) => {
      const all = { ...fields, auth_date: String(authDate) }
      const dataCheckString = Object.keys(all).sort().map((key) => `${key}=${all[key]}`).join('\n')
      const key = createHmac('sha256', 'WebAppData').update(token).digest()
      const hash = createHmac('sha256', key).update(dataCheckString).digest('hex')
      return new URLSearchParams({ ...all, hash }).toString()
    }
    const checkMiniHygiene = async (initData) => {
      const stream = (async function * () { yield Buffer.from(initData, 'utf8') })()
      const response = makeResponse()
      await miniAppCheckRoute.handler({
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        [Symbol.asyncIterator]: () => stream,
      }, response)
      return response
    }
    savedRefs.set(REF, TOKEN)
    await checkMiniHygiene(signInitDataHygiene('999:other', { user: JSON.stringify({ id: 42 }) }))
    const readRecordMenu = ctx.credentials.readRecord
    ctx.credentials.readRecord = async (key) => {
      if (key === 'mobile-access/telegram-users') throw new Error('miniapp-allowlist-probe')
      return readRecordMenu(key)
    }
    await checkMiniHygiene(signInitDataHygiene(TOKEN, { user: JSON.stringify({ id: 42 }) }))
    ctx.credentials.readRecord = readRecordMenu

    const isTelegramBotPluginLog = (line) => (
      !/^mobile access: serving /i.test(line) && /telegram/i.test(line)
    )
    const telegramBotLogLines = allLoggerLines.filter(isTelegramBotPluginLog)
    const blob = allLoggerLines.join('\n')
    const cmdMarkerRe = new RegExp(LOG_HYGIENE_CMD.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    const probeRe = new RegExp(HANDLE_PROBE_MESSAGE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    assert.ok(telegramBotLogLines.length > 0, 'telegram-log-hygiene: telegram bot paths logged during §16')
    for (const line of telegramBotLogLines) {
      assert.doesNotMatch(line, /^mobile access: Telegram /, `telegram-log-hygiene: legacy prefix on bot path: ${line.slice(0, 100)}`)
      assert.match(line, /^mobile access: telegram bot:/, `telegram-log-hygiene: new prefix on bot path: ${line.slice(0, 100)}`)
    }
    assert.doesNotMatch(blob, /^mobile access: Telegram /m, 'telegram-log-hygiene-C24: no legacy Telegram prefix in any logger line')
    assert.doesNotMatch(blob, /chat=\S|user=\S/, 'telegram-log-hygiene: no chat or user ids in logs')
    assert.doesNotMatch(blob, /(?:^|\s)token=/i, 'telegram-log-hygiene-C12: no token= in logs')
    assert.doesNotMatch(blob, /\d{6,}:[A-Za-z0-9_-]{10,}/, 'telegram-log-hygiene-C12: no bot-token-shaped value in logs')
    assert.equal(blob.includes(TOKEN), false, 'telegram-log-hygiene-C12: no configured test token in logs')
    assert.doesNotMatch(blob, probeRe, 'telegram-log-hygiene: no raw handle-probe error text in logs')
    assert.doesNotMatch(blob, cmdMarkerRe, 'telegram-log-hygiene-C6: no distinctive user command text in logs')
    assert.doesNotMatch(blob, /\/status\b/, 'telegram-log-hygiene-C6: no /status echoed in logs')
    assert.doesNotMatch(blob, /\b42\b/, 'telegram-log-hygiene: no numeric chat id in logs')
    assert.ok(
      allLoggerLines.some((line) => /brief webhook reply skipped path=premount reason=no-token/.test(line)),
      'telegram-log-hygiene: no-token premount path logged (index.js:2810)',
    )
    assert.ok(
      allLoggerLines.some((line) => /Mini App launch refused reason=/.test(line)),
      'telegram-log-hygiene: Mini App launch refused logged (index.js:3948)',
    )
    const miniAllowlistLine = allLoggerLines.find((line) => /Mini App allowlist unreadable:/.test(line))
    assert.ok(miniAllowlistLine, 'telegram-log-hygiene: Mini App allowlist unreadable logged (index.js:3960)')
    assert.match(
      miniAllowlistLine,
      /^mobile access: telegram bot: Mini App allowlist unreadable:/,
      'telegram-log-hygiene: Mini App allowlist unreadable exact line (index.js:3960)',
    )
  } finally {
    globalThis.fetch = realFetch
    ctx.logger.warn = realWarn
    ctx.logger.info = realInfo
    ctx.logger.error = realError
    ctx.webServer.port = parkedPort
    optionalServices.delete('workspaceRegistry')
    savedRefs.delete(REF)
    records.delete('mobile-access/telegram-users')
    records.delete('mobile-access/telegram-chats')
  }
}

// Background delivery: the VAPID keypair is minted on the first subscription,
// stored in the credential store rather than in memory, and the delivery that
// follows has to be a real RFC 8291 request the push service can accept.
async function pushScenarios () {
  const PUSH_RECORD = 'mobile-access/push'
  const post = async (body) => {
    const answer = await pushRoute.fetch(pushRequest(body))
    return { status: answer.status, body: await answer.json() }
  }
  // A subscription a real browser would produce: a P-256 point and a 16-byte
  // auth secret. The encryption below uses the point for real, so a fixture of
  // the wrong shape would fail here rather than in the assertions.
  const agent = createECDH('prime256v1')
  agent.generateKeys()
  const subscription = {
    endpoint: 'https://push.example.invalid/send/abc123',
    keys: {
      p256dh: agent.getPublicKey().toString('base64url'),
      auth: Buffer.alloc(16, 7).toString('base64url'),
    },
  }

  try {
    // Before anything is subscribed the Host reports itself as able, because the
    // keypair can be minted on demand, but it has no key to hand out yet.
    const first = await (await statusRoute({ method: 'GET' })).json()
    assert.equal(first.push.supported, true, 'push is offered before the first subscription')
    assert.equal(first.push.publicKey, undefined, 'with no key until one is needed')
    assert.equal(first.push.subscriptions, 0, 'and no browsers')

    // The key has to be obtainable before the first subscription: the page needs
    // it to subscribe at all, and asking for it is what mints the pair. Reporting
    // it only after a subscription existed made the first one impossible.
    const minted = await post({ action: 'key' })
    assert.equal(minted.status, 200, 'a browser can ask for the key before subscribing')
    assert.equal(minted.body.ok, true, 'and is answered')
    assert.equal(typeof minted.body.push.publicKey, 'string', 'with a public key')
    assert.equal(minted.body.push.publicKey.length, 87, 'as an uncompressed P-256 point in base64url')
    assert.equal(minted.body.push.privateKey, undefined, 'the private half is never reported')
    assert.equal(minted.body.push.subscriptions, 0, 'asking for the key subscribes nobody')
    const mintedAgain = await post({ action: 'key' })
    assert.equal(mintedAgain.body.push.publicKey, minted.body.push.publicKey, 'a second ask returns the same pair, not a new one')
    const statusWithKey = await (await statusRoute({ method: 'GET' })).json()
    assert.equal(statusWithKey.push.publicKey, minted.body.push.publicKey, 'and the status route now publishes it')

    assert.equal((await post('not json')).status, 400, 'a non-JSON body is refused')
    assert.equal((await post({})).status, 400, 'an unknown action is refused')
    assert.equal((await post({ action: 'nope' })).status, 400, 'a named unknown action too')

    // A subscription that no push service could deliver to is refused before it
    // reaches the record, because the failure would otherwise surface on a send.
    const broken = await post({ action: 'subscribe', subscription: { endpoint: 'http://plain.invalid/x', keys: subscription.keys } })
    assert.equal(broken.status, 400, 'a plain-HTTP endpoint is refused')
    assert.equal(broken.body.ok, false, 'and says so')
    // The keypair record exists by now — asking for the key is what made it — so
    // the question is whether the refused subscription was stored, not whether a
    // record exists at all.
    assert.equal(records.get(PUSH_RECORD)?.payload?.subscriptions?.length ?? 0, 0, 'nothing is stored from a refused subscription')

    const saved = await post({ action: 'subscribe', subscription })
    assert.equal(saved.status, 200, 'a usable subscription is accepted')
    assert.equal(saved.body.ok, true, 'and acknowledged')
    assert.equal(typeof saved.body.push.publicKey, 'string', 'the browser gets the key it subscribed with')
    assert.equal(saved.body.push.publicKey.length, 87, 'as an uncompressed P-256 point in base64url')
    assert.equal(Buffer.from(saved.body.push.publicKey, 'base64url').length, 65, 'which decodes to 65 bytes')
    assert.equal(saved.body.push.privateKey, undefined, 'the private half is never reported')
    assert.equal(saved.body.push.subscriptions, 1, 'and one browser is subscribed')

    // Chrome re-issues the same endpoint on every `subscribe()`, so a second save
    // must replace the entry rather than deliver twice.
    const again = await post({ action: 'subscribe', subscription })
    assert.equal(again.body.push.subscriptions, 1, 'a repeated endpoint does not count twice')

    const afterSubscribe = await (await statusRoute({ method: 'GET' })).json()
    assert.equal(afterSubscribe.push.publicKey, saved.body.push.publicKey, 'the key survives a restart of the read')
    assert.equal(afterSubscribe.push.subscriptions, 1, 'and so does the subscription')

    // One test delivery, through the real encryption path.
    const realFetch = globalThis.fetch
    const calls = []
    let answerStatus = 201
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), init })
      return new Response(null, { status: answerStatus })
    }
    try {
      const sent = await post({ action: 'test' })
      assert.equal(sent.status, 200, 'a test push is accepted')
      assert.equal(sent.body.ok, true, 'and reported as sent')
      assert.equal(calls.length, 1, 'exactly one browser was dialled')
      assert.equal(calls[0].url, subscription.endpoint, 'at the subscription endpoint')
      assert.equal(calls[0].init.method, 'POST', 'with a POST')
      assert.equal(calls[0].init.headers['content-encoding'], 'aes128gcm', 'encrypted as RFC 8291')
      assert.match(calls[0].init.headers.authorization, /^vapid t=[^,]+,k=[A-Za-z0-9_-]+$/, 'and signed with the VAPID key')
      assert.equal(calls[0].init.headers.ttl, '43200', 'kept for the documented lifetime')
      assert.ok(Buffer.isBuffer(calls[0].init.body), 'the body is the encrypted record')
      assert.equal(calls[0].init.body[20], 65, 'with the 65-byte sender key inline')

      // A service that answers 410 has forgotten the subscription: the phone was
      // wiped or the browser revoked it. The row must go, and the button must not
      // claim success — the operator pressed it to learn whether the path works.
      answerStatus = 410
      const gone = await post({ action: 'test' })
      assert.equal(gone.status, 502, 'a delivery nobody accepted is not a success')
      assert.equal(gone.body.status, 'gone', 'and says the subscription is gone')
      const afterGone = await (await statusRoute({ method: 'GET' })).json()
      assert.equal(afterGone.push.subscriptions, 0, 'a gone endpoint is dropped from the record')
      const stale = await post({ action: 'test' })
      assert.equal(stale.status, 400, 'the next test has no browser left')
      assert.equal(stale.body.status, 'empty', 'and says the list is empty')
      answerStatus = 201

      // A service that cannot be reached is a failure too: `fetch` throws, and the
      // answer must not say "sent" for a notification nobody received.
      globalThis.fetch = async () => { throw new Error('connect ECONNREFUSED') }
      answerStatus = 201
      const afterGoneSubscribe = await post({ action: 'subscribe', subscription })
      assert.equal(afterGoneSubscribe.body.push.subscriptions, 1, 'the browser can subscribe again')
      const unreachable = await post({ action: 'test' })
      assert.equal(unreachable.status, 502, 'an unreachable service is reported as a failure')
      assert.equal(unreachable.body.ok, false, 'and not as a delivery')
      assert.equal(unreachable.body.push.subscriptions, 1, 'while the subscription is kept: a network fault is not a revocation')
      await post({ action: 'unsubscribe', endpoint: subscription.endpoint })
      globalThis.fetch = async (url, init) => {
        calls.push({ url: String(url), init })
        return new Response(null, { status: answerStatus })
      }
    } finally {
      globalThis.fetch = realFetch
    }

    assert.equal((await post({ action: 'unsubscribe' })).status, 400, 'an unsubscribe without an endpoint is refused')
    assert.equal((await post({ action: 'handled' })).status, 400, 'a report without a chat is refused')
    const noted = await post({ action: 'handled', sessionId: 'session-1' })
    assert.equal(noted.status, 200, 'a page report is accepted without any credential')
    assert.equal(noted.body.ok, true, 'and acknowledged')
    await post({ action: 'subscribe', subscription })
    const dropped = await post({ action: 'unsubscribe', endpoint: subscription.endpoint })
    assert.equal(dropped.status, 200, 'an unsubscribe is accepted')
    assert.equal(dropped.body.push.subscriptions, 0, 'and leaves nothing behind')
    const againDropped = await post({ action: 'unsubscribe', endpoint: subscription.endpoint })
    assert.equal(againDropped.status, 200, 'dropping it twice is not an error')

    // The listener that turns a finished turn into a push. Cordis publishes
    // `session/event` through a carrier tagged with the session scope and drops
    // any listener that does not belong to that scope; this bundle owns no
    // session, so the subscription must ask for `global`. Without the flag the
    // listener mounts, never runs, and the phone stays silent while a page that
    // happens to be open keeps drawing its own banner.
    assert.equal(
      globalListeners.has('session/event'),
      true,
      'the turn listener must subscribe globally or the scope filter drops it',
    )

    // And it really delivers: a turn that ends with nobody watching still
    // reaches the push service. The Host holds the message for a moment first,
    // in case a page is about to report that it drew the banner itself, so the
    // assertion waits past that grace.
    {
      const deliveries = []
      const realFetch = globalThis.fetch
      globalThis.fetch = async (url) => {
        deliveries.push(String(url))
        return new Response(null, { status: 201 })
      }
      try {
        await post({ action: 'subscribe', subscription })
        const session = { id: 'session-turn-1', header: { id: 'session-turn-1', origin: 'user' } }
        const emit = (event) => { for (const listener of [...sessionListeners]) listener(session, event) }
        emit({ type: 'turn/start', data: {} })
        emit({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Gotovo.' }] } } })
        emit({ type: 'turn/end', data: { reason: { kind: 'completed' } } })
        await new Promise((resolve) => setTimeout(resolve, 3500))
        assert.equal(deliveries.length, 1, 'a finished turn reaches the push service')
        assert.match(deliveries[0], /push\.example\.invalid/, 'at the endpoint the browser registered')
      } finally {
        globalThis.fetch = realFetch
        await post({ action: 'unsubscribe', endpoint: subscription.endpoint })
      }
    }
    // A prompt is the one event a finished turn cannot announce: the turn is
    // still running, blocked on this very answer. Nothing was ever pushed for it,
    // which is why a question with two options sat unanswered in a window whose
    // screen was asleep. Both prompt waterfalls must therefore reach the phone,
    // and both must be mounted ahead of the Telegram bot: the bot settles a
    // bound chat's prompt itself, so an appended listener would arrive after the
    // decision and wake a phone for a question nobody has to answer any more.
    for (const name of ['approval/request', 'user-questions/request']) {
      assert.equal(prependedListeners.has(name), true, `${name} must be prepended to the waterfall`)
    }
    assert.ok(approvalListeners.length >= 1, 'an approval listener is mounted')
    assert.ok(questionListeners.length >= 1, 'a user-questions listener is mounted')

    // An announcement waits out the same short grace a finished turn does, so a
    // prompt answered at the keyboard never becomes a banner about a modal that
    // is already gone; a prompt still waiting is announced once the grace passes.
    const PROMPT_GRACE = 2500

    {
      const pushes = []
      const realFetch = globalThis.fetch
      globalThis.fetch = async (url, init) => {
        pushes.push({ url: String(url), init })
        return new Response(null, { status: 201 })
      }
      // A chat title has to come from somewhere; the projection is the real
      // source, and the phone shows it as the notification's heading.
      optionalServices.set('sessionController', {
        async projections () { return { kind: 'sequenced', values: { title: 'Alpha' } } },
      })
      const settlePush = async (count) => {
        for (let i = 0; i < 300 && pushes.length < count; i += 1) {
          await new Promise((resolve) => setTimeout(resolve, 10))
        }
        return pushes.length
      }
      try {
        await post({ action: 'subscribe', subscription })
        const session = { id: 'session-prompt-1', header: { id: 'session-prompt-1', origin: 'user' } }
        const asking = { session }

        // Answered at once: somebody was in front of the modal, so nothing is
        // sent at all. This is the case a naive listener gets wrong.
        const answered = drivePrompt(approvalListeners, { agent: asking, toolName: 'shell' })
        await answered.answer
        await new Promise((resolve) => setTimeout(resolve, PROMPT_GRACE + 700))
        assert.equal(pushes.length, 0, 'a prompt answered within the grace wakes nobody')

        // Answered while the grace is still running: the operator was slower than a
        // keypress but was there all the same, and the banner is already moot.
        const slowRun = drivePrompt(approvalListeners, { agent: asking, toolName: 'shell' }, { hold: true })
        await new Promise((resolve) => setTimeout(resolve, 1200))
        slowRun.release()
        await slowRun.answer
        await new Promise((resolve) => setTimeout(resolve, PROMPT_GRACE - 600))
        assert.equal(pushes.length, 0, 'a prompt answered later but still inside the grace wakes nobody either')

        // Still waiting: the phone is told. An approval carries the tool and the
        // reason, which is what the decision needs.
        const approval = {
          agent: asking,
          toolName: 'shell',
          reason: 'rm -rf build',
          displayReason: { en: 'Delete the build directory?' },
        }
        const approvalRun = drivePrompt(approvalListeners, approval, { hold: true })
        assert.equal(await settlePush(1), 1, 'a waiting approval reaches the push service')
        assert.equal(approvalRun.state.reached, true, 'and still reaches everyone below')
        const approvalBody = openPush(pushes[0].init.body, subscription, agent)
        assert.match(approvalBody.title, /^Alpha$/, 'the notification is headed by the chat name')
        assert.match(approvalBody.body, /Approval needed/, 'and says that a decision is wanted')
        assert.match(approvalBody.body, /shell/, 'naming the tool')
        assert.match(approvalBody.body, /Delete the build directory\?/, 'and the reason it asks for')
        assert.equal(approvalBody.sessionId, 'session-prompt-1', 'carrying the chat that asks')
        assert.equal(approvalBody.tag, 'dsh-prompt:session-prompt-1', 'tagged per chat, so a second prompt replaces the first')
        assert.ok(approvalBody.body.length <= 200, 'within what a notification shows')
        approvalRun.release()
        await approvalRun.answer

        // A question with options: the options are the part that makes it
        // answerable from the lock screen, so they have to be in the body.
        const question = {
          agent: asking,
          questions: [{
            id: 'q1',
            question: 'Перезапустить сейчас?',
            header: 'Restart',
            options: [{ label: 'Да' }, { label: 'Нет' }],
          }],
        }
        const questionRun = drivePrompt(questionListeners, question, { hold: true })
        assert.equal(await settlePush(2), 2, 'a waiting question reaches the push service too')
        assert.equal(questionRun.state.reached, true, 'and still reaches everyone below')
        const questionBody = openPush(pushes[1].init.body, subscription, agent)
        assert.match(questionBody.body, /Перезапустить сейчас\?/, 'the question itself is quoted')
        assert.match(questionBody.body, /Да \/ Нет/, 'with the options it offers')
        assert.equal(questionBody.sessionId, 'session-prompt-1', 'and the chat to open on a press')
        questionRun.release()
        await questionRun.answer

        // Skips. A subagent's prompt is not the operator's, a cancelled prompt
        // is not waiting for anyone, and a prompt with no chat cannot be opened.
        // None of them may produce a banner — and none may swallow the request.
        const before = pushes.length
        const subagent = { agent: { session: { id: 'sub-1', header: { id: 'sub-1', origin: 'subagent' } } }, toolName: 'shell' }
        const cancelled = { agent: asking, toolName: 'shell', signal: AbortSignal.abort() }
        const orphan = { toolName: 'shell' }
        for (const skip of [subagent, cancelled, orphan]) {
          const run = drivePrompt(approvalListeners, skip, { hold: true })
          run.release()
          await run.answer
        }
        await new Promise((resolve) => setTimeout(resolve, PROMPT_GRACE + 400))
        assert.equal(pushes.length, before, 'and none of them wakes the phone')
      } finally {
        globalThis.fetch = realFetch
        optionalServices.delete('sessionController')
        await post({ action: 'unsubscribe', endpoint: subscription.endpoint })
      }
    }

    // A record in a shape this plugin does not own closes push on its own rather
    // than taking the whole Settings page down with it.
    records.set(PUSH_RECORD, { kind: 'grant', payload: { version: 1, something: 'else' } })
    const brokenRecord = await (await statusRoute({ method: 'GET' })).json()
    assert.equal(brokenRecord.push.supported, false, 'a foreign record is reported as unusable')
    assert.match(brokenRecord.push.problem, /delete it to re-create/, 'with the fix in the sentence')
    assert.equal(brokenRecord.telegram !== undefined, true, 'and the rest of the page still answers')
    const refused = await post({ action: 'test' })
    assert.equal(refused.status, 400, 'and nothing can be sent from it')
  } finally {
    records.delete(PUSH_RECORD)
  }
}

// The mute list is one record both halves read: the Host before it pushes, and
// the page before it draws a banner. This block drives the route and then the
// delivery paths against the same store, so "muted" is a fact of the fake Host
// rather than of a sentence in the source.
async function muteScenarios () {
  const NOTIFICATION_RECORD = 'mobile-access/notifications'
  const PUSH_RECORD = 'mobile-access/push'
  assert.ok(notificationRoute !== undefined, 'the mute list has a route of its own')

  const request = async (method, body) => {
    const answer = await notificationRoute.fetch(notificationRequest(method, body))
    return { status: answer.status, headers: answer.headers, body: await answer.json() }
  }
  const push = async (body) => {
    const answer = await pushRoute.fetch(pushRequest(body))
    return { status: answer.status, body: await answer.json() }
  }

  // A workspace and the chat it accounts for, plus a chat outside it: the two
  // ways a chat can be silenced, in one registry.
  const workspaces = [
    { id: 'workspace-muted', title: 'Muted', sessionIds: ['session-workspace'] },
    { id: 'workspace-open', title: 'Open', sessionIds: ['session-open'] },
  ]
  optionalServices.set('workspaceRegistry', {
    list: () => workspaces,
    get: (id) => workspaces.find((workspace) => workspace.id === id),
  })
  // The chat name a notification carries; without it the card could only show
  // the id, and the assertion below would not tell a titled row from a blank one.
  optionalServices.set('sessionController', {
    async projections (target) {
      return { kind: 'sequenced', values: { title: target.sessionId === 'session-muted' ? 'Alpha' : 'Beta' } }
    },
  })

  const agent = createECDH('prime256v1')
  agent.generateKeys()
  const subscription = {
    endpoint: 'https://push.example.invalid/send/muted',
    keys: {
      p256dh: agent.getPublicKey().toString('base64url'),
      auth: Buffer.alloc(16, 9).toString('base64url'),
    },
  }

  try {
    // Before anything is muted the page reads an empty list and every workspace
    // as audible, which is what makes the card's switches a fair picture.
    const fresh = await request('GET')
    assert.equal(fresh.status, 200, 'the mute list answers a read')
    assert.equal(fresh.headers.get('cache-control'), 'no-store', 'a list that changes must not be cached')
    assert.deepEqual(fresh.body.notifications.sessions, [], 'nothing is muted at first')
    assert.deepEqual(fresh.body.notifications.workspaces, [])
    assert.deepEqual(fresh.body.notifications.effective, [])
    assert.deepEqual(fresh.body.notifications.workspaceList, [
      { id: 'workspace-muted', title: 'Muted', muted: false },
      { id: 'workspace-open', title: 'Open', muted: false },
    ])
    assert.equal(fresh.body.notifications.problem, undefined, 'a store that answers has no problem to report')

    // A request this route does not own is refused whole: a half-written mute
    // would silence a chat nobody asked about.
    assert.equal((await request('POST', 'not json')).status, 400, 'a non-JSON body is refused')
    assert.equal((await request('POST', {})).status, 400, 'an empty request is refused')
    assert.equal((await request('POST', { action: 'read', kind: 'session', id: 's' })).status, 400, 'a read is not a mutation')
    assert.equal((await request('POST', { action: 'mute', kind: 'chat', id: 's' })).status, 400, 'only the two kinds this plugin knows')
    assert.equal((await request('POST', { action: 'mute', kind: 'session', id: '  ' })).status, 400, 'an empty id is refused')
    assert.equal((await request('POST', { action: 'mute', kind: 'workspace', id: 'workspace-missing' })).status, 404, 'a workspace nobody registered cannot be muted')
    assert.equal(records.get(NOTIFICATION_RECORD), undefined, 'nothing reached the store from a refused request')

    // One chat muted on its own: the stored record, the reported list and the
    // chat name all agree, and the chat is the only id affected.
    const mutedChat = await request('POST', { action: 'mute', kind: 'session', id: 'session-muted' })
    assert.equal(mutedChat.status, 200, 'muting a chat is accepted')
    assert.deepEqual(mutedChat.body.notifications.sessions, ['session-muted'])
    assert.deepEqual(mutedChat.body.notifications.effective, ['session-muted'])
    assert.deepEqual(mutedChat.body.notifications.mutedChats, [{ id: 'session-muted', title: 'Alpha' }])
    assert.deepEqual(records.get(NOTIFICATION_RECORD)?.payload, {
      version: 1,
      sessions: ['session-muted'],
      workspaces: [],
    }, 'the chat lives on its own record')
    // The status route reports the same block, so the Settings card and the
    // page's own background read cannot disagree.
    const statusWithMute = await (await statusRoute({ method: 'GET' })).json()
    assert.deepEqual(statusWithMute.notifications.sessions, ['session-muted'])
    assert.deepEqual(statusWithMute.notifications.effective, ['session-muted'])

    // A second chat for the prompt path, and a workspace: the workspace mute
    // reaches the chat it accounts for without touching that chat's own list.
    await request('POST', { action: 'mute', kind: 'session', id: 'session-prompt-muted' })
    const mutedWorkspace = await request('POST', { action: 'mute', kind: 'workspace', id: 'workspace-muted' })
    assert.equal(mutedWorkspace.status, 200, 'muting a workspace is accepted')
    assert.equal(
      mutedWorkspace.body.notifications.workspaceList.find((workspace) => workspace.id === 'workspace-muted').muted,
      true,
      'the card sees the workspace as muted',
    )
    assert.equal(
      mutedWorkspace.body.notifications.workspaceList.find((workspace) => workspace.id === 'workspace-open').muted,
      false,
      'and its neighbour stays audible',
    )
    assert.equal(
      mutedWorkspace.body.notifications.effective.includes('session-workspace'),
      true,
      'the chat the workspace accounts for is reported as muted',
    )
    assert.equal(
      mutedWorkspace.body.notifications.sessions.includes('session-workspace'),
      false,
      'without claiming the chat itself was muted',
    )

    // The delivery paths: a muted chat's finished turn, a chat of a muted
    // workspace, and a prompt in a muted chat all stay silent together. The wait
    // covers both graces, so a delivery after either check would be counted.
    const deliveries = []
    const realFetch = globalThis.fetch
    globalThis.fetch = async (url) => {
      deliveries.push(String(url))
      return new Response(null, { status: 201 })
    }
    try {
      await push({ action: 'subscribe', subscription })
      const emit = (session, event) => { for (const listener of [...sessionListeners]) listener(session, event) }
      const finishedTurn = (id) => {
        const session = { id, header: { id, origin: 'user' } }
        emit(session, { type: 'turn/start', data: {} })
        emit(session, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Muted answer.' }] } } })
        emit(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
      }
      finishedTurn('session-muted')
      finishedTurn('session-workspace')
      const promptSession = { id: 'session-prompt-muted', header: { id: 'session-prompt-muted', origin: 'user' } }
      const held = drivePrompt(approvalListeners, {
        agent: { session: promptSession },
        toolName: 'shell',
        reason: 'a muted chat must not wake the phone',
      }, { hold: true })
      // Both graces are 2.5 s; the extra second leaves the delivery that must not
      // happen time to arrive on a loaded machine too.
      await new Promise((resolve) => setTimeout(resolve, 4000))
      assert.equal(deliveries.length, 0, 'a muted chat, a muted workspace and a prompt inside them wake nobody')
      // The prompt still reaches whatever answers it: muting a notification must
      // not swallow the request itself.
      assert.equal(held.state.reached, true, 'the request still reaches everything below')
      held.release()
      await held.answer

      // Unmuting is the point of the list: the next finished turn of that chat
      // speaks again.
      await request('POST', { action: 'unmute', kind: 'session', id: 'session-muted' })
      finishedTurn('session-muted')
      // Polled rather than slept: the grace is fixed, but encryption and the push
      // service are work a loaded machine can stretch past a fixed margin.
      for (let i = 0; i < 200 && deliveries.length < 1; i += 1) {
        await new Promise((resolve) => setTimeout(resolve, 50))
      }
      assert.equal(deliveries.length, 1, 'an unmuted chat reaches the phone again')
      assert.match(deliveries[0], /push\.example\.invalid/, 'at the subscription the browser registered')
    } finally {
      globalThis.fetch = realFetch
      await push({ action: 'unsubscribe', endpoint: subscription.endpoint })
    }

    // A record this plugin cannot read is reported, and it reads as "nothing is
    // muted": a phone that stays silent because a record got mangled would be
    // the worse failure. The route keeps answering, so the card can say so.
    records.set(NOTIFICATION_RECORD, { kind: 'other', payload: { sessions: ['session-muted'] } })
    const broken = await request('GET')
    assert.equal(broken.status, 200, 'a foreign record does not break the route')
    assert.equal(typeof broken.body.notifications.problem, 'string', 'and is reported as a problem to fix')
    assert.deepEqual(broken.body.notifications.sessions, [], 'while muting nobody')
    assert.deepEqual(broken.body.notifications.effective, [], 'nobody')
  } finally {
    records.delete(NOTIFICATION_RECORD)
    records.delete(PUSH_RECORD)
    optionalServices.delete('workspaceRegistry')
    optionalServices.delete('sessionController')
  }
}

await pushScenarios()
await muteScenarios()
await pickerScenarios()

// The fixture, not this machine's Tailscale, answered `status --json`. A
// `serve` or `funnel` that changes a publication must not have been asked at
// all: the fake `bail` stops before those commands, and asking one would be a
// real change on a machine where the CLI is installed. `realCliCalls` is the
// guard around `execFile`; it stays empty only when that binary was not spawned.
assert.ok(
  tailscaleCalls.some((call) => call.args[0] === 'status' && call.args.includes('--json')),
  'status --json was answered by the fixture',
)
const publication = tailscaleCalls.filter((call) => call.args[0] === 'funnel'
  || (call.args[0] === 'serve' && !call.args.includes('status')))
assert.deepEqual(
  publication.map((call) => call.args),
  [],
  'serve and funnel never run, so the host publication cannot change',
)
assert.deepEqual(realCliCalls, [], 'the real tailscale binary was not spawned')
// The guard is the production path, not a dead letter: calling it the way
// `apply` does when no fixture is passed must be refused here and must not
// spawn. A captured `execFile` binding would ignore the guard and, on a
// machine with Tailscale, would run the real CLI instead.
await assert.rejects(
  runCli('tailscale', ['status', '--json'], { encoding: 'utf8', timeout: 1000 }),
  /must not be invoked from tests/,
)
// The app bundle's executable is `Tailscale`, with a capital T. The same guard
// has to refuse that path too, or a Mac that only has the app would spawn it.
await assert.rejects(
  runCli('/Applications/Tailscale.app/Contents/MacOS/Tailscale', ['status', '--json'], { encoding: 'utf8', timeout: 1000 }),
  /must not be invoked from tests/,
)
assert.deepEqual(
  realCliCalls,
  [
    { file: 'tailscale', args: ['status', '--json'] },
    { file: '/Applications/Tailscale.app/Contents/MacOS/Tailscale', args: ['status', '--json'] },
  ],
  'the guard records both CLI paths and does not spawn them',
)

console.log(`gate: ${ALLOW_IPS === '' ? 'no allow list' : `allow list ${ALLOW_IPS}`}, `
  + `sign-in ${SIGN_IN ? 'on' : 'off'} — OK`)
