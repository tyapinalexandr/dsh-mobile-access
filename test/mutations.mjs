// DoD §13 mutations against client.js in memory; run targeted plan assertions.
// node test/mutations.mjs

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function extractAssertTail (output) {
  const at = output.indexOf('AssertionError')
  if (at < 0) return output.trim().split('\n').slice(-3).join(' ').trim()
  return output.slice(at, at + 240).replace(/\s+/g, ' ').trim()
}

const clientPath = fileURLToPath(new URL('../client.js', import.meta.url))
const gesturesPath = fileURLToPath(new URL('./gestures.mjs', import.meta.url))
const original = await readFile(clientPath, 'utf8')

const mutations = [
  {
    id: 'M11',
    name: 'sameNavigationPlace without rightbar',
    apply (src) {
      return src.replace(
        '&& left.rightbar === right.rightbar\n\t\t\t\t&& sameRightbarTab(left.rightbarTab, right.rightbarTab)',
        '/* M11 */',
      )
    },
    testHint: '11|13',
  },
  {
    id: 'M12',
    name: 'onTabChip bubble instead of capture',
    apply (src) {
      return src.replace(
        'listen(win, "click", onTabChip, capture),',
        'listen(win, "click", onTabChip, { capture: false, passive: true }),',
      )
    },
    testHint: '12',
  },
  {
    id: 'M5a',
    name: 'scroller branch clears wheelState without quietUntil',
    apply (src) {
      const start = src.indexOf('function installMenuWheel')
      const end = src.indexOf('function installSettingsGestures', start)
      if (start < 0 || end < 0) return src
      const chunk = src.slice(start, end).replace(
        `if (hint !== undefined && scrollableAncestor(target, hint) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t\treturn;
\t\t\t\t}`,
        `if (hint !== undefined && scrollableAncestor(target, hint) != null) {
\t\t\t\t\twheelState = null;
\t\t\t\t}`,
      ).replace(
        `if (scrollableAncestor(target, undefined) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t\treturn;
\t\t\t\t}`,
        `if (scrollableAncestor(target, undefined) != null) {
\t\t\t\t\twheelState = null;
\t\t\t\t}`,
      )
      return src.slice(0, start) + chunk + src.slice(end)
    },
    testHint: '5',
  },
  {
    id: 'M5b',
    name: 'quiet coast does not feed classifyWheel ticks',
    apply (src) {
      const start = src.indexOf('function installMenuWheel')
      const end = src.indexOf('function installSettingsGestures', start)
      if (start < 0 || end < 0) return src
      let chunk = src.slice(start, end)
      const fqStart = chunk.indexOf('const feedQuiet = (event) => {')
      const fqEnd = chunk.indexOf('};', fqStart) + 2
      if (fqStart < 0) return src
      chunk = chunk.slice(0, fqStart)
        + `const feedQuiet = (_event) => {};`
        + chunk.slice(fqEnd)
      chunk = chunk.replace(
        `if (hint !== undefined && scrollableAncestor(target, hint) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t\treturn;
\t\t\t\t}`,
        `if (hint !== undefined && scrollableAncestor(target, hint) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t}`,
      ).replace(
        `if (scrollableAncestor(target, undefined) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t\treturn;
\t\t\t\t}`,
        `if (scrollableAncestor(target, undefined) != null) {
\t\t\t\t\tfeedQuiet(event);
\t\t\t\t}`,
      )
      return src.slice(0, start) + chunk + src.slice(end)
    },
    testHint: '5',
  },
  {
    id: 'M25',
    name: 'push overlay stub immediately while swallowing',
    apply (src) {
      return src.replace(
        'if (isSwallowing() || hooks.restoring?.() === true) {\n\t\t\t\t\tpendingOverlays.push({ seenAt, node });\n\t\t\t\t\treturn;\n\t\t\t\t}',
        'if (isSwallowing() || hooks.restoring?.() === true) {\n\t\t\t\t\tpushStub(seenAt, overlayMarks + 1);\n\t\t\t\t\treturn;\n\t\t\t\t}',
      )
    },
    testHint: '25',
  },
  {
    id: 'M11b',
    name: 'sameNavigationPlace without rightbarTab',
    apply (src) {
      return src.replace('&& sameRightbarTab(left.rightbarTab, right.rightbarTab)', '/* M11b */')
    },
    testHint: '11|13',
  },
  {
    id: 'M26',
    name: 'applyNavigationPlace re-reads sidebarRight for mounted subscribe',
    apply (src) {
      return src.replace(
        'const mounted = sidebarRightSnap?.mounted;',
        'const mounted = sidebarRightOf(ctx)?.mounted; /* M26 */',
      )
    },
    testHint: '26',
  },
]

async function writeClient (text) {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(clientPath, text, 'utf8')
}

function runGestures () {
  return spawnSync(process.execPath, [gesturesPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
  })
}

const harnessPath = fileURLToPath(new URL('./mutation-harness.mjs', import.meta.url))

function runHarness (mode) {
  return spawnSync(process.execPath, [harnessPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MUTATION_HARNESS: mode },
    encoding: 'utf8',
  })
}

const rows = []
for (const mut of mutations) {
  const mutated = mut.apply(original)
  if (mutated === original) {
    rows.push({ mutation: mut.id, failed: true, hint: mut.testHint, output: 'mutation pattern not applied' })
    continue
  }
  await writeClient(mutated)
  const result = runGestures()
  const failed = result.status !== 0
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const failedTest = output.match(/AssertionError[^\n]*\n+([^\n]+)/)?.[1]?.trim()
    ?? output.match(/'((?:test \d+)[^']*)'/)?.[1]
    ?? output.match(/'([^']+)'/)?.[1]
    ?? (failed ? extractAssertTail(output) : 'ok')
  rows.push({ mutation: mut.id, failed, hint: mut.testHint, output: failed ? failedTest : 'ok' })
}

await writeClient(original)

console.log('mutation | fails | failed assert')
let bad = 0
for (const row of rows) {
  if (!row.failed) bad += 1
  console.log(`${row.mutation}: ${row.failed ? `FAIL — ${row.output}` : 'pass (unexpected)'}`)
}

if (bad > 0) process.exit(1)
console.log('mutations: OK')