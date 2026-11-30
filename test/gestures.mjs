// The gesture decisions, without a browser.
//
// The page cannot import a second module (the client bundle is one factory),
// so the functions are read back out of client.js the way the edge-swipe
// assertions already read that file, and run against plain objects.
//
//   node test/gestures.mjs

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const client = await readFile(new URL('../client.js', import.meta.url), 'utf8')
const drawerStart = client.indexOf('const DRAWER_EDGE_PX')
const drawerEnd = client.indexOf('/**\n\t\t * True inside the Desktop window')
const pureStart = client.indexOf('/* gestures:pure */')
const pureEnd = client.indexOf('/* gestures:pure-end */')
assert.ok(drawerStart > 0 && drawerEnd > drawerStart, 'the edge swipe should still be in the client')
assert.ok(pureStart > drawerEnd && pureEnd > pureStart, 'the gesture functions should be one block')

const api = new Function(`${client.slice(drawerStart, drawerEnd)}\n${client.slice(pureStart, pureEnd)}
return {
  classifyTouch, classifyWheel, scrollableAncestor, detectEnv, decideBack, shouldArm,
  isActivatingEvent, nextSettingsSection, applySettingsSwipe, installNavigationGestures,
  isIosSafariTab, normalizeGestureFlags, GESTURE_FLAG_KEYS, sidebarShut, readScreen,
};`)()

const {
  classifyTouch, classifyWheel, scrollableAncestor, detectEnv, decideBack, shouldArm,
  isActivatingEvent, nextSettingsSection, applySettingsSwipe, installNavigationGestures,
  isIosSafariTab, normalizeGestureFlags, GESTURE_FLAG_KEYS, sidebarShut, readScreen,
} = api

const FLAGS = ['edgeSwipe', 'swipeAnywhere', 'trackpadSwipe', 'backInApp', 'settingsSwipe']
assert.deepEqual(GESTURE_FLAG_KEYS, FLAGS)

// --- classifyTouch: the thresholds the edge swipe already uses ---------------

assert.deepEqual(classifyTouch({ dx: 55, dy: 0 }), { kind: 'pending' }, 'shorter than 56px is not a gesture yet')
assert.deepEqual(classifyTouch({ dx: 0, dy: 80 }), { kind: 'scroll' }, 'a vertical drag keeps scrolling')
assert.deepEqual(classifyTouch({ dx: 56, dy: 35 }), { kind: 'scroll' }, 'equal to 1.6 times the vertical run is still a scroll')
assert.deepEqual(classifyTouch({ dx: 57, dy: 35 }), { kind: 'swipe', direction: 'right' })
assert.deepEqual(classifyTouch({ dx: -80, dy: 10 }), { kind: 'swipe', direction: 'left' })
assert.deepEqual(classifyTouch({ dx: 80, dy: 0 }), { kind: 'swipe', direction: 'right' })

// --- classifyWheel: accumulation, direction, inertia, and what may be cancelled

{
  let state = null
  let result = classifyWheel(state, { deltaX: -40, deltaY: 4, deltaMode: 0, ctrlKey: false, time: 1000 })
  assert.equal(result.fire, null)
  assert.equal(result.prevent, false, 'a sample below the line must not cancel the scroll')
  result = classifyWheel(result.state, { deltaX: -50, deltaY: 4, deltaMode: 0, ctrlKey: false, time: 1100 })
  assert.deepEqual(result.fire, { direction: 'right' }, 'negative deltaX is fingers moving right')
  assert.equal(result.prevent, true, 'only the sample that crosses the line is cancelled')
  const firedAt = result
  result = classifyWheel(result.state, { deltaX: -30, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 1200 })
  assert.equal(result.fire, null, 'the inertia tail is not a second gesture')
  assert.equal(result.prevent, true, 'and that tail is still the gesture we already recognised')
  result = classifyWheel(result.state, { deltaX: 0, deltaY: 40, deltaMode: 0, ctrlKey: false, time: 1250 })
  assert.equal(result.prevent, false, 'a vertical tick during the tail keeps scrolling')
  result = classifyWheel(firedAt.state, { deltaX: 90, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 2000 })
  assert.deepEqual(result.fire, { direction: 'left' }, 'after the quiet window a new gesture can fire')
}

{
  let state = null
  for (let i = 0; i < 12; i += 1) {
    const result = classifyWheel(state, { deltaX: 2, deltaY: 40, deltaMode: 0, ctrlKey: false, time: 1000 + i * 16 })
    state = result.state
    assert.equal(result.prevent, false, 'a vertical feed scroll is never cancelled')
    assert.equal(result.fire, null)
  }
}

{
  const line = classifyWheel(null, { deltaX: -200, deltaY: 0, deltaMode: 1, ctrlKey: false, time: 0 })
  assert.equal(line.fire, null)
  assert.equal(line.prevent, false, 'a mouse wheel in line mode is not a trackpad swipe')
  const pinch = classifyWheel(null, { deltaX: -200, deltaY: 0, deltaMode: 0, ctrlKey: true, time: 0 })
  assert.equal(pinch.fire, null)
  assert.equal(pinch.prevent, false, 'a pinch must not be cancelled as a swipe')
}

{
  // Exactly the ratio fires; a hair more vertical does not.
  const enough = classifyWheel(null, { deltaX: -80, deltaY: 40, deltaMode: 0, ctrlKey: false, time: 0 })
  assert.deepEqual(enough.fire, { direction: 'right' })
  const short = classifyWheel(null, { deltaX: -80, deltaY: 41, deltaMode: 0, ctrlKey: false, time: 0 })
  assert.equal(short.fire, null)
  assert.equal(short.prevent, false)
  const under = classifyWheel(null, { deltaX: -79, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 0 })
  assert.equal(under.fire, null)
}

// A gap longer than the window starts a fresh sum, so an old drift cannot
// complete a gesture the fingers finished a while ago.
{
  const first = classifyWheel(null, { deltaX: -40, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 0 })
  const later = classifyWheel(first.state, { deltaX: -40, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 400 })
  assert.equal(later.fire, null)
  assert.equal(later.prevent, false)
}

// --- scrollableAncestor: fields, and horizontal room in the finger's direction

