/**
 * Step ②: Single-text prompt composer with non-destructive AI polish review bar and undo stack.
 */
import { h, Fragment, useEffect, useMemo, useRef, useState } from './react.js'
import { acceptMatrixDrafts, isMatrixRenderable, matrixDrafts, progress } from '@mindmap-prompt/core/model.js'
import { composeFallback, mapReady, resolveOutputSource } from '@mindmap-prompt/core/render.js'
import { copyWithFlash } from './clipboard.js'
import { AutoTextarea, Btn, ConfirmButton } from './common.jsx'
import { computeLineDiff, diffSummary } from './diff.js'
import { useLocale, useT } from './i18n.js'
import { OutputSourceControl } from './MapStep.jsx'
import { rovingKeyDown } from './uiPrimitives.js'

export function ComposeStep({
  doc, brief, view, outputTemplate, update, canUndo, canRedo, onUndo, onRedo, onAcceptDrafts,
  busy, live, polishDraft = null, onPolish, onAcceptPolish, onDiscardPolish, onRefinePolish, onAbortPolish,
  onBack, onRestart, onDeliver, delivering,
  canSend = true, sendLabel, sendTitle,
  fillLabel, fillTitle,
  copyText, flash, topRight,
}) {
  const locale = useLocale()
  const t = useT()
  const resolvedSendLabel = sendLabel ?? t('直接发送', 'Send')
  const resolvedFillLabel = fillLabel ?? t('填入输入框', 'Insert')
  const hasMap = mapReady(doc)
  const hasTable = isMatrixRenderable(doc.matrix)
  const outputSource = resolveOutputSource(doc, view)
  const structured = composeFallback(doc, {
    task: brief?.task,
    background: brief?.background,
    outputSource,
    template: outputTemplate,
    locale,
  })
  const hasCustom = doc.composedEdited === true
  const originalText = hasCustom ? doc.composed : structured
  const pendingDrafts = matrixDrafts(doc.matrix)
  const mapStats = progress(doc.nodes)
  const showUnfilledToggle = hasMap && outputSource !== 'table' && mapStats.open > 0
  const actionDisabled = delivering || busy || !originalText.trim()

  const hasProposal = !!(busy || polishDraft)
  const [reviewTab, setReviewTab] = useState('proposal')
  const prevBusyRef = useRef(busy)
  useEffect(() => {
    if (busy && !prevBusyRef.current) setReviewTab('proposal')
    prevBusyRef.current = busy
  }, [busy])
  useEffect(() => {
    if (polishDraft?.text) setReviewTab('proposal')
  }, [polishDraft?.text])

  const diffLines = useMemo(
    () => !busy && polishDraft ? computeLineDiff(originalText, polishDraft.text) : [],
    [busy, polishDraft, originalText],
  )
  const diffStats = useMemo(() => diffSummary(diffLines), [diffLines])

  const copy = () => copyWithFlash(() => copyText(originalText), t('已复制', 'Copied'), flash)
  const acceptAllDrafts = onAcceptDrafts
    ?? (() => update(d => ({ ...d, matrix: acceptMatrixDrafts(d.matrix) })))

  return (
    <Fragment>
      <header className="mmp-toolbar mmp-topbar">
        <Btn icon="back" label={t('返回导图', 'Back')} onClick={onBack} />
        <span className="mmp-actions-sep" />
        <div className="mmp-icon-group">
          <Btn icon="undo" title={t('撤销（⌘Z）', 'Undo (⌘Z)')} disabled={!canUndo || busy} onClick={onUndo} />
          <Btn icon="redo" title={t('重做（⇧⌘Z）', 'Redo (⇧⌘Z)')} disabled={!canRedo || busy} onClick={onRedo} />
        </div>
        <span className="mmp-muted">{hasCustom ? t('已编辑 / 润色', 'Edited / Polished') : t('随图表实时生成', 'Live from canvas')}</span>
        <span className="mmp-grow" />
        {hasCustom && !busy ? (
          <Btn
            icon="restart"
            label={t('按当前图重新生成', 'Reset from canvas')}
            kind="ghost"
            title={t('放弃手改或润色结果，恢复为按当前导图/表格实时生成的版本（可 ⌘Z 撤销）', 'Discard manual or polished edits and rebuild live from canvas (⌘Z to undo)')}
            onClick={() => update(d => {
              const next = { ...d, composed: '' }
              delete next.composedEdited
              return next
            })}
          />
        ) : null}
        <Btn
          icon="spark"
          label={busy ? t('润色中…', 'Polishing…') : t('AI 润色', 'AI Polish')}
          disabled={busy || !originalText.trim()}
          title={t('在不覆盖原稿的前提下生成润色建议，确认后才会替换', 'Generate a non-destructive polish proposal; original stays untouched until accepted')}
          onClick={() => onPolish(originalText)}
        />
        {topRight ? <Fragment><span className="mmp-actions-sep" />{topRight}</Fragment> : null}
      </header>
      <div className="mmp-scroll">
        <div className="mmp-compose">
          {(hasMap && hasTable) || showUnfilledToggle ? (
            <div className="mmp-parts">
              <OutputSourceControl
                hasMap={hasMap}
                hasTable={hasTable}
                value={outputSource}
                onChange={next => update(d => ({ ...d, outputSource: next }))}
              />
              {showUnfilledToggle ? (
                <label className="mmp-check" title={t('勾选后在未填项旁标注「由 AI 决定」', 'Mark unfilled items as "(Let AI decide)"')}>
                  <input
                    type="checkbox"
                    checked={doc.markUnfilledAsAi === true}
                    onChange={event => update(d => {
                      const next = { ...d }
                      if (event.target.checked) next.markUnfilledAsAi = true
                      else delete next.markUnfilledAsAi
                      return next
                    })}
                  />
                  {t(`未填项由 AI 决定（${mapStats.open} 项）`, `Let AI decide unfilled (${mapStats.open})`)}
                </label>
              ) : null}
            </div>
          ) : null}
          {pendingDrafts > 0 && outputSource !== 'map' && !busy ? (
            <div className="mmp-warn">
              {t(`表格里还有 ${pendingDrafts} 格未采用的 AI 草稿（不会写进提示词）。`, `${pendingDrafts} unaccepted AI draft cell${pendingDrafts === 1 ? '' : 's'} in the table (excluded from prompt). `)}
              <button type="button" className="mmp-link" onClick={acceptAllDrafts}>{t('全部采用', 'Accept all')}</button>
            </div>
          ) : null}
          {hasProposal ? (
            <div className="mmp-polish-bar" role="region" aria-label={t('润色建议确认', 'Polish review')}>
              <div className="mmp-polish-bar-row">
                {busy ? (
                  <span className="mmp-inline"><span className="mmp-spinner" /><b>{t('正在生成润色建议…', 'Generating polish proposal…')}</b></span>
                ) : (
                  <span className="mmp-inline">
                    <b>{t('润色建议待确认', 'Polish proposal ready')}</b>
                    <span className="mmp-diff-stats">{t(`+${diffStats.added} / −${diffStats.removed} 行`, `+${diffStats.added} / −${diffStats.removed} lines`)}</span>
                  </span>
                )}
                <div
                  className="mmp-seg mmp-seg-sm"
                  role="tablist"
                  aria-label={t('查看方式', 'View mode')}
                  onKeyDown={event => rovingKeyDown(event, '[role="tab"]:not(:disabled)', { orientation: 'horizontal', activateOnFocus: true })}
                >
                  <button type="button" role="tab" aria-selected={reviewTab === 'proposal'} className={reviewTab === 'proposal' ? 'is-active' : ''} onClick={() => setReviewTab('proposal')}>{t('润色建议', 'Proposal')}</button>
                  {!busy ? (
                    <button type="button" role="tab" aria-selected={reviewTab === 'diff'} className={reviewTab === 'diff' ? 'is-active' : ''} onClick={() => setReviewTab('diff')}>{t('对比改动', 'Diff')}</button>
                  ) : null}
                  <button type="button" role="tab" aria-selected={reviewTab === 'original'} className={reviewTab === 'original' ? 'is-active' : ''} onClick={() => setReviewTab('original')}>{t('原稿', 'Original')}</button>
                </div>
                <span className="mmp-grow" />
                {busy ? (
                  onAbortPolish ? <Btn label={t('停止', 'Stop')} kind="soft" onClick={onAbortPolish} /> : null
                ) : polishDraft ? (
                  <Fragment>
                    <Btn icon="check" label={t('采用此版', 'Accept')} kind="primary" onClick={() => onAcceptPolish?.(polishDraft.text)} />
                    {onRefinePolish ? (
                      <Btn icon="chat" label={t('继续微调', 'Refine')} kind="soft" onClick={onRefinePolish} />
                    ) : null}
                    <Btn label={t('放弃', 'Discard')} kind="ghost" onClick={onDiscardPolish} />
                  </Fragment>
                ) : null}
              </div>
              {!busy && polishDraft ? (
                <div className="mmp-polish-note">{t('未点「采用此版」前，原稿不会改动；下方填入 / 发送仍使用原稿。', 'Original stays untouched until you click Accept; Insert / Send still uses the original.')}</div>
              ) : null}
            </div>
          ) : null}
          {hasProposal && reviewTab === 'proposal' ? (
            <Fragment>
              {busy && !live ? <div className="mmp-loading"><span className="mmp-spinner" /> {t('模型正在润色，原稿保持不变…', 'Polishing… original remains unchanged.')}</div> : null}
              <pre className="mmp-pre mmp-compose-text mmp-polish-preview">
                {busy ? live : polishDraft?.text}
                {busy ? <span className="mmp-caret-blink" /> : null}
              </pre>
            </Fragment>
          ) : hasProposal && reviewTab === 'diff' && !busy ? (
            <div className="mmp-diff" role="region" aria-label={t('润色改动对比', 'Polish diff')}>
              {diffLines.map((line, idx) => (
                <div key={idx} className={`mmp-diff-line is-${line.kind}`}>
                  <span className="mmp-diff-sign" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>
                  <span className="mmp-diff-text">{line.text || ' '}</span>
                </div>
              ))}
            </div>
          ) : !hasMap && !hasTable && !hasCustom ? (
            <div className="mmp-loading">{t('还没有已填的内容，返回导图选几个答案。', 'Nothing filled in yet. Go back to the mind map and pick a few options.')}</div>
          ) : (
            <AutoTextarea
              className="mmp-input mmp-compose-text"
              minRows={12}
              value={originalText}
              ariaLabel={t('最终提示词', 'Final prompt')}
              composeEditor
              placeholder={t('可直接修改最终提示词，或点上方「AI 润色」', 'Edit the final prompt directly, or click AI Polish above')}
              onChange={value => update(d => ({ ...d, composed: value, composedEdited: true }), 'composed')}
            />
          )}
        </div>
      </div>
      <footer className="mmp-foot">
        <ConfirmButton
          icon="restart"
          label={t('开始新的提示词', 'New prompt')}
          confirmLabel={t('确认清空重来？', 'Clear and restart?')}
          kind="ghost"
          needsConfirm={!!(doc.nodes.length || doc.matrix)}
          title={t('清空导图和表格，换一个关键词重新开始（可撤销）', 'Clear mind map and table to start over (undoable)')}
          onConfirm={onRestart}
        />
        <span className="mmp-grow" />
        <Btn icon="copy" label={t('复制', 'Copy')} kind="soft" disabled={actionDisabled} onClick={copy} />
        {canSend ? (
          <Btn icon="send" label={resolvedSendLabel} kind="soft" title={sendTitle} disabled={actionDisabled} onClick={() => onDeliver(originalText, 'send')} />
        ) : null}
        <Btn
          icon="fill"
          label={resolvedFillLabel}
          kind="primary"
          className="mmp-btn-lg"
          title={fillTitle}
          disabled={actionDisabled}
          onClick={() => onDeliver(originalText, 'replace')}
        />
      </footer>
    </Fragment>
  )
}
