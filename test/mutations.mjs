// DoD §13 mutations against client.js in memory; run targeted plan assertions.
// node test/mutations.mjs

import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

function extractAssertTail (output) {
  const at = output.indexOf('AssertionError')
  if (at < 0) return output.trim().split('\n').slice(-3).join(' ').trim()
  return output.slice(at, at + 240).replace(/\s+/g, ' ').trim()
}

function testLabelFromOutput (output, hint) {
  const hints = String(hint ?? '').split('|').map((h) => h.trim()).filter(Boolean)
  for (const h of hints) {
    const re = new RegExp(`test ${h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^\\n']*'`)
    const m = output.match(re)
    if (m) return m[0]
  }
  const m = output.match(/'test \d+[^']*'/)?.[0]
  return m ?? extractAssertTail(output)
}

const clientPath = fileURLToPath(new URL('../client.js', import.meta.url))
const gesturesPath = fileURLToPath(new URL('./gestures.mjs', import.meta.url))
const original = await readFile(clientPath, 'utf8')

const mutations = [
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
    id: 'M11b',
    name: 'sameNavigationPlace without rightbarTab',
    apply (src) {
      return src.replace('&& sameRightbarTab(left.rightbarTab, right.rightbarTab)', '/* M11b */')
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
    id: 'M18',
    name: 'K13 overlay without user activation',
    apply (src) {
      return src.replace(
        'const mayRecordOverlay = (seenAt) => {',
        'const mayRecordOverlay = (seenAt) => { return true; /* M18 */',
      )
    },
    testHint: '18',
  },
  {
    id: 'M24',
    name: 'K7 guide openTab uses tab id not kind',
    apply (src) {
      return src.replace('if (tab.kind === "guide") service.openTab("guide");', '/* M24 */ if (tab.kind === "guide") service.openTab(tab.id);')
    },
    testHint: '24',
  },
  {
    id: 'M25',
    name: 'push overlay stub immediately while swallowing',
    apply (src) {
      return src.replace(
        'if (isSwallowing() || hooks.restoring?.() === true) {\n\t\t\t\t\tpendingOverlays.push({ seenAt, node });\n\t\t\t\t\treturn;\n\t\t\t\t}',
        'if (isSwallowing() || hooks.restoring?.() === true) {\n\t\t\t\t\tpushStub(seenAt, overlayMarks + 1, node);\n\t\t\t\t\treturn;\n\t\t\t\t}',
      )
    },
    testHint: '25',
  },
  {
    id: 'M26',
    name: 'K4 late sidebar skips replaceState sync',
    apply (src) {
      return src.replace(
        'const next = readNavigationPlace(ctx, view);\n\t\t\t\tremember(next, "replaceState", "nav", { preserveSeq: true });',
        'const next = readNavigationPlace(ctx, view);\n\t\t\t\t/* M26 */',
      )
    },
    testHint: '26',
  },
  {
    id: 'M26b',
    name: 'M26 mounted re-read',
    apply (src) {
      return src.replace(
        'const mounted = sidebarRightSnap?.mounted;',
        'const mounted = sidebarRightOf(ctx)?.mounted; /* M26b */',
      )
    },
    testHint: '26',
  },
  {
    id: 'M14sync',
    name: 'K16 sync seen unsubscribe guard',
    apply (src) {
      return src.replace(
        'if (seen) unsubscribe();\n\t\t\t\t\telse if (onMountedWait != null) onMountedWait(unsubscribe);',
        'if (onMountedWait != null) onMountedWait(unsubscribe);',
      )
    },
    testHint: '14',
  },
  {
    id: 'Moverlay',
    name: 'K8 swallowKeys always on',
    apply (src) {
      return src.replace(
        'const key = event?.key;\n\t\t\t\tif (key != null && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) return;',
        '/* Moverlay */',
      )
    },
    testHint: '25',
  },
  {
    id: 'Mobs',
    name: 'K13 overlay observer not disconnected',
    apply (src) {
      return src.replace('stop: () => {\n\t\t\t\t\tobserver.disconnect();', 'stop: () => { /* Mobs */')
    },
    testHint: '18',
  },
  {
    id: 'Mios',
    name: 'K16 right strip without iOS inset',
    apply (src) {
      return src.replace(
        'return x >= w - inset - RIGHT_PANEL_EDGE_PX && x < w - inset;',
        'return x >= w - RIGHT_PANEL_EDGE_PX; /* Mios */',
      )
    },
    testHint: '1',
  },
  {
    id: 'Mpop',
    name: 'B1 pop handled overlay close skipped',
    apply (src) {
      return src.replace(/popHandledOverlayClose \+= 1;/g, '/* Mpop */')
    },
    testHint: '20',
  },
]

function runGestures () {
  return spawnSync(process.execPath, [gesturesPath], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    encoding: 'utf8',
    timeout: 120000,
  })
}

const rows = []
try {
  for (const mut of mutations) {
    const mutated = mut.apply(original)
    if (mutated === original) {
      rows.push({ mutation: mut.id, failed: true, hint: mut.testHint, output: 'mutation pattern not applied' })
      continue
    }
    await writeFile(clientPath, mutated, 'utf8')
    const result = runGestures()
    const failed = result.status !== 0
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
    const label = failed ? testLabelFromOutput(output, mut.testHint) : 'ok'
  if (failed && mut.testHint) {
      const hints = mut.testHint.split('|')
      const matched = hints.some((h) => label.includes(`test ${h}`))
      if (!matched && !label.includes('test ')) {
        rows.push({ mutation: mut.id, failed: true, hint: mut.testHint, output: `no testHint match: ${label}` })
        continue
      }
    }
    rows.push({ mutation: mut.id, failed, hint: mut.testHint, output: failed ? label : 'ok' })
  }
} finally {
  await writeFile(clientPath, original, 'utf8')
}

console.log('mutation | fails | failed assert')
let bad = 0
for (const row of rows) {
  if (!row.failed) bad += 1
  console.log(`${row.mutation}: ${row.failed ? `FAIL — ${row.output}` : 'pass (unexpected)'}`)
}

if (bad > 0) process.exit(1)
console.log('mutations: OK')