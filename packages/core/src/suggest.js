/**
 * Prompt construction and streaming JSON Lines parsing for mind-map expansion
 * (`children` / `values` / `concretize`).
 */
import {
  CONVERSATION_NOTE, MAX_FIELD, MAX_KEYWORD, MAX_OUTLINE,
  allocateRef, clip, clipList, createJsonLinesReader, normalizeNodeFields,
} from './ai-protocol.js'
import { badRequest } from './error.js'
import { isEnglish } from './i18n.js'
import { getDefaultPrompts } from './prompts.js'

const MODES = new Set(['children', 'values', 'concretize'])

/**
 * @typedef {{
 *   mode: 'children' | 'values' | 'concretize',
 *   background: string, keyword: string,
 *   path: string[], label: string, question: string, value: string,
 *   existing: string[], siblings: string[], outline: string,
 *   count: number, depth: 1 | 2, conversation?: string,
 * }} SuggestRequest
 * @typedef {{
 *   ref: string, parentRef: string | null,
 *   label: string, question: string, options: string[],
 * }} StreamedNode
 */

/**
 * Validate and normalize the browser's JSON body.
 * @param {any} body
 * @returns {SuggestRequest}
 */
export function parseSuggestRequest(body) {
  if (!body || typeof body !== 'object') throw badRequest('请求体必须是 JSON 对象', 'Request body must be a JSON object')
  const mode = MODES.has(body.mode) ? body.mode : 'children'
  const path = clipList(body.path)
  const root = mode === 'children' && !clip(body.label, MAX_KEYWORD)
  const count = Number.isInteger(body.count) ? Math.max(1, Math.min(10, body.count)) : root ? 6 : mode === 'values' ? 5 : 4
  return {
    mode,
    background: clip(body.background, MAX_FIELD),
    keyword: clip(body.keyword, MAX_KEYWORD),
    path,
    label: clip(body.label, MAX_KEYWORD),
    question: clip(body.question, 500),
    value: clip(body.value, MAX_FIELD),
    existing: clipList(body.existing),
    siblings: clipList(body.siblings),
    outline: clip(body.outline, MAX_OUTLINE),
    count,
    depth: root ? 2 : 1,
  }
}

/** Streaming output contract for tree-growing calls. */
const NODE_FORMAT = `Output format: JSON Lines. One JSON object per line, nothing else: no surrounding array, no code fences, no commentary. Emit every parent before its children.
Each line: {"id": "<short id unique in this reply>", "parent": "<id of an earlier line>" or null for a direct child of the target, "label": "...", "question": "...", "options": ["..."]}
Example lines (format only; do not copy these specific topics or values):
{"id": "a", "parent": null, "label": "表面质感", "question": "整体载体呈现什么物理材质？"}
{"id": "a1", "parent": "a", "label": "基底纹理", "question": "基底表面使用哪种质感？", "options": ["300g 粗纹水彩纸微颗粒", "阳极氧化拉丝铝哑光", "1970s 胶印半调网点"]}`

/**
 * System prompt for one suggestion call.
 * @param {SuggestRequest} request
 * @param {Record<string, string>} [prompts]
 * @param {unknown} [locale]
 * @returns {string}
 */
export function suggestSystemPrompt(request, prompts, locale) {
  const defaults = getDefaultPrompts(locale)
  const resolved = prompts || defaults
  const defaultLang = isEnglish(locale) ? 'English' : 'Simplified Chinese'
  if (request.mode === 'values') {
    return [
      resolved.guide || defaults.guide,
      request.conversation ? CONVERSATION_NOTE : '',
      `Task: propose ${request.count} distinct, prompt-ready candidates (<60 chars, none in existing). Skip the #1 cliché; span distinct schools, eras, or media from the long tail, harmonized with "tree_so_far".`,
      'Output format: JSON Lines, one object per line, nothing else: {"value": "..."}',
      `Use the user material's language (default: ${defaultLang}).`,
    ].filter(Boolean).join('\n\n')
  }
  const task = request.mode === 'concretize'
    ? `Task: the user chose "target_current_value". Break that choice into ${request.count} concrete craft parameters that define its signature (e.g. surface / palette / line or layout / key detail), one ladder step down. Leaves only.`
    : request.depth === 2
      ? `Task: the target is the keyword itself. Propose ${request.count} top-level aspects it decomposes into in this domain, and under each aspect 2–4 child dimensions one ladder step more concrete. Aspects are branches; their children are leaves with options.`
      : `Task: propose ${request.count} child dimensions for the target, one ladder step more concrete than the target. Leaves only, unless a child clearly needs one more level. Do not repeat existing children.`
  return [resolved.guide || defaults.guide, request.conversation ? CONVERSATION_NOTE : '', resolved['map-rules'] || defaults['map-rules'], task, NODE_FORMAT].filter(Boolean).join('\n\n')
}

