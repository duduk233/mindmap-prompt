/**
 * Editor top chrome panels: editable background / task `ContextBar` and
 * transient `DraftBanner` / `ArchivedBanner`.
 */
import { h } from './react.js'
import { AutoTextarea, Btn, Icon } from './common.jsx'

/** Editable background input (prefilled with detected context) + checkable context pills. */
export function ContextBar({
  notes, notesLoading = false, onNotes, status, task, onTask,
  draftText = '', composerHasDelivered, fromComposer = false, convo, onWithContext, withDraft, onWithDraft,
}) {
  const ctxOn = convo?.withContext === true
  const ctxSummary = !convo ? '读取中…'
    : !convo.available ? '暂无对话'
    : !convo.total ? '尚无消息'
    : `${convo.messages} 条`
  const ctxTip = !convo ? '正在读取会话上下文…'
    : !convo.available ? '当前会话记录暂不可读，勾选后将在可用时带给 AI 参考'
    : !convo.total ? '会话里还没有消息；勾选后将对话上下文带给 AI 参考（不写入提示词）'
    : `带上会话上下文给 AI 参考（不直接写入成稿）：${convo.truncated ? `最近 ${convo.messages}/${convo.total} 条` : `${convo.messages} 条`}，约 ${convo.chars.toLocaleString()} 字`
  const draftTip = draftText
    ? `${withDraft ? '已将输入框内容填入左侧「背景」（取消勾选将移出）' : '勾选后将输入框内容填入左侧「背景」'}：${draftText.slice(0, 120)}${draftText.length > 120 ? '…' : ''}${fromComposer ? '' : '（之前的原话）'}`
    : composerHasDelivered ? '输入框当前是上次填入的提示词' : '输入框为空；有内容时会自动填入左侧「背景」'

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
        <label className="mmp-context-label" htmlFor="mmp-context-notes">背景</label>
        <div className="mmp-context-field" onMouseDown={focusFieldTextarea}>
          <AutoTextarea
            id="mmp-context-notes"
            className="mmp-context-input"
            minRows={1}
            value={notes ?? ''}
            placeholder="补充背景或风格偏好…"
            onChange={onNotes}
          />
          {ctxOn && !onTask ? (
            <div className="mmp-context-tokens">
              <span className="mmp-ctx-placeholder" role="note" title={ctxTip}>
                <code className="mmp-ctx-token">{'{{会话上下文}}'}</code>
                <span className="mmp-ctx-meta">{ctxSummary} · 仅 AI 参考</span>
                <button
                  type="button"
                  className="mmp-ctx-remove"
                  aria-label="取消带上会话上下文"
                  title="取消带上会话上下文"
                  onClick={event => { event.stopPropagation(); onWithContext(false) }}
                >×</button>
              </span>
            </div>
          ) : null}
        </div>
        {notesLoading || status ? <span className="mmp-context-status" role="status">{notesLoading ? '读取中…' : status}</span> : null}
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
              <span>带上输入框</span>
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
              <span>带上会话上下文</span>
            </button>
          </div>
        ) : null}
      </div>
      {onTask ? (
        <div className="mmp-context-row">
          <label className="mmp-context-label" htmlFor="mmp-standalone-task">任务</label>
          <div className="mmp-context-field">
            <AutoTextarea
              id="mmp-standalone-task"
              className="mmp-context-input"
              value={task}
              placeholder="输入或粘贴原始任务，会保留在生成的提示词里"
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
  return (
    <div className="mmp-banner" role="status">
      <span className="mmp-banner-text">
        输入框内容变了：「<b>{draft.length > 40 ? `${draft.slice(0, 40)}…` : draft}</b>」
        {title.trim() ? <span className="mmp-muted">　当前内容是按「{title.trim()}」展开的</span> : null}
      </span>
      <span className="mmp-grow" />
      <Btn icon="restart" label="按新内容重新开始" kind="primary" onClick={onRestart} />
      <Btn label="继续用当前内容" kind="soft" onClick={onKeep} />
    </div>
  )
}

/** Shows the most recently archived canvas and offers to restore it. */
export function ArchivedBanner({ title, onUndo, onDismiss }) {
  return (
    <div className="mmp-banner" role="status">
      <span className="mmp-banner-text">
        上次的提示词「<b>{title}</b>」已归档到「最近历史」，可以继续编辑原画布。
      </span>
      <span className="mmp-grow" />
      <Btn icon="undo" label="恢复到画布" kind="soft" onClick={onUndo} />
      <button type="button" className="mmp-x" title="知道了" aria-label="关闭归档提示" onClick={onDismiss}>×</button>
    </div>
  )
}