{
  const input = { tag: 'input', parent: null }
  assert.equal(scrollableAncestor(input, 'right'), input, 'an input keeps the gesture')
  const area = { tagName: 'TEXTAREA', parent: null }
  assert.equal(scrollableAncestor(area, 'left'), area)
  const editable = { isContentEditable: true, parent: null }
  assert.equal(scrollableAncestor(editable, 'right'), editable)
  const optedOut = { getAttribute: (name) => (name === 'data-no-swipe' ? '' : null), parent: null }
  assert.equal(scrollableAncestor(optedOut, 'left'), optedOut)
  const block = {
    scrollWidth: 800, clientWidth: 200, scrollLeft: 40, overflowX: 'auto', parent: null,
  }
  assert.equal(scrollableAncestor(block, 'right'), block, 'room to the left belongs to the block')
  assert.equal(scrollableAncestor(block, 'left'), block, 'and so does room to the right')
  const atLeftEdge = { scrollWidth: 800, clientWidth: 200, scrollLeft: 0, overflowX: 'auto', parent: null }
  assert.equal(scrollableAncestor(atLeftEdge, 'right'), null, 'a right swipe at the left edge is free')
  assert.equal(scrollableAncestor(atLeftEdge, 'left'), atLeftEdge)
  const atRightEdge = { scrollWidth: 800, clientWidth: 200, scrollLeft: 600, overflowX: 'auto', parent: null }
  assert.equal(scrollableAncestor(atRightEdge, 'left'), null, 'a left swipe at the right edge is free')
  const hidden = { scrollWidth: 800, clientWidth: 200, scrollLeft: 40, overflowX: 'hidden', parent: null }
  assert.equal(scrollableAncestor(hidden, 'right'), null, 'overflow hidden is not a scroller')
  const visible = {
    scrollWidth: 800, clientWidth: 200, scrollLeft: 40, parent: null,
    ownerDocument: { defaultView: { getComputedStyle: () => ({ overflowX: 'visible' }) } },
  }
  assert.equal(scrollableAncestor(visible, 'left'), null, 'an overflowing overflow:visible ancestor is not a veto')
  const computed = {
    scrollWidth: 800, clientWidth: 200, scrollLeft: 40, parent: null, style: { overflowX: '' },
    ownerDocument: { defaultView: { getComputedStyle: () => ({ overflowX: 'auto' }) } },
  }
  assert.equal(scrollableAncestor(computed, 'left'), computed, 'computed overflow-x:auto is a scroller even with no inline style')
  const child = { parent: block }
  assert.equal(scrollableAncestor(child, 'right'), block, 'a child of a scroller counts as the scroller')
  const plain = { parent: { parent: null } }
  assert.equal(scrollableAncestor(plain, 'left'), null)
  assert.equal(scrollableAncestor(null, 'left'), null)
}

// --- detectEnv ----------------------------------------------------------------------

assert.equal(detectEnv({ userAgent: 'Mozilla/5.0 Electron/28.0.0' }), 'electron')
assert.equal(detectEnv({ userAgent: 'Mozilla/5.0', directoryPicker: true }), 'electron', 'the desktop bridge is Electron too')
assert.equal(detectEnv({
  userAgent: 'Mozilla/5.0 Electron/28.0.0',
  displayModeStandalone: true,
  pointerCoarse: true,
  width: 400,
}), 'electron', 'Electron wins over every other signal')
assert.equal(detectEnv({ displayModeStandalone: true, pointerCoarse: true, width: 400 }), 'standalone')
assert.equal(detectEnv({ navigatorStandalone: true, userAgent: 'iPhone' }), 'standalone')
assert.equal(detectEnv({ pointerCoarse: true, width: 767 }), 'tab-mobile')
assert.equal(detectEnv({ pointerCoarse: true, width: 768 }), 'tab-wide', '768 is the shell breakpoint, and it is wide')
assert.equal(detectEnv({ pointerCoarse: false, width: 400 }), 'tab-wide')
assert.equal(detectEnv({}), 'tab-wide')

assert.equal(isIosSafariTab({
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
  pointerCoarse: true,
  width: 390,
}), true)
assert.equal(isIosSafariTab({
  userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 CriOS/120.0.0.0 Mobile/15E148 Safari/604.1',
  pointerCoarse: true,
  width: 390,
}), false, 'Chrome on iOS is not Safari')
assert.equal(isIosSafariTab({
  userAgent: 'Mozilla/5.0 (iPhone) Safari/604.1',
  displayModeStandalone: true,
}), false, 'an installed app is not the Safari tab')

// --- decideBack: every row, then every combination --------------------------------

const rows = [
  [{ env: 'electron', settingsOpen: true, layout: 'narrow', drawerOpen: true, screen: 'chat' }, 0, 'browser'],
  [{ env: 'tab-wide', settingsOpen: false, layout: 'wide', drawerOpen: false, screen: 'chat' }, 0, 'browser'],
  [{ env: 'tab-mobile', settingsOpen: true, layout: 'narrow', drawerOpen: true, screen: 'chat' }, 1, 'close-settings'],
  [{ env: 'standalone', settingsOpen: true, layout: 'wide', drawerOpen: false, screen: 'other' }, 1, 'close-settings'],
  [{ env: 'tab-mobile', settingsOpen: false, layout: 'narrow', drawerOpen: true, screen: 'chat' }, 2, 'close-drawer'],
  [{ env: 'tab-mobile', settingsOpen: false, layout: 'narrow', drawerOpen: true, screen: 'none' }, 2, 'close-drawer'],
  [{ env: 'tab-mobile', settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'chat' }, 3, 'open-drawer'],
  [{ env: 'standalone', settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'other' }, 4, 'show-chat'],
  [{ env: 'standalone', settingsOpen: false, layout: 'wide', drawerOpen: false, screen: 'chat' }, 5, 'open-sidebar'],
  [{ env: 'standalone', settingsOpen: false, layout: 'wide', drawerOpen: true, screen: 'chat' }, 6, 'none'],
  [{ env: 'standalone', settingsOpen: false, layout: 'wide', drawerOpen: true, screen: 'none' }, 6, 'none'],
  [{ env: 'tab-mobile', settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'none' }, 7, 'none'],
  [{ env: 'standalone', settingsOpen: false, layout: 'wide', drawerOpen: false, screen: 'other' }, 7, 'none'],
]
for (const [input, rule, action] of rows) {
  assert.deepEqual(decideBack(input), { rule, action }, `row ${rule}`)
}

