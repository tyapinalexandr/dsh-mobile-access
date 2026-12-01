// DoD §13 mutations against client.js in memory; run targeted plan assertions.
// node test/mutations.mjs

import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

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
    name: 'onTabChip without capture',
    apply (src) {
      const start = src.indexOf('const onTabChip = (event) => {')
      const end = src.indexOf('const stops = [', start)
      if (start < 0 || end < 0) return src
      const block = src.slice(start, end)
      const stripped = block
        .replace('\t\t\t\tqueueMicrotask(read);', '/* M12 micro */')
        .replace('\t\t\t\ttimers.push(setTimeout(read, 0));', '/* M12 timer */')
      return src.slice(0, start) + stripped + src.slice(end)
    },
    testHint: '12',
  },
  {
    id: 'M5a',
    name: 'wheelState=null in scrollable hint branch',
    apply (src) {
      const start = src.indexOf('function installMenuWheel')
      const end = src.indexOf('function installSettingsGestures', start)
      if (start < 0 || end < 0) return src
      return src.slice(0, start)
        + src.slice(start, end).replace(/feedQuiet\(event\)/g, 'wheelState = null')
        + src.slice(end)
    },
    testHint: '5',
  },
  {
    id: 'M5b',
    name: 'r3 rule skip without classifyWheel on veto',
    apply (src) {
      return src.replace(
        'if (isGestureVetoTarget(target, view.document)) {\n\t\t\t\t\tfeedQuiet(event);\n\t\t\t\t\treturn;\n\t\t\t\t}',
        'if (isGestureVetoTarget(target, view.document)) {\n\t\t\t\t\treturn;\n\t\t\t\t}',
      )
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
  let failed = result.status !== 0
  let probeExtra = ''
  if (mut.id === 'M12' && !failed) {
    const probe = spawnSync(process.execPath, [gesturesPath], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MUTATION_PROBE: '12' },
      encoding: 'utf8',
    })
    failed = probe.status !== 0
    probeExtra = `${probe.stdout ?? ''}${probe.stderr ?? ''}`
  }
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}${probeExtra}`
  rows.push({ mutation: mut.id, failed, hint: mut.testHint, output: failed ? output.split('\n').slice(-4).join(' ') : 'ok' })
}

await writeClient(original)

console.log('mutation | fails tests | note')
let bad = 0
for (const row of rows) {
  if (!row.failed) bad += 1
  console.log(`${row.mutation} | ${row.failed ? 'yes' : 'NO'} | ${row.output}`)
}

if (bad > 0) process.exit(1)
console.log('mutations: OK')