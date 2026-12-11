// The gesture decisions, without a browser.
//
// The page cannot import a second module (the client bundle is one factory),
// so the functions are read back out of client.js the way the edge-swipe
// assertions already read that file, and run against plain objects.
//
//   node test/gestures.mjs

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const MAIN_FAIL = process.env.GESTURES_MAIN_FAIL === '1'
const SCENARIO_ONLY = process.env.GESTURES_SCENARIO?.trim()
const SKIP_INLINE = MAIN_FAIL || Boolean(SCENARIO_ONLY)
const client = await readFile(
  process.env.CLIENT_JS_PATH ? process.env.CLIENT_JS_PATH : fileURLToPath(new URL('../client.js', import.meta.url)),
  'utf8',
)
const drawerStart = client.indexOf('const DRAWER_EDGE_PX')
const drawerEnd = client.indexOf('/**\n\t\t * True inside the Desktop window')
const pureStart = client.indexOf('/* gestures:pure */')
const pureEnd = client.indexOf('/* gestures:pure-end */')
assert.ok(drawerStart > 0 && drawerEnd > drawerStart, 'the edge swipe should still be in the client')
const usePartialApi = MAIN_FAIL || (Boolean(process.env.CLIENT_JS_PATH) && Boolean(SCENARIO_ONLY))
if (!MAIN_FAIL && !process.env.CLIENT_JS_PATH) assert.ok(pureStart > drawerEnd && pureEnd > pureStart, 'the gesture functions should be one block')

const hasInstallNavGestures = client.includes('function installNavigationGestures')
if (process.env.CLIENT_JS_PATH && SCENARIO_ONLY && SCENARIO_ONLY !== '05' && !hasInstallNavGestures) {
  assert.fail('function not on main: installNavigationGestures')
}
if (process.env.CLIENT_JS_PATH && SCENARIO_ONLY === '05' && !client.includes('function panelSwipeAction')) {
  assert.fail('function not on main: panelSwipeAction')
}

const api = usePartialApi
  ? new Function(`${client.slice(drawerStart, drawerEnd)}\n${client.slice(pureStart, pureEnd)}
const __names = ['classifyTouch','classifyWheel','scrollableAncestor','detectEnv','shouldArm',
  'isActivatingEvent','nextSettingsSection','applySettingsSwipe','installNavigationGestures',
  'isIosSafariTab','normalizeGestureFlags','GESTURE_FLAG_KEYS','sidebarShut',
  'panelSwipeAction','corePanelAction','readPanelGestureState','executePanelAction','toggleRightExpanded',
  'leaveToSystemForward','fromAppRightPanelEdge','gestureOverlayActive','countGestureOverlays','isGestureOverlayNode','inGuaranteedCloseStrip',
  'sameNavigationPlace','readNavigationPlace','resolveView','installToastSwipe'];
const __out = {};
for (const __n of __names) { try { const __v = eval(__n); if (__v !== undefined) __out[__n] = __v; } catch {} }
return __out;`)()
  : new Function(`${client.slice(drawerStart, drawerEnd)}\n${client.slice(pureStart, pureEnd)}
return {
  classifyTouch, classifyWheel, scrollableAncestor, detectEnv, shouldArm,
  isActivatingEvent, nextSettingsSection, applySettingsSwipe, installNavigationGestures,
  isIosSafariTab, normalizeGestureFlags, GESTURE_FLAG_KEYS, sidebarShut,
  panelSwipeAction, corePanelAction, readPanelGestureState, executePanelAction, toggleRightExpanded,
  leaveToSystemForward, fromAppRightPanelEdge, gestureOverlayActive, countGestureOverlays, isGestureOverlayNode, inGuaranteedCloseStrip,
  sameNavigationPlace, readNavigationPlace, resolveView, installToastSwipe,
};`)()

const {
  classifyTouch, classifyWheel, scrollableAncestor, detectEnv, shouldArm,
  isActivatingEvent, nextSettingsSection, applySettingsSwipe, installNavigationGestures,
  isIosSafariTab, normalizeGestureFlags, GESTURE_FLAG_KEYS, sidebarShut,
  panelSwipeAction, corePanelAction, readPanelGestureState, executePanelAction, toggleRightExpanded,
  leaveToSystemForward, fromAppRightPanelEdge, gestureOverlayActive, countGestureOverlays, isGestureOverlayNode, inGuaranteedCloseStrip,
  sameNavigationPlace, readNavigationPlace, installToastSwipe,
} = api

const FLAGS = ['edgeSwipe', 'swipeAnywhere', 'rightPanelSwipe', 'trackpadSwipe', 'backInApp', 'settingsSwipe']
if (!usePartialApi) assert.deepEqual(GESTURE_FLAG_KEYS, FLAGS)

if (!MAIN_FAIL) {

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

// The coast used to slide its quiet window forward on every horizontal tick,
// and a vertical run stayed in the sum. Either one ate the next swipe until
// the events stopped. A decaying tail is still one gesture. A series that
// holds level, and a horizontal series straight after a vertical scroll,
// each open the panel with no pause. A vertical series never does.
{
  let state = null
  for (let i = 0; i < 2; i += 1) {
    const result = classifyWheel(state, { deltaX: -50, deltaY: 0, deltaMode: 0, ctrlKey: false, time: i * 16 })
    state = result.state
  }
  assert.equal(state.quietUntil > 0, true, 'the first flick has already fired')
  let coastFired = false
  const coast = [-24, -18, -12, -8, -5, -3]
  for (let i = 0; i < coast.length; i += 1) {
    const result = classifyWheel(state, { deltaX: coast[i], deltaY: 0, deltaMode: 0, ctrlKey: false, time: 40 + i * 16 })
    state = result.state
    coastFired = coastFired || result.fire != null
  }
  assert.equal(coastFired, false, 'a decaying coast is not a second gesture')
  let followed = null
  for (let i = 0; i < 4; i += 1) {
    const result = classifyWheel(state, { deltaX: -40, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 160 + i * 16 })
    state = result.state
    if (result.fire != null) followed = result.fire
  }
  assert.deepEqual(followed, { direction: 'right' }, 'the next swipe fires during the coast, with no pause')
}

// One flick's tail wobbles while it slows down. A pixel of that, or about
// ten percent, is still the same flick: one fire, not a new section per wobble.
function firesOf (samples) {
  let state = null
  let fires = 0
  for (let i = 0; i < samples.length; i += 1) {
    const result = classifyWheel(state, { deltaX: samples[i], deltaY: 0, deltaMode: 0, ctrlKey: false, time: i * 16 })
    state = result.state
    if (result.fire != null) fires += 1
  }
  return fires
}
{
  const pixelCoast = [-30, -28, -29, -26, -27, -24, -25, -22, -23, -20, -21, -18, -19, -16, -17, -14, -15, -12, -13, -10, -11, -8, -9]
  assert.equal(firesOf(pixelCoast), 1, 'a coast that jitters by about a pixel fires once')
}
{
  const envelope = [40, 36, 33, 30, 27, 24, 22, 20, 18, 16, 14, 12]
  const tenPercent = envelope.map((value, i) => -Math.round(value * (i % 2 === 0 ? 0.9 : 1.1)))
  assert.equal(firesOf(tenPercent), 1, 'a coast that jitters by about ten percent fires once')
}

{
  let state = null
  for (let i = 0; i < 10; i += 1) {
    const result = classifyWheel(state, { deltaX: 1, deltaY: 48, deltaMode: 0, ctrlKey: false, time: i * 16 })
    state = result.state
    assert.equal(result.fire, null, 'vertical scrolling is not a swipe')
    assert.equal(result.prevent, false, 'vertical scrolling is not cancelled')
  }
  let opened = null
  for (let i = 0; i < 4; i += 1) {
    const result = classifyWheel(state, { deltaX: -40, deltaY: 1, deltaMode: 0, ctrlKey: false, time: 200 + i * 16 })
    state = result.state
    if (result.fire != null) opened = result.fire
  }
  assert.deepEqual(opened, { direction: 'right' }, 'a swipe immediately after a vertical scroll fires')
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
assert.equal(arm({ type: 'click', isTrusted: true }), true, 'a click is a user action')
assert.equal(arm({ type: 'pointerup', isTrusted: true }, { armed: true }), true, 'a step already recorded does not block the next one')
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

} // MAIN_FAIL: skip pure/table sync tests above

// --- a view the installers can listen on -------------------------------------------

function createStyle () {
  const props = new Map()
  return {
    setProperty (key, value) { props.set(key, value) },
    removeProperty (key) { props.delete(key) },
    getPropertyValue (key) { return props.get(key) ?? '' },
  }
}

function withSeq (state, seq) {
  const base = state != null && typeof state === 'object' ? { ...state } : {}
  if (typeof seq === 'number') base.seq = seq
  return base
}

function createHistory (initial, options = {}) {
  const stack = [{ state: withSeq(initial ?? null, 0) }]
  let index = 0
  let pendingIndex = null
  let seq = 0
  const applyPendingIndex = () => {
    if (pendingIndex == null) return
    index = pendingIndex
    pendingIndex = null
  }
  const history = {
    get state () { return stack[index].state },
    get length () { return stack.length },
    get index () { return index },
    pushes: 0,
    replaces: 0,
    lastHref: undefined,
    popstateAsync: false,
    pushState (state, _title, href) {
      history.pushes += 1
      history.lastHref = href
      seq += 1
      index += 1
      stack.length = index + 1
      stack[index] = { state: withSeq(state, seq) }
    },
    replaceState (state, _title, href) {
      history.replaces += 1
      history.lastHref = href
      const incomingSeq = state != null && typeof state === 'object' && typeof state.seq === 'number' ? state.seq : null
      if (incomingSeq != null && incomingSeq === seq) {
        stack[index] = { state: withSeq(state, seq) }
        return
      }
      seq += 1
      stack[index] = { state: withSeq(state, seq) }
    },
    back () {
      history.backCalls.push(index)
      if (index <= 0) return { exited: true }
      if (options.deferGoIndex === true) {
        pendingIndex = index - 1
        return { exited: false, state: stack[index].state }
      }
      index -= 1
      return { exited: false, state: stack[index].state }
    },
    forward () {
      history.forwardCalls.push(index)
      if (index >= stack.length - 1) return { exited: false, state: stack[index].state }
      index += 1
      return { exited: false, state: stack[index].state }
    },
    go (delta) {
      history.goCalls.push(delta)
      if (typeof history.swallowHook === 'function') history.swallowHook(delta)
      const next = index + Number(delta)
      if (next < 0 || next >= stack.length) return { ok: false }
      if (options.deferGoIndex === true) {
        pendingIndex = next
        return { ok: true, state: stack[index].state }
      }
      index = next
      return { ok: true, state: stack[index].state }
    },
    commitGoIndex: applyPendingIndex,
    deferGoIndex: options.deferGoIndex === true,
    goCalls: [],
    backCalls: [],
    forwardCalls: [],
    places () {
      return stack.map((entry) => ({
        ma: entry.state?.ma,
        session: entry.state?.place?.session ?? null,
        rightbar: entry.state?.place?.rightbar ?? null,
        seq: entry.state?.seq,
      }))
    },
  }
  Object.defineProperty(history, 'index', { get () { return index } })
  history.realisticPopstate = options.realisticPopstate === true
  return history
}

/** Each go/back/forward that moves the history index delivers popstate like a browser. */
function enableRealisticPopstate (host) {
  const h = host.history
  if (h._realisticPopstate) return
  h._realisticPopstate = true
  for (const m of ['go', 'back', 'forward']) {
    const orig = h[m].bind(h)
    h[m] = (...args) => {
      const before = h.index
      const r = orig(...args)
      if (h.index !== before) {
        setTimeout(() => {
          host.dispatch('popstate', { type: 'popstate', state: h.state })
        }, 0)
      }
      return r
    }
  }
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
  const history = options.history ?? createHistory(options.initialState, {
    deferGoIndex: options.deferGoIndex === true,
    realisticPopstate: options.realisticPopstate === true,
  })
  if (options.popstateAsync === true) history.popstateAsync = true
  const mutationObservers = []
  class FakeMutationObserver {
    constructor (fn) { this.fn = fn; this.records = [] }
    observe (target, _opts) { mutationObservers.push({ observer: this, target }); if (typeof options.onObserve === 'function') options.onObserve(this, target) }
    disconnect () {
      const index = mutationObservers.findIndex((row) => row.observer === this)
      if (index !== -1) mutationObservers.splice(index, 1)
    }
    takeRecords () { const out = this.records; this.records = []; return out }
    /** @param {Array<object>} records */
    deliver (records) {
      this.records = records
      this.fn(records, this)
    }
  }
  const document = {
    documentElement: { style: createStyle(), nodeName: 'HTML' },
    body: { style: createStyle(), nodeName: 'BODY' },
    events: [],
    querySelector (sel) {
      if (typeof options.query === 'function') {
        const found = options.query(sel)
        if (found !== undefined) return found
      }
      return null
    },
    querySelectorAll (sel) {
      if (typeof options.queryAll === 'function') return options.queryAll(sel)
      return []
    },
    dispatchEvent (event) { document.events.push(event); return true },
  }
  const window = {
    addEventListener,
    removeEventListener,
    innerWidth: options.width ?? 390,
    document,
    history,
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame (fn) {
      queueMicrotask(fn)
      return 1
    },
  }
  if (options.reactRoot != null) window.__reactRoot = options.reactRoot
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
    mutationObservers,
    /** Deliver DOM mutation records to every observer watching `target`. */
    mutate (target, records) {
      for (const row of mutationObservers) {
        if (row.target === target || row.target === document.documentElement) row.observer.deliver(records)
      }
    },
    dispatch (type, event, dispatchOpts = {}) {
      const capture = entries.filter((entry) => entry.type === type && captureOf(entry.options))
      const bubble = entries.filter((entry) => entry.type === type && !captureOf(entry.options))
      for (const entry of capture) entry.fn(event)
      const root = window.__reactRoot
      if (root != null && typeof root.onEvent === 'function') {
      const phased = {
        ...event,
        propagationStopped: false,
        stopPropagation () { this.propagationStopped = true },
        stopImmediatePropagation () { this.propagationStopped = true },
      }
      root.onEvent(type, phased)
      if (phased.propagationStopped === true && dispatchOpts.honorReactRoot !== false) return
      }
      if (dispatchOpts.skipBubble === true) return
      for (const entry of bubble) entry.fn(event)
    },
    dispatchPopstate: null,
  }
  host.dispatchPopstate = async (event) => {
    const fire = () => host.dispatch('popstate', event)
    if (history.popstateAsync === true) queueMicrotask(fire)
    else fire()
    if (history.popstateAsync === true) {
      await new Promise((resolve) => queueMicrotask(resolve))
    }
  }
  if (options.realisticPopstate === true) enableRealisticPopstate(host)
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
  // Opening the session panel stays on unless a test turns that switch off
  // itself. The other flags still mean "only this listener".
  return Object.fromEntries(FLAGS.map((name) => [name, name === key || name === 'rightPanelSwipe']))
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
    if (sel === '.bt-leftcol:not([data-leaving])') {
      const bot = options.bot
      if (bot == null || bot.leaving === true) return null
      return bot
    }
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

if (!SKIP_INLINE) {

// Every flag that owns a listener, on its own, adds listeners and removes
// all of them — including the overscroll style the trackpad flag sets —
// when it is turned off. rightPanelSwipe does not listen: it only refuses
// to open the session panel from a left swipe the other flags already handle.
for (const key of FLAGS) {
  if (key === 'rightPanelSwipe') continue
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

// DS Bot leaves the shell sidebar collapsed and draws .bt-leftcol itself.
// While that column is on screen the menu is open: a left swipe closes it,
// and the right swipe that opened it does not also close it.
{
  const bot = {
    mode: 'rail',
    leaving: false,
    getAttribute (name) { return name === 'data-left' ? this.mode : null },
  }
  const frame = makeShell({ collapsed: true, drawer: true, bot })
  const log = []
  const host = createHost({ query: (sel) => frame.query(sel) })
  assert.equal(sidebarShut(host.document), false, 'a Bot rail is open while the shell sidebar stays collapsed')
  bot.mode = 'open'
  assert.equal(sidebarShut(host.document), false, 'an open Bot column is open')
  bot.mode = 'drawer'
  assert.equal(sidebarShut(host.document), false, 'a Bot drawer is open')
  bot.leaving = true
  assert.equal(sidebarShut(host.document), true, 'a column on its way out is not the open menu')
  bot.leaving = false
  bot.mode = 'rail'
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(200, 40))
  host.dispatch('touchmove', touch(280, 42))
  assert.deepEqual(log, [], 'a right swipe does not close the Bot menu')
  host.dispatch('touchstart', touch(200, 40))
  host.dispatch('touchmove', touch(120, 42))
  assert.deepEqual(log, ['toggle'], 'a left swipe closes the Bot menu')
  handle.stop()
}

// Inbox and New chat are modal dialogs over the conversation. The bot list
// still opens and closes. A message field on New chat keeps the gesture.
{
  const surface = (className, role) => ({
    className,
    parent: null,
    isConnected: true,
    getAttribute (name) {
      if (name === 'class') return className
      if (name === 'role') return role
      if (name === 'aria-modal') return role === 'dialog' ? 'true' : null
      return null
    },
  })
  const inbox = surface('bt-ib-page', 'dialog')
  const created = surface('bt-newchat', 'dialog')
  const plus = surface('bt-menu bt-menu-up bt-plus-menu', 'menu')
  const field = { tag: 'textarea', parent: created }
  for (const [name, target, open] of [
    ['Inbox', inbox, true],
    ['New chat', created, true],
    ['the + menu', plus, true],
  ]) {
    const frame = makeShell({ collapsed: !open, drawer: true })
    const log = []
    const host = createHost({
      query: (sel) => frame.query(sel),
      queryAll: () => [target],
    })
    bind(host)
    const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
    host.dispatch('touchstart', touch(200, 40, target))
    host.dispatch('touchmove', touch(open ? 120 : 280, 42, target))
    assert.deepEqual(log, ['toggle'], `${name} does not block the bot list swipe`)
    handle.stop()
  }
  const frame = makeShell({ collapsed: true, drawer: true })
  const log = []
  const host = createHost({ query: (sel) => frame.query(sel) })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(200, 40, field))
  host.dispatch('touchmove', touch(280, 42, field))
  assert.deepEqual(log, [], 'the New chat message field keeps the swipe')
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
  assert.deepEqual(log, [], 'iOS Safari tab inset [24,52) leaves the gesture to the system strip')
  host.dispatch('touchstart', touch(52, 40))
  host.dispatch('touchmove', touch(132, 42))
  assert.deepEqual(log, ['toggle'], 'past iOS inset the swipe opens the drawer')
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
  assert.deepEqual(log, ['toggle'], 'test 5 M5 a sideways code block does not open the sidebar')
  assert.deepEqual(prevented, [520, 600], 'and its scroll is not cancelled')
  handle.stop()
  assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), '')
}

// A swipe straight after a vertical scroll, and straight after the previous
// flick's coast, opens the shut sidebar. The scroll itself does not.
{
  const frame = makeShell({ collapsed: true, drawer: false })
  const prevented = []
  const log = []
  const host = createHost({
    width: 1200,
    coarse: false,
    query: (sel) => frame.query(sel),
  })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('trackpadSwipe'), host)
  const wheel = (partial) => {
    host.dispatch('wheel', {
      deltaX: partial.deltaX,
      deltaY: partial.deltaY ?? 0,
      deltaMode: 0,
      ctrlKey: false,
      timeStamp: partial.time,
      target: null,
      preventDefault () { prevented.push(partial.time) },
    })
  }
  for (let i = 0; i < 8; i += 1) wheel({ deltaX: 1, deltaY: 50, time: i * 16 })
  assert.deepEqual(log, [], 'ordinary vertical scrolling does not open the sidebar')
  assert.deepEqual(prevented, [], 'and it is not cancelled')
  for (let i = 0; i < 3; i += 1) wheel({ deltaX: -45, deltaY: 1, time: 140 + i * 16 })
  assert.deepEqual(log, ['toggle'], 'a swipe immediately after that scroll opens the sidebar')
  log.length = 0
  for (const [deltaX, time] of [[-20, 220], [-14, 236], [-8, 252], [-4, 268]]) {
    wheel({ deltaX, deltaY: 0, time })
  }
  assert.deepEqual(log, [], 'the coast of that swipe does not open it again')
  for (let i = 0; i < 4; i += 1) wheel({ deltaX: -40, deltaY: 0, time: 284 + i * 16 })
  assert.deepEqual(log, ['toggle'], 'the next swipe opens it again with no pause')
  handle.stop()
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

} // MAIN_FAIL: helpers below must stay outside the sync harness

// Back walks the screens the user actually visited, newest first, and leaves
// only from the first one. Closing the panel is a screen of its own.
function goBack (host) {
  const step = host.history.back()
  if (step.exited !== true && !host.history._realisticPopstate) {
    host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  }
  return step
}