/**
 * The table, written again here on purpose: this is the check that decideBack
 * and the specification pick the same row, not a copy of the function pasted
 * back into the test.
 */
function rulesMatched (input) {
  const skip = input.env === 'electron' || input.env === 'tab-wide'
  const settings = input.settingsOpen === true
  const narrow = input.layout === 'narrow'
  const wide = input.layout === 'wide'
  const open = input.drawerOpen === true
  const chat = input.screen === 'chat'
  const other = input.screen === 'other'
  const flags = [
    skip,
    !skip && settings,
    !skip && !settings && narrow && open,
    !skip && !settings && narrow && !open && chat,
    !skip && !settings && narrow && !open && other,
    !skip && !settings && wide && !open && chat,
    !skip && !settings && wide && open,
  ]
  flags.push(!flags.some(Boolean))
  return flags
}

const envs = ['electron', 'standalone', 'tab-mobile', 'tab-wide']
const layouts = ['narrow', 'wide']
const screens = ['chat', 'other', 'none']
let combinations = 0
for (const env of envs) {
  for (const settingsOpen of [true, false]) {
    for (const layout of layouts) {
      for (const drawerOpen of [true, false]) {
        for (const screen of screens) {
          const input = { env, settingsOpen, layout, drawerOpen, screen }
          const matched = rulesMatched(input)
          const winners = matched.flatMap((on, index) => (on ? [index] : []))
          assert.deepEqual(winners, [winners[0]], `exactly one row for ${JSON.stringify(input)}`)
          assert.equal(winners.length, 1)
          const decision = decideBack(input)
          assert.equal(decision.rule, winners[0], JSON.stringify(input))
          combinations += 1
        }
      }
    }
  }
}
assert.equal(combinations, 4 * 2 * 2 * 2 * 3)

// --- shouldArm ----------------------------------------------------------------------

const arm = (event, extra = {}) => shouldArm({
  env: 'tab-mobile', flagOn: true, armed: false, activationActive: true, event, ...extra,
})

assert.equal(arm({ type: 'pointerup', isTrusted: false }), false, 'an untrusted event does not arm')
assert.equal(arm({ type: 'keydown', key: 'Escape', isTrusted: true }), false, 'a trusted Escape does not arm')
assert.equal(arm({ type: 'pointerup', isTrusted: true }), true, 'a trusted pointerup arms')
assert.equal(arm({ type: 'pointerdown', pointerType: 'touch', isTrusted: true }), false, 'a touch pointerdown does not arm')
assert.equal(arm({ type: 'pointerdown', pointerType: 'pen', isTrusted: true }), false)
assert.equal(arm({ type: 'pointerdown', pointerType: 'mouse', isTrusted: true }), true, 'a mouse pointerdown does arm')
assert.equal(arm({ type: 'touchend', isTrusted: true }), true)
assert.equal(arm({ type: 'mousedown', isTrusted: true }), true)
assert.equal(arm({ type: 'keydown', key: 'a', isTrusted: true }), true)
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { activationActive: false }), false, 'a browser that says the user is idle does not arm')
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { activationActive: undefined }), true, 'no activation API falls through to the event')
assert.equal(arm(undefined), false, 'popstate has no event and does not arm')
assert.equal(arm(null), false)
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { armed: true }), false, 'a trap that is already up is not pushed again')
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { flagOn: false }), false)
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { env: 'electron' }), false)
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { env: 'tab-wide' }), false)
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { env: 'standalone' }), true)
assert.equal(isActivatingEvent({ type: 'keydown', key: 'Escape', isTrusted: false }), false)
assert.equal(isActivatingEvent({ type: 'pointerup', isTrusted: true }), true)

// Where the activation API is absent, a synthetic Escape would pass a
// `!== false` check. The trusted-event rule is what keeps it from arming.
assert.equal(shouldArm({
  env: 'standalone', flagOn: true, armed: false, activationActive: undefined,
  event: { type: 'keydown', key: 'Escape', isTrusted: false },
}), false)

// --- nextSettingsSection ------------------------------------------------------------

{
  const buttons = [{}, {}, {}]
  assert.equal(nextSettingsSection(buttons, 1, 'left'), 2)
  assert.equal(nextSettingsSection(buttons, 1, 'right'), 0)
  assert.equal(nextSettingsSection(buttons, 0, 'right'), -1, 'the first section does not wrap')
  assert.equal(nextSettingsSection(buttons, 2, 'left'), -1, 'the last section does not wrap')
  assert.equal(nextSettingsSection([], 0, 'left'), -1)
  assert.equal(nextSettingsSection(null, 0, 'left'), -1)
  assert.equal(nextSettingsSection(buttons, -1, 'left'), 0, 'no aria-current selects the first section')
  assert.equal(nextSettingsSection(buttons, -1, 'right'), 0)
}

{
  const buttons = [0, 1, 2].map((i) => ({
    clicks: 0,
    getAttribute: (name) => (name === 'aria-current' ? (i === 1 ? 'true' : null) : null),
    click () { this.clicks += 1 },
  }))
  assert.equal(applySettingsSwipe(buttons, 'left'), 2)
  assert.equal(buttons[2].clicks, 1, 'the next section is clicked once')
  assert.equal(buttons[0].clicks + buttons[1].clicks, 0)
  assert.equal(applySettingsSwipe(buttons, 'right'), 0)
  assert.equal(buttons[0].clicks, 1)
  const unmarked = [0, 1].map(() => ({
    clicks: 0,
    getAttribute: () => null,
    click () { this.clicks += 1 },
  }))
  assert.equal(applySettingsSwipe(unmarked, 'left'), 0)
  assert.equal(unmarked[0].clicks, 1)
  assert.equal(unmarked[1].clicks, 0)
}

// --- a view the installers can listen on -------------------------------------------

