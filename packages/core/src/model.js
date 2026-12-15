/**
 * Prompt tree data model, matrix model, and pure, immutable operations.
 *
 * A PromptDoc is the single source of truth behind the mind-map and matrix
 * views. The root topic is the keyword being expanded (`title`); nodes are
 * text topics in a hierarchy, and chosen answers live as child nodes
 * (`answer: true`). The AI proposes structure, guiding questions (`question`),
 * and candidate answers (`options`) without committing answers on the user's
 * behalf. Every operation returns a new doc; inputs are never mutated.
 *
 * @typedef {{
 *   id: string, label: string, question: string,
 *   options: string[], enabled: boolean,
 *   collapsed: boolean, children: PromptNode[],
 *   answer?: true, aiDecides?: true,
 * }} PromptNode
 * @typedef {'map' | 'compose'} Step
 * @typedef {'map' | 'table' | 'both'} OutputSource
 * @typedef {{ id: string, label: string, question: string }} MatrixColumn
 * @typedef {{
 *   id: string, label: string,
 *   cells: Record<string, string>,
 *   options: Record<string, string[]>,
 *   drafts: Record<string, true>,
 * }} MatrixRow
 * @typedef {{ rowHeader: string, columns: MatrixColumn[], rows: MatrixRow[] }} Matrix
 * @typedef {{
 *   id: string, title: string, background: string, step: Step,
 *   composed: string, composedEdited?: true, nodes: PromptNode[],
 *   matrix: Matrix | null,
 *   outputSource?: OutputSource,
 *   markUnfilledAsAi?: true,
 *   task?: string,
 *   draftSeen?: string, delivered?: string, pendingSend?: true,
 * }} PromptDoc
 * @typedef {{
 *   id: string, title: string, savedAt: number, sessionId?: string,
 *   prompt: string, doc: PromptDoc,
 *   summary: { mapAnswered: number, mapTotal: number, matrixRows: number, matrixCols: number },
 * }} HistoryEntry
 */
import { badRequest } from './error.js'
import { isEnglish } from './i18n.js'

/** Value used by the 「交给 AI 决定」 / "Let AI decide" shortcut. */
export const AI_DECIDES = '（由 AI 决定）'
export const AI_DECIDES_EN = '(Let AI decide)'

/** @param {unknown} [locale] */
export function getAiDecides(locale) {
  return isEnglish(locale) ? AI_DECIDES_EN : AI_DECIDES
}

/** Safe identifier pattern shared by templates and history entries. */
export const SAFE_ID = /^[A-Za-z0-9_-]{1,80}$/

export const MAX_MATRIX_COLS = 30
export const MAX_MATRIX_ROWS = 60
export const MAX_MATRIX_CELL_OPTIONS = 12
export const MAX_PROMPT_DOC = 60000
export const DEFAULT_ROW_HEADER = '项'
export const DEFAULT_ROW_HEADER_EN = 'Item'

/** @param {unknown} [locale] */
export function getDefaultRowHeader(locale) {
  return isEnglish(locale) ? DEFAULT_ROW_HEADER_EN : DEFAULT_ROW_HEADER
}

const OUTPUT_SOURCES = new Set(['map', 'table', 'both'])

let counter = 0

/**
 * Generate a short process-unique id with a prefix.
 * @param {string} [prefix]
 * @returns {string}
 */
export function newId(prefix = 'n') {
  counter += 1
  return `${prefix}${Date.now().toString(36)}${counter.toString(36)}${Math.random().toString(36).slice(2, 6)}`
}

/**
 * Collapse internal newlines and surrounding whitespace into a single line.
 * @param {unknown} text
 * @returns {string}
 */
export function oneLine(text) {
  return String(text || '').replace(/\s*[\r\n]+\s*/g, ' ').trim()
}

/**
 * Build a complete node from a partial description.
 * @param {Partial<PromptNode> & { children?: any[] }} [input]
 * @returns {PromptNode}
 */
