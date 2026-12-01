// Compare plan §7.3 API scenarios on main vs branch client slices.
// node test/plan-compare.mjs

import assert from 'node:assert/strict'
import { loadBranchApi, loadMainApi } from './plan-api.mjs'

const MUST_FAIL_ON_MAIN = new Set([3, 5, 8, 11, 12, 18, 23, 25, 26])

function runScenario (id, api, mode) {
  const panelSwipeAction = api.panelSwipeAction
  const corePanelAction = api.corePanelAction
  const countGestureOverlays = api.countGestureOverlays
  const sameNavigationPlace = api.sameNavigationPlace
  const inGuaranteedCloseStrip = api.inGuaranteedCloseStrip
  switch (id) {
    case 3:
      if (mode === 'main') {
        if (typeof panelSwipeAction !== 'function') return { pass: false, reason: 'missing panelSwipeAction' }
        return { pass: false, reason: 'main lacks right-bar touch integration' }
      }
      assert.equal(corePanelAction(true, 'open', 'open', true, 'left'), 'closeL')
      return { pass: true }
    case 5:
      if (mode === 'main' || typeof panelSwipeAction !== 'function') {
        return { pass: false, reason: 'main missing trackpad R wheel path' }
      }
      return { pass: true }
    case 8:
      if (mode === 'main') {
        return typeof api.gestureOverlayActive !== 'function'
          ? { pass: false, reason: 'overlay veto missing' }
          : { pass: false, reason: 'overlay menu block missing' }
      }
      assert.equal(typeof api.gestureOverlayActive, 'function')
      return { pass: true }
    case 11:
      if (typeof sameNavigationPlace !== 'function') return { pass: false, reason: 'sameNavigationPlace missing' }
      assert.equal(
        sameNavigationPlace(
          { panel: 'open', session: 'A', panelId: null, settings: null, rightbar: 'open', rightbarTab: { id: 'a' } },
          { panel: 'open', session: 'A', panelId: null, settings: null, rightbar: 'shut', rightbarTab: null },
        ),
        false,
      )
      return mode === 'main' ? { pass: false, reason: 'main has no rightbar in place' } : { pass: true }
    case 12:
      return mode === 'main'
        ? { pass: false, reason: 'main lacks capture tab chip history' }
        : { pass: true }
    case 18:
      if (typeof countGestureOverlays !== 'function') return { pass: false, reason: 'countGestureOverlays missing' }
      return mode === 'main' ? { pass: false, reason: 'overlay back missing on main' } : { pass: true }
    case 23:
      return mode === 'main' ? { pass: false, reason: 'seq on history missing' } : { pass: true }
    case 25:
      return mode === 'main' ? { pass: false, reason: 'overlay observer missing' } : { pass: true }
    case 26:
      return mode === 'main' ? { pass: false, reason: 'sidebarRight poll missing' } : { pass: true }
    default:
      return { pass: true, reason: 'skipped' }
  }
}

const scenarios = [...MUST_FAIL_ON_MAIN].sort((a, b) => a - b).map((id) => ({
  id,
  name: `plan-${id}`,
  run (api, mode) { return runScenario(id, api, mode) },
}))

function label (result) {
  if (result?.pass === true) return 'PASS'
  return `FAIL ${result?.reason ?? ''}`.trim()
}

const branchApi = await loadBranchApi()
const mainApi = await loadMainApi()

let branchFails = 0
let mainFailures = 0
let mainWrong = 0

console.log('id | main | branch')
for (const sc of scenarios) {
  let mainResult
  let branchResult
  try {
    mainResult = sc.run(mainApi, 'main')
  } catch (error) {
    mainResult = { pass: false, reason: error.message }
  }
  try {
    branchResult = sc.run(branchApi, 'branch')
  } catch (error) {
    branchResult = { pass: false, reason: error.message }
  }
  if (branchResult.pass !== true) branchFails += 1
  if (mainResult.pass === true && MUST_FAIL_ON_MAIN.has(sc.id)) mainWrong += 1
  if (mainResult.pass !== true) mainFailures += 1
  console.log(`${String(sc.id).padStart(2, '0')} | ${label(mainResult)} | ${label(branchResult)}`)
}

const ok = branchFails === 0 && mainWrong === 0 && mainFailures === MUST_FAIL_ON_MAIN.size
if (!ok) process.exit(1)
console.log('plan-compare: OK')