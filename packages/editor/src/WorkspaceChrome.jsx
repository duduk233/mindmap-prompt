/**
 * Editor top chrome panels: editable background / task `ContextBar` and
 * transient `DraftBanner` / `ArchivedBanner`.
 */
import { h, useRef, useState } from './react.js'
import { AutoTextarea, Btn, Icon } from './common.jsx'
import { useT } from './i18n.js'
import { LibrarySearchPanel } from './LibraryPicker.jsx'
import { useDismissableLayer } from './uiPrimitives.js'

/** Editable background input (prefilled with detected context) + insertion actions. */
export function ContextBar({
  notes, notesLoading = false, onNotes, status, task, onTask,
  draftText = '', composerHasDelivered, convo, onWithContext,
  draftIncluded = false, onInsertDraft,
  firstPromptIncluded = false, onInsertFirstPrompt,
  templates = [], onInsertTemplate,
}) {
  const t = useT()
  const [templateOpen, setTemplateOpen] = useState(false)
  const templateAnchorRef = useRef(null)
  const templateBtnRef = useRef(null)
  const templatePopRef = useRef(null)
  useDismissableLayer({
    open: templateOpen,
    refs: [templateAnchorRef, templatePopRef],
    onClose: () => setTemplateOpen(false),
    returnFocusRef: templateBtnRef,
  })
  const ctxOn = convo?.withContext === true
  const firstPrompt = typeof convo?.firstPrompt === 'string' ? convo.firstPrompt.trim() : ''
  const firstPromptPreview = firstPrompt.slice(0, 120) + (firstPrompt.length > 120 ? '…' : '')
  const draftPreview = draftText.slice(0, 120) + (draftText.length > 120 ? '…' : '')
  const firstPromptTip = !convo
    ? t('正在读取会话内容…', 'Reading session…')
    : !convo.available
      ? t('当前会话暂不可读取第一段提示词', 'Session content is unavailable right now')
      : !firstPrompt
        ? t('会话里还没有第一段提示词', 'No first prompt in this session yet')
        : firstPromptIncluded
          ? t(`第一段提示词已在背景中：${firstPromptPreview}`, `First prompt already in Background: ${firstPromptPreview}`)
          : t(`插入整个会话最早的第一段提示词：${firstPromptPreview}`, `Insert the first prompt from the start of the session: ${firstPromptPreview}`)
  const ctxSummary = !convo ? t('读取中…', 'Loading…')
    : !convo.available ? t('暂无对话', 'Unavailable')
    : !convo.total ? t('尚无消息', 'No messages')
    : t(`${convo.messages} 条`, `${convo.messages} msgs`)
  const ctxTip = !convo ? t('正在读取会话上下文…', 'Reading conversation context…')
    : !convo.available ? t('当前会话记录暂不可读，插入后将在可用时带给 AI 参考', 'Conversation history unavailable right now; will be passed to AI when available')
    : ctxOn ? t('已插入会话上下文（点击输入框内 × 可移除）', 'Conversation context inserted (click × in the input to remove)')
    : !convo.total ? t('会话里还没有消息；插入后将对话上下文带给 AI 参考（不写入提示词）', 'No messages yet; when inserted, conversation context is passed to AI for reference (not written into prompt)')
    : t(
      `插入会话上下文给 AI 参考（不直接写入成稿）：${convo.truncated ? `最近 ${convo.messages}/${convo.total} 条` : `${convo.messages} 条`}，约 ${convo.chars.toLocaleString()} 字`,
      `Insert conversation context for AI reference (not written into final prompt): ${convo.truncated ? `latest ${convo.messages}/${convo.total} msgs` : `${convo.messages} msgs`}, ~${convo.chars.toLocaleString()} chars`,
    )
  const draftTip = !draftText
    ? composerHasDelivered
      ? t('输入框当前是上次填入的提示词，没有新的草稿可插入', 'Composer holds the last inserted prompt; no new draft to insert')
      : t('输入框为空，没有可插入的内容', 'Composer is empty; nothing to insert')
    : draftIncluded
      ? t(`输入框内容已在背景中：${draftPreview}`, `Composer draft already in Background: ${draftPreview}`)
      : t(`插入当前输入框内容到背景：${draftPreview}`, `Insert current composer draft into Background: ${draftPreview}`)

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
            minRows={2}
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
                  aria-label={t('移除会话上下文', 'Remove conversation context')}
                  title={t('移除会话上下文', 'Remove conversation context')}
                  onClick={event => { event.stopPropagation(); onWithContext(false) }}
                >×</button>
              </span>
            </div>
          ) : null}
        </div>
        {!onTask ? (
          <div className="mmp-context-pills">
            <div className="mmp-context-pill-row">
              <button
                type="button"
                className="mmp-insert-btn"
                disabled={!draftText || notesLoading || draftIncluded}
                title={draftTip}
                onClick={onInsertDraft}
              >
                <Icon name="plus" size={11} />
                <span>{t('插入输入框', 'Insert draft')}</span>
              </button>
              <button
                type="button"
                className="mmp-insert-btn"
                disabled={!convo || !firstPrompt || notesLoading || firstPromptIncluded}
                title={firstPromptTip}
                onClick={onInsertFirstPrompt}
              >
                <Icon name="plus" size={11} />
                <span>{t('插入第一段提示词', 'Insert first prompt')}</span>
              </button>
            </div>
            <div className="mmp-context-pill-row">
              <button
                type="button"
                className="mmp-insert-btn"
                disabled={!convo || ctxOn}
                title={ctxTip}
                onClick={() => onWithContext(true)}
              >
                <Icon name="plus" size={11} />
                <span>{t('插入会话上下文', 'Insert chat context')}</span>
              </button>
              <div className="mmp-lib-anchor" ref={templateAnchorRef}>
                <button
                  ref={templateBtnRef}
                  type="button"
                  className={`mmp-insert-btn${templateOpen ? ' is-active' : ''}`}
                  disabled={notesLoading || !templates.length}
                  aria-expanded={templateOpen}
                  aria-haspopup="dialog"
                  title={templates.length
                    ? t('从模板库选择一个模板，把模板结构与引导问题结合到背景', 'Choose a template from the library and combine its structure and questions into Background')
                    : t('模板库为空，先在画布顶栏点「存模板」保存模板', 'Template library is empty; save a template from the canvas toolbar first')}
                  onClick={() => setTemplateOpen(open => !open)}
                >
                  <Icon name="bookmark" size={11} />
                  <span>{t('结合模板', 'Combine template')}</span>
                </button>
              </div>
              {notesLoading || status ? <span className="mmp-context-status" role="status">{notesLoading ? t('读取中…', 'Loading…') : status}</span> : null}
            </div>
          </div>
        ) : notesLoading || status ? <span className="mmp-context-status" role="status">{notesLoading ? t('读取中…', 'Loading…') : status}</span> : null}
      </div>
      {templateOpen && !onTask ? (
        <div
          ref={templatePopRef}
          className="mmp-template-pop"
          role="dialog"
          aria-label={t('从模板库选择', 'Choose from template library')}
          data-mmp-overlay="true"
        >
          <LibrarySearchPanel
            autoFocus
            doc={{ title: '' }}
            draft={draftText}
            templates={templates}
            searchPlaceholder={t('搜索模板…', 'Search templates…')}
            searchAriaLabel={t('筛选模板', 'Filter templates')}
            templateActionLabel={t('使用', 'Use')}
            templateTitle={tpl => t(`结合模板「${tpl.title}」`, `Combine template "${tpl.title}"`)}
            onApplyTemplate={tpl => {
              onInsertTemplate?.(tpl)
              setTemplateOpen(false)
            }}
          />
        </div>
      ) : null}
      {onTask ? (
        <div className="mmp-context-row">
          <label className="mmp-context-label" htmlFor="mmp-standalone-task">{t('任务', 'Task')}</label>
          <div className="mmp-context-field">
            <AutoTextarea
              id="mmp-standalone-task"
              className="mmp-context-input"
              minRows={2}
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
      <button
        type="button"
        className="mmp-x"
        title={t('知道了', 'Dismiss')}
        aria-label={t('关闭归档提示', 'Dismiss archive notice')}
        onClick={onDismiss}
      >×</button>
    </div>
  )
}
