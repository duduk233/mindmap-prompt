/**
 * AI side call for the matrix view: objects (rows) × dimensions (columns).
 *
 * The model picks the row axis (states, screens, roles, tiers…), names its
 * header, lists the rows and columns, and pre-fills only the cells the
 * material already determines. All user-controlled text stays inside the JSON
 * user message rather than interpolated into the system prompt.
 */
import {
  CONVERSATION_NOTE, MAX_FIELD, MAX_KEYWORD, MAX_LABEL, MAX_OUTLINE,
  MAX_ROW_HEADER, cleanCells, clip, clipList, createJsonLinesReader,
} from './ai-protocol.js'
import { getDefaultPrompts } from './prompts.js'
import { badRequest } from './error.js'
import { newId } from './model.js'

const MODES = new Set(['matrix', 'rows', 'columns', 'fill'])

/**
 * @typedef {{
 *   mode: 'matrix' | 'rows' | 'columns' | 'fill',
 *   background: string, keyword: string,
 *   rowHeader: string, columns: string[], rows: string[], wanted: string[],
 *   table: string, count: number, conversation?: string,
 * }} MatrixRequest
 */

/**
 * @param {any} body
 * @returns {MatrixRequest}
 */
export function parseMatrixRequest(body) {
  if (!body || typeof body !== 'object') throw badRequest('请求体必须是 JSON 对象', 'Request body must be a JSON object')
  const mode = MODES.has(body.mode) ? body.mode : 'matrix'
  const keyword = clip(body.keyword, MAX_KEYWORD)
  if (mode === 'matrix' && !keyword) throw badRequest('先写下要展开的关键词', 'Enter a topic to expand first')
  const fallback = mode === 'rows' ? 4 : mode === 'columns' ? 3 : 0
  return {
    mode,
    background: clip(body.background, MAX_FIELD),
    keyword,
    rowHeader: clip(body.rowHeader, MAX_ROW_HEADER),
    columns: clipList(body.columns, MAX_LABEL, 40),
    wanted: clipList(body.wanted, MAX_LABEL, 12),
    rows: clipList(body.rows, MAX_LABEL, 40),
    table: clip(body.table, MAX_OUTLINE),
    count: Number.isInteger(body.count) ? Math.max(1, Math.min(12, body.count)) : fallback,
  }
}

const MATRIX_FORMAT = `Output format: JSON Lines. One JSON object per line, nothing else: no array, no code fences, no commentary. Emit the header first, then all columns, then the rows.
{"type": "header", "label": "状态"}
{"type": "column", "label": "玩家感受", "question": "这一刻玩家应该感受到什么？"}
{"type": "row", "label": "开局", "cells": {"对应用例": "boot"}}`

/**
 * @param {MatrixRequest} request
 * @param {Record<string, string>} [prompts]
 * @param {unknown} [locale]
 * @returns {string}
 */
export function matrixSystemPrompt(request, prompts, locale) {
  const defaults = getDefaultPrompts(locale)
  const resolved = prompts || defaults
  const task = request.mode === 'fill'
    ? 'Task: the matrix exists (see "table"). Draft a value for every EMPTY cell. Keep filled cells unchanged and omit them. Keep one consistent style per column (unit, granularity, phrasing) and follow the established aesthetic instead of generic defaults. Each value is short, concrete, and directly usable. Emit one "row" line per row that has empty cells, using exact existing row and column labels.'
    : request.mode === 'rows'
      ? `Task: the matrix exists (see "table"). Propose ${request.count} more rows on the same axis (see "row_header"), distinct from the existing ones. Emit only "row" lines; use the existing column names for any pre-filled cells.`
      : request.mode === 'columns'
        ? `Task: the matrix exists (see "table"). Propose ${request.count} more columns (dimensions) worth specifying for every row, distinct from the existing ones. Emit only "column" lines.`
        : request.wanted.length
          ? 'Task: build the matrix for the keyword. The user already chose the columns in "wanted_columns": emit those exact labels as the first column lines in that order, each with its question; add at most 2 more only if clearly essential.'
          : 'Task: build the matrix for the keyword.'
  return [resolved.guide || defaults.guide, request.conversation ? CONVERSATION_NOTE : '', resolved['table-rules'] || defaults['table-rules'], task, MATRIX_FORMAT].filter(Boolean).join('\n\n')
}

/**
 * @param {MatrixRequest} request
 * @returns {string}
 */
export function matrixUserPrompt(request) {
  const context = {
    background: request.background || undefined,
    conversation: request.conversation || undefined,
    keyword: request.keyword || undefined,
    wanted_columns: request.wanted.length ? request.wanted : undefined,
    table: request.table || undefined,
    row_header: request.mode === 'matrix' ? undefined : request.rowHeader || undefined,
    existing_rows: request.rows.length ? request.rows : undefined,
    existing_columns: request.columns.length ? request.columns : undefined,
  }
  const ask = {
    fill: 'Fill the empty cells of the matrix.',
    rows: 'Add rows to the matrix.',
    columns: 'Add columns to the matrix.',
    matrix: 'Lay out the matrix for this keyword.',
  }[request.mode]
  return `${ask}\n${JSON.stringify(context, null, 2)}`
}

