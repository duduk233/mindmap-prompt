/**
 * Browser clipboard helpers, selection reader, and HTML outline/table parsers.
 */
import { L } from './i18n.js'

export function copyFromBrowser(text) {
  return navigator.clipboard.writeText(text)
}

/**
 * Copy both plain text and HTML formats when ClipboardItem is supported,
 * falling back to `fallbackCopyText(plain)`.
 * @param {string} plain
 * @param {string} html
 * @param {(text: string) => Promise<void>} [fallbackCopyText]
 */
export async function copyRichText(plain, html, fallbackCopyText = copyFromBrowser) {
  if (typeof ClipboardItem === 'function' && typeof navigator?.clipboard?.write === 'function') {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([plain], { type: 'text/plain' }),
          'text/html': new Blob([html], { type: 'text/html' }),
        }),
      ])
      return
    } catch {
      // Fall back to plain text copy when rich ClipboardItem is blocked by the WebView.
    }
  }
  await fallbackCopyText(plain)
}

/** Run an async clipboard copy and flash uniform success or error feedback. */
export async function copyWithFlash(fn, okMessage, flash) {
  try {
    await fn()
    flash?.(okMessage)
    return true
  } catch {
    flash?.(L('无法写入剪贴板', 'Failed to copy to clipboard'), 'error')
    return false
  }
}

function readControlSelection(el, maxLength) {
  if (!el || (el.tagName !== 'TEXTAREA' && el.tagName !== 'INPUT')) return ''
  const start = el.selectionStart
  const end = el.selectionEnd
  if (typeof start !== 'number' || typeof end !== 'number' || start === end) return ''
  return String(el.value || '').slice(start, end).replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

/**
 * Read currently highlighted text from focused inputs, nearby editable controls
 * (when `anchor` is supplied), or DOM selection ranges.
 * @param {{ anchor?: HTMLElement | null, maxLength?: number }} [options]
 */
export function readTextSelection({ anchor, maxLength = 100 } = {}) {
  try {
    if (typeof document === 'undefined') return ''
    const fromActive = readControlSelection(document.activeElement, maxLength)
    if (fromActive) return fromActive
    const selection = typeof window !== 'undefined' ? window.getSelection?.() : null
    if (!anchor) {
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return ''
      return selection.toString().replace(/\s+/g, ' ').trim().slice(0, maxLength)
    }
    let scope = anchor.parentElement
    let editable = null
    for (let depth = 0; scope && depth < 8 && !editable; depth++, scope = scope.parentElement) {
      const field = scope.querySelector?.('textarea, input[type="text"], input:not([type])')
      const fromField = readControlSelection(field, maxLength)
      if (fromField) return fromField
      editable = scope.querySelector?.('[contenteditable="true"]') ?? null
      if (editable) break
    }
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return ''
    const range = selection.getRangeAt(0)
    if (editable && !editable.contains(range.commonAncestorContainer)) return ''
    if (!editable && anchor.contains(range.commonAncestorContainer)) return ''
    return selection.toString().replace(/\s+/g, ' ').trim().slice(0, maxLength)
  } catch {
    return ''
  }
}

function parseCleanHtml(html) {
  if (!html || typeof html !== 'string' || typeof document === 'undefined') return null
  const template = document.createElement('template')
  template.innerHTML = html
  for (const element of template.content.querySelectorAll('script, style, template, title, noscript')) element.remove()
  return template.content
}

export function outlineHtmlText(html) {
  const content = parseCleanHtml(html)
  if (!content) return ''
  for (const element of content.querySelectorAll('br')) element.replaceWith('\n')
  for (const element of content.querySelectorAll('p, div, li')) element.append('\n')
  return content.textContent || ''
}

export function htmlListToTree(html) {
  const content = parseCleanHtml(html)
  if (!content) return null
  const readList = listEl => {
    const out = []
    for (const child of listEl.children) {
      if (child.tagName !== 'LI') continue
      const clone = child.cloneNode(true)
      const nested = []
      // Xmind and word processors may wrap the child list in <p>/<div>/<span>,
      // so detach every top-level descendant list before reading the topic text.
      const lists = [...clone.querySelectorAll('ul, ol')]
        .filter(list => !list.parentElement?.closest('ul, ol'))
      for (const sub of lists) {
        nested.push(...readList(sub))
        sub.remove()
      }
      const label = (clone.textContent || '').replace(/\s+/g, ' ').trim()
      if (label || nested.length) out.push({ label: label || '未命名', children: nested })
    }
    return out
  }
  const topLists = [...content.querySelectorAll('ul, ol')].filter(el => !el.parentElement?.closest('ul, ol'))
  if (!topLists.length) return null
  const result = topLists.flatMap(readList)
  return result.length ? result : null
}

/**
 * Extract the first HTML `<table>` from clipboard HTML (Excel, Numbers, Feishu,
 * Notion, Google Docs) into a rectangular string grid.
 * @param {string} html
 * @returns {{ hasHeader: boolean, rows: string[][] } | null}
 */
export function htmlTableToGrid(html) {
  const content = parseCleanHtml(html)
  const table = content?.querySelector('table')
  if (!table) return null
  const trs = [...table.querySelectorAll('tr')].filter(tr => tr.closest('table') === table)
  if (!trs.length) return null
  const rows = []
  let firstRowHasTh = false
  for (const tr of trs) {
    const cells = [...tr.children].filter(el => el.tagName === 'TD' || el.tagName === 'TH')
    if (!cells.length) continue
    if (rows.length === 0 && cells.some(c => c.tagName === 'TH')) firstRowHasTh = true
    rows.push(cells.map(cell => {
      const clone = cell.cloneNode(true)
      for (const br of clone.querySelectorAll('br')) br.replaceWith('\n')
      for (const block of clone.querySelectorAll('p, div, li, h1, h2, h3, h4, h5, h6')) {
        if (block.nextSibling) block.append('\n')
      }
      return (clone.textContent || '').replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
    }))
  }
  if (!rows.length) return null
  const hasHeader = !!table.querySelector('thead') || firstRowHasTh
  return { hasHeader, rows }
}
