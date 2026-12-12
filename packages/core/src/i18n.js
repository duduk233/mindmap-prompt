/**
 * Shared locale primitives (`zh` / `en` / `auto`) for core, editor, and hosts.
 * Zero external dependencies; works identically in Node and browser runtimes.
 */

export const SUPPORTED_LOCALES = Object.freeze(['zh', 'en'])

/** @typedef {'zh' | 'en'} Locale */
/** @typedef {'auto' | 'zh' | 'en'} LanguageSetting */

/**
 * Normalize a persisted language preference (`'auto' | 'zh' | 'en'`).
 * @param {unknown} value
 * @returns {LanguageSetting}
 */
export function parseLanguageSetting(value) {
  if (value === 'en' || value === 'zh' || value === 'auto') return value
  if (typeof value === 'string') {
    const lower = value.trim().toLowerCase()
    if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) return 'en'
    if (lower === 'zh' || lower.startsWith('zh-') || lower.startsWith('zh_')) return 'zh'
  }
  return 'auto'
}

/**
 * Detect UI locale in browser/desktop webview environments.
 * In headless Node (no `window`/`document`), defaults to `'zh'` to preserve
 * existing CLI/test defaults unless an explicit locale is provided.
 * @returns {Locale}
 */
export function detectRuntimeLocale() {
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const lang = typeof navigator !== 'undefined' ? String(navigator.language || '') : ''
    if (lang) return /^zh(?:[-_]|$)/i.test(lang) ? 'zh' : 'en'
  }
  return 'zh'
}

/**
 * Resolve `'auto' | 'zh' | 'en' | undefined` into a concrete `'zh' | 'en'` locale.
 * @param {unknown} value
 * @returns {Locale}
 */
export function resolveLocale(value) {
  const pref = parseLanguageSetting(value)
  if (pref === 'en' || pref === 'zh') return pref
  return detectRuntimeLocale()
}

/**
 * @param {unknown} locale
 * @returns {boolean}
 */
export function isEnglish(locale) {
  return resolveLocale(locale) === 'en'
}
