/**
 * Prompt construction and incremental JSON Lines parser for follow-up AI chat
 * about the current mind map or matrix table (supporting both Q&A and
 * incremental canvas edits).
 */
import {
  CONVERSATION_NOTE, MAX_FIELD, MAX_KEYWORD, MAX_LABEL, MAX_OUTLINE,
  MAX_PROMPT_DOC, MAX_ROW_HEADER, allocateRef, cleanCells, cleanOptions, clip,
  clipList, createJsonLinesReader, normalizeNodeFields, unwrapText,
} from './ai-protocol.js'
import { fillTemplate, getDefaultPrompts } from './prompts.js'
import { isEnglish } from './i18n.js'
import { findNode, getAiDecides, insertNodes, removeNode, suggestionToNode, updateNode } from './model.js'
import { applyMatrixEventToMatrix } from './matrix.js'
import { badRequest } from './error.js'

const MAX_HISTORY = 20

/**
 * @typedef {{ role: 'user' | 'assistant', text: string }} ChatTurn
 * @typedef {{
 *   message: string,
 *   history: ChatTurn[],
 *   activeView: 'map' | 'grid' | 'compose',
 *   keyword: string,
 *   background: string,
 *   outline: string,
 *   table: string,
 *   draft: string,
 *   proposed: string,
 *   rowHeader: string,
 *   columns: string[],
 *   rows: string[],
 *   selectedPath: string[],
 *   conversation?: string,
 * }} ChatRequest
 */

/**
 * Validate and normalize a follow-up chat request body.
 * @param {any} body
 * @returns {ChatRequest}
 */
export function parseChatRequest(body) {
  if (!body || typeof body !== 'object') throw badRequest('请求体必须是 JSON 对象', 'Request body must be a JSON object')
  const message = clip(body.message, MAX_FIELD)
  if (!message) throw badRequest('请输入想追问的内容', 'Enter a follow-up message')
  const history = Array.isArray(body.history)
    ? body.history
        .filter(item => item && (item.role === 'user' || item.role === 'assistant'))
        .map(item => ({ role: item.role, text: clip(item.text, 1200) }))
        .filter(item => item.text)
        .slice(-MAX_HISTORY)
    : []
  return {
    message,
    history,
    activeView: body.activeView === 'grid' ? 'grid' : body.activeView === 'compose' ? 'compose' : 'map',
    keyword: clip(body.keyword, MAX_KEYWORD),
    background: clip(body.background, MAX_FIELD),
    outline: clip(body.outline, MAX_OUTLINE),
    table: clip(body.table, MAX_OUTLINE),
    draft: clip(body.draft, MAX_PROMPT_DOC),
    proposed: clip(body.proposed, MAX_PROMPT_DOC),
    rowHeader: clip(body.rowHeader, MAX_ROW_HEADER),
    columns: clipList(body.columns, MAX_LABEL, 40),
    rows: clipList(body.rows, MAX_LABEL, 40),
    selectedPath: clipList(body.selectedPath, MAX_KEYWORD, 10),
  }
}

const COMPOSE_CHAT_FORMAT = `OVERRIDE for interactive chat: ignore any instruction above that tells you to read "draft_markdown" or to output raw Markdown-only text. Here, the authoritative prompt is "pending_polish" if present, otherwise "current_prompt", and you MUST output JSON Lines only.

Task: continue refining or discussing the final prompt ("pending_polish" if present, otherwise "current_prompt"). Respond concisely in the user material's language (default: Simplified Chinese).
- When the user asks a question, wants feedback, or checks contradictions without requesting a rewrite: emit ONLY {"type": "reply", "text": "..."}.
- When the user asks to revise, polish, tighten, expand, or adjust the prompt: emit a concise {"type": "reply", "text": "说明修改了什么"} AND one {"type": "draft", "text": "<完整的修订后提示词 Markdown>"} preserving concrete values, tables, and intentional omissions.
- Output format: JSON Lines. One JSON object per line, nothing else: no code fences, no commentary outside JSON.`

