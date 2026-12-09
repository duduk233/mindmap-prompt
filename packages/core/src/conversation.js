/**
 * Browser-safe session conversation budgeting, sanitization, and empty-state factory.
 */

const CONVERSATION_BUDGET = 12000
const CONVERSATION_PER_MESSAGE = 3000

/**
 * Create a standardized unavailable conversation payload.
 * @param {string} reason
 */
export function emptyConversation(reason) {
  return { available: false, reason, messages: 0, total: 0, chars: 0, truncated: false }
}

/**
 * Extract plain text from a string or an array of `{ type: 'text', text }` content blocks.
 * @param {any} content
 * @returns {string}
 */
export function extractTextBlocks(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter(block => block?.type === 'text' && typeof block.text === 'string')
    .map(block => block.text)
    .join('\n')
}

/**
 * Format and budget normalized conversation turns (`{ role: 'user' | 'assistant', text: string }[]`)
 * newest-first, stripping `<system-reminder>` blocks and collapsing excessive blank lines.
 * @param {Array<{ role?: string, text?: unknown }>} turns
 * @param {{ budget?: number, perMessage?: number }} [options]
 * @returns {{ available: true, text: string, messages: number, total: number, chars: number, truncated: boolean }}
 */
export function digestConversation(turns, options = {}) {
  const budget = Number.isInteger(options.budget) && options.budget > 0 ? options.budget : CONVERSATION_BUDGET
  const perMessage = Number.isInteger(options.perMessage) && options.perMessage > 0 ? options.perMessage : CONVERSATION_PER_MESSAGE
  const formatted = []
  for (const turn of Array.isArray(turns) ? turns : []) {
    if (!turn || (turn.role !== 'user' && turn.role !== 'assistant')) continue
    if (typeof turn.text !== 'string') continue
    const cleaned = turn.text
      .replace(/\r\n?/g, '\n')
      .replace(/<system-reminder>[\s\S]*?(<\/system-reminder>|$)/g, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
    if (!cleaned) continue
    const excerpt = cleaned.length > perMessage ? `${cleaned.slice(0, perMessage)}…（截断）` : cleaned
    formatted.push(`${turn.role === 'user' ? '用户' : '助手'}：${excerpt}`)
  }

  const kept = []
  let used = 0
  for (let i = formatted.length - 1; i >= 0; i--) {
    const entry = formatted[i]
    const sep = kept.length ? 2 : 0
    if (used + sep + entry.length > budget && kept.length) break
    const piece = kept.length ? entry : entry.slice(0, budget)
    kept.push(piece)
    used += sep + piece.length
  }
  kept.reverse()
  const text = kept.join('\n\n')
  const clippedSingle = kept.length === 1 && formatted[formatted.length - 1].length > budget
  return {
    available: true,
    text,
    messages: kept.length,
    total: formatted.length,
    chars: text.length,
    truncated: kept.length < formatted.length || clippedSingle,
  }
}
