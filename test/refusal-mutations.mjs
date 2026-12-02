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
if (failed !== 0) process.exit(1)

const botSource = readFileSync(join(root, 'bot.js'), 'utf8')
const runtimeSource = source

/**
 * One replacement in `file`. `from` must occur once.
 *
 * @param file - `bot.js` or `bot-runtime.js`.
 * @param name - what the mutation puts back.
 * @param kills - scenario name that must fail.
 * @param from - the behaviour under test.
 * @param to - the behaviour with that part removed.
 */
function botMutation (file, name, kills, from, to) {
  return { file, name, kills, from, to }
}

const botMutations = [
  botMutation(
    'bot.js',
    'labelled settings card',
    'settings text is compact',
    `  const lines = [
    messages.settingsTitle,
    '',
    shortTitle(facts?.session?.title, messages),
    \`\${messages.settingsArea}: \${directory}\`,
    settingsModelLine(facts, messages),
  ]`,
    `  const lines = [messages.settingsTitle, '', ...renderStatusFacts({ facts, messages }), '', messages.settingsScopeNote]`,
  ),
  botMutation(
    'bot-runtime.js',
    'mode list becomes a second settings card',
    'agent mode change edits the open settings message',
    `      await this.sendAgentPresets(update.chatId, messages, { settingsMessageId: update.messageId })`,
    `      await this.sendAgentPresets(update.chatId, messages)`,
  ),
  botMutation(
    'bot-runtime.js',
    'mode change sends a new message',
    'agent mode change edits the open settings message',
    '        await this.refreshSettings(update.chatId, messages, homeId, ack)\n        await this.dismiss(update.chatId, update.messageId, ack)',
    '        await this.say(update.chatId, ack)\n        await this.refreshSettings(update.chatId, messages, homeId, ack)\n        await this.dismiss(update.chatId, update.messageId, ack)',
  ),
  botMutation(
    'bot-runtime.js',
    'chat list stays after a choice',
    'a chosen chat removes the list',
    '    await this.dismiss(update.chatId, update.messageId, `${note}: ${shortTitle(picked.title, messages)}`)',
    '    await this.replace(update, `${note}: ${shortTitle(picked.title, messages)}`)',
  ),
  botMutation(
    'bot-runtime.js',
    'workspace list stays after a choice',
    'a chosen workspace removes the list',
    `      const line = \`\${messages.workspaceChosen}: \${title} — \${path}\`
      await this.dismiss(update.chatId, update.messageId, line)`,
    `      const line = \`\${messages.workspaceChosen}: \${title} — \${path}\`
      await this.replace(update, line)`,
  ),
  botMutation(
    'bot-runtime.js',
    'current workspace list stays',
    'choosing the current workspace again does not call create',
    `      const line = \`\${messages.workspaceAlreadyHere}: \${title} — \${path}\`
      await this.answerCall(callbackId, messages.workspaceAlreadyHere)
      await this.dismiss(update.chatId, update.messageId, line)`,
    `      const line = \`\${messages.workspaceAlreadyHere}: \${title} — \${path}\`
      await this.answerCall(callbackId, messages.workspaceAlreadyHere)
      await this.replace(update, line)`,
  ),
  botMutation(
    'bot-runtime.js',
    'workspace attach failure stays on the list',
    'workspace attach-failed leaves the binding unchanged',
    '        await this.dismiss(update.chatId, update.messageId, messages.workspaceAttachFailed)',
    '        await this.replace(update, messages.workspaceAttachFailed)',
  ),
  botMutation(
    'bot-runtime.js',
    'workspace error stays on the list',
    'picking a missing workspace answers with workspace not found',
    '      await this.dismiss(update.chatId, update.messageId, reason)',
    '      await this.replace(update, reason)',
  ),
  botMutation(
    'bot-runtime.js',
    'model list stays after a choice',
    'a model choice removes the list',
    '    await this.dismiss(update.chatId, update.messageId, okLine)',
    '    await this.replace(update, okLine)',
  ),
  botMutation(
    'bot-runtime.js',
    'fast list stays after a choice',
    'fast mode removes the model list',
    '    await this.dismiss(update.chatId, update.messageId, `${label}: ${menu.entry.model.name}`)',
    '    await this.replace(update, `${label}: ${menu.entry.model.name}`)',
  ),
  botMutation(
    'bot-runtime.js',
    'access list stays after a choice',
    'an access choice removes the list',
    '      await this.dismiss(update.chatId, update.messageId, outcome.text)',
    '      await this.replace(update, outcome.text)',
  ),
  botMutation(
    'bot-runtime.js',
    'access confirmation stays',
    'cancelling access removes the confirmation',
    '      await this.dismiss(update.chatId, update.messageId, text)',
    '      await this.editPlain(update.chatId, update.messageId, text, null)',
  ),
  botMutation(
    'bot-runtime.js',
    'context choice deletes settings',
    'a context choice updates settings in place',
    `        : messages.contextSet.replace('{model}', fill.model).replace('{tier}', fill.tier)
      await this.refreshSettings(update.chatId, messages, update.messageId, line)`,
    `        : messages.contextSet.replace('{model}', fill.model).replace('{tier}', fill.tier)
      await this.dismiss(update.chatId, update.messageId, line)`,
  ),
  botMutation(
    'bot-runtime.js',
    'delete failure leaves the list',
    'a selection screen older than 48 hours collapses',
    `  async dismiss (chatId, messageId, text) {
    if (await this.removeMessage(chatId, messageId)) return
    await this.editPlain(chatId, messageId, text, null)
  }`,
    `  async dismiss (chatId, messageId, text) {
    if (await this.removeMessage(chatId, messageId)) return
  }`,
  ),
  botMutation(
    'bot-runtime.js',
    'delete failure logged with an id',
    'a selection screen older than 48 hours collapses',
    `    const answer = await deleteMessage({ token, chatId, messageId })
    return answer.ok === true`,
    `    const answer = await deleteMessage({ token, chatId, messageId })
    if (!answer.ok) this.warn(\`could not delete \${String(messageId)}: \${answer.description}\`)
    return answer.ok === true`,
  ),
]

