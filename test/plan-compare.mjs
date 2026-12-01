// Compare plan §7.3 behavioral scenarios on main vs branch client slices.
// node test/plan-compare.mjs

import { loadBranchApi, loadMainApi } from './plan-api.mjs'
import { MUST_FAIL_ON_MAIN, runPlanScenario } from './plan-scenarios.mjs'

function label (result) {
  if (result?.pass === true) return 'PASS'
  return `FAIL ${result?.reason ?? ''}`.trim()
}

const branchApi = await loadBranchApi()
const mainApi = await loadMainApi()

let branchFails = 0
let mainFailures = 0
let mainWrong = 0

const scenarios = [...MUST_FAIL_ON_MAIN].sort((a, b) => a - b)

console.log('id | main | branch')
for (const id of scenarios) {
  let mainResult
  let branchResult
  try {
    mainResult = runPlanScenario(id, mainApi, 'main')
  } catch (error) {
    mainResult = { pass: false, reason: error.message }
  }
  try {
    branchResult = runPlanScenario(id, branchApi, 'branch')
  } catch (error) {
    branchResult = { pass: false, reason: error.message }
  }
  if (branchResult.pass !== true) branchFails += 1
  if (mainResult.pass === true && MUST_FAIL_ON_MAIN.includes(id)) mainWrong += 1
  if (mainResult.pass !== true) mainFailures += 1
  console.log(`${String(id).padStart(2, '0')} | ${label(mainResult)} | ${label(branchResult)}`)
}

const ok = branchFails === 0 && mainWrong === 0 && mainFailures === MUST_FAIL_ON_MAIN.length
if (!ok) process.exit(1)
console.log('plan-compare: OK')