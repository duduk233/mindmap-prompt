/**
 * Shared HTML escaping and embedded `data-*` JSON attribute extraction for map & matrix exchange.
 */

/** @param {unknown} text */
export function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** @param {unknown} text */
export function unescapeHtmlAttr(text) {
  return String(text || '')
    .replace(/&quot;|&#34;|&#x22;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&')
}

/**
 * Extract and JSON-parse an HTML `attr="..."` or `attr='...'` payload safely.
 * Returns `null` when absent or malformed.
 * @param {string} html
 * @param {string} attr
 * @returns {any | null}
 */
export function extractHtmlJsonAttr(html, attr) {
  if (typeof html !== 'string' || !html) return null
  const escaped = attr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = html.match(new RegExp(`${escaped}=(?:"([^"]+)"|'([^']+)')`))
  if (!match) return null
  try {
    return JSON.parse(unescapeHtmlAttr(match[1] ?? match[2]))
  } catch {
    return null
  }
}