/**
 * User message: the request framed as JSON so user text cannot break the instruction structure.
 * @param {SuggestRequest} request
 * @returns {string}
 */
export function suggestUserPrompt(request) {
  const context = {
    background: request.background || undefined,
    conversation: request.conversation || undefined,
    keyword: request.keyword || undefined,
    tree_so_far: request.outline || undefined,
    target_path: request.path.length ? request.path : undefined,
    target: request.label || request.keyword || '(keyword)',
    target_question: request.question || undefined,
    target_current_value: request.value || undefined,
    existing: request.existing.length ? request.existing : undefined,
    siblings: request.siblings.length ? request.siblings : undefined,
  }
  const ask = {
    values: 'Suggest candidate answers for the target.',
    concretize: 'Make the chosen value concrete.',
    children: 'Suggest the dimensions under the target.',
  }[request.mode]
  return `${ask}\n${JSON.stringify(context, null, 2)}`
}

/**
 * Incremental parser for the JSON Lines a suggestion streams.
 * Tracks `skippedRefs` so children of a duplicate skipped parent are skipped
 * rather than erroneously promoted to the root level.
 * @param {SuggestRequest} request
 * @param {(event: { type: 'node', node: StreamedNode } | { type: 'value', value: string }) => void} emit
 */
export function createSuggestParser(request, emit) {
  let count = 0
  let auto = 0
  const takenByParent = new Map([[null, new Set(request.existing.map(label => label.trim()))]])
  const takenValues = new Set(request.existing)
  const known = new Set()
  const skippedRefs = new Set()

  const accept = (item, nestedParent = null) => {
    if (request.mode === 'values') {
      const value = clip(typeof item === 'string' ? item : item?.value, MAX_KEYWORD)
      if (!value || takenValues.has(value)) return
      takenValues.add(value)
      count += 1
      emit({ type: 'value', value })
      return
    }
    if (!item || typeof item !== 'object') return
    const node = normalizeNodeFields(item)
    if (!node) {
      const children = item.nodes ?? item.children
      if (Array.isArray(children)) for (const child of children) accept(child, nestedParent)
      return
    }
    const rawRef = clip(String(item.id ?? ''), 40)
    const parent = item.parent == null || item.parent === '' ? null : clip(String(item.parent), 40)
    if (nestedParent === null && parent && skippedRefs.has(parent)) {
      if (rawRef) skippedRefs.add(rawRef)
      return
    }
    const ref = allocateRef(item.id, known, () => ++auto)
    const parentRef = nestedParent ?? (parent && known.has(parent) ? parent : null)
    let siblings = takenByParent.get(parentRef)
    if (!siblings) {
      siblings = new Set()
      takenByParent.set(parentRef, siblings)
    }
    if (siblings.has(node.label)) {
      if (rawRef && !known.has(rawRef)) skippedRefs.add(rawRef)
      return
    }
    siblings.add(node.label)
    known.add(ref)
    count += 1
    emit({ type: 'node', node: { ref, parentRef, ...node } })
    if (Array.isArray(item.children)) for (const child of item.children) accept(child, ref)
  }

  return createJsonLinesReader({
    accept,
    count: () => count,
    fallback(parsed) {
      const items = Array.isArray(parsed)
        ? parsed
        : request.mode === 'values'
          ? (parsed?.values ?? parsed?.options ?? [parsed])
          : [parsed]
      if (Array.isArray(items)) for (const item of items) accept(item)
    },
  })
}