function navigationHost (options = {}) {
  const log = []
  const frame = makeShell({
    collapsed: options.collapsed !== false,
    drawer: options.drawer !== false,
  })
  const world = { session: null, panelId: null, settings: false }
  const buttons = options.buttons ?? []
  const dialog = {
    clicks: 0,
    querySelector: (sel) => (sel === 'nav' ? { querySelectorAll: (q) => (q === 'button[type="button"]' ? buttons : []) } : null),
    querySelectorAll: () => [],
    click () { this.clicks += 1; world.settings = false },
  }
  const host = createHost({
    history: options.history ?? createHistory(),
    realisticPopstate: options.realisticPopstate === true,
    width: options.width ?? 390,
    coarse: options.coarse,
    displayMode: options.displayMode,
    userAgent: options.userAgent,
    userActivation: options.userActivation === undefined ? { isActive: true } : options.userActivation,
    query (sel) {
      const text = String(sel)
      if (text.includes('settings')) return world.settings ? dialog : null
      return frame.query(sel)
    },
  })
  const ctx = {
    get (name) {
      if (name === 'layout') {
        return {
          toggleSidebar () {
            const apply = () => {
              log.push('toggle')
              frame.collapsed = !frame.collapsed
            }
            if (options.deferToggle === 'microtask') queueMicrotask(apply)
            else if (options.deferToggle === 'timeout') setTimeout(apply, 0)
            else apply()
          },
          selectPanel (id) {
            log.push(['panel', id])
            world.panelId = id
          },
          panelInfo: {
            getSnapshot: () => ({ activePanelId: world.panelId }),
            subscribe (fn) {
              if (typeof options.onPanel === 'function') return options.onPanel(fn)
              return () => {}
            },
          },
        }
      }
      if (name === 'sessions') {
        return {
          list: {
            getSnapshot () {
              if (world.session == null) return { byId: {} }
              return { byId: { [world.session]: { id: world.session, retainedBy: { mainView: 1 } } } }
            },
            subscribe (fn) {
              if (typeof options.onSessionList === 'function') return options.onSessionList(fn)
              return () => {}
            },
          },
        }
      }
      if (name === 'uiWorkspace') {
        return {
          openSession (id) { log.push(['session', id]); world.session = id },
          clearMain () { log.push(['session', null]); world.session = null },
        }
      }
      return undefined
    },
    slots: options.slots ?? { entries () { return [] } },
  }
  return { log, frame, world, host, ctx, dialog, buttons }
}

function act (host, change) {
  if (typeof change === 'function') change()
  host.dispatch('click', { type: 'click', isTrusted: true })
}

function sendWheel (host, partial) {
  host.dispatch('wheel', {
    deltaX: partial.deltaX,
    deltaY: partial.deltaY ?? 0,
    deltaMode: 0,
    ctrlKey: false,
    timeStamp: partial.time,
    target: null,
    isTrusted: partial.trusted !== false,
    preventDefault () {},
  })
}

function settle () {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/** Fake Date.now and timers for overlay swallow / late popstate (no extra wall-clock waits). */
function installFakeNow (start = 1_000_000) {
  let now = start
  const real = {
    DateNow: Date.now,
    setTimeout: globalThis.setTimeout,
    setInterval: globalThis.setInterval,
    clearTimeout: globalThis.clearTimeout,
    clearInterval: globalThis.clearInterval,
  }
  const timeouts = []
  const intervals = []
  Date.now = () => now
  globalThis.setTimeout = (fn, ms = 0) => {
    const delay = Number(ms)
    if (delay <= 0) {
      queueMicrotask(fn)
      return { fn, kind: 'immediate' }
    }
    const entry = { fn, at: now + delay, kind: 'timeout' }
    timeouts.push(entry)
    return entry
  }
  globalThis.setInterval = (fn, ms = 0) => {
    const entry = { fn, every: Number(ms), next: now + Number(ms), kind: 'interval' }
    intervals.push(entry)
    return entry
  }
  globalThis.clearTimeout = (id) => {
    const idx = timeouts.indexOf(id)
    if (idx >= 0) timeouts.splice(idx, 1)
  }
  globalThis.clearInterval = (id) => {
    const idx = intervals.indexOf(id)
    if (idx >= 0) intervals.splice(idx, 1)
  }
  const flush = () => {
    timeouts.sort((a, b) => a.at - b.at)
    while (timeouts.length > 0 && timeouts[0].at <= now) {
      const entry = timeouts.shift()
      entry.fn()
    }
    for (const entry of intervals) {
      while (entry.next <= now) {
        entry.fn()
        entry.next += entry.every
      }
    }
  }
  return {
    advance (ms) {
      now += ms
      flush()
    },
    now: () => now,
    restore () {
      Date.now = real.DateNow
      globalThis.setTimeout = real.setTimeout
      globalThis.setInterval = real.setInterval
      globalThis.clearTimeout = real.clearTimeout
      globalThis.clearInterval = real.clearInterval
    },
  }
}

if (false) { // legacy step-by-step Back; the live behaviour is test 30

// start → open panel → chat A → open panel → chat B.
// Back: panel → chat A → panel → first screen → leave.
{
  const { log, frame, world, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  assert.equal(host.history.pushes, 0, 'the first screen is labeled in place')
  assert.equal(host.history.state.ma, 'nav')
  act(host, () => { frame.collapsed = false })
  act(host, () => { frame.collapsed = true; world.session = 'A' })
  act(host, () => { frame.collapsed = false })
  act(host, () => { frame.collapsed = true; world.session = 'B' })
  assert.equal(host.history.pushes, 4, 'each screen is one history entry')
  let step = goBack(host)
  assert.equal(step.exited, false)
  assert.deepEqual(log.splice(0), [['session', 'A'], 'toggle'])
  assert.equal(frame.collapsed, false, 'Back from chat B opens the panel')
  assert.equal(world.session, 'A')
  step = goBack(host)
  assert.deepEqual(log.splice(0), ['toggle'])
  assert.equal(frame.collapsed, true, 'Back from that panel returns to chat A')
  assert.equal(world.session, 'A')
  step = goBack(host)
  assert.deepEqual(log.splice(0), [['session', null], 'toggle'])
  assert.equal(frame.collapsed, false, 'Back from chat A opens the panel')
  assert.equal(world.session, null)
  step = goBack(host)
  assert.deepEqual(log.splice(0), ['toggle'])
  assert.equal(frame.collapsed, true, 'Back from that panel is the first screen')
  assert.equal(world.session, null)
  step = goBack(host)
  assert.equal(step.exited, true, 'the next Back leaves the app')
  assert.deepEqual(log, [])
  assert.equal(host.history.pushes, 4, 'Back does not push another entry')
  handle.stop()
}

// Opening and then closing the panel. Closing is a step, so the first Back
// reopens it. Forward returns to the closed panel without a new entry.
{
  const { log, frame, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { frame.collapsed = false })
  act(host, () => { frame.collapsed = true })
  assert.equal(host.history.pushes, 2, 'closing the panel is its own step')
  host.dispatch('click', { type: 'click', isTrusted: true })
  assert.equal(host.history.pushes, 2, 'a click that changes nothing adds no step')
  let step = goBack(host)
  assert.equal(step.exited, false)
  assert.deepEqual(log.splice(0), ['toggle'])
  assert.equal(frame.collapsed, false, 'Back reopens the panel')
  host.history.forward()
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  assert.deepEqual(log.splice(0), ['toggle'])
  assert.equal(frame.collapsed, true, 'Forward closes the panel again')
  assert.equal(host.history.pushes, 2, 'Forward does not push')
  goBack(host)
  goBack(host)
  assert.equal(frame.collapsed, true, 'Back from the reopened panel is the first screen')
  step = goBack(host)
  assert.equal(step.exited, true, 'the next Back leaves the app')
  handle.stop()
}

// Settings sections, including one the swipe skips. Back walks the real
// sections and then closes Settings.
{
  const rows = [
    { id: 'mobile-access', order: 30 },
    { id: 'plugins', order: 15 },
    { id: 'general', order: 0 },
    { id: 'models', order: 10 },
  ]
  const order = ['general', 'models', 'plugins', 'mobile-access']
  const buttons = order.map((id) => ({
    id,
    clicks: 0,
    current: id === 'general' ? 'true' : null,
    getAttribute (name) {
      if (name === 'aria-current') return this.current
      if (name === 'type') return 'button'
      return null
    },
    click () {
      for (const button of buttons) button.current = button === this ? 'true' : null
      this.clicks += 1
    },
  }))
  const { log, world, host, ctx, dialog } = navigationHost({
    buttons,
    slots: {
      entries (name) {
        if (name !== 'settings.section') return []
        return rows.map((row) => ({ options: { id: row.id, order: row.order } }))
      },
    },
  })
  bind(host)
  const handle = installNavigationGestures(ctx, {
    edgeSwipe: false, swipeAnywhere: false, trackpadSwipe: false, backInApp: true, settingsSwipe: true,
  }, host)
  act(host, () => { world.settings = true })
  assert.equal(host.history.state.place.settings, 'general')
  const swipeLeft = (y) => {
    host.dispatch('touchstart', touch(220, y))
    host.dispatch('touchmove', touch(80, y + 2))
    host.dispatch('touchend', { type: 'touchend', isTrusted: true, touches: [] })
  }
  swipeLeft(80)
  assert.equal(buttons[1].clicks, 1, 'the first swipe lands on Models')
  assert.equal(buttons[2].clicks, 0, 'and does not open Plugins')
  swipeLeft(120)
  assert.equal(buttons[3].clicks, 1, 'the next swipe reaches the section after Plugins')
  assert.equal(host.history.pushes, 3, 'opening Settings and each section are steps')
  let step = goBack(host)
  assert.equal(step.exited, false)
  assert.equal(buttons[1].clicks, 2, 'Back returns to Models')
  assert.equal(buttons[2].clicks, 0, 'Back does not open Plugins either')
  step = goBack(host)
  assert.equal(buttons[0].clicks, 1, 'Back returns to General')
  step = goBack(host)
  assert.equal(dialog.clicks, 1, 'Back from the first section closes Settings')
  assert.equal(world.settings, false)
  assert.deepEqual(log, [], 'closing Settings does not toggle the panel')
  step = goBack(host)
  assert.equal(step.exited, true, 'the next Back leaves the app')
  assert.equal(host.history.pushes, 3, 'those Backs do not push')
  handle.stop()
}

// Another panel is a step. Back returns to the conversation.
{
  const { log, world, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.panelId = 'plugins' })
  const step = goBack(host)
  assert.equal(step.exited, false)
  assert.deepEqual(log, [['panel', null]], 'Back from another panel returns to the conversation')
  assert.equal(world.panelId, null)
  handle.stop()
}

// A wide installed app keeps Back, but only for steps the user took.
{
  const { log, frame, host, ctx } = navigationHost({
    width: 1200,
    coarse: false,
    drawer: false,
    displayMode: 'standalone',
    userAgent: 'Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
  })
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  assert.equal(sidebarShut(host.document), true)
  let step = goBack(host)
  assert.equal(step.exited, true, 'Back on the first screen leaves')
  assert.deepEqual(log, [], 'it does not open a sidebar the user did not open')
  act(host, () => { frame.collapsed = false })
  step = goBack(host)
  assert.deepEqual(log.splice(0), ['toggle'])
  assert.equal(frame.collapsed, true, 'Back closes the sidebar the user opened')
  step = goBack(host)
  assert.equal(step.exited, true)
  handle.stop()
}
{
  const { frame, world, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  const history = host.history
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 0, 'a pointerup that changes nothing adds no step')
  frame.collapsed = false
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: false })
  assert.equal(history.pushes, 0, 'an untrusted pointerup does not record a step')
  world.session = 'A'
  host.dispatch('keydown', { type: 'keydown', key: 'Escape', isTrusted: true })
  assert.equal(history.pushes, 0, 'a trusted Escape does not record a step')
  frame.collapsed = true
  host.dispatch('pointerdown', { type: 'pointerdown', pointerType: 'touch', isTrusted: true })
  assert.equal(history.pushes, 0, 'a touch pointerdown does not record a step')
  frame.collapsed = false
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 1, 'a trusted pointerup that changes the place records exactly one step')
  assert.equal(history.state.ma, 'nav', 'the first screen keeps the current URL entry')
  handle.stop()
}

{
  const { frame, host, ctx } = navigationHost({ userActivation: { isActive: false } })
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { frame.collapsed = false })
  assert.equal(host.history.pushes, 0, 'an idle user activation does not record a step')
  handle.stop()
}

// A recorded step stays on the page the user is looking at.
{
  const { frame, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  const before = host.history.pushes
  act(host, () => { frame.collapsed = false })
  assert.equal(host.history.pushes, before + 1)
  assert.equal(host.history.lastHref, 'https://example.test/app?x=1', 'the trap keeps the current URL')
  handle.stop()
}

// No userActivation object at all. A trusted event that really changes the
// screen is still a step; the missing API is not a refusal.
{
  const { frame, host, ctx } = navigationHost({ userActivation: null })
  bind(host)
  assert.equal(host.navigator.userActivation, null)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  const before = host.history.pushes
  act(host, () => { frame.collapsed = false })
  assert.equal(host.history.pushes, before + 1, 'a real screen change is recorded when there is no userActivation API')
  assert.equal(host.history.state.ma, 'nav')
  handle.stop()
}

// A store that publishes after Back, still inside the moment of the tap that
// came before it, must not push. That push would drop the Forward entries.
{
  let notify = null
  const { frame, world, host, ctx } = navigationHost({
    onSessionList (fn) { notify = fn; return () => {} },
  })
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { frame.collapsed = false })
  act(host, () => { frame.collapsed = true; world.session = 'A' })
  const step = goBack(host)
  assert.equal(step.exited, false)
  assert.equal(world.session, null)
  const pushes = host.history.pushes
  world.session = 'Z'
  frame.collapsed = true
  notify()
  assert.equal(host.history.pushes, pushes, 'an async store update after Back does not add a step')
  host.history.forward()
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  assert.equal(world.session, 'A', 'Forward after that update still reaches the chat')
  handle.stop()
}

{
  const history = createHistory({ ma: 'trap' })
  const { host, ctx } = navigationHost({ history })
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  host.dispatch('pointerup', { type: 'pointerup', isTrusted: true })
  assert.equal(history.pushes, 0, 'a pointerup that changes nothing adds no step')
  assert.equal(history.replaces, 1)
  assert.equal(history.state.ma, 'nav', 'a page that loaded on the old trap is relabeled with the live screen')
  handle.stop()
}


// A trackpad gesture is the action. Three section swipes are three steps,
// walked backwards, and the next Back closes Settings. A vertical scroll
// and the coast after a flick are not gestures, so they add nothing.
{
  const order = ['general', 'models', 'agent', 'mobile-access']
  const rows = order.map((id, index) => ({ id, order: index * 10 }))
  const buttons = order.map((id) => ({
    id,
    clicks: 0,
    current: id === 'general' ? 'true' : null,
    getAttribute (name) {
      if (name === 'aria-current') return this.current
      if (name === 'type') return 'button'
      return null
    },
    click () {
      for (const button of buttons) button.current = button === this ? 'true' : null
      this.clicks += 1
    },
  }))
  const { host, ctx, dialog, world } = navigationHost({
    buttons,
    slots: {
      entries (name) {
        if (name !== 'settings.section') return []
        return rows.map((row) => ({ options: { id: row.id, order: row.order } }))
      },
    },
  })
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  const wheel = (partial) => {
    host.dispatch('wheel', {
      deltaX: partial.deltaX,
      deltaY: partial.deltaY ?? 0,
      deltaMode: 0,
      ctrlKey: false,
      timeStamp: partial.time,
      target: null,
      isTrusted: true,
      preventDefault () {},
    })
  }
  act(host, () => { world.settings = true })
  const opened = host.history.pushes
  assert.equal(host.history.state.place.settings, 'general')
  for (let i = 0; i < 8; i += 1) wheel({ deltaX: 1, deltaY: 50, time: i * 16 })
  assert.equal(host.history.pushes, opened, 'a vertical scroll does not record a settings step')
  assert.equal(buttons[1].clicks, 0)
  const swipeSection = (time) => {
    wheel({ deltaX: 45, deltaY: 0, time })
    wheel({ deltaX: 45, deltaY: 0, time: time + 16 })
  }
  swipeSection(400)
  assert.equal(buttons[1].clicks, 1, 'the first trackpad gesture reaches Models')
  assert.equal(host.history.pushes, opened + 1, 'a trackpad gesture that changes the section records one step')
  for (const [deltaX, time] of [[20, 440], [14, 456], [8, 472], [4, 488]]) wheel({ deltaX, deltaY: 0, time })
  assert.equal(host.history.pushes, opened + 1, 'the inertia tail does not record a step')
  assert.equal(buttons[2].clicks, 0, 'the inertia tail does not change the section')
  swipeSection(900)
  swipeSection(1400)
  assert.equal(buttons[2].clicks, 1)
  assert.equal(buttons[3].clicks, 1, 'three trackpad gestures reach three later sections')
  assert.equal(host.history.pushes, opened + 3, 'each section the gesture reaches is one step')
  let step = goBack(host)
  assert.equal(step.exited, false)
  assert.equal(buttons[2].clicks, 2, 'Back from the last section returns to the one before it')
  step = goBack(host)
  assert.equal(buttons[1].clicks, 2, 'Back returns to Models')
  step = goBack(host)
  assert.equal(buttons[0].clicks, 1, 'Back returns to General')
  step = goBack(host)
  assert.equal(dialog.clicks, 1, 'the next Back closes Settings')
  assert.equal(world.settings, false)
  assert.equal(host.history.pushes, opened + 3, 'those Backs do not push')
  handle.stop()
}

// Opening the panel with the trackpad is a step. Back closes it.
{
  const { log, frame, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  const wheel = (partial) => {
    host.dispatch('wheel', {
      deltaX: partial.deltaX,
      deltaY: partial.deltaY ?? 0,
      deltaMode: 0,
      ctrlKey: false,
      timeStamp: partial.time,
      target: null,
      isTrusted: true,
      preventDefault () {},
    })
  }
  for (let i = 0; i < 6; i += 1) wheel({ deltaX: 1, deltaY: 40, time: i * 16 })
  assert.equal(host.history.pushes, 0, 'a vertical scroll does not record a step')
  assert.equal(frame.collapsed, true)
  wheel({ deltaX: -45, deltaY: 0, time: 400 })
  wheel({ deltaX: -45, deltaY: 0, time: 416 })
  assert.deepEqual(log.splice(0), ['toggle'], 'the trackpad swipe opens the panel')
  assert.equal(frame.collapsed, false)
  assert.equal(host.history.pushes, 1, 'a trackpad swipe that opens the panel records one step')
  for (const [deltaX, time] of [[-20, 440], [-14, 456], [-8, 472], [-4, 488]]) wheel({ deltaX, deltaY: 0, time })
  assert.equal(host.history.pushes, 1, 'the inertia tail after opening the panel does not record a step')
  assert.equal(frame.collapsed, false)
  const step = goBack(host)
  assert.equal(step.exited, false)
  assert.deepEqual(log.splice(0), ['toggle'])
  assert.equal(frame.collapsed, true, 'Back closes the panel a swipe opened')
  handle.stop()
}

function macInstalled (extra = {}) {
  return {
    width: 1200,
    coarse: false,
    drawer: false,
    displayMode: 'standalone',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15',
    ...extra,
  }
}

function sectionSet (order, activeId, schedule) {
  const buttons = order.map((id) => ({
    id,
    clicks: 0,
    current: id === activeId ? 'true' : null,
    getAttribute (name) {
      if (name === 'aria-current') return this.current
      if (name === 'type') return 'button'
      return null
    },
    click () {
      const apply = () => {
        for (const button of buttons) button.current = button === this ? 'true' : null
        this.clicks += 1
      }
      if (typeof schedule === 'function') schedule(apply)
      else apply()
    },
  }))
  const rows = order.map((id, index) => ({ id, order: index * 10 }))
  const slots = {
    entries (name) {
      if (name !== 'settings.section') return []
      return rows.map((row) => ({ options: { id: row.id, order: row.order } }))
    },
  }
  return { buttons, slots }
}

// r4: a trackpad gesture does not need a recent click. userActivation.isActive
// is already false, which is where a wheel sits a few seconds after the last tap.
{
  const order = ['general', 'models', 'agent', 'mobile-access']
  const { buttons, slots } = sectionSet(order, 'general')
  const { host, ctx, dialog, world } = navigationHost({ ...macInstalled(), buttons, slots })
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  act(host, () => { world.settings = true })
  const opened = host.history.pushes
  assert.equal(host.history.state.place.settings, 'general')
  host.navigator.userActivation.isActive = false
  const swipeSection = (time) => {
    sendWheel(host, { deltaX: 45, deltaY: 0, time, trusted: true })
    sendWheel(host, { deltaX: 45, deltaY: 0, time: time + 16, trusted: true })
  }
  swipeSection(400)
  assert.equal(buttons[1].clicks, 1, 'the idle trackpad gesture still reaches Models')
  assert.equal(host.history.pushes, opened + 1, 'a trackpad section swipe records a step while user activation is idle')
  swipeSection(900)
  swipeSection(1400)
  assert.equal(host.history.pushes, opened + 3, 'three idle trackpad swipes record three section steps')
  let step = goBack(host)
  assert.equal(step.exited, false)
  assert.equal(buttons[2].clicks, 2, 'Back from the last idle swipe returns to the section before it')
  step = goBack(host)
  assert.equal(buttons[1].clicks, 2, 'Back returns through the idle swipes to Models')
  step = goBack(host)
  assert.equal(buttons[0].clicks, 1, 'Back returns through the idle swipes to General')
  step = goBack(host)
  assert.equal(dialog.clicks, 1, 'the next Back closes Settings after the idle swipes')
  assert.equal(world.settings, false)
  handle.stop()
}

// r4: opening the panel with the trackpad, with no recent click.
{
  const { log, frame, host, ctx } = navigationHost(macInstalled({ userActivation: { isActive: false } }))
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  sendWheel(host, { deltaX: -45, deltaY: 0, time: 400, trusted: true })
  sendWheel(host, { deltaX: -45, deltaY: 0, time: 416, trusted: true })
  assert.equal(frame.collapsed, false, 'the idle trackpad swipe opens the panel')
  assert.equal(host.history.pushes, 1, 'a trackpad swipe records the open panel while user activation is idle')
  const step = goBack(host)
  assert.equal(step.exited, false)
  assert.deepEqual(log.splice(0), ['toggle', 'toggle'])
  assert.equal(frame.collapsed, true, 'Back closes the panel a swipe opened while user activation was idle')
  handle.stop()
}

// r4: a scripted wheel or touch is not a user action, even when the screen changes.
{
  const order = ['general', 'models', 'agent']
  const { buttons, slots } = sectionSet(order, 'general')
  const { host, ctx, world } = navigationHost({ buttons, slots })
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  act(host, () => { world.settings = true })
  const opened = host.history.pushes
  sendWheel(host, { deltaX: 45, deltaY: 0, time: 400, trusted: false })
  sendWheel(host, { deltaX: 45, deltaY: 0, time: 416, trusted: false })
  assert.equal(buttons[1].clicks, 1, 'the untrusted trackpad gesture still reaches the next section')
  assert.equal(host.history.pushes, opened, 'an untrusted trackpad gesture does not record a step')
  handle.stop()
}

{
  const { log, frame, host, ctx } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  const down = touch(80, 40)
  down.isTrusted = false
  const move = touch(200, 42)
  move.isTrusted = false
  host.dispatch('touchstart', down)
  host.dispatch('touchmove', move)
  host.dispatch('touchend', { type: 'touchend', isTrusted: false, touches: [] })
  assert.deepEqual(log, ['toggle'], 'the untrusted touch still opens the panel')
  assert.equal(frame.collapsed, false)
  assert.equal(host.history.pushes, 0, 'an untrusted touch gesture does not record a step')
  handle.stop()
}

// r4: the shell paints the new section after the handler, in a microtask.
{
  const order = ['general', 'models', 'agent']
  const { buttons, slots } = sectionSet(order, 'general', (apply) => queueMicrotask(apply))
  const { host, ctx, world } = navigationHost({ buttons, slots })
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  act(host, () => { world.settings = true })
  const opened = host.history.pushes
  sendWheel(host, { deltaX: 45, deltaY: 0, time: 400, trusted: true })
  sendWheel(host, { deltaX: 45, deltaY: 0, time: 416, trusted: true })
  await settle()
  assert.equal(buttons[1].clicks, 1, 'the section click lands after the gesture')
  assert.equal(host.history.pushes, opened + 1, 'a section painted after the gesture records one step')
  assert.equal(host.history.state.place.settings, 'models', 'the recorded step is the section painted after the gesture')
  queueMicrotask(() => { buttons[1].current = 'true' })
  await settle()
  assert.equal(host.history.pushes, opened + 1, 'a second paint of the same section does not record another step')
  handle.stop()
}

// r4: the shell paints the open panel after the handler, on a timer.
{
  const { frame, host, ctx } = navigationHost({ deferToggle: 'timeout' })
  bind(host)
  const handle = installNavigationGestures(ctx, undefined, host)
  sendWheel(host, { deltaX: -45, deltaY: 0, time: 400, trusted: true })
  sendWheel(host, { deltaX: -45, deltaY: 0, time: 416, trusted: true })
  assert.equal(frame.collapsed, true, 'the panel is still shut inside the gesture')
  assert.equal(host.history.pushes, 0, 'the gesture does not record the panel before it paints')
  await settle()
  assert.equal(frame.collapsed, false)
  assert.equal(host.history.pushes, 1, 'a panel painted after the swipe records one step')
  setTimeout(() => { frame.collapsed = false }, 0)
  await settle()
  assert.equal(host.history.pushes, 1, 'a second paint of the open panel does not record another step')
  handle.stop()
}

} // end legacy step-by-step Back
if (!SKIP_INLINE) {

{
  const normalized = normalizeGestureFlags(undefined)
  assert.deepEqual(normalized, {
    edgeSwipe: true, swipeAnywhere: true, rightPanelSwipe: true, trackpadSwipe: true, backInApp: true, settingsSwipe: true,
  })
  assert.equal(normalizeGestureFlags({ rightPanelSwipe: false }).rightPanelSwipe, false)
  assert.equal(normalizeGestureFlags({ edgeSwipe: false }).rightPanelSwipe, true)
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

} // MAIN_FAIL: skip legacy harness before §7.3

// --- Plan §7.3 tests 1–26 -------------------------------------------------------

function test01_panelSwipeAction_tables () {
  const coreTable = [
    [true, 'open', 'open', true, 'left', 'closeL'], [true, 'open', 'open', true, 'right', null],
    [true, 'open', 'open', false, 'left', 'closeL'], [true, 'open', 'open', false, 'right', null],
    [true, 'open', 'shut', true, 'left', 'closeL'], [true, 'open', 'shut', true, 'right', null],
    [true, 'open', 'shut', false, 'left', 'closeL'], [true, 'open', 'shut', false, 'right', null],
    [true, 'open', 'none', true, 'left', 'closeL'], [true, 'open', 'none', true, 'right', null],
    [true, 'open', 'none', false, 'left', 'closeL'], [true, 'open', 'none', false, 'right', null],
    [true, 'shut', 'open', true, 'left', null], [true, 'shut', 'open', true, 'right', 'closeR'],
    [true, 'shut', 'open', false, 'left', null], [true, 'shut', 'open', false, 'right', 'closeR'],
    [true, 'shut', 'shut', true, 'left', 'openR'], [true, 'shut', 'shut', true, 'right', 'openL'],
    [true, 'shut', 'shut', false, 'left', null], [true, 'shut', 'shut', false, 'right', 'openL'],
    [true, 'shut', 'none', true, 'left', null], [true, 'shut', 'none', true, 'right', 'openL'],
    [true, 'shut', 'none', false, 'left', null], [true, 'shut', 'none', false, 'right', 'openL'],
    [true, 'unknown', 'open', true, 'left', null], [true, 'unknown', 'open', true, 'right', null],
    [true, 'unknown', 'open', false, 'left', null], [true, 'unknown', 'open', false, 'right', null],
    [true, 'unknown', 'shut', true, 'left', null], [true, 'unknown', 'shut', true, 'right', null],
    [true, 'unknown', 'shut', false, 'left', null], [true, 'unknown', 'shut', false, 'right', null],
    [true, 'unknown', 'none', true, 'left', null], [true, 'unknown', 'none', true, 'right', null],
    [true, 'unknown', 'none', false, 'left', null], [true, 'unknown', 'none', false, 'right', null],
    [false, 'open', 'open', true, 'left', 'closeL'], [false, 'open', 'open', true, 'right', 'closeR'],
    [false, 'open', 'open', false, 'left', 'closeL'], [false, 'open', 'open', false, 'right', 'closeR'],
    [false, 'open', 'shut', true, 'left', 'openR'], [false, 'open', 'shut', true, 'right', null],
    [false, 'open', 'shut', false, 'left', 'closeL'], [false, 'open', 'shut', false, 'right', null],
    [false, 'open', 'none', true, 'left', 'openR'], [false, 'open', 'none', true, 'right', null],
    [false, 'open', 'none', false, 'left', 'closeL'], [false, 'open', 'none', false, 'right', null],
    [false, 'shut', 'open', true, 'left', null], [false, 'shut', 'open', true, 'right', 'closeR'],
    [false, 'shut', 'open', false, 'left', null], [false, 'shut', 'open', false, 'right', 'closeR'],
    [false, 'shut', 'shut', true, 'left', 'openR'], [false, 'shut', 'shut', true, 'right', 'openL'],
    [false, 'shut', 'shut', false, 'left', null], [false, 'shut', 'shut', false, 'right', 'openL'],
    [false, 'shut', 'none', true, 'left', 'openR'], [false, 'shut', 'none', true, 'right', 'openL'],
    [false, 'shut', 'none', false, 'left', null], [false, 'shut', 'none', false, 'right', 'openL'],
    [false, 'unknown', 'open', true, 'left', null], [false, 'unknown', 'open', true, 'right', 'closeR'],
    [false, 'unknown', 'open', false, 'left', null], [false, 'unknown', 'open', false, 'right', 'closeR'],
    [false, 'unknown', 'shut', true, 'left', 'openR'], [false, 'unknown', 'shut', true, 'right', null],
    [false, 'unknown', 'shut', false, 'left', null], [false, 'unknown', 'shut', false, 'right', null],
    [false, 'unknown', 'none', true, 'left', 'openR'], [false, 'unknown', 'none', true, 'right', null],
    [false, 'unknown', 'none', false, 'left', null], [false, 'unknown', 'none', false, 'right', null],
  ]
  for (const [narrow, L, R, session, dir, want] of coreTable) {
    const got = corePanelAction(narrow, L, R, session, dir)
    assert.equal(got, want, `test 1 §3.1 core ${narrow ? 'narrow' : 'wide'} L=${L} R=${R} s=${session} ${dir}`)
  }
  assert.equal(corePanelAction(true, 'open', 'open', true, 'right'), null, 'test 1 §3.1 M2 narrow both-open swipe right')
  const iosTab = {
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
    pointerCoarse: true,
    width: 390,
  }
  const iosWide = { ...iosTab, width: 1200 }
  const edgeCases = [
    [{ narrow: false, L: 'open', R: 'open', session: true }, { direction: 'left', startX: 600, width: 1200, mode: 'edge' }, 'closeL'],
    [{ narrow: false, L: 'open', R: 'open', session: true }, { direction: 'left', startX: 40, width: 1200, mode: 'edge' }, 'closeL'],
    [{ narrow: false, L: 'shut', R: 'shut', session: true }, { direction: 'right', startX: 10, width: 1200, mode: 'edge' }, 'openL'],
    [{ narrow: false, L: 'shut', R: 'shut', session: true }, { direction: 'left', startX: 1180, width: 1200, mode: 'edge' }, 'openR'],
    [{ narrow: false, L: 'shut', R: 'none', session: true }, { direction: 'left', startX: 1170, width: 1200, mode: 'edge', envFacts: iosWide }, 'openR'],
    [{ narrow: false, L: 'shut', R: 'shut', session: true }, { direction: 'left', startX: 1198, width: 1200, mode: 'edge', envFacts: iosWide }, null],
    [{ narrow: false, L: 'shut', R: 'none', session: true }, { direction: 'left', startX: 1188, width: 1200, mode: 'edge', envFacts: iosWide }, null],
    [{ narrow: false, L: 'shut', R: 'shut', session: true }, { direction: 'right', startX: 380, width: 390, mode: 'edge', envFacts: iosTab }, null],
    [{ narrow: true, L: 'shut', R: 'open', session: true }, { direction: 'right', startX: 200, width: 390, mode: 'anywhere' }, 'closeR'],
    [{ narrow: false, L: 'open', R: 'open', session: true }, { direction: 'right', startX: 1190, width: 1200, mode: 'anywhere', envFacts: iosWide }, null],
    [{ narrow: false, L: 'shut', R: 'shut', session: true }, { direction: 'right', startX: 40, width: 1200, mode: 'anywhere', fromEdge: true, edgeSwipeOff: true }, null],
  ]
  for (const [st, input, want] of edgeCases) {
    const got = panelSwipeAction(st, input)
    assert.equal(got, want, `test 1 §3.1 panel ${JSON.stringify(st)} ${input.mode} ${input.direction}`)
  }
  assert.equal(fromAppRightPanelEdge(iosWide, 1175, 1200), true, 'test 1 K16b app right strip inside inset gap')
  assert.equal(fromAppRightPanelEdge(iosWide, 1188, 1200), false, 'test 1 K16b iOS system-forward inset strip is not app edge')
}
function test02_panelSwipeAction_wideBothOpen () {
  assert.equal(corePanelAction(false, 'open', 'open', true, 'left'), 'closeL', 'test 2 wide 1б')
}
async function test03_touchOpenR_narrow () {
  const frame = makeShell({ collapsed: true, drawer: true })
  let rightOpen = true
  const log = []
  const host = createHost({ width: 390, query: (sel) => frame.query(sel) })
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle'); frame.collapsed = !frame.collapsed } }
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => rightOpen,
          toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
      if (name === 'uiWorkspace') return { openSession () {} }
      return undefined
    },
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(200, 80))
  host.dispatch('touchmove', touch(280, 82))
  assert.deepEqual(log, ['toggleR'], 'test 3')
  log.length = 0
  frame.collapsed = false
  host.dispatch('touchstart', touch(200, 80))
  host.dispatch('touchmove', touch(280, 82))
  assert.deepEqual(log, [], 'test 3 regression: swipe right on open L does not close L')
  handle.stop()
}
if (!SKIP_INLINE) {
{
  const sessionEl = { layoutLeft: 20, getBoundingClientRect: () => ({ left: 20 }), parent: null }
  const doc = { querySelector: (sel) => (sel === '[data-sidebar-right-session]' ? sessionEl : null) }
  const frame = makeShell({ collapsed: false, drawer: true })
  let rightOpen = true
  const log = []
  let rightTarget = sessionEl
  const host = createHost({ width: 390, query: (sel) => frame.query(sel) })
  host.document.querySelector = (sel) => {
    const hit = frame.query(sel)
    if (hit != null) return hit
    return doc.querySelector(sel)
  }
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
      if (name === 'sidebarRight') {
        return { isExpanded: () => rightOpen, toggleExpanded () { log.push('toggleR'); rightOpen = false }, mounted: { getSnapshot: () => true, subscribe: () => () => {} } }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
      if (name === 'uiWorkspace') return { openSession () {} }
      return undefined
    },
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(24, 80, rightTarget))
  host.dispatch('touchmove', touch(96, 82, rightTarget))
  assert.deepEqual(log, ['toggleR'], 'test 4 guaranteed strip')
  handle.stop()
}
}
async function test05_trackpad_quiet_coast () {
  const { log, frame, host, ctx, world } = navigationHostRight({ drawer: false, width: 1200, coarse: false, rightOpen: false })
  act(host, () => { world.session = 'A' })
  const scroller = {
    scrollWidth: 900, clientWidth: 120, scrollLeft: 40, overflowX: 'auto', parent: null,
    closest: (sel) => (sel === '[data-sidebar-right-session]' ? scroller : null),
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('trackpadSwipe'), host)
  const wheel = (partial) => host.dispatch('wheel', {
    deltaX: partial.deltaX, deltaY: partial.deltaY ?? 0, deltaMode: 0, ctrlKey: false,
    timeStamp: partial.time, target: partial.target ?? null, isTrusted: true,
    preventDefault () {},
  })
  const ramp = [10, 25, 40, 45]
  let t = 0
  for (const deltaX of ramp) {
    wheel({ deltaX, deltaY: 0, time: t })
    t += 16
  }
  assert.equal(log.filter((x) => x === 'toggleR').length, 1, 'test 5 simwheel ramp 10,25,40,45 opens R once')
  const sessionRoot = { querySelector: (sel) => (sel === '[data-sidebar-right-session]' ? scroller : null) }
  const priorQ = host.document.querySelector
  host.document.querySelector = (sel) => sessionRoot.querySelector(sel) ?? priorQ(sel)
  log.length = 0
  let tK1 = 64
  for (; tK1 <= 520; tK1 += 16) wheel({ deltaX: 20, time: tK1, target: scroller })
  for (let i = 0; i < 10; i += 1) {
    wheel({ deltaX: -10, time: tK1, target: null })
    tK1 += 16
  }
  assert.equal(
    log.filter((x) => x === 'toggleR').length,
    0,
    'test 5 K1 fed scroller ticks extend quiet; small reverse ticks do not close R',
  )
  log.length = 0
  let coast = 45
  for (let i = 0; i < 14; i += 1) {
    coast = Math.round(coast * 0.93)
    wheel({ deltaX: coast, deltaY: 0, time: t, target: scroller })
    t += 16
  }
  assert.equal(log.filter((x) => x === 'toggleR').length, 0, 'test 5 quiet coast ×0.93 over scroller does not toggle R during quiet feed')
  assert.ok(t < 48 + 300, 'test 5 coast stays inside wheel quiet window')
  log.length = 0
  let t2 = t + 8
  for (const deltaX of [10, 25, 40, 45]) {
    wheel({ deltaX, deltaY: 0, time: t2, target: null })
    t2 += 16
  }
  assert.equal(log.filter((x) => x === 'toggleR').length, 0, 'test 5 K1 feedQuiet fed scroller quiet ticks so a second ramp inside quiet does not reopen R')
  wheel({ deltaX: 60, deltaY: 0, time: t, target: scroller })
  wheel({ deltaX: 60, deltaY: 0, time: t + 16, target: scroller })
  assert.equal(log.filter((x) => x === 'toggleR').length, 0, 'test 5 M5 scroller branch keeps quiet tail from closing R after coast')
  wheel({ deltaX: -200, deltaY: 0, time: t + 32, target: scroller })
  assert.equal(log.filter((x) => x === 'toggleR').length, 0, 'test 5 K1 quiet feed on horizontal scroller must not spuriously open R')
  host.document.querySelector = priorQ
  handle.stop()
  {
    const frame = makeShell({ collapsed: true, drawer: false })
    const logL = []
    const hostL = createHost({ width: 1200, coarse: false, query: (sel) => frame.query(sel) })
    bind(hostL)
    const handleL = installNavigationGestures(layoutCtx(logL), flagsWith('trackpadSwipe'), hostL)
    const block = { scrollWidth: 800, clientWidth: 100, scrollLeft: 20, overflowX: 'auto', parent: null }
  const wheelL = (partial) => hostL.dispatch('wheel', {
      deltaX: partial.deltaX, deltaY: partial.deltaY ?? 0, deltaMode: 0, ctrlKey: false,
      timeStamp: partial.time, target: partial.target ?? null, preventDefault () {},
    })
    wheelL({ deltaX: -30, deltaY: 0, time: 500 })
    wheelL({ deltaX: -60, deltaY: 0, time: 520 })
    wheelL({ deltaX: -60, deltaY: 0, time: 600 })
    wheelL({ deltaX: -80, deltaY: 0, time: 640, target: block })
    wheelL({ deltaX: -200, deltaY: 0, time: 2000, target: block })
    assert.deepEqual(logL, ['toggle'], 'test 5 K1 quiet feed on sideways scroller does not spuriously open the sidebar')
    handleL.stop()
  }
}
function test06_executePanelAction_sidebarRight () {
  const frame = makeShell({ collapsed: true, drawer: false })
  const log = []
  const bareCtx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
      if (name === 'sessions') {
        return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }) } }
      }
      return undefined
    },
  }
  assert.equal(executePanelAction(bareCtx, frame, 'closeR'), false, 'test 6 service absent closeR is no-op')
  assert.equal(executePanelAction(bareCtx, frame, 'openR'), false, 'test 6 service absent openR is no-op')
  assert.equal(toggleRightExpanded(bareCtx), false, 'test 6 toggleRightExpanded without service')
  let throwReads = 0
  const throwCtx = {
    get (name) {
      if (name === 'sidebarRight') {
        return {
          get mounted () { throw new Error('boom') },
          isExpanded () { throw new Error('boom') },
          toggleExpanded () { throw new Error('boom') },
        }
      }
      if (name === 'sessions') {
        return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }) } }
      }
      if (name === 'layout') return { toggleSidebar () {} }
      return undefined
    },
  }
  assert.equal(toggleRightExpanded(throwCtx), false, 'test 6 toggleExpanded throws')
  assert.equal(executePanelAction(throwCtx, frame, 'openR'), false, 'test 6 executePanelAction survives throws')
  const toggleThrows = {
    get (name) {
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => false,
          toggleExpanded () { throw new Error('refused') },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') {
        return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }) } }
      }
      if (name === 'layout') return { toggleSidebar () { throwReads += 1 } }
      return undefined
    },
  }
  assert.equal(executePanelAction(toggleThrows, frame, 'openR'), false, 'test 6 toggleExpanded throw returns false')
  assert.equal(throwReads, 0, 'test 6 layout untouched on failed openR')
  assert.equal(corePanelAction(true, 'open', 'none', false, 'right'), null, 'test 6 narrow open L R none no session swipe right')
  assert.equal(corePanelAction(false, 'open', 'shut', true, 'right'), null, 'test 6 wide open L R shut swipe right')
}
async function test07_xterm_gesture_veto () {
  const frame = makeShell({ collapsed: true, drawer: false })
  let rightOpen = false
  const log = []
  const xterm = {
    classList: { contains: (c) => c === 'xterm' },
    className: 'xterm',
    parent: null,
    closest: () => null,
  }
  const host = createHost({ width: 1200, coarse: true, query: (sel) => frame.query(sel) })
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => rightOpen,
          toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
      return undefined
    },
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(200, 80, xterm))
  host.dispatch('touchmove', touch(280, 82, xterm))
  assert.deepEqual(log, [], 'test 7 K7 xterm target vetoes horizontal panel swipe')
  handle.stop()
}
if (!SKIP_INLINE) {
{
  const st = { narrow: false, L: 'open', R: 'open', session: true }
  assert.equal(panelSwipeAction(st, { direction: 'left', startX: 600, width: 1200, mode: 'edge' }), 'closeL', 'test 7 §3.3 edge wide both-open middle left')
  assert.equal(panelSwipeAction(st, { direction: 'left', startX: 10, width: 1200, mode: 'edge' }), 'closeL', 'test 7 §3.3 edge wide both-open left strip')
  assert.equal(panelSwipeAction(st, { direction: 'right', startX: 600, width: 1200, mode: 'edge' }), 'closeR', 'test 7 §3.3 edge wide both-open middle right')
}
{
  const frame = makeShell({ collapsed: false, drawer: false })
  let rightOpen = false
  const log = []
  const host = createHost({
    width: 1200,
    coarse: true,
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
    query: (sel) => frame.query(sel),
  })
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle'); frame.collapsed = !frame.collapsed } }
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => rightOpen,
          toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: {} }), subscribe: () => () => {} } }
      return undefined
    },
  }
  bind(host)
  frame.collapsed = true
  const handle = installNavigationGestures(ctx, {
    edgeSwipe: true, swipeAnywhere: false, trackpadSwipe: false, backInApp: false, settingsSwipe: false,
  }, host)
  for (const x of [24, 30, 40, 51]) {
    log.length = 0
    frame.collapsed = true
    host.dispatch('touchstart', touch(x, 80))
    host.dispatch('touchmove', touch(x + 80, 82))
    assert.deepEqual(log, [], `test 7 M3 iOS inset [24,52) x=${x} does not open L`)
  }
  log.length = 0
  frame.collapsed = true
  host.dispatch('touchstart', touch(52, 80))
  host.dispatch('touchmove', touch(132, 82))
  assert.deepEqual(log, ['toggle'], 'test 7 past iOS inset [24,52) strip opens L from shut edge')
  log.length = 0
  frame.collapsed = false
  rightOpen = true
  ctx.get = (name) => {
    if (name === 'layout') return { toggleSidebar () { log.push('toggle'); frame.collapsed = !frame.collapsed } }
    if (name === 'sidebarRight') {
      return {
        isExpanded: () => rightOpen,
        toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
        mounted: { getSnapshot: () => true, subscribe: () => () => {} },
      }
    }
    if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
    return undefined
  }
  host.dispatch('touchstart', touch(600, 80))
  host.dispatch('touchmove', touch(520, 82))
  assert.deepEqual(log, ['toggle'], 'test 7 listener wide both-open swipe left middle closes L once')
  assert.equal(log.filter((x) => x === 'toggleR').length, 0, 'test 7 swipe left does not toggleExpanded')
  handle.stop()
}
{
  const frame = makeShell({ collapsed: false, drawer: false })
  let rightOpen = true
  const scroller = { scrollWidth: 900, clientWidth: 120, scrollLeft: 50, overflowX: 'auto', parent: null }
  const log = []
  const host = createHost({ width: 1200, coarse: true, query: (sel) => frame.query(sel) })
  const priorQ = host.document.querySelector
  host.document.querySelector = (sel) => (sel === '[data-sidebar-right-session]' ? scroller : priorQ(sel))
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => rightOpen,
          toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
      return undefined
    },
  }
  bind(host)
  const handle = installNavigationGestures(ctx, {
    edgeSwipe: false, swipeAnywhere: true, trackpadSwipe: false, backInApp: false, settingsSwipe: false,
  }, host)
  log.length = 0
  host.dispatch('touchstart', touch(400, 80, scroller))
  host.dispatch('touchmove', touch(480, 82, scroller))
  assert.deepEqual(log, [], 'test 7 M3 scroller with room does not close R from anywhere')
  const atEdge = { scrollWidth: 900, clientWidth: 120, scrollLeft: 0, overflowX: 'auto', parent: null }
  host.dispatch('touchstart', touch(400, 80, atEdge))
  host.dispatch('touchmove', touch(480, 82, atEdge))
  assert.deepEqual(log, ['toggleR'], 'test 7 M3 scroller at horizontal edge closes R from anywhere')
  handle.stop()
}
{
  const frame = makeShell({ collapsed: true, drawer: false })
  let rightOpen = false
  const log = []
  const xterm = {
    classList: { contains: (c) => c === 'xterm' },
    className: 'xterm',
    parent: null,
    closest: () => null,
  }
  const host = createHost({ width: 1200, coarse: true, query: (sel) => frame.query(sel) })
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => rightOpen,
          toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
      return undefined
    },
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', touch(200, 80, xterm))
  host.dispatch('touchmove', touch(280, 82, xterm))
  assert.deepEqual(log, [], 'test 7 K7 xterm target vetoes horizontal panel swipe')
  handle.stop()
}
{
  const frame = makeShell({ collapsed: true, drawer: true })
  const menu = { getAttribute: (n) => (n === 'data-menu-popup' ? '' : null), parent: null }
  const log = []
  const host = createHost({ query: (sel) => frame.query(sel) })
  bind(host)
  const handle = installNavigationGestures(layoutCtx(log), flagsWith('swipeAnywhere'), host)
  host.dispatch('touchstart', { touches: [{ clientX: 200, clientY: 40, target: menu }], target: menu })
  host.dispatch('touchmove', { touches: [{ clientX: 280, clientY: 42, target: menu }] })
  assert.deepEqual(log, [], 'test 8 overlay blocks list gesture')
  handle.stop()
}
{
  const st = { narrow: false, L: 'open', R: 'open', session: true }
  assert.equal(panelSwipeAction(st, { direction: 'left', startX: 600, width: 1200, mode: 'edge' }), 'closeL', 'test 9 edge wide both-open')
}
{
  const st = { narrow: true, L: 'shut', R: 'open', session: true }
  assert.equal(panelSwipeAction(st, { direction: 'right', startX: 200, width: 390, mode: 'anywhere' }), 'closeR', 'test 10 narrow R-only')
}
test06_executePanelAction_sidebarRight()
}
async function test13_back_start_and_guide_tab () {
  assert.equal(
    sameNavigationPlace(
      { panel: 'shut', session: null, rightbar: 'open', rightbarTab: { id: 'a', kind: 'file' } },
      { panel: 'shut', session: null, rightbar: 'open', rightbarTab: { id: 'b', kind: 'file' } },
    ),
    false,
    'test 13 rightbarTab id',
  )
  const { host, ctx, world, log } = navigationHostRight({ tabId: 'guide-main', kind: 'guide' })
  const priorGet = ctx.get.bind(ctx)
  let openSessionCalls = 0
  let clearMainCalls = 0
  ctx.get = (name) => {
    const v = priorGet(name)
    if (name === 'uiWorkspace' && v) {
      return {
        ...v,
        openSession (id) { openSessionCalls += 1; v.openSession(id) },
        clearMain () { clearMainCalls += 1; v.clearMain() },
      }
    }
    return v
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  act(host, () => { world.setRight(true, 'guide-main', 'guide') })
  await settle()
  assert.equal(host.history.state.place.rightbarTab?.kind, 'guide', 'test 13 records openTab guide on the stack')
  const pushesGuide = host.history.pushes
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(host.history.state.place.session, 'A', 'test 13 Back from guide tab restores previous session step')
  assert.notEqual(host.history.state.place.rightbarTab?.kind, 'guide', 'test 13 Back drops guide tab from the top place')
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(world.session, null, 'test 13 Back reaches replaced Start screen')
  assert.ok(clearMainCalls >= 1, 'test 13 Start screen applies clearMain')
  assert.equal(host.history.pushes, pushesGuide, 'test 13 Back walks the stack without new pushes')
  const svc = ctx.get('sidebarRight')
  svc._resetCalls()
  host.history.replaceState({ ma: 'nav', place: { ...host.history.state.place, rightbar: 'shut', rightbarTab: { id: 'dock-x', kind: 'file' } }, seq: host.history.state.seq }, '', host.history.lastHref)
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(svc._focusCalls(), 0, 'test 13 closed non-guide tab: focus not called on restore')
  assert.equal(svc._openTabCalls(), 0, 'test 13 closed non-guide tab: openTab not called on restore')
  svc._resetCalls()
  host.history.replaceState({ ma: 'nav', place: { ...host.history.state.place, rightbar: 'open', rightbarTab: { id: 'galactic-wiki', kind: 'guide' } }, seq: host.history.state.seq }, '', host.history.lastHref)
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(svc._focusCalls(), 1, 'test 13 focus(galactic-wiki) called once')
  assert.equal(svc._openTabCalls(), 1, 'test 13 focus then openTab(guide)')
  assert.deepEqual(svc._openTabArgs(), ['guide'], 'test 13 openTab(guide) on restore uses guide kind not tab id')
  svc._resetCalls()
  host.history.replaceState({ ma: 'nav', place: { ...host.history.state.place, rightbar: 'open', rightbarTab: { id: 'guide-next', kind: 'guide' } }, seq: host.history.state.seq }, '', host.history.lastHref)
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(svc._focusCalls(), 1, 'test 13 guide-next calls focus on restore')
  assert.deepEqual(svc._openTabArgs(), ['guide'], 'test 13 guide-next non-magic id still uses openTab(guide)')
  svc._resetCalls()
  host.history.replaceState({
    ma: 'nav',
    place: { ...host.history.state.place, rightbar: 'open', rightbarTab: { id: 'dock-x', kind: 'file' } },
    seq: host.history.state.seq,
  }, '', host.history.lastHref)
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(svc._openTabCalls(), 0, 'test 13 non-guide restore does not call openTab with tab id')
  handle.stop()
}
async function test13_start_tab_restore () {
  const { host, ctx, world } = navigationHost()
  let clearMainCalls = 0
  const prior = ctx.get.bind(ctx)
  ctx.get = (name) => {
    const v = prior(name)
    if (name === 'uiWorkspace' && v) {
      return { ...v, clearMain () { clearMainCalls += 1; v.clearMain() } }
    }
    return v
  }
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  assert.equal(world.session, 'A', 'test 13 start setup on session A')
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(world.session, null, 'test 13 Start screen returns after Back from A')
  assert.ok(clearMainCalls >= 1, 'test 13 Start tab restore calls clearMain')
  handle.stop()
}
function test17_flag_off_one_at_a_time () {
  {
    const frame = makeShell({ collapsed: true, drawer: true })
    const log = []
    const host = createHost({ query: (sel) => frame.query(sel) })
    bind(host)
    const handle = installNavigationGestures(layoutCtx(log), {
      edgeSwipe: false, swipeAnywhere: true, trackpadSwipe: true, backInApp: true, settingsSwipe: true,
    }, host)
    host.dispatch('touchstart', touch(10, 40))
    host.dispatch('touchmove', touch(90, 42))
    assert.deepEqual(log, [], 'test 17 edgeSwipe off: left strip does not open drawer')
    handle.stop()
  }
  {
    const frame = makeShell({ collapsed: true, drawer: true })
    const log = []
    const host = createHost({ query: (sel) => frame.query(sel) })
    bind(host)
    const handle = installNavigationGestures(layoutCtx(log), {
      edgeSwipe: true, swipeAnywhere: false, trackpadSwipe: true, backInApp: true, settingsSwipe: true,
    }, host)
    host.dispatch('touchstart', touch(200, 40))
    host.dispatch('touchmove', touch(280, 42))
    assert.deepEqual(log, [], 'test 17 swipeAnywhere off: middle does not open drawer')
    handle.stop()
  }
  {
    const host = createHost()
    bind(host)
    const handle = installNavigationGestures(layoutCtx([]), {
      edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: false, backInApp: true, settingsSwipe: true,
    }, host)
    assert.equal(host.document.documentElement.style.getPropertyValue('overscroll-behavior-x'), '', 'test 17 trackpadSwipe off: no overscroll wheel hook')
    handle.stop()
  }
  {
    const { host, ctx, world } = navigationHost()
    bind(host)
    const handle = installNavigationGestures(ctx, {
      edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: true, backInApp: false, settingsSwipe: true,
    }, host)
    const before = host.history.pushes
    act(host, () => { world.session = 'A' })
    assert.equal(host.history.pushes, before, 'test 17 backInApp off: session change does not push')
    handle.stop()
  }
  {
    const buttons = [{ clicks: 0, getAttribute: () => null, click () { this.clicks += 1 } }]
    const { host, ctx, world } = navigationHost({ buttons })
    bind(host)
    const handle = installNavigationGestures(ctx, {
      edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: true, backInApp: true, settingsSwipe: false,
    }, host)
    act(host, () => { world.settings = true })
    host.dispatch('touchstart', touch(200, 40))
    host.dispatch('touchmove', touch(120, 42))
    assert.equal(buttons[0].clicks, 0, 'test 17 settingsSwipe off: swipe does not change section')
    handle.stop()
  }
  const st = { narrow: false, L: 'shut', R: 'shut', session: true }
  assert.equal(panelSwipeAction(st, { direction: 'left', startX: 1180, width: 1200, mode: 'edge' }), 'openR', 'test 17 edge open R from right strip via left swipe')
  {
    const frame = makeShell({ collapsed: true, drawer: true })
    let rightOpen = false
    const log = []
    const host = createHost({ width: 390, query: (sel) => frame.query(sel) })
    const ctx = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () { log.push('toggle'); frame.collapsed = !frame.collapsed } }
        if (name === 'sidebarRight') {
          return {
            isExpanded: () => rightOpen,
            toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
            mounted: { getSnapshot: () => true, subscribe: () => () => {} },
          }
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        return undefined
      },
    }
    bind(host)
    const handle = installNavigationGestures(ctx, {
      edgeSwipe: true, swipeAnywhere: true, rightPanelSwipe: false, trackpadSwipe: true, backInApp: false, settingsSwipe: false,
    }, host)
    host.dispatch('touchstart', touch(300, 80))
    host.dispatch('touchmove', touch(200, 82))
    assert.deepEqual(log, [], 'test 17 rightPanelSwipe off: a left swipe does not open the session panel')
    host.dispatch('touchstart', touch(120, 80))
    host.dispatch('touchmove', touch(220, 82))
    assert.deepEqual(log, ['toggle'], 'test 17 rightPanelSwipe off: a right swipe still opens the chat list')
    log.length = 0
    host.dispatch('touchstart', touch(200, 80))
    host.dispatch('touchmove', touch(100, 82))
    assert.deepEqual(log, ['toggle'], 'test 17 rightPanelSwipe off: a left swipe still closes an open chat list')
    log.length = 0
    frame.collapsed = true
    rightOpen = false
    let t = 0
    for (const deltaX of [10, 25, 40, 45]) {
      host.dispatch('wheel', {
        deltaX, deltaY: 0, deltaMode: 0, ctrlKey: false, timeStamp: t, target: null, isTrusted: true,
        preventDefault () {},
      })
      t += 16
    }
    assert.deepEqual(log, [], 'test 17 rightPanelSwipe off: a trackpad flick to the left does not open the session panel')
    handle.stop()
  }
  assert.equal(panelSwipeAction(
    { narrow: false, L: 'shut', R: 'shut', session: true },
    { direction: 'left', startX: 1180, width: 1200, mode: 'edge', rightPanelSwipe: false },
  ), null, 'test 17 rightPanelSwipe off: edge left swipe does not open R')
  assert.equal(panelSwipeAction(
    { narrow: false, L: 'open', R: 'open', session: true },
    { direction: 'left', startX: 600, width: 1200, mode: 'anywhere', rightPanelSwipe: false },
  ), 'closeL', 'test 17 rightPanelSwipe off: left swipe still closes the left column when both are open')
  assert.equal(panelSwipeAction(
    { narrow: true, L: 'shut', R: 'open', session: true },
    { direction: 'right', startX: 200, width: 390, mode: 'anywhere', rightPanelSwipe: false },
  ), 'closeR', 'test 17 rightPanelSwipe off: a right swipe still closes an open session panel')
}
if (!SKIP_INLINE) {
{
  assert.equal(inGuaranteedCloseStrip(
    { querySelector: (sel) => (sel === '[data-sidebar-right-session]' ? { getBoundingClientRect: () => ({ left: 20 }) } : null) },
    { getAttribute: (n) => (n === 'data-dockkit-strip' ? '' : null), parent: null },
    24,
  ), false, 'test 16 guaranteed strip skips dockkit')
  const frame = makeShell({ collapsed: true, drawer: true })
  let rightOpen = true
  const log = []
  const sessionEl = { layoutLeft: 20, getBoundingClientRect: () => ({ left: 20 }), parent: null }
  const host = createHost({ width: 390, query: (sel) => frame.query(sel) })
  host.document.querySelector = (sel) => (sel === '[data-sidebar-right-session]' ? sessionEl : frame.query(sel))
  const ctx = {
    get (name) {
      if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => rightOpen,
          toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
        }
      }
      if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
      return undefined
    },
  }
  bind(host)
  const handle = installNavigationGestures(ctx, {
    edgeSwipe: true, swipeAnywhere: true, trackpadSwipe: false, backInApp: false, settingsSwipe: false,
  }, host)
  host.dispatch('touchstart', touch(24, 80, sessionEl))
  host.dispatch('touchmove', touch(96, 82, sessionEl))
  assert.deepEqual(log, ['toggleR'], 'test 16 collapsed R guaranteed strip closes R with both flags')
  handle.stop()
}
}
async function test16_collapsed_tab_change_no_push () {
  const { host, ctx, world } = navigationHostRight({ rightOpen: false, tabId: 'dock-1', tabKind: 'file' })
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  const pushesMid = host.history.pushes
  let tabId = 'dock-1'
  let listNotify = () => {}
  const prior = ctx.get.bind(ctx)
  ctx.get = (name) => {
    if (name === 'sidebarRight') {
      const v = prior(name)
      return { ...v, isExpanded: () => false, active: () => ({ id: tabId, kind: 'file' }) }
    }
    if (name === 'sessions') {
      const v = prior(name)
      return {
        ...v,
        list: {
          ...v.list,
          subscribe (fn) { listNotify = fn; return () => {} },
        },
      }
    }
    return prior(name)
  }
  tabId = 'dock-2'
  host.dispatch('click', { type: 'click', isTrusted: true })
  listNotify()
  await settle()
  assert.equal(host.history.pushes, pushesMid, 'test 16 tab change while isExpanded false does not push history')
  handle.stop()
}
function navigationHostRight (options = {}) {
  const base = navigationHost(options)
  let rightOpen = options.rightOpen === true
  let tabId = options.tabId ?? null
  let tabKind = options.tabKind ?? 'file'
  const priorGet = base.ctx.get.bind(base.ctx)
  let focusCalls = 0
  let openTabCalls = 0
  const openTabArgs = []
  base.ctx.get = (name) => {
    if (name === 'sidebarRight') {
      return {
        isExpanded: () => rightOpen,
        toggleExpanded: () => { rightOpen = !rightOpen; base.log.push('toggleR') },
        focus: (id) => {
          focusCalls += 1
          tabId = id
          base.log.push(['focus', id])
        },
        openTab: (id) => {
          openTabCalls += 1
          openTabArgs.push(id)
          tabId = id
          tabKind = id === 'guide' ? 'guide' : tabKind
          base.log.push(['openTab', id])
        },
        active: () => (tabId ? { id: tabId, kind: tabKind } : null),
        mounted: { getSnapshot: () => true, subscribe: (fn) => { fn(); return () => {} } },
        _focusCalls: () => focusCalls,
        _openTabCalls: () => openTabCalls,
        _openTabArgs: () => openTabArgs.slice(),
        _resetCalls: () => { focusCalls = 0; openTabCalls = 0; openTabArgs.length = 0 },
      }
    }
    return priorGet(name)
  }
  base.world.setRight = (open, id, kind = tabKind) => {
    rightOpen = open
    tabId = id ?? null
    tabKind = kind
    if (open) base.world.session = tabId ?? 'A'
  }
  return base
}
if (false) { // legacy right-panel history steps
{
  const { host, ctx, world } = navigationHostRight()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  const pushesBefore = host.history.pushes
  act(host, () => { world.setRight(true, 'dock-1') })
  assert.ok(host.history.pushes > pushesBefore, 'test 11 opening R records one step')
  assert.equal(host.history.state.place.rightbar, 'open', 'test 11')
  assert.equal(host.history.state.place.rightbarTab.id, 'dock-1')
  assert.equal(
    sameNavigationPlace(
      { panel: 'open', session: 'A', panelId: null, settings: null, rightbar: 'open', rightbarTab: { id: 'a', kind: 'file' } },
      { panel: 'open', session: 'A', panelId: null, settings: null, rightbar: 'shut', rightbarTab: null },
    ),
    false,
    'test 11 sameNavigationPlace distinguishes rightbar',
  )
  const pushesMid = host.history.pushes
  act(host, () => { world.setRight(false) })
  assert.ok(host.history.pushes > pushesMid, 'test 11 closing R records a step')
  const pushesAfterClose = host.history.pushes
  host.dispatch('click', { type: 'click', isTrusted: true })
  assert.equal(host.history.pushes, pushesAfterClose, 'test 11 noop click does not push')
  assert.equal(typeof host.history.state.seq, 'number', 'test 23 seq on place')
  await test23_legacy_trap_and_place()
  await test12_tabChip_capture_from(host, world)
  handle.stop()
}
}
async function test23_legacy_trap_and_place () {
  {
    const history = createHistory({ ma: 'trap', place: { panel: 'shut', session: null, panelId: null, settings: null, rightbar: 'none', rightbarTab: null } })
    const { host: host23, ctx: ctx23 } = navigationHost({ history })
    bind(host23)
    const handle23 = installNavigationGestures(ctx23, flagsWith('backInApp'), host23)
    assert.equal(host23.history.replaces, 1, 'test 23 old trap record is relabeled to nav with seq')
    assert.equal(host23.history.state.ma, 'nav')
    assert.equal(typeof host23.history.state.seq, 'number', 'test 23 old record gains seq')
    handle23.stop()
  }
  {
    const legacyPlace = { panel: 'open', session: 'A', panelId: null, settings: null }
    const history = createHistory({ ma: 'nav', place: legacyPlace, seq: 1 })
    let toggleCalls = 0
    let focusCalls = 0
    const { host: h23b, ctx: c23b, world: w23b } = navigationHost({ history })
    const prior = c23b.get.bind(c23b)
    c23b.get = (name) => {
      if (name === 'sidebarRight') {
        return {
          isExpanded: () => true,
          toggleExpanded () { toggleCalls += 1 },
          focus () { focusCalls += 1 },
          active: () => ({ id: 'dock', kind: 'file' }),
          mounted: { getSnapshot: () => true, subscribe: (fn) => { fn(); return () => {} } },
        }
      }
      return prior(name)
    }
    bind(h23b)
    const h23handle = installNavigationGestures(c23b, flagsWith('backInApp'), h23b)
    act(h23b, () => { w23b.session = 'A' })
    await settle()
    goBack(h23b)
    await h23b.dispatchPopstate({ type: 'popstate', state: h23b.history.state })
    await settle()
    assert.equal(toggleCalls, 0, 'test 23 legacy place without rightbar: toggleExpanded not called with R already open')
    assert.equal(focusCalls, 0, 'test 23 legacy place without rightbar: focus not called')
    h23handle.stop()
  }
}
async function test12_tabChip_capture_from (host, world) {
  const chip = {
    getAttribute: (n) => (n === 'data-dockkit-tab' ? 'dock-2' : n === 'role' ? 'tab' : null),
    closest: (sel) => (String(sel).includes('data-dockkit-tab') ? chip : null),
    parent: null,
  }
  host.window.__reactRoot = {
    onEvent (type, event) {
      if (type === 'click' && event.target === chip) {
        event.stopImmediatePropagation()
        queueMicrotask(() => world.setRight(true, 'dock-2'))
      }
    },
  }
  const beforeTab = host.history.pushes
  host.dispatch('click', { type: 'click', isTrusted: true, target: chip })
  await settle()
  assert.ok(host.history.pushes > beforeTab, 'test 12 capture click records tab chip despite bubble stopPropagation')
  assert.equal(host.history.state.place?.rightbarTab?.id, 'dock-2', 'test 12 records dock-2 tab')
}
async function test12_tabChip_capture () {
  const { host, ctx, world } = navigationHostRight()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.setRight(true, 'dock-1') })
  await settle()
  await test12_tabChip_capture_from(host, world)
  handle.stop()
}
function nodeMatchesOverlaySelectorPart (node, part) {
  const p = part.trim()
  if (p === '[role="dialog"]') return node.getAttribute('role') === 'dialog'
  if (p === '[role="dialog"][aria-modal="true"]') {
    return node.getAttribute('role') === 'dialog' && node.getAttribute('aria-modal') === 'true'
  }
  if (p === '[data-menu-popup]') return node.getAttribute('data-menu-popup') != null
  if (p === '[role="menu"]') return node.getAttribute('role') === 'menu'
  if (p === '[data-model-menu]') return node.getAttribute('data-model-menu') != null
  if (p === '[data-trigger-menu]') return node.getAttribute('data-trigger-menu') != null
  return false
}

