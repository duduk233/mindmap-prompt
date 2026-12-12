/**
 * Reactive UI locale store (`zh` / `en` / `auto`) for the shared editor and
 * host client wrappers. Persists the preference to localStorage for instant
 * first paint and stays in sync with host `settings.json`.
 */
import { parseLanguageSetting, resolveLocale } from '@mindmap-prompt/core/i18n.js'
import { useSyncExternalStore } from './react.js'
import { readLocal, writeLocal } from './storage.js'

const listeners = new Set()
let languagePref = 'auto'
let loadedFromStorage = false

function loadFromStorage() {
  if (loadedFromStorage) return
  try {
    const raw = readLocal('language')
    if (raw) languagePref = parseLanguageSetting(raw)
    loadedFromStorage = true
  } catch {
    // Host storage prefix may not be configured yet; try again later.
  }
}

function emit() {
  for (const fn of [...listeners]) fn()
}

/** Reset cached storage state when `configureEditor` binds a new host prefix. */
export function reloadLanguageFromStorage() {
  loadedFromStorage = false
  const prev = languagePref
  languagePref = 'auto'
  loadFromStorage()
  if (languagePref !== prev) emit()
}

/** @returns {'auto' | 'zh' | 'en'} */
export function getLanguage() {
  loadFromStorage()
  return languagePref
}

/** @returns {'zh' | 'en'} */
export function getLocale() {
  return resolveLocale(getLanguage())
}

/**
 * Update the active language preference and notify all subscribed views.
 * @param {unknown} next
 */
export function setLanguage(next) {
  const normalized = parseLanguageSetting(next)
  loadedFromStorage = true
  if (normalized === languagePref) return
  languagePref = normalized
  try {
    writeLocal('language', normalized)
  } catch {
    // Ignore storage unavailability in tests/headless mode.
  }
  emit()
}

/** @param {{ language?: unknown } | null | undefined} settings */
export function syncLanguageFromSettings(settings) {
  if (settings && typeof settings === 'object' && 'language' in settings) {
    setLanguage(settings.language)
  }
}

/** @param {() => void} listener */
export function subscribeLocale(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/**
 * Non-hook bilingual selector for imperative handlers and host adapters.
 * @template T
 * @param {T} zh
 * @param {T} en
 * @returns {T}
 */
export function L(zh, en) {
  return getLocale() === 'en' ? en : zh
}

/** @returns {'zh' | 'en'} */
export function useLocale() {
  return useSyncExternalStore(subscribeLocale, getLocale, getLocale)
}

/** @returns {'auto' | 'zh' | 'en'} */
export function useLanguage() {
  return useSyncExternalStore(subscribeLocale, getLanguage, getLanguage)
}

/**
 * Reactive bilingual helper for React components.
 * @returns {<T>(zh: T, en: T) => T}
 */
export function useT() {
  const locale = useLocale()
  return (zh, en) => locale === 'en' ? en : zh
}