const CHAT_TASK_AND_FORMAT = `Task: continue the conversation around this prompt workspace ("tree_so_far" / "table"). Respond concisely and concretely in the user material's language (default: Simplified Chinese).
- When the user asks a question, wants reasoning/tradeoffs explained, or asks for advice without requesting canvas edits: emit ONLY one {"type": "reply", "text": "..."} line and do NOT modify the map or table.
- When the user asks to add, split, refine, update, rename, or remove nodes/candidates/table rows/columns/cells: emit a brief {"type": "reply", "text": "..."} summarizing what you changed AND the corresponding JSONL operation lines below.
- Proposals are options/drafts only; never commit chosen answers on the user's behalf. Matrix cell values are unaccepted AI drafts.

Output format: JSON Lines. One JSON object per line, nothing else: no surrounding array, no code fences, no commentary. Emit every parent before its children.
Allowed line types:
1. Reply (at least one): {"type": "reply", "text": "简洁回答或说明"}
2. Add map node: {"type": "add_node", "id": "<temp id>", "parent": "<earlier temp id in this reply>" or null, "parent_label": "<exact existing node label>" or null for root, "label": "...", "question": "...", "options": ["..."]}
3. Update existing map node (only include changed fields): {"type": "update_node", "target": "<exact existing node label>", "label": "...", "question": "...", "options": ["..."]}
4. Remove existing map node: {"type": "remove_node", "target": "<exact existing node label>"}
5. Matrix edits:
   {"type": "header", "label": "..."}
   {"type": "column", "label": "...", "question": "..."}
   {"type": "row", "label": "...", "cells": {"已有列名": "草稿值"}}
   {"type": "fill", "label": "<exact existing row label>", "cells": {"已有列名": "草稿值"}}`

/**
 * System prompt for a follow-up chat call.
 * @param {ChatRequest} request
 * @param {Record<string, string>} [prompts]
 * @param {unknown} [locale]
 * @returns {string}
 */
export function chatSystemPrompt(request, prompts, locale) {
  const defaults = getDefaultPrompts(locale)
  const resolved = prompts || defaults
  const en = isEnglish(locale)
  const withLang = text => en ? text.replaceAll('Simplified Chinese', 'English') : text
  if (request.activeView === 'compose') {
    const polishRules = fillTemplate(resolved.polish || defaults.polish, {
      decide_marker: getAiDecides(locale),
    }).trim()
    return [
      polishRules,
      request.conversation ? CONVERSATION_NOTE : '',
      withLang(COMPOSE_CHAT_FORMAT),
    ].filter(Boolean).join('\n\n')
  }
  const includeMapRules = request.activeView === 'map' || !!request.outline
  const includeTableRules = request.activeView === 'grid' || !!request.table
  return [
    resolved.guide || defaults.guide,
    request.conversation ? CONVERSATION_NOTE : '',
    includeMapRules ? (resolved['map-rules'] || defaults['map-rules']) : '',
    includeTableRules ? (resolved['table-rules'] || defaults['table-rules']) : '',
    withLang(CHAT_TASK_AND_FORMAT),
  ].filter(Boolean).join('\n\n')
}

/**
 * User prompt framing all workspace context and chat turns safely in JSON.
 * @param {ChatRequest} request
 * @returns {string}
 */
export function chatUserPrompt(request) {
  const context = {
    background: request.background || undefined,
    conversation: request.conversation || undefined,
    active_view: request.activeView,
    keyword: request.keyword || undefined,
    selected_path: request.selectedPath.length ? request.selectedPath : undefined,
    tree_so_far: request.outline || undefined,
    table: request.table || undefined,
    current_prompt: request.draft || undefined,
    pending_polish: request.proposed || undefined,
    row_header: request.rowHeader || undefined,
    existing_columns: request.columns.length ? request.columns : undefined,
    existing_rows: request.rows.length ? request.rows : undefined,
    chat_history: request.history.length ? request.history : undefined,
    user_message: request.message,
  }
  return `Respond to "user_message" in the context of this prompt workspace.\n${JSON.stringify(context, null, 2)}`
}

/**
 * Incremental parser for follow-up chat JSONL streams (with whole-JSON and
 * plain-text prose fallbacks so pure Q&A never breaks on prose responses).
 * @param {ChatRequest} request
 * @param {(event: any) => void} emit
 */