function createStyle () {
  const props = new Map()
  return {
    setProperty (key, value) { props.set(key, value) },
    removeProperty (key) { props.delete(key) },
    getPropertyValue (key) { return props.get(key) ?? '' },
  }
}

function createHistory (initial) {
  const stack = [{ state: initial ?? null }]
  let index = 0
  const history = {
    get state () { return stack[index].state },
    get length () { return index + 1 },
    pushes: 0,
    lastHref: undefined,
    pushState (state, _title, href) {
      history.pushes += 1
      history.lastHref = href
      index += 1
      stack.length = index
      stack[index] = { state }
    },
    back () {
      if (index <= 0) return { exited: true }
      index -= 1
      return { exited: false, state: stack[index].state }
    },
    forward () {
      if (index >= stack.length - 1) return { exited: false, state: stack[index].state }
      index += 1
      return { exited: false, state: stack[index].state }
    },
  }
  return history
}

function createHost (options = {}) {
  const entries = []
  const captureOf = (opts) => opts === true || opts?.capture === true
  const addEventListener = (type, fn, opts) => { entries.push({ type, fn, options: opts }) }
  const removeEventListener = (type, fn, opts) => {
    const capture = captureOf(opts)
    const index = entries.findIndex((entry) => entry.type === type && entry.fn === fn && captureOf(entry.options) === capture)
    if (index !== -1) entries.splice(index, 1)
  }
  const history = options.history ?? createHistory(options.initialState)
  const document = {
    documentElement: { style: createStyle() },
    body: { style: createStyle() },
    events: [],
    querySelector (sel) {
      if (typeof options.query === 'function') {
        const found = options.query(sel)
        if (found !== undefined) return found
      }
      return null
    },
    querySelectorAll () { return [] },
    dispatchEvent (event) { document.events.push(event); return true },
  }
  const window = {
    addEventListener,
    removeEventListener,
    innerWidth: options.width ?? 390,
    document,
    history,
  }
  if (options.directoryPicker === true) window.__DSH_DIRECTORY_PICKER__ = {}
  const navigator = {
    userAgent: options.userAgent ?? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    standalone: options.navigatorStandalone === true ? true : undefined,
    maxTouchPoints: options.maxTouchPoints ?? 0,
  }
  if (options.userActivation !== undefined) navigator.userActivation = options.userActivation
  const host = {
    window,
    document,
    history,
    navigator,
    location: { href: options.href ?? 'https://example.test/app?x=1' },
    matchMedia (query) {
      if (String(query).includes('display-mode: standalone')) return { matches: options.displayMode === 'standalone' }
      if (String(query).includes('pointer: coarse')) return { matches: options.coarse !== false }
      return { matches: false }
    },
    getSelection: options.getSelection ?? (() => ({ isCollapsed: true, toString () { return '' } })),
    backState: options.backState,
    count: () => entries.length,
    dispatch (type, event) {
      for (const entry of [...entries]) if (entry.type === type) entry.fn(event)
    },
  }
  return host
}

function bind (host) {
  // The legacy edge swipe closes over the page's own window and document.
  // Everything else receives the host explicitly. `navigator` is a getter on
  // this runtime, and the gesture code does not read the global one.
  globalThis.window = host.window
  globalThis.document = host.document
}

function layoutCtx (log) {
  return {
    get (name) {
      if (name !== 'layout') return undefined
      return {
        toggleSidebar () { log.push('toggle') },
        selectPanel (id) { log.push(['panel', id]) },
      }
    },
  }
}

function flagsWith (key) {
  return Object.fromEntries(FLAGS.map((name) => [name, name === key]))
}

/**
 * The AppFrame markup from DSH 0.2.3-alpha.2: one frame, `data-sidebar-collapsed`
 * only while shut, `data-sidebar-drawer` only on a phone, `data-rightbar-col`
 * always, `data-global-panel` only for a non-conversation panel. There is no
 * `data-sidebar` attribute.
 */
function makeShell (options = {}) {
  const frame = {
    collapsed: options.collapsed === true,
    drawer: options.drawer !== false,
    globalPanel: options.globalPanel === true,
    hasAttribute (name) {
      if (name === 'data-sidebar-collapsed') return this.collapsed === true
      if (name === 'data-sidebar-drawer') return this.drawer === true
      return false
    },
  }
  const rightbar = { parent: frame }
  frame.query = (sel) => {
    if (sel === '[data-sidebar-collapsed]') return frame.collapsed ? frame : null
    if (sel === '[data-sidebar-drawer]') return frame.drawer ? frame : null
    if (sel === '[data-rightbar-col]') return rightbar
    if (sel === '[data-global-panel]') return frame.globalPanel ? { parent: frame } : null
    if (sel === '[data-sidebar]') return null
    return null
  }
  return frame
}

function touch (x, y, target) {
  return { touches: [{ clientX: x, clientY: y, target }], target }
}

// Every flag, on its own, adds listeners and removes all of them — including
// the overscroll style the trackpad flag sets — when it is turned off.
for (const key of FLAGS) {
  const host = createHost()
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), flagsWith(key), host)
  assert.ok(host.count() > 0, `${key} installs at least one listener`)
  if (key === 'trackpadSwipe') {
    assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), 'none')
    assert.equal(host.document.body.style.getPropertyValue('overscroll-behavior-x'), 'none')
  }
  handle.update(Object.fromEntries(FLAGS.map((name) => [name, false])))
  assert.equal(host.count(), 0, `${key} leaves no listener behind`)
  assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), '', `${key} clears overscroll on the document`)
  assert.equal(host.document.body.style.getPropertyValue('overscroll-behavior-x'), '', `${key} clears overscroll on the body`)
  handle.stop()
  assert.equal(host.count(), 0)
}

{
  const host = createHost()
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), undefined, host)
  assert.ok(host.count() > 0, 'the defaults are on, so the component listens')
  assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), 'none')
  handle.update(Object.fromEntries(FLAGS.map((name) => [name, false])))
  assert.equal(host.count(), 0, 'with every flag off the component holds no subscription')
  assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), '')
  handle.stop()
}

