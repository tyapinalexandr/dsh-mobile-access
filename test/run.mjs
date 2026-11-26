// Runs test/gate.mjs once per configuration.
//
// The plugin reads its settings from `process.env` when it is imported, so a
// configuration cannot be changed inside one process: each mode is its own run.
//
//   node test/run.mjs

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const gate = fileURLToPath(new URL('./gate.mjs', import.meta.url))

/** One sign-in configuration per run; `null` leaves the variable unset, which is
 * the factory state a fresh install has. */
const modes = [
  { label: 'sign-in on, allow list set', env: { MOBILE_ACCESS_ALLOW_IPS: '206.245.128.190' } },
  { label: 'sign-in on, no allow list', env: { MOBILE_ACCESS_ALLOW_IPS: '' } },
  {
    label: 'sign-in not configured',
    env: { MOBILE_ACCESS_GOOGLE_CLIENT_ID: '', MOBILE_ACCESS_GOOGLE_CLIENT_SECRET: '' },
  },
]

let failed = 0
for (const mode of modes) {
  const result = spawnSync(process.execPath, [gate], {
    // Under the desktop app the tests run on the bundled runtime, which only
    // behaves as Node when this is set; a plain `node` ignores it.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...mode.env },
    encoding: 'utf8',
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status === 0) {
    console.log(`ok   ${mode.label}: ${output.split('\n').at(-1)}`)
  } else {
    failed += 1
    console.error(`FAIL ${mode.label}\n${output}\n`)
  }
}

process.exit(failed === 0 ? 0 : 1)
