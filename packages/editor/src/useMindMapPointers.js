/**
 * Pointer interactions for MindMap: node drag-reparenting/reordering, marquee
 * multi-selection, middle/Option+drag canvas panning, and cursor-anchored zoom.
 */
import { useEffect, useRef, useState } from './react.js'
import { findNode } from '@mindmap-prompt/core/model.js'
import { ROOT_ID } from './constants.js'
import { STAGE_TOP, boxesInRect, clampZoom } from './mindmapLayout.js'

function isDescendant(nodes, ancestorId, targetId) {
  const hit = findNode(nodes, ancestorId)
  if (!hit) return false
  return !!findNode(hit.node.children, targetId)
}

export function useMindMapPointers({
  canvasRef,
  zoom,
  setZoom,
  boxes,
  doc,
  editingId,
  effectiveSelected,
  applySelection,
  setMenu,
  flushActiveEdit,
  focusCanvas,
  ctl,
}) {
  const [drag, setDrag] = useState(null) // { id, label, x, y, targetId, mode }
  const [marquee, setMarquee] = useState(null) // { x1, y1, x2, y2 }
  const [panning, setPanning] = useState(false)
  const dragRef = useRef(null)
  const marqueeRef = useRef(null)
  const panRef = useRef(null)
  const suppressClickRef = useRef(false)

  // Clear uncaptured pointer state if released outside the canvas before dragging started.
  useEffect(() => {
    const clearPendingPointer = () => {
      if (dragRef.current && !dragRef.current.moved) dragRef.current = null
      if (marqueeRef.current && !marqueeRef.current.moved) marqueeRef.current = null
      if (panRef.current && !panRef.current.moved) panRef.current = null
    }
    window.addEventListener('pointerup', clearPendingPointer)
    window.addEventListener('pointercancel', clearPendingPointer)
    return () => {
      window.removeEventListener('pointerup', clearPendingPointer)
      window.removeEventListener('pointercancel', clearPendingPointer)
    }
  }, [])

  // Cursor-anchored smooth wheel / trackpad pinch zoom.
  useEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const onWheel = event => {
      if (!(event.ctrlKey || event.metaKey)) return
      event.preventDefault()
      const rect = el.getBoundingClientRect?.()
      const delta = Math.max(-80, Math.min(80, event.deltaY))
      const factor = Math.exp(-delta * 0.0025)
      setZoom(prev => {
        const next = clampZoom(prev * factor)
        if (rect && next !== prev) {
          const offsetX = event.clientX - rect.left
          const offsetY = event.clientY - rect.top
          const worldX = (el.scrollLeft + offsetX) / prev
          const worldY = (el.scrollTop + offsetY - STAGE_TOP) / prev
          queueMicrotask(() => {
            el.scrollLeft = Math.max(0, worldX * next - offsetX)
            el.scrollTop = Math.max(0, worldY * next + STAGE_TOP - offsetY)
          })
        }
        return next
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [canvasRef, setZoom])

  const worldCoords = event => {
    const el = canvasRef.current
    const rect = el.getBoundingClientRect()
    return {
      rect,
      wx: (el.scrollLeft + event.clientX - rect.left) / zoom,
      wy: (el.scrollTop + event.clientY - rect.top - STAGE_TOP) / zoom,
    }
  }

  const releaseCapture = pointerId => {
    if (pointerId !== undefined && canvasRef.current?.hasPointerCapture?.(pointerId)) {
      try { canvasRef.current.releasePointerCapture(pointerId) } catch { /* ignore */ }
    }
  }

  // Blank canvas: left-drag starts marquee box selection; Option+drag or middle-drag pans canvas.
  const onPointerDown = event => {
    if (event.target.closest?.('.mmp-topic, .mmp-pick, .mmp-starter, .mmp-zoom, .mmp-ctx-menu, .mmp-sel-bar, button, input, textarea')) return
    const el = canvasRef.current
    const rect = el.getBoundingClientRect()
    if (event.clientX - rect.left >= el.clientWidth || event.clientY - rect.top >= el.clientHeight) return
    if (event.button === 1 || (event.button === 0 && event.altKey)) {
      if (event.button === 1) event.preventDefault()
      panRef.current = { x: event.clientX, y: event.clientY, left: el.scrollLeft, top: el.scrollTop, moved: false, pointerId: event.pointerId }
      return
    }
    if (event.button !== 0) return
    const { wx, wy } = worldCoords(event)
    marqueeRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      x1: wx,
      y1: wy,
      additive: event.shiftKey || event.metaKey || event.ctrlKey,
      baseIds: new Set(effectiveSelected),
      moved: false,
      pointerId: event.pointerId,
    }
  }

  const onPointerMove = event => {
    if (dragRef.current) {
      const d = dragRef.current
      if (!d.moved) {
        if (Math.hypot(event.clientX - d.startX, event.clientY - d.startY) < 6) return
        d.moved = true
        try { canvasRef.current?.setPointerCapture?.(d.pointerId) } catch { /* ignore */ }
      }
      const { rect, wx, wy } = worldCoords(event)
      let hitBox = null
      let mode = null
      for (const box of boxes) {
        if (box.id === d.id) continue
        if (box.id !== ROOT_ID && isDescendant(doc.nodes, d.id, box.id)) continue
        if (wx >= box.x - 10 && wx <= box.x + box.w + 10 && wy >= box.y - 6 && wy <= box.y + box.h + 6) {
          hitBox = box
          if (box.id === ROOT_ID) mode = 'child'
          else if (wy < box.y + box.h * 0.25) mode = 'before'
          else if (wy > box.y + box.h * 0.75) mode = 'after'
          else mode = 'child'
          break
        }
      }
      d.targetId = hitBox?.id ?? null
      d.mode = mode
      setDrag({
        id: d.id,
        label: d.label,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        targetId: d.targetId,
        mode: d.mode,
      })
      return
    }
    if (marqueeRef.current) {
      const m = marqueeRef.current
      if (!m.moved) {
        if (Math.hypot(event.clientX - m.startX, event.clientY - m.startY) < 4) return
        m.moved = true
        setMenu(null)
        flushActiveEdit()
        try { canvasRef.current?.setPointerCapture?.(m.pointerId) } catch { /* ignore */ }
      }
      const { wx, wy } = worldCoords(event)
      const rect = { x1: m.x1, y1: m.y1, x2: wx, y2: wy }
      setMarquee(rect)
      const hits = boxesInRect(boxes, rect)
      const next = m.additive ? new Set([...m.baseIds, ...hits]) : new Set(hits)
      applySelection(next)
      return
    }
    const pan = panRef.current
    if (!pan) return
    const dx = event.clientX - pan.x
    const dy = event.clientY - pan.y
    if (!pan.moved) {
      if (Math.abs(dx) + Math.abs(dy) <= 3) return
      pan.moved = true
      setPanning(true)
      try { canvasRef.current?.setPointerCapture?.(pan.pointerId) } catch { /* ignore */ }
    }
    canvasRef.current.scrollLeft = pan.left - dx
    canvasRef.current.scrollTop = pan.top - dy
  }

  const onPointerEnd = cancelled => event => {
    if (dragRef.current) {
      const d = dragRef.current
      dragRef.current = null
      if (d.moved) {
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 0)
      }
      releaseCapture(d.pointerId)
      if (!cancelled && d.moved && d.targetId) {
        if (d.mode === 'child') {
          ctl.move(d.id, d.targetId === ROOT_ID ? null : d.targetId)
        } else {
          const hit = findNode(doc.nodes, d.targetId)
          if (hit) {
            const parentId = hit.path.at(-1)?.id ?? null
            const srcHit = findNode(doc.nodes, d.id)
            const sameParent = (srcHit?.path.at(-1)?.id ?? null) === parentId
            let targetIndex = d.mode === 'before' ? hit.index : hit.index + 1
            if (sameParent && srcHit.index < targetIndex) targetIndex -= 1
            ctl.move(d.id, parentId, Math.max(0, targetIndex))
          }
        }
      }
      setDrag(null)
      return
    }
    if (marqueeRef.current) {
      const m = marqueeRef.current
      marqueeRef.current = null
      releaseCapture(m.pointerId)
      setMarquee(null)
      if (!cancelled) {
        if (m.moved) {
          suppressClickRef.current = true
          setTimeout(() => { suppressClickRef.current = false }, 0)
        } else if (!m.additive) {
          flushActiveEdit()
          setMenu(null)
          applySelection(new Set())
        }
        focusCanvas()
      }
      return
    }
    const pan = panRef.current
    panRef.current = null
    setPanning(false)
    releaseCapture(event?.pointerId)
    if (!cancelled && pan && !pan.moved) {
      flushActiveEdit()
      setMenu(null)
      applySelection(new Set())
      focusCanvas()
    }
  }

  const startNodeDrag = (box, event) => {
    if (event.button !== 0 || box.depth === 0 || editingId || event.metaKey || event.ctrlKey || event.shiftKey) return
    if (event.target.closest?.('button, input, textarea')) return
    dragRef.current = {
      id: box.id,
      label: box.node.label || '未命名',
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      targetId: null,
      mode: null,
      pointerId: event.pointerId,
    }
  }

  return {
    drag,
    marquee,
    panning,
    suppressClickRef,
    onPointerDown,
    onPointerMove,
    onPointerUp: onPointerEnd(false),
    onPointerCancel: onPointerEnd(true),
    startNodeDrag,
  }
}