{
  const host = createHost({
    userAgent: 'Mozilla/5.0 (Macintosh) Electron/28.0.0 Chrome/120.0.0.0',
    coarse: false,
    width: 1280,
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), host)
  assert.equal(host.count(), 0, 'Back is not installed in Electron')
  handle.stop()
}

{
  const host = createHost({ coarse: false, width: 1280, userAgent: 'Mozilla/5.0 (Macintosh) Safari/17.0' })
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), host)
  assert.equal(host.count(), 0, 'Back is not installed in a wide tab')
  handle.stop()
}

// The edge swipe, with swipeAnywhere off, is the listener the phone already
// had: only the left strip opens a shut drawer, and a scroller under that
// strip does not get a veto it never had.
{
  const frame = makeShell({ collapsed: true, drawer: true })
  const block = { scrollWidth: 900, clientWidth: 100, scrollLeft: 50, overflowX: 'auto', parent: null }
  const log = []
  const host = createHost({
    query: (sel) => frame.query(sel),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('edgeSwipe'), host)
  host.dispatch('touchstart', touch(100, 20, block))
  host.dispatch('touchmove', touch(180, 20, block))
  assert.deepEqual(log, [], 'a shut drawer ignores a swipe that did not start at the edge')
  host.dispatch('touchstart', touch(10, 20, block))
  host.dispatch('touchmove', touch(80, 24, block))
  assert.deepEqual(log, ['toggle'], 'the edge swipe still opens the drawer, scroller or not')
  log.length = 0
  host.dispatch('touchstart', touch(10, 20))
  host.dispatch('touchmove', touch(20, 120))
  assert.deepEqual(log, [], 'and a vertical drag from the edge is still a scroll')
  handle.stop()
  assert.equal(host.count(), 0)
}

// The edge-only listener used to ignore an open Settings dialog, so one touch
// both moved a section and toggled the drawer underneath it.
{
  const buttons = [0, 1].map((i) => ({
    clicks: 0,
    getAttribute: (name) => (name === 'aria-current' ? (i === 0 ? 'true' : null) : null),
    click () { this.clicks += 1 },
  }))
  const nav = { querySelectorAll: (sel) => (sel === 'button[type="button"]' ? buttons : []) }
  const dialog = { querySelector: (sel) => (sel === 'nav' ? nav : null), click () {} }
  const frame = makeShell({ collapsed: true, drawer: true })
  let settingsOpen = true
  const log = []
  const host = createHost({
    query (sel) {
      if (String(sel).includes('settings')) return settingsOpen ? dialog : null
      return frame.query(sel)
    },
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), {
    edgeSwipe: true, swipeAnywhere: false, trackpadSwipe: false, backInApp: false, settingsSwipe: true,
  }, host)
  host.dispatch('touchstart', touch(10, 40))
  host.dispatch('touchmove', touch(90, 42))
  assert.deepEqual(log, [], 'a right swipe from the edge does not open the drawer under Settings')
  frame.collapsed = false
  host.dispatch('touchstart', touch(200, 40))
  host.dispatch('touchmove', touch(80, 42))
  assert.deepEqual(log, [], 'a left swipe does not close an open drawer under Settings')
  assert.equal(buttons[1].clicks, 1, 'that left swipe still moves to the next section')
  assert.equal(buttons[0].clicks, 0)
  settingsOpen = false
  frame.collapsed = true
  host.dispatch('touchstart', touch(10, 40))
  host.dispatch('touchmove', touch(90, 44))
  assert.deepEqual(log, ['toggle'], 'with Settings closed the edge swipe works as before')
  handle.stop()
}

// swipeAnywhere opens from the middle, leaves the iOS system strip alone, and
// does not steal a horizontal scroll or a text selection.
{
  const frame = makeShell({ collapsed: true, drawer: true })
  const log = []
  const host = createHost({
    query: (sel) => frame.query(sel),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(200, 40))
  host.dispatch('touchmove', touch(270, 42))
  assert.deepEqual(log, ['toggle'], 'a right swipe from the middle opens a shut drawer')
  log.length = 0
  frame.collapsed = false
  host.dispatch('touchstart', touch(200, 40))
  host.dispatch('touchmove', touch(120, 42))
  assert.deepEqual(log, ['toggle'], 'a left swipe closes an open drawer')
  log.length = 0
  host.dispatch('touchstart', touch(200, 40))
  host.dispatch('touchmove', touch(280, 44))
  assert.deepEqual(log, [], 'a right swipe does not toggle a drawer that is already open')
  handle.stop()
}

{
  const frame = makeShell({ collapsed: true, drawer: true })
  const log = []
  const host = createHost({
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
    query: (sel) => frame.query(sel),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), {
    edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: false, backInApp: false, settingsSwipe: false,
  }, host)
  host.dispatch('touchstart', touch(10, 40))
  host.dispatch('touchmove', touch(90, 42))
  assert.deepEqual(log, [], 'the iOS Safari tab keeps the leftmost 24px')
  host.dispatch('touchstart', touch(40, 40))
  host.dispatch('touchmove', touch(120, 42))
  assert.deepEqual(log, ['toggle'], 'past that strip the swipe is ours')
  handle.stop()
}

{
  const frame = makeShell({ collapsed: true, drawer: true })
  const block = { scrollWidth: 900, clientWidth: 120, scrollLeft: 40, overflowX: 'auto', parent: null }
  const log = []
  const host = createHost({
    query: (sel) => frame.query(sel),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(80, 40, block))
  host.dispatch('touchmove', touch(160, 42, block))
  assert.deepEqual(log, [], 'a code block with room in that direction keeps the swipe')
  const atEdge = { scrollWidth: 900, clientWidth: 120, scrollLeft: 0, overflowX: 'auto', parent: null }
  host.dispatch('touchstart', touch(80, 40, atEdge))
  host.dispatch('touchmove', touch(160, 42, atEdge))
  assert.deepEqual(log, ['toggle'], 'the same block at its left edge does not')
  log.length = 0
  const field = { tag: 'textarea', parent: null }
  host.dispatch('touchstart', touch(80, 40, field))
  host.dispatch('touchmove', touch(160, 42, field))
  assert.deepEqual(log, [], 'a textarea keeps the swipe')
  handle.stop()
}

{
  const frame = makeShell({ collapsed: true, drawer: true })
  const log = []
  const host = createHost({
    query: (sel) => frame.query(sel),
    getSelection: () => ({ isCollapsed: false, toString () { return 'selected' } }),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(80, 40))
  host.dispatch('touchmove', touch(160, 42))
  assert.deepEqual(log, [], 'a text selection keeps the swipe')
  handle.stop()
}

// Trackpad: preventDefault only after the gesture is recognised, and not at
// all for a vertical scroll or a horizontal scroller.
{
  const frame = makeShell({ collapsed: true, drawer: false })
  const prevented = []
  const log = []
  const host = createHost({
    width: 1200,
    coarse: false,
    query: (sel) => frame.query(sel),
  })
  assert.equal(frame.query('[data-sidebar]'), null, 'the wide frame has no data-sidebar attribute')
  assert.equal(sidebarShut(host.document), true, 'a wide shut sidebar is the collapsed flag, not a fake column')
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('trackpadSwipe'), host)
  const wheel = (partial) => {
    const event = {
      deltaX: partial.deltaX,
      deltaY: partial.deltaY ?? 0,
      deltaMode: partial.deltaMode ?? 0,
      ctrlKey: partial.ctrlKey === true,
      timeStamp: partial.time,
      target: partial.target ?? null,
      preventDefault () { prevented.push(partial.time) },
    }
    host.dispatch('wheel', event)
  }
  wheel({ deltaX: 0, deltaY: 80, time: 0 })
  wheel({ deltaX: 1, deltaY: 60, time: 16 })
  assert.deepEqual(prevented, [], 'vertical scrolling is not cancelled')
  assert.deepEqual(log, [])
  wheel({ deltaX: -30, deltaY: 0, time: 500 })
  assert.deepEqual(prevented, [], 'a horizontal sample below the line is not cancelled either')
  wheel({ deltaX: -60, deltaY: 0, time: 520 })
  assert.deepEqual(prevented, [520], 'preventDefault runs only once the gesture is recognised')
  assert.deepEqual(log, ['toggle'], 'fingers right open a shut sidebar')
  wheel({ deltaX: -40, deltaY: 0, time: 600 })
  assert.deepEqual(log, ['toggle'], 'the inertia tail does not open it twice')
  assert.deepEqual(prevented, [520, 600])
  const block = { scrollWidth: 800, clientWidth: 100, scrollLeft: 20, overflowX: 'auto', parent: null }
  wheel({ deltaX: -200, deltaY: 0, time: 2000, target: block })
  assert.deepEqual(log, ['toggle'], 'a sideways code block does not open the sidebar')
  assert.deepEqual(prevented, [520, 600], 'and its scroll is not cancelled')
  handle.stop()
  assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), '')
}

// Settings open: the list gesture does not run, and the section gesture clicks
// the next button once. A right swipe on the first section does nothing.
{
  const buttons = [0, 1, 2].map((i) => ({
    clicks: 0,
    current: i === 0 ? 'true' : null,
    getAttribute (name) {
      if (name === 'aria-current') return this.current
      if (name === 'type') return 'button'
      return null
    },
    click () { this.clicks += 1 },
  }))
  const nav = {
    querySelectorAll: (sel) => (sel === 'button[type="button"]' ? buttons : []),
  }
  const dialog = {
    querySelector: (sel) => (sel === 'nav' ? nav : null),
    querySelectorAll: () => [],
    click () {},
  }
  const frame = makeShell({ collapsed: true, drawer: true })
  const log = []
  const host = createHost({
    query (sel) {
      if (String(sel).includes('settings')) return dialog
      return frame.query(sel)
    },
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), {
    edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: true, backInApp: false, settingsSwipe: true,
  }, host)
  host.dispatch('touchstart', touch(220, 80))
  host.dispatch('touchmove', touch(80, 82))
  assert.deepEqual(log, [], 'an open Settings dialog does not open the chat list')
  assert.equal(buttons[1].clicks, 1, 'a left swipe selects the next section once')
  assert.equal(buttons[0].clicks, 0)
  assert.equal(buttons[2].clicks, 0)
  host.dispatch('touchstart', touch(80, 80))
  host.dispatch('touchmove', touch(200, 82))
  assert.equal(buttons[0].clicks, 0, 'a right swipe on the first section does nothing')
  assert.deepEqual(log, [])
  const prevented = []
  host.dispatch('wheel', {
    deltaX: 40, deltaY: 0, deltaMode: 0, ctrlKey: false, timeStamp: 10, target: null,
    preventDefault () { prevented.push(1) },
  })
  assert.equal(buttons[1].clicks, 1, 'one wheel sample below the line is not yet a gesture')
  assert.deepEqual(prevented, [])
  host.dispatch('wheel', {
    deltaX: 50, deltaY: 0, deltaMode: 0, ctrlKey: false, timeStamp: 30, target: null,
    preventDefault () { prevented.push(2) },
  })
  // aria-current stays on the first button: click() does not retarget it, so
  // this leftward gesture (positive deltaX) selects the second section again.
  assert.equal(buttons[1].clicks, 2, 'one trackpad gesture moves one section')
  assert.deepEqual(prevented, [2])
  host.dispatch('wheel', {
    deltaX: 80, deltaY: 0, deltaMode: 0, ctrlKey: false, timeStamp: 80, target: null,
    preventDefault () { prevented.push(3) },
  })
  assert.equal(buttons[1].clicks, 2, 'the inertia tail does not move a second section')
  assert.deepEqual(log, [])
  handle.stop()
}

// Settings nav from DSH 0.2.3-alpha.2: every settings.section row is a
// button[type=button] inside nav, in order. The plugins row is one of them
// and is not a section. The ledger is handed in unsorted; the gesture sorts
// by order and lines buttons up by that position.
function settingsLedgerHost (rows, activeIndex, buttonCount = rows.length) {
  const buttons = []
  for (let i = 0; i < buttonCount; i += 1) {
    buttons.push({
      clicks: 0,
      current: i === activeIndex ? 'true' : null,
      getAttribute (name) {
        if (name === 'aria-current') return this.current
        if (name === 'type') return 'button'
        return null
      },
      click () { this.clicks += 1 },
    })
  }
  const nav = {
    querySelectorAll: (sel) => (sel === 'button[type="button"]' ? buttons : []),
  }
  const dialog = {
    clicks: 0,
    querySelector: (sel) => (sel === 'nav' ? nav : null),
    querySelectorAll: () => [],
    click () { this.clicks += 1 },
  }
  const frame = makeShell({ collapsed: true, drawer: true })
  const host = createHost({
    query (sel) {
      if (String(sel).includes('settings')) return dialog
      return frame.query(sel)
    },
  })
  const ctx = layoutCtx([])
  ctx.slots = {
    entries (name) {
      if (name !== 'settings.section') return []
      return rows.map((row) => ({ options: { id: row.id, order: row.order } }))
    },
  }
  return { host, ctx, buttons, dialog }
}

{
  const rows = [
    { id: 'agent-presets', order: 20 },
    { id: 'plugins', order: 15 },
    { id: 'general', order: 0 },
    { id: 'models', order: 10 },
    { id: 'mobile-access', order: 30 },
  ]
  const { host, ctx, buttons, dialog } = settingsLedgerHost(rows, 1)
  bind(host)
  const handle = installNavigationGestures(ctx, {
    edgeSwipe: false, swipeAnywhere: false, trackpadSwipe: false, backInApp: false, settingsSwipe: true,
  }, host)
  host.dispatch('touchstart', touch(220, 80))
  host.dispatch('touchmove', touch(80, 82))
  assert.equal(buttons[2].clicks, 0, 'a left swipe does not open the plugins panel')
  assert.equal(buttons[3].clicks, 1, 'a left swipe from Models lands on the next real section')
  assert.equal(dialog.clicks, 0, 'Settings stays open')
  buttons[1].current = null
  buttons[3].current = 'true'
  host.dispatch('touchstart', touch(80, 80))
  host.dispatch('touchmove', touch(220, 82))
  assert.equal(buttons[2].clicks, 0, 'a right swipe skips plugins too')
  assert.equal(buttons[1].clicks, 1, 'a right swipe from the section after plugins returns to Models')
  buttons[3].current = null
  buttons[0].current = 'true'
  host.dispatch('touchstart', touch(80, 120))
  host.dispatch('touchmove', touch(220, 122))
  assert.equal(buttons[0].clicks, 0, 'the first section still does not wrap')
  buttons[0].current = null
  buttons[4].current = 'true'
  host.dispatch('touchstart', touch(220, 160))
  host.dispatch('touchmove', touch(80, 162))
  assert.equal(buttons[4].clicks, 0, 'the last section still does not wrap')
  assert.equal(dialog.clicks, 0)
  handle.stop()
}

{
  const rows = [
    { id: 'general', order: 0 },
    { id: 'models', order: 10 },
    { id: 'plugins', order: 15 },
  ]
  const { host, ctx, buttons, dialog } = settingsLedgerHost(rows, 0, 4)
  bind(host)
  const handle = installNavigationGestures(ctx, {
    edgeSwipe: false, swipeAnywhere: false, trackpadSwipe: false, backInApp: false, settingsSwipe: true,
  }, host)
  host.dispatch('touchstart', touch(220, 80))
  host.dispatch('touchmove', touch(80, 82))
  assert.deepEqual(buttons.map((button) => button.clicks), [0, 0, 0, 0], 'a ledger that does not match the buttons turns the section swipe off')
  assert.equal(dialog.clicks, 0)
  handle.stop()
}

// Back. The fake history counts pushState; a second Back with nothing armed
// leaves the page, which is the browser exiting.
{
  const state = { settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'chat' }
  const log = []
  const history = createHistory()
  const host = createHost({
    history,
    backState: () => state,
    userActivation: { isActive: true },
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: false })
  assert.equal(history.pushes, 0, 'an untrusted pointerup does not arm')
  host.dispatch('keydown', { type: 'keydown', key: 'Escape', isTrusted: true })
  assert.equal(history.pushes, 0, 'a trusted Escape does not arm')
  host.dispatch('pointerdown', { type: 'pointerdown', pointerType: 'touch', isTrusted: true })
  assert.equal(history.pushes, 0, 'a touch pointerdown does not arm')
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 1, 'a trusted pointerup arms')
  assert.equal(history.lastHref, 'https://example.test/app?x=1', 'the trap keeps the current URL')
  assert.equal(history.state.ma, 'trap')
  const first = history.back()
  assert.equal(first.exited, false)
  host.dispatch('popstate', { type: 'popstate' })
  assert.deepEqual(log, ['toggle'], 'Back from a chat opens the list')
  assert.equal(history.pushes, 1, 'popstate does not push another trap')
  const second = history.back()
  assert.equal(second.exited, true, 'Back again, with no new activation, leaves the app')
  assert.equal(history.pushes, 1)
  handle.stop()
}

