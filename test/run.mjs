// Runs the test files this plugin has.
//
// `gate.mjs` reads its settings from `process.env` when it is imported, so a
// configuration cannot be changed inside one process: each mode is its own run.
// `bot.mjs`, `client.mjs` and `gestures.mjs` do not depend on the environment, so they run once.
//
//   node test/run.mjs

import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const gate = fileURLToPath(new URL('./gate.mjs', import.meta.url))
const bot = fileURLToPath(new URL('./bot.mjs', import.meta.url))
const client = fileURLToPath(new URL('./client.mjs', import.meta.url))
const fileDownload = fileURLToPath(new URL('./file-download.mjs', import.meta.url))
const gestures = fileURLToPath(new URL('./gestures.mjs', import.meta.url))
const mutations = fileURLToPath(new URL('./mutations.mjs', import.meta.url))
const push = fileURLToPath(new URL('./push.mjs', import.meta.url))
const webhookChatType = fileURLToPath(new URL('./webhook-callback-chat-type.mjs', import.meta.url))
const cordisLike = fileURLToPath(new URL('./cordis-like.mjs', import.meta.url))
const silentRefusals = fileURLToPath(new URL('./silent-refusals.mjs', import.meta.url))
const refusalMutations = fileURLToPath(new URL('./refusal-mutations.mjs', import.meta.url))
const settingsMutations = fileURLToPath(new URL('./settings-mutations.mjs', import.meta.url))
const mute = fileURLToPath(new URL('./mute.mjs', import.meta.url))
const clientMount = fileURLToPath(new URL('./client-mount.mjs', import.meta.url))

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

/** Run one test file in its own process and report its last line. */
function run (label, file, env) {
  const result = spawnSync(process.execPath, [file], {
    // Under the desktop app the tests run on the bundled runtime, which only
    // behaves as Node when this is set; a plain `node` ignores it.
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', ...env },
    encoding: 'utf8',
  })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  if (result.status === 0) {
    console.log(`ok   ${label}: ${output.split('\n').at(-1)}`)
    return
  }
  failed += 1
  console.error(`FAIL ${label}\n${output}\n`)
}

for (const mode of modes) run(mode.label, gate, mode.env)
run('bot runtime', bot, {})
run('settings card', client, {})
run('settings card mount', clientMount, {})
run('file download', fileDownload, {})
run('gestures', gestures, {})
run('mutations', mutations, {})
run('push', push, {})
run('mute record', mute, {})
run('webhook callback chatType', webhookChatType, {})
run('cordis-like proxy', cordisLike, {})
run('silent refusals', silentRefusals, {})
run('refusal mutations', refusalMutations, {})
run('settings mutations', settingsMutations, {})

process.exit(failed === 0 ? 0 : 1)