const overlaySelectorMatch = client.match(/const OVERLAY_SELECTOR = '([^']+)'/)
const OVERLAY_SELECTOR = overlaySelectorMatch?.[1] ?? ''

function fakeOverlay (attrs = {}, doc, opts = {}) {
  const parent = attrs.parent ?? null
  const defaultRole = attrs.role ?? 'dialog'
  let escapesLeft = opts.escapesToClose ?? 1
  const node = {
    getAttribute (n) {
      if (attrs[n] != null) return attrs[n]
      if (n === 'role') return defaultRole
      if (n === 'aria-modal') {
        if (attrs['aria-modal'] != null) return attrs['aria-modal']
        if (defaultRole === 'dialog' && attrs['aria-modal'] == null && !('aria-modal' in attrs)) return 'true'
        return null
      }
      return null
    },
    parent,
    isConnected: true,
    disconnect () {
      node.isConnected = false
      if (parent?.children) parent.children.delete(node)
    },
    dispatchEvent (event) {
      if (doc != null) doc.events.push(event)
      if (event?.key === 'Escape' && escapesLeft > 0) {
        escapesLeft -= 1
        if (escapesLeft === 0) node.disconnect()
      }
      return true
    },
  }
  return node
}
if (false) { // legacy overlay history stub
  const { host, ctx } = navigationHost()
  const dialog = fakeOverlay({}, host.document)
  const overlays = []
  bind(host)
  host.document.querySelectorAll = () => overlays
  host.document.activeElement = dialog
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  host.dispatch('click', { type: 'click', isTrusted: true })
  const beforePushes = host.history.pushes
  overlays.push(dialog)
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  assert.equal(host.history.state.ma, 'overlay', 'test 18 overlay push')
  assert.ok(host.history.pushes > beforePushes, 'test 18 overlay pushState')
  const escBefore = host.document.events.filter((e) => e.key === 'Escape').length
  goBack(host)
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  assert.ok(host.document.events.filter((e) => e.key === 'Escape').length > escBefore, 'test 18 consumes with Escape')
  handle.stop()
}
async function test14_session_restore_generations () {
  const { host, ctx, world, log } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  const seqA = host.history.state.seq
  act(host, () => { world.session = 'B' })
  await settle()
  assert.equal(host.history.state.place.session, 'B', 'test 14 session B recorded')
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(host.history.state.place.session, 'A', 'test 14 first popstate restores A')
  {
    const overlaysV3 = []
    const stubDlg = fakeOverlay({}, host.document)
    overlaysV3.push(stubDlg)
    host.document.querySelectorAll = overlayList(overlaysV3)
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.state.place.session, 'A', 'test 14 V3 overlay stub placeRef tracks restored nav A')
    assert.equal(host.history.state.ma, 'overlay', 'test 14 V3 overlay records after restore A')
    overlaysV3.length = 0
    stubDlg.disconnect()
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
  }
  world.session = 'C'
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.notEqual(host.history.state.place.session, 'C', 'test 14 stale generation does not apply race C')
  assert.ok(host.history.state.seq < seqA + 5, 'test 14 generation seq bounded')
  handle.stop()
  {
    let subscribeGens = 0
    const mountStops = []
    const mountNotifies = {}
    const focusTargets = []
    let toggleExpandedCalls = 0
    const base = navigationHostRight({ rightOpen: true, tabId: 'dock-b', tabKind: 'file' })
    const { host: host2, ctx: ctx2, world: world2 } = base
    const prior = ctx2.get.bind(ctx2)
    ctx2.get = (name) => {
      const v = prior(name)
      if (name === 'sidebarRight' && v) {
        return {
          ...v,
          toggleExpanded () { toggleExpandedCalls += 1; v.toggleExpanded?.() },
          focus (id) { focusTargets.push(id); v.focus?.(id) },
          mounted: {
            getSnapshot: () => true,
            subscribe (fn) {
              const gen = subscribeGens += 1
              const stop = () => { mountStops.push(gen) }
              mountNotifies[gen] = fn
              return stop
            },
          },
        }
      }
      return v
    }
    bind(host2)
    const handle2 = installNavigationGestures(ctx2, flagsWith('backInApp'), host2)
    act(host2, () => { world2.session = 'A' })
    await settle()
    act(host2, () => { world2.session = 'B' })
    await settle()
    host2.history.back()
    const placeA = {
      ...host2.history.state.place,
      session: 'A',
      rightbar: 'open',
      rightbarTab: { id: 'dock-b', kind: 'file' },
    }
    const placeB = {
      ...host2.history.state.place,
      session: 'B',
      rightbar: 'open',
      rightbarTab: { id: 'dock-c', kind: 'file' },
    }
    const seqA2 = host2.history.state.seq
    const navA = { ma: 'nav', place: placeA, seq: seqA2 }
    const navB = { ma: 'nav', place: placeB, seq: seqA2 - 1 }
    host2.dispatch('popstate', { type: 'popstate', state: navA })
    assert.equal(world2.session, 'A', 'test 14 first popstate applies session A synchronously')
    host2.dispatch('popstate', { type: 'popstate', state: navB })
    assert.equal(world2.session, 'B', 'test 14 second popstate in same restore wins with session B')
    assert.deepEqual(focusTargets, ['dock-c'], 'test 14 winner B applyRightbarPlace focuses dock-c once before mount')
    assert.equal(toggleExpandedCalls, 0, 'test 14 generation A does not toggle R (A matches current open tab)')
    mountNotifies[2]?.()
    await settle()
    assert.equal(world2.session, 'B', 'test 14 mounted finish keeps winning generation B')
    assert.equal(subscribeGens, 2, 'test 14 twin popstates open two mounted subscriptions in one wait')
    assert.deepEqual(mountStops, [1, 2], 'test 14 superseded gen 1 dropped then gen 2 after notify')
    const focusAfterWinner = focusTargets.length
    const pushesAfterWinner = host2.history.pushes
    const replacesAfterWinner = host2.history.replaces
    mountNotifies[1]?.()
    await settle()
    assert.equal(world2.session, 'B', 'test 14 stale gen-1 mount notify does not change session away from B')
    assert.equal(focusTargets.length, focusAfterWinner, 'test 14 stale gen-1 mount notify does not focus again')
    assert.equal(host2.history.pushes, pushesAfterWinner, 'test 14 stale gen-1 mount notify does not push history')
    assert.equal(host2.history.replaces, replacesAfterWinner, 'test 14 stale gen-1 mount notify does not replaceState')
    assert.equal(host2.history.state.place.session, 'B', 'test 14 history reflects winning place B after mount')
    handle2.stop()
  }
  {
    let subscribeGens = 0
    const mountStops = []
    const mountNotifies = {}
    const focusTargets = []
    const base = navigationHostRight({ rightOpen: true, tabId: 'dock-b', tabKind: 'file' })
    const { host: hostD, ctx: ctxD, world: worldD } = base
    const prior = ctxD.get.bind(ctxD)
    ctxD.get = (name) => {
      const v = prior(name)
      if (name === 'sidebarRight' && v) {
        return {
          ...v,
          focus (id) { focusTargets.push(id); v.focus?.(id) },
          mounted: {
            getSnapshot: () => false,
            subscribe (fn) {
              const gen = subscribeGens += 1
              const stop = () => { mountStops.push(gen) }
              mountNotifies[gen] = fn
              return stop
            },
          },
        }
      }
      return v
    }
    bind(hostD)
    const handleD = installNavigationGestures(ctxD, flagsWith('backInApp'), hostD)
    act(hostD, () => { worldD.session = 'A' })
    await settle()
    act(hostD, () => { worldD.session = 'B' })
    await settle()
    const placeRestore = {
      ...hostD.history.state.place,
      session: 'A',
      rightbar: 'open',
      rightbarTab: { id: 'dock-c', kind: 'file' },
    }
    const navRestore = { ma: 'nav', place: placeRestore, seq: hostD.history.state.seq }
    hostD.dispatch('popstate', { type: 'popstate', state: navRestore })
    assert.equal(subscribeGens, 1, 'test 14 dispose while mount waits on one subscription')
    assert.deepEqual(mountStops, [], 'test 14 mount stop not called before dispose')
    const sessionBefore = worldD.session
    const focusBefore = focusTargets.length
    const pushesBefore = hostD.history.pushes
    const replacesBefore = hostD.history.replaces
    handleD.stop()
    assert.deepEqual(mountStops, [1], 'test 14 dispose drops pending restore mount subscription')
    mountNotifies[1]?.()
    await settle()
    assert.equal(worldD.session, sessionBefore, 'test 14 post-dispose mount notify does not change session')
    assert.equal(focusTargets.length, focusBefore, 'test 14 post-dispose mount notify does not focus')
    assert.equal(hostD.history.pushes, pushesBefore, 'test 14 post-dispose mount notify does not push history')
    assert.equal(hostD.history.replaces, replacesBefore, 'test 14 post-dispose mount notify does not replaceState')
  }
  {
    let subscribeGens = 0
    const mountStops = []
    const base = navigationHostRight({ rightOpen: true, tabId: 'dock-b', tabKind: 'file' })
    const { host: hostS, ctx: ctxS, world: worldS } = base
    const prior = ctxS.get.bind(ctxS)
    ctxS.get = (name) => {
      const v = prior(name)
      if (name === 'sidebarRight' && v) {
        return {
          ...v,
          mounted: {
            getSnapshot: () => true,
            subscribe (fn) {
              const gen = subscribeGens += 1
              const stop = () => { mountStops.push(gen) }
              // Already mounted: useSyncExternalStore may notify during subscribe.
              fn()
              return stop
            },
          },
        }
      }
      return v
    }
    bind(hostS)
    const handleS = installNavigationGestures(ctxS, flagsWith('backInApp'), hostS)
    act(hostS, () => { worldS.session = 'A' })
    await settle()
    const placeRestore = {
      ...hostS.history.state.place,
      session: 'A',
      rightbar: 'open',
      rightbarTab: { id: 'dock-c', kind: 'file' },
    }
    hostS.dispatch('popstate', { type: 'popstate', state: { ma: 'nav', place: placeRestore, seq: hostS.history.state.seq } })
    await settle()
    assert.equal(worldS.session, 'A', 'test 14 V3 onPop keeps placeRef in sync before mounted restore')
    const svcS = ctxS.get('sidebarRight')
    assert.equal(svcS._focusCalls(), 1, 'test 14 V3 placeRef sync drives rightbar tab focus on restore')
    assert.equal(subscribeGens, 1, 'test 14 sync mounted store opens one subscription')
    assert.deepEqual(mountStops, [1], 'test 14 sync mounted notify unsubscribes real stop once after subscribe returns')
    handleS.stop()
    assert.deepEqual(
      mountStops,
      [1],
      'test 14 sync mounted notify does not re-register onMountedWait stop for dispose',
    )
  }
  {
    const { host: host3, ctx: ctx3, world: world3 } = navigationHost()
    bind(host3)
    const handle3 = installNavigationGestures(ctx3, flagsWith('backInApp'), host3)
    act(host3, () => { world3.session = 'A' })
    await settle()
    act(host3, () => { world3.session = 'B' })
    await settle()
    assert.equal(host3.history.state.place.session, 'B', 'test 14 stack top is B before stop')
    host3.history.back()
    assert.equal(host3.history.state.place.session, 'A', 'test 14 back() moves history pointer toward A')
    assert.equal(world3.session, 'B', 'test 14 popstate not applied yet while screen still shows B')
    handle3.stop()
    host3.dispatch('popstate', { type: 'popstate', state: host3.history.state })
    await settle()
    assert.equal(world3.session, 'B', 'test 14 stop() before popstate handler prevents applyNavigationPlace')
  }
}
function overlayList (nodes) {
  return (selector) => {
    const sel = selector ?? OVERLAY_SELECTOR
    const parts = String(sel).split(',').map((s) => s.trim())
    return nodes.filter((n) => {
      if (n.isConnected === false) return false
      if (!parts.some((part) => nodeMatchesOverlaySelectorPart(n, part))) return false
      return isGestureOverlayNode(n)
    })
  }
}
async function test15_back_overlay_escape_layers () {
  {
    const { host, ctx, world } = navigationHost()
    let openSessionCalls = 0
    let toggleCalls = 0
    const prior = ctx.get.bind(ctx)
    ctx.get = (name) => {
      const v = prior(name)
      if (name === 'uiWorkspace' && v) {
        return { ...v, openSession () { openSessionCalls += 1 } }
      }
      if (name === 'layout' && v) {
        return { ...v, toggleSidebar () { toggleCalls += 1 } }
      }
      return v
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    const placeBefore = { ...host.history.state.place }
    const modelMenu = fakeOverlay({ role: 'dialog', 'aria-modal': 'true' }, host.document, { escapesToClose: 2 })
    const overlays = [modelMenu]
    host.document.querySelectorAll = overlayList(overlays)
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    const escBefore = host.document.events.filter((e) => e.key === 'Escape').length
    goBack(host)
    await settle()
    const escAfter = host.document.events.filter((e) => e.key === 'Escape').length
    assert.equal(escAfter - escBefore, 2, 'test 15 closes after exactly 2 Escape')
    assert.equal(openSessionCalls, 0, 'test 15 no openSession during overlay Back')
    assert.equal(toggleCalls, 0, 'test 15 no toggleSidebar during overlay Back')
    assert.equal(host.history.state.place.session, placeBefore.session ?? 'A', 'test 15 nav place not applied while overlay open')
    handle.stop()
  }
  {
    const { host, ctx, world } = navigationHost()
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    const stubborn = fakeOverlay({ 'data-model-menu': '' }, host.document, { escapesToClose: 99 })
    const overlays = [stubborn]
    host.document.querySelectorAll = overlayList(overlays)
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    const escBefore = host.document.events.filter((e) => e.key === 'Escape').length
    goBack(host)
    host.dispatch('popstate', { type: 'popstate', state: host.history.state })
    await settle()
    const escAfter = host.document.events.filter((e) => e.key === 'Escape').length
    assert.equal(escAfter - escBefore, 3, 'test 15 stubborn overlay gets exactly 3 Escape attempts')
    assert.equal(stubborn.isConnected, true, 'test 15 overlay still present after 3 Escape')
    handle.stop()
  }
}
async function test18_m4_userActivation_false () {
  const { host, ctx } = navigationHost({ userActivation: { isActive: false } })
  const dialog = fakeOverlay({}, host.document)
  const overlays = []
  bind(host)
  host.document.querySelectorAll = () => overlays
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  const before = host.history.pushes
  overlays.push(dialog)
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  assert.equal(host.history.pushes, before, 'test 18 M4 no overlay stub without user activation')
  handle.stop()
}
async function test19_overlay_close_go_minus_one_swallow () {
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    ua.isActive = false
    const orphan = fakeOverlay({}, host.document, { escapesToClose: 1 })
    host.document.querySelectorAll = overlayList([orphan])
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.state.ma, 'nav', 'test 19 P2 orphan overlay has no stub')
    ua.isActive = true
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(orphan.isConnected, false, 'test 19 P2 orphan closed')
    assert.equal(world.session, 'B', 'test 19 P2 screen stays B after orphan Back')
    assert.equal(host.history.state.place.session, 'B', 'test 19 P2 history top matches screen B after orphan close')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(world.session, 'A', 'test 19 P2 next user Back lands on A')
    handle.stop()
  }
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    ua.isActive = false
    const orphan = fakeOverlay({}, host.document, { escapesToClose: 1 })
    host.document.querySelectorAll = overlayList([orphan])
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    ua.isActive = true
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 80))
    assert.equal(host.history.state.place.session, 'B', 'test 19 P2b history top B after orphan close')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(world.session, 'A', 'test 19 P2b quick second Back (80ms) lands on A, not swallowed')
    handle.stop()
  }
  const { host, ctx, world } = navigationHost()
  let openSessionCalls = []
  const prior = ctx.get.bind(ctx)
  ctx.get = (name) => {
    const v = prior(name)
    if (name === 'uiWorkspace' && v) {
      return { ...v, openSession (id) { openSessionCalls.push(id); v.openSession(id) } }
    }
    return v
  }
  bind(host)
  const dialog = fakeOverlay({}, host.document)
  const overlays = [dialog]
  host.document.querySelectorAll = overlayList(overlays)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  act(host, () => { world.session = 'B' })
  await settle()
  host.dispatch('click', { type: 'click', isTrusted: true })
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  const beforePushes = host.history.pushes
  dialog.disconnect()
  overlays.length = 0
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(host.history.goCalls.some((d) => d === -1), 'test 19 close triggers go(-1)')
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  assert.equal(host.history.pushes, beforePushes, 'test 19 swallowed popstate does not add empty Back step')
  await new Promise((resolve) => setTimeout(resolve, 1020))
  goBack(host)
  await host.dispatchPopstate({ type: 'popstate', state: host.history.state })
  await settle()
  assert.equal(world.session, 'A', 'test 19 applyNavigationPlace restores session A on nav Back')
  assert.ok(openSessionCalls.includes('A'), 'test 19 applyNavigationPlace calls openSession')
  const pushesAfterRestore = host.history.pushes
  goBack(host)
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  assert.equal(host.history.pushes, pushesAfterRestore, 'test 19 next Back does not add empty history step')
  handle.stop()
  {
    const { host: h, ctx: c, world: w } = navigationHost()
    bind(h)
    const hd = installNavigationGestures(c, flagsWith('backInApp'), h)
    act(h, () => { w.session = 'A' })
    await settle()
    act(h, () => { w.session = 'B' })
    await settle()
    const dlg = fakeOverlay({}, h.document)
    h.document.querySelectorAll = overlayList([dlg])
    h.dispatch('click', { type: 'click', isTrusted: true })
    h.mutate(h.document.documentElement, [{ type: 'childList' }])
    await settle()
    dlg.disconnect()
    h.document.querySelectorAll = overlayList([])
    h.mutate(h.document.documentElement, [{ type: 'childList' }])
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 20))
    const before = h.history.pushes
    goBack(h)
    h.dispatch('popstate', { type: 'popstate', state: h.history.state })
    await settle()
    await settle()
    act(h, () => { w.session = 'C' })
    await settle()
    assert.equal(h.history.pushes, before + 1, 'test 19 K8b swallow decremented on consumed pop so deferred C records')
    hd.stop()
  }
  {
    const { host, ctx, world } = navigationHost({ realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    const list = []
    for (let i = 0; i < 2; i += 1) {
      list.push(fakeOverlay({}, host.document))
      host.document.querySelectorAll = overlayList(list)
      host.dispatch('click', { type: 'click', isTrusted: true })
      host.mutate(host.document.documentElement, [{ type: 'childList' }])
      await settle()
    }
    assert.equal(host.history.places().filter((row) => row.ma === 'overlay').length, 2, 'test 19 P6 two overlay stubs')
    for (const d of list) d.disconnect()
    list.length = 0
    host.document.querySelectorAll = overlayList(list)
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(host.history.state.place.session, 'B', 'test 19 P6 back on nav B after closing two overlays')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(world.session, 'A', 'test 19 P6 user Back ~100ms after two overlays closed together lands on A')
    handle.stop()
  }
}
async function test20_menu_pushState_stack () {
  const { host, ctx, world } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  const navSessions = () => host.history.places().filter((row) => row.ma === 'nav').map((row) => row.session)
  act(host, () => { world.session = 'A' })
  await settle()
  act(host, () => { world.session = 'B' })
  await settle()
  assert.deepEqual(navSessions(), [null, 'A', 'B'], 'test 20 nav stack is [A, B]')
  assert.equal(host.history.state.place.session, 'B', 'test 20 history top is B')
  assert.equal(host.history.state.ma, 'nav', 'test 20 nav not overlay')
  const pushesAtB = host.history.pushes
  const replacesAtB = host.history.replaces
  const menu = fakeOverlay({ 'data-menu-popup': '' }, host.document, { escapesToClose: 1 })
  const overlays = [menu]
  host.document.querySelectorAll = overlayList(overlays)
  host.dispatch('click', { type: 'click', isTrusted: true })
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  assert.equal(host.history.state.ma, 'overlay', 'test 20 menu overlay pushState stub while on B')
  assert.equal(host.history.state.place.session, 'B', 'test 20 menu overlay stub on B keeps B place')
  assert.equal(host.history.pushes, pushesAtB + 1, 'test 20 menu stub pushes overlay entry onto stack')
  assert.equal(host.history.replaces, replacesAtB, 'test 20 menu does not replace nav entry with overlay stub')
  assert.equal(host.history.length, 4, 'test 20 menu push adds one history entry on stack')
  assert.deepEqual(navSessions(), [null, 'A', 'B'], 'test 20 nav sessions under overlay stub')
  const goCallsBeforeMenuBack = host.history.goCalls.length
  goBack(host)
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  await settle()
  await new Promise((resolve) => setTimeout(resolve, 50))
  assert.equal(host.history.goCalls.length, goCallsBeforeMenuBack, 'test 20 B1 overlay pop popHandledOverlayClose suppresses duplicate history.go after DOM close')
  assert.equal(menu.isConnected, false, 'test 20 Back closes menu without leaving app')
  assert.equal(host.history.state.ma, 'nav', 'test 20 after menu Back top is nav on B')
  assert.equal(host.history.state.place.session, 'B', 'test 20 Back after menu stays on session B')
  assert.ok(host.history.index >= 1, 'test 20 second Back still has history in app')
  menu.disconnect()
  overlays.length = 0
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  await new Promise((resolve) => setTimeout(resolve, 1020))
  assert.equal(host.history.state.place.session, 'B', 'test 20 menu close does not peel extra nav step')
  assert.deepEqual(navSessions().filter((s) => s != null), ['A', 'B'], 'test 20 menu stack ends [A,B] nav sessions')
  {
    const { host: h2, ctx: c2, world: w2 } = navigationHost()
    bind(h2)
    const h2handle = installNavigationGestures(c2, flagsWith('backInApp'), h2)
    act(h2, () => { w2.session = 'A' })
    await settle()
    act(h2, () => { w2.session = 'B' })
    await settle()
    const inner = fakeOverlay({ 'data-menu-popup': '' }, h2.document, { escapesToClose: 1 })
    const outer = fakeOverlay({ 'data-menu-popup': '' }, h2.document, { escapesToClose: 1 })
    const stack = [inner, outer]
    h2.document.querySelectorAll = overlayList(stack)
    h2.dispatch('click', { type: 'click', isTrusted: true })
    h2.mutate(h2.document.documentElement, [{ type: 'childList' }])
    await settle()
    h2.dispatch('click', { type: 'click', isTrusted: true })
    h2.mutate(h2.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(h2.history.places().filter((r) => r.ma === 'overlay').length, 2, 'test 20 B1o nested overlay stubs')
    const goBefore = h2.history.goCalls.length
    goBack(h2)
    h2.dispatch('popstate', { type: 'popstate', state: h2.history.state })
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(h2.history.goCalls.length, goBefore, 'test 20 B1o overlay pop popHandledOverlayClose suppresses duplicate go after stub Back')
    assert.equal(h2.history.state.ma, 'overlay', 'test 20 B1o Back from outer stub lands on inner stub')
    assert.equal(h2.history.state.place.session, 'B', 'test 20 B1o inner stub keeps session B')
    assert.equal(outer.isConnected, false, 'test 20 B1o outer menu closed')
    assert.ok(inner.isConnected || h2.history.places().filter((r) => r.ma === 'overlay').length >= 1, 'test 20 B1o stack still has overlay depth after outer Back')
    h2handle.stop()
  }
  handle.stop()
}
async function test21_go_race_new_place () {
  const { host, ctx, world } = navigationHost()
  const dialog = fakeOverlay({}, host.document)
  const overlays = [dialog]
  bind(host)
  host.document.querySelectorAll = overlayList(overlays)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  host.dispatch('click', { type: 'click', isTrusted: true })
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  dialog.disconnect()
  overlays.length = 0
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(host.history.goCalls.some((d) => d < 0), 'test 21 go(-k) during overlay close')
  const navSessions = () => host.history.places().filter((row) => row.ma === 'nav').map((row) => row.session)
  const pushesBeforeRace = host.history.pushes
  act(host, () => { world.session = 'C' })
  await settle()
  assert.equal(host.history.pushes, pushesBeforeRace, 'test 21 deferred push blocked before swallowed popstate')
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  await settle()
  assert.ok(host.history.pushes > pushesBeforeRace, 'test 21 deferred push flushes on swallowed popstate without swallow-timer wait')
  const sessions = navSessions().filter((id) => id != null)
  assert.deepEqual(sessions, ['A', 'C'], 'test 21 push after swallowed popstate yields stack [A, C]')
  handle.stop()
}
async function test22_forward_overlay_and_untrusted () {
  const { host, ctx, world } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  await settle()
  const sessionBefore = host.history.state.place.session
  const menu = fakeOverlay({ role: 'dialog', 'aria-modal': 'true' }, host.document, { escapesToClose: 1 })
  const overlays = [menu]
  host.document.querySelectorAll = overlayList(overlays)
  host.dispatch('click', { type: 'click', isTrusted: true })
  host.mutate(host.document.documentElement, [{ type: 'childList' }])
  await settle()
  goBack(host)
  await settle()
  const backCallsAfterMenuBack = host.history.backCalls.length
  Object.defineProperty(host.history, 'index', { configurable: true, get () { return undefined } })
  host.history.go(1)
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  await settle()
  assert.ok(host.history.backCalls.length > backCallsAfterMenuBack,
    'test 22 V2 forward onto overlay stub calls history.back without history.index')
  assert.equal(menu.isConnected, false, 'test 22 forward on overlay stub closes without applying nav place')
  assert.equal(host.history.state.place.session, sessionBefore, 'test 22 forward does not apply nav place')
  assert.equal(menu.isConnected, false, 'test 22 menu is closed after forward handling')
  assert.equal(world.session, sessionBefore, 'test 22 session not changed by forward overlay pop')
  handle.stop()
  const { host: host2, ctx: ctx2 } = navigationHost()
  bind(host2)
  const handle2 = installNavigationGestures(ctx2, flagsWith('backInApp'), host2)
  const beforeProg = host2.history.pushes
  const prog = fakeOverlay({}, host2.document)
  host2.document.querySelectorAll = () => []
  host2.mutate(host2.document.documentElement, [{ type: 'childList' }])
  await settle()
  assert.equal(host2.history.pushes, beforeProg, 'test 22 programmatic overlay without trusted gesture no stub')
  const trustedDialog = fakeOverlay({}, host2.document)
  host2.document.querySelectorAll = () => [trustedDialog]
  host2.dispatch('click', { type: 'click', isTrusted: true })
  host2.mutate(host2.document.documentElement, [{ type: 'childList' }])
  await settle()
  const escBefore = host2.document.events.filter((e) => e.key === 'Escape').length
  goBack(host2)
  host2.dispatch('popstate', { type: 'popstate', state: host2.history.state })
  await settle()
  assert.ok(host2.document.events.filter((e) => e.key === 'Escape').length > escBefore, 'test 22 Back on programmatic overlay dispatches Escape')
  assert.equal(trustedDialog.isConnected, false, 'test 22 programmatic overlay Back closes overlay without forward() self-call')
  handle2.stop()
}
async function test24_overlay_pop_and_guide_step () {
  const { host, ctx, world } = navigationHost()
  bind(host)
  const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
  act(host, () => { world.session = 'A' })
  const placeBefore = { ...host.history.state.place }
  host.history.pushState({ ma: 'overlay', place: placeBefore, seq: (host.history.state.seq ?? 0) + 1 }, '', host.history.lastHref)
  host.history.back()
  host.dispatch('popstate', { type: 'popstate', state: host.history.state })
  assert.equal(host.history.state.place.session, placeBefore.session, 'test 24 overlay pop does not apply nav place')
  handle.stop()
  const { host: hostG, ctx: ctxG, world: worldG } = navigationHostRight({ tabKind: 'guide' })
  bind(hostG)
  const handleG = installNavigationGestures(ctxG, flagsWith('backInApp'), hostG)
  act(hostG, () => { worldG.session = 'A' })
  await settle()
  act(hostG, () => { worldG.setRight(true, 'guide-1', 'guide') })
  await settle()
  const pushesAfterGuide = hostG.history.pushes
  goBack(hostG)
  await hostG.dispatchPopstate({ type: 'popstate', state: hostG.history.state })
  await settle()
  hostG.history.forward()
  hostG.dispatch('popstate', { type: 'popstate', state: hostG.history.state })
  await settle()
  assert.equal(hostG.history.pushes, pushesAfterGuide, 'test 24 no extra nav step after popstate toward guide')
  const svcG = ctxG.get('sidebarRight')
  svcG._resetCalls()
  act(hostG, () => { worldG.setRight(true, 'guide-next', 'guide') })
  await settle()
  const replacesBefore = hostG.history.replaces
  goBack(hostG)
  await hostG.dispatchPopstate({ type: 'popstate', state: hostG.history.state })
  await settle()
  assert.ok(svcG._openTabCalls() >= 1, 'test 24 guide recreated with new id uses openTab on restore')
  assert.ok(hostG.history.replaces > replacesBefore, 'test 24 final replaceState after guide Back')
  const pushesBeforeTap = hostG.history.pushes
  hostG.dispatch('click', { type: 'click', isTrusted: true })
  await settle()
  assert.equal(hostG.history.pushes, pushesBeforeTap, 'test 24 trusted tap after restore pushes 0 new nav steps')
  handleG.stop()
}
async function test26_sidebarRight_lifecycle () {
  {
    const { host, ctx } = navigationHost()
    let polls = 0
    const prior = ctx.get.bind(ctx)
    ctx.get = (name) => {
      if (name === 'sidebarRight') {
        polls += 1
        if (polls < 3) return undefined
        return {
          isExpanded: () => false,
          toggleExpanded () {},
          mounted: { getSnapshot: () => true, subscribe: (f) => { f(); return () => {} } },
          active: () => null,
        }
      }
      return prior(name)
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    const seqBefore = host.history.state?.seq ?? 0
    await new Promise((resolve) => setTimeout(resolve, 520))
    assert.ok(polls >= 3, 'test 26 late sidebarRight polling')
    assert.ok(host.history.replaces >= 1, 'test 26 late sidebarRight polling syncs place after service mounts')
    assert.equal(host.history.state?.seq, seqBefore, 'test 26 replaceState when sidebar appears preserves seq')
    handle.stop()
  }
  {
    const { host, ctx, world } = navigationHostRight({ rightOpen: true, tabId: 'dock-a', tabKind: 'file' })
    let toggleCalls = 0
    const prior = ctx.get.bind(ctx)
    let polls = 0
    ctx.get = (name) => {
      if (name === 'sidebarRight') {
        polls += 1
        if (polls < 2) return undefined
        return {
          isExpanded: () => true,
          toggleExpanded () { toggleCalls += 1 },
          mounted: { getSnapshot: () => true, subscribe: () => () => {} },
          active: () => ({ id: 'dock-a', kind: 'file' }),
        }
      }
      return prior(name)
    }
    bind(host)
    act(host, () => { world.session = 'A' })
    await settle()
    const pushesBefore = host.history.pushes
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.equal(toggleCalls, 0, 'test 26 late sidebar sync does not close an already-open R')
    assert.equal(host.history.state.place.rightbar, 'open', 'test 26 late sync records open R from screen not history shut')
    host.dispatch('click', { type: 'click', isTrusted: true })
    await settle()
    assert.equal(host.history.pushes, pushesBefore, 'test 26 tap without screen change after late sync pushes 0 nav steps')
    handle.stop()
  }
  {
    const frame = makeShell({ collapsed: true, drawer: false })
    let rightOpen = false
    let serviceReady = false
    const log = []
    const world = { session: 'A' }
    const host = createHost({ width: 1300, coarse: true, query: (sel) => frame.query(sel) })
    const ctx = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
        if (name === 'sidebarRight') {
          if (!serviceReady) return undefined
          return {
            isExpanded: () => rightOpen,
            toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
            mounted: { getSnapshot: () => true, subscribe: (fn) => { fn(); return () => {} } },
          }
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        if (name === 'uiWorkspace') return { openSession (id) { world.session = id } }
        return undefined
      },
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('edgeSwipe'), host)
    host.dispatch('touchstart', touch(1280, 80))
    host.dispatch('touchmove', touch(1240, 82))
    assert.equal(log.filter((x) => x === 'toggleR').length, 0, 'test 26 swipe before sidebarRight service does not open R')
    serviceReady = true
    assert.equal(
      panelSwipeAction(
        { narrow: false, L: 'shut', R: 'shut', session: true },
        { direction: 'left', startX: 1280, width: 1300, mode: 'edge' },
      ),
      'openR',
      'test 26 edge left swipe from right strip opens R (§3.3)',
    )
    handle.stop()
  }
  {
    let polls = 0
    let saw15sLog = false
    const realInfo = console.info
    console.info = (...args) => {
      if (args.some((a) => typeof a === 'string' && a.includes('none after 15000'))) saw15sLog = true
      realInfo(...args)
    }
    const realNow = Date.now
    let fakeNow = realNow()
    Date.now = () => fakeNow
    const { host, ctx } = navigationHost()
    const prior = ctx.get.bind(ctx)
    ctx.get = (name) => {
      if (name === 'sidebarRight') {
        polls += 1
        return undefined
      }
      return prior(name)
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    fakeNow += 15100
    await new Promise((resolve) => setTimeout(resolve, 520))
    Date.now = realNow
    console.info = realInfo
    assert.ok(polls >= 1, 'test 26 polls until 15s cap without service')
    assert.ok(saw15sLog, 'test 26 logs sidebarRight: none after 15000 ms')
    handle.stop()
  }
  {
    let intervalTicks = 0
    const realSetInterval = globalThis.setInterval
    const realClearInterval = globalThis.clearInterval
    globalThis.setInterval = (fn, ms) => realSetInterval(() => {
      if (ms === 250) intervalTicks += 1
      fn()
    }, ms)
    globalThis.clearInterval = (id) => realClearInterval(id)
    try {
      const { host, ctx } = navigationHost()
      bind(host)
      const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
      await new Promise((resolve) => setTimeout(resolve, 350))
      const ticksAtStop = intervalTicks
      handle.stop()
      await new Promise((resolve) => setTimeout(resolve, 600))
      assert.equal(intervalTicks, ticksAtStop, 'test 26 stop() clears sidebar poll interval (no ticks after stop)')
    } finally {
      globalThis.setInterval = realSetInterval
      globalThis.clearInterval = realClearInterval
    }
  }
  {
    let sidebarGets = 0
    let mountedSubscribeCalls = 0
    const lateService = {
      isExpanded: () => false,
      toggleExpanded () {},
      active: () => ({ id: 'dock', kind: 'file' }),
      mounted: {
        getSnapshot: () => true,
        subscribe (fn) { mountedSubscribeCalls += 1; fn(); return () => {} },
      },
    }
    const placeLate = {
      panel: 'open', session: 'B', panelId: null, settings: null, rightbar: 'open', rightbarTab: { id: 'dock', kind: 'file' },
    }
    const historyLate = createHistory({ ma: 'nav', place: placeLate, seq: 2 })
    historyLate.pushState({ ma: 'nav', place: { ...placeLate, session: 'B' }, seq: 3 }, '', 'https://example.test/app')
    const frameLate = makeShell({ collapsed: false, drawer: false })
    const hostLate = createHost({
      history: historyLate,
      width: 390,
      coarse: true,
      displayMode: 'standalone',
      query: (sel) => frameLate.query(sel),
    })
    const ctxLate = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () {} }
        if (name === 'sidebarRight') {
          sidebarGets += 1
          if (sidebarGets < 5) return undefined
          return lateService
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { B: { id: 'B', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        if (name === 'uiWorkspace') return { openSession () {} }
        return undefined
      },
    }
    bind(hostLate)
    historyLate.pushState({ ma: 'nav', place: { ...placeLate, session: 'A' }, seq: 4 }, '', historyLate.lastHref)
    const handleLate = installNavigationGestures(ctxLate, flagsWith('backInApp'), hostLate)
    goBack(hostLate)
    assert.equal(mountedSubscribeCalls, 0, 'test 26 applyNavigationPlace mounts subscribe from snap only (no live re-read)')
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.ok(sidebarGets >= 5, 'test 26 poll path eventually sees sidebarRight after late mount')
    handleLate.stop()
  }
  {
    const placeB = {
      panel: 'open', session: 'B', panelId: null, settings: null, rightbar: 'open', rightbarTab: { id: 'dock', kind: 'file' },
    }
    const history = createHistory({ ma: 'nav', place: placeB, seq: 2 })
    history.pushState({ ma: 'nav', place: { ...placeB, session: 'B' }, seq: 3 }, '', 'https://example.test/app')
    let serviceAvailable = false
    let toggleCalls = 0
    let rightExpanded = false
    const frame = makeShell({ collapsed: false, drawer: false })
    const host = createHost({
      history,
      width: 390,
      coarse: true,
      displayMode: 'standalone',
      query: (sel) => frame.query(sel),
    })
    const ctx = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () {} }
        if (name === 'sidebarRight') {
          if (!serviceAvailable) return undefined
          return {
            isExpanded: () => rightExpanded,
            toggleExpanded () { toggleCalls += 1; rightExpanded = !rightExpanded },
            mounted: { getSnapshot: () => true, subscribe: (fn) => { fn(); return () => {} } },
            active: () => ({ id: 'dock', kind: 'file' }),
          }
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { B: { id: 'B', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        if (name === 'uiWorkspace') return { openSession (id) {} }
        return undefined
      },
    }
    bind(host)
    history.pushState({ ma: 'nav', place: { ...placeB, session: 'A' }, seq: 4 }, '', history.lastHref)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    goBack(host)
    await settle()
    await new Promise((resolve) => queueMicrotask(resolve))
    assert.equal(host.history.state.place.rightbar, 'open', 'test 26 Back to rightbar:open before service keeps target rightbar')
    serviceAvailable = true
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.equal(host.history.state.place.rightbar, 'open', 'test 26 late sidebarRight sync keeps history rightbar from Back target')
    assert.ok(toggleCalls >= 1, 'test 26 applyNavigationPlace toggles R when service appears on Back')
    handle.stop()
  }
  {
    const { host, ctx, world } = navigationHostRight({ rightOpen: false })
    let hidden = false
    const prior = ctx.get.bind(ctx)
    ctx.get = (name) => (name === 'sidebarRight' && hidden ? undefined : prior(name))
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await new Promise((resolve) => setTimeout(resolve, 300))
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.setRight(true, 'dock-1') })
    await settle()
    act(host, () => { world.setRight(false) })
    await settle()
    assert.equal(prior('sidebarRight').isExpanded(), false, 'test 26 P3 R shut before Back')
    hidden = true
    goBack(host)
    await settle()
    hidden = false
    await new Promise((resolve) => setTimeout(resolve, 700))
    assert.equal(prior('sidebarRight').isExpanded(), true, 'test 26 P3 Back to R-open step reopens R when service returns')
    handle.stop()
  }
}
async function test_edge_close_R_middle_and_anywhere_both_open () {
  {
    const frame = makeShell({ collapsed: true, drawer: false })
    let rightOpen = true
    const log = []
    const host = createHost({ width: 1200, coarse: true, query: (sel) => frame.query(sel) })
    const ctx = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
        if (name === 'sidebarRight') {
          return {
            isExpanded: () => rightOpen,
            toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
            mounted: { getSnapshot: () => true, subscribe: () => () => {} },
          }
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        return undefined
      },
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('edgeSwipe'), host)
    host.dispatch('touchstart', touch(600, 80))
    host.dispatch('touchmove', touch(680, 82))
    assert.deepEqual(log, ['toggleR'], 'test edge: L shut R open close from middle')
    handle.stop()
  }
  {
    const frame = makeShell({ collapsed: false, drawer: false })
    let rightOpen = true
    const log = []
    const host = createHost({ width: 1200, coarse: true, query: (sel) => frame.query(sel) })
    const ctx = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () { log.push('toggle'); frame.collapsed = !frame.collapsed } }
        if (name === 'sidebarRight') {
          return {
            isExpanded: () => rightOpen,
            toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
            mounted: { getSnapshot: () => true, subscribe: () => () => {} },
          }
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        return undefined
      },
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
    host.dispatch('touchstart', touch(600, 80))
    host.dispatch('touchmove', touch(680, 82))
    assert.deepEqual(log, ['toggleR'], 'test anywhere: both open swipe right closes R')
    handle.stop()
  }
}
async function test25_overlayLifecycle () {
  {
    const { host, ctx, world } = navigationHost()
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    assert.ok(host.mutationObservers.length > 0, 'test 25 V1 mutation observer')
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    const navSessions = () => host.history.places().filter((row) => row.ma === 'nav').map((row) => row.session)
    assert.deepEqual(navSessions(), [null, 'A', 'B'], 'test 25 V1 nav stack [A, B] before overlay')
    const dialog = fakeOverlay({}, host.document)
    host.document.querySelectorAll = () => [dialog]
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.state.ma, 'overlay', 'test 25 V1 overlay push on B')
    assert.equal(host.history.state.place.session, 'B', 'test 25 V1 overlay stub keeps B on stack')
    const obsBeforeStop = host.mutationObservers.length
    handle.stop()
    assert.equal(host.mutationObservers.length, 0, 'test 25 V1 overlay observer disconnected on stop')
    assert.ok(obsBeforeStop > 0, 'test 25 V1 had live observer before stop')
  }
  const clockSwallow = installFakeNow()
  try {
    const host = createHost()
    bind(host)
    const handle = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), host)
    const dialog = fakeOverlay({}, host.document)
    host.document.querySelectorAll = () => [dialog]
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    goBack(host)
    await settle()
    let backKeyBlocked = false
    host.dispatch('keydown', {
      type: 'keydown',
      key: 'ArrowLeft',
      isTrusted: true,
      preventDefault () { backKeyBlocked = true },
      stopImmediatePropagation () {},
    })
    assert.equal(backKeyBlocked, true, 'test 25 K8 swallow blocks navigation keys during active swallow')
    let ctrlBlocked = false
    host.dispatch('keydown', {
      type: 'keydown',
      key: 'ArrowLeft',
      ctrlKey: true,
      isTrusted: true,
      preventDefault () { ctrlBlocked = true },
      stopImmediatePropagation () {},
    })
    assert.equal(ctrlBlocked, true, 'test 25 V1 swallow blocks Ctrl+navigation keys during active swallow')
    let blockedPrintable = false
    host.dispatch('keydown', {
      type: 'keydown',
      key: 'a',
      isTrusted: true,
      preventDefault () { blockedPrintable = true },
    })
    assert.equal(blockedPrintable, false, 'test 25 K8a printable keydown not blocked during overlay swallow')
    const beforeSwallow = host.history.pushes
    dialog.disconnect()
    host.document.querySelectorAll = () => []
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.pushes, beforeSwallow, 'test 25 V2 dialog gone during swallow does not push overlay stub')
    const dialogB = fakeOverlay({}, host.document)
    host.document.querySelectorAll = () => [dialogB]
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.pushes, beforeSwallow, 'test 25 V4 swallow queues overlay stub (NV2)')
    const pushesQueuedNv2 = host.history.pushes
    for (let tick = 0; tick < 6 && host.history.pushes <= pushesQueuedNv2; tick += 1) clockSwallow.advance(1000)
    assert.ok(host.history.pushes > pushesQueuedNv2, 'test 25 stub lands after swallow end (NV2)')
    const afterSwallow = host.history.pushes
    dialogB.disconnect()
    host.document.querySelectorAll = () => []
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.ok(host.history.goCalls.length >= 1 || host.history.replaces >= 1, 'test 25 V3 disappear go or nav replace')
    clockSwallow.advance(5000)
    const pushesAfter5s = host.history.pushes
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.pushes, pushesAfter5s, 'test 25 stuck swallow safety after 5s without new overlay transition')
    handle.stop()
  } finally {
    clockSwallow.restore()
  }
  {
    const clock = installFakeNow()
    try {
      const { host: hostLost, ctx: ctxLost, world: worldLost } = navigationHost({
        history: createHistory(undefined, { deferGoIndex: true }),
      })
      bind(hostLost)
      const handleLost = installNavigationGestures(ctxLost, flagsWith('backInApp'), hostLost)
      act(hostLost, () => { worldLost.session = 'A' })
      await settle()
      act(hostLost, () => { worldLost.session = 'B' })
      await settle()
      const dialog = fakeOverlay({}, hostLost.document, { escapesToClose: 0 })
      hostLost.document.querySelectorAll = () => [dialog]
      hostLost.dispatch('click', { type: 'click', isTrusted: true })
      hostLost.mutate(hostLost.document.documentElement, [{ type: 'childList' }])
      await settle()
      assert.equal(hostLost.history.state.ma, 'overlay', 'test 25 lost popstate: overlay stub on stack before go(-1)')
      const expectSeq = hostLost.history.state.seq
      const pushesBeforeClose = hostLost.history.pushes
      dialog.disconnect()
      hostLost.document.querySelectorAll = () => []
      hostLost.mutate(hostLost.document.documentElement, [{ type: 'childList' }])
      await settle()
      const pushesBeforeQueue = hostLost.history.pushes
      const dialogQueued = fakeOverlay({}, hostLost.document, { escapesToClose: 0 })
      hostLost.document.querySelectorAll = () => [dialogQueued]
      hostLost.mutate(hostLost.document.documentElement, [{ type: 'childList' }])
      await settle()
      assert.equal(hostLost.history.pushes, pushesBeforeQueue, 'test 25 lost popstate: overlay open during swallow stays queued before timer')
      assert.equal(hostLost.history.pushes, pushesBeforeClose, 'test 25 lost popstate: pre-go(-1) stub is not the queued flush proof')
      hostLost.history.go(-1)
      assert.equal(hostLost.history.state.seq, expectSeq, 'test 25 lost popstate: history.state stays at expectSeq with no popstate event')
      clock.advance(1000)
      await settle()
      assert.equal(hostLost.history.pushes, pushesBeforeQueue + 1, 'test 25 lost popstate: one overlay stub after 1000ms swallow flush')
      assert.equal(hostLost.history.state.ma, 'overlay', 'test 25 lost popstate: queued stub is on screen after swallow flush')
      handleLost.stop()
    } finally {
      clock.restore()
    }
  }
  {
    const clock = installFakeNow()
    try {
      const { host: hostLate, ctx: ctxLate, world: worldLate } = navigationHost({
        history: createHistory(undefined, { deferGoIndex: true }),
      })
      bind(hostLate)
      const handleLate = installNavigationGestures(ctxLate, flagsWith('backInApp'), hostLate)
      act(hostLate, () => { worldLate.session = 'A' })
      await settle()
      act(hostLate, () => { worldLate.session = 'B' })
      await settle()
      const dialog = fakeOverlay({}, hostLate.document, { escapesToClose: 0 })
      hostLate.document.querySelectorAll = () => [dialog]
      hostLate.dispatch('click', { type: 'click', isTrusted: true })
      hostLate.mutate(hostLate.document.documentElement, [{ type: 'childList' }])
      await settle()
      goBack(hostLate)
      await settle()
      const expectSeq = hostLate.history.state.seq
      const pushesAfterOverlayBack = hostLate.history.pushes
      hostLate.history.go(-1)
      assert.equal(hostLate.history.state.seq, expectSeq, 'test 25 late popstate: history.state stays at expectSeq until late popstate')
      clock.advance(1500)
      const lateNav = { ma: 'nav', place: { ...hostLate.history.state.place, session: 'A' }, seq: expectSeq - 3 }
      hostLate.dispatch('popstate', { type: 'popstate', state: lateNav })
      await settle()
      assert.equal(hostLate.history.places().filter((row) => row.ma === 'overlay').length, 1, 'test 25 late popstate: exactly one overlay stub (overlayMarks === 1)')
      assert.equal(hostLate.history.length, 4, 'test 25 late popstate: stack depth [_,A,B,overlay]')
      assert.equal(hostLate.history.pushes, pushesAfterOverlayBack, 'test 25 late popstate: late popstate does not push a duplicate overlay stub')
      hostLate.history.commitGoIndex?.()
      assert.equal(hostLate.history.state.ma, 'nav', 'test 25 late popstate: deferred go index applies after consume')
      handleLate.stop()
    } finally {
      clock.restore()
    }
  }
  {
    const clock = installFakeNow()
    try {
      const hostLate = createHost()
      bind(hostLate)
      const handleLate = installNavigationGestures(layoutCtx([]), flagsWith('backInApp'), hostLate)
      hostLate.dispatch('click', { type: 'click', isTrusted: true })
      clock.advance(1501)
      const overlays = []
      hostLate.document.querySelectorAll = () => overlays
      const lateDialog = fakeOverlay({}, hostLate.document)
      overlays.push(lateDialog)
      hostLate.mutate(hostLate.document.documentElement, [{ type: 'childList' }])
      await settle()
      assert.equal(hostLate.history.pushes, 0, 'test 25 M4 activation window: overlay after 1500ms has no stub')
      handleLate.stop()
    } finally {
      clock.restore()
    }
  }
  {
    const clockRace = installFakeNow()
    try {
      const { host: hostB1, ctx: ctxB1, world: worldB1 } = navigationHost()
      bind(hostB1)
      const handleB1 = installNavigationGestures(ctxB1, flagsWith('backInApp'), hostB1)
      act(hostB1, () => { worldB1.session = 'A' })
      await settle()
      const dialogRace = fakeOverlay({}, hostB1.document, { escapesToClose: 0 })
      hostB1.document.querySelectorAll = () => [dialogRace]
      hostB1.dispatch('click', { type: 'click', isTrusted: true, timeStamp: clockRace.now() })
      hostB1.mutate(hostB1.document.documentElement, [{ type: 'childList' }])
      await settle()
      goBack(hostB1)
      await settle()
      assert.equal(worldB1.session, 'A', 'test 25 B* screen still A while swallow active')
      const pushesBeforeRace = hostB1.history.pushes
      act(hostB1, () => { worldB1.session = 'B' })
      assert.equal(hostB1.history.pushes, pushesBeforeRace, 'test 25 B* deferred push during swallow')
      const dialogBstar = fakeOverlay({}, hostB1.document, { escapesToClose: 0 })
      hostB1.document.querySelectorAll = () => [dialogRace, dialogBstar]
      hostB1.mutate(hostB1.document.documentElement, [{ type: 'childList' }])
      await settle()
      for (let tick = 0; tick < 6 && hostB1.history.pushes <= pushesBeforeRace + 1; tick += 1) clockRace.advance(1000)
      await settle()
      const rows = hostB1.history.places()
      assert.equal(rows.length, 4, 'test 25 B* stack depth [_,A,B,B*]')
      assert.equal(rows[1].session, 'A', 'test 25 B* keeps session A on stack')
      assert.equal(rows[2].session, 'B', 'test 25 B* records session B during swallow')
      assert.equal(rows[3].session, 'B', 'test 25 B* overlay stub session B')
      assert.equal(hostB1.history.state.ma, 'overlay', 'test 25 B* top is overlay stub')
      assert.ok(hostB1.history.pushes > pushesBeforeRace, 'test 25 B* overlay stub pushed after swallow with session B')
      assert.equal(hostB1.history.state.ma, 'overlay', 'test 25 B* top entry is overlay stub')
      assert.equal(hostB1.history.state.place.session, 'B', 'test 25 B* stub place session B')
      handleB1.stop()
    } finally {
      clockRace.restore()
    }
  }
}
async function test27_nav_back_pause_and_forward () {
  for (const gap of [1100, 1300, 1500]) {
    const { host, ctx, world } = navigationHostRight({
      realisticPopstate: true,
      width: 390,
      drawer: true,
      coarse: true,
    })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp', 'swipeAnywhere'), host)
    const rightOpen = () => ctx.get('sidebarRight').isExpanded()
    const histRightOpen = () => host.history.state.place.rightbar === 'open'
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.setRight(true, 'dock-1') })
    await settle()
    act(host, () => { world.setRight(false) })
    await settle()
    assert.equal(rightOpen(), false, `test 27 N1 R gap ${gap}ms: R closed on screen before Back sequence`)
    assert.equal(histRightOpen(), false, `test 27 N1 R gap ${gap}ms: history R shut before Back sequence`)
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, gap))
    assert.equal(
      rightOpen(),
      histRightOpen(),
      `test 27 N1 R-only Back pause ${gap}ms: screen R matches history after first Back`,
    )
    assert.equal(rightOpen(), true, `test 27 N1 R-only first Back reopens R on screen (gap ${gap}ms)`)
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(
      rightOpen(),
      histRightOpen(),
      `test 27 N1 R-only Back pause ${gap}ms: second Back applies to screen R`,
    )
    assert.equal(world.session, 'A', `test 27 N1 R-only second Back does not change session (gap ${gap}ms)`)
    handle.stop()
  }
  for (const gap of [1100, 1300, 1800]) {
    const { host, ctx, world } = navigationHost({ realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    act(host, () => { world.session = 'A' })
    await settle()
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, gap))
    assert.equal(
      world.session,
      host.history.state.place.session,
      `test 27 N1 Back pause ${gap}ms then stack: screen matches history after first Back`,
    )
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 50))
    assert.equal(
      world.session,
      host.history.state.place.session,
      `test 27 N1 Back pause ${gap}ms: second Back applies to screen`,
    )
    handle.stop()
  }
  {
    const gap = 1300
    const { host, ctx, world } = navigationHost({ realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    act(host, () => { world.session = 'A' })
    await settle()
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, gap))
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, gap))
    assert.equal(world.session, host.history.state.place.session, 'test 27 N1 Back Back pause: screen matches history before Forward')
    host.history.forward()
    await new Promise((resolve) => setTimeout(resolve, gap))
    assert.equal(world.session, host.history.state.place.session, 'test 27 N1 first Forward applies to screen')
    host.history.forward()
    await new Promise((resolve) => setTimeout(resolve, gap))
    assert.equal(world.session, host.history.state.place.session, 'test 27 N1 second Forward applies to screen')
    handle.stop()
  }
  {
    const clock = installFakeNow()
    try {
      const { host, ctx, world } = navigationHost()
      bind(host)
      const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
      act(host, () => { world.session = 'A' })
      await settle()
      act(host, () => { world.session = 'B' })
      await settle()
      const pushesBeforeStale = host.history.pushes
      const staleNav = {
        ma: 'nav',
        place: { ...host.history.state.place, session: 'A' },
        seq: (host.history.state.seq ?? 0) - 3,
      }
      host.dispatch('popstate', { type: 'popstate', state: staleNav })
      await settle()
      clock.advance(1000)
      await settle()
      act(host, () => { world.session = 'C' })
      await settle()
      assert.ok(
        host.history.pushes > pushesBeforeStale,
        'test 27 N1 stale seq pop does not spuriously swallow so session C records',
      )
      handle.stop()
    } finally {
      clock.restore()
    }
  }
  assert.equal(
    panelSwipeAction(
      { narrow: false, L: 'open', R: 'shut', session: true },
      { direction: 'right', startX: 1190, width: 1200, mode: 'anywhere' },
    ),
    null,
    'test 27 N2 anywhere wide L open swipe right from right strip does not open R',
  )
  {
    const frame = makeShell({ collapsed: false, drawer: false })
    let rightOpen = false
    const log = []
    const host = createHost({ width: 1200, coarse: true, query: (sel) => frame.query(sel) })
    const ctx = {
      get (name) {
        if (name === 'layout') return { toggleSidebar () { log.push('toggle') } }
        if (name === 'sidebarRight') {
          return {
            isExpanded: () => rightOpen,
            toggleExpanded () { log.push('toggleR'); rightOpen = !rightOpen },
            mounted: { getSnapshot: () => true, subscribe: () => () => {} },
          }
        }
        if (name === 'sessions') return { list: { getSnapshot: () => ({ byId: { A: { id: 'A', retainedBy: { mainView: 1 } } } }), subscribe: () => () => {} } }
        return undefined
      },
    }
    bind(host)
    frame.collapsed = false
    const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
    log.length = 0
    host.dispatch('touchstart', touch(1190, 80))
    host.dispatch('touchmove', touch(1270, 82))
    assert.deepEqual(log, [], 'test 27 N2 listener: swipe right from right strip does not open R when L is open')
    handle.stop()
  }
}
async function test28_command_listbox_overlay_back () {
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHostRight({
      userActivation: ua,
      realisticPopstate: true,
      width: 390,
      drawer: true,
      coarse: true,
    })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.setRight(true, 'dock-1') })
    await settle()
    const listbox = fakeOverlay({ 'data-trigger-menu': '' }, host.document, { escapesToClose: 1 })
    const overlays = [listbox]
    host.document.querySelectorAll = overlayList(overlays)
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.state.ma, 'overlay', 'test 28 command trigger menu overlay records history stub')
    const sessionBefore = world.session
    const rightBefore = ctx.get('sidebarRight').isExpanded()
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 200))
    assert.equal(listbox.isConnected, false, 'test 28 Back closes command menu overlay')
    assert.equal(world.session, sessionBefore, 'test 28 Back over listbox does not change session')
    assert.equal(ctx.get('sidebarRight').isExpanded(), rightBefore, 'test 28 Back over listbox keeps R on screen')
    assert.equal(host.history.state.place.session, sessionBefore, 'test 28 Back over listbox keeps history session')
    assert.equal(host.history.state.place.rightbar, 'open', 'test 28 Back over listbox does not peel R-open nav step')
    handle.stop()
  }
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHostRight({
      userActivation: ua,
      realisticPopstate: true,
      width: 390,
      drawer: true,
      coarse: true,
    })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    const menuShell = {
      isConnected: true,
      attrs: {},
      getAttribute (n) { return this.attrs[n] ?? null },
      parent: null,
      dispatchEvent () { return true },
      disconnect () { this.isConnected = false },
    }
    host.document.querySelectorAll = overlayList([menuShell])
    host.dispatch('click', { type: 'click', isTrusted: true })
    menuShell.attrs['data-trigger-menu'] = ''
    host.mutate(host.document.documentElement, [{ type: 'attributes', attributeName: 'data-trigger-menu' }])
    await settle()
    assert.equal(host.history.state.ma, 'overlay', 'test 28 data-trigger-menu attribute change records overlay stub')
    handle.stop()
  }
  assert.ok(
    !isGestureOverlayNode({
      getAttribute (n) {
        if (n === 'role') return 'listbox'
        if (n === 'aria-label') return 'Sessions'
        return null
      },
      isConnected: true,
    }),
    'test 28 static aria-labelled listbox is not a gesture overlay',
  )
  assert.ok(
    isGestureOverlayNode({
      getAttribute (n) {
        if (n === 'data-trigger-menu') return ''
        return null
      },
      isConnected: true,
    }),
    'test 28 data-trigger-menu counts as gesture overlay',
  )
}
async function test29_listbox_not_overlay_static_and_picker () {
  function mkDockedPicker (host, mode) {
    const popover = fakeOverlay({ role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Time' }, host.document, { escapesToClose: 999 })
    popover.querySelector = (sel) => (sel === '[role="listbox"]' && popover.isConnected ? {} : null)
    const orig = popover.dispatchEvent.bind(popover)
    popover.dispatchEvent = (e) => {
      orig(e)
      if (e?.key === 'Escape') {
        const close = () => {
          popover.disconnect()
          host.mutate(host.document.documentElement, [{ type: 'childList' }])
        }
        if (mode === 'sync') close()
        else if (mode === 'micro') queueMicrotask(close)
      }
      return true
    }
    return popover
  }
  {
    const { host, ctx, world } = navigationHost({ realisticPopstate: true })
    enableRealisticPopstate(host)
    const lb = fakeOverlay({ role: 'listbox', 'aria-label': 'Sessions' }, host.document, { escapesToClose: 999 })
    host.document.querySelectorAll = overlayList([lb])
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    host.dispatch('click', { type: 'click', isTrusted: true })
    act(host, () => { world.session = 'B' })
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 200))
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(world.session, 'A', 'test 29 static aria-labelled listbox: Back from B lands on A')
    handle.stop()
  }
  {
    const { log, host, ctx, world } = navigationHostRight({ drawer: true, width: 390, coarse: true, rightOpen: false })
    const lb = fakeOverlay({ role: 'listbox', 'aria-label': 'Sessions' }, host.document, { escapesToClose: 999 })
    host.document.querySelectorAll = overlayList([lb])
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('swipeAnywhere'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    host.dispatch('touchstart', touch(380, 300))
    host.dispatch('touchmove', touch(250, 302))
    host.dispatch('touchend', touch(250, 302))
    await settle()
    assert.equal(ctx.get('sidebarRight').isExpanded(), true, 'test 29 static listbox: left swipe from right edge still opens R')
    handle.stop()
  }
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    const popover = fakeOverlay({ role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Time' }, host.document, { escapesToClose: 1 })
    const cols = []
    const closeAll = () => {
      for (const c of cols) c.disconnect()
      popover.disconnect()
    }
    popover.querySelector = (sel) => (sel === '[role="listbox"]' && cols.some((c) => c.isConnected) ? cols[0] : null)
    for (const l of ['Hour', 'Minute', 'AM/PM']) {
      cols.push(fakeOverlay({ role: 'listbox', 'aria-label': l }, host.document, { escapesToClose: 999 }))
    }
    host.document.querySelectorAll = overlayList([popover])
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    assert.equal(host.history.state.ma, 'overlay', 'test 29 picker columns: one overlay stub for multi-column popover')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(popover.isConnected, false, 'test 29 picker Back closes non-modal popover')
    assert.equal(world.session, 'B', 'test 29 picker Back keeps screen on B')
    assert.equal(host.history.state?.place?.session, 'B', 'test 29 picker history top B after Back')
    assert.equal(host.history.state.ma, 'nav', 'test 29 picker Back returns to nav stub not dead overlay')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(world.session, 'A', 'test 29 picker next Back lands on A')
    handle.stop()
  }
  async function pickerAsyncEscapeBack (withStub) {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    const popover = fakeOverlay({ role: 'dialog', 'aria-modal': 'false', 'aria-label': 'Time' }, host.document, { escapesToClose: 999 })
    popover.querySelector = (sel) => (sel === '[role="listbox"]' && popover.isConnected ? {} : null)
    const orig = popover.dispatchEvent.bind(popover)
    popover.dispatchEvent = (e) => {
      orig(e)
      if (e?.key === 'Escape') {
        queueMicrotask(() => {
          popover.disconnect()
          host.mutate(host.document.documentElement, [{ type: 'childList' }])
        })
      }
      return true
    }
    host.document.querySelectorAll = overlayList([popover])
    host.document.activeElement = popover
    ua.isActive = withStub
    if (withStub) {
      host.dispatch('click', { type: 'click', isTrusted: true })
    }
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    ua.isActive = true
    if (withStub) assert.equal(host.history.state.ma, 'overlay', 'test 29 PA picker with activation records overlay stub')
    host.history.back()
    await settle()
    await new Promise((resolve) => queueMicrotask(() => queueMicrotask(resolve)))
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(popover.isConnected, false, 'test 29 PA picker closed by Back')
    assert.equal(world.session, 'B', 'test 29 PA Back over picker keeps screen B')
    assert.equal(host.history.state?.place?.session, 'B', 'test 29 PA history B after Back over async picker')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(world.session, 'A', 'test 29 PA next Back lands on A')
    handle.stop()
  }
  await pickerAsyncEscapeBack(true)
  await pickerAsyncEscapeBack(false)
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const pre = mkDockedPicker(host, 'micro')
    host.document.querySelectorAll = overlayList([pre])
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    host.history.back()
    await settle()
    await new Promise((resolve) => queueMicrotask(() => queueMicrotask(resolve)))
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(pre.isConnected, false, 'test 29 pre-install docked picker: Back closes microtask Escape shell')
    assert.equal(world.session, 'B', 'test 29 pre-install docked picker: Back keeps screen on B')
    assert.equal(host.history.state?.place?.session, 'B', 'test 29 pre-install docked picker: history top B')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 300))
    assert.equal(world.session, 'A', 'test 29 pre-install docked picker: next Back lands on A')
    handle.stop()
  }
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    function mkDockedPickerStale (host, stubborn) {
      const popover = fakeOverlay({ role: 'dialog', 'aria-modal': 'false' }, host.document, { escapesToClose: 999 })
      popover.querySelector = (sel) => (sel === '[role="listbox"]' && popover.isConnected ? {} : null)
      const orig = popover.dispatchEvent.bind(popover)
      popover.dispatchEvent = (e) => {
        if (stubborn && e?.key === 'Escape') return true
        orig(e)
        if (e?.key === 'Escape') {
          queueMicrotask(() => {
            popover.disconnect()
            host.mutate(host.document.documentElement, [{ type: 'childList' }])
          })
        }
        return true
      }
      return popover
    }
    let overlays = []
    host.document.querySelectorAll = (sel) => overlayList(overlays)(sel)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    const stubborn = mkDockedPickerStale(host, true)
    overlays = [stubborn]
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 400))
    stubborn.disconnect()
    overlays = []
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await new Promise((resolve) => setTimeout(resolve, 1700))
    const popover = mkDockedPickerStale(host, false)
    overlays = [popover]
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    host.history.back()
    await settle()
    await new Promise((resolve) => queueMicrotask(() => queueMicrotask(resolve)))
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(popover.isConnected, false, 'test 29 stale peel flag cleared: Back closes async picker')
    assert.equal(world.session, 'B', 'test 29 stale peel flag cleared: Back over picker keeps screen B')
    assert.equal(host.history.state?.place?.session, 'B', 'test 29 stale peel flag cleared: history B after Back')
    handle.stop()
  }
  {
    const ua = { isActive: true }
    const { host, ctx, world } = navigationHost({ userActivation: ua, realisticPopstate: true })
    enableRealisticPopstate(host)
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    act(host, () => { world.session = 'B' })
    await settle()
    const popover = fakeOverlay({ role: 'dialog', 'aria-modal': 'false' }, host.document, { escapesToClose: 999 })
    popover.querySelector = (sel) => (sel === '[role="listbox"]' && popover.isConnected ? {} : null)
    host.document.querySelectorAll = overlayList([popover])
    host.dispatch('click', { type: 'click', isTrusted: true })
    host.mutate(host.document.documentElement, [{ type: 'childList' }])
    await settle()
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(world.session, 'A', 'test 29 stubborn non-modal picker: second Back lands on A')
    handle.stop()
  }
  {
    const { host, ctx, world } = navigationHost({ realisticPopstate: true })
    enableRealisticPopstate(host)
    const docked = fakeOverlay({ role: 'dialog', 'aria-modal': 'false' }, host.document, { escapesToClose: 999 })
    docked.querySelector = (sel) => (sel === '[role="listbox"]' ? {} : null)
    host.document.querySelectorAll = overlayList([docked])
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    act(host, () => { world.session = 'A' })
    await settle()
    host.dispatch('click', { type: 'click', isTrusted: true })
    act(host, () => { world.session = 'B' })
    await settle()
    await new Promise((resolve) => setTimeout(resolve, 200))
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(world.session, 'B', 'test 29 static non-modal dialog with listbox: first Back stays on B')
    assert.ok(docked.isConnected, 'test 29 static non-modal dialog with listbox: stubborn shell open until peel')
    host.history.back()
    await new Promise((resolve) => setTimeout(resolve, 1300))
    assert.equal(world.session, 'A', 'test 29 static non-modal dialog with listbox: peel Back lands on A')
    handle.stop()
  }
  assert.ok(
    isGestureOverlayNode({
      getAttribute (n) {
        if (n === 'role') return 'dialog'
        if (n === 'aria-modal') return 'false'
        return null
      },
      querySelector () { return {} },
      isConnected: true,
    }),
    'test 29 NM rule: non-modal dialog with listbox is gesture overlay',
  )
}
function homeBackHost (options = {}) {
  const base = navigationHost(options)
  const { log, frame, world, host } = base
  const workspace = {
    startSession () {
      log.push('new')
      world.session = 'draft'
      world.blank = true
    },
    openSession (id) { log.push(['session', id]); world.session = id; world.blank = false },
    clearMain () { log.push('clear'); world.session = null; world.blank = false },
  }
  const ctx = {
    get (name) {
      if (name === 'layout') return base.ctx.get('layout')
      if (name === 'uiWorkspace') return workspace
      if (name === 'sessions') {
        return {
          list: {
            getSnapshot () {
              if (world.session == null) return { byId: {} }
              return {
                byId: {
                  [world.session]: {
                    id: world.session,
                    retainedBy: { mainView: 1 },
                    blank: world.blank === true,
                  },
                },
              }
            },
            subscribe () { return () => {} },
          },
        }
      }
      return undefined
    },
  }
  return { log, frame, world, host, ctx }
}

