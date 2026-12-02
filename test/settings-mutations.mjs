// Gate mutations for the compact settings card and selection screens.
//
// Each mutation puts one behaviour back. The named scenario must fail, and
// `commands` must still pass. A mutation that does not change the source, or
// that fails to parse, is not a kill. The suite copies the modules into a
// temporary directory and never rewrites this checkout.
//
//   node test/settings-mutations.mjs

import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))

const botSource = readFileSync(join(root, 'bot.js'), 'utf8')
const runtimeSource = readFileSync(join(root, 'bot-runtime.js'), 'utf8')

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
  ]
  const known = (value) => typeof value === 'string' && value !== '' && value !== messages.headerUnknown
  if (known(facts?.workspace)) lines.push(\`\${messages.settingsArea}: \${facts.workspace}\`)`,
    `  const lines = [messages.settingsTitle, '', ...renderStatusFacts({ facts, messages })]
  const known = (value) => typeof value === 'string' && value !== '' && value !== messages.headerUnknown
  if (false) lines.push(\`\${messages.settingsArea}: \${facts.workspace}\`)`,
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
    '    const line = `${note}: ${shortTitle(picked.title, messages)}`\n    await this.answerCall(callbackId, line)\n    await this.dismiss(update.chatId, update.messageId, line)',
    '    const line = `${note}: ${shortTitle(picked.title, messages)}`\n    await this.answerCall(callbackId, line)\n    await this.editPlain(update.chatId, update.messageId, line, null)',
  ),
  botMutation(
    'bot-runtime.js',
    'workspace list stays after a choice',
    'a chosen workspace removes the list',
    `      const line = \`\${messages.workspaceChosen}: \${title} — \${path}\`
      await this.answerCall(callbackId, line)
      await this.dismiss(update.chatId, update.messageId, line)`,
    `      const line = \`\${messages.workspaceChosen}: \${title} — \${path}\`
      await this.answerCall(callbackId, line)
      await this.editPlain(update.chatId, update.messageId, line, null)`,
  ),
  botMutation(
    'bot-runtime.js',
    'current workspace list stays',
    'choosing the current workspace again does not call create',
    `      const line = \`\${messages.workspaceAlreadyHere}: \${title} — \${path}\`
      await this.answerCall(callbackId, line)
      await this.dismiss(update.chatId, update.messageId, line)`,
    `      const line = \`\${messages.workspaceAlreadyHere}: \${title} — \${path}\`
      await this.answerCall(callbackId, messages.workspaceAlreadyHere)
      await this.editPlain(update.chatId, update.messageId, line, null)`,
  ),
  botMutation(
    'bot-runtime.js',
    'workspace attach failure stays on the list',
    'workspace attach-failed leaves the binding unchanged',
    '        await this.editPlain(update.chatId, update.messageId, messages.workspaceAttachFailed, null)',
    '        await this.dismiss(update.chatId, update.messageId, messages.workspaceAttachFailed)',
  ),
  botMutation(
    'bot-runtime.js',
    'workspace error stays on the list',
    'picking a missing workspace answers with workspace not found',
    '      await this.editPlain(update.chatId, update.messageId, reason, null)',
    '      await this.dismiss(update.chatId, update.messageId, reason)',
  ),
  botMutation(
    'bot-runtime.js',
    'model list stays after a choice',
    'a model choice removes the list',
    '    await this.dismiss(update.chatId, update.messageId, okLine)',
    '    await this.editPlain(update.chatId, update.messageId, okLine, null)',
  ),
  botMutation(
    'bot-runtime.js',
    'fast list stays after a choice',
    'fast mode removes the model list',
    '    const line = `${label}: ${menu.entry.model.name}`\n    await this.answerCall(callbackId, line)\n    await this.dismiss(update.chatId, update.messageId, line)',
    '    const line = `${label}: ${menu.entry.model.name}`\n    await this.answerCall(callbackId, line)\n    await this.editPlain(update.chatId, update.messageId, line, null)',
  ),
  botMutation(
    'bot-runtime.js',
    'access list stays after a choice',
    'an access choice removes the list',
    '      await this.dismiss(update.chatId, update.messageId, outcome.text)',
    '      await this.editPlain(update.chatId, update.messageId, outcome.text, null)',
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
  botMutation(
    'bot-runtime.js',
    'S5',
    'a selection screen older than 48 hours collapses',
    `  async dismiss (chatId, messageId, text) {
    if (await this.removeMessage(chatId, messageId)) return
    await this.editPlain(chatId, messageId, text, null)
  }`,
    `  async dismiss (chatId, messageId, text) {
    if (await this.removeMessage(chatId, messageId)) return
    await this.say(chatId, text)
    await this.editPlain(chatId, messageId, text, null)
  }`,
  ),
  botMutation(
    'bot-runtime.js',
    'S12',
    'a selection screen older than 48 hours collapses',
    '    await this.editPlain(chatId, messageId, text, null)',
    '    await this.editPlain(chatId, messageId, `could not delete\\n${text}`, null)',
  ),
  botMutation(
    'bot-runtime.js',
    'S14',
    'turning a chat page does not delete the list',
    `    await this.answerCall(update.callbackId, undefined)
    await this.deliver(update.chatId, view.text, view.markup, update.messageId)
  }

  /**
   * Draw another page of a workspace list into the message that held the button.`,
    `    await this.answerCall(update.callbackId, undefined)
    await this.removeMessage(update.chatId, update.messageId)
    await this.deliver(update.chatId, view.text, view.markup, update.messageId)
  }

  /**
   * Draw another page of a workspace list into the message that held the button.`,
  ),
  botMutation(
    'bot-runtime.js',
    'chat toast drops the name',
    'a chosen chat removes the list',
    '    const line = `${note}: ${shortTitle(picked.title, messages)}`\n    await this.answerCall(callbackId, line)',
    '    const line = `${note}: ${shortTitle(picked.title, messages)}`\n    await this.answerCall(callbackId, note)',
  ),
  botMutation(
    'bot-runtime.js',
    'fast toast is empty',
    'fast mode removes the model list',
    '    const line = `${label}: ${menu.entry.model.name}`\n    await this.answerCall(callbackId, line)',
    '    const line = `${label}: ${menu.entry.model.name}`\n    await this.answerCall(callbackId, undefined)',
  ),
  botMutation(
    'bot-runtime.js',
    'workspace toast drops the name',
    'a chosen workspace names itself in the toast',
    '      const line = `${messages.workspaceChosen}: ${title} — ${path}`\n      await this.answerCall(callbackId, line)',
    '      const line = `${messages.workspaceChosen}: ${title} — ${path}`\n      await this.answerCall(callbackId, messages.workspaceChosen)',
  ),
  botMutation(
    'bot-runtime.js',
    'fast toast leaks apiKey',
    'fast mode removes the model list',
    '    const line = `${label}: ${menu.entry.model.name}`',
    '    const line = `${label}: ${menu.entry.model.name} apiKey`',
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
