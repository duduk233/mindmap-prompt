import { fromMarkdown } from 'mdast-util-from-markdown'
import { escapeHtml, extractHtmlJsonAttr } from './html.js'
import { isEnglish } from './i18n.js'
import { AI_DECIDES, countNodes, createNode, findNode, insertNodes, oneLine } from './model.js'

export const MAX_OUTLINE_SIZE = 256 * 1024
const MAX_NODES = 1000
const MAX_DEPTH = 64

export function isSimpleMindMapJson(source) {
  return /^\s*\{/.test(source || '') && /"simpleMindMap"\s*:/.test(source || '')
}

export function looksLikeOutline(text, html = '') {
  return /data-mmp=|<ul\b|<ol\b/i.test(html)
    || isSimpleMindMapJson(text)
    || (/\S[^\r\n]*\r?\n[ \t]+[^\s]/.test(text) && !/^[ \t]*(?:```|~~~)/m.test(text))
    || /^[ \t]*[•◦▪▫●○■□][ \t]+\S/m.test(text)
    || /^#{1,6}[ \t]+\S.*\r?\n(?:\s*\r?\n)*[ \t]*(?:#{2,6}|[-+*]|\d+[.)])[ \t]+\S/m.test(text)
}

/** Escape a node's literal text for lossless Markdown mind-map export/import round-trips. */
function escapeMarkdownLabel(text) {
  return oneLine(text)
    .replace(/[\\`*_[\]<>#&~]/g, '\\$&')
    .replace(/^[-+](?=\s|$)|^-{2,}$/, '\\$&')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
}

function createNodeGuard() {
  let count = 0
  return depth => {
    if (depth > MAX_DEPTH) throw new Error(`导图层级超过 ${MAX_DEPTH} 层`)
    if (++count > MAX_NODES) throw new Error(`一次最多导入 ${MAX_NODES} 个节点`)
  }
}

/**
 * Parse internal lossless `data-mmp` clipboard payload or nested HTML `<ul>/<ol>/<li>`
 * (e.g. from Feishu, Notion, ProcessOn, Word) into PromptNode[].
 * Returns `null` if the HTML does not carry an internal payload or a nested list.
 */
export function parseMapHtml(html, htmlListToTree) {
  if (!html || typeof html !== 'string') return null
  if (html.length > MAX_OUTLINE_SIZE * 2) return null

  const payload = extractHtmlJsonAttr(html, 'data-mmp')
  if (payload?.mmp === 1 && Array.isArray(payload.nodes) && payload.nodes.length) {
    const visit = createNodeGuard()
    const revive = (node, depth) => {
      if (!node || typeof node !== 'object' || Array.isArray(node)) return null
      visit(depth)
      const children = []
      if (Array.isArray(node.children)) {
        for (const child of node.children) {
          const revived = revive(child, depth + 1)
          if (!revived) return null
          children.push(revived)
        }
      }
      return createNode({
        label: node.label,
        question: node.question,
        options: node.options,
        enabled: node.enabled,
        collapsed: node.collapsed,
        answer: node.answer,
        aiDecides: node.aiDecides,
        children,
      })
    }
    const out = []
    for (const n of payload.nodes) {
      const revived = revive(n, 1)
      if (!revived) return null
      out.push(revived)
    }
    return out
  }

  if (typeof htmlListToTree === 'function' && /<(?:ul|ol)\b/i.test(html)) {
    const rawTree = htmlListToTree(html)
    if (Array.isArray(rawTree) && rawTree.length) {
      const visit = createNodeGuard()
      const build = (item, depth) => {
        visit(depth)
        return createNode({
          label: oneLine(item.label),
          children: (item.children || []).map(child => build(child, depth + 1)),
        })
      }
      return rawTree.map(item => build(item, 1))
    }
  }
  return null
}

/** Clipboard text can be an Xmind outline, bullet list, CommonMark, or SimpleMindMap JSON. */
export function parseMapOutline(input, htmlToText = s => s, format = 'clipboard', locale) {
  const en = isEnglish(locale)
  if (input.length > MAX_OUTLINE_SIZE || new TextEncoder().encode(input).length > MAX_OUTLINE_SIZE) {
    throw new Error(en ? 'Outline is too large (256 KB limit)' : '导图内容过大（上限 256 KB）')
  }
  const source = input.replace(/^\uFEFF/, '').trimEnd()
  if (!source.trim()) throw new Error(en ? 'Paste an outline or choose a file first' : '请先粘贴导图大纲或选择文件')

  const makeEntry = () => {
    const visit = createNodeGuard()
    return (text, depth) => {
      visit(depth)
      return { label: oneLine(text), children: [] }
    }
  }

  const branches = isSimpleMindMapJson(source)
    ? readSimpleMindMap(source, makeEntry(), typeof htmlToText === 'function' ? htmlToText : s => s, locale)
    : readOutline(source, makeEntry, format)
  if (!branches.length) throw new Error(en ? 'No importable outline nodes found' : '没有找到可导入的导图节点')
  return branches.map(node => createNode(node))
}

/**
 * Unified outline import entry: prefers internal `data-mmp` or HTML lists when
 * pasting rich clipboard data, falling back to plain-text / Markdown / SimpleMindMap JSON.
 */
export function parseClipboardOutline(source, { format = 'clipboard', html = '', htmlListToTree, htmlToText, locale } = {}) {
  const fromHtml = !isSimpleMindMapJson(source) && format !== 'markdown' && html
    ? parseMapHtml(html, htmlListToTree)
    : null
  return fromHtml ?? parseMapOutline(source, htmlToText, format, locale)
}

function readSimpleMindMap(source, entry, htmlToText, locale) {
  const en = isEnglish(locale)
  let payload
  try { payload = JSON.parse(source) } catch { throw new Error(en ? 'SimpleMindMap data is incomplete' : '思绪节点数据不完整') }
  const branches = Array.isArray(payload?.data) ? payload.data : [payload?.data]
  if (payload?.simpleMindMap !== true) throw new Error(en ? 'Unrecognized SimpleMindMap data' : '无法识别思绪节点数据')
  const readNode = (node, depth) => {
    if (typeof node?.data?.text !== 'string' || (node.children !== undefined && !Array.isArray(node.children))) {
      throw new Error(en ? 'Invalid SimpleMindMap node format' : '思绪节点格式不正确')
    }
    const { text, richText, expand } = node.data
    const out = entry(richText === true ? htmlToText(text) : text, depth)
    out.collapsed = expand === false
    out.children = (node.children ?? []).map(child => readNode(child, depth + 1))
    return out
  }
  return branches.map(node => readNode(node, 1))
}

function readOutline(source, makeEntry, format) {
  // Markmap saves display settings in YAML at the start of the Markdown file.
  const text = source.replace(/^---[ \t]*\r?\n(?:[^\r\n]*\r?\n)*?---[ \t]*(?:\r?\n|$)/, '')
  const blocks = fromMarkdown(text).children
  const plainBlocks = blocks.every(block => block.type === 'paragraph' || block.type === 'code')
  const clipboard = format === 'clipboard' && text === source && /[\r\n]/.test(text)
    && !/^[ \t]*(```|~~~)/m.test(text)
  // Xmind's plain-text clipboard uses one topic per line and tabs for ancestry.
  // Unicode bullets (•, ◦, ▪) are also an outline even when Markdown syntax is present.
  if (clipboard && /^[ \t]*[•◦▪▫●○■□][ \t]+\S/m.test(text)) return readIndentedOutline(text, makeEntry())
  if (clipboard && plainBlocks) return readIndentedOutline(text, makeEntry())
  if (clipboard && /^\t+\S/m.test(text)) {
    // Tabs plus Markdown markers can be either a real Markdown document with
    // tab-indented lists, or an Xmind outline whose topic text starts with
    // "#", "-" or "1.". Keep whichever reading preserves more topics; fall
    // back to Markdown if the line-based probe hits depth/node caps.
    const markdown = readMarkdownOutline(blocks, makeEntry())
    try {
      const indented = readIndentedOutline(text, makeEntry())
      return countNodes(indented) > countNodes(markdown) ? indented : markdown
    } catch {
      return markdown
    }
  }
  return readMarkdownOutline(blocks, makeEntry())
}

/** One topic per line; leading tabs/spaces and Unicode bullets carry ancestry. */
function readIndentedOutline(text, entry) {
  const roots = []
  const parents = []
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line.trim()) continue
    const indent = line.match(/^[ \t]*/)[0].replace(/\t/g, '    ').length
    const cleaned = line.trim().replace(/^[•◦▪▫●○■□][ \t]+/, '')
    if (!cleaned) continue
    while (parents.length && parents.at(-1).indent >= indent) parents.pop()
    const node = entry(cleaned, parents.length + 1)
    const siblings = parents.at(-1)?.node.children ?? roots
    siblings.push(node)
    parents.push({ indent, node })
  }
  return roots
}

/** CommonMark headings and nested lists. */
function readMarkdownOutline(blocks, entry) {
  const roots = []
  const headings = []
  const appendList = (list, siblings, depth) => {
    for (const item of list.children) {
      const [first, ...rest] = item.children
      const hasTitle = first?.type === 'paragraph'
      const node = entry(hasTitle ? inlineText(first) : '', depth)
      siblings.push(node)
      for (const block of hasTitle ? rest : item.children) appendBlock(block, node.children, depth + 1)
    }
  }
  const appendBlock = (block, siblings, depth) => {
    if (block.type === 'list') appendList(block, siblings, depth)
    else if (block.type === 'paragraph' || block.type === 'code') {
      const text = inlineText(block)
      if (text.trim()) siblings.push(entry(text, depth))
    }
  }
  for (const block of blocks) {
    if (block.type === 'heading') {
      while (headings.length && headings.at(-1).level >= block.depth) headings.pop()
      const siblings = headings.at(-1)?.node.children ?? roots
      const node = entry(inlineText(block), headings.length + 1)
      siblings.push(node)
      headings.push({ level: block.depth, node })
    } else {
      appendBlock(block, headings.at(-1)?.node.children ?? roots, headings.length + 1)
    }
  }
  return roots
}

function inlineText(node) {
  if (node.type === 'break') return '\n'
  if (node.type === 'html') return ''
  return node.alt ?? node.value ?? node.children?.map(inlineText).join('') ?? ''
}

/** Insert a branch without replacing an existing title, map, or matrix. */
export function insertMapOutline(doc, parentId, branches) {
  if (!branches.length || (parentId && !findNode(doc.nodes, parentId))) return doc
  const [root] = branches
  if (!parentId && !doc.title.trim() && !doc.nodes.length && !doc.matrix
    && branches.length === 1 && root.label && root.children.length && !root.collapsed) {
    return { ...doc, title: root.label, nodes: root.children }
  }
  return insertNodes(doc, parentId, branches)
}

function topicText(node) {
  const label = oneLine(node.label)
  return [label, node.aiDecides ? AI_DECIDES : ''].filter(Boolean).join('：') || '未命名'
}

/**
 * Collect selected top-level branches in tree order without duplicating
 * descendants when both an ancestor and its child are in `selectedIds`.
 * @param {import('./model.js').PromptNode[]} nodes
 * @param {Set<string> | Iterable<string>} selectedIds
 * @returns {import('./model.js').PromptNode[]}
 */
export function collectSelectedBranches(nodes, selectedIds) {
  const picked = selectedIds instanceof Set ? selectedIds : new Set(selectedIds)
  if (!picked.size) return []
  const out = []
  const walk = list => {
    for (const node of list || []) {
      if (picked.has(node.id)) out.push(node)
      else if (node.children?.length) walk(node.children)
    }
  }
  walk(nodes)
  return out
}

/**
 * Export Tab-indented plain text (native clipboard format for Xmind, MindNode, Mubu).
 * Accepts a whole doc (`target` omitted), a single branch node, or an array of branches.
 */
export function mapOutlineTabs(doc, target) {
  const lines = []
  const write = (nodes, depth) => {
    for (const node of nodes) {
      lines.push(`${'\t'.repeat(depth)}${topicText(node)}`)
      write(node.children || [], depth + 1)
    }
  }
  if (Array.isArray(target) && target.length) {
    write(target, 0)
  } else if (target && !Array.isArray(target)) {
    write([target], 0)
  } else {
    lines.push(doc.title.trim() || '思维导图')
    write(doc.nodes || [], 1)
  }
  return lines.join('\n')
}

/**
 * Export nested HTML `<ul><li>` list (for Feishu, Notion, Word, Google Docs)
 * with an embedded lossless `data-mmp` payload for internal copy/paste.
 * Whole-doc export preserves `doc.title` as the root topic in both HTML and
 * `data-mmp`, matching Tabs, Markdown, and SimpleMindMap exports.
 * Also supports exporting an array of selected branches.
 */
export function mapOutlineHtml(doc, target) {
  const pack = node => ({
    label: node.label,
    ...node.question ? { question: node.question } : {},
    ...node.options?.length ? { options: node.options } : {},
    ...node.enabled === false ? { enabled: false } : {},
    ...node.collapsed ? { collapsed: true } : {},
    ...node.answer ? { answer: true } : {},
    ...node.aiDecides ? { aiDecides: true } : {},
    ...node.children?.length ? { children: node.children.map(pack) } : {},
  })
  const roots = Array.isArray(target) && target.length
    ? target
    : target && !Array.isArray(target)
      ? [target]
      : [{ label: doc.title.trim() || '思维导图', children: doc.nodes || [] }]
  const payload = JSON.stringify({ mmp: 1, nodes: roots.map(pack) })
  const renderItems = nodes => nodes.map(node => {
    const kids = node.children?.length ? `<ul>${renderItems(node.children)}</ul>` : ''
    return `<li>${escapeHtml(topicText(node))}${kids}</li>`
  }).join('')
  return `<ul data-mmp="${escapeHtml(payload)}">${renderItems(roots)}</ul>`
}

/** Export the whole tree or the selected branch without filtering unfinished nodes. */
export function mapOutlineMarkdown(doc, branch) {
  const label = branch ? topicText(branch) : doc.title.trim() || '思维导图'
  const lines = [`# ${escapeMarkdownLabel(label)}`]
  const children = branch?.children ?? doc.nodes
  if (children.length) lines.push('')
  const write = (nodes, depth) => {
    for (const node of nodes) {
      lines.push(`${'  '.repeat(depth)}- ${escapeMarkdownLabel(topicText(node))}`)
      write(node.children, depth + 1)
    }
  }
  write(children, 0)
  return `${lines.join('\n')}\n`
}

/** Write the text/plain JSON expected by SimpleMindMap's Paste Node action. */
export function mapOutlineSimpleMindMap(doc, branch) {
  const writeNode = node => ({
    data: { text: topicText(node), expand: !node.collapsed, richText: false },
    children: node.children.map(writeNode),
  })
  const root = branch ?? { label: doc.title.trim() || '思维导图', children: doc.nodes }
  return JSON.stringify({ simpleMindMap: true, data: [writeNode(root)] })
}
