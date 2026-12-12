/**
 * Floating chrome overlays for `MindMap`: multi-selection toolbar, viewport-clamped
 * context menu, and bottom-right zoom & shortcut reference dock.
 */
import { Icon } from './common.jsx'
import { ROOT_ID } from './constants.js'
import { useT } from './i18n.js'
import { clampZoom } from './mindmapLayout.js'
import { Fragment, h, useEffect, useLayoutEffect, useRef, useState } from './react.js'
import { rovingKeyDown, useDismissableLayer } from './uiPrimitives.js'

const SHORTCUTS_ZH = [
  ['空白处拖动 / ⌘点击', '框选 / 多选节点'],
  ['⌥拖动 / 中键拖动', '平移画布'],
  ['⌘A', '全选节点'],
  ['Tab', '添加子节点'],
  ['Enter', '添加同级 / 保存编辑'],
  ['⇧↩', '节点编辑时换行'],
  ['⌘↩', 'AI 展开 / 往下问'],
  ['1–9', '多选候选答案'],
  ['空格', '编辑节点文字'],
  ['⌘/', '折叠 / 展开分支'],
  ['⌘D', '创建同级副本'],
  ['⌘X / ⌘C / ⌘V', '剪切 / 复制 / 粘贴大纲'],
  ['⌫', '删除节点'],
  ['⌘Z / ⇧⌘Z', '撤销 / 重做'],
  ['⌘+ / ⌘− / ⌘0', '缩放 / 重置画布'],
]

const SHORTCUTS_EN = [
  ['Drag blank / ⌘Click', 'Marquee / multi-select'],
  ['⌥Drag / Middle drag', 'Pan canvas'],
  ['⌘A', 'Select all nodes'],
  ['Tab', 'Add child node'],
  ['Enter', 'Add sibling / commit edit'],
  ['⇧↩', 'New line while editing'],
  ['⌘↩', 'AI expand / drill down'],
  ['1–9', 'Toggle candidate options'],
  ['Space', 'Edit node text'],
  ['⌘/', 'Collapse / expand branch'],
  ['⌘D', 'Duplicate sibling'],
  ['⌘X / ⌘C / ⌘V', 'Cut / copy / paste outline'],
  ['⌫', 'Delete node'],
  ['⌘Z / ⇧⌘Z', 'Undo / redo'],
  ['⌘+ / ⌘− / ⌘0', 'Zoom / reset view'],
]

export function MindMapSelectionBar({ selectedCount, hasNonRoot, onCopy, onDelete, onClear }) {
  const t = useT()
  return (
    <div className="mmp-sel-bar" role="toolbar" aria-label={t('已选节点操作', 'Selected node actions')}>
      <span className="mmp-sel-count">{t(<Fragment>已选 <b>{selectedCount}</b> 个节点</Fragment>, <Fragment><b>{selectedCount}</b> selected</Fragment>)}</span>
      <button type="button" className="mmp-btn mmp-btn-primary mmp-sel-btn" onClick={onCopy} title={t('复制选中节点（⌘C）', 'Copy selected nodes (⌘C)')}>
        <Icon name="copy" size={13} />
        <span>{t('复制', 'Copy')}</span>
        <kbd className="mmp-kbd mmp-btn-kbd">⌘C</kbd>
      </button>
      {hasNonRoot ? (
        <button type="button" className="mmp-btn mmp-btn-soft mmp-sel-btn" onClick={onDelete} title={t('删除选中节点（⌫）', 'Delete selected nodes (⌫)')}>
          <Icon name="trash" size={13} />
          <span>{t('删除', 'Delete')}</span>
        </button>
      ) : null}
      <button
        type="button"
        className="mmp-x"
        title={t('取消多选（Esc）', 'Clear selection (Esc)')}
        aria-label={t('取消多选', 'Clear selection')}
        onClick={onClear}
      >×</button>
    </div>
  )
}

