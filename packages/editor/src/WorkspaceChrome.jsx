/**
 * Editor top chrome panels: editable background / task `ContextBar` and
 * transient `DraftBanner` / `ArchivedBanner`.
 */
import { h } from './react.js'
import { AutoTextarea, Btn, Icon } from './common.jsx'
import { useT } from './i18n.js'

/** Editable background input (prefilled with detected context) + checkable context pills. */
export function ContextBar({
  notes, notesLoading = false, onNotes, status, task, onTask,
  draftText = '', composerHasDelivered, fromComposer = false, convo, onWithContext, withDraft, onWithDraft,
}) {
  const t = useT()
  const ctxOn = convo?.withContext === true
  const ctxSummary = !convo ? t('读取中…', 'Loading…')
    : !convo.available ? t('暂无对话', 'Unavailable')
    : !convo.total ? t('尚无消息', 'No messages')
    : t(`${convo.messages} 条`, `${convo.messages} msgs`)
  const ctxTip = !convo ? t('正在读取会话上下文…', 'Reading conversation context…')
    : !convo.available ? t('当前会话记录暂不可读，勾选后将在可用时带给 AI 参考', 'Conversation history unavailable right now; will be passed to AI when available')
    : !convo.total ? t('会话里还没有消息；勾选后将对话上下文带给 AI 参考（不写入提示词）', 'No messages yet; when enabled, conversation context is passed to AI for reference (not written into prompt)')
    : t(
      `带上会话上下文给 AI 参考（不直接写入成稿）：${convo.truncated ? `最近 ${convo.messages}/${convo.total} 条` : `${convo.messages} 条`}，约 ${convo.chars.toLocaleString()} 字`,
      `Pass conversation context to AI as reference (not written into final prompt): ${convo.truncated ? `latest ${convo.messages}/${convo.total} msgs` : `${convo.messages} msgs`}, ~${convo.chars.toLocaleString()} chars`,
    )
  const draftTip = draftText
    ? t(
      `${withDraft ? '已将输入框内容填入左侧「背景」（取消勾选将移出）' : '勾选后将输入框内容填入左侧「背景」'}：${draftText.slice(0, 120)}${draftText.length > 120 ? '…' : ''}${fromComposer ? '' : '（之前的原话）'}`,
      `${withDraft ? 'Composer draft included in Background (uncheck to remove)' : 'Check to include composer draft in Background'}: ${draftText.slice(0, 120)}${draftText.length > 120 ? '…' : ''}${fromComposer ? '' : ' (previous draft)'}`,
    )
    : composerHasDelivered
      ? t('输入框当前是上次填入的提示词', 'Composer currently holds the last inserted prompt')
      : t('输入框为空；有内容时会自动填入左侧「背景」', 'Composer is empty; text typed there will fill Background automatically')

  const focusFieldTextarea = event => {
    if (event.target.closest?.('textarea, button')) return
    const input = event.currentTarget.querySelector?.('textarea')
    if (!input) return
    event.preventDefault()
    input.focus()
  }

  return (
    <div className="mmp-context">
      <div className="mmp-context-row">
        <label className="mmp-context-label" htmlFor="mmp-context-notes">{t('背景', 'Background')}</label>
        <div className="mmp-context-field" onMouseDown={focusFieldTextarea}>
          <AutoTextarea
            id="mmp-context-notes"
            className="mmp-context-input"
            minRows={1}
            value={notes ?? ''}
            placeholder={t('补充背景或风格偏好…', 'Add background or style notes…')}
            onChange={onNotes}
          />
          {ctxOn && !onTask ? (
            <div className="mmp-context-tokens">
              <span className="mmp-ctx-placeholder" role="note" title={ctxTip}>
                <code className="mmp-ctx-token">{t('{{会话上下文}}', '{{Conversation Context}}')}</code>
                <span className="mmp-ctx-meta">{ctxSummary} · {t('仅 AI 参考', 'AI ref only')}</span>
                <button
                  type="button"
                  className="mmp-ctx-remove"
                  aria-label={t('取消带上会话上下文', 'Remove conversation context')}
                  title={t('取消带上会话上下文', 'Remove conversation context')}
                  onClick={event => { event.stopPropagation(); onWithContext(false) }}
                >×</button>
              </span>
            </div>
          ) : null}
        </div>
        {notesLoading || status ? <span className="mmp-context-status" role="status">{notesLoading ? t('读取中…', 'Loading…') : status}</span> : null}
        {!onTask ? (
          <div className="mmp-context-pills">
            <button
              type="button"
              className={`mmp-pill-toggle${withDraft ? ' is-on' : ''}`}
              aria-pressed={withDraft}
              disabled={!convo}
              title={draftTip}
              onClick={() => onWithDraft(!withDraft)}
            >
              <span className="mmp-pill-check" aria-hidden="true">{withDraft ? <Icon name="check" size={10} /> : null}</span>
              <span>{t('带上输入框', 'Include draft')}</span>
            </button>
            <button
              type="button"
              className={`mmp-pill-toggle${ctxOn ? ' is-on' : ''}`}
              aria-pressed={ctxOn}
              disabled={!convo}
              title={ctxTip}
              onClick={() => onWithContext(!ctxOn)}
            >
              <span className="mmp-pill-check" aria-hidden="true">{ctxOn ? <Icon name="check" size={10} /> : null}</span>
              <span>{t('带上会话上下文', 'Include chat context')}</span>
            </button>
          </div>
        ) : null}
      </div>
      {onTask ? (
        <div className="mmp-context-row">
          <label className="mmp-context-label" htmlFor="mmp-standalone-task">{t('任务', 'Task')}</label>
          <div className="mmp-context-field">
            <AutoTextarea
              id="mmp-standalone-task"
              className="mmp-context-input"
              value={task}
              placeholder={t('输入或粘贴原始任务，会保留在生成的提示词里', 'Enter or paste the original task to keep in the generated prompt')}
              onChange={onTask}
            />
          </div>
        </div>
      ) : null}
    </div>
  )
}

/** Shown when the composer text changed after the map was built from it. */
export function DraftBanner({ draft, title, onRestart, onKeep }) {
  const t = useT()
  const preview = draft.length > 40 ? `${draft.slice(0, 40)}…` : draft
  return (
    <div className="mmp-banner" role="status">
      <span className="mmp-banner-text">
        {t('输入框内容变了：「', 'Composer draft changed: "')}<b>{preview}</b>{t('」', '"')}
        {title.trim() ? <span className="mmp-muted">{t(`　当前内容是按「${title.trim()}」展开的`, ` Current canvas was built for "${title.trim()}"`)}</span> : null}
      </span>
      <span className="mmp-grow" />
      <Btn icon="restart" label={t('按新内容重新开始', 'Restart from new draft')} kind="primary" onClick={onRestart} />
      <Btn label={t('继续用当前内容', 'Keep current')} kind="soft" onClick={onKeep} />
    </div>
  )
}

/** Shows the most recently archived canvas and offers to restore it. */
export function ArchivedBanner({ title, onUndo, onDismiss }) {
  const t = useT()
  return (
    <div className="mmp-banner" role="status">
      <span className="mmp-banner-text">
        {t('上次的提示词「', 'Previous prompt "')}<b>{title}</b>{t('」已归档到「最近历史」，可以继续编辑原画布。', '" was archived to Recent History. You can restore the canvas.')}
      </span>
      <span className="mmp-grow" />
      <Btn icon="undo" label={t('恢复到画布', 'Restore canvas')} kind="soft" onClick={onUndo} />
      <button type="button" className="mmp-x" title={t('知道了', 'Dismiss')} aria-label={t('关闭归档提示', 'Dismiss archive notice')} onClick={onDismiss}>×</button>
    </div>
  )
}
