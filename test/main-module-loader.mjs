/**
 * Redirect test imports to `.compare-main-*.js` snapshots when `USE_MAIN_MODULES=1`.
 */

import { existsSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))

export async function resolve (specifier, context, nextResolve) {
  if (process.env.USE_MAIN_MODULES !== '1') {
    return nextResolve(specifier, context)
  }
  const parent = context.parentURL ?? ''
  if (!parent.includes('/test/bot.mjs')) {
    return nextResolve(specifier, context)
  }
  if (specifier === '../bot.js') {
    const target = `${ROOT}/.compare-main-bot.js`
    if (existsSync(target)) {
      return { url: pathToFileURL(target).href, shortCircuit: true }
    }
  }
  if (specifier === '../bot-runtime.js') {
    const target = `${ROOT}/.compare-main-bot-runtime.js`
    if (existsSync(target)) {
      return { url: pathToFileURL(target).href, shortCircuit: true }
    }
  }
  return nextResolve(specifier, context)
}