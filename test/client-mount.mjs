// Mounts the browser half the way the page does, in a fake Web environment.
//
// The other Client test reads the source; this one runs it. A bundle can parse,
// pass every source-level assertion, and still fail to mount because a service it
// injects is missing from its own declaration, a slot name is misspelled, or a
// contribution is registered with the wrong shape. The only way to see that
// without a browser is to call `apply()` with the same stubs the shell would
// provide and to drive the registrations it makes.
//
// The environment is deliberately small: it is the handful of browser globals
// `apply()` touches on the way to its registrations, not a DOM implementation.
//
//   node test/client-mount.mjs

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

const noop = () => {}
const React = {
  createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
  useState: (initial) => [initial, () => {}],
  useEffect: () => {},
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  useMemo: (fn) => fn(),
  Fragment: 'fragment',
}

/** One element stub: enough for styles, listeners and geometry reads. */
const makeElement = () => ({
  dataset: {},
  style: {
    setProperty: noop,
    removeProperty: noop,
    getPropertyValue: () => '',
    width: '',
    height: '',
    display: '',
    position: '',
  },
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  setAttribute: noop,
  removeAttribute: noop,
  appendChild: noop,
  remove: noop,
  addEventListener: noop,
  removeEventListener: noop,
  querySelector: () => null,
  querySelectorAll: () => [],
  closest: () => null,
  matches: () => false,
  focus: noop,
  click: noop,
  getBoundingClientRect: () => ({ x: 0, y: 0, width: 0, height: 0, top: 0, bottom: 0, left: 0, right: 0 }),
})

const windowListeners = []
const window = {
  __ModuleLoader__: { load: (spec) => { window.loaded = spec } },
  location: { protocol: 'https:', href: 'https://lab.example/' },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  innerWidth: 420,
  innerHeight: 900,
  scrollX: 0,
  scrollY: 0,
  history: { state: null, pushState: noop, replaceState: noop, back: noop },
  navigator: { maxTouchPoints: 1, userAgent: 'client-mount' },
  visualViewport: { addEventListener: noop, removeEventListener: noop, width: 420, height: 900 },
  addEventListener: (name, listener) => { windowListeners.push([name, listener]) },
  removeEventListener: (name, listener) => {
    const at = windowListeners.findIndex(([key, value]) => key === name && value === listener)
    if (at !== -1) windowListeners.splice(at, 1)
  },
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: noop,
  getComputedStyle: () => ({ getPropertyValue: () => '', width: '0px', height: '0px' }),
}
const document = {
  baseURI: 'https://lab.example/',
  visibilityState: 'visible',
  hasFocus: () => true,
  addEventListener: noop,
  removeEventListener: noop,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: makeElement,
  head: { appendChild: noop },
  body: { appendChild: noop },
  documentElement: makeElement(),
  activeElement: null,
}

// The page reads these off globals, not off the window object.
const define = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
define('window', window)
define('document', document)
define('navigator', window.navigator)
define('localStorage', window.localStorage)
define('location', window.location)
define('history', window.history)
define('matchMedia', window.matchMedia)
define('innerWidth', window.innerWidth)
define('innerHeight', window.innerHeight)
define('scrollX', 0)
define('scrollY', 0)
define('addEventListener', window.addEventListener)
define('removeEventListener', window.removeEventListener)
define('getComputedStyle', window.getComputedStyle)
define('visualViewport', window.visualViewport)
define('requestAnimationFrame', window.requestAnimationFrame)
define('cancelAnimationFrame', noop)
define('HTMLElement', class {})
define('Element', class {})
define('CustomEvent', class { constructor (type, init) { this.type = type; this.detail = init?.detail } })
define('MutationObserver', class { observe () {} disconnect () {} })
define('IntersectionObserver', class { observe () {} unobserve () {} disconnect () {} })
define('ResizeObserver', class { observe () {} unobserve () {} disconnect () {} })
define('Notification', Object.assign(function () {}, { permission: 'granted' }))
define('PushManager', class {})
define('ServiceWorkerRegistration', class {})
Object.defineProperty(globalThis.ServiceWorkerRegistration.prototype, 'pushManager', {
  get () { return {} },
  configurable: true,
})
window.setTimeout = globalThis.setTimeout
window.clearTimeout = globalThis.clearTimeout

// One answer for two routes: the gesture flags the page reads and the mute list
// it reads on load. The status route is not read here — Settings is not opened.
const fetched = []
const notifications = { sessions: [], workspaces: [], effective: [], workspaceList: [], mutedChats: [] }
// The Host's answer to a press, which carries the whole list back the way the
// route does; the page is expected to store it and offer the reverse action.
const pressed = {
  sessions: ['chat-1'],
  workspaces: [],
  effective: ['chat-1'],
  workspaceList: [],
  mutedChats: [{ id: 'chat-1', title: 'Alpha' }],
}
globalThis.fetch = async (url, init) => {
  const text = String(url)
  fetched.push({ url: text, method: init?.method ?? 'GET' })
  if (text.endsWith('/api/mobile-access/notifications')) {
    const body = init?.method === 'POST' ? pressed : notifications
    return new Response(JSON.stringify({ ok: true, notifications: body }), { status: 200 })
  }
  return new Response(JSON.stringify({ ok: true, gestures: {} }), { status: 200 })
}

// The loader calls the factory, exactly as the Web page does.
new Function('window', source)(window)
assert.equal(window.loaded?.id, '@local/dsh-mobile-access', 'the bundle registers under its package id')
const exports = window.loaded.factory((id) => id === 'react' ? React : undefined)
assert.equal(typeof exports.apply, 'function', 'the bundle exports apply')