export function createNode(input = {}) {
  const children = Array.isArray(input.children) ? input.children.map(child => createNode(child)) : []
  return {
    id: str(input.id) || newId(),
    label: str(input.label),
    question: str(input.question),
    options: Array.isArray(input.options) ? [...new Set(input.options.map(str).filter(Boolean))] : [],
    enabled: input.enabled !== false,
    collapsed: input.collapsed === true,
    children,
    ...input.answer === true ? { answer: true } : {},
    ...input.aiDecides === true && !children.length ? { aiDecides: true } : {},
  }
}

/**
 * Build a complete doc from a partial (a template or a persisted draft).
 * Node and matrix ids are regenerated unless `keepIds` is set so two docs
 * never share ids.
 * @param {any} [input]
 * @param {{ keepIds?: boolean }} [options]
 * @returns {PromptDoc}
 */
export function createDoc(input = {}, options = {}) {
  const safe = input && typeof input === 'object' ? input : {}
  const strip = node => ({
    ...(node && typeof node === 'object' ? node : {}),
    id: options.keepIds ? node?.id : undefined,
    children: (Array.isArray(node?.children) ? node.children : []).map(strip),
  })
  return {
    id: str(safe.id) || newId(),
    title: str(safe.title),
    background: str(safe.background),
    step: safe.step === 'compose' ? 'compose' : 'map',
    composed: str(safe.composed),
    ...safe.composedEdited === true ? { composedEdited: true } : {},
    nodes: Array.isArray(safe.nodes) ? safe.nodes.map(node => createNode(strip(node))) : [],
    matrix: createMatrix(safe.matrix, options),
    ...OUTPUT_SOURCES.has(safe.outputSource) ? { outputSource: safe.outputSource } : {},
    ...safe.markUnfilledAsAi === true ? { markUnfilledAsAi: true } : {},
    ...typeof safe.task === 'string' && safe.task.trim() ? { task: safe.task.slice(0, 8000) } : {},
    ...typeof safe.draftSeen === 'string' ? { draftSeen: safe.draftSeen } : {},
    ...typeof safe.delivered === 'string' ? { delivered: safe.delivered.slice(0, MAX_PROMPT_DOC) } : {},
    ...safe.pendingSend === true ? { pendingSend: true } : {},
  }
}

/**
 * Convert one AI-proposed node to a tree node: structure, question and
 * candidate answers; the value stays empty for the user to choose.
 * Tolerates `hint` / `examples` aliases in LLM output.
 * @param {any} item `{ label, question?, options?, children? }`
 * @returns {PromptNode}
 */
export function suggestionToNode(item) {
  return createNode({
    label: item?.label,
    question: item?.question ?? item?.hint,
    options: item?.options ?? item?.examples,
    children: Array.isArray(item?.children) ? item.children.map(suggestionToNode) : [],
  })
}

/**
 * Snapshot a doc as a reusable user template: only the structure and guiding
 * questions. Chosen answers (at any level), candidate `options`, `aiDecides`,
 * `background`, and matrix cells/options/drafts are all stripped so reuse
 * starts clean.
 * @param {PromptDoc | any} doc
 * @param {{ id?: string, title?: string }} [options]
 */
export function toTemplate(doc, options = {}) {
  const clean = node => {
    const out = { label: str(node?.label) }
    const question = str(node?.question)
    if (question) out.question = question
    const children = (Array.isArray(node?.children) ? node.children : [])
      .filter(child => child && typeof child === 'object' && child.answer !== true)
      .map(clean)
    if (children.length) out.children = children
    return out
  }
  const nodes = (Array.isArray(doc?.nodes) ? doc.nodes : [])
    .filter(node => node && typeof node === 'object' && node.answer !== true)
    .map(clean)
  const m = doc?.matrix
  const matrix = hasMatrixStructure(m) ? {
    rowHeader: str(m.rowHeader),
    columns: (Array.isArray(m.columns) ? m.columns : []).slice(0, MAX_MATRIX_COLS).map(c => ({
      id: str(c?.id) || newId(),
      label: str(c?.label),
      question: str(c?.question),
    })),
    rows: (Array.isArray(m.rows) ? m.rows : []).slice(0, MAX_MATRIX_ROWS).map(r => ({
      id: str(r?.id) || newId(),
      label: str(r?.label),
    })),
  } : undefined
  const title = str(options.title ?? doc?.title).trim() || '未命名'
  const id = typeof options.id === 'string' && SAFE_ID.test(options.id) ? options.id : newId('tpl-')
  return {
    id,
    title,
    nodes,
    ...matrix ? { matrix } : {},
  }
}

/**
 * Count every node in a tree.
 * @param {any[] | undefined} nodes
 * @returns {number}
 */
export function countNodes(nodes) {
  return (nodes || []).reduce((sum, node) => sum + 1 + countNodes(node?.children), 0)
}

/**
 * Short human summary of a template's structure (used in QuickLibrary and Settings).
 * @param {any} tpl
 * @param {unknown} [locale]
 * @returns {string}
 */
export function describeTemplate(tpl, locale) {
  if (!tpl) return ''
  const en = isEnglish(locale)
  const parts = []
  const n = countNodes(tpl.nodes)
  if (n > 0) parts.push(en ? `Map ${n} ${n === 1 ? 'node' : 'nodes'}` : `导图 ${n} 节点`)
  const rows = tpl.matrix?.rows?.length || 0
  const cols = tpl.matrix?.columns?.length || 0
  if (rows > 0 || cols > 0) parts.push(en ? `Matrix ${rows}×${cols}` : `矩阵 ${rows}×${cols}`)
  return parts.join(' · ')
}

export function hasMatrixStructure(matrix) {
  return Boolean(matrix && typeof matrix === 'object' && (matrix.rows?.length || matrix.columns?.length))
}

export function isMatrixRenderable(matrix) {
  return Boolean(matrix && typeof matrix === 'object' && matrix.rows?.length && matrix.columns?.length)
}

/**
 * Normalize a history entry across client & host so timestamps and summary
 * fields are always derived cleanly from the saved doc.
 * @param {any} input
 * @returns {HistoryEntry}
 */
export function normalizeHistoryEntry(input) {
  if (!input || typeof input !== 'object' || !input.doc || typeof input.doc !== 'object') {
    throw badRequest('历史记录格式不正确', 'Invalid history entry format')
  }
  const {
    step: _step,
    composed: _composed,
    composedEdited: _composedEdited,
    draftSeen: _draftSeen,
    delivered: _delivered,
    pendingSend: _pendingSend,
    ...rawDoc
  } = input.doc
  const doc = createDoc({ ...rawDoc, step: 'map', composed: '' }, { keepIds: true })
  const stats = progress(doc.nodes)
  const mapTotal = stats.answered + stats.open
  const savedAt = typeof input.savedAt === 'number' && Number.isFinite(input.savedAt) && input.savedAt > 0
    ? Math.trunc(input.savedAt)
    : Date.now()
  const prompt = typeof input.prompt === 'string' ? input.prompt.slice(0, MAX_PROMPT_DOC) : ''
  const fallbackLine = (prompt.split('\n').find(line => line.trim()) || '').replace(/^#+\s*/, '').trim()
  const title = String(input.title || doc.title || doc.task || fallbackLine || '未命名').trim().slice(0, 120) || '未命名'
  return {
    id: typeof input.id === 'string' && SAFE_ID.test(input.id) ? input.id : newId('h-'),
    title,
    savedAt,
    ...typeof input.sessionId === 'string' && input.sessionId.trim() ? { sessionId: input.sessionId.trim().slice(0, 200) } : {},
    prompt,
    doc,
    summary: {
      mapAnswered: stats.answered,
      mapTotal,
      matrixRows: doc.matrix?.rows.length || 0,
      matrixCols: doc.matrix?.columns.length || 0,
    },
  }
}

/**
 * Find a node and its ancestor chain.
 * @param {PromptNode[]} nodes
 * @param {string} id
 * @param {PromptNode[]} [path]
 * @returns {{ node: PromptNode, path: PromptNode[], siblings: PromptNode[], index: number } | undefined}
 */
export function findNode(nodes, id, path = []) {
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]
    if (node.id === id) return { node, path, siblings: nodes, index }
    const hit = findNode(node.children, id, [...path, node])
    if (hit) return hit
  }
  return undefined
}

/**
 * Apply `fn` to the children list of `parentId` (or root list when null) in a
 * single pass, optionally updating the matched parent node via `onParent`.
 * @param {PromptNode[]} nodes
 * @param {string | null} parentId
 * @param {(list: PromptNode[]) => PromptNode[]} fn
 * @param {(parent: PromptNode) => PromptNode} [onParent]
 * @returns {PromptNode[]}
 */
function mapChildren(nodes, parentId, fn, onParent) {
  if (parentId === null) return fn(nodes)
  return nodes.map(node => {
    if (node.id === parentId) {
      const next = { ...node, children: fn(node.children) }
      return onParent ? onParent(next) : next
    }
    return node.children.length ? { ...node, children: mapChildren(node.children, parentId, fn, onParent) } : node
  })
}

/**
 * Patch one node's fields. Clears optional boolean keys cleanly instead of
 * leaving explicit `undefined` properties.
 * @param {PromptDoc} doc
 * @param {string} id
 * @param {Partial<PromptNode>} patch
 * @returns {PromptDoc}
 */
export function updateNode(doc, id, patch) {
  const apply = node => {
    const next = { ...node, ...patch }
    if (!next.aiDecides) delete next.aiDecides
    if (!next.answer) delete next.answer
    return next
  }
  const walk = nodes => nodes.map(node => node.id === id
    ? apply(node)
    : node.children.length ? { ...node, children: walk(node.children) } : node)
  return { ...doc, nodes: walk(doc.nodes) }
}

/**
 * Insert nodes as children of `parentId` (null = top level) at `index` (default end).
 * Expands `parentId` and removes `aiDecides` in a single traversal.
 * @param {PromptDoc} doc
 * @param {string | null} parentId
 * @param {PromptNode[]} inserted
 * @param {number} [index]
 * @returns {PromptDoc}
 */
export function insertNodes(doc, parentId, inserted, index) {
  if (!inserted.length) return doc
  const targetParent = parentId ?? null
  const nodes = mapChildren(
    doc.nodes,
    targetParent,
    list => {
      const at = index === undefined ? list.length : Math.max(0, Math.min(index, list.length))
      return [...list.slice(0, at), ...inserted, ...list.slice(at)]
    },
    parent => {
      const { aiDecides: _drop, ...rest } = parent
      return { ...rest, collapsed: false }
    },
  )
  return { ...doc, nodes }
}

/**
 * Insert a sibling right after `id`.
 * @param {PromptDoc} doc
 * @param {string} id
 * @param {PromptNode} node
 * @returns {PromptDoc}
 */
export function insertSiblingAfter(doc, id, node) {
  const hit = findNode(doc.nodes, id)
  if (!hit) return doc
  const parentId = hit.path.length ? hit.path[hit.path.length - 1].id : null
  return insertNodes(doc, parentId, [node], hit.index + 1)
}

/**
 * Clone subtree `id` with fresh node ids and insert it right after `id`.
 * @param {PromptDoc} doc
 * @param {string} id
 * @returns {{ doc: PromptDoc, copyId: string | null }}
 */
export function duplicateNode(doc, id) {
  const hit = findNode(doc.nodes, id)
  if (!hit) return { doc, copyId: null }
  const clone = n => createNode({ ...n, id: undefined, children: n.children.map(clone) })
  const copy = clone(hit.node)
  return { doc: insertSiblingAfter(doc, id, copy), copyId: copy.id }
}

/**
 * Unfold all collapsed ancestors of `id` so the node becomes visible.
 * @param {PromptDoc} doc
 * @param {string} id
 * @returns {PromptDoc}
 */
export function unfoldAncestors(doc, id) {
  const path = findNode(doc.nodes, id)?.path ?? []
  let next = doc
  for (const ancestor of path) {
    if (ancestor.collapsed) next = updateNode(next, ancestor.id, { collapsed: false })
  }
  return next
}

/**
 * Collapse or expand every branch node in `doc`.
 * @param {PromptDoc} doc
 * @param {boolean} collapsed
 * @returns {PromptDoc}
 */
export function setAllCollapsed(doc, collapsed) {
  const walk = list => list.map(n => ({
    ...n,
    collapsed: n.children.length ? collapsed : false,
    children: n.children.length ? walk(n.children) : n.children,
  }))
  return { ...doc, nodes: walk(doc.nodes) }
}