/**
 * Incremental JSON Lines parser for a matrix reply.
 * @param {MatrixRequest} request
 * @param {(event: any) => void} emit
 */
export function createMatrixParser(request, emit) {
  let count = 0
  let header = false
  const columns = new Set(request.columns)
  const rows = new Set(request.rows)
  const filled = new Set()

  const cellsOf = input => cleanCells(input, columns)

  const inferType = item => {
    if (item.type) return item.type
    if (item.cells !== undefined) return 'row'
    if (item.question !== undefined) return 'column'
    if (request.mode === 'rows' || request.mode === 'fill') return 'row'
    if (request.mode === 'columns') return 'column'
    if (item.label && columns.size) return 'row'
    return undefined
  }

  const accept = item => {
    if (!item || typeof item !== 'object') return
    const type = inferType(item)
    if (type === 'header') {
      const label = clip(item.label, 40)
      if (!label || header || request.mode !== 'matrix') return
      header = true
      count += 1
      emit({ type: 'header', label })
      return
    }
    if (type === 'column') {
      const label = clip(item.label, MAX_LABEL)
      if (!label || columns.has(label) || request.mode === 'rows' || request.mode === 'fill') return
      columns.add(label)
      count += 1
      emit({ type: 'column', column: { label, question: clip(item.question, MAX_KEYWORD) } })
      return
    }
    if (type === 'row' && request.mode === 'fill') {
      const label = clip(item.label, MAX_LABEL)
      if (!label || !rows.has(label) || filled.has(label)) return
      const cells = cellsOf(item.cells)
      if (!Object.keys(cells).length) return
      filled.add(label)
      count += 1
      emit({ type: 'fill', row: { label, cells } })
      return
    }
    if (type === 'row') {
      const label = clip(item.label, MAX_LABEL)
      if (!label || rows.has(label) || request.mode === 'columns') return
      rows.add(label)
      count += 1
      emit({ type: 'row', row: { label, cells: cellsOf(item.cells) } })
    }
  }

  return createJsonLinesReader({
    accept,
    count: () => count,
    fallback(parsed) {
      if (Array.isArray(parsed)) {
        for (const item of parsed) accept(item)
        return
      }
      if (!parsed || typeof parsed !== 'object') return
      const headerLabel = parsed.header ?? parsed.rowHeader ?? parsed.row_header
      const hasContainer = Boolean(headerLabel) || Array.isArray(parsed.columns) || Array.isArray(parsed.rows)
      if (!hasContainer) {
        accept(parsed)
        return
      }
      if (headerLabel) accept({ type: 'header', label: headerLabel })
      for (const column of Array.isArray(parsed.columns) ? parsed.columns : []) {
        accept({ type: 'column', ...typeof column === 'string' ? { label: column } : column })
      }
      for (const row of Array.isArray(parsed.rows) ? parsed.rows : []) {
        accept({ type: 'row', ...typeof row === 'string' ? { label: row } : row })
      }
    },
  })
}

/**
 * Apply one matrix stream event (`header`, `column`, `row`, `fill`) to a matrix.
 * AI-generated cells are always flagged in `drafts` until accepted/edited.
 * @param {import('./model.js').Matrix | null | undefined} matrix
 * @param {any} event
 */
export function applyMatrixEventToMatrix(matrix, event) {
  const m = matrix ?? { rowHeader: '', columns: [], rows: [] }
  if (event.type === 'header') return { ...m, rowHeader: event.label }
  if (event.type === 'column') {
    if (m.columns.some(c => c.label.trim() === event.column.label.trim())) return m
    return {
      ...m,
      columns: [...m.columns, { id: newId(), label: event.column.label, question: event.column.question || '' }],
    }
  }
  if (event.type === 'row') {
    const rowLabel = String(event.row.label || '').trim()
    if (!rowLabel || m.rows.some(r => r.label.trim() === rowLabel)) return m
    const byLabel = new Map(m.columns.map(c => [c.label.trim(), c.id]))
    const cells = {}
    for (const [label, value] of Object.entries(event.row.cells || {})) {
      const id = byLabel.get(String(label || '').trim())
      const clean = String(value ?? '').trim()
      if (id && clean) cells[id] = clean
    }
    const drafts = Object.fromEntries(Object.keys(cells).map(id => [id, true]))
    return { ...m, rows: [...m.rows, { id: newId(), label: rowLabel, cells, options: {}, drafts }] }
  }
  if (event.type === 'fill') {
    const byLabel = new Map(m.columns.map(c => [c.label.trim(), c.id]))
    const rowLabel = String(event.row.label || '').trim()
    const target = m.rows.find(r => r.label.trim() === rowLabel)
    if (!target) return m
    const cells = { ...target.cells }
    const drafts = { ...target.drafts }
    let changed = false
    for (const [label, value] of Object.entries(event.row.cells || {})) {
      const id = byLabel.get(String(label || '').trim())
      const clean = String(value ?? '').trim()
      if (!id || !clean || (cells[id] || '').trim()) continue
      cells[id] = clean
      drafts[id] = true
      changed = true
    }
    if (!changed) return m
    return { ...m, rows: m.rows.map(r => r === target ? { ...r, cells, drafts } : r) }
  }
  return m
}
