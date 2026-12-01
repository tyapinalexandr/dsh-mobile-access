// Premount brief webhook replies: allowlist read failures must not silence owners.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const indexSource = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
assert.match(
  indexSource,
  /allowed !== undefined && !isAllowedUser/,
  'suppressed only when the allowlist was read and the sender is not on it',
)
assert.doesNotMatch(
  indexSource,
  /readTelegramUsers\(ctx\.credentials\)\.catch\(\(\) => \[\]\)/,
  'an unreadable allowlist must not be treated as empty',
)

console.log(`${import.meta.url}: premount brief-reply guards ok`)