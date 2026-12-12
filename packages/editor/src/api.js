import { useEffect, useState } from './react.js'
import { getLocale, reloadLanguageFromStorage, syncLanguageFromSettings } from './i18n.js'

let host

// Each plugin bundles its own editor and provides its host services at setup.
export function configureEditor(options) {
  host = options
  reloadLanguageFromStorage()
}

export function storageKey(key) {
  return `${host.storagePrefix}:${key}`
}

const CHANGES = new Set(['save-settings', 'save-prompt', 'reset-prompt'])
const HISTORY_CHANGES = new Set(['save-history', 'delete-history'])
const TEMPLATE_CHANGES = new Set(['save-template', 'delete-template'])
const SESSION_CHANGES = new Set(['save-session-background', 'save-session-context', 'save-session-model'])
const CHANGED = 'changed'
const HISTORY_CHANGED = 'history'
const TEMPLATES_CHANGED = 'templates'
const SESSION_CHANGED = 'session'

const FOCUS_DEBOUNCE_MS = 300
const focusSubscribers = new Set()
let focusBound = false
let focusTimer

function onWindowFocus() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  clearTimeout(focusTimer)
  focusTimer = setTimeout(() => {
    focusTimer = undefined
    for (const fn of [...focusSubscribers]) fn()
  }, FOCUS_DEBOUNCE_MS)
}

function subscribeFocus(fn) {
  focusSubscribers.add(fn)
  if (!focusBound && typeof globalThis.addEventListener === 'function') {
    focusBound = true
    globalThis.addEventListener('focus', onWindowFocus)
  }
  return () => {
    focusSubscribers.delete(fn)
    if (!focusSubscribers.size && focusBound) {
      clearTimeout(focusTimer)
      focusTimer = undefined
      globalThis.removeEventListener?.('focus', onWindowFocus)
      focusBound = false
    }
  }
}

function notify(event, detail) {
  globalThis.dispatchEvent?.(new CustomEvent(storageKey(`event:${event}`), { detail }))
}

const LOCALE_ACTIONS = new Set(['prompts', 'save-prompt', 'reset-prompt'])

export async function call(action, body = {}, signal) {
  const payload = LOCALE_ACTIONS.has(action) && body && typeof body === 'object' && !('locale' in body)
    ? { ...body, locale: getLocale() }
    : body
  const value = await host.request(action, payload, signal)
  if (action === 'settings' || action === 'save-settings') syncLanguageFromSettings(value)
  if (CHANGES.has(action)) notify(CHANGED, { action })
  if (HISTORY_CHANGES.has(action)) notify(HISTORY_CHANGED, { action })
  if (TEMPLATE_CHANGES.has(action)) notify(TEMPLATES_CHANGED, { action })
  if (SESSION_CHANGES.has(action) && body.sessionId) {
    notify(SESSION_CHANGED, { action, sessionId: String(body.sessionId), value })
  }
  return value
}

function listen(event, handler) {
  const eventName = storageKey(`event:${event}`)
  globalThis.addEventListener?.(eventName, handler)
  const offFocus = subscribeFocus(handler)
  return () => {
    globalThis.removeEventListener?.(eventName, handler)
    offFocus()
  }
}

export const onSettingsChanged = fn => listen(CHANGED, () => fn())
export const onHistoryChanged = fn => listen(HISTORY_CHANGED, () => fn())
export const onTemplatesChanged = fn => listen(TEMPLATES_CHANGED, () => fn())

export function onSessionChanged(sessionId, fn) {
  const handler = event => {
    if (event.detail?.sessionId === sessionId) fn(event.detail.action, event.detail.value)
  }
  const eventName = storageKey(`event:${SESSION_CHANGED}`)
  globalThis.addEventListener?.(eventName, handler)
  return () => globalThis.removeEventListener?.(eventName, handler)
}

export function generate(action, body, onEvent, signal) {
  const payload = body && typeof body === 'object' && !('locale' in body)
    ? { ...body, locale: getLocale() }
    : body
  return host.generate(action, payload, onEvent, signal)
}

/**
 * Load a host workspace resource and automatically re-fetch on invalidation or window focus.
 * @param {string} action
 * @param {((fn: () => void) => () => void) | null} [subscribe]
 * @param {{ enabled?: boolean, initial?: any, map?: (v: any) => any, onError?: (e: Error) => void }} [options]
 */
export function useHostResource(action, subscribe, { enabled = true, initial = null, map, onError } = {}) {
  const [data, setData] = useState(initial)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!enabled) return undefined
    let live = true
    const load = () => call(action).then(
      value => {
        if (!live) return
        setData(map ? map(value) : value)
        setError('')
      },
      err => {
        if (!live) return
        if (onError) onError(err)
        else setError(err.message)
      },
    )
    load()
    const off = subscribe ? subscribe(load) : undefined
    return () => { live = false; off?.() }
  }, [action, enabled])
  return [data, setData, error]
}
