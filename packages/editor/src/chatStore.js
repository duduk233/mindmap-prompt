/**
 * Ephemeral per-session AI chat thread store, isolated from `PromptDoc` undo
 * history so streaming reasoning/reply tokens only re-render `AiDock`.
 */
import { newId } from '@mindmap-prompt/core/model.js'
import { storageKey } from './api.js'
import { useCallback, useSyncExternalStore } from './react.js'

const CHAT_LIMIT = 30
const THREAD_LIMIT = 12
const EMPTY_CHAT = Object.freeze({ threads: [], activeThreadId: null, chat: [] })

/**
 * @typedef {{
 *   id: string, role: 'user' | 'assistant', kind?: 'chat' | 'action',
 *   text: string, reasoning?: string, route?: any, changes?: string[],
 *   proposal?: string, status?: 'running' | 'done' | 'stopped' | 'error',
 *   error?: string, at?: number,
 * }} ChatMessage
 * @typedef {{
 *   id: string, title: string, scope: 'map' | 'compose',
 *   messages: ChatMessage[], updatedAt: number,
 * }} ChatThread
 * @typedef {{ threads: ChatThread[], activeThreadId: string | null, chat: ChatMessage[] }} ChatState
 */

/** @type {Map<string, { state: ChatState, listeners: Set<() => void> }>} */
const sessions = new Map()

function slot(sessionId) {
  const key = storageKey(`chat:${sessionId}`)
  let rec = sessions.get(key)
  if (!rec) {
    rec = { state: EMPTY_CHAT, listeners: new Set() }
    sessions.set(key, rec)
  }
  return rec
}

function deriveState(threads, activeThreadId) {
  const list = Array.isArray(threads) ? threads.slice(-THREAD_LIMIT) : []
  if (!list.length) return EMPTY_CHAT
  const hit = list.find(t => t.id === activeThreadId) ?? list.at(-1)
  return { threads: list, activeThreadId: hit.id, chat: hit.messages }
}

function emit(rec, next) {
  rec.state = next
  for (const listener of rec.listeners) listener()
}

/** @param {string} sessionId @returns {ChatState} */
export function getChatEntry(sessionId) {
  return sessions.get(storageKey(`chat:${sessionId}`))?.state ?? EMPTY_CHAT
}

/** @param {string} sessionId @param {() => void} listener */
export function subscribeChat(sessionId, listener) {
  const rec = slot(sessionId)
  rec.listeners.add(listener)
  return () => rec.listeners.delete(listener)
}

/** Subscribe a React component exclusively to `sessionId`'s chat thread state. */
export function useChatEntry(sessionId) {
  const read = useCallback(() => sessionId ? getChatEntry(sessionId) : EMPTY_CHAT, [sessionId])
  const sub = useCallback(fn => sessionId ? subscribeChat(sessionId, fn) : () => {}, [sessionId])
  return useSyncExternalStore(sub, read, read)
}

export function createThread(sessionId, { scope = 'map', title = '' } = {}) {
  const rec = slot(sessionId)
  const id = newId('th-')
  const thread = {
    id,
    title: String(title || '').trim().slice(0, 32),
    scope: scope === 'compose' ? 'compose' : 'map',
    messages: [],
    updatedAt: Date.now(),
  }
  emit(rec, deriveState([...rec.state.threads, thread], id))
  return id
}

export function selectThread(sessionId, threadId) {
  const rec = slot(sessionId)
  const hit = rec.state.threads.find(t => t.id === threadId)
  if (!hit || rec.state.activeThreadId === hit.id) return
  emit(rec, { threads: rec.state.threads, activeThreadId: hit.id, chat: hit.messages })
}

/**
 * Return the active thread when it matches `scope`, else select the most
 * recent thread with that scope, else create a new one. Keeps map and compose
 * conversations from leaking into each other.
 */
export function ensureScopeThread(sessionId, scope, title = '') {
  const normalizedScope = scope === 'compose' ? 'compose' : 'map'
  const rec = slot(sessionId)
  const active = rec.state.threads.find(t => t.id === rec.state.activeThreadId)
  if (active?.scope === normalizedScope) return active.id
  for (let i = rec.state.threads.length - 1; i >= 0; i--) {
    const thread = rec.state.threads[i]
    if (thread.scope === normalizedScope) {
      selectThread(sessionId, thread.id)
      return thread.id
    }
  }
  return createThread(sessionId, { scope: normalizedScope, title })
}

export function deleteThread(sessionId, threadId) {
  const rec = slot(sessionId)
  const list = rec.state.threads.filter(t => t.id !== threadId)
  if (list.length === rec.state.threads.length) return
  emit(rec, deriveState(list, rec.state.activeThreadId === threadId ? null : rec.state.activeThreadId))
}

export function appendChat(sessionId, messageOrList, options = {}) {
  const items = Array.isArray(messageOrList) ? messageOrList : [messageOrList]
  if (!items.length) return
  const rec = slot(sessionId)
  const threads = [...rec.state.threads]
  let activeId = rec.state.activeThreadId
  let idx = options.threadId
    ? threads.findIndex(t => t.id === options.threadId)
    : threads.findIndex(t => t.id === activeId)
  if (idx < 0) {
    const created = {
      id: options.threadId || newId('th-'),
      title: String(options.title || '').trim().slice(0, 32),
      scope: options.scope === 'compose' ? 'compose' : 'map',
      messages: [],
      updatedAt: Date.now(),
    }
    threads.push(created)
    if (!options.threadId || !activeId) activeId = created.id
    idx = threads.length - 1
  }
  const target = threads[idx]
  const title = target.title
    || String(options.title || '').trim().slice(0, 32)
    || String(items.find(m => m.role === 'user')?.text || '').trim().slice(0, 18)
  threads[idx] = {
    ...target,
    title,
    messages: [...target.messages, ...items].slice(-CHAT_LIMIT),
    updatedAt: Date.now(),
  }
  emit(rec, deriveState(threads, activeId))
}

export function patchChat(sessionId, id, fn, threadId) {
  const rec = slot(sessionId)
  const { threads, activeThreadId } = rec.state
  const idx = threadId
    ? threads.findIndex(t => t.id === threadId)
    : threads.findIndex(t => t.messages.some(m => m.id === id))
  if (idx < 0) return
  const target = threads[idx]
  const msgIdx = target.messages.findIndex(m => m.id === id)
  if (msgIdx < 0) return
  const nextItem = fn(target.messages[msgIdx])
  if (nextItem === target.messages[msgIdx]) return
  const nextMessages = target.messages.slice()
  nextMessages[msgIdx] = nextItem
  const nextThreads = threads.slice()
  nextThreads[idx] = { ...target, messages: nextMessages, updatedAt: Date.now() }
  emit(rec, deriveState(nextThreads, activeThreadId))
}

export function clearChat(sessionId, options = {}) {
  const rec = slot(sessionId)
  const { threads, activeThreadId } = rec.state
  if (options.all === true) {
    if (!threads.length) return
    emit(rec, EMPTY_CHAT)
    return
  }
  const idx = threads.findIndex(t => t.id === activeThreadId)
  if (idx < 0 || (!threads[idx].messages.length && !threads[idx].title)) return
  const nextThreads = threads.slice()
  nextThreads[idx] = { ...threads[idx], title: '', messages: [], updatedAt: Date.now() }
  emit(rec, deriveState(nextThreads, activeThreadId))
}
