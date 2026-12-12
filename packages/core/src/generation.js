/**
 * Declarative generation operation table (`suggest` / `matrix` / `compose` / `chat`)
 * shared across hosts and tests without Node dependencies.
 */
import { unwrapText } from './ai-protocol.js'
import { chatSystemPrompt, chatUserPrompt, createChatParser, parseChatRequest } from './chat.js'
import { composeSystemPrompt, composeUserPrompt, parseComposeRequest } from './compose.js'
import { badRequest } from './error.js'
import { isEnglish } from './i18n.js'
import { createMatrixParser, matrixSystemPrompt, matrixUserPrompt, parseMatrixRequest } from './matrix.js'
import { createSuggestParser, parseSuggestRequest, suggestSystemPrompt, suggestUserPrompt } from './suggest.js'

export const GENERATION_OPS = Object.freeze({
  suggest: Object.freeze({
    parse: parseSuggestRequest,
    system: suggestSystemPrompt,
    user: suggestUserPrompt,
    createParser: createSuggestParser,
    empty: (request, locale) => isEnglish(locale)
      ? (request.mode === 'values'
        ? 'The model did not return any new candidates'
        : 'The model did not return usable nodes (invalid format or all duplicates)')
      : (request.mode === 'values'
        ? '模型没有给出新的候选'
        : '模型没有给出可用的节点（输出格式不对或都已存在）'),
  }),
  matrix: Object.freeze({
    parse: parseMatrixRequest,
    system: matrixSystemPrompt,
    user: matrixUserPrompt,
    createParser: createMatrixParser,
    empty: (request, locale) => isEnglish(locale)
      ? (({
        matrix: 'The model did not return a usable table (invalid format)',
        fill: 'The model did not return usable cell drafts',
      })[request.mode] ?? 'The model did not return new rows or columns')
      : (({
        matrix: '模型没有给出可用的表格（输出格式不对）',
        fill: '模型没有给出可用的草稿',
      })[request.mode] ?? '模型没有给出新的行或列'),
  }),
  compose: Object.freeze({
    parse: parseComposeRequest,
    system: composeSystemPrompt,
    user: composeUserPrompt,
    createParser: null,
    unwrap: unwrapText,
    empty: (_request, locale) => isEnglish(locale) ? 'The model did not return a prompt' : '模型没有返回提示词',
  }),
  chat: Object.freeze({
    parse: parseChatRequest,
    system: chatSystemPrompt,
    user: chatUserPrompt,
    createParser: createChatParser,
    empty: (_request, locale) => isEnglish(locale) ? 'The model did not return a reply' : '模型没有返回回复内容',
  }),
})

/**
 * Shared generation execution pipeline across streaming and buffered hosts.
 * @param {{
 *   action: string,
 *   parsed: any,
 *   prompts?: Record<string, string>,
 *   emit: (event: any) => void,
 *   invoke: (call: { op: any, system: string, user: string, onText?: (chunk: string) => void }) => Promise<string>,
 * }} options
 * @returns {Promise<{ count: number } | { prompt: string }>}
 */
export async function executeGeneration({ action, parsed, prompts, locale, emit, invoke }) {
  if (!Object.hasOwn(GENERATION_OPS, action)) throw badRequest(isEnglish(locale) ? `Unknown AI action "${action}"` : `未知的 AI 操作 "${action}"`)
  const op = GENERATION_OPS[action]
  const system = op.system(parsed, prompts, locale)
  const user = op.user(parsed)
  if (op.createParser) {
    const parser = op.createParser(parsed, emit)
    await invoke({ op, system, user, onText: chunk => parser.push(chunk) })
    const count = parser.finish()
    if (!count) throw new Error(op.empty(parsed, locale))
    return { count }
  }
  const text = await invoke({ op, system, user })
  const prompt = op.unwrap(text)
  if (!prompt) throw new Error(op.empty(parsed, locale))
  return { prompt }
}

/**
 * Human-readable one-line label for a streamed canvas mutation event, or `null`
 * for non-item events (`route`, `reasoning`, `text`, `reply`, `chat_draft`, `done`).
 * @param {any} event
 * @param {unknown} [locale]
 * @returns {string | null}
 */
export function summarizeStreamEvent(event, locale) {
  const en = isEnglish(locale)
  switch (event?.type) {
    case 'node':
    case 'chat_add_node':
      return event.node.label
    case 'chat_update_node':
      return event.patch?.label || event.target
    case 'chat_remove_node':
      return en ? `Remove ${event.target}` : `移除 ${event.target}`
    case 'value':
      return event.value
    case 'column':
      return en ? `Column: ${event.column.label}` : `列：${event.column.label}`
    case 'row':
      return en ? `Row: ${event.row.label}` : `行：${event.row.label}`
    case 'fill': {
      const n = Object.keys(event.row.cells).length
      return en ? `${event.row.label}: ${n} ${n === 1 ? 'cell' : 'cells'}` : `${event.row.label}：${n} 格`
    }
    case 'header':
      return en ? `Split by "${event.label}"` : `按「${event.label}」拆分`
    default:
      return null
  }
}