/**
 * @param {PromptDoc} doc
 * @param {string} id
 * @returns {PromptDoc}
 */
export function removeNode(doc, id) {
  const walk = nodes => nodes
    .filter(node => node.id !== id)
    .map(node => node.children.length ? { ...node, children: walk(node.children) } : node)
  return { ...doc, nodes: walk(doc.nodes) }
}

/**
 * Move the existing subtree to `parentId` at post-removal `index`, preserving
 * its identity and every node field while expanding and clearing `aiDecides`
 * on the target parent.
 */
export function moveNode(doc, id, parentId, index) {
  const targetParent = parentId ?? null
  const hit = findNode(doc.nodes, id)
  if (!hit || targetParent === id || (targetParent && (!findNode(doc.nodes, targetParent) || findNode(hit.node.children, targetParent)))) return doc
  if (targetParent === (hit.path.at(-1)?.id ?? null)
    && Math.min(Math.max(0, index ?? hit.siblings.length - 1), hit.siblings.length - 1) === hit.index) return doc
  return insertNodes(removeNode(doc, id), targetParent, [hit.node], index)
}

/** Add and reveal a separate answer child node under `parentId`. */
export function insertAnswer(doc, parentId, answer) {
  const node = findNode(doc.nodes, parentId)?.node
  if (!node || !node.enabled) return doc
  return insertNodes(doc, parentId, [answer.answer === true ? answer : { ...answer, answer: true }])
}

/**
 * Progress for the toolbar: count dimension nodes (not individual answer
 * children). A non-answer node with an enabled answer child counts once as
 * answered; a non-answer leaf counts as answered if `aiDecides`, else open;
 * intermediate grouping branches delegate to their sub-dimensions.
 * @param {PromptNode[]} nodes
 * @returns {{ answered: number, open: number }}
 */
export function progress(nodes) {
  const out = { answered: 0, open: 0 }
  const walk = list => {
    for (const node of list || []) {
      if (!node.enabled) continue
      const enabledChildren = node.children.filter(child => child.enabled)
      if (node.answer === true) {
        walk(enabledChildren)
        continue
      }
      if (enabledChildren.some(child => child.answer === true)) {
        out.answered += 1
        walk(enabledChildren)
      } else if (!enabledChildren.length) {
        if (node.aiDecides === true) out.answered += 1
        else out.open += 1
      } else {
        walk(enabledChildren)
      }
    }
  }
  walk(nodes)
  return out
}

/**
 * The next open dimension leaf after `fromId` in map order (wrapping around),
 * skipping disabled nodes; leaves in folded branches count too (the caller
 * unfolds them). Null when none.
 * @param {PromptNode[]} nodes
 * @param {string | null} fromId
 * @returns {string | null}
 */
export function nextOpen(nodes, fromId) {
  const order = []
  const walk = list => {
    for (const node of list) {
      if (!node.enabled) continue
      order.push(node)
      walk(node.children)
    }
  }
  walk(nodes)
  const start = fromId ? order.findIndex(node => node.id === fromId) : -1
  for (let i = 1; i <= order.length; i++) {
    const node = order[(start + i + order.length) % order.length]
    const hasEnabledChildren = node.children.some(child => child.enabled)
    if (node.id !== fromId && node.answer !== true && !hasEnabledChildren && !isAnswered(node)) return node.id
  }
  return null
}

/**
 * Whether the user has decided this dimension node (`aiDecides` or at least
 * one enabled `answer` child).
 * @param {PromptNode} node
 */
export function isAnswered(node) {
  return node.aiDecides === true || node.children.some(child => child.enabled && child.answer === true)
}

/**
 * Normalize a stored matrix; null when there is none.
 * Regenerates column & row ids (and remaps `cells`/`options`/`drafts`) unless
 * `options.keepIds` is true. Strips `drafts` flags for empty cells.
 * @param {any} input
 * @param {{ keepIds?: boolean }} [options]
 * @returns {Matrix | null}
 */
