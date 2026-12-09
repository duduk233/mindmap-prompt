/**
 * Read an OpenCode session's visible user/assistant turns and delegate budgeting
 * and sanitization to core.
 */
import { digestConversation, emptyConversation, extractTextBlocks } from '@mindmap-prompt/core/conversation.js'
import { STANDALONE } from '../rpc.js'

/**
 * @param {any} ctx
 * @param {string} sessionId
 * @param {AbortSignal} [signal]
 */
export async function readConversation(ctx, sessionId, signal) {
  if (sessionId === STANDALONE) return emptyConversation('not-loaded')
  try {
    const messages = await ctx.session.context({ sessionID: sessionId }, { signal })
    const turns = []
    for (const message of Array.isArray(messages) ? messages : []) {
      if (!message || (message.type !== 'user' && message.type !== 'assistant')) continue
      const text = message.type === 'user'
        ? extractTextBlocks(message.text)
        : extractTextBlocks(message.content)
      turns.push({ role: message.type, text })
    }
    return digestConversation(turns)
  } catch (error) {
    signal?.throwIfAborted()
    console.warn(`[mindmap-prompt] reading session ${sessionId} failed:`, error?.message || error)
    return emptyConversation('error')
  }
}
