/**
 * Pure mind-map layout, geometry, marquee intersection, popover placement, and
 * outline detection helpers.
 */
import { looksLikeOutline } from '@mindmap-prompt/core/map-exchange.js'
import { countNodes } from '@mindmap-prompt/core/model.js'
import { ROOT_ID } from './constants.js'
import { L } from './i18n.js'

export { looksLikeOutline }

const BRANCH_COLORS = ['#5B6BFF', '#12A57E', '#E67E22', '#8E5CF6', '#E14B82', '#0EA5E9', '#C89412', '#64748B']
const H_GAP = 78
const V_GAP = 14
const PAD = 44

/** `.mmp-stage-inner`'s top offset inside `.mmp-stage` (styles.css). */
export const STAGE_TOP = 24

export function clampZoom(z) {
  return Math.max(0.4, Math.min(1.6, Math.round(z * 100) / 100))
}

export function answerText(node) {
  return node.aiDecides ? L('交给 AI 决定', 'Let AI decide') : ''
}

/** Return ids of layout boxes intersecting a normalized world-space marquee rectangle. */
export function boxesInRect(boxes, rect) {
  if (!rect) return []
  const minX = Math.min(rect.x1, rect.x2)
  const maxX = Math.max(rect.x1, rect.x2)
  const minY = Math.min(rect.y1, rect.y2)
  const maxY = Math.max(rect.y1, rect.y2)
  return boxes
    .filter(box => box.x < maxX && box.x + box.w > minX && box.y < maxY && box.y + box.h > minY)
    .map(box => box.id)
}

/** Rough rendered width of text (CJK ≈ 1em, latin ≈ 0.58em). */
function textWidth(text, size) {
  let width = 0
  for (const ch of String(text)) width += /[\u2e80-\u9fff\uff00-\uffef\u3000-\u303f]/.test(ch) ? size : size * 0.58
  return width
}

/** Estimate box dimensions before DOM measurement. */
function measure(label, node, showInput) {
  const root = !node
  const answer = node && !showInput ? answerText(node) : ''
  const text = `${label || L('未命名', 'Untitled')}${answer ? `${L('：', ': ')}${answer}` : ''}`
  const widths = text.split('\n').map(line => textWidth(line, root ? 16 : 13))
  if (node && !node.enabled) widths[widths.length - 1] += 46
  const padding = root ? 36 : 29
  const minW = showInput ? 220 : root ? 120 : node.children.length ? 72 : 128
  const longest = widths.reduce((max, width) => Math.max(max, width), 0)
  const w = Math.max(minW, Math.min(root ? 280 : 320, Math.ceil(longest + padding + 10)))
  const lines = widths.reduce((sum, width) => sum + Math.max(1, Math.ceil(width / (w - padding))), 0)
  const h = (root ? 22 : 16) + lines * (root ? 22 : 18)
  return { w, h }
}

/**
 * Pure layout (exported for tests). Box heights start from a text estimate
 * and are refined by `heights` once measured in the DOM.
 * @param {string} rootLabel
 * @param {any[]} nodes
 * @param {Map<string, number>} [heights]
 * @param {string | null} [editingId] Node showing the inline editor.
 */
export function layoutMap(rootLabel, nodes, heights, editingId) {
  const boxes = []
  const edges = []
  const sizeOf = (node, root) => {
    const size = measure(node.label, root ? null : node, !root && node.id === editingId)
    return { w: size.w, h: heights?.get(node.id) ?? size.h }
  }
  const span = new Map()
  const visible = node => node.collapsed ? [] : node.children
  const measureTree = (node, kids, root) => {
    const size = sizeOf(node, root)
    const childSpans = kids.map(child => measureTree(child, visible(child), false))
    const childrenH = childSpans.reduce((a, b) => a + b, 0) + Math.max(0, kids.length - 1) * V_GAP
    const total = Math.max(size.h, childrenH)
    span.set(root ? ROOT_ID : node.id, { size, childrenH, total })
    return total
  }
  const rootNode = { id: ROOT_ID, label: rootLabel, children: nodes, collapsed: false }
  measureTree(rootNode, nodes, true)
  const place = (node, kids, x, top, depth, color, parent) => {
    const { size, childrenH, total } = span.get(depth === 0 ? ROOT_ID : node.id)
    const y = top + (total - size.h) / 2
    const box = {
      id: depth === 0 ? ROOT_ID : node.id,
      node: depth === 0 ? null : node,
      x, y, w: size.w, h: size.h, depth, color,
      hiddenCount: node.collapsed ? countNodes(node.children) : 0,
    }
    boxes.push(box)
    if (parent) edges.push({ from: parent, to: box, color })
    let childTop = top + (total - childrenH) / 2
    kids.forEach((child, index) => {
      const childColor = depth === 0 ? BRANCH_COLORS[index % BRANCH_COLORS.length] : color
      const childSpan = span.get(child.id).total
      place(child, visible(child), x + size.w + H_GAP, childTop, depth + 1, childColor, box)
      childTop += childSpan + V_GAP
    })
  }
  place(rootNode, nodes, PAD, PAD, 0, 'var(--mmp-brand)', null)
  const width = Math.max(...boxes.map(b => b.x + b.w)) + PAD + 88
  const height = Math.max(...boxes.map(b => b.y + b.h)) + PAD + 60
  return { boxes, edges, width, height }
}

export function pickPosition(selected, boxes, zoom, { popW, popH, canvasW }) {
  const left = selected.x * zoom
  const top = STAGE_TOP + selected.y * zoom
  const right = left + selected.w * zoom
  const below = { left, top: top + selected.h * zoom + 10 }
  if (!popW || !popH) return below

  const overlapsColumn = (spot, box) => spot.left < (box.x + box.w) * zoom && spot.left + popW > box.x * zoom
  const coversNode = spot => boxes.some(box => overlapsColumn(spot, box) &&
    spot.top < STAGE_TOP + (box.y + box.h) * zoom &&
    spot.top + popH > STAGE_TOP + box.y * zoom,
  )
  const spots = [
    below,
    { left, top: top - popH - 10 },
    { left: right + 18, top },
    { left: left - popW - 14, top },
  ]
  const clear = spots.find(spot => spot.left >= 8 && spot.top >= 8 &&
    Math.max(right, spot.left + popW) - Math.min(left, spot.left) <= Math.max(canvasW - 28, popW + 20) && !coversNode(spot))
  if (clear) return clear

  // Prefer staying closely aligned below the selected node rather than drifting far away.
  return { left: Math.max(8, left), top: below.top }
}
