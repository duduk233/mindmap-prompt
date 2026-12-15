/**
 * Pure text & composer-draft helpers shared across the editor and auto-archive:
 * delivered-prompt detection, composer diffing, keyword segmentation, and
 * background composition.
 */
import { isEnglish } from './i18n.js'

export const MAX_DRAFT_BG = 3000

const STOP = new Set([
  '的', '了', '和', '与', '把', '让', '给', '我', '你', '他', '她', '它',
  '在', '是', '要', '就', '也', '都', '更', '很', '最', '太', '超',
  '非常', '比较', '特别', '十分', '稍微', '有点', '一点', '一些', '更加',
  '一个', '一下', '这个', '那个', '帮我', '请', '能', '会', '得', '地',
  '吗', '呢', '吧', '啊', '个', '做', '用', '对', '将', '为', '从', '到',
  '一篇', '一款', '一种', '一份', '改得', '变得', '弄得', '做得', '搞得', '显得',
])

const DEGREE_PREFIX = /^[更很最太]/
const SINGLE_HAN = /^\p{Script=Han}$/u
const DOUBLE_HAN = /^\p{Script=Han}{2}$/u
const STRUCTURAL_LINE = /^(?:#{1,6}\s|\|[\s\-:|]+\|$)/

/** @type {Intl.Segmenter | null | undefined} */
let cachedSegmenter

function getSegmenter() {
  if (cachedSegmenter !== undefined) return cachedSegmenter
  try {
    cachedSegmenter = new Intl.Segmenter('zh', { granularity: 'word' })
  } catch {
    cachedSegmenter = null
  }
  return cachedSegmenter
}

/** @param {unknown} text */
export function normalizeText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ')
}

/** @param {unknown} text */
function nonEmptyLines(text) {
  return String(text || '').split('\n').map(line => line.trim()).filter(Boolean)
}

/** Non-empty lines excluding pure Markdown headings and GFM table separators. */
function substantiveLines(text) {
  return nonEmptyLines(text).filter(line => !STRUCTURAL_LINE.test(line))
}

/**
 * Single unified heuristic for whether `draft` in the composer is still the
 * prompt previously delivered by this editor (exact match, light in-place edits,
 * or appended extra instructions). Pure Markdown headings and table separator
 * lines are ignored when computing line overlap.
 * @param {string | undefined} draft
 * @param {string | undefined} [delivered]
 * @returns {boolean}
 */
export function isDeliveredDraft(draft, delivered) {
  const d = normalizeText(draft)
  const sent = normalizeText(delivered)
  if (!d || !sent) return false
  if (d === sent) return true
  if (sent.length >= 24 && d.startsWith(sent)) return true
  const sentLines = substantiveLines(delivered)
  const nowLines = new Set(substantiveLines(draft))
  if (sentLines.length >= 2) {
    if (sentLines.filter(line => nowLines.has(line)).length / sentLines.length >= 0.55) return true
  } else if (sentLines.length === 1 && sentLines[0].length >= 4 && nowLines.has(sentLines[0])) {
    return true
  }
  return false
}

/**
 * The composer text as a fresh user intent: whitespace collapsed, and empty
 * when it is still the prompt this editor delivered.
 * @param {string | undefined} draft
 * @param {string | undefined} [delivered]
 * @returns {string}
 */
export function cleanDraft(draft, delivered) {
  const text = normalizeText(draft)
  if (!text) return ''
  if (delivered && isDeliveredDraft(draft, delivered)) return ''
  return text
}

/**
 * Update the keyword when the composer text changed from `before` to `after`
 * before the map has nodes: a keyword taken from the old text is swapped for
 * the single newly added word (可爱 → 好看), or cleared when ambiguous.
 * Returns `undefined` when the current keyword should be kept.
 * @param {string} title
 * @param {string | undefined} before
 * @param {string | undefined} after
 * @returns {string | undefined}
 */
export function followDraft(title, before, after) {
  const keyword = String(title || '').trim()
  if (!keyword) return undefined
  const old = segmentWords(before || '')
  const next = segmentWords(after || '')
  if (!old.includes(keyword) || next.includes(keyword)) return undefined
  const added = next.filter(word => !old.includes(word))
  return added.length === 1 ? added[0] : ''
}