export function createChatParser(request, emit) {
  let count = 0
  let auto = 0
  let rawText = ''
  const known = new Set()
  const columns = new Set(request.columns)

  const cellsOf = input => cleanCells(input, columns)

  const acceptNode = (item, nestedParent = null) => {
    const node = normalizeNodeFields(item)
    if (!node) return
    const ref = allocateRef(item.id, known, () => ++auto)
    const rawParent = item.parent == null || item.parent === '' ? '' : clip(String(item.parent), 120)
    const explicitParentLabel = clip(item.parent_label ?? item.parentLabel, 120)
    const parentRef = nestedParent ?? (rawParent && known.has(rawParent) ? rawParent : null)
    const parentLabel = parentRef ? '' : (explicitParentLabel || (rawParent && !known.has(rawParent) ? rawParent : ''))
    known.add(ref)
    count += 1
    emit({
      type: 'chat_add_node',
      node: { ref, parentRef, parentLabel, ...node },
    })
    if (Array.isArray(item.children)) {
      for (const child of item.children) acceptNode(child, ref)
    }
  }

  const accept = item => {
    if (typeof item === 'string') {
      const text = clip(item, MAX_FIELD)
      if (!text) return
      count += 1
      emit({ type: 'reply', text })
      return
    }
    if (!item || typeof item !== 'object') return
    const type = typeof item.type === 'string' ? item.type.trim() : ''

    if (type === 'reply' || (!type && typeof item.text === 'string' && !item.label && !item.target)) {
      const text = clip(item.text ?? item.reply ?? item.message, MAX_FIELD)
      if (!text) return
      count += 1
      emit({ type: 'reply', text })
      return
    }

    if (type === 'draft' || type === 'prompt') {
      const text = clip(item.text ?? item.draft ?? item.prompt, MAX_PROMPT_DOC)
      if (!text) return
      count += 1
      emit({ type: 'chat_draft', text })
      return
    }

    if (type === 'add_node' || type === 'node' || (!type && item.label && !item.target && item.cells === undefined)) {
      acceptNode(item)
      return
    }

    if (type === 'update_node') {
      const target = clip(item.target, 120)
      if (!target) return
      const patch = {}
      if (typeof item.label === 'string') {
        const label = clip(item.label, 60)
        if (label) patch.label = label
      }
      const rawQuestion = item.question !== undefined ? item.question : item.hint
      if (typeof rawQuestion === 'string') {
        patch.question = clip(rawQuestion, 200)
      }
      const rawOptions = item.options !== undefined ? item.options : item.examples
      if (Array.isArray(rawOptions)) {
        patch.options = cleanOptions(rawOptions)
      }
      if (!Object.keys(patch).length) return
      count += 1
      emit({ type: 'chat_update_node', target, patch })
      return
    }

    if (type === 'remove_node') {
      const target = clip(item.target, 120)
      if (!target) return
      count += 1
      emit({ type: 'chat_remove_node', target })
      return
    }

    if (type === 'header') {
      const label = clip(item.label, 40)
      if (!label) return
      count += 1
      emit({ type: 'header', label })
      return
    }

    if (type === 'column') {
      const label = clip(item.label, MAX_LABEL)
      if (!label || columns.has(label)) return
      columns.add(label)
      count += 1
      emit({ type: 'column', column: { label, question: clip(item.question, 200) } })
      return
    }

    if (type === 'fill') {
      const label = clip(item.label, MAX_LABEL)
      const cells = cellsOf(item.cells)
      if (!label || !Object.keys(cells).length) return
      count += 1
      emit({ type: 'fill', row: { label, cells } })
      return
    }

    if (type === 'row') {
      const label = clip(item.label, MAX_LABEL)
      if (!label) return
      count += 1
      emit({ type: 'row', row: { label, cells: cellsOf(item.cells) } })
    }
  }

  const reader = createJsonLinesReader({
    accept,
    count: () => count,
    fallback(parsed) {
      if (Array.isArray(parsed)) {
        for (const item of parsed) accept(item)
        return
      }
      if (!parsed || typeof parsed !== 'object') return
      if (typeof parsed.reply === 'string') accept({ type: 'reply', text: parsed.reply })
      if (typeof parsed.draft === 'string') accept({ type: 'draft', text: parsed.draft })
      const nested = parsed.ops ?? parsed.operations ?? parsed.actions ?? parsed.nodes
      if (Array.isArray(nested)) {
        for (const item of nested) accept(item)
      } else if (!parsed.reply && !parsed.draft) {
        accept(parsed)
      }
    },
  })

  return {
    push(text) {
      rawText += text
      reader.push(text)
    },
    finish() {
      reader.finish()
      if (count === 0) {
        const plain = clip(unwrapText(rawText), MAX_FIELD)
        if (plain) {
          count += 1
          emit({ type: 'reply', text: plain })
        }
      }
      return count
    },
  }
}

/**
 * Find an existing node by label or path (`A / B` or `A > B`).
 * When duplicate labels exist, prefers `preferredId` or a descendant of `preferredId`.
 * @param {import('./model.js').PromptNode[]} nodes
 * @param {string} target
 * @param {string | null} [preferredId]
 */
