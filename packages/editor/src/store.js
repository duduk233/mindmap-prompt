/**
 * Per-session document store with undo/redo, user-edit revision tracking,
 * debounced localStorage persistence, pagehide flush, and bounded LRU session
 * eviction so browser quota never fills up.
 */
import { createDoc } from '@mindmap-prompt/core/model.js'
import { storageKey } from './api.js'
import {
  appendChat, clearChat, createThread, deleteThread, ensureScopeThread,
  getChatEntry, patchChat, selectThread,
} from './chatStore.js'
import { getStorage } from './storage.js'

export { appendChat, clearChat, createThread, deleteThread, ensureScopeThread, patchChat, selectThread }

const KEY = sessionId => storageKey(`doc:${sessionId}`)
const SESSION_LIMIT = 50
const HISTORY_LIMIT = 80
const COALESCE_MS = 900

/**
 * @typedef {import('@mindmap-prompt/core/model.js').PromptDoc} PromptDoc
 * @typedef {{
 *   doc: PromptDoc | null, past: PromptDoc[], future: PromptDoc[],
 *   tag: string, at: number, revision: number,
 *   archivedDocId?: string, archivedTitle?: string, taskSynced?: boolean,
 * }} DocEntry
 */

/** @type {Map<string, { sessionId: string, state: DocEntry, listeners: Set<() => void>, timer: any }>} */
const records = new Map()
let lifecycleBound = false

function writeImmediate(sessionId, doc) {
  const store = getStorage()
  if (!store) return
  try {
    const indexKey = storageKey('sessions')
    let order = []
    try {
      const raw = store.getItem(indexKey)
      if (raw) order = JSON.parse(raw).filter(id => typeof id === 'string' && id !== sessionId)
    } catch {
      order = []
    }
    if (doc) {
      while (order.length >= SESSION_LIMIT) {
        const evicted = order.shift()
        if (evicted) store.removeItem(KEY(evicted))
      }
      const payload = JSON.stringify(doc)
      for (;;) {
        try {
          store.setItem(KEY(sessionId), payload)
          break
        } catch (error) {
          if (!order.length) throw error
          const evicted = order.shift()
          if (evicted) store.removeItem(KEY(evicted))
        }
      }
      order.push(sessionId)
    } else {
      store.removeItem(KEY(sessionId))
    }
    store.setItem(indexKey, JSON.stringify(order))
  } catch {
    // Quota full or storage blocked: keep working in memory.
  }
}

export function flushPersistence() {
  for (const rec of records.values()) {
    if (rec.timer !== undefined) {
      clearTimeout(rec.timer)
      rec.timer = undefined
      writeImmediate(rec.sessionId, rec.state.doc)
    }
  }
}

export function disposePersistence() {
  flushPersistence()
  globalThis.removeEventListener?.('pagehide', flushPersistence)
  globalThis.removeEventListener?.('beforeunload', flushPersistence)
  lifecycleBound = false
}

function bindLifecycle() {
  if (lifecycleBound || typeof globalThis.addEventListener !== 'function') return
  lifecycleBound = true
  globalThis.addEventListener('pagehide', flushPersistence)
  globalThis.addEventListener('beforeunload', flushPersistence)
}

/** @param {string} sessionId */
function record(sessionId) {
  bindLifecycle()
  const key = KEY(sessionId)
  let rec = records.get(key)
  if (rec) {
    records.delete(key)
    records.set(key, rec)
    return rec
  }
  let doc = null
  const raw = getStorage()?.getItem(key)
  if (raw) {
    try {
      doc = createDoc(JSON.parse(raw), { keepIds: true })
    } catch {
      doc = null
    }
  }
  rec = {
    sessionId,
    state: { doc, past: [], future: [], tag: '', at: 0, revision: 0 },
    listeners: new Set(),
    timer: undefined,
  }
  records.set(key, rec)
  if (records.size > SESSION_LIMIT * 2) {
    for (const [oldKey, oldRec] of records) {
      if (oldKey !== key && oldRec.listeners.size === 0 && oldRec.timer === undefined) {
        records.delete(oldKey)
        if (records.size <= SESSION_LIMIT * 2) break
      }
    }
  }
  return rec
}

