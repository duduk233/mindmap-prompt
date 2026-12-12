/**
 * Step ①: Mind map / Matrix workspace with optional live prompt preview aside and footer.
 */
import { h, Fragment, useState } from './react.js'
import { findNode, hasMatrixStructure, isMatrixRenderable, matrixDrafts, matrixProgress, nextOpen, progress } from '@mindmap-prompt/core/model.js'
import { composeFallback, mapReady, resolveOutputSource } from '@mindmap-prompt/core/render.js'
import { copyWithFlash } from './clipboard.js'
import { Btn, ConfirmButton, Icon } from './common.jsx'
import { Grid } from './Grid.jsx'
import { useLocale, useT } from './i18n.js'
import { MapTransfer } from './MapTransfer.jsx'
import { MindMap } from './MindMap.jsx'
import { readLocal, writeLocal } from './storage.js'
import { isEditableTarget, rovingKeyDown } from './uiPrimitives.js'

export function OutputSourceControl({ hasMap, hasTable, value, onChange }) {
  const t = useT()
  if (!hasMap || !hasTable) return null
  const options = [
    ['map', t('提示导图', 'Mind Map')],
    ['table', t('表格', 'Table')],
    ['both', t('导图 + 表格', 'Map + Table')],
  ]
  return (
    <div className="mmp-inline mmp-output-parts" role="radiogroup" aria-label={t('输出内容', 'Output source')}>
      <span className="mmp-muted">{t('输出：', 'Output: ')}</span>
      <div
        className="mmp-seg mmp-seg-sm"
        onKeyDown={event => rovingKeyDown(event, '[role="radio"]', { orientation: 'horizontal', activateOnFocus: true })}
      >
        {options.map(([id, label]) => (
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
  fillLabel, fillTitle,
  copyText, flash, starter, tableHero, topRight, contextBar,
}) {
  const locale = useLocale()
  const t = useT()
  const resolvedFillLabel = fillLabel ?? t('填入输入框', 'Insert')
  const resolvedFillTitle = fillTitle ?? t('将预览内容填入输入框，不发送', 'Insert preview into composer without sending')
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
    locale,
  })
  const scope = outputSource === 'both'
    ? t('导图 + 表格', 'Map + Table')
    : outputSource === 'table'
      ? t('表格', 'Table')
      : hasMap ? t('提示导图', 'Mind Map') : ''
  const [showPreview, setShowPreviewState] = useState(() => readLocal('preview') === 'open')
  const [showTransfer, setShowTransfer] = useState(false)
  const transferBranch = showTransfer && selectedId ? findNode(doc.nodes, selectedId)?.node : undefined
  const setShowPreview = next => {
    setShowPreviewState(next)
    writeLocal('preview', next ? 'open' : 'closed')
  }
  const copy = () => copyWithFlash(() => copyText(deliverable), t('已复制结构化提示词', 'Copied structured prompt'), flash)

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
          <button type="button" role="tab" aria-selected={view === 'map'} className={view === 'map' ? 'is-active' : ''} onClick={() => setView('map')} title={t('把关键词拆成方面和维度，逐项选答案', 'Break a topic into aspects and dimensions as a mind map')}>{t('导图', 'Map')}</button>
          <button type="button" role="tab" aria-selected={view === 'grid'} className={view === 'grid' ? 'is-active' : ''} onClick={() => setView('grid')} title={t('对象 × 维度的矩阵表，可单独或与导图合并输出', '2D matrix (items × dimensions), exportable alone or with the map')}>{t('表格', 'Matrix')}</button>
        </div>
        <span className="mmp-actions-sep" />
        <div className="mmp-icon-group">
          <Btn icon="undo" title={t('撤销（⌘Z）', 'Undo (⌘Z)')} disabled={!canUndo} onClick={ctl.undo} />
          <Btn icon="redo" title={t('重做（⇧⌘Z）', 'Redo (⇧⌘Z)')} disabled={!canRedo} onClick={ctl.redo} />
        </div>
        {(view === 'grid' ? cells.total : totalMap) > 0 ? (
          <span className="mmp-progress">
            {view === 'grid'
              ? <Fragment>{t('已填 ', 'Filled ')}<b>{cells.filled}</b> / {cells.total}{t(' 格', '')}</Fragment>
              : <Fragment>{t('已填 ', 'Done ')}<b>{stats.answered}</b> / {totalMap}</Fragment>}
            <span className="mmp-prog-bar" aria-hidden="true"><span className="mmp-prog-fill" style={{ width: `${pct}%` }} /></span>
          </span>
        ) : null}
        <span className="mmp-grow" />
        {doc.nodes.length || doc.matrix ? (
          <Fragment>
            <Btn icon="bookmark" label={t('存模板', 'Save template')} title={t('保存当前结构与引导问句为可复用模板', 'Save current structure and questions as a reusable template')} onClick={onSaveTemplate} />
            <ConfirmButton
              icon="trash"
              label={t('清空', 'Clear')}
              title={t('清空画布重新开始（可撤销）', 'Clear canvas and start over (undoable)')}
              confirmLabel={t('确认清空？', 'Clear all?')}
              onConfirm={onRestart}
            />
          </Fragment>
        ) : null}
        {view === 'map' ? (
          <div className="mmp-transfer-anchor">
            <Btn
              icon="transfer"
              label={t('导入 / 导出', 'Import / Export')}
              title={t('导入 / 导出大纲', 'Import / export outline')}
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
          label={t('预览', 'Preview')}
          active={showPreview}
          ariaPressed={showPreview}
          title={showPreview ? t('收起提示词预览', 'Hide prompt preview') : t('展开提示词预览', 'Show prompt preview')}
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
                <b>{t('提示词预览', 'Prompt Preview')}</b>
                <span className="mmp-grow" />
                <Btn icon="copy" label={t('复制', 'Copy')} title={t('复制结构化提示词', 'Copy structured prompt')} onClick={copy} />
                <Btn icon="close" title={t('收起预览', 'Hide preview')} onClick={() => setShowPreview(false)} />
              </div>
              <OutputSourceControl hasMap={hasMap} hasTable={hasTable} value={outputSource} onChange={ctl.setOutputSource} />
              {hasTable && outputSource !== 'map' && matrixDrafts(doc.matrix) > 0
                ? <div className="mmp-muted">{t('未采用的 AI 草稿不会写入提示词。', 'Unaccepted AI draft cells are excluded from the prompt.')}</div> : null}
              <pre className="mmp-pre">{deliverable || t('还没有可填入的内容。', 'Nothing ready to output yet.')}</pre>
            </div>
          </aside>
        ) : null}
      </div>
      <footer className="mmp-foot">
        {ready ? (
          <span className="mmp-muted">
            {`${scope}${hasMap && outputSource !== 'table' && stats.open ? t(` · ${stats.open} 项待填`, ` · ${stats.open} open`) : ''}`}
          </span>
        ) : null}
        {view === 'map' && stats.open ? (
          <button type="button" className="mmp-btn mmp-btn-soft mmp-next-pill" title={t('选中下一个还没回答的项', 'Jump to the next open item')} onClick={() => ctl.reveal(nextOpen(doc.nodes, selectedId))}>
            <span>{t('下一个待填', 'Next open')}</span><Icon name="arrow" size={12} />
          </button>
        ) : null}
        <OutputSourceControl hasMap={hasMap} hasTable={hasTable} value={outputSource} onChange={ctl.setOutputSource} />
        <span className="mmp-grow" />
        {onDeliver ? (
          <Btn
            icon="fill"
            label={resolvedFillLabel}
            kind="soft"
            disabled={delivering || !ready || !deliverable.trim()}
            title={resolvedFillTitle}
            onClick={() => onDeliver(deliverable, 'replace')}
          />
        ) : null}
        <button type="button" className="mmp-btn mmp-btn-primary mmp-btn-lg" disabled={!ready} onClick={onNext}>
          <span>{t('生成提示词', 'Review Prompt')}</span><Icon name="arrow" />
        </button>
      </footer>
    </Fragment>
  )
}
