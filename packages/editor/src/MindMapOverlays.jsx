/**
 * Floating chrome overlays for `MindMap`: multi-selection toolbar, viewport-clamped
 * context menu, and bottom-right zoom & shortcut reference dock.
 */
import { Icon } from './common.jsx'
import { ROOT_ID } from './constants.js'
import { clampZoom } from './mindmapLayout.js'
import { Fragment, h, useEffect, useLayoutEffect, useRef, useState } from './react.js'
import { rovingKeyDown, useDismissableLayer } from './uiPrimitives.js'

const SHORTCUTS = [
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

export function MindMapSelectionBar({ selectedCount, hasNonRoot, onCopy, onDelete, onClear }) {
  return (
    <div className="mmp-sel-bar" role="toolbar" aria-label="已选节点操作">
      <span className="mmp-sel-count">已选 <b>{selectedCount}</b> 个节点</span>
      <button type="button" className="mmp-btn mmp-btn-primary mmp-sel-btn" onClick={onCopy} title="复制选中节点（⌘C）">
        <Icon name="copy" size={13} />
        <span>复制</span>
        <kbd className="mmp-kbd mmp-btn-kbd">⌘C</kbd>
      </button>
      {hasNonRoot ? (
        <button type="button" className="mmp-btn mmp-btn-soft mmp-sel-btn" onClick={onDelete} title="删除选中节点（⌫）">
          <Icon name="trash" size={13} />
          <span>删除</span>
        </button>
      ) : null}
      <button
        type="button"
        className="mmp-x"
        title="取消多选（Esc）"
        aria-label="取消多选"
        onClick={onClear}
      >×</button>
    </div>
  )
}

export function MindMapContextMenu({
  menu, setMenu, canvasRef, menuNode, selectedCount, nonRootCount,
  ctl, onStartInsert, onStartEdit, onEditQuestion, onCopy, onDelete, onClearSelection,
}) {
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
            <span>复制已选 {selectedCount} 个节点</span><kbd>⌘C</kbd>
          </button>
          {nonRootCount ? (
            <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(null); onDelete() }}>
              <span>删除已选 {nonRootCount} 个节点</span><kbd>⌫</kbd>
            </button>
          ) : null}
          <div className="mmp-menu-sep" />
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onClearSelection() }}>
            <span>取消多选</span><kbd>Esc</kbd>
          </button>
        </Fragment>
      ) : (
        <Fragment>
          <button type="button" role="menuitem" onClick={() => onStartInsert(menu.id === ROOT_ID ? null : menu.id)}>
            <span>添加子节点</span><kbd>Tab</kbd>
          </button>
          {menuNode ? (
            <button type="button" role="menuitem" onClick={() => onStartInsert(menuNode.id, true)}>
              <span>添加同级节点</span><kbd>Enter</kbd>
            </button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => onStartEdit(menu.id)}>
            <span>编辑文字</span><kbd>Space</kbd>
          </button>
          {menuNode ? (
            <button type="button" role="menuitem" onClick={() => { setMenu(null); onEditQuestion(menuNode.id) }}>
              <span>{menuNode.question ? '编辑引导问句' : '添加引导问句'}</span>
            </button>
          ) : null}
          <button type="button" role="menuitem" onClick={() => { setMenu(null); ctl.ai(menu.id === ROOT_ID ? null : menu.id, 'children') }}>
            <span>{menu.id === ROOT_ID ? 'AI 展开导图' : 'AI 往下问'}</span><kbd>⌘↩</kbd>
          </button>
          <button type="button" role="menuitem" onClick={() => { setMenu(null); onCopy() }}>
            <span>复制{menuNode ? '分支' : '全部'}</span><kbd>⌘C</kbd>
          </button>
          {menuNode ? (
            <Fragment>
              <div className="mmp-menu-sep" />
              <button type="button" role="menuitem" onClick={() => { setMenu(null); ctl.patch(menuNode.id, { enabled: !menuNode.enabled }) }}>
                <span>{menuNode.enabled ? '从提示词中忽略' : '恢复写进提示词'}</span>
              </button>
              <button type="button" role="menuitem" className="is-danger" onClick={() => { setMenu(null); onDelete([menuNode.id]) }}>
                <span>删除整支</span><kbd>⌫</kbd>
              </button>
            </Fragment>
          ) : null}
        </Fragment>
      )}
    </div>
  )
}

export function MindMapZoomDock({ zoom, setZoom, onFit, anyBranches, anyExpanded, onToggleAllCollapsed }) {
  const [showHelp, setShowHelp] = useState(false)
  const helpRef = useRef(null)
  useDismissableLayer({ open: showHelp, refs: helpRef, onClose: () => setShowHelp(false) })

  return (
    <div className="mmp-zoom" ref={helpRef}>
      <button type="button" className="mmp-btn mmp-btn-icon mmp-zoom-step" title="缩小" aria-label="缩小画布" onClick={() => setZoom(z => clampZoom(z - 0.1))}>−</button>
      <button type="button" className="mmp-zoom-val" title="重置为 100%" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
      <button type="button" className="mmp-btn mmp-btn-icon mmp-zoom-step" title="放大" aria-label="放大画布" onClick={() => setZoom(z => clampZoom(z + 0.1))}>+</button>
      <button type="button" className="mmp-btn mmp-btn-icon" title="适应窗口" aria-label="适应窗口大小" onClick={onFit}><Icon name="fit" size={14} /></button>
      {anyBranches ? (
        <button
          type="button"
          className="mmp-btn mmp-btn-icon"
          title={anyExpanded ? '折叠全部分支' : '展开全部分支'}
          aria-label={anyExpanded ? '折叠全部分支' : '展开全部分支'}
          onClick={onToggleAllCollapsed}
        >
          <Icon name={anyExpanded ? 'minimize' : 'maximize'} size={13} />
        </button>
      ) : null}
      <span className="mmp-actions-sep" />
      <button type="button" className={`mmp-btn mmp-btn-icon${showHelp ? ' is-active' : ''}`} title="快捷键" aria-label="查看导图快捷键" aria-expanded={showHelp} onClick={() => setShowHelp(v => !v)}><Icon name="help" size={14} /></button>
      {showHelp ? (
        <div className="mmp-help-pop" role="dialog" aria-label="快捷键说明" data-mmp-overlay="true">
          <div className="mmp-help-title">导图快捷键</div>
          <div className="mmp-help-grid">
            {SHORTCUTS.map(([key, desc]) => (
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
