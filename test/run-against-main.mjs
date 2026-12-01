/**
 * Prove plan scenarios fail on main `f90aaa74` and pass on this branch.
 *
 * Rewrites imports in a temp copy of `bot.mjs` so main snapshots load with stub
 * exports on `bot.js` only.
 *
 *   node test/run-against-main.mjs
 */

import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync, unlinkSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MAIN = 'f90aaa7440865c415faee7ad02b4520b2cc620c0'
const BOT = join(ROOT, 'test/bot.mjs')

const PLAN = [
  'status-fields', 'status-running', 'status-unknown', 'preset-null', 'commands', 'strings-en', 'strings-ru',
  'context-redraw', 'context-write', 'context-warn', 'context-default-label', 'context-model-changed',
  'context-hidden', 'context-cache-reset', 'fast-line', 'preset-blank-registry', 'preset-blank-cwd',
  'preset-started', 'preset-explicit', 'preset-errors', 'preset-raced', 'preset-not-applied',
  'preset-same-chat-defensive',
  'preset-hidden', 'preset-conflict', 'preset-no-place', 'team-toggle', 'team-resolve-error',
  'team-hidden', 'kind-check', 'double-tap', 'stale-binding', 'denied', 'callbacks-fit',
]

const PLAN_SET = new Set(PLAN)

const STUBS = `
export function agentPresetDisplayName (id, messages) {
  return typeof id === 'string' ? id : (messages?.headerUnknown ?? 'unknown')
}
export function formatTokenCount (value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return ''
  const scale = value >= 1_000_000 ? 1_000_000 : value >= 1_000 ? 1_000 : 1
  const unit = value >= 1_000_000 ? 'M' : value >= 1_000 ? 'k' : ''
  return \`\${String(Math.round((value / scale) * 10) / 10)}\${unit}\`
}
export function formatContextStatusLine () { return '' }
export function tierLabelFromTokens () { return undefined }
export function normalizeContextTiers (tiers) { return Array.isArray(tiers) ? tiers : [] }
export function renderStatusFacts () { return [] }
export function renderSettings () { return { text: '', markup: undefined } }
export function renderContextTiersMenu () {
  return { text: '', markup: { inline_keyboard: [] }, tiers: [] }
}
export function renderAgentPresetsMenu () {
  return { text: '', markup: { inline_keyboard: [] }, presets: [] }
}
`

function gitShow (path) {
  const out = spawnSync('git', ['show', `${MAIN}:${path}`], { cwd: ROOT, encoding: 'utf8' })
  if (out.status !== 0) throw new Error(`git show failed for ${path}: ${out.stderr}`)
  return out.stdout
}

function parseScenarioRuns (text) {
  const results = { passed: [], failed: [] }
  for (const line of text.split('\n')) {
    const ok = line.match(/^ok\s+(.+)$/)
    if (ok) {
      results.passed.push(ok[1].trim())
      continue
    }
    const fail = line.match(/^FAIL\s+(.+)$/)
    if (fail) results.failed.push(fail[1].trim())
  }
  return results
}

const SNAP_BOT = join(ROOT, 'bot.main-snapshot.js')
const SNAP_RUNTIME = join(ROOT, 'bot-runtime.main-snapshot.js')

function prepareMainSnapshots () {
  writeFileSync(SNAP_BOT, `${gitShow('bot.js')}\n${STUBS}`)
  const runtime = gitShow('bot-runtime.js').replaceAll("from './bot.js'", "from './bot.main-snapshot.js'")
  writeFileSync(SNAP_RUNTIME, runtime)
}

function clearMainSnapshots () {
  for (const file of [SNAP_BOT, SNAP_RUNTIME]) {
    try { unlinkSync(file) } catch { /* absent */ }
  }
}

function runPlanSuite ({ useMain }) {
  if (useMain) prepareMainSnapshots()

  let src = readFileSync(BOT, 'utf8')
  if (useMain) {
    const botUrl = pathToFileURL(SNAP_BOT).href
    const runtimeUrl = pathToFileURL(SNAP_RUNTIME).href
    src = src.replace("from '../bot-runtime.js'", `from '${runtimeUrl}'`)
    src = src.replace("from '../bot.js'", `from '${botUrl}'`)
  }
  const runner = join(ROOT, 'test', `.bot-plan-${useMain ? 'main' : 'branch'}.mjs`)
  writeFileSync(runner, src)

  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    PLAN_ONLY: '1',
    PLAN_NAMES: PLAN.join(','),
  }

  const result = spawnSync(process.execPath, [runner], {
    cwd: join(ROOT, 'test'),
    encoding: 'utf8',
    env,
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const summary = output.trim().split('\n').at(-1) ?? ''
  const parsed = parseScenarioRuns(output)
  return {
    exitCode: result.status ?? 1,
    summary,
    planPassed: parsed.passed.filter((name) => PLAN_SET.has(name)),
    planFailed: parsed.failed.filter((name) => PLAN_SET.has(name)),
    output,
  }
}

const found = [...readFileSync(BOT, 'utf8').matchAll(/scenario\('([^']+)'/g)].map((m) => m[1])
const planMissing = PLAN.filter((name) => !found.includes(name))

let mainRun
let branchRun
try {
  mainRun = runPlanSuite({ useMain: true })
  branchRun = runPlanSuite({ useMain: false })
} finally {
  clearMainSnapshots()
}

const report = {
  mainRef: MAIN,
  planScenariosExpected: PLAN.length,
  planScenariosRegistered: PLAN.length - planMissing.length,
  planScenarioNamesMissingFromTests: planMissing,
  mainModules: 'f90aaa74 bot.js (+stub exports) and bot-runtime.js',
  mainPlan: {
    passed: mainRun.planPassed.length,
    failed: mainRun.planFailed.length,
    passedNames: mainRun.planPassed,
    failedNames: mainRun.planFailed,
    summary: mainRun.summary,
    exitCode: mainRun.exitCode,
  },
  branchPlan: {
    passed: branchRun.planPassed.length,
    failed: branchRun.planFailed.length,
    passedNames: branchRun.planPassed,
    failedNames: branchRun.planFailed,
    summary: branchRun.summary,
    exitCode: branchRun.exitCode,
  },
  table: PLAN.map((name) => ({
    scenario: name,
    main: mainRun.planFailed.includes(name) ? 'fail' : (mainRun.planPassed.includes(name) ? 'pass' : 'skip'),
    branch: branchRun.planFailed.includes(name) ? 'fail' : (branchRun.planPassed.includes(name) ? 'pass' : 'skip'),
  })),
}

writeFileSync(join(ROOT, 'test/run-against-main-report.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify(report, null, 2))

const ok = branchRun.exitCode === 0
  && branchRun.planFailed.length === 0
  && mainRun.planFailed.length > 0
  && mainRun.planPassed.length < PLAN.length
process.exit(ok ? 0 : 1)