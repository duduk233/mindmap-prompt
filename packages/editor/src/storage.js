/**
 * Safe namespaced localStorage helpers for editor persistence and view preferences.
 */
import { storageKey } from './api.js'

export function getStorage() {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function readLocal(key) {
  try {
    return getStorage()?.getItem(storageKey(key)) ?? null
  } catch {
    return null
  }
}

export function writeLocal(key, value) {
  try {
    getStorage()?.setItem(storageKey(key), value)
  } catch {
    // Storage quota or private browsing restriction.
  }
}
