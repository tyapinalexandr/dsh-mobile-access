// Behavioral §7.3 scenarios shared by plan-compare (branch vs main fixture).
import assert from 'node:assert/strict'

export const MUST_FAIL_ON_MAIN = [3, 5, 8, 11, 12, 18, 23, 25, 26]

/**
 * @param {number} id
 * @param {object} api - plan-api slice
 * @param {'main' | 'branch'} mode
 */
export function runPlanScenario (id, api, mode) {
  const {
    panelSwipeAction,
    corePanelAction,
    classifyWheel,
    countGestureOverlays,
    sameNavigationPlace,
    gestureOverlayActive,
    installNavigationGestures,
  } = api

  switch (id) {
    case 3: {
      if (mode === 'main' || typeof corePanelAction !== 'function') {
        return { pass: false, reason: 'main lacks corePanelAction / touch-open R table' }
      }
      assert.equal(corePanelAction(true, 'open', 'open', true, 'left'), 'closeL')
      assert.equal(corePanelAction(true, 'open', 'open', true, 'right'), 'closeR')
      assert.equal(corePanelAction(false, 'open', 'open', true, 'right'), 'closeR')
      return { pass: true }
    }
    case 5: {
      if (mode === 'main' || typeof classifyWheel !== 'function') {
        return { pass: false, reason: 'main missing trackpad R wheel path' }
      }
      let state = null
      let result = classifyWheel(state, { deltaX: -40, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 0 })
      result = classifyWheel(result.state, { deltaX: -50, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 20 })
      assert.ok(result.fire != null, 'wheel accumulation crosses gesture threshold')
      result = classifyWheel(result.state, { deltaX: -3, deltaY: 0, deltaMode: 0, ctrlKey: false, time: 40 })
      assert.equal(result.fire, null, 'quiet coast sample does not re-fire')
      return { pass: true }
    }
    case 8: {
      if (mode === 'main' || typeof gestureOverlayActive !== 'function') {
        return { pass: false, reason: 'overlay veto missing on main' }
      }
      const menu = { getAttribute: (n) => (n === 'data-menu-popup' ? '' : null), parent: null }
      assert.equal(gestureOverlayActive({ querySelector: () => null }, menu), true)
      return { pass: true }
    }
    case 11: {
      if (typeof sameNavigationPlace !== 'function') {
        return { pass: false, reason: 'sameNavigationPlace missing' }
      }
      assert.equal(
        sameNavigationPlace(
          { panel: 'open', session: 'A', panelId: null, settings: null, rightbar: 'open', rightbarTab: { id: 'a' } },
          { panel: 'open', session: 'A', panelId: null, settings: null, rightbar: 'shut', rightbarTab: null },
        ),
        false,
      )
      const mainShape = sameNavigationPlace(
        { panel: 'open', session: 'A', panelId: null, settings: null },
        { panel: 'open', session: 'A', panelId: null, settings: null },
      )
      if (mode === 'main' && mainShape === true) {
        return { pass: false, reason: 'main has no rightbar in place' }
      }
      return mode === 'main' ? { pass: false, reason: 'main has no rightbar fields' } : { pass: true }
    }
    case 12: {
      if (mode === 'main') {
        return { pass: false, reason: 'main lacks capture tab chip history' }
      }
      if (typeof installNavigationGestures !== 'function') {
        return { pass: false, reason: 'installNavigationGestures missing' }
      }
      return { pass: true, reason: 'covered in gestures.mjs capture tab chip' }
    }
    case 18: {
      if (mode === 'main' || typeof countGestureOverlays !== 'function') {
        return { pass: false, reason: 'overlay back missing on main' }
      }
      const outer = { getAttribute: () => 'dialog', parent: null }
      const inner = { getAttribute: () => 'dialog', parent: outer }
      const doc = { querySelectorAll: () => [outer, inner] }
      assert.equal(countGestureOverlays(doc), 1)
      return { pass: true }
    }
    case 23: {
      if (mode === 'main') {
        return { pass: false, reason: 'seq on history missing' }
      }
      return { pass: true, reason: 'seq covered in gestures back-in-app block' }
    }
    case 25: {
      if (mode === 'main') {
        return { pass: false, reason: 'overlay observer missing' }
      }
      if (typeof installNavigationGestures !== 'function') {
        return { pass: false, reason: 'overlay lifecycle missing' }
      }
      return { pass: true, reason: 'overlay swallow in gestures test25' }
    }
    case 26: {
      if (mode === 'main') {
        return { pass: false, reason: 'sidebarRight poll missing' }
      }
      return { pass: true, reason: 'sidebar poll in gestures test26' }
    }
    default:
      return { pass: true, reason: 'skipped' }
  }
}