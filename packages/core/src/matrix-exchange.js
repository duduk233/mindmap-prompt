/**
 * Pure table range normalization, TSV / HTML `<table>` / Markdown GFM clipboard
 * serialization, and multi-format table paste application for Matrix docs.
 */
import { escapeHtml, extractHtmlJsonAttr } from './html.js'
import {
  DEFAULT_ROW_HEADER, MAX_MATRIX_CELL_OPTIONS, MAX_MATRIX_COLS, MAX_MATRIX_ROWS,
  newId, oneLine,
} from './model.js'

const MAX_CELL_LEN = 2000
const MAX_CLIPBOARD_CHARS = 512_000

/**
 * Clamp and order `{ r1, r2, c1, c2 }` within valid bounds.
 * @param {{ r1: number, r2: number, c1: number, c2: number } | null | undefined} range
 * @param {number} rowCount
 * @param {number} colCount
 * @returns {{ r1: number, r2: number, c1: number, c2: number } | null}
 */
export function normalizeRange(range, rowCount, colCount) {
  if (!range || rowCount <= 0 || colCount <= 0) return null
  const clamp = (v, max) => Math.max(0, Math.min(max - 1, Math.trunc(Number(v) || 0)))
  const aR = clamp(range.r1, rowCount)
  const bR = clamp(range.r2, rowCount)
  const aC = clamp(range.c1, colCount)
  const bC = clamp(range.c2, colCount)
  return {
    r1: Math.min(aR, bR),
    r2: Math.max(aR, bR),
    c1: Math.min(aC, bC),
    c2: Math.max(aC, bC),
  }
}

function escapeTsvCell(text) {
  const value = String(text ?? '')
  if (/[\t\r\n"]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

/**
 * Serialize either a selected cell range or the entire matrix (including headers)
 * as RFC-4180 Tab-separated values (compatible with Numbers, Excel, Google Sheets, Feishu).
 * @param {import('./model.js').Matrix | null | undefined} matrix
 * @param {{ r1: number, r2: number, c1: number, c2: number } | null} [range]
 */
export function matrixRangeToTsv(matrix, range) {
  if (!matrix) return ''
  const norm = normalizeRange(range, matrix.rows.length, matrix.columns.length)
  if (norm) {
    const lines = []
    for (let r = norm.r1; r <= norm.r2; r++) {
      const row = matrix.rows[r]
      const cells = []
      for (let c = norm.c1; c <= norm.c2; c++) {
        const col = matrix.columns[c]
        cells.push(escapeTsvCell(row.cells[col.id] || ''))
      }
      lines.push(cells.join('\t'))
    }
    return lines.join('\n')
  }
  const header = [matrix.rowHeader || DEFAULT_ROW_HEADER, ...matrix.columns.map(c => c.label || '')]
  const lines = [header.map(escapeTsvCell).join('\t')]
  for (const row of matrix.rows) {
    lines.push([row.label || '', ...matrix.columns.map(c => row.cells[c.id] || '')].map(escapeTsvCell).join('\t'))
  }
  return lines.join('\n')
}

/**
 * Serialize either a selected cell range or the entire matrix as HTML `<table>`,
 * embedding a lossless `data-mmp-table` payload on whole-table copies.
 * @param {import('./model.js').Matrix | null | undefined} matrix
 * @param {{ r1: number, r2: number, c1: number, c2: number } | null} [range]
 */
export function matrixRangeToHtml(matrix, range) {
  if (!matrix) return ''
  const norm = normalizeRange(range, matrix.rows.length, matrix.columns.length)
  const cellHtml = text => escapeHtml(text).replace(/\r?\n/g, '<br>')
  if (norm) {
    const trs = []
    for (let r = norm.r1; r <= norm.r2; r++) {
      const row = matrix.rows[r]
      const tds = []
      for (let c = norm.c1; c <= norm.c2; c++) {
        const col = matrix.columns[c]
        tds.push(`<td>${cellHtml(row.cells[col.id] || '')}</td>`)
      }
      trs.push(`<tr>${tds.join('')}</tr>`)
    }
    return `<table><tbody>${trs.join('')}</tbody></table>`
  }
  const payload = JSON.stringify({
    mmpTable: 1,
    rowHeader: matrix.rowHeader || '',
    columns: matrix.columns.map(c => ({
      label: c.label || '',
      ...c.question ? { question: c.question } : {},
    })),
    rows: matrix.rows.map(r => {
      const drafts = matrix.columns.map(c => !!(r.drafts?.[c.id] && String(r.cells[c.id] || '').trim()))
      const options = matrix.columns.map(c => Array.isArray(r.options?.[c.id]) ? r.options[c.id] : [])
      return {
        label: r.label || '',
        cells: matrix.columns.map(c => r.cells[c.id] || ''),
        ...drafts.some(Boolean) ? { drafts } : {},
        ...options.some(o => o.length) ? { options } : {},
      }
    }),
  })
  const ths = [matrix.rowHeader || DEFAULT_ROW_HEADER, ...matrix.columns.map(c => c.label || '')]
    .map(h => `<th>${cellHtml(h)}</th>`)
    .join('')
  const tbody = matrix.rows.map(r => {
    const rowCells = [
      `<th>${cellHtml(r.label || '')}</th>`,
      ...matrix.columns.map(c => `<td>${cellHtml(r.cells[c.id] || '')}</td>`),
    ].join('')
    return `<tr>${rowCells}</tr>`
  }).join('')
  return `<table data-mmp-table="${escapeHtml(payload)}"><thead><tr>${ths}</tr></thead><tbody>${tbody}</tbody></table>`
}

/**
 * Parse RFC-4180 Tab-delimited text into a rectangular string matrix.
 * Preserves quoted multiline cells and `""` escapes.
 * @param {string} text
 * @returns {string[][]}
 */
export function parseTsvGrid(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '')
  if (!src) return []
  const rows = []
  let row = []
  let cell = ''
  let inQuote = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (inQuote) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i += 1
        } else {
          inQuote = false
        }
      } else if (ch !== '\r') {
        cell += ch
      }
      continue
    }
    if (ch === '"' && !cell) {
      inQuote = true
    } else if (ch === '\t') {
      row.push(cell.slice(0, MAX_CELL_LEN))
      cell = ''
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i += 1
      row.push(cell.slice(0, MAX_CELL_LEN))
      rows.push(row)
      row = []
      cell = ''
    } else if (ch === '\n') {
      row.push(cell.slice(0, MAX_CELL_LEN))
      rows.push(row)
      row = []
      cell = ''
    } else {
      cell += ch
    }
  }
  row.push(cell.slice(0, MAX_CELL_LEN))
  rows.push(row)
  if (rows.length > 1 && rows.at(-1).length === 1 && rows.at(-1)[0] === '') rows.pop()
  return rows
}

