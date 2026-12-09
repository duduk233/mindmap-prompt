/**
 * Pure Markdown renderers: PromptDoc → structured Markdown (top-level section
 * headings + nested bullet lists + GFM matrix table). Enabled nodes render as
 * literal text without over-escaping technical tokens (`#3A6DF0`, `font_size`,
 * `100~200ms`, `<button>`, `a[0]`), and disabled branches are pruned.
 */
import { DEFAULT_PROMPTS, fillTemplate } from './prompts.js'
import { AI_DECIDES, cellValue, isMatrixRenderable, oneLine } from './model.js'

/** @typedef {import('./model.js').PromptDoc} PromptDoc */
/** @typedef {import('./model.js').PromptNode} PromptNode */
/** @typedef {import('./model.js').OutputSource} OutputSource */

/**
 * Whether an enabled node has a label, an explicit AI-decides flag, or visible
 * descendants.
 * @param {PromptNode} node
 * @returns {boolean}
 */
export function hasContent(node) {
  if (!node.enabled) return false
  return !!node.label.trim() || node.aiDecides === true || node.children.some(hasContent)
}

/**
 * Whether the mind map has usable content.
 * @param {PromptDoc} doc
 */
export function mapReady(doc) {
  return doc.nodes.some(hasContent)
}

/**
 * Resolve which source(s) go into the prompt: WYSIWYG by default (active view
 * wins), or the user's explicit 3-way choice (`'map' | 'table' | 'both'`) when
 * both mind map and table have content.
 * @param {PromptDoc} doc
 * @param {'map' | 'grid'} activeView
 * @returns {OutputSource}
 */
export function resolveOutputSource(doc, activeView) {
  const hasMap = mapReady(doc)
  const hasTable = isMatrixRenderable(doc.matrix)
  if (hasMap && !hasTable) return 'map'
  if (!hasMap && hasTable) return 'table'
  if (!hasMap && !hasTable) return activeView === 'grid' ? 'table' : 'map'
  if (doc.outputSource === 'map' || doc.outputSource === 'table' || doc.outputSource === 'both') {
    return doc.outputSource
  }
  return activeView === 'grid' ? 'table' : 'map'
}

/** @param {PromptNode} node @param {boolean} markUnfilledAsAi */
function decidesByAi(node, markUnfilledAsAi) {
  if (node.aiDecides === true) return true
  if (!markUnfilledAsAi || node.answer === true) return false
  return !node.children.some(child => child.enabled)
}

/**
 * Whether any enabled, visible node in `doc` resolves to 「由 AI 决定」.
 * @param {PromptDoc} doc
 * @returns {boolean}
 */
export function hasAiDecides(doc) {
  const markUnfilled = doc.markUnfilledAsAi === true
  const walk = list => {
    for (const node of list || []) {
      if (!hasContent(node)) continue
      if (decidesByAi(node, markUnfilled)) return true
      if (walk(node.children)) return true
    }
    return false
  }
  return walk(doc.nodes)
}

/**
 * Render the mind-map tree as structured Markdown. Top-level non-answer
 * branches with visible children become `##` sections; leading standalone items
 * stay in a list before sections so they never read as children of a sibling
 * heading.
 * @param {PromptDoc} doc
 * @returns {string}
 */
export function toMarkdown(doc) {
  const markUnfilled = doc.markUnfilledAsAi === true
  const items = []
  const sections = []
  for (const node of doc.nodes || []) {
    if (!hasContent(node)) continue
    const asHeading = node.answer !== true && node.children.some(hasContent)
    if (!asHeading) {
      items.push(renderListItem(node, 0, markUnfilled))
      continue
    }
    const sec = [`## ${oneLine(node.label) || '(未命名)'}`]
    const bullets = node.children
      .filter(hasContent)
      .map(child => renderListItem(child, 0, markUnfilled))
    if (bullets.length) sec.push(bullets.join('\n'))
    sections.push(sec.join('\n\n'))
  }
  const blocks = [items.join('\n'), ...sections].filter(Boolean)
  return blocks.join('\n\n') + (blocks.length ? '\n' : '')
}

/**
 * Split a node's text into trimmed lines, dropping leading/trailing blank lines
 * so leading newlines never cause duplication.
 * @param {string} text
 * @returns {string[]}
 */
function splitLines(text) {
  const lines = String(text || '').split(/\r?\n/).map(line => line.trim())
  while (lines.length && !lines[0]) lines.shift()
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  return lines
}

/**
 * Wrap a non-answer dimension label in Markdown bold, escaping only `*`
 * collisions with the surrounding `**…**`.
 * @param {string} text
 * @returns {string}
 */