function createMatrix(input, options = {}) {
  if (!input || typeof input !== 'object') return null
  const keepIds = options.keepIds === true
  const colMap = new Map()
  const columns = (Array.isArray(input.columns) ? input.columns : []).slice(0, MAX_MATRIX_COLS).map(column => {
    const oldId = str(column?.id)
    const id = keepIds && oldId ? oldId : newId()
    if (oldId) colMap.set(oldId, id)
    return {
      id,
      label: str(column?.label),
      question: str(column?.question),
    }
  })
  const pick = (record, map) => {
    if (!record || typeof record !== 'object') return {}
    const out = {}
    for (const [oldId, value] of Object.entries(record)) {
      const mapped = colMap.get(oldId)
      if (mapped) out[mapped] = map(value)
    }
    return out
  }
  const rows = (Array.isArray(input.rows) ? input.rows : []).slice(0, MAX_MATRIX_ROWS).map(row => {
    const cells = pick(row?.cells, value => str(value))
    const rawOptions = pick(row?.options, value => Array.isArray(value) ? [...new Set(value.map(str).filter(Boolean))].slice(0, MAX_MATRIX_CELL_OPTIONS) : [])
    const rawDrafts = pick(row?.drafts, value => value === true)
    const drafts = Object.fromEntries(
      Object.entries(rawDrafts).filter(([colId, on]) => on && (cells[colId] || '').trim()),
    )
    const oldRowId = str(row?.id)
    return {
      id: keepIds && oldRowId ? oldRowId : newId(),
      label: str(row?.label),
      cells,
      options: rawOptions,
      drafts,
    }
  })
  if (!columns.length && !rows.length && !str(input.rowHeader)) return null
  return { rowHeader: str(input.rowHeader), columns, rows }
}

/**
 * A cell's value as it goes into the prompt: AI drafts count only once the
 * user accepts or edits them.
 * @param {MatrixRow} row
 * @param {string} columnId
 */
export function cellValue(row, columnId) {
  return row.drafts?.[columnId] ? '' : row.cells[columnId] || ''
}

/**
 * @param {Matrix | null} matrix
 * @returns {{ filled: number, total: number }} filled = the user's own (accepted) cells
 */
export function matrixProgress(matrix) {
  const out = { filled: 0, total: 0 }
  if (!matrix) return out
  for (const row of matrix.rows) {
    for (const column of matrix.columns) {
      out.total += 1
      if (cellValue(row, column.id).trim()) out.filled += 1
    }
  }
  return out
}

/**
 * @param {Matrix | null} matrix
 * @returns {number} number of AI-drafted cells not yet accepted
 */
export function matrixDrafts(matrix) {
  if (!matrix) return 0
  return matrix.rows.reduce((sum, row) => sum + Object.keys(row.drafts || {}).filter(id => (row.cells[id] || '').trim()).length, 0)
}

/**
 * Accept all AI cell drafts (or one cell when `rowId` and `columnId` are given).
 * @param {Matrix | null} matrix
 * @param {string} [rowId]
 * @param {string} [columnId]
 * @returns {Matrix | null}
 */
export function acceptMatrixDrafts(matrix, rowId, columnId) {
  if (!matrix) return null
  if (rowId && columnId) {
    return {
      ...matrix,
      rows: matrix.rows.map(r => {
        if (r.id !== rowId || !r.drafts?.[columnId]) return r
        const { [columnId]: _drop, ...drafts } = r.drafts
        return { ...r, drafts }
      }),
    }
  }
  if (!matrixDrafts(matrix)) return matrix
  return { ...matrix, rows: matrix.rows.map(r => Object.keys(r.drafts || {}).length ? { ...r, drafts: {} } : r) }
}

/**
 * Clear all unaccepted AI cell drafts and their draft values.
 * @param {Matrix | null} matrix
 * @returns {Matrix | null}
 */
export function clearMatrixDrafts(matrix) {
  if (!matrix || !matrixDrafts(matrix)) return matrix
  return {
    ...matrix,
    rows: matrix.rows.map(r => {
      const ids = Object.keys(r.drafts || {})
      if (!ids.length) return r
      const cells = { ...r.cells }
      for (const id of ids) delete cells[id]
      return { ...r, cells, drafts: {} }
    }),
  }
}

/** @param {unknown} value */
export function toStr(value) {
  return typeof value === 'string' ? value : value == null ? '' : String(value)
}

const str = toStr
