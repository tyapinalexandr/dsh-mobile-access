/**
 * Compare plan scenario names in `bot.mjs` with exports available on main
 * (`f90aaa74`) for the settings work, and run this branch's full bot suite.
 *
 * A full scenario replay against main would bundle `bot.js` with stub exports
 * for symbols the plan adds; main's `bot-runtime.js` does not import those yet,
 * so the meaningful check is: which exports main lacks and whether this branch
 * is green.
 *
 *   node test/run-against-main.mjs
 */

import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const MAIN = 'f90aaa7440865c415faee7ad02b4520b2cc620c0'
const BOT = `${ROOT}/test/bot.mjs`

const PLAN = new Set([
  'status-fields', 'status-running', 'status-unknown', 'preset-null', 'commands', 'strings-en',
  'context-redraw', 'context-write', 'context-warn', 'context-default-label', 'context-model-changed',
  'context-hidden', 'context-cache-reset', 'fast-line', 'preset-blank-registry', 'preset-blank-cwd',
  'preset-started', 'preset-explicit', 'preset-errors', 'preset-raced', 'preset-not-applied',
  'preset-hidden', 'preset-conflict', 'preset-no-place', 'team-toggle', 'team-resolve-error',
  'team-hidden', 'kind-check', 'double-tap', 'stale-binding', 'denied', 'callbacks-fit',
])

const found = [...readFileSync(BOT, 'utf8').matchAll(/scenario\('([^']+)'/g)].map((m) => m[1])
const planPresent = found.filter((name) => PLAN.has(name))
const planMissing = [...PLAN].filter((name) => !found.includes(name))

function gitShow (path) {
  const out = spawnSync('git', ['show', `${MAIN}:${path}`], { cwd: ROOT, encoding: 'utf8' })
  return out.status === 0 ? out.stdout : ''
}

const mainBot = gitShow('bot.js')
const requiredExports = [
  'agentPresetDisplayName',
  'formatContextStatusLine',
  'formatTokenCount',
  'tierLabelFromTokens',
  'normalizeContextTiers',
  'renderStatusFacts',
  'renderSettings',
  'renderContextTiersMenu',
  'renderAgentPresetsMenu',
]
const missingOnMain = requiredExports.filter((name) => !mainBot.includes(`export function ${name}`)
  && !mainBot.includes(`export const ${name}`))

const branchRun = spawnSync(process.execPath, [BOT], {
  cwd: ROOT,
  encoding: 'utf8',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
})
const summary = branchRun.stdout.trim().split('\n').at(-1) ?? ''
const passMatch = summary.match(/(\d+)\/(\d+)/)

console.log(JSON.stringify({
  mainRef: MAIN,
  planScenariosExpected: PLAN.size,
  planScenariosFound: planPresent.length,
  planScenarioNamesMissingFromTests: planMissing,
  mainBotMissingExports: missingOnMain,
  branchBotSuite: summary,
  branchPassed: passMatch ? Number(passMatch[1]) : null,
  branchTotal: passMatch ? Number(passMatch[2]) : null,
  branchExitCode: branchRun.status,
}, null, 2))

process.exit(branchRun.status === 0 ? 0 : 1)