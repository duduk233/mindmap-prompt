/**
 * XMind-style mind map: central keyword topic on the left, branches growing
 * right with curved SVG connectors, on-node quick handles, pointer-captured
 * drag-and-drop reparenting/reordering, and cursor-anchored zoom/pan.
 */
import { collectSelectedBranches, looksLikeOutline, mapOutlineHtml, mapOutlineTabs } from '@mindmap-prompt/core/map-exchange.js'
import { createNode, findNode, insertAnswer, insertNodes, insertSiblingAfter, isAnswered, nextOpen } from '@mindmap-prompt/core/model.js'
import { CandidateBar } from './CandidateBar.jsx'
import { MindMapContextMenu, MindMapSelectionBar, MindMapZoomDock } from './MindMapOverlays.jsx'
import { Topic } from './MindMapTopic.jsx'
import { copyRichText, copyWithFlash } from './clipboard.js'
import { ROOT_ID } from './constants.js'
import { useT } from './i18n.js'
import { STAGE_TOP, clampZoom, layoutMap, pickPosition } from './mindmapLayout.js'
import { h, useEffect, useLayoutEffect, useMemo, useRef, useState } from './react.js'
import { isComposingEvent, isEditableTarget } from './uiPrimitives.js'
import { useMindMapPointers } from './useMindMapPointers.js'

function insertDraft(doc, draft, node = draft.node) {
  if (draft.sibling) return insertSiblingAfter(doc, draft.targetId, node)
  if (node.answer && draft.targetId) return insertAnswer(doc, draft.targetId, node)
  if (draft.targetId && !findNode(doc.nodes, draft.targetId)) return doc
  return insertNodes(doc, draft.targetId, [node])
}

function hasAnyExpandedBranch(nodes) {
  return nodes.some(n => (n.children.length && !n.collapsed) || hasAnyExpandedBranch(n.children))
}

function writeClipboard(event, doc, branch) {
  event.clipboardData.setData('text/plain', mapOutlineTabs(doc, branch))
  event.clipboardData.setData('text/html', mapOutlineHtml(doc, branch))
  event.preventDefault()
}

export function MindMap({ doc, ctl, selectedId, onSelect, starter, copyText, flash }) {
  const t = useT()
  const rootTitle = doc.title.trim()
  const rootLabel = rootTitle || t('输入关键词', 'Enter topic')
  const [editingId, setEditingId] = useState(() => !doc.title.trim() && !doc.nodes.length ? ROOT_ID : null)
  const [draft, setDraft] = useState(null)
  const [editingQuestionId, setEditingQuestionId] = useState(null)
  const [selectedIds, setSelectedIds] = useState(() => selectedId ? new Set([selectedId]) : new Set())
  const lastPushedSelectedRef = useRef(selectedId)
  const showStarter = !!starter && !draft
  const [menu, setMenu] = useState(null)
  const commitEditRef = useRef(null)

  const nodes = useMemo(() => (draft ? insertDraft(doc, draft).nodes : doc.nodes), [doc, draft])

  const effectiveSelected = useMemo(() => {
    if (editingId) return new Set([editingId])
    if (selectedIds.size > 0) return selectedIds
    if (selectedId) return new Set([selectedId])
    return new Set()
  }, [editingId, selectedIds, selectedId])

  const activeId = editingId ?? (effectiveSelected.size === 1 ? [...effectiveSelected][0] : selectedId)
  const multiSelected = effectiveSelected.size > 1 && !editingId
  const [heights, setHeights] = useState(() => new Map())
  const { boxes, edges, width, height } = useMemo(
    () => layoutMap(rootLabel, nodes, heights, editingId),
    [rootLabel, nodes, heights, editingId],
  )
  const byId = useMemo(() => new Map(boxes.map(box => [box.id, box])), [boxes])
  const byIdRef = useRef(byId)
  byIdRef.current = byId

  const applySelection = nextSet => {
    const clean = new Set(nextSet)
    const nextSingle = clean.size === 1 ? [...clean][0] : null
    lastPushedSelectedRef.current = nextSingle
    setSelectedIds(clean)
    if (nextSingle !== selectedId) onSelect(nextSingle)
  }

  useEffect(() => {
    if (selectedId === lastPushedSelectedRef.current) return
    lastPushedSelectedRef.current = selectedId
    setSelectedIds(selectedId ? new Set([selectedId]) : new Set())
  }, [selectedId])

  useEffect(() => {
    setSelectedIds(prev => {
      if (!prev.size) return prev
      let changed = false
      const next = new Set()
      for (const id of prev) {
        if (byId.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [byId])

  const [zoom, setZoom] = useState(1)
  const [overlay, setOverlay] = useState({ popW: 0, popH: 0, starterH: 0, canvasW: 0, canvasH: 0 })
  const canvasRef = useRef(null)
  const popRef = useRef(null)
  const starterRef = useRef(null)
  const selected = !multiSelected ? byId.get(activeId) : undefined
  const selectedNode = selected?.node ?? null
  const showPick = !!selectedNode && !editingId && !multiSelected
  const editingQuestion = editingQuestionId !== null && editingQuestionId === selectedId

  const focusCanvas = () => canvasRef.current?.focus({ preventScroll: true })
  const flushActiveEdit = () => { commitEditRef.current?.() }

  const {
    drag, marquee, panning, suppressClickRef,
    onPointerDown, onPointerMove, onPointerUp, onPointerCancel, startNodeDrag,
  } = useMindMapPointers({
    canvasRef, zoom, setZoom, boxes, doc, editingId,
    effectiveSelected, applySelection, setMenu, flushActiveEdit, focusCanvas, ctl,
  })

  const pick = useMemo(
    () => showPick && !drag && selected ? pickPosition(selected, boxes, zoom, overlay) : null,
    [showPick, drag, selected, boxes, zoom, overlay],
  )

  useEffect(() => {
    setEditingQuestionId(id => id === selectedId ? id : null)
  }, [selectedId])

  // Measure rendered topic box heights when the tree or inline edit changes.
  useLayoutEffect(() => {
    const el = canvasRef.current
    if (!el) return undefined
    const syncHeights = () => {
      const currentById = byIdRef.current
      setHeights(prev => {
        let changed = false
        const next = new Map()
        for (const id of prev.keys()) {
          if (currentById.has(id)) next.set(id, prev.get(id))
          else changed = true
        }
        for (const topic of el.querySelectorAll('.mmp-topic[data-id]')) {
          const id = topic.getAttribute('data-id')
          const measured = Math.ceil(topic.offsetHeight)
          const box = currentById.get(id)
          if (box && measured && Math.abs(measured - box.h) > 1) {
            next.set(id, measured)
            changed = true
          }
        }
        return changed ? next : prev
      })
    }
    syncHeights()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(syncHeights)
    for (const topic of el.querySelectorAll('.mmp-topic[data-id]')) observer.observe(topic)
    return () => observer.disconnect()
  }, [rootLabel, nodes, editingId])

  // Track popover & starter sizes so stage bounds never clip floating panels.
  useLayoutEffect(() => {
    const canvas = canvasRef.current
    const measureOverlays = () => {
      const popW = popRef.current?.offsetWidth ?? 0
      const popH = popRef.current?.offsetHeight ?? 0
      const starterH = starterRef.current?.offsetHeight ?? 0
      const canvasW = canvas?.clientWidth ?? 0
      const canvasH = canvas?.clientHeight ?? 0
      setOverlay(prev => (prev.popW === popW && prev.popH === popH && prev.starterH === starterH && prev.canvasW === canvasW && prev.canvasH === canvasH)
        ? prev
        : { popW, popH, starterH, canvasW, canvasH })
    }
    measureOverlays()
    if (typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(measureOverlays)
    if (canvas) observer.observe(canvas)
    if (popRef.current) observer.observe(popRef.current)
    if (starterRef.current) observer.observe(starterRef.current)
    return () => observer.disconnect()
  }, [activeId, showPick, showStarter, editingQuestion, drag])

  useEffect(() => {
    if (ctl.editRequest !== ROOT_ID) return
    setDraft(null)
    setEditingId(ROOT_ID)
    applySelection(new Set([ROOT_ID]))
    ctl.clearEditRequest()
  }, [ctl.editRequest])

  // Keep the selected node (and its popover) inside the scrollable viewport.
  useLayoutEffect(() => {
    const box = selected
    const el = canvasRef.current
    if (!box || !el || typeof el.scrollTo !== 'function' || drag) return
    const nodeLeft = box.x * zoom
    const nodeTop = STAGE_TOP + box.y * zoom
    const left = Math.min(nodeLeft, pick?.left ?? nodeLeft)
    const top = Math.min(nodeTop, pick?.top ?? nodeTop)
    const right = Math.max((box.x + box.w) * zoom, pick ? pick.left + overlay.popW : 0)
    const bottom = Math.max(nodeTop + box.h * zoom, pick ? pick.top + overlay.popH : 0)
    const margin = 16
    const bottomReserve = 62
    const scrollLeft = Math.min(Math.max(el.scrollLeft, right + margin - el.clientWidth), Math.max(0, left - margin))
    const scrollTop = Math.min(Math.max(el.scrollTop, bottom + bottomReserve - el.clientHeight), Math.max(0, top - margin))
    if (scrollLeft !== el.scrollLeft || scrollTop !== el.scrollTop) {
      el.scrollTo({ left: scrollLeft, top: scrollTop, behavior: editingId ? 'instant' : 'smooth' })
    }
  }, [selected, editingId, zoom, pick, overlay, drag])

  const isDimensionNode = node => !!(node && !node.answer && (node.question?.trim() || node.options?.length > 0))

  const startEdit = id => {
    flushActiveEdit()
    setMenu(null)
    setEditingQuestionId(null)
    applySelection(new Set([id]))
    setEditingId(id)
  }

  const startInsert = (targetId, sibling = false) => {
    flushActiveEdit()
    setMenu(null)
    setEditingQuestionId(null)
    let answer = false
    if (sibling && targetId) {
      const hit = findNode(doc.nodes, targetId)
      answer = !!(hit?.node.answer || isDimensionNode(hit?.path.at(-1)))
    } else if (!sibling && targetId) {
      answer = isDimensionNode(findNode(doc.nodes, targetId)?.node)
    }
    const node = createNode({ answer })
    setDraft({ targetId, sibling, node })
    setEditingId(node.id)
  }

  const finishEdit = (value, refocus) => {
    if (value !== undefined) {
      if (draft && value) {
        const node = { ...draft.node, label: value }
        ctl.commitTopic(current => insertDraft(current, draft, node), node.id)
      } else if (editingId === ROOT_ID) {
        ctl.setTitle(value)
      } else if (!draft && byId.has(editingId)) {
        ctl.patch(editingId, { label: value })
      }
    }
    setDraft(null)
    setEditingId(null)
    if (refocus) focusCanvas()
  }

  const openMenuAt = (id, clientX, clientY) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return
    flushActiveEdit()
    const rawX = Math.max(8, clientX - rect.left)
    const rawY = Math.max(8, clientY - rect.top)
    const keepMulti = effectiveSelected.size > 1 && effectiveSelected.has(id)
    if (!keepMulti) applySelection(new Set([id]))
    setMenu({ id, rawX, rawY, x: rawX, y: rawY, multi: keepMulti })
  }

  const resolveCopyTarget = () => {
    if (effectiveSelected.has(ROOT_ID) || !effectiveSelected.size) {
      return { target: undefined, toast: t(`已复制「${rootTitle || '思维导图'}」`, `Copied "${rootTitle || 'Mind Map'}"`) }
    }
    const branches = collectSelectedBranches(doc.nodes, effectiveSelected)
    if (!branches.length) return { target: undefined, toast: t(`已复制「${rootTitle || '思维导图'}」`, `Copied "${rootTitle || 'Mind Map'}"`) }
    if (branches.length === 1) return { target: branches[0], toast: t(`已复制「${branches[0].label || '未命名'}」`, `Copied "${branches[0].label || 'Untitled'}"`) }
    return { target: branches, toast: t(`已复制 ${branches.length} 个节点（可 ⌘V 粘贴）`, `Copied ${branches.length} nodes (⌘V to paste)`) }
  }

  const copySelection = () => {
    if (!doc.title.trim() && !doc.nodes.length) return
    const { target, toast } = resolveCopyTarget()
    return copyWithFlash(
      () => copyRichText(mapOutlineTabs(doc, target), mapOutlineHtml(doc, target), copyText),
      toast,
      flash,
    )
  }

  const deleteSelection = idsOverride => {
    const nonRoot = (idsOverride ?? [...effectiveSelected]).filter(id => id !== ROOT_ID)
    if (!nonRoot.length) return
    if (nonRoot.length === 1) {
      const id = nonRoot[0]
      const parent = edges.find(e => e.to.id === id)?.from.id
      ctl.remove(id)
      applySelection(parent ? new Set([parent]) : new Set())
    } else {
      ctl.removeMany?.(nonRoot)
      applySelection(new Set())
    }
    focusCanvas()
  }

  useEffect(() => {
    if (selectedId === ROOT_ID && !doc.nodes.length && !editingId) focusCanvas()
  }, [])

  const navigate = key => {
    const box = selectedId ? byId.get(selectedId) : undefined
    if (!box) { applySelection(new Set([ROOT_ID])); return }
    if (key === 'ArrowLeft') {
      const edge = edges.find(e => e.to.id === box.id)
      if (edge) applySelection(new Set([edge.from.id]))
      return
    }
    if (key === 'ArrowRight') {
      const node = box.node
      if (node?.collapsed) { ctl.patch(node.id, { collapsed: false }); return }
      const first = edges.find(e => e.from.id === box.id)
      if (first) applySelection(new Set([first.to.id]))
      return
    }
    const parentId = edges.find(x => x.to.id === box.id)?.from.id
    const siblings = edges.filter(e => e.from.id === parentId).map(e => e.to)
    const index = siblings.findIndex(s => s.id === box.id)
    const next = siblings[index + (key === 'ArrowDown' ? 1 : -1)]
    if (next) applySelection(new Set([next.id]))
  }

  const onKeyDown = event => {
    if (editingId || isEditableTarget(event.target)) return
    const mod = event.metaKey || event.ctrlKey
    const id = selected?.id
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      applySelection(new Set(boxes.map(b => b.id)))
      return
    }
    if (mod && event.key === 'Enter') {
      event.preventDefault()
      if (multiSelected) return
      const target = selectedNode ? selectedNode.id : null
      if (!ctl.busy.has(target ?? ROOT_ID)) ctl.ai(target, 'children')
      return
    }
    if (mod && event.key === '/' && selectedNode?.children.length) {
      event.preventDefault()
      ctl.patch(selectedNode.id, { collapsed: !selectedNode.collapsed })
      return
    }
    if (mod && event.key.toLowerCase() === 'd' && selectedNode) {
      event.preventDefault()
      ctl.duplicate(selectedNode.id)
      return
    }
    if (mod && (event.key === '=' || event.key === '+')) {
      event.preventDefault()
      setZoom(z => clampZoom(z + 0.1))
      return
    }
    if (mod && event.key === '-') {
      event.preventDefault()
      setZoom(z => clampZoom(z - 0.1))
      return
    }
    if (mod && event.key === '0') {
      event.preventDefault()
      setZoom(1)
      return
    }
    if (mod || event.altKey) return
    if (event.target.closest?.('.mmp-ctx-menu, .mmp-help-pop')) return
    if (event.key === 'Escape') {
      if (menu) {
        event.preventDefault()
        event.stopPropagation()
        setMenu(null)
        focusCanvas()
      } else if (editingQuestion) {
        event.preventDefault()
        event.stopPropagation()
        setEditingQuestionId(null)
        focusCanvas()
      } else if (effectiveSelected.size > 0) {
        event.preventDefault()
        event.stopPropagation()
        applySelection(new Set())
        focusCanvas()
      }
      return
    }
    if (event.target.closest?.('.mmp-starter')) return
    const onButton = event.target.tagName === 'BUTTON'
    if ((event.key === 'Delete' || event.key === 'Backspace') && multiSelected) {
      event.preventDefault()
      deleteSelection()
      return
    }
    if (event.key.startsWith('Arrow')) {
      event.preventDefault()
      navigate(event.key)
      focusCanvas()
      return
    }
    if (event.key === 'Enter' && !onButton) {
      event.preventDefault()
      startInsert(selectedNode ? id : null, !!selectedNode)
      return
    }
    if (!id) return
    const node = selectedNode
    if (node && node.enabled && /^[1-9]$/.test(event.key)) {
      const option = node.options[Number(event.key) - 1]
      if (option) {
        event.preventDefault()
        ctl.toggleAnswer(node.id, option)
      }
      return
    }
    if (event.key === 'Tab') {
      if (event.shiftKey) return
      event.preventDefault()
      startInsert(node ? id : null)
      return
    }
    if (event.key === 'F2' || (event.key === ' ' && !onButton)) {
      event.preventDefault()
      startEdit(id)
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && id !== ROOT_ID) {
      event.preventDefault()
      deleteSelection()
    }
  }

  const fit = () => {
    const el = canvasRef.current
    if (!el) return
    setZoom(clampZoom(Math.min((el.clientWidth - 24) / width, (el.clientHeight - 24) / height, 1)))
    el.scrollTo?.({ left: 0, top: 0 })
  }

  const anyExpanded = useMemo(() => hasAnyExpandedBranch(doc.nodes), [doc.nodes])
  const anyBranches = useMemo(() => doc.nodes.some(n => n.children.length > 0), [doc.nodes])

  const rootBox = byId.get(ROOT_ID)
  const stageW = Math.max(
    width * zoom,
    showStarter && rootBox ? (rootBox.x + rootBox.w + 460) * zoom : 0,
    pick ? pick.left + overlay.popW + 40 : 0,
  )
  const stageH = Math.max(
    STAGE_TOP + height * zoom + 80,
    showStarter && rootBox ? STAGE_TOP + (rootBox.y + overlay.starterH + 140) * zoom : 0,
    pick ? pick.top + overlay.popH + 84 : 0,
  )
  const nextId = selectedNode ? nextOpen(doc.nodes, selected.id) : null
  const menuNode = menu && menu.id !== ROOT_ID ? findNode(doc.nodes, menu.id)?.node ?? null : null
  const nonRootSelected = [...effectiveSelected].filter(id => id !== ROOT_ID)

  return (
    <div
      className="mmp-map"
      onKeyDown={onKeyDown}
      onPaste={event => {
        const text = event.clipboardData.getData('text/plain')
        const html = event.clipboardData.getData('text/html')
        if (editingId) {
          if (editingId !== ROOT_ID || rootTitle || event.target.value?.trim() || doc.nodes.length || doc.matrix || !looksLikeOutline(text, html)) return
          event.preventDefault()
          if (ctl.importOutline(text, null, 'clipboard', html)) {
            setDraft(null)
            setEditingId(null)
            focusCanvas()
          }
          return
        }
        if (isEditableTarget(event.target) || (!text.trim() && !html.trim())) return
        event.preventDefault()
        ctl.importOutline(text, selectedNode?.id ?? null, 'clipboard', html)
      }}
      onCopy={event => {
        if (editingId || isEditableTarget(event.target) || (!doc.title.trim() && !doc.nodes.length)) return
        if (document.getSelection()?.isCollapsed === false) return
        const { target, toast } = resolveCopyTarget()
        writeClipboard(event, doc, target)
        flash?.(toast)
      }}
      onCut={event => {
        if (editingId || isEditableTarget(event.target)) return
        if (document.getSelection()?.isCollapsed === false) return
        if (!nonRootSelected.length) return
        const branches = collectSelectedBranches(doc.nodes, nonRootSelected)
        if (!branches.length) return
        writeClipboard(event, doc, branches.length === 1 ? branches[0] : branches)
        deleteSelection()
      }}
    >
      <div
        ref={canvasRef}
        className={`mmp-canvas${drag ? ' is-dragging' : ''}${marquee ? ' is-marquee' : ''}${panning ? ' is-panning' : ''}`}
        role="tree"
        tabIndex={0}
        aria-activedescendant={selected ? `mmp-topic-${selected.id}` : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        aria-label={t('思维导图。空白处拖拽框选节点，⌘C 复制，单击选中，双击编辑，Tab 添加子节点，Enter 添加同级，右键打开菜单', 'Mind map. Drag blank space to marquee-select, ⌘C to copy, click to select, double-click to edit, Tab to add child, Enter to add sibling, right-click for menu')}
      >
        <div className="mmp-stage" style={{ width: `${stageW}px`, height: `${stageH}px` }}>
          <div className="mmp-stage-inner" style={{ top: `${STAGE_TOP}px`, width: `${width}px`, height: `${height}px`, transform: `scale(${zoom})` }}>
            <svg className="mmp-edges" width={width} height={height} aria-hidden="true">
              {edges.map(edge => {
                const x1 = edge.from.x + edge.from.w
                const y1 = edge.from.y + edge.from.h / 2
                const x2 = edge.to.x
                const y2 = edge.to.y + edge.to.h / 2
                const mid = x1 + (x2 - x1) / 2
                const answered = edge.to.node && (isAnswered(edge.to.node) || edge.to.node.children.length)
                return (
                  <path
                    key={edge.to.id}
                    d={`M${x1} ${y1}C${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`}
                    stroke={edge.color}
                    strokeWidth={edge.from.depth === 0 ? 2.2 : 1.5}
                    strokeLinecap="round"
                    fill="none"
                    opacity={answered ? 0.88 : 0.36}
                  />
                )
              })}
            </svg>
            {boxes.map(box => (
              <Topic
                key={box.id}
                box={box}
                rootTitle={rootTitle}
                ctl={ctl}
                commitEditRef={commitEditRef}
                hideHandles={box.id === ROOT_ID && showStarter}
                selected={effectiveSelected.has(box.id)}
                editing={box.id === editingId}
                dragging={drag?.id === box.id}
                dropMode={drag?.targetId === box.id ? drag.mode : null}
                onPointerDown={event => startNodeDrag(box, event)}
                onContextMenu={event => {
                  if (editingId) return
                  event.preventDefault()
                  event.stopPropagation()
                  openMenuAt(box.id, event.clientX, event.clientY)
                }}
                onSelect={event => {
                  if (suppressClickRef.current) return
                  flushActiveEdit()
                  setMenu(null)
                  if (event?.metaKey || event?.ctrlKey || event?.shiftKey) {
                    const next = new Set(effectiveSelected)
                    if (next.has(box.id)) next.delete(box.id)
                    else next.add(box.id)
                    applySelection(next)
                    focusCanvas()
                    return
                  }
                  if (box.id === ROOT_ID && !doc.title.trim()) startEdit(ROOT_ID)
                  else { focusCanvas(); applySelection(new Set([box.id])) }
                }}
                onEdit={() => startEdit(box.id)}
                onAddChild={() => startInsert(box.depth === 0 ? null : box.id)}
                onFinish={finishEdit}
                onFold={() => {
                  focusCanvas()
                  ctl.patch(box.id, { collapsed: !box.node.collapsed })
                }}
              />
            ))}
            {showStarter && rootBox ? (
              <div
                ref={starterRef}
                className="mmp-starter-anchor"
                style={{ left: `${rootBox.x + rootBox.w + 28}px`, top: `${rootBox.y - 6}px` }}
                onPointerDown={event => event.stopPropagation()}
                onWheel={event => event.stopPropagation()}
              >
                {starter}
              </div>
            ) : null}
          </div>
          {marquee ? (
            <div
              className="mmp-marquee"
              aria-hidden="true"
              style={{
                left: `${Math.min(marquee.x1, marquee.x2) * zoom}px`,
                top: `${STAGE_TOP + Math.min(marquee.y1, marquee.y2) * zoom}px`,
                width: `${Math.abs(marquee.x2 - marquee.x1) * zoom}px`,
                height: `${Math.abs(marquee.y2 - marquee.y1) * zoom}px`,
              }}
            />
          ) : null}
          {pick ? (
            <div
              className="mmp-pick mmp-cand-pop"
              ref={popRef}
              data-mmp-overlay="true"
              style={{
                left: `${pick.left}px`,
                top: `${pick.top}px`,
                '--mmp-pick-width': overlay.canvasW ? `${Math.max(1, overlay.canvasW - 32)}px` : undefined,
              }}
              onKeyDown={event => {
                if (isComposingEvent(event) || event.defaultPrevented || event.key !== 'Escape') return
                event.preventDefault()
                event.stopPropagation()
                if (editingQuestion) setEditingQuestionId(null)
                else applySelection(new Set())
                focusCanvas()
              }}
              onWheel={event => event.stopPropagation()}
            >
              <CandidateBar
                key={selected.id}
                node={selectedNode}
                ctl={ctl}
                editingQuestion={editingQuestion}
                onStartEditQuestion={() => setEditingQuestionId(selected.id)}
                onStopEditQuestion={() => setEditingQuestionId(null)}
                onBlurInput={focusCanvas}
                onMore={event => openMenuAt(selected.id, event.clientX, event.clientY)}
                onNext={nextId ? () => ctl.reveal(nextId) : undefined}
              />
            </div>
          ) : null}
        </div>
      </div>

      {multiSelected && !marquee ? (
        <MindMapSelectionBar
          selectedCount={effectiveSelected.size}
          hasNonRoot={nonRootSelected.length > 0}
          onCopy={copySelection}
          onDelete={() => deleteSelection()}
          onClear={() => { applySelection(new Set()); focusCanvas() }}
        />
      ) : null}

      <MindMapContextMenu
        menu={menu}
        setMenu={setMenu}
        canvasRef={canvasRef}
        menuNode={menuNode}
        selectedCount={effectiveSelected.size}
        nonRootCount={nonRootSelected.length}
        ctl={ctl}
        onStartInsert={startInsert}
        onStartEdit={startEdit}
        onEditQuestion={setEditingQuestionId}
        onCopy={copySelection}
        onDelete={deleteSelection}
        onClearSelection={() => { applySelection(new Set()); focusCanvas() }}
      />

      {drag ? (
        <div className="mmp-drag-ghost" style={{ left: `${drag.x + 12}px`, top: `${drag.y + 12}px` }}>
          {drag.label}
        </div>
      ) : null}

      <MindMapZoomDock
        zoom={zoom}
        setZoom={setZoom}
        onFit={fit}
        anyBranches={anyBranches}
        anyExpanded={anyExpanded}
        onToggleAllCollapsed={() => ctl.setAllCollapsed(anyExpanded)}
      />
    </div>
  )
}
