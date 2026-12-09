/**
 * Safe Cordis service lookup helper (tolerates optional/missing services).
 */

/** @param {any} ctx @param {string} name */
export function safeGet(ctx, name) {
  try {
    if (typeof ctx.reflect?.get === 'function') {
      const value = ctx.reflect.get(name, false)
      if (value !== undefined) return value
    }
    return typeof ctx.get === 'function' ? ctx.get(name) : ctx[name]
  } catch {
    return undefined
  }
}
