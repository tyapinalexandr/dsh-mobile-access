// Gate mutations for the silent refusal.
//
// Each mutation puts the refusal sentence back on one path. The silent-refusal
// tests must fail on that path and the owner's private chat must still pass.
// A mutation that does not change the source, or that fails to parse, is not a
// kill. The suite copies the modules into a temporary directory and never
// rewrites this checkout.
//
//   node test/refusal-mutations.mjs

import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const source = readFileSync(join(root, 'bot-runtime.js'), 'utf8')

const reply = (key) => `const messages = botMessages(update.locale)
      if (update.kind === 'callback') await this.answerCall(update.callbackId, messages.${key})
      else await this.say(update.chatId, messages.${key})`

/**
 * One source replacement. `from` must occur once.
 *
 * @param name - what the mutation puts back.
 * @param kills - scenario name that must fail.
 * @param from - the silent branch.
 * @param to - the branch with the refusal sentence restored.
 */
function mutation (name, kills, from, to) {
  return { name, kills, from, to }
}

const mutations = [
  mutation(
    'private-only reply',
    'group message after mount',
    `      this.warn('private only')
      await this.quietCallback(update)
      return false`,
    `      this.warn('private only')
      ${reply('privateOnly')}
      return false`,
  ),
  mutation(
    'denied reply',
    'outsider private message after mount',
    `    if (decision === 'denied') {
      this.warn('denied')
      await this.quietCallback(update)
      return false
    }`,
    `    if (decision === 'denied') {
      this.warn('denied')
      ${reply('denied')}
      return false
    }`,
  ),
  mutation(
    'unreadable allowlist reply',
    'unreadable allowlist after mount',
    `    if (decision === 'unreadable') {
      // accessDecision already logged the reason. Nothing is sent and nothing runs.
      await this.quietCallback(update)
      return false
    }`,
    `    if (decision === 'unreadable') {
      ${reply('denied')}
      return false
    }`,
  ),
  mutation(
    'private-only typing',
    'group message after mount',
    `      this.warn('private only')
      await this.quietCallback(update)
      return false`,
    `      this.warn('private only')
      await this.chatAction(update.chatId)
      await this.quietCallback(update)
      return false`,
  ),
  mutation(
    'edited refusal reply',
    'edited group message after mount',
    `      this.warn('private only')
      await this.quietCallback(update)
      return false`,
    `      this.warn('private only')
      if (update.edited === true) await this.say(update.chatId, botMessages(update.locale).privateOnly)
      await this.quietCallback(update)
      return false`,
  ),
  mutation(
    'callback refusal text',
    'outsider callback after mount',
    `  async quietCallback (update) {
    if (update.kind !== 'callback' || update.callbackId === '') return
    await this.answerCall(update.callbackId, undefined)
  }`,
    `  async quietCallback (update) {
    if (update.kind !== 'callback' || update.callbackId === '') return
    const messages = botMessages(update.locale)
    await this.answerCall(update.callbackId, messages.denied)
  }`,
  ),
]

/** Apply one mutation, or throw when the anchor is missing or repeated. */
function apply (change) {
  const hits = source.split(change.from).length - 1
  if (hits !== 1) {
    throw new Error(`${change.name}: anchor found ${String(hits)} times`)
  }
  const next = source.replace(change.from, change.to)
  if (next === source) throw new Error(`${change.name}: replacement did not change the source`)
  return next
}

/**
 * Run the silent-refusal file against one copy of the runtime.
 *
 * @param runtimeSource - `bot-runtime.js` contents.
 * @returns the child process result.
 */
function runCopy (runtimeSource) {
  const dir = mkdtempSync(join(tmpdir(), 'silent-refusal-'))
  try {
    mkdirSync(join(dir, 'test'))
    writeFileSync(join(dir, 'bot-runtime.js'), runtimeSource)
    for (const file of ['bot.js', 'telegram.js', 'webhook.js']) {
      cpSync(join(root, file), join(dir, file))
    }
    cpSync(join(root, 'test', 'silent-refusals.mjs'), join(dir, 'test', 'silent-refusals.mjs'))
    return spawnSync(process.execPath, ['test/silent-refusals.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const baseline = runCopy(source)
const baselineOut = `${baseline.stdout ?? ''}${baseline.stderr ?? ''}`
if (baseline.status !== 0) {
  console.error(baselineOut)
  console.error('baseline silent-refusals failed; mutations were not run')
  process.exit(1)
}

let failed = 0
for (const change of mutations) {
  const result = runCopy(apply(change))
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const killed = result.status !== 0
    && output.includes(`FAIL ${change.kills}`)
    && output.includes('ok   owner private message')
    && !output.includes('SyntaxError')
  if (killed) {
    console.log(`killed ${change.name}`)
    continue
  }
  failed += 1
  console.error(`SURVIVED ${change.name}\n${output}\n`)
}

console.log(`mutations: ${String(mutations.length - failed)}/${String(mutations.length)} killed`)
process.exit(failed === 0 ? 0 : 1)