// The service list is the plugin's own contract with the page. `contextMenus` is
// there because the chat and workspace rows are contributed through it; a bundle
// that used the service without declaring it would mount against nothing.
assert.deepEqual(exports.inject, ['slots', 'locale', 'connection', 'layout', 'contextMenus'])

const slots = []
const slotInjects = []
const menus = []
const effects = []
const disposers = []
const ctx = {
  effect: (run, label) => {
    effects.push(label)
    const disposer = run()
    const stop = () => { if (typeof disposer === 'function') disposer() }
    disposers.push(stop)
    return stop
  },
  locale: { register: () => noop, bind: () => (key) => key },
  slots: {
    inject: (name, factory) => {
      slotInjects.push(name)
      factory()
      return noop
    },
    register: (options, component) => {
      slots.push({ options, component })
      return noop
    },
  },
  contextMenus: {
    register: (contribution) => { menus.push(contribution); return noop },
    notify: noop,
  },
  get: (name) => ({
    connection: { reconnect: noop, state: { getSnapshot: () => 'connected' } },
    sessions: { list: { getSnapshot: () => ({ byId: {} }) } },
    workspaces: { list: { getSnapshot: () => ({ items: [], archivedSessionIds: [], pinnedSessionIds: [] }) } },
    layout: { panelInfo: { getSnapshot: () => ({ activePanelId: null }) } },
  })[name],
}

// Mounting must not throw: a missing service, a misspelled slot name or a bad
// registration shape fails right here rather than in a browser console.
exports.apply(ctx)
assert.equal(effects.length >= 10, true, 'the plugin installs its effects')

for (const name of [
  'settings.section',
  'settings.section.icon',
  'sidebar.right.tab.document.actions',
  'shell.overlay',
  'sidebar.session.row.trailing',
  'contextMenu.icon',
  'conversation.hero.workspace.directoryFlow',
  'sidebar.workspaces.directoryFlow',
  'workspace.picker.directoryFlow',
]) {
  assert.ok(slotInjects.includes(name), `the page mounts into ${name}`)
}

// Add workspace is rendered only while these holes have an occupant. The
// occupant must forward the hole conversation to the browse factory; a hole
// filled with a component that draws nothing would show the button and then
// open no dialog.
for (const name of [
  'conversation.hero.workspace.directoryFlow',
  'sidebar.workspaces.directoryFlow',
  'workspace.picker.directoryFlow',
]) {
  const flow = slots.find((entry) => entry.options.name === name)
  assert.ok(flow !== undefined, `${name} is occupied`)
  const calls = []
  const rendered = flow.component({
    open: true,
    busy: false,
    onPicked: () => {},
    onCancel: () => {},
    onError: () => {},
    renderFactorySlot: (factory, owner, options) => {
      calls.push({ factory, owner, options })
      return { factory, owner }
    },
  })
  assert.equal(calls.length, 1, `${name} renders one directory dialog`)
  assert.equal(calls[0].factory, 'directory.browser.web', `${name} uses the in-app browser`)
  assert.equal(calls[0].owner.open, true, `${name} forwards the open request`)
  assert.equal(rendered.factory, 'directory.browser.web')
}

// The two menu contributions: the chat's and the workspace's. Both resolve to
// the mute action, and the action's run posts the mutation the Host route knows.
assert.deepEqual(menus.map((entry) => [entry.target, entry.order]), [['session', 350], ['workspace', 250]])
const sessionMenu = menus[0]
const [mute] = sessionMenu.resolve({ sessionId: 'chat-1', displayTitle: 'Alpha' })
assert.equal(mute.label, 'notifyMuteMenu', 'an audible chat offers the mute')
assert.equal(mute.icon.key, 'mobile-access.bell-off', 'with a glyph the menu can resolve')
await mute.run()
const posted = fetched.filter((entry) => entry.method === 'POST')
assert.equal(posted.length, 1, 'the press posts exactly one mutation')
assert.equal(posted[0].url.endsWith('/api/mobile-access/notifications'), true, 'to the mute route')
// The Host's answer to the press carries the whole list, so the page's copy now
// says the chat is muted and the same menu offers the way back.
const [unmute] = sessionMenu.resolve({ sessionId: 'chat-1', displayTitle: 'Alpha' })
assert.equal(unmute.label, 'notifyUnmuteMenu', 'after the Host answered, the menu offers the way back')

// The row mark is fed by the same injected reader: it answers for the muted chat
// and stays silent for every other one.
const mark = slots.find((entry) => entry.options.name === 'sidebar.session.row.trailing')
assert.ok(mark !== undefined, 'the muted-chat mark is registered')
const markProps = mark.options.inject()
assert.equal(markProps.isMuted('chat-1'), true, 'the mark is drawn for the muted chat')
assert.equal(markProps.isMuted('chat-2'), false, 'and for no other chat')

// The notifier and the mark share one reader: the overlay's injected face has to
// answer the same question, or one of the two halves would disagree with the Host.
const overlay = slots.find((entry) => entry.options.id === 'mobile-access.answer-notifier')
assert.ok(overlay !== undefined, 'the answer notifier is registered')
assert.equal(overlay.options.inject().isMuted('chat-1'), true, 'the notifier reads the same mute')

// Unmount: every effect disposer runs, which is what a reload of the plugin does.
// Without it the arming and refresh timers would keep the test process alive.
for (const stop of disposers) stop()
console.log(`client mount: ${String(slots.length)} slots, ${String(menus.length)} menus — OK`)