function splitMarkdownRow(line) {
  let trimmed = line.trim()
  if (!trimmed.startsWith('|')) return null
  trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|')) {
    let slashes = 0
    for (let k = trimmed.length - 2; k >= 0 && trimmed[k] === '\\'; k--) slashes += 1
    if (slashes % 2 === 0) trimmed = trimmed.slice(0, -1)
  }
  const cells = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]
    if (ch === '\\' && (trimmed[i + 1] === '\\' || trimmed[i + 1] === '|')) {
      current += trimmed[i + 1]
      i += 1
    } else if (ch === '|') {
      cells.push(current.trim().slice(0, MAX_CELL_LEN))
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current.trim().slice(0, MAX_CELL_LEN))
  return cells
}

/**
 * Parse a GFM pipe table (`| ... |` header + `| --- |` separator + data rows).
 * @param {string} text
 * @returns {{ hasHeader: true, rows: string[][] } | null}
 */
export function parseMarkdownTable(text) {
  const lines = String(text ?? '').trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean)
  if (lines.length < 2) return null
  const header = splitMarkdownRow(lines[0])
  const sep = splitMarkdownRow(lines[1])
  if (!header || !sep || header.length < 2 || sep.length !== header.length) return null
  if (!sep.every(cell => /^:?-{2,}:?$/.test(cell))) return null
  const rows = [header]
  for (const line of lines.slice(2)) {
    const parsed = splitMarkdownRow(line)
    if (!parsed) return null
    while (parsed.length < header.length) parsed.push('')
    rows.push(parsed.slice(0, header.length))
  }
  return { hasHeader: true, rows }
}

/**
 * Parse clipboard content into a structured table or grid paste payload.
 * Returns `null` for plain single-cell text so native inline editing works normally.
 * @param {string} text
 * @param {string} [html]
 * @param {(html: string) => { hasHeader: boolean, rows: string[][] } | null} [htmlTableToGrid]
 */
export function parseMatrixClipboard(text, html = '', htmlTableToGrid) {
  const safeText = String(text ?? '')
  if (safeText.length > MAX_CLIPBOARD_CHARS) return null
  const safeHtml = typeof html === 'string' && html.length <= MAX_CLIPBOARD_CHARS ? html : ''
  if (safeHtml) {
    const payload = extractHtmlJsonAttr(safeHtml, 'data-mmp-table')
    if (
      payload?.mmpTable === 1
      && Array.isArray(payload.columns)
      && Array.isArray(payload.rows)
      && (payload.columns.length > 0 || payload.rows.length > 0)
    ) {
      return {
        kind: 'table',
        rowHeader: oneLine(payload.rowHeader || ''),
        columns: payload.columns.slice(0, MAX_MATRIX_COLS).map(c => ({
          label: oneLine(c?.label || ''),
          question: oneLine(c?.question || ''),
        })),
        rows: payload.rows.slice(0, MAX_MATRIX_ROWS).map(r => ({
          label: oneLine(r?.label || ''),
          cells: Array.isArray(r?.cells) ? r.cells.slice(0, MAX_MATRIX_COLS).map(v => String(v ?? '').slice(0, MAX_CELL_LEN)) : [],
          drafts: Array.isArray(r?.drafts) ? r.drafts.slice(0, MAX_MATRIX_COLS).map(Boolean) : [],
          options: Array.isArray(r?.options)
            ? r.options.slice(0, MAX_MATRIX_COLS).map(list => Array.isArray(list) ? list.map(o => oneLine(o)).filter(Boolean).slice(0, MAX_MATRIX_CELL_OPTIONS) : [])
            : [],
        })),
      }
    }
    if (typeof htmlTableToGrid === 'function' && /<table\b/i.test(safeHtml)) {
      const parsedHtml = htmlTableToGrid(safeHtml)
      if (parsedHtml?.rows?.length && (parsedHtml.rows.length > 1 || (parsedHtml.rows[0]?.length ?? 0) > 1)) {
        return { kind: 'grid', hasHeader: parsedHtml.hasHeader === true, rows: parsedHtml.rows }
      }
    }
  }

  const md = parseMarkdownTable(safeText)
  if (md) return { kind: 'grid', hasHeader: true, rows: md.rows }

  if (!safeText.includes('\t')) return null
  const grid = parseTsvGrid(safeText)
  if (!grid.length) return null
  const maxCols = grid.reduce((m, r) => Math.max(m, r.length), 0)
  if (grid.length <= 1 && maxCols <= 1) return null
  return { kind: 'grid', hasHeader: false, rows: grid }
}

function isMatrixEffectivelyEmpty(matrix) {
  if (!matrix) return true
  const colsEmpty = matrix.columns.every(c => !c.label.trim() && !c.question.trim())
  const rowsEmpty = matrix.rows.every(r => !r.label.trim() && Object.values(r.cells || {}).every(v => !String(v || '').trim()))
  return colsEmpty && rowsEmpty
}

function cloneOptionsMap(options) {
  if (!options || typeof options !== 'object') return {}
  const out = {}
  for (const [k, v] of Object.entries(options)) {
    if (Array.isArray(v)) out[k] = [...v]
  }
  return out
}

function buildFreshMatrix(parsed) {
  if (parsed.kind === 'table') {
    const columns = parsed.columns.slice(0, MAX_MATRIX_COLS).map(c => ({
      id: newId(),
      label: c.label,
      question: c.question || '',
    }))
    const rows = parsed.rows.slice(0, MAX_MATRIX_ROWS).map(r => {
      const cells = {}
      const drafts = {}
      const options = {}
      columns.forEach((col, i) => {
        const val = String(r.cells[i] ?? '').slice(0, MAX_CELL_LEN)
        if (val) cells[col.id] = val
        if (r.drafts?.[i] && val.trim()) drafts[col.id] = true
        if (Array.isArray(r.options?.[i]) && r.options[i].length) options[col.id] = [...r.options[i]]
      })
      return { id: newId(), label: r.label, cells, options, drafts }
    })
    return {
      matrix: { rowHeader: parsed.rowHeader || DEFAULT_ROW_HEADER, columns, rows },
      rows: rows.length,
      cols: columns.length,
      range: normalizeRange({ r1: 0, r2: rows.length - 1, c1: 0, c2: columns.length - 1 }, rows.length, columns.length),
    }
  }
  const [headRow, ...dataRows] = parsed.rows
  const rowHeader = oneLine(headRow[0]) || DEFAULT_ROW_HEADER
  const columns = headRow.slice(1, 1 + MAX_MATRIX_COLS).map(label => ({
    id: newId(),
    label: oneLine(label),
    question: '',
  }))
  const rows = dataRows.slice(0, MAX_MATRIX_ROWS).map(r => {
    const cells = {}
    columns.forEach((col, i) => {
      const val = String(r[i + 1] ?? '').slice(0, MAX_CELL_LEN)
      if (val) cells[col.id] = val
    })
    return { id: newId(), label: oneLine(r[0] || ''), cells, options: {}, drafts: {} }
  })
  return {
    matrix: { rowHeader, columns, rows },
    rows: rows.length,
    cols: columns.length,
    range: normalizeRange({ r1: 0, r2: rows.length - 1, c1: 0, c2: columns.length - 1 }, rows.length, columns.length),
  }
}

function applyGridOverlay(matrix, startRowIdx, startColIdx, parsed) {
  const isTable = parsed.kind === 'table'
  const base = matrix ?? { rowHeader: DEFAULT_ROW_HEADER, columns: [], rows: [] }
  const r0 = Math.max(0, startRowIdx || 0)
  const c0 = Math.max(0, startColIdx || 0)
  const rawColCount = isTable
    ? parsed.rows.reduce((m, r) => Math.max(m, r.cells.length), 0)
    : parsed.rows.reduce((m, r) => Math.max(m, r.length), 0)
  const pasteCols = Math.min(MAX_MATRIX_COLS - c0, rawColCount)
  const pasteRows = Math.min(MAX_MATRIX_ROWS - r0, parsed.rows.length)
  if (pasteCols <= 0 || pasteRows <= 0) return null

  const columns = base.columns.slice()
  while (columns.length < c0 + pasteCols) {
    const srcCol = isTable ? parsed.columns[columns.length - c0] : undefined
    columns.push({ id: newId(), label: srcCol?.label || '', question: srcCol?.question || '' })
  }
  const rows = base.rows.map(r => ({
    ...r,
    cells: { ...r.cells },
    options: cloneOptionsMap(r.options),
    drafts: { ...(r.drafts || {}) },
  }))
  while (rows.length < r0 + pasteRows) {
    const srcRow = isTable ? parsed.rows[rows.length - r0] : undefined
    rows.push({ id: newId(), label: srcRow?.label || '', cells: {}, options: {}, drafts: {} })
  }

  for (let dr = 0; dr < pasteRows; dr++) {
    const targetRow = rows[r0 + dr]
    const srcRow = parsed.rows[dr]
    const srcCells = isTable ? srcRow.cells : (srcRow || [])
    for (let dc = 0; dc < pasteCols; dc++) {
      if (dc >= srcCells.length) continue
      const colId = columns[c0 + dc].id
      const val = String(srcCells[dc] ?? '').slice(0, MAX_CELL_LEN)
      targetRow.cells[colId] = val
      if (isTable && srcRow.drafts?.[dc] && val.trim()) targetRow.drafts[colId] = true
      else delete targetRow.drafts[colId]
      if (isTable && Array.isArray(srcRow.options?.[dc]) && srcRow.options[dc].length) {
        targetRow.options[colId] = [...srcRow.options[dc]]
      }
    }
  }

  return {
    matrix: { rowHeader: base.rowHeader || DEFAULT_ROW_HEADER, columns, rows },
    rows: pasteRows,
    cols: pasteCols,
    range: { r1: r0, r2: r0 + pasteRows - 1, c1: c0, c2: c0 + pasteCols - 1 },
  }
}

/**
 * Apply a parsed table/grid paste at `(startRowIdx, startColIdx)` and return the
 * updated matrix, pasted dimensions, and target `{ r1, r2, c1, c2 }` range.
 * @param {import('./model.js').Matrix | null | undefined} matrix
 * @param {number} startRowIdx
 * @param {number} startColIdx
 * @param {ReturnType<typeof parseMatrixClipboard>} parsed
 */
export function applyMatrixPaste(matrix, startRowIdx, startColIdx, parsed) {
  if (!parsed) return null
  if (parsed.kind === 'table') {
    if (!parsed.columns.length && !parsed.rows.length) return null
    if (isMatrixEffectivelyEmpty(matrix)) return buildFreshMatrix(parsed)
    return applyGridOverlay(matrix, startRowIdx, startColIdx, parsed)
  }
  const grid = parsed.rows
  if (!grid.length) return null
  if (parsed.hasHeader && isMatrixEffectivelyEmpty(matrix) && grid.length >= 2 && grid[0].length >= 2) {
    return buildFreshMatrix(parsed)
  }
  return applyGridOverlay(matrix, startRowIdx, startColIdx, parsed)
}
