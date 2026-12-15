/**
 * History and saved-template actions for `Editor`.
 */
import { createDoc, hasMatrixStructure, newId, toTemplate } from '@mindmap-prompt/core/model.js'
import { call } from './api.js'
import { L } from './i18n.js'

function syncViewForDoc(loadedDoc, setView) {
  const hasMap = loadedDoc.nodes.length > 0
  const hasMatrix = hasMatrixStructure(loadedDoc.matrix)
  if (hasMatrix && !hasMap) setView('grid')
  else if (hasMap && !hasMatrix) setView('map')
}

export function useLibraryActions({
  docRef,
  draft,
  ownWords,
  update,
  setView,
  setSelectedId,
  setHistory,
  clearPolishState,
  flash,
}) {
  const saveTemplateDirect = async tpl => {
    try {
      await call('save-template', { template: tpl })
      flash(L(`已将「${tpl.title}」存入模板库`, `Saved "${tpl.title}" to templates`))
    } catch (error) {
      flash(L(`保存模板失败：${error.message}`, `Failed to save template: ${error.message}`), 'error')
    }
  }

  const saveCurrentAsTemplate = () => {
    const d = docRef.current
    if (!d.nodes.length && !hasMatrixStructure(d.matrix)) return
    const tpl = toTemplate(d, {
      id: newId('tpl-'),
      title: d.title.trim() || ownWords.split('\n')[0]?.trim().slice(0, 32) || L('未命名模板', 'Untitled template'),
    })
    saveTemplateDirect(tpl)
  }

  const loadHistory = item => {
    if (!item?.doc) return
    clearPolishState()
    const restored = createDoc(item.doc)
    update(() => ({ ...restored, step: 'map', draftSeen: draft }))
    setSelectedId(null)
    syncViewForDoc(restored, setView)
    flash(L(`已载入历史「${item.title}」`, `Loaded history "${item.title}"`))
  }

  const pinHistoryAsTemplate = item => {
    if (!item?.doc) return
    const base = createDoc(item.doc)
    const tpl = toTemplate(base, {
      id: newId('tpl-'),
      title: item.title || base.title || L('未命名模板', 'Untitled template'),
    })
    saveTemplateDirect(tpl)
  }

  const removeHistory = item => {
    call('delete-history', { id: item.id }).then(
      () => setHistory(list => list.filter(x => x.id !== item.id)),
      error => flash(error.message, 'error'),
    )
  }

  const applyTemplate = tpl => {
    clearPolishState()
    const loaded = createDoc(tpl)
    update(d => {
      const { pendingSend: _, composedEdited: __, ...rest } = d
      return {
        ...rest,
        title: d.title.trim() || tpl.title,
        nodes: loaded.nodes.length ? loaded.nodes : d.nodes,
        matrix: loaded.matrix ?? d.matrix,
        step: 'map',
        composed: '',
        draftSeen: draft,
      }
    })
    setSelectedId(null)
    syncViewForDoc(loaded, setView)
    flash(L(`已套用模板「${tpl.title}」`, `Applied template "${tpl.title}"`))
  }

  return {
    saveCurrentAsTemplate,
    loadHistory,
    pinHistoryAsTemplate,
    removeHistory,
    applyTemplate,
  }
}