function boldLabel(text) {
  const safe = text.replace(/\*\*/g, '\\*\\*').replace(/^\*/, '\\*').replace(/(?<!\\)\*$/, '\\*')
  const trailing = safe.match(/\\+$/)
  const padded = trailing && trailing[0].length % 2 === 1 ? `${safe}\\` : safe
  return `**${padded}**`
}

/**
 * @param {PromptNode} node
 * @param {number} level list nesting level
 * @param {boolean} markUnfilled
 * @returns {string}
 */
function renderListItem(node, level, markUnfilled) {
  const pad = '  '.repeat(level)
  const [first = '', ...rest] = splitLines(node.label)
  const ai = decidesByAi(node, markUnfilled)
  const label = first || '(未命名)'
  const head = ai
    ? (first ? `${node.answer === true ? first : boldLabel(first)}：${AI_DECIDES}` : AI_DECIDES)
    : (node.answer === true ? label : boldLabel(label))
  const lines = [`${pad}- ${head}`]
  for (const line of rest) lines.push(line ? `${pad}  ${line}` : '')
  for (const child of node.children) {
    if (hasContent(child)) lines.push(renderListItem(child, level + 1, markUnfilled))
  }
  return lines.join('\n')
}

/**
 * Compact outline of the tree passed as AI context.
 * @param {PromptNode[]} nodes
 * @param {number} [depth]
 * @param {{ left: number }} [budget]
 * @returns {string}
 */
export function outlineText(nodes, depth = 0, budget = { left: 4000 }) {
  const lines = []
  for (const node of nodes || []) {
    if (budget.left <= 0) break
    if (!node.enabled) continue
    const line = `${'  '.repeat(depth)}- ${oneLine(node.label)}${node.aiDecides ? `：${AI_DECIDES}` : ''}`
    budget.left -= line.length
    lines.push(line)
    if (node.children.length) lines.push(outlineText(node.children, depth + 1, budget))
  }
  return lines.filter(Boolean).join('\n')
}

/**
 * Assemble the structured prompt without a model call: task line, background,
 * mind-map sections/lists, matrix table, and notes for open items.
 * @param {PromptDoc} doc
 * @param {{ task?: string, background?: string, outputSource?: OutputSource, template?: string }} [options]
 * @returns {string}
 */
export function composeFallback(doc, options = {}) {
  const opts = options && typeof options === 'object' ? options : {}
  const source = opts.outputSource ?? doc.outputSource ?? 'both'
  const includeMap = source === 'map' || source === 'both'
  const includeTable = source === 'table' || source === 'both'
  const notes = []
  const answers = includeMap ? toMarkdown(doc).trim() : ''
  if (includeMap && answers && hasAiDecides(doc)) {
    notes.push(`标注「${AI_DECIDES}」的项，请你按上下文选择贴合上文风格的具体做法（勿回退默认样式），并说明理由。`)
  }
  const table = includeTable ? renderMatrix(doc.matrix) : ''
  if (table && matrixHasGaps(doc.matrix)) {
    notes.push('表格留空的格子，请顺着上文风格补全（勿回退默认模板），并保持同列写法一致。')
  }
  if (answers || table) {
    notes.push('上面的要求如有冲突或不清楚之处，先指出再开始。')
  }
  return fillTemplate(opts.template || DEFAULT_PROMPTS.output, {
    task: String(opts.task ?? '').trim(),
    keyword: doc.title.trim(),
    background: String(opts.background ?? doc.background ?? '').trim(),
    answers,
    table,
    table_header: table ? oneLine(doc.matrix.rowHeader) || '项' : '',
    notes: notes.join('\n'),
  })
}

/**
 * Render the matrix view as a GFM table: row header + columns, one line per row.
 * Unaccepted AI drafts render as empty cells (never 「待确认」). Empty when the
 * matrix has no rows or no columns.
 * @param {import('./model.js').Matrix | null | undefined} matrix
 * @returns {string}
 */
export function renderMatrix(matrix) {
  if (!matrix || !matrix.rows.length || !matrix.columns.length) return ''
  const cell = text => oneLine(text).replace(/(\\*)\|/g, '$1$1\\|') || ' '
  const header = [matrix.rowHeader || '项', ...matrix.columns.map(column => column.label || '(未命名)')]
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...matrix.rows.map(row => `| ${[
      row.label || '(未命名)',
      ...matrix.columns.map(column => cellValue(row, column.id)),
    ].map(cell).join(' | ')} |`),
  ].join('\n')
}

/** @param {import('./model.js').Matrix} matrix */
function matrixHasGaps(matrix) {
  return matrix.rows.some(row => matrix.columns.some(column => !cellValue(row, column.id).trim()))
}
