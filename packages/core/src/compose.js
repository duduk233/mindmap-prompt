/**
 * Prompt construction for the 「AI 润色」 compose call.
 */
import { CONVERSATION_NOTE, MAX_KEYWORD, MAX_PROMPT_DOC, clip } from './ai-protocol.js'
import { badRequest } from './error.js'
import { AI_DECIDES } from './model.js'
import { DEFAULT_PROMPTS, fillTemplate } from './prompts.js'

/**
 * @typedef {{ keyword: string, source: string, includeDecideMarker: boolean, conversation?: string }} ComposeRequest
 */

/**
 * @param {any} body
 * @returns {ComposeRequest}
 */
export function parseComposeRequest(body) {
  if (!body || typeof body !== 'object') throw badRequest('请求体必须是 JSON 对象')
  const source = typeof body.source === 'string' ? body.source.trim() : ''
  if (source.length > MAX_PROMPT_DOC) throw badRequest(`底稿超过 ${MAX_PROMPT_DOC} 字，无法完整润色`)
  if (!source) throw badRequest('还没有填写任何内容：先在思维导图里选几项')
  return {
    keyword: clip(body.keyword, MAX_KEYWORD),
    source,
    includeDecideMarker: body.includeDecideMarker === true || Boolean(body.decideMarker),
  }
}

/** @param {ComposeRequest} request */
export function composeSystemPrompt(request, prompts = DEFAULT_PROMPTS) {
  const usesDecide = request.includeDecideMarker || request.source.includes(AI_DECIDES)
  const rules = fillTemplate(prompts.polish || DEFAULT_PROMPTS.polish, {
    decide_marker: usesDecide ? AI_DECIDES : '',
  }).trim()
  return rules + (request.conversation ? `\n\n${CONVERSATION_NOTE}` : '')
}

/** @param {ComposeRequest} request */
export function composeUserPrompt(request) {
  const payload = {
    conversation: request.conversation || undefined,
    draft_markdown: request.source,
  }
  return `Write the final prompt from this material.\n${JSON.stringify(payload, null, 2)}`
}