// Forward returns to the trap. That arrival is not another Back, and the trap
// stays armed so the next tap does not stack a second same-URL entry.
{
  const state = { settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'chat' }
  const log = []
  const history = createHistory()
  const host = createHost({ history, backState: () => state, userActivation: { isActive: true } })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 1)
  history.back()
  host.dispatch('popstate', { type: 'popstate', state: history.state })
  assert.deepEqual(log, ['toggle'], 'Back from the trap opens the list')
  history.forward()
  host.dispatch('popstate', { type: 'popstate', state: history.state })
  assert.deepEqual(log, ['toggle'], 'Forward onto the trap does not run Back again')
  assert.equal(history.state.ma, 'trap')
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 1, 'the restored trap stays armed, so a tap does not push another')
  history.back()
  host.dispatch('popstate', { type: 'popstate', state: history.state })
  assert.deepEqual(log, ['toggle', 'toggle'], 'Back from the restored trap still runs')
  assert.equal(history.pushes, 1)
  handle.stop()
}

{
  const state = { settingsOpen: false, layout: 'narrow', drawerOpen: true, screen: 'chat' }
  const log = []
  const history = createHistory()
  const host = createHost({ history, backState: () => state, userActivation: { isActive: true } })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  // The button that opened the drawer is itself an activation.
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 1)
  const step = history.back()
  assert.equal(step.exited, false, 'this Back stays inside the app')
  host.dispatch('popstate', { type: 'popstate' })
  assert.deepEqual(log, ['toggle'], 'Back closes the drawer the button opened')
  assert.equal(history.pushes, 1)
  handle.stop()
}