/** Apply one bot mutation, or throw when the anchor is missing or repeated. */
function applyTo (origin, change) {
  const hits = origin.split(change.from).length - 1
  if (hits !== 1) throw new Error(`${change.name}: anchor found ${String(hits)} times`)
  const next = origin.replace(change.from, change.to)
  if (next === origin) throw new Error(`${change.name}: replacement did not change the source`)
  return next
}

/**
 * Run one settings scenario, plus `commands`, against mutated sources.
 *
 * @param files - `{ 'bot.js', 'bot-runtime.js' }` contents.
 * @returns the child process result.
 */
function runBot (files) {
  const dir = mkdtempSync(join(tmpdir(), 'settings-screen-'))
  try {
    mkdirSync(join(dir, 'test'))
    writeFileSync(join(dir, 'bot.js'), files['bot.js'])
    writeFileSync(join(dir, 'bot-runtime.js'), files['bot-runtime.js'])
    for (const file of ['telegram.js', 'webhook.js']) {
      cpSync(join(root, file), join(dir, file))
    }
    for (const file of ['bot.mjs', 'plan-3-4-strings.mjs', 'cordis-like-ctx.mjs']) {
      cpSync(join(root, 'test', file), join(dir, 'test', file))
    }
    return spawnSync(process.execPath, ['test/bot.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        PLAN_ONLY: '1',
        PLAN_NAMES: `${files.kills},commands`,
      },
    })
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const botBaseline = runBot({
  'bot.js': botSource,
  'bot-runtime.js': runtimeSource,
  kills: 'settings text is compact',
})
const botBaselineOut = `${botBaseline.stdout ?? ''}${botBaseline.stderr ?? ''}`
if (botBaseline.status !== 0) {
  console.error(botBaselineOut)
  console.error('baseline settings scenarios failed; mutations were not run')
  process.exit(1)
}

let botFailed = 0
for (const change of botMutations) {
  const files = {
    'bot.js': botSource,
    'bot-runtime.js': runtimeSource,
    kills: change.kills,
  }
  files[change.file] = applyTo(change.file === 'bot.js' ? botSource : runtimeSource, change)
  const result = runBot(files)
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  const killed = result.status !== 0
    && output.includes(`FAIL ${change.kills}`)
    && output.includes('ok   commands')
    && !output.includes('SyntaxError')
  if (killed) {
    console.log(`killed ${change.name}`)
    continue
  }
  botFailed += 1
  console.error(`SURVIVED ${change.name}\n${output}\n`)
}

console.log(`settings mutations: ${String(botMutations.length - botFailed)}/${String(botMutations.length)} killed`)
process.exit(botFailed === 0 ? 0 : 1)
