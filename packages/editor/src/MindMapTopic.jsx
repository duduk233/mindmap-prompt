/**
 * MindMap node pill (`Topic`) and inline label editor (`InlineEdit`).
 */
import { h } from './react.js'
import { isAnswered } from '@mindmap-prompt/core/model.js'
import { StateTag } from './CandidateBar.jsx'
import { Icon, InlineEdit } from './common.jsx'
import { ROOT_ID } from './constants.js'
import { useT } from './i18n.js'
import { answerText } from './mindmapLayout.js'

export function Topic({
  box, rootTitle, ctl, commitEditRef, hideHandles, selected, editing, dragging, dropMode,
  onPointerDown, onContextMenu, onSelect, onEdit, onAddChild, onFinish, onFold,
}) {
  const t = useT()
  const node = box.node
  const root = box.depth === 0
  const children = root ? [] : node.children
  const answer = root || editing ? '' : answerText(node)
  const filled = !root && isAnswered(node)
  const busy = ctl.busy.get(root ? ROOT_ID : node.id)
  const classes = [
    'mmp-topic',
    root ? 'is-root' : box.depth === 1 ? 'is-main' : 'is-sub',
    root && !rootTitle ? 'is-placeholder' : '',
    !root && node.answer ? 'is-answer-node' : '',
    selected ? 'is-selected' : '',
    editing ? 'is-editing' : '',
    !root && !node.enabled ? 'is-disabled' : '',
    !root && !children.length && !filled ? 'is-open' : '',
    filled ? 'is-filled' : '',
    dragging ? 'is-dragging-src' : '',
    dropMode ? `is-drop-${dropMode}` : '',
  ].filter(Boolean).join(' ')
  const style = { left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, '--mmp-branch': box.color }

  return (
    <div
      id={`mmp-topic-${box.id}`}
      className={classes}
      style={style}
      data-id={box.id}
      role="treeitem"
      aria-selected={selected}
      aria-level={box.depth + 1}
      aria-expanded={!root && children.length ? !node.collapsed : undefined}
      onPointerDown={onPointerDown}
      onContextMenu={onContextMenu}
      onClick={editing ? undefined : event => { event.stopPropagation(); onSelect(event) }}
      onDoubleClick={editing ? undefined : event => { event.stopPropagation(); onEdit() }}
    >
      {editing ? (
        <InlineEdit
          placeholder={root ? t('输入关键词', 'Enter topic') : t('输入节点文字', 'Enter node text')}
          value={root ? rootTitle : node.label}
          multiline={!root}
          commitRef={commitEditRef}
          onFinish={onFinish}
          onUndo={ctl.undo}
        />
      ) : (
        <div className="mmp-topic-line">
          <span className="mmp-topic-label" title={t('双击编辑文字（F2），拖动可移动整支', 'Double-click to edit (F2), drag to move branch')}>
            {root ? rootTitle || t('输入关键词', 'Enter topic') : node.label || <span className="mmp-muted">{t('未命名', 'Untitled')}</span>}
          </span>
          {answer ? (
            <span className="mmp-topic-value"><span className="mmp-topic-separator">{t('：', ': ')}</span>{answer}</span>
          ) : null}
          {!root && !node.enabled ? <StateTag node={node} /> : null}
        </div>
      )}
      {!root && children.length ? (
        <button
          type="button"
          className="mmp-topic-fold"
          title={node.collapsed ? t(`展开 ${box.hiddenCount} 个子节点（⌘/）`, `Expand ${box.hiddenCount} child nodes (⌘/)`) : t('折叠子节点（⌘/）', 'Collapse children (⌘/)')}
          aria-label={node.collapsed ? t(`展开 ${box.hiddenCount} 个子节点`, `Expand ${box.hiddenCount} child nodes`) : t('折叠子节点', 'Collapse children')}
          aria-expanded={!node.collapsed}
          onClick={event => { event.stopPropagation(); onFold() }}
        >
          {node.collapsed ? box.hiddenCount : '−'}
        </button>
      ) : null}
      {!editing && !hideHandles ? (
        <div className={`mmp-topic-handles${!root && children.length ? ' has-fold' : ''}${busy ? ' is-busy' : ''}`}>
          <button
            type="button"
            className="mmp-topic-handle"
            title={t('添加子节点（Tab）', 'Add child node (Tab)')}
            aria-label={t('添加子节点', 'Add child node')}
            onClick={event => { event.stopPropagation(); onAddChild() }}
          >
            <Icon name="plus" size={12} />
          </button>
          {root || !selected || busy ? (
            <button
              type="button"
              className={`mmp-topic-handle is-ai${busy ? ' is-busy' : ''}`}
              title={root ? t('AI 展开导图（⌘↩）', 'AI expand mind map (⌘↩)') : t('AI 往下问（⌘↩）', 'AI expand branch (⌘↩)')}
              aria-label={root ? t('AI 展开导图', 'AI expand mind map') : t('AI 往下问', 'AI expand branch')}
              disabled={!!busy}
              onClick={event => { event.stopPropagation(); ctl.ai(root ? null : node.id, 'children') }}
            >
              {busy ? <span className="mmp-spinner" /> : <Icon name="spark" size={12} />}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
