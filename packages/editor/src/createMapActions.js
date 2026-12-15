/**
 * Mind-map node commands, outline import, and AI suggestion streaming.
 */
import {
  collectSelectedBranches, insertMapOutline, parseClipboardOutline,
} from '@mindmap-prompt/core/map-exchange.js'
import {
  countNodes, createNode, duplicateNode, findNode, insertAnswer, insertNodes,
  moveNode, removeNode, setAllCollapsed, suggestionToNode, unfoldAncestors, updateNode,
} from '@mindmap-prompt/core/model.js'
import { outlineText } from '@mindmap-prompt/core/render.js'
import { htmlListToTree, outlineHtmlText } from './clipboard.js'
import { ROOT_ID } from './constants.js'
import { L, getLocale } from './i18n.js'
import { getDocEntry, redo, undo } from './store.js'

export function createMapActions({
  sessionId,
  docRef,
  draft,
  update,
  runStream,
  busy,
  flash,
  setSelectedId,
  editRequest,
  setEditRequest,
}) {
  const ai = async (targetId, requestedMode) => {
    const d = docRef.current
    const effectiveKeyword = d.title.trim()
    if (!effectiveKeyword && !targetId) {
      flash(L('先在左侧输入关键词，或点下方分词填入', 'Enter a topic on the left or click a word chip below'), 'error')
      return
    }
    const hit = targetId ? findNode(d.nodes, targetId) : undefined
    if (targetId && !hit) return
    const node = hit?.node
    const mode = requestedMode === 'children' && node?.answer ? 'concretize' : requestedMode
    const request = {
      mode,
      background: d.background,
      keyword: effectiveKeyword,
      path: hit ? hit.path.map(p => p.label) : [],
      label: node?.label || '',
      question: node?.question || '',
      value: node?.answer && mode === 'concretize' ? node.label : '',
      existing: mode === 'values'
        ? (node?.options || [])
        : (node ? node.children : d.nodes).map(c => c.label),
      siblings: hit ? hit.siblings.filter(s => s.id !== targetId).map(s => s.label) : [],
      outline: outlineText(d.nodes, 0, undefined, getLocale()),
    }
    if (!targetId) {
      update(current => current.draftSeen === draft ? current : ({ ...current, draftSeen: draft }), '', { history: false })
    }
    const verb = {
      children: targetId ? L('往下问', 'Expand') : L('展开', 'Expand'),
      values: L('换候选', 'Options'),
      concretize: L('细化参数', 'Drill down'),
    }[mode]
    const targetName = node?.label || effectiveKeyword
    const title = L(`${verb}「${targetName}」`, `${verb} "${targetName}"`)
    const refs = new Map()
    let seenValues = 0
    const done = await runStream(
      targetId || ROOT_ID,
      mode,
      title,
      'suggest',
      request,
      (event, runId) => {
        if (event.type === 'value') {
          const replaceExisting = seenValues === 0
          seenValues += 1
          update(current => {
            const target = findNode(current.nodes, targetId)?.node
            if (!target) return current
            const options = replaceExisting ? [event.value] : [...target.options, event.value]
            return updateNode(current, targetId, { options })
          }, `ai:${runId}`)
          return
        }
        const created = suggestionToNode(event.node)
        refs.set(event.node.ref, created.id)
        const parent = event.node.parentRef ? refs.get(event.node.parentRef) : targetId || null
        update(current => (parent && !findNode(current.nodes, parent)) || (event.node.parentRef && !parent)
          ? current
          : insertNodes(current, parent ?? null, [created]), `ai:${runId}`)
      },
    )
    if (done && mode !== 'values') {
      flash(L(`AI 加了 ${done.count} 项：选中节点后可直接点候选或按 Tab 填写`, `Added ${done.count} items: select a node to pick options or press Tab to add`))
    }
  }

  const reveal = id => {
    if (!id) return
    update(d => unfoldAncestors(d, id))
    setSelectedId(id)
  }

  const enableOrInsertAnswer = (id, label, toggle) => {
    const node = findNode(docRef.current.nodes, id)?.node
    if (!node || !node.enabled) return
    const trimmed = String(label || '').trim()
    if (!trimmed) return
    const active = node.children.find(child => child.enabled && child.label.trim() === trimmed)
    if (active) {
      if (!toggle) return
      if (active.children.length || active.question || active.options.length) {
        reveal(active.id)
        flash(L('此节点下已有补充内容，已为你定位', 'This node already has sub-items; jumped to it'))
      } else {
        update(d => removeNode(d, active.id))
      }
      return
    }
    const disabled = node.children.find(child => !child.enabled && child.label.trim() === trimmed)
    if (disabled) {
      update(d => updateNode(d, disabled.id, { enabled: true }))
      return
    }
    update(d => insertAnswer(d, id, createNode({ label: toggle ? label : trimmed, answer: true })))
  }

  const flashUndoableDelete = (total, restoreId) => {
    const deletedRev = getDocEntry(sessionId).revision
    flash(L(`已删除 ${total} 个节点`, `Deleted ${total} ${total === 1 ? 'node' : 'nodes'}`), 'info', () => {
      if (getDocEntry(sessionId).revision !== deletedRev) return false
      undo(sessionId)
      if (restoreId) reveal(restoreId)
      return true
    })
  }

  const ctl = {
    busy,
    editRequest,
    clearEditRequest: () => setEditRequest(null),
    setTitle: title => update(d => d.title === title ? d : { ...d, title }, 'title'),
    patch: (id, patch, tag) => update(d => updateNode(d, id, patch), tag),
    toggleAiDecides: id => update(d => {
      const node = findNode(d.nodes, id)?.node
      return node ? updateNode(d, id, { aiDecides: node.aiDecides ? undefined : true }) : d
    }),
    setOutputSource: outputSource => update(d => ({ ...d, outputSource })),
    toggleAnswer: (id, label) => enableOrInsertAnswer(id, label, true),
    addAnswer: (id, label) => enableOrInsertAnswer(id, label, false),
    move: (id, parentId, index) => {
      update(d => moveNode(d, id, parentId, index))
      setSelectedId(id)
    },
    duplicate: id => {
      let createdId = null
      update(d => {
        const res = duplicateNode(d, id)
        createdId = res.copyId
        return res.doc
      })
      if (createdId) setSelectedId(createdId)
    },
    setAllCollapsed: collapsed => update(d => setAllCollapsed(d, collapsed)),
    reveal,
    commitTopic: (insert, id) => {
      let inserted = false
      update(d => {
        const next = insert(d)
        inserted = next !== d
        return next
      })
      if (inserted) setSelectedId(id)
    },
    importOutline: (source, parentId, format, html) => {
      let branches
      try {
        branches = parseClipboardOutline(source, {
          format,
          html,
          htmlListToTree,
          htmlToText: outlineHtmlText,
          locale: getLocale(),
        })
      } catch (error) {
        flash(error.message, 'error')
        return false
      }
      let focusId
      update(d => {
        const next = insertMapOutline(d, parentId, branches)
        if (next === d) return d
        focusId = next.title === d.title ? branches[0].id : ROOT_ID
        return !d.nodes.length && !d.matrix ? { ...next, draftSeen: draft } : next
      })
      if (!focusId) {
        flash(L('目标节点已不存在，请重新选择位置', 'Target node no longer exists; select another node'), 'error')
        return false
      }
      setEditRequest(null)
      setSelectedId(focusId)
      const n = countNodes(branches)
      flash(L(`已导入 ${n} 个节点`, `Imported ${n} ${n === 1 ? 'node' : 'nodes'}`))
      return true
    },
    remove: id => {
      const hit = findNode(docRef.current.nodes, id)
      if (!hit) return
      update(d => removeNode(d, id))
      setSelectedId(current => current === id ? null : current)
      flashUndoableDelete(1 + countNodes(hit.node.children), id)
    },
    removeMany: ids => {
      const branches = collectSelectedBranches(docRef.current.nodes, ids)
      if (!branches.length) return
      const idSet = new Set(branches.map(b => b.id))
      const total = countNodes(branches)
      update(d => {
        let next = d
        for (const id of idSet) next = removeNode(next, id)
        return next
      })
      setSelectedId(current => (current && !findNode(docRef.current.nodes, current)) ? null : current)
      flashUndoableDelete(total, null)
    },
    ai,
    undo: () => undo(sessionId),
    redo: () => redo(sessionId),
  }

  return { ai, ctl }
}
