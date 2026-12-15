/**
 * Plugin-wide default model setting (`settings.json`) and per-session editor
 * state (`session-models.json`), backed by concurrency-safe atomic JSON stores.
 */
import { badRequest } from '../error.js'
import { parseLanguageSetting } from '../i18n.js'
import { parseModelSetting } from '../model-route.js'
import { createJsonFileStore } from './fs.js'

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
export const MAX_SESSION_ID = 200
const MAX_SESSION_ENTRY_BYTES = 16 * 1024

/** Sanitize a session identifier without throwing; returns `undefined` when invalid. */
export function parseSessionId(value) {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  if (!trimmed || trimmed.length > MAX_SESSION_ID || FORBIDDEN_KEYS.has(trimmed)) return undefined
  return trimmed
}

/** @param {unknown} sessionId */
export function assertSessionId(sessionId) {
  const id = parseSessionId(sessionId)
  if (!id) throw badRequest('会话 ID 无效', 'Invalid session id')
  return id
}

/** Build a null-prototype copy of plain own properties, skipping prototype-polluting keys. */
function cleanMap(raw) {
  const out = Object.create(null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(key) || !key || key.length > MAX_SESSION_ID) continue
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      const entry = Object.create(null)
      for (const [k, v] of Object.entries(value)) {
        if (!FORBIDDEN_KEYS.has(k) && v !== undefined) entry[k] = v
      }
      out[key] = entry
    }
  }
  return out
}

/**
 * @param {string} file absolute path of settings.json
 */
export function createSettingsStore(file) {
  const store = createJsonFileStore(file, {
    pretty: true,
    defaultValue: () => ({ model: { mode: 'default' }, language: 'auto' }),
    parse: raw => ({
      model: parseModelSetting(raw?.model),
      language: parseLanguageSetting(raw?.language),
    }),
  })

  return {
    file,
    async read() {
      return store.read()
    },
    write(input) {
      return store.update(current => {
        const model = input && 'model' in input ? parseModelSetting(input.model) : current.model
        const language = input && 'language' in input ? parseLanguageSetting(input.language) : current.language
        return {
          next: { model, language },
          result: { model, language },
        }
      })
    },
  }
}

/**
 * Per-session editor state stored as `<dataDir>/session-models.json`
 * (most recent `limit` sessions kept): model choice, background notes, and
 * context switches. Uses null-prototype maps, validates session IDs, enforces
 * per-entry size limits, and returns shallow clones so callers cannot mutate cache.
 * @param {string} file
 * @param {number} [limit]
 */
export function createSessionStore(file, limit = 300) {
  const store = createJsonFileStore(file, {
    pretty: true,
    defaultValue: () => ({ sessions: Object.create(null) }),
    parse: raw => ({ sessions: cleanMap(raw?.sessions) }),
  })

  const isEmpty = entry => Object.keys(entry).every(key => entry[key] === undefined)

  return {
    file,
    async get(sessionId) {
      const id = assertSessionId(sessionId)
      const { sessions } = await store.read()
      return sessions[id] ? { ...sessions[id] } : {}
    },
    patch(sessionId, patch) {
      return store.update(current => {
        const id = assertSessionId(sessionId)
        if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
          throw badRequest('会话状态补丁必须是对象', 'Session state patch must be an object')
        }
        const sessions = Object.assign(Object.create(null), current.sessions)
        const entry = Object.assign(Object.create(null), sessions[id])
        for (const [key, value] of Object.entries(patch)) {
          if (FORBIDDEN_KEYS.has(key)) throw badRequest(`非法的字段名：${key}`, `Invalid field name: ${key}`)
          if (value === undefined) delete entry[key]
          else entry[key] = value
        }
        if (Buffer.byteLength(JSON.stringify(entry)) > MAX_SESSION_ENTRY_BYTES) {
          throw badRequest('会话状态数据过大', 'Session state data is too large')
        }
        delete sessions[id]
        if (!isEmpty(entry)) sessions[id] = entry
        const kept = Object.create(null)
        for (const [k, v] of Object.entries(sessions).slice(-limit)) {
          kept[k] = v
        }
        return {
          next: { sessions: kept },
          result: { ...entry },
        }
      })
    },
  }
}
