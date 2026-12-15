/**
 * Prompt construction for the 「AI 润色」 compose call.
 */
import { CONVERSATION_NOTE, MAX_KEYWORD, MAX_PROMPT_DOC, clip } from './ai-protocol.js'
import { badRequest } from './error.js'
import { AI_DECIDES, AI_DECIDES_EN, getAiDecides } from './model.js'
import { DEFAULT_PROMPTS, fillTemplate, getDefaultPrompts } from './prompts.js'

/**
 * @typedef {{ keyword: string, source: string, includeDecideMarker: boolean, conversation?: string }} ComposeRequest
 */

/**
 * @param {any} body
 * @returns {ComposeRequest}
 */
export function parseComposeRequest(body) {
  if (!body || typeof body !== 'object') throw badRequest('请求体必须是 JSON 对象', 'Request body must be a JSON object')
  const source = typeof body.source === 'string' ? body.source.trim() : ''
  if (source.length > MAX_PROMPT_DOC) throw badRequest(`底稿超过 ${MAX_PROMPT_DOC} 字，无法完整润色`, `Draft exceeds ${MAX_PROMPT_DOC} characters and cannot be polished in full`)
  if (!source) throw badRequest('还没有填写任何内容：先在思维导图里选几项', 'Nothing to polish yet: pick a few items in the mind map first')
  return {
    keyword: clip(body.keyword, MAX_KEYWORD),
    source,
    includeDecideMarker: body.includeDecideMarker === true || Boolean(body.decideMarker),
  }
}

/** @param {ComposeRequest} request @param {Record<string, string>} [prompts] @param {unknown} [locale] */
export function composeSystemPrompt(request, prompts, locale) {
  const defaults = getDefaultPrompts(locale)
  const resolved = prompts || defaults
  const marker = request.source.includes(AI_DECIDES_EN)
    ? AI_DECIDES_EN
    : request.source.includes(AI_DECIDES)
      ? AI_DECIDES
      : getAiDecides(locale)
  const usesDecide = request.includeDecideMarker || request.source.includes(AI_DECIDES) || request.source.includes(AI_DECIDES_EN)
  const rules = fillTemplate(resolved.polish || defaults.polish, {
    decide_marker: usesDecide ? marker : '',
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
