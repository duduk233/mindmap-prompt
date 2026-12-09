/**
 * Step ①: Mind map / Matrix workspace with optional live prompt preview aside and footer.
 */
import { h, Fragment, useState } from './react.js'
import { findNode, hasMatrixStructure, isMatrixRenderable, matrixDrafts, matrixProgress, nextOpen, progress } from '@mindmap-prompt/core/model.js'
import { composeFallback, mapReady, resolveOutputSource } from '@mindmap-prompt/core/render.js'
import { copyWithFlash } from './clipboard.js'
import { Btn, ConfirmButton, Icon } from './common.jsx'
import { Grid } from './Grid.jsx'
import { MapTransfer } from './MapTransfer.jsx'
import { MindMap } from './MindMap.jsx'
import { readLocal, writeLocal } from './storage.js'
import { isEditableTarget, rovingKeyDown } from './uiPrimitives.js'

const SOURCE_OPTIONS = [
  ['map', '提示导图'],
  ['table', '表格'],
  ['both', '导图 + 表格'],
]

export function OutputSourceControl({ hasMap, hasTable, value, onChange }) {
  if (!hasMap || !hasTable) return null
  return (
    <div className="mmp-inline mmp-output-parts" role="radiogroup" aria-label="输出内容">
      <span className="mmp-muted">输出：</span>
      <div
        className="mmp-seg mmp-seg-sm"
        onKeyDown={event => rovingKeyDown(event, '[role="radio"]', { orientation: 'horizontal', activateOnFocus: true })}
      >
        {SOURCE_OPTIONS.map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={value === id}
            className={value === id ? 'is-active' : ''}
            onClick={() => onChange(id)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function MapStep({
  doc, brief, outputTemplate, ctl, mctl, view, setView, selectedId, onSelect,
  canUndo, canRedo, onSaveTemplate, onRestart, onNext, onDeliver, delivering,
  fillLabel = '填入输入框', fillTitle = '将预览内容填入输入框，不发送',
  copyText, flash, starter, tableHero, topRight, contextBar,
}) {
  const stats = progress(doc.nodes)
  const cells = matrixProgress(doc.matrix)
  const hasMap = mapReady(doc)
  const hasTable = isMatrixRenderable(doc.matrix)
  const ready = hasMap || hasTable
  const outputSource = resolveOutputSource(doc, view)
  const deliverable = composeFallback(doc, {
    task: brief?.task,
    background: brief?.background,
    outputSource,
    template: outputTemplate,
  })
  const scope = outputSource === 'both' ? '导图 + 表格' : outputSource === 'table' ? '表格' : hasMap ? '提示导图' : ''
  const [showPreview, setShowPreviewState] = useState(() => readLocal('preview') === 'open')
  const [showTransfer, setShowTransfer] = useState(false)
  const transferBranch = showTransfer && selectedId ? findNode(doc.nodes, selectedId)?.node : undefined
  const setShowPreview = next => {
    setShowPreviewState(next)
    writeLocal('preview', next ? 'open' : 'closed')
  }
  const copy = () => copyWithFlash(() => copyText(deliverable), '已复制结构化提示词', flash)

  const totalMap = stats.answered + stats.open
  const pct = view === 'grid'
    ? (cells.total ? Math.round((cells.filled / cells.total) * 100) : 0)
    : (totalMap ? Math.round((stats.answered / totalMap) * 100) : 0)

  const handleEmptyTablePaste = event => {
    if (hasMatrixStructure(doc.matrix) || isEditableTarget(event.target)) return
    const text = event.clipboardData?.getData('text/plain') || ''
    const html = event.clipboardData?.getData('text/html') || ''
    if (!text.trim() && !html.trim()) return
    const res = mctl.pasteGrid?.(0, 0, text, html)
    if (res?.handled) event.preventDefault()
  }

  return (
    <Fragment>
      <header className="mmp-toolbar mmp-topbar">
        <div
          className="mmp-seg"
          role="tablist"
          onKeyDown={event => rovingKeyDown(event, '[role="tab"]:not(:disabled)', { orientation: 'horizontal', activateOnFocus: true })}
        >
          <button type="button" role="tab" aria-selected={view === 'map'} className={view === 'map' ? 'is-active' : ''} onClick={() => setView('map')} title="把关键词拆成方面和维度，逐项选答案">导图</button>
          <button type="button" role="tab" aria-selected={view === 'grid'} className={view === 'grid' ? 'is-active' : ''} onClick={() => setView('grid')} title="对象 × 维度的矩阵表，可单独或与导图合并输出">表格</button>
        </div>
        <span className="mmp-actions-sep" />
        <div className="mmp-icon-group">
          <Btn icon="undo" title="撤销（⌘Z）" disabled={!canUndo} onClick={ctl.undo} />
          <Btn icon="redo" title="重做（⇧⌘Z）" disabled={!canRedo} onClick={ctl.redo} />
        </div>
        {(view === 'grid' ? cells.total : totalMap) > 0 ? (
          <span className="mmp-progress">
            {view === 'grid'
              ? <Fragment>已填 <b>{cells.filled}</b> / {cells.total} 格</Fragment>
              : <Fragment>已填 <b>{stats.answered}</b> / {totalMap}</Fragment>}
            <span className="mmp-prog-bar" aria-hidden="true"><span className="mmp-prog-fill" style={{ width: `${pct}%` }} /></span>
          </span>
        ) : null}
        <span className="mmp-grow" />
        {doc.nodes.length || doc.matrix ? (
          <Fragment>
            <Btn icon="bookmark" label="存模板" title="保存当前结构与引导问句为可复用模板" onClick={onSaveTemplate} />
            <ConfirmButton
              icon="trash"
              label="清空"
              title="清空画布重新开始（可撤销）"
              confirmLabel="确认清空？"
              onConfirm={onRestart}
            />
          </Fragment>
        ) : null}
        {view === 'map' ? (
          <div className="mmp-transfer-anchor">
            <Btn
              icon="transfer"
              label="导入 / 导出"
              title="导入 / 导出大纲"
              active={showTransfer}
              ariaExpanded={showTransfer}
              onClick={() => setShowTransfer(open => !open)}
            />
            {showTransfer ? (
              <MapTransfer doc={doc} branch={transferBranch} onImport={ctl.importOutline} onClose={() => setShowTransfer(false)} copyText={copyText} flash={flash} />
            ) : null}
          </div>
        ) : null}
        <Btn
          icon="layers"
          label="预览"
          active={showPreview}
          ariaPressed={showPreview}
          title={showPreview ? '收起提示词预览' : '展开提示词预览'}
          onClick={() => setShowPreview(!showPreview)}
        />
        {topRight ? <Fragment><span className="mmp-actions-sep" />{topRight}</Fragment> : null}
      </header>
      {contextBar}
      <div className={`mmp-fill${showPreview ? '' : ' is-no-aside'}`}>
        {view === 'map'
          ? <MindMap doc={doc} ctl={ctl} selectedId={selectedId} onSelect={onSelect} starter={starter} copyText={copyText} flash={flash} />
          : (
            <div
              className={`mmp-scroll${doc.matrix ? '' : ' mmp-table-empty-stage'}`}
              onPaste={handleEmptyTablePaste}
            >
              {tableHero}
              <Grid matrix={doc.matrix} mctl={mctl} busy={ctl.busy} copyText={copyText} flash={flash} />
            </div>
          )}
        {showPreview ? (
          <aside className="mmp-aside">
            <div className="mmp-preview">
              <div className="mmp-preview-head">
                <b>提示词预览</b>
                <span className="mmp-grow" />
                <Btn icon="copy" label="复制" title="复制结构化提示词" onClick={copy} />
                <Btn icon="close" title="收起预览" onClick={() => setShowPreview(false)} />
              </div>
              <OutputSourceControl hasMap={hasMap} hasTable={hasTable} value={outputSource} onChange={ctl.setOutputSource} />
              {hasTable && outputSource !== 'map' && matrixDrafts(doc.matrix) > 0
                ? <div className="mmp-muted">未采用的 AI 草稿不会写入提示词。</div> : null}
              <pre className="mmp-pre">{deliverable || '还没有可填入的内容。'}</pre>
            </div>
          </aside>
        ) : null}
      </div>
      <footer className="mmp-foot">
        {ready ? (
          <span className="mmp-muted">
            {`${scope}${hasMap && outputSource !== 'table' && stats.open ? ` · ${stats.open} 项待填` : ''}`}
          </span>
        ) : null}
        {view === 'map' && stats.open ? (
          <button type="button" className="mmp-btn mmp-btn-soft mmp-next-pill" title="选中下一个还没回答的项" onClick={() => ctl.reveal(nextOpen(doc.nodes, selectedId))}>
            <span>下一个待填</span><Icon name="arrow" size={12} />
          </button>
        ) : null}
        <OutputSourceControl hasMap={hasMap} hasTable={hasTable} value={outputSource} onChange={ctl.setOutputSource} />
        <span className="mmp-grow" />
        {onDeliver ? (
          <Btn
            icon="fill"
            label={fillLabel}
            kind="soft"
            disabled={delivering || !ready || !deliverable.trim()}
            title={fillTitle}
            onClick={() => onDeliver(deliverable, 'replace')}
          />
        ) : null}
        <button type="button" className="mmp-btn mmp-btn-primary mmp-btn-lg" disabled={!ready} onClick={onNext}>
          <span>生成提示词</span><Icon name="arrow" />
        </button>
      </footer>
    </Fragment>
  )
}
