/**
 * Browser-safe session conversation budgeting, sanitization, and empty-state factory.
 */
import { isEnglish } from './i18n.js'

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
 * Normalize one stored turn while dropping host-injected reminders and extra
 * blank lines. Shared by digesting and by the first-prompt lookup.
 */
function cleanTurnText(text) {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/<system-reminder>[\s\S]*?(<\/system-reminder>|$)/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/**
 * First paragraph of a user message, clipped to the per-message budget. Used by
 * digesting and by hosts that read the session's oldest user message separately.
 * @param {unknown} text
 * @param {number} [perMessage]
 */
export function firstPromptFromText(text, perMessage = CONVERSATION_PER_MESSAGE) {
  if (typeof text !== 'string') return ''
  const cleaned = cleanTurnText(text)
  if (!cleaned) return ''
  const paragraph = (cleaned.split(/\n[ \t]*\n+/)[0] || cleaned).trim()
  return paragraph.length > perMessage ? `${paragraph.slice(0, perMessage)}…` : paragraph
}

/**
 * Format and budget normalized conversation turns (`{ role: 'user' | 'assistant', text: string }[]`)
 * newest-first, stripping `<system-reminder>` blocks and collapsing excessive blank lines.
 * Also exposes the first paragraph of the first user message as `firstPrompt`.
 * @param {Array<{ role?: string, text?: unknown }>} turns
 * @param {{ budget?: number, perMessage?: number, locale?: unknown }} [options]
 */
export function digestConversation(turns, options = {}) {
  const budget = Number.isInteger(options.budget) && options.budget > 0 ? options.budget : CONVERSATION_BUDGET
  const perMessage = Number.isInteger(options.perMessage) && options.perMessage > 0 ? options.perMessage : CONVERSATION_PER_MESSAGE
  const en = isEnglish(options.locale)
  const formatted = []
  let firstPrompt = ''
  for (const turn of Array.isArray(turns) ? turns : []) {
    if (!turn || (turn.role !== 'user' && turn.role !== 'assistant')) continue
    if (typeof turn.text !== 'string') continue
    const cleaned = cleanTurnText(turn.text)
    if (!cleaned) continue
    if (!firstPrompt && turn.role === 'user') firstPrompt = firstPromptFromText(cleaned, perMessage)
    const excerpt = cleaned.length > perMessage ? `${cleaned.slice(0, perMessage)}…${en ? ' (truncated)' : '（截断）'}` : cleaned
    const sep = en ? ': ' : '：'
    formatted.push(`${turn.role === 'user' ? (en ? 'User' : '用户') : (en ? 'Assistant' : '助手')}${sep}${excerpt}`)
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
    firstPrompt,
    messages: kept.length,
    total: formatted.length,
    chars: text.length,
    truncated: kept.length < formatted.length || clippedSingle,
  }
}
