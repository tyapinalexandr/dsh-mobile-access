// Cordis-like inject context matches vendor/cordis/src/reflect.ts mixin and provide rules.

import assert from 'node:assert/strict'
import { cordisLikeInjectContext } from './cordis-like-ctx.mjs'

const ctx = cordisLikeInjectContext({ sessionController: { list: () => ({ items: [] }) } })

assert.throws(() => { ctx.mystery = 1 }, /cannot set property "mystery" without provide/)
assert.throws(() => { ctx.sessionController = {} }, /cannot set property "sessionController" without provide/)

for (const name of ['mixin', 'plugin', 'provide', 'parallel']) {
  assert.equal(typeof ctx[name], 'function', `mixin ${name} is callable (vendor/cordis/src/reflect.ts:255-258)`)
}

console.log(`${import.meta.url}: cordis-like proxy ok`)