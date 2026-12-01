/**
 * Cordis inject context proxy for tests: throws on undeclared service reads,
 * but allows the mixin API Cordis installs on every ctx
 * (`vendor/cordis/src/reflect.ts:255-258` on DSH 0.2.3-alpha.2 @4b399c39).
 */

/** @see vendor/cordis/src/reflect.ts:255-258 */
export const CORDIS_CTX_MIXIN_METHODS = [
  'get',
  'set',
  'provide',
  'accessor',
  'mixin',
  'runtime',
  'effect',
  'inject',
  'plugin',
  'on',
  'once',
  'parallel',
  'emit',
  'serial',
  'bail',
  'waterfall',
]

const mixinSet = new Set(CORDIS_CTX_MIXIN_METHODS)

function defaultMixin (prop) {
  if (prop === 'get') return () => undefined
  if (prop === 'on') return () => () => {}
  if (prop === 'effect') {
    return (run) => {
      const result = run()
      return typeof result === 'function' ? result : () => {}
    }
  }
  return undefined
}

/**
 * @param shape - own properties of the inject fork (services + logger + hooks).
 * @returns a proxy that matches Cordis undeclared-read semantics for tests.
 */
export function cordisLikeInjectContext (shape) {
  return new Proxy(shape, {
    get (target, prop, receiver) {
      if (typeof prop === 'symbol') return Reflect.get(target, prop, receiver)
      if (Object.prototype.hasOwnProperty.call(target, prop)) {
        return Reflect.get(target, prop, receiver)
      }
      const name = String(prop)
      if (mixinSet.has(name)) {
        const own = Reflect.get(target, prop, receiver)
        return own !== undefined ? own : defaultMixin(name)
      }
      throw new Error(`cannot get property "${name}" without inject`)
    },
    set (target, prop, value, receiver) {
      if (typeof prop === 'symbol') return Reflect.set(target, prop, value, receiver)
      const name = String(prop)
      if (
        Object.prototype.hasOwnProperty.call(target, prop)
        || mixinSet.has(name)
      ) {
        return Reflect.set(target, prop, value, receiver)
      }
      throw new Error(`cannot set property "${name}" without provide`)
    },
  })
}

/**
 * @param shape - plain ctx record before the bot is constructed.
 */
export function cordisLikeBotContext (shape) {
  return cordisLikeInjectContext(shape)
}