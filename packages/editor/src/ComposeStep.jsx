/**
 * Step ②: Single-text prompt composer with non-destructive AI polish review bar and undo stack.
 */
import { h, Fragment, useEffect, useMemo, useRef, useState } from './react.js'
import { acceptMatrixDrafts, isMatrixRenderable, matrixDrafts, progress } from '@mindmap-prompt/core/model.js'
import { composeFallback, mapReady, resolveOutputSource } from '@mindmap-prompt/core/render.js'
import { copyWithFlash } from './clipboard.js'
import { AutoTextarea, Btn, ConfirmButton } from './common.jsx'
import { computeLineDiff, diffSummary } from './diff.js'
import { OutputSourceControl } from './MapStep.jsx'
import { rovingKeyDown } from './uiPrimitives.js'

export function ComposeStep({
  doc, brief, view, outputTemplate, update, canUndo, canRedo, onUndo, onRedo, onAcceptDrafts,
  busy, live, polishDraft = null, onPolish, onAcceptPolish, onDiscardPolish, onRefinePolish, onAbortPolish,
  onBack, onRestart, onDeliver, delivering,
  canSend = true, sendLabel = '直接发送', sendTitle,
  fillLabel = '填入输入框', fillTitle,
  copyText, flash, topRight,
}) {
  const hasMap = mapReady(doc)
  const hasTable = isMatrixRenderable(doc.matrix)
  const outputSource = resolveOutputSource(doc, view)
  const structured = composeFallback(doc, {
    task: brief?.task,
    background: brief?.background,
    outputSource,
    template: outputTemplate,
  })
  const hasCustom = !!doc.composed
  const originalText = doc.composed || structured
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

  const copy = () => copyWithFlash(() => copyText(originalText), '已复制', flash)
  const acceptAllDrafts = onAcceptDrafts
    ?? (() => update(d => ({ ...d, matrix: acceptMatrixDrafts(d.matrix) })))

  return (
    <Fragment>
      <header className="mmp-toolbar mmp-topbar">
        <Btn icon="back" label="返回导图" onClick={onBack} />
        <span className="mmp-actions-sep" />
        <div className="mmp-icon-group">
          <Btn icon="undo" title="撤销（⌘Z）" disabled={!canUndo || busy} onClick={onUndo} />
          <Btn icon="redo" title="重做（⇧⌘Z）" disabled={!canRedo || busy} onClick={onRedo} />
        </div>
        <span className="mmp-muted">{hasCustom ? '已编辑 / 润色' : '随图表实时生成'}</span>
        <span className="mmp-grow" />
        {hasCustom && !busy ? (
          <Btn
            icon="restart"
            label="按当前图重新生成"
            kind="ghost"
            title="放弃手改或润色结果，恢复为按当前导图/表格实时生成的版本（可 ⌘Z 撤销）"
            onClick={() => update(d => ({ ...d, composed: '' }))}
          />
        ) : null}
        <Btn
          icon="spark"
          label={busy ? '润色中…' : 'AI 润色'}
          disabled={busy || !originalText.trim()}
          title="在不覆盖原稿的前提下生成润色建议，确认后才会替换"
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
                <label className="mmp-check" title="勾选后在未填项旁标注「由 AI 决定」">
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
                  未填项由 AI 决定（{mapStats.open} 项）
                </label>
              ) : null}
            </div>
          ) : null}
          {pendingDrafts > 0 && outputSource !== 'map' && !busy ? (
            <div className="mmp-warn">
              表格里还有 {pendingDrafts} 格未采用的 AI 草稿（不会写进提示词）。
              <button type="button" className="mmp-link" onClick={acceptAllDrafts}>全部采用</button>
            </div>
          ) : null}
          {hasProposal ? (
            <div className="mmp-polish-bar" role="region" aria-label="润色建议确认">
              <div className="mmp-polish-bar-row">
                {busy ? (
                  <span className="mmp-inline"><span className="mmp-spinner" /><b>正在生成润色建议…</b></span>
                ) : (
                  <span className="mmp-inline">
                    <b>润色建议待确认</b>
                    <span className="mmp-diff-stats">{`+${diffStats.added} / −${diffStats.removed} 行`}</span>
                  </span>
                )}
                <div
                  className="mmp-seg mmp-seg-sm"
                  role="tablist"
                  aria-label="查看方式"
                  onKeyDown={event => rovingKeyDown(event, '[role="tab"]:not(:disabled)', { orientation: 'horizontal', activateOnFocus: true })}
                >
                  <button type="button" role="tab" aria-selected={reviewTab === 'proposal'} className={reviewTab === 'proposal' ? 'is-active' : ''} onClick={() => setReviewTab('proposal')}>润色建议</button>
                  {!busy ? (
                    <button type="button" role="tab" aria-selected={reviewTab === 'diff'} className={reviewTab === 'diff' ? 'is-active' : ''} onClick={() => setReviewTab('diff')}>对比改动</button>
                  ) : null}
                  <button type="button" role="tab" aria-selected={reviewTab === 'original'} className={reviewTab === 'original' ? 'is-active' : ''} onClick={() => setReviewTab('original')}>原稿</button>
                </div>
                <span className="mmp-grow" />
                {busy ? (
                  onAbortPolish ? <Btn label="停止" kind="soft" onClick={onAbortPolish} /> : null
                ) : polishDraft ? (
                  <Fragment>
                    <Btn icon="check" label="采用此版" kind="primary" onClick={() => onAcceptPolish?.(polishDraft.text)} />
                    {onRefinePolish ? (
                      <Btn icon="chat" label="继续微调" kind="soft" onClick={onRefinePolish} />
                    ) : null}
                    <Btn label="放弃" kind="ghost" onClick={onDiscardPolish} />
                  </Fragment>
                ) : null}
              </div>
              {!busy && polishDraft ? (
                <div className="mmp-polish-note">未点「采用此版」前，原稿不会改动；下方填入 / 发送仍使用原稿。</div>
              ) : null}
            </div>
          ) : null}
          {hasProposal && reviewTab === 'proposal' ? (
            <Fragment>
              {busy && !live ? <div className="mmp-loading"><span className="mmp-spinner" /> 模型正在润色，原稿保持不变…</div> : null}
              <pre className="mmp-pre mmp-compose-text mmp-polish-preview">
                {busy ? live : polishDraft?.text}
                {busy ? <span className="mmp-caret-blink" /> : null}
              </pre>
            </Fragment>
          ) : hasProposal && reviewTab === 'diff' && !busy ? (
            <div className="mmp-diff" role="region" aria-label="润色改动对比">
              {diffLines.map((line, idx) => (
                <div key={idx} className={`mmp-diff-line is-${line.kind}`}>
                  <span className="mmp-diff-sign" aria-hidden="true">{line.kind === 'add' ? '+' : line.kind === 'del' ? '−' : ' '}</span>
                  <span className="mmp-diff-text">{line.text || ' '}</span>
                </div>
              ))}
            </div>
          ) : !hasMap && !hasTable && !hasCustom ? (
            <div className="mmp-loading">还没有已填的内容，返回导图选几个答案。</div>
          ) : (
            <AutoTextarea
              className="mmp-input mmp-compose-text"
              minRows={12}
              value={originalText}
              ariaLabel="最终提示词"
              composeEditor
              placeholder="可直接修改最终提示词，或点上方「AI 润色」"
              onChange={value => update(d => ({ ...d, composed: value }), 'composed')}
            />
          )}
        </div>
      </div>
      <footer className="mmp-foot">
        <ConfirmButton
          icon="restart"
          label="开始新的提示词"
          confirmLabel="确认清空重来？"
          kind="ghost"
          needsConfirm={!!(doc.nodes.length || doc.matrix)}
          title="清空导图和表格，换一个关键词重新开始（可撤销）"
          onConfirm={onRestart}
        />
        <span className="mmp-grow" />
        <Btn icon="copy" label="复制" kind="soft" disabled={actionDisabled} onClick={copy} />
        {canSend ? (
          <Btn icon="send" label={sendLabel} kind="soft" title={sendTitle} disabled={actionDisabled} onClick={() => onDeliver(originalText, 'send')} />
        ) : null}
        <Btn
          icon="fill"
          label={fillLabel}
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