export function MindMapContextMenu({
  menu, setMenu, canvasRef, menuNode, selectedCount, nonRootCount,
  ctl, onStartInsert, onStartEdit, onEditQuestion, onCopy, onDelete, onClearSelection,
}) {
  const t = useT()
  const menuRef = useRef(null)

  useDismissableLayer({
    open: !!menu,
    refs: menuRef,
    onClose: () => setMenu(null),
    returnFocusRef: canvasRef,
  })

  useLayoutEffect(() => {
    if (!menu || !menuRef.current || !canvasRef.current) return
    const canvasRect = canvasRef.current.getBoundingClientRect()
    const menuRect = menuRef.current.getBoundingClientRect()
    const maxX = Math.max(8, canvasRect.width - menuRect.width - 8)
    const maxY = Math.max(8, canvasRect.height - menuRect.height - 8)
    const x = Math.min(Math.max(8, menu.rawX), maxX)
    const y = Math.min(Math.max(8, menu.rawY), maxY)
    if (x !== menu.x || y !== menu.y) {
      setMenu(prev => prev ? { ...prev, x, y } : null)
    }
  }, [menu?.id, menu?.rawX, menu?.rawY])

  useEffect(() => {
    if (menu) menuRef.current?.querySelector('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [menu?.id, menu?.rawX, menu?.rawY])

  if (!menu) return null

  return (
    <div
      ref={menuRef}
      className="mmp-ctx-menu"
      role="menu"
      data-mmp-overlay="true"
      style={{ left: `${menu.x}px`, top: `${menu.y}px` }}
      onClick={event => event.stopPropagation()}
      onKeyDown={event => rovingKeyDown(event, '[role="menuitem"]')}
    >
      {menu.multi ? (
        <Fragment>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onCopy() }}>
            <span>{t(`复制已选 ${selectedCount} 个节点`, `Copy ${selectedCount} selected`)}</span><kbd>⌘C</kbd>
          </button>
          {nonRootCount ? (
            <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(null); onDelete() }}>
              <span>{t(`删除已选 ${nonRootCount} 个节点`, `Delete ${nonRootCount} selected`)}</span><kbd>⌫</kbd>
            </button>
          ) : null}
          <div className="mmp-menu-sep" />
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onClearSelection() }}>
            <span>{t('取消多选', 'Clear selection')}</span><kbd>Esc</kbd>
          </button>
        </Fragment>
      ) : (
        <Fragment>
          <button type="button" role="menuitem" onClick={() => onStartInsert(menu.id === ROOT_ID ? null : menu.id)}>
            <span>{t('添加子节点', 'Add child')}</span><kbd>Tab</kbd>
          </button>
          {menuNode ? (
            <button type="button" role="menuitem" onClick={() => onStartInsert(menuNode.id, true)}>
              <span>{t('添加同级节点', 'Add sibling')}</span><kbd>Enter</kbd>
            </button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => onStartEdit(menu.id)}>
            <span>{t('编辑文字', 'Edit text')}</span><kbd>Space</kbd>
          </button>
          {menuNode ? (
            <button type="button" role="menuitem" onClick={() => { setMenu(null); onEditQuestion(menuNode.id) }}>
              <span>{menuNode.question ? t('编辑引导问句', 'Edit guiding question') : t('添加引导问句', 'Add guiding question')}</span>
            </button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => { setMenu(null); ctl.ai(menu.id === ROOT_ID ? null : menu.id, 'children') }}>
            <span>{menu.id === ROOT_ID ? t('AI 展开导图', 'AI expand map') : t('AI 往下问', 'AI expand branch')}</span><kbd>⌘↩</kbd>
          </button>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onCopy() }}>
            <span>{menuNode ? t('复制分支', 'Copy branch') : t('复制全部', 'Copy all')}</span><kbd>⌘C</kbd>
          </button>
          {menuNode ? (
            <Fragment>
              <div className="mmp-menu-sep" />
              <button type="button" role="menuitem" onClick={() => { setMenu(null); ctl.patch(menuNode.id, { enabled: !menuNode.enabled }) }}>
                <span>{menuNode.enabled ? t('从提示词中忽略', 'Exclude from prompt') : t('恢复写进提示词', 'Include in prompt')}</span>
              </button>
              <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(null); onDelete([menuNode.id]) }}>
                <span>{t('删除整支', 'Delete branch')}</span><kbd>⌫</kbd>
              </button>
            </Fragment>
          ) : null}
        </Fragment>
      )}
    </div>
  )
}

export function MindMapZoomDock({ zoom, setZoom, onFit, anyBranches, anyExpanded, onToggleAllCollapsed }) {
  const t = useT()
  const [showHelp, setShowHelp] = useState(false)
  const helpRef = useRef(null)
  useDismissableLayer({ open: showHelp, refs: helpRef, onClose: () => setShowHelp(false) })
  const shortcuts = t(SHORTCUTS_ZH, SHORTCUTS_EN)

  return (
    <div className="mmp-zoom" ref={helpRef}>
      <button type="button" className="mmp-btn mmp-btn-icon mmp-zoom-step" title={t('缩小', 'Zoom out')} aria-label={t('缩小画布', 'Zoom out')} onClick={() => setZoom(z => clampZoom(z - 0.1))}>−</button>
      <button type="button" className="mmp-zoom-val" title={t('重置为 100%', 'Reset to 100%')} onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="mmp-btn mmp-btn-icon mmp-zoom-step" title={t('放大', 'Zoom in')} aria-label={t('放大画布', 'Zoom in')} onClick={() => setZoom(z => clampZoom(z + 0.1))}>+</button>
      <button type="button" className="mmp-btn mmp-btn-icon" title={t('适应窗口', 'Fit to view')} aria-label={t('适应窗口大小', 'Fit to view')} onClick={onFit}><Icon name="fit" size={14} /></button>
      {anyBranches ? (
        <button
          type="button"
          className="mmp-btn mmp-btn-icon"
          title={anyExpanded ? t('折叠全部分支', 'Collapse all branches') : t('展开全部分支', 'Expand all branches')}
          aria-label={anyExpanded ? t('折叠全部分支', 'Collapse all branches') : t('展开全部分支', 'Expand all branches')}
          onClick={onToggleAllCollapsed}
        >
          <Icon name={anyExpanded ? 'minimize' : 'maximize'} size={13} />
        </button>
      ) : null}
      <span className="mmp-actions-sep" />
      <button type="button" className={`mmp-btn mmp-btn-icon${showHelp ? ' is-active' : ''}`} title={t('快捷键', 'Shortcuts')} aria-label={t('查看导图快捷键', 'View shortcuts')} aria-expanded={showHelp} onClick={() => setShowHelp(v => !v)}><Icon name="help" size={14} /></button>
      {showHelp ? (
        <div className="mmp-help-pop" role="dialog" aria-label={t('快捷键说明', 'Keyboard shortcuts')} data-mmp-overlay="true">
          <div className="mmp-help-title">{t('导图快捷键', 'Mind Map Shortcuts')}</div>
          <div className="mmp-help-grid">
            {shortcuts.map(([key, desc]) => (
              <div key={key} className="mmp-help-row">
                <kbd className="mmp-kbd">{key}</kbd>
                <span>{desc}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}
