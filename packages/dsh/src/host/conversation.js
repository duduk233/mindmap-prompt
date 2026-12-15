/**
 * Read a dsh session's visible user/assistant turns (from live memory or
 * read-only persistence) and delegate budgeting/sanitization to core.
 */
import { digestConversation, emptyConversation, extractTextBlocks } from '@mindmap-prompt/core/conversation.js'
import { safeGet } from './cordis.js'

/**
 * @param {any} ctx
 * @param {string | undefined} sessionId
 * @param {AbortSignal} [signal]
 * @param {number} [budget]
 * @param {unknown} [locale]
 * @returns {Promise<{ available: boolean, reason?: 'no-service' | 'not-loaded' | 'error', text?: string, firstPrompt?: string, messages: number, total: number, chars: number, truncated: boolean }>}
 */
export async function readConversation(ctx, sessionId, signal, budget, locale) {
  if (!sessionId) return emptyConversation('not-loaded')
  signal?.throwIfAborted()
  const sessions = safeGet(ctx, 'sessions')
  const session = typeof sessions?.get === 'function' ? sessions.get(sessionId) : undefined
  let messages
  try {
    if (session && typeof session.deriveMessages === 'function') messages = session.deriveMessages()
    else messages = await readStored(ctx, sessionId, signal)
  } catch (error) {
    signal?.throwIfAborted()
    console.warn(`[mindmap-prompt] reading session ${sessionId} failed: ${error?.message || error}`)
    return emptyConversation('error')
  }
  if (!messages) return emptyConversation(sessions ? 'not-loaded' : 'no-service')
  const turns = []
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role !== 'user' && message?.role !== 'assistant') continue
    // Injected user-role context (time, working directory…) carries a non-user source.
    if (message.role === 'user' && message.source?.kind && message.source.kind !== 'user') continue
    turns.push({ role: message.role, text: extractTextBlocks(message.content) })
  }
  return digestConversation(turns, { budget, locale })
}

/**
 * A session that is not live in this process (e.g. after a restart, before
 * it is opened): read its stored log through a read-only persistence handle.
 * @returns {Promise<any[] | undefined>}
 */
async function readStored(ctx, sessionId, signal) {
  signal?.throwIfAborted()
  const persistence = safeGet(ctx, 'sessionPersistence')
  if (typeof persistence?.open !== 'function') return undefined
  let handle
  try {
    handle = await persistence.open(sessionId, 'read')
  } catch {
    return undefined
  }
  try {
    signal?.throwIfAborted()
    const { events } = await handle.read()
    signal?.throwIfAborted()
    const messages = []
    for (const event of events || []) {
      if (event?.type === 'user/message') messages.push(event.data)
      else if (event?.type === 'assistant/message') messages.push(event.data?.message)
    }
    return messages
  } finally {
    await handle.close?.()
  }
}