function emit(rec, next, shouldPersist = false) {
  rec.state = next
  if (shouldPersist) {
    clearTimeout(rec.timer)
    rec.timer = setTimeout(() => {
      rec.timer = undefined
      writeImmediate(rec.sessionId, rec.state.doc)
    }, 250)
  }
  for (const listener of rec.listeners) listener()
}

/** Subscribe exclusively to `PromptDoc` & undo/redo updates (ignores chat streaming). */
export function getDocEntry(sessionId) {
  return record(sessionId).state
}

/** Combined snapshot of doc + chat state for imperative callers and tests. */
export function getEntry(sessionId) {
  return { ...record(sessionId).state, ...getChatEntry(sessionId) }
}

export function subscribe(sessionId, listener) {
  const rec = record(sessionId)
  rec.listeners.add(listener)
  return () => rec.listeners.delete(listener)
}

/**
 * Replace the document. Consecutive changes with the same non-empty `tag`
 * inside a short window merge into one undo step (`ai:<run>` merges the whole run).
 * Silent updates (`history: false`) do not bump `revision` so undo toasts stay valid.
 */
export function setDoc(sessionId, update, tag = '', { history = true, archivedTitle, archived } = {}) {
  const rec = record(sessionId)
  const state = rec.state
  const next = update(state.doc)
  if (next === state.doc && archivedTitle === undefined && archived === undefined) return
  const taskSynced = next?.task !== state.doc?.task ? !history : state.taskSynced === true
  const archivedDocId = archived === true || archivedTitle !== undefined ? next?.id : state.archivedDocId
  if (!history) {
    emit(rec, {
      ...state,
      doc: next,
      taskSynced,
      ...archivedDocId !== undefined ? { archivedDocId } : {},
      ...archivedTitle !== undefined ? { archivedTitle } : {},
    }, true)
    return
  }
  const now = Date.now()
  const merge = tag !== '' && tag === state.tag && (now - state.at < COALESCE_MS || tag.startsWith('ai:'))
  const past = merge ? state.past : [...state.past, state.doc].slice(-HISTORY_LIMIT)
  emit(rec, {
    ...state,
    doc: next,
    past,
    future: [],
    tag,
    at: now,
    revision: state.revision + 1,
    taskSynced,
    archivedDocId,
    archivedTitle,
  }, true)
}

export function clearArchivedNotice(sessionId) {
  const rec = record(sessionId)
  if (!rec.state.archivedTitle) return
  emit(rec, { ...rec.state, archivedTitle: undefined })
}

export function undo(sessionId) {
  const rec = record(sessionId)
  const state = rec.state
  if (!state.past.length) return
  const restoringArchive = Boolean(state.archivedDocId && state.doc?.id === state.archivedDocId)
  const doc = keepMeta(state.past.at(-1), state.doc, restoringArchive, state.taskSynced === true)
  emit(rec, {
    ...state,
    doc,
    past: state.past.slice(0, -1),
    future: [state.doc, ...state.future],
    tag: '',
    at: 0,
    revision: state.revision + 1,
    archivedTitle: undefined,
  }, true)
}

export function redo(sessionId) {
  const rec = record(sessionId)
  const state = rec.state
  if (!state.future.length) return
  const [stepped, ...future] = state.future
  const doc = keepMeta(stepped, state.doc, false, state.taskSynced === true)
  emit(rec, {
    ...state,
    doc,
    past: [...state.past, state.doc].slice(-HISTORY_LIMIT),
    future,
    tag: '',
    at: 0,
    revision: state.revision + 1,
    archivedTitle: undefined,
  }, true)
}

function keepMeta(doc, current, restoringArchive, taskSynced) {
  if (!doc || !current) return doc
  const out = { ...doc }
  if (taskSynced && current.task !== undefined) out.task = current.task
  delete out.pendingSend
  if (restoringArchive) {
    delete out.delivered
  } else {
    if (current.delivered !== undefined) out.delivered = current.delivered
    if (current.pendingSend) out.pendingSend = true
  }
  return out
}