/**
 * Word-like segments of the draft for quick keyword chips (no model call).
 * Uses a module-cached `Intl.Segmenter` and filters stop/degree words *after*
 * segmentation so legitimate words (e.g. 更新, 太阳, 最佳, 变更, 超级) stay
 * intact, while recovering degree-prefixed adjectives like 更好+看 → 好看 and
 * joining single Han runs (酷/炫 → 酷炫).
 * @param {string} text
 * @returns {string[]}
 */
export function segmentWords(text) {
  const source = String(text || '').slice(0, 400)
  if (!source.trim()) return []
  const segmenter = getSegmenter()
  let words = []
  if (segmenter) {
    const parts = [...segmenter.segment(source)]
    let run = ''
    const flush = () => {
      if (run.length >= 2) words.push(run)
      run = ''
    }
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i]
      const word = part.segment.trim()
      if (part.isWordLike && DOUBLE_HAN.test(word) && DEGREE_PREFIX.test(word)) {
        const nextPart = parts[i + 1]
        const nextWord = nextPart?.segment.trim() || ''
        if (nextPart?.isWordLike && SINGLE_HAN.test(nextWord) && !STOP.has(nextWord)) {
          flush()
          words.push(word.slice(1) + nextWord)
          i += 1
          continue
        }
      }
      if (part.isWordLike && SINGLE_HAN.test(word) && !STOP.has(word)) {
        run += word
        continue
      }
      flush()
      if (part.isWordLike) words.push(word)
    }
    flush()
  } else {
    words = source.split(/[\s，。、,.!?！？；;：:"“”'‘’()（）]+/)
  }
  return [...new Set(words.filter(w => w.length >= 2 && !STOP.has(w)))].slice(0, 24)
}

/**
 * Parse 「想要的列」 text into distinct column names.
 * @param {string | undefined} text
 * @returns {string[]}
 */
export function splitColumns(text) {
  return [...new Set(String(text || '').split(/[、，,；;/\n]+/).map(part => part.trim()).filter(Boolean))].slice(0, 12)
}

/**
 * Automatic session background line (session title + workspace folder name).
 * @param {{ title?: string, workspace?: string }} context
 * @param {unknown} [locale]
 * @returns {string}
 */
export function sessionBackground(context = {}, locale) {
  const en = isEnglish(locale)
  const sep = en ? ': ' : '：'
  const parts = []
  if (context.title) {
    const title = String(context.title).trim().replace(/[。.！!？?；;，,、]+$/, '')
    parts.push(`${en ? 'Session' : '会话'}${sep}${title}`)
  }
  if (context.workspace) {
    const folder = context.workspace.split(/[\\/]/).filter(Boolean).pop() || context.workspace
    parts.push(`${en ? 'Project' : '项目'}${sep}${folder}`)
  }
  return parts.join(en ? '; ' : '；')
}

const draftLabel = locale => (isEnglish(locale) ? 'Task' : '想做的事')
const firstPromptLabel = locale => (isEnglish(locale) ? 'First prompt' : '第一段提示词')

function appendBackgroundLine(notes, text, label, locale) {
  const base = String(notes || '').trim()
  const clean = String(text || '').trim()
  if (!clean) return base
  const sep = isEnglish(locale) ? ': ' : '：'
  const tagged = `${label}${sep}${clean.slice(0, MAX_DRAFT_BG)}`
  if (!base) return tagged
  if (base.includes(tagged)) return base
  return `${base}\n${tagged}`
}

function removeBackgroundLine(notes, text, label, locale) {
  const base = String(notes || '')
  const trimmed = String(text || '').trim().slice(0, MAX_DRAFT_BG)
  if (!trimmed) return base
  const sep = isEnglish(locale) ? ': ' : '：'
  const tagged = `${label}${sep}${trimmed}`
  if (base.trim() === tagged) return ''
  const idx = base.indexOf(tagged)
  if (idx < 0) return base
  const before = base.slice(0, idx).replace(/\n+$/, '')
  const after = base.slice(idx + tagged.length).replace(/^\n+/, '')
  return [before, after].filter(Boolean).join('\n')
}

/**
 * Background sent to AI side calls: notes + current task text.
 * @param {string} notes
 * @param {string} draft
 * @param {unknown} [locale]
 * @returns {string}
 */
export function joinBackground(notes, draft, locale) {
  return appendBackgroundLine(notes, draft, draftLabel(locale), locale)
}

/**
 * Remove the appended `想做的事：<draft>` line from editable background text
 * when the user unchecks 「带上输入框」.
 * @param {string} notes
 * @param {string} draft
 * @param {unknown} [locale]
 * @returns {string}
 */
export function removeBackgroundDraft(notes, draft, locale) {
  return removeBackgroundLine(notes, draft, draftLabel(locale), locale)
}

/**
 * Render a saved template's structure and guiding questions as editable
 * Background text. Keeps node labels/questions and matrix axes, omitting
 * answers and options (templates are already answer-free).
 * @param {any} template
 * @param {unknown} [locale]
 * @returns {string}
 */
export function templateBackgroundText(template, locale) {
  if (!template || typeof template !== 'object') return ''
  const en = isEnglish(locale)
  const lines = []
  const visit = (nodes, depth) => {
    for (const node of Array.isArray(nodes) ? nodes : []) {
      if (!node || typeof node !== 'object') continue
      const label = normalizeText(node.label)
      const question = normalizeText(node.question)
      if (!label && !question) continue
      const sep = en ? ': ' : '：'
      lines.push(`${'  '.repeat(depth)}- ${label}${question ? `${sep}${question}` : ''}`)
      visit(node.children, depth + 1)
    }
  }
  visit(template.nodes, 0)
  const matrix = template.matrix
  if (matrix && typeof matrix === 'object') {
    const rows = (Array.isArray(matrix.rows) ? matrix.rows : []).map(row => normalizeText(row?.label)).filter(Boolean)
    const cols = (Array.isArray(matrix.columns) ? matrix.columns : []).map(col => {
      const label = normalizeText(col?.label)
      const question = normalizeText(col?.question)
      if (!label && !question) return ''
      return question ? `${label || question}${en ? ' (' : '（'}${question}${en ? ')' : '）'}` : label
    }).filter(Boolean)
    if (rows.length) lines.push(`${en ? 'Rows' : '行'}${en ? ': ' : '：'}${rows.join(en ? ', ' : '、')}`)
    if (cols.length) lines.push(`${en ? 'Columns' : '列'}${en ? ': ' : '：'}${cols.join(en ? '; ' : '；')}`)
  }
  const title = normalizeText(template.title) || (en ? 'Untitled' : '未命名')
  if (!lines.length && !title) return ''
  return [`${en ? 'Template' : '结合模板'}${en ? ': ' : '：'}${title}`, ...lines].join('\n')
}

/**
 * Append a template block to editable background text once (no-op if the same
 * template block is already present).
 * @param {string} notes
 * @param {any} template
 * @param {unknown} [locale]
 * @returns {string}
 */
export function joinBackgroundTemplate(notes, template, locale) {
  const base = String(notes || '').trim()
  const block = templateBackgroundText(template, locale)
  if (!block) return base
  if (base.includes(block)) return base
  return base ? `${base}\n${block}` : block
}

/**
 * Append the session's first prompt paragraph to editable background text
 * when 「带上第一段提示词」 is enabled (actual text, no placeholder token).
 * @param {string} notes
 * @param {string} firstPrompt
 * @param {unknown} [locale]
 * @returns {string}
 */
export function joinBackgroundFirstPrompt(notes, firstPrompt, locale) {
  return appendBackgroundLine(notes, firstPrompt, firstPromptLabel(locale), locale)
}

/**
 * Remove the appended first-prompt line when 「带上第一段提示词」 is unchecked.
 * @param {string} notes
 * @param {string} firstPrompt
 * @param {unknown} [locale]
 * @returns {string}
 */
export function removeBackgroundFirstPrompt(notes, firstPrompt, locale) {
  return removeBackgroundLine(notes, firstPrompt, firstPromptLabel(locale), locale)
}