{
  const state = { settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'other' }
  const log = []
  const history = createHistory()
  const host = createHost({ history, backState: () => state, userActivation: { isActive: true } })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  host.dispatch('mousedown', { type: 'mousedown', isTrusted: true })
  history.back()
  host.dispatch('popstate', { type: 'popstate' })
  assert.deepEqual(log, [['panel', null]], 'Back from another panel returns to the conversation')
  handle.stop()
}

{
  const dialog = {
    querySelector: () => null,
    querySelectorAll: () => [],
    clicks: 0,
    click () { this.clicks += 1 },
  }
  const state = { settingsOpen: true, layout: 'narrow', drawerOpen: false, screen: 'chat' }
  const log = []
  const history = createHistory()
  const host = createHost({
    history,
    backState: () => state,
    userActivation: { isActive: true },
    query: (sel) => (String(sel).includes('settings') ? dialog : undefined),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  host.dispatch('touchend', { type: 'touchend', isTrusted: true })
  history.back()
  const before = history.pushes
  host.dispatch('popstate', { type: 'popstate' })
  assert.equal(dialog.clicks, 1, 'Back closes Settings')
  assert.deepEqual(log, [], 'and does not also toggle the list')
  assert.equal(history.pushes, before, 'the synthetic close does not arm a new trap')
  handle.stop()
}

{
  // No userActivation at all: a trusted pointerup still arms, a synthetic
  // Escape still does not.
  const history = createHistory()
  const host = createHost({
    history,
    backState: () => ({ settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'chat' }),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), host)
  host.dispatch('keydown', { type: 'keydown', key: 'Escape', isTrusted: false })
  assert.equal(history.pushes, 0)
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 1)
  handle.stop()
}

{
  const history = createHistory()
  const host = createHost({
    history,
    userActivation: { isActive: false },
    backState: () => ({ settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'none' }),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), host)
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 0, 'an idle user activation does not arm')
  handle.stop()
}