async function test30_back_home_or_leave () {
  {
    const { host, ctx, log } = homeBackHost()
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    assert.equal(host.history.pushes, 0, 'test 30 a plain screen does not trap Back')
    assert.equal(goBack(host).exited, true, 'test 30 Back with nothing open leaves the app')
    assert.equal(log.includes('new'), false, 'test 30 leaving does not open a chat')
    handle.stop()
  }
  {
    const { host, ctx, world, log } = homeBackHost()
    world.session = 'A'
    world.blank = false
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    assert.equal(host.history.pushes, 0, 'test 30 an open chat is not a Back step')
    assert.equal(goBack(host).exited, true, 'test 30 Back on an open chat leaves the app')
    assert.equal(log.includes('new'), false, 'test 30 that Back does not create a chat')
    handle.stop()
  }
  {
    const { host, ctx, frame, world, log } = homeBackHost()
    frame.collapsed = false
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    assert.equal(host.history.state?.dshMobileAccessBack, 1, 'test 30 an open chat list traps Back')
    assert.ok(String(host.history.lastHref).includes('#dsh-ma-back'), 'test 30 the trap is its own history entry')
    const step = goBack(host)
    assert.notEqual(step.exited, true, 'test 30 Back with the chat list open stays in the app')
    assert.equal(frame.collapsed, true, 'test 30 that Back closes the chat list')
    assert.equal(log.includes('new'), false, 'test 30 closing the list does not open a chat')
    assert.equal(world.session, null)
    assert.equal(goBack(host).exited, true, 'test 30 the next Back leaves the app')
    handle.stop()
  }
  {
    const { host, ctx, frame, world, log } = homeBackHost()
    world.session = 'A'
    world.blank = false
    frame.collapsed = false
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    goBack(host)
    assert.equal(frame.collapsed, true, 'test 30 the first Back only closes the list')
    assert.equal(world.session, 'A', 'test 30 the chat stays open')
    assert.equal(log.includes('new'), false, 'test 30 closing the list does not create a chat')
    assert.equal(goBack(host).exited, true, 'test 30 the next Back leaves the app')
    handle.stop()
  }
  {
    const { host, ctx, frame } = homeBackHost()
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    host.dispatch('click', { type: 'click', isTrusted: true })
    frame.collapsed = false
    await settle()
    assert.equal(host.history.state?.dshMobileAccessBack, 1, 'test 30 a chat list opened after the click still traps Back')
    const step = goBack(host)
    assert.notEqual(step.exited, true, 'test 30 Back closes the late list and stays')
    assert.equal(frame.collapsed, true)
    frame.collapsed = false
    host.dispatch('click', { type: 'click', isTrusted: true })
    await settle()
    assert.equal(host.history.state?.dshMobileAccessBack, 1, 'test 30 opening the list again traps Back again')
    assert.notEqual(goBack(host).exited, true, 'test 30 the second Back closes the list instead of leaving')
    assert.equal(frame.collapsed, true)
    handle.stop()
  }
  {
    const { host, ctx, frame, world } = homeBackHost()
    frame.collapsed = false
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    host.history.back()
    assert.notEqual(host.history.state?.dshMobileAccessBack, 1, 'test 30 the browser dropped the menu step without popstate')
    frame.collapsed = false
    host.dispatch('click', { type: 'click', isTrusted: true })
    await settle()
    assert.equal(host.history.state?.dshMobileAccessBack, 1, 'test 30 the open list arms Back again')
    const step = goBack(host)
    assert.notEqual(step.exited, true, 'test 30 Back closes the list instead of leaving')
    assert.equal(frame.collapsed, true)
    assert.equal(world.session, null)
    handle.stop()
  }
  {
    const { host, ctx, frame, log } = homeBackHost()
    frame.collapsed = false
    const made = []
    host.window.CloseWatcher = class {
      constructor () {
        this.listeners = []
        made.push(this)
      }
      addEventListener (_type, fn) { this.listeners.push(fn) }
      destroy () { this.destroyed = true }
      fire () { for (const fn of this.listeners) fn() }
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    await settle()
    assert.equal(made.length, 1, 'test 30 an open drawer registers the system Back')
    assert.equal(host.history.pushes, 0, 'test 30 the system Back does not need a history step')
    made[0].fire()
    await settle()
    assert.equal(frame.collapsed, true, 'test 30 system Back closes the drawer')
    assert.equal(host.history.backCalls.length, 0, 'test 30 that Back does not leave the app')
    assert.equal(log.includes('new'), false)
    frame.collapsed = false
    host.dispatch('click', { type: 'click', isTrusted: true })
    await settle()
    assert.equal(made.length, 2, 'test 30 opening the drawer again registers Back again')
    made[1].fire()
    await settle()
    assert.equal(frame.collapsed, true)
    assert.equal(host.history.backCalls.length, 0, 'test 30 the second system Back stays in the app')
    handle.stop()
  }
  {
    const { host, ctx, world, log } = homeBackHost()
    world.session = 'A'
    world.blank = false
    let rightOpen = false
    const previousGet = ctx.get.bind(ctx)
    ctx.get = (name) => {
      if (name === 'sidebarRight') {
        return {
          mounted: { getSnapshot: () => true },
          isExpanded: () => rightOpen,
          toggleExpanded () { rightOpen = !rightOpen; log.push('toggleR') },
        }
      }
      return previousGet(name)
    }
    bind(host)
    const handle = installNavigationGestures(ctx, flagsWith('backInApp'), host)
    rightOpen = true
    host.dispatch('click', { type: 'click', isTrusted: true })
    await settle()
    assert.equal(host.history.state?.dshMobileAccessBack, 1, 'test 30 an open right panel traps Back')
    assert.notEqual(goBack(host).exited, true, 'test 30 Back closes the right panel and stays')
    assert.equal(rightOpen, false)
    assert.equal(world.session, 'A', 'test 30 the chat is still open')
    assert.equal(log.includes('new'), false)
    handle.stop()
  }
}
function toastNode (rect, options = {}) {
  const style = createStyle()
  style.setProperty('--dsh-toast-hold', '6000ms')
  const node = {
    style,
    done: false,
    removed: false,
    onDone () { node.done = true },
    getBoundingClientRect () { return rect },
    contains (other) { return other != null && other === node.button },
    remove () { node.removed = true },
  }
  node.button = {
    closest (sel) { return sel === 'button' ? node.button : null },
  }
  if (options.fiberOnDone === true) {
    node.__reactFiber$toast = { memoizedProps: { onDone () { node.fiberDone = true } } }
  }
  return node
}

async function test31_toast_swipe_dismiss () {
  const toast = toastNode({ left: 40, right: 350, top: 20, bottom: 80, width: 310, height: 60 }, { fiberOnDone: true })
  const host = createHost({
    queryAll (sel) { return String(sel).includes('alert') ? [toast] : [] },
  })
  bind(host)
  const stop = installToastSwipe(host)
  const swipe = (fromX, toX, fromY = 40, toY = 40, target = null) => {
    host.dispatch('touchstart', touch(fromX, fromY, target))
    host.dispatch('touchmove', touch(toX, toY, target))
    host.dispatch('touchend', touch(toX, toY, target))
  }
  swipe(40, 40, 200, 40)
  assert.equal(toast.fiberDone, undefined, 'test 31 a touch outside the toast does nothing')
  swipe(80, 80, 40, 120)
  assert.equal(toast.fiberDone, undefined, 'test 31 a vertical drag does not dismiss')
  assert.equal(toast.style.getPropertyValue('translate'), '', 'test 31 a vertical drag does not slide the toast')
  swipe(100, 130, 40, 42)
  assert.equal(toast.fiberDone, undefined, 'test 31 a short slide snaps back')
  assert.equal(toast.style.getPropertyValue('translate'), '0px 0')
  swipe(120, 40, 40, 44)
  assert.equal(toast.style.getPropertyValue('opacity'), '0', 'test 31 a left swipe fades the toast out')
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(toast.fiberDone, true, 'test 31 a left swipe dismisses the toast')
  toast.fiberDone = false
  toast.style.removeProperty('opacity')
  toast.style.removeProperty('translate')
  swipe(80, 160, 40, 42)
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(toast.fiberDone, true, 'test 31 a right swipe dismisses the toast')
  toast.fiberDone = false
  const button = toast.button
  host.dispatch('touchstart', touch(100, 40, button))
  host.dispatch('touchmove', touch(20, 40, button))
  host.dispatch('touchend', touch(20, 40, button))
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(toast.fiberDone, false, 'test 31 a swipe that starts on an action button is left to that button')
  stop()
  assert.equal(host.count(), 0, 'test 31 toast swipe removes its listeners')
}

async function test32_settings_page_back () {
  const nested = navigationHost()
  const pageBack = {
    clicks: 0,
    disabled: false,
    click () { this.clicks += 1 },
  }
  const prior = nested.dialog.querySelector
  nested.dialog.querySelector = (sel) => (sel === '[data-settings-back]' ? pageBack : prior(sel))
  nested.world.settings = true
  bind(nested.host)
  const nestedHandle = installNavigationGestures(nested.ctx, flagsWith('backInApp'), nested.host)
  act(nested.host)
  await settle()
  const nestedStep = goBack(nested.host)
  assert.notEqual(nestedStep.exited, true, 'test 32 Back inside a settings page stays in the app')
  assert.equal(pageBack.clicks, 1, 'test 32 that Back uses the page back control')
  assert.equal(nested.dialog.clicks, 0, 'test 32 that Back does not close Settings')
  nestedHandle.stop()

  const home = navigationHost()
  home.world.settings = true
  bind(home.host)
  const homeHandle = installNavigationGestures(home.ctx, flagsWith('backInApp'), home.host)
  act(home.host)
  await settle()
  const homeStep = goBack(home.host)
  assert.notEqual(homeStep.exited, true, 'test 32 Back from the settings list stays in the app')
  assert.equal(home.dialog.clicks, 1, 'test 32 Back from the settings list closes Settings')
  homeHandle.stop()
}

async function runGestureTests () {
  const only = SCENARIO_ONLY
  if (only) {
    const runners = {
      '01': () => test01_panelSwipeAction_tables(),
      '05': () => test05_trackpad_quiet_coast(),
      '07': () => test07_xterm_gesture_veto(),
      12: () => test12_tabChip_capture(),
      13: async () => {
        await test13_back_start_and_guide_tab()
        await test13_start_tab_restore()
      },
      14: () => test14_session_restore_generations(),
      15: () => test15_back_overlay_escape_layers(),
      18: () => test18_m4_userActivation_false(),
      19: () => test19_overlay_close_go_minus_one_swallow(),
      20: () => test20_menu_pushState_stack(),
      21: () => test21_go_race_new_place(),
      22: () => test22_forward_overlay_and_untrusted(),
      23: () => test23_legacy_trap_and_place(),
      24: () => test24_overlay_pop_and_guide_step(),
      25: () => test25_overlayLifecycle(),
      26: () => test26_sidebarRight_lifecycle(),
      27: () => test27_nav_back_pause_and_forward(),
      28: () => test28_command_listbox_overlay_back(),
      29: () => test29_listbox_not_overlay_static_and_picker(),
      30: () => test30_back_home_or_leave(),
      31: () => test31_toast_swipe_dismiss(),
      32: () => test32_settings_page_back(),
    }
    const run = runners[only]
    assert.ok(typeof run === 'function', `unknown GESTURES_SCENARIO ${only}`)
    await run()
    console.log(`gestures: scenario ${only} — OK`)
    return
  }
  if (MAIN_FAIL) {
    const slices = [
      ['05', () => test05_trackpad_quiet_coast()],
      ['12', () => test12_tabChip_capture()],
      ['14', () => test14_session_restore_generations()],
      ['15', () => test15_back_overlay_escape_layers()],
      ['18', () => test18_m4_userActivation_false()],
      ['19', () => test19_overlay_close_go_minus_one_swallow()],
      ['20', () => test20_menu_pushState_stack()],
      ['21', () => test21_go_race_new_place()],
      ['22', () => test22_forward_overlay_and_untrusted()],
      ['23', () => test23_legacy_trap_and_place()],
      ['24', () => test24_overlay_pop_and_guide_step()],
      ['25', () => test25_overlayLifecycle()],
      ['26', () => test26_sidebarRight_lifecycle()],
      ['27', () => test27_nav_back_pause_and_forward()],
      ['28', () => test28_command_listbox_overlay_back()],
      ['29', () => test29_listbox_not_overlay_static_and_picker()],
    ]
    const failures = []
    for (const [id, run] of slices) {
      try {
        await run()
      } catch (err) {
        failures.push({ id, message: err?.message ?? String(err) })
      }
    }
    if (failures.length > 0) {
      for (const row of failures) console.error(`MAIN_FAIL scenario ${row.id}: ${row.message}`)
      process.exit(1)
    }
    console.log('gestures: main listener slice — OK')
    return
  }
  test01_panelSwipeAction_tables()
  test02_panelSwipeAction_wideBothOpen()
  await test03_touchOpenR_narrow()
  await test05_trackpad_quiet_coast()
  test17_flag_off_one_at_a_time()
  await test30_back_home_or_leave()
  await test31_toast_swipe_dismiss()
  await test32_settings_page_back()
  await test_edge_close_R_middle_and_anywhere_both_open()
  console.log('gestures: decisions, history and listeners — OK')
}
await runGestureTests()