export function findNodeByLabel(nodes, target, preferredId) {
  const raw = String(target || '').trim()
  if (!raw) return undefined
  const pickPreferred = hits => {
    if (!hits.length) return undefined
    if (preferredId) {
      const hit = hits.find(h => h.node.id === preferredId || h.path.some(p => p.id === preferredId))
      if (hit) return hit
    }
    return hits[0]
  }

  const exactNorm = raw.toLowerCase()
  const exactHits = []
  const walk = (list, path, onVisit) => {
    for (let index = 0; index < list.length; index++) {
      const node = list[index]
      onVisit(node, path, list, index)
      if (node.children?.length) walk(node.children, [...path, node], onVisit)
    }
  }
  walk(nodes || [], [], (node, path, siblings, index) => {
    if (node.label.trim().toLowerCase() === exactNorm) exactHits.push({ node, path, siblings, index })
  })
  if (exactHits.length) return pickPreferred(exactHits)

  const parts = raw.split(/\s*(?:\/|>)\s*/).map(p => p.trim()).filter(Boolean)
  if (parts.length <= 1) return undefined
  const pathNorm = parts.map(p => p.toLowerCase())
  const leafNorm = pathNorm.at(-1)
  const pathHits = []
  walk(nodes || [], [], (node, path, siblings, index) => {
    if (node.label.trim().toLowerCase() !== leafNorm) return
    const full = [...path.map(p => p.label.trim().toLowerCase()), leafNorm]
    if (full.length >= pathNorm.length && pathNorm.every((seg, i) => full[full.length - pathNorm.length + i] === seg)) {
      pathHits.push({ node, path, siblings, index })
    }
  })
  return pickPreferred(pathHits)
}

/**
 * Apply one follow-up chat operation event to `doc`.
 * @param {import('./model.js').PromptDoc} doc
 * @param {any} event
 * @param {{ refs: Map<string, string>, selectedId?: string | null }} [context]
 * @returns {{ doc: import('./model.js').PromptDoc, change?: string, removedSelected?: boolean }}
 */
export function applyChatEventToDoc(doc, event, { refs, selectedId } = {}) {
  if (event.type === 'chat_add_node') {
    const item = event.node
    let parentId = null
    if (item.parentRef) {
      const mapped = refs?.get(item.parentRef)
      if (!mapped || !findNode(doc.nodes, mapped)) return { doc }
      parentId = mapped
    } else if (item.parentLabel) {
      const target = findNodeByLabel(doc.nodes, item.parentLabel, selectedId)
      if (target) {
        parentId = target.node.id
      } else if (item.parentLabel.trim().toLowerCase() !== (doc.title || '').trim().toLowerCase()) {
        return { doc }
      }
    }
    const siblings = parentId ? (findNode(doc.nodes, parentId)?.node.children ?? []) : doc.nodes
    const existing = siblings.find(s => s.label.trim().toLowerCase() === item.label.trim().toLowerCase())
    if (existing) {
      if (item.ref && refs) refs.set(item.ref, existing.id)
      return { doc }
    }
    const created = suggestionToNode(item)
    if (item.ref && refs) refs.set(item.ref, created.id)
    return { doc: insertNodes(doc, parentId, [created]), change: `+ ${created.label}` }
  }

  if (event.type === 'chat_update_node') {
    const hit = findNodeByLabel(doc.nodes, event.target, selectedId)
    if (!hit) return { doc }
    const label = event.patch.label || hit.node.label
    return { doc: updateNode(doc, hit.node.id, event.patch), change: `更新「${label}」` }
  }

  if (event.type === 'chat_remove_node') {
    const hit = findNodeByLabel(doc.nodes, event.target, selectedId)
    if (!hit) return { doc }
    const removedSelected = !!selectedId && (hit.node.id === selectedId || !!findNode(hit.node.children, selectedId))
    return { doc: removeNode(doc, hit.node.id), change: `移除「${hit.node.label}」`, removedSelected }
  }

  if (event.type === 'header' || event.type === 'column' || event.type === 'row' || event.type === 'fill') {
    const nextMatrix = applyMatrixEventToMatrix(doc.matrix, event)
    if (nextMatrix === doc.matrix) return { doc }
    const change = event.type === 'header' ? `表头「${event.label}」`
      : event.type === 'column' ? `+ 列「${event.column.label}」`
      : event.type === 'row' ? `+ 行「${event.row.label}」`
      : `草稿「${event.row.label}」`
    return { doc: { ...doc, matrix: nextMatrix }, change }
  }

  return { doc }
}