{
  const history = createHistory({ ma: 'trap' })
  const host = createHost({
    history,
    userActivation: { isActive: true },
    backState: () => ({ settingsOpen: false, layout: 'narrow', drawerOpen: false, screen: 'chat' }),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), host)
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 0, 'a page that loaded on the trap is already armed')
  handle.stop()
}

{
  const normalized = normalizeGestureFlags(undefined)
  assert.deepEqual(normalized, {
    edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: true, backInApp: true, settingsSwipe: true,
  })
  assert.equal(normalizeGestureFlags({ edgeSwipe: false }).swipeAnywhere, true)
  assert.equal(normalizeGestureFlags({ edgeSwipe: false }).edgeSwipe, false)
}

// edgeSwipe off still owns the left strip when swipe-anywhere is on.
{
  const frame = makeShell({ collapsed: true, drawer: true })
  const log = []
  const host = createHost({ query: (sel) => frame.query(sel) })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), {
    edgeSwipe: false, swipeAnywhere: true, trackpadSwipe: false, backInApp: false, settingsSwipe: false,
  }, host)
  host.dispatch('touchstart', touch(10, 40))
  host.dispatch('touchmove', touch(90, 42))
  assert.deepEqual(log, [], 'the left 28px strip does not open the drawer when the edge switch is off')
  host.dispatch('touchstart', touch(28, 40))
  host.dispatch('touchmove', touch(100, 42))
  assert.deepEqual(log, [], 'the strip is the same 28px the old edge swipe used')
  host.dispatch('touchstart', touch(40, 40))
  host.dispatch('touchmove', touch(120, 42))
  assert.deepEqual(log, ['toggle'], 'past that strip, swipe-anywhere still opens the drawer')
  log.length = 0
  frame.collapsed = false
  host.dispatch('touchstart', touch(10, 40))
  host.dispatch('touchmove', touch(-70, 42))
  assert.deepEqual(log, ['toggle'], 'a left swipe from the strip still closes an open drawer')
  log.length = 0
  frame.collapsed = true
  host.dispatch('touchstart', touch(10, 80))
  host.dispatch('touchmove', touch(90, 82))
  assert.deepEqual(log, [], 'a right swipe from the strip still does not open it')
  handle.stop()
}

function armAndBack (host) {
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  host.history.back()
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
}

// Rule 4: a phone with another panel open returns to the conversation.
{
  const frame = makeShell({ collapsed: true, drawer: true, globalPanel: true })
  const log = []
  const history = createHistory()
  const host = createHost({
    history,
    width: 390,
    displayMode: 'standalone',
    userActivation: { isActive: true },
    query: (sel) => frame.query(sel),
  })
  bind(host)
  assert.equal(readScreen(host.document), 'other')
  assert.equal(sidebarShut(host.document), true)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  armAndBack(host)
  assert.deepEqual(log, [['panel', null]], 'Back from another panel selects the conversation')
  handle.stop()
}

// Rules 5 and 6 on a wide installed app: the frame has no data-sidebar.
{
  const frame = makeShell({ collapsed: true, drawer: false })
  const log = []
  const history = createHistory()
  const host = createHost({
    history,
    width: 1200,
    coarse: false,
    displayMode: 'standalone',
    userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
    userActivation: { isActive: true },
    query: (sel) => frame.query(sel),
  })
  bind(host)
  assert.equal(frame.query('[data-sidebar]'), null)
  assert.equal(readScreen(host.document), 'chat')
  assert.equal(sidebarShut(host.document), true)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('backInApp'), host)
  armAndBack(host)
  assert.deepEqual(log, ['toggle'], 'Back on a wide shut sidebar opens it')
  frame.collapsed = false
  armAndBack(host)
  assert.deepEqual(log, ['toggle'], 'Back on a wide open sidebar does nothing')
  assert.equal(sidebarShut(host.document), false)
  handle.stop()
}

console.log('gestures: decisions, history and listeners — OK')
