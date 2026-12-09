/**
 * Persistent bottom-left AI chat bubble & expandable follow-up drawer with
 * conversation thread switcher.
 */
import { h, useEffect, useRef, useState } from './react.js'
import { clearChat, createThread, deleteThread, selectThread, useChatEntry } from './chatStore.js'
import { Icon } from './common.jsx'
import { CHAT_KEY, COMPOSE_KEY } from './constants.js'
import { routeText } from './modelHelpers.js'
import { hasActiveOverlay, isEditableTarget, rovingKeyDown, useDismissableLayer } from './uiPrimitives.js'

export function AiDock({
  sessionId,
  scopeRootRef,
  run = null,
  open: openProp,
  onOpenChange,
  messages: messagesProp,
  threads: threadsProp,
  activeThreadId: activeThreadIdProp,
  step = 'map',
  busy = false,
  polishBusy = false,
  activeView = 'map',
  hasContent = false,
  hasKeyword = false,
  onSend,
  onAbort,
  onClear: onClearProp,
  onSelectThread: onSelectThreadProp,
  onCreateThread: onCreateThreadProp,
  onDeleteThread: onDeleteThreadProp,
  onPreviewProposal,
  onApplyProposal,
  onClose,
}) {
  const subscribed = useChatEntry(sessionId)
  const messages = messagesProp ?? subscribed.chat
  const threads = threadsProp ?? subscribed.threads
  const activeThreadId = activeThreadIdProp !== undefined ? activeThreadIdProp : subscribed.activeThreadId
  const onClear = onClearProp ?? (sessionId ? () => clearChat(sessionId) : undefined)
  const onSelectThread = onSelectThreadProp ?? (sessionId ? id => selectThread(sessionId, id) : undefined)
  const onCreateThread = onCreateThreadProp ?? (sessionId ? () => createThread(sessionId, { scope: step === 'compose' ? 'compose' : 'map' }) : undefined)
  const onDeleteThread = onDeleteThreadProp ?? (sessionId ? id => {
    if (id === activeThreadId && busy) onAbort?.()
    deleteThread(sessionId, id)
  } : undefined)
  const [localOpen, setLocalOpen] = useState(false)
  const [showThreads, setShowThreads] = useState(false)
  const [draft, setDraft] = useState('')
  const dockRef = useRef(null)
  const threadPopRef = useRef(null)
  const threadBtnRef = useRef(null)
  const bodyRef = useRef(null)
  const inputRef = useRef(null)
  const stickRef = useRef(true)

  const isControlled = openProp !== undefined
  const open = isControlled ? openProp : localOpen
  const setOpen = next => {
    const value = typeof next === 'function' ? next(open) : next
    if (!isControlled) setLocalOpen(value)
    onOpenChange?.(value)
    if (!value) setShowThreads(false)
  }

  useEffect(() => {
    if (!run) return
    stickRef.current = true
    if (run.status === 'error') setOpen(true)
  }, [run?.id, run?.status])

  useDismissableLayer({
    open: open && !showThreads,
    refs: dockRef,
    phase: 'bubble',
    dismissOnOutside: false,
    guard: event => {
      const root = scopeRootRef?.current || dockRef.current?.parentElement || document
      if (hasActiveOverlay(root, { exclude: dockRef.current })) return false
      if (isEditableTarget(event.target) && !dockRef.current?.contains(event.target)) return false
      return true
    },
    onClose: () => setOpen(false),
  })

  useDismissableLayer({
    open: showThreads,
    refs: [threadPopRef, threadBtnRef],
    onClose: () => setShowThreads(false),
    returnFocusRef: threadBtnRef,
  })

  useEffect(() => {
    if (!open) return
    const timer = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0)
    return () => clearTimeout(timer)
  }, [open, activeThreadId])

  useEffect(() => {
    const el = bodyRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [
    activeThreadId,
    messages.length,
    messages.at(-1)?.text,
    messages.at(-1)?.reasoning,
    messages.at(-1)?.changes?.length,
    messages.at(-1)?.proposal,
    messages.at(-1)?.status,
    run?.reasoning,
    run?.explanation,
    run?.text,
    run?.items?.length,
    run?.status,
    open,
  ])

  const onScroll = () => {
    const el = bodyRef.current
    if (!el) return
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28
  }

  const isRunning = busy || run?.status === 'running'
  const isAnyBusy = isRunning || polishBusy
  const submit = () => {
    const text = draft.trim()
    if (!text || isRunning || !onSend) return
    stickRef.current = true
    onSend(text)
    setDraft('')
  }

  // Collapsed state: idle persistent bubble OR live run capsule.
  if (!open) {
    if (!run) {
      return (
        <button
          type="button"
          className="mmp-dock is-idle"
          aria-expanded={false}
          aria-haspopup="dialog"
          title="展开 AI 对话，继续追问或切换对话"
          onClick={() => setOpen(true)}
        >
          <Icon name="chat" size={14} />
          <span>AI 对话</span>
          {messages.length > 0 ? <span className="mmp-chat-count">{messages.length}</span> : null}
        </button>
      )
    }

    const icon = {
      running: <span className="mmp-spinner" />,
      done: <Icon name="check" size={14} />,
      error: <Icon name="close" size={14} />,
      stopped: <Icon name="ban" size={14} />,
    }[run.status]

    const summary = run.status === 'running'
      ? (run.items.length ? `已生成 ${run.items.length} 项` : run.route ? (run.buffered ? '生成中…' : '等待输出…') : '准备中…')
      : run.status === 'done'
        ? `完成${run.items.length ? ` · +${run.items.length} 项` : ''}`
        : run.status === 'stopped'
          ? (run.key === COMPOSE_KEY ? '已停止，原稿保留' : run.items.length ? '已停止，已写入项保留' : '已停止')
          : '执行失败'

    const hasDetail = !!(onSend || run.reasoning || run.explanation || run.items.length || run.error || (run.text && run.key !== COMPOSE_KEY))

    return (
      <div className={`mmp-dock is-${run.status}`}>
        <div className="mmp-dock-head">
          {icon}
          <b>{run.title}</b>
          <span className="mmp-muted" role="status" aria-live="polite">{summary}</span>
          <span className="mmp-grow" />
          {run.status === 'running' ? <button type="button" className="mmp-link" onClick={run.abort}>停止</button> : null}
          {hasDetail ? (
            <button
              type="button"
              className="mmp-x"
              title="展开详情与追问"
              aria-label="展开 AI 对话"
              aria-expanded={false}
              onClick={() => setOpen(true)}
            >+</button>
          ) : null}
          {run.status !== 'running' && onClose ? (
            <button type="button" className="mmp-x" title="收起状态" aria-label="关闭 AI 状态条" onClick={onClose}>×</button>
          ) : null}
        </div>
      </div>
    )
  }

  const quickPrompts = step === 'compose'
    ? ['精简一半字数，保留关键约束', '语气更克制直接', '检查有无矛盾或遗漏']
    : hasContent
      ? (activeView === 'grid'
          ? ['补充遗漏的列或行', '解释表里各维度的作用', '帮我填入空白格草稿']
          : ['补充遗漏的维度', '解释这些维度的区别', '精简冗余节点'])
      : hasKeyword
        ? ['帮我拆解当前主题', '给几个切入方向建议']
        : ['怎么用导图写好提示词？']

  const showRunCard = !!run && run.key !== CHAT_KEY && run.action !== 'chat' && (run.status === 'running' || !onSend || !messages.length)
  const latestRoute = run?.route || [...messages].reverse().find(m => m.route)?.route
  const activeThread = threads.find(t => t.id === activeThreadId) || null
  const orderedThreads = [...threads].reverse()

  return (
    <div ref={dockRef} className={`mmp-dock is-open${run?.status ? ` is-${run.status}` : ''}`} role="dialog" aria-label="AI 对话" data-mmp-overlay="true">
      <div className="mmp-dock-head">
        {isRunning ? <span className="mmp-spinner" /> : <Icon name="chat" size={14} />}
        {onSelectThread ? (
          <button
            ref={threadBtnRef}
            type="button"
            className={`mmp-chat-thread-btn${showThreads ? ' is-open' : ''}`}
            aria-expanded={showThreads}
            aria-haspopup="menu"
            title="切换或新建对话"
            onClick={() => setShowThreads(v => !v)}
          >
            <span className="mmp-chat-thread-title">{activeThread?.title || 'AI 对话'}</span>
            {threads.length > 1 ? <span className="mmp-chat-count">{threads.length}</span> : null}
            <span className="mmp-model-caret" aria-hidden="true">▾</span>
          </button>
        ) : (
          <b>AI 对话</b>
        )}
        {latestRoute ? <span className="mmp-muted mmp-chat-route">{routeText(latestRoute)}</span> : null}
        <span className="mmp-grow" />
        {onCreateThread ? (
          <button
            type="button"
            className="mmp-x"
            title="新建对话"
            aria-label="新建对话"
            onClick={() => { onCreateThread(); setShowThreads(false) }}
          ><Icon name="plus" size={13} /></button>
        ) : null}
        {messages.length > 0 && !isRunning && onClear ? (
          <button type="button" className="mmp-link mmp-chat-clear" title="清空当前对话记录" onClick={onClear}>清空</button>
        ) : null}
        <button
          type="button"
          className="mmp-x"
          title="收起对话（Esc）"
          aria-label="收起 AI 对话"
          aria-expanded={true}
          onClick={() => setOpen(false)}
        >–</button>
      </div>
      {showThreads && onSelectThread ? (
        <div
          ref={threadPopRef}
          className="mmp-chat-thread-pop"
          role="menu"
          aria-label="对话列表"
          data-mmp-overlay="true"
          onKeyDown={event => rovingKeyDown(event, '[role="menuitemradio"], .mmp-chat-thread-new')}
        >
          {orderedThreads.length ? (
            <div className="mmp-chat-thread-list">
              {orderedThreads.map(thread => {
                const isActive = thread.id === activeThreadId
                return (
                  <div key={thread.id} className={`mmp-chat-thread-row${isActive ? ' is-active' : ''}`}>
                    <button
                      type="button"
                      role="menuitemradio"
                      aria-checked={isActive}
                      className="mmp-chat-thread-main"
                      onClick={() => { onSelectThread(thread.id); setShowThreads(false) }}
                    >
                      <span className="mmp-menu-check" aria-hidden="true">{isActive ? <Icon name="check" size={12} /> : null}</span>
                      <span className="mmp-chat-scope-tag">{thread.scope === 'compose' ? '润色' : '导图'}</span>
                      <span className="mmp-chat-thread-name">{thread.title || '新对话'}</span>
                      <span className="mmp-muted">{thread.messages.length}</span>
                    </button>
                    {onDeleteThread ? (
                      <button
                        type="button"
                        className="mmp-x"
                        disabled={isActive && busy}
                        title={isActive && busy ? '生成中，先停止再删除' : '删除此对话'}
                        aria-label={`删除对话「${thread.title || '新对话'}」`}
                        onClick={() => onDeleteThread(thread.id)}
                      >×</button>
                    ) : null}
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="mmp-muted mmp-chat-thread-empty">还没有历史对话</div>
          )}
          {onCreateThread ? (
            <button
              type="button"
              className="mmp-menu-item mmp-chat-thread-new"
              onClick={() => { onCreateThread(); setShowThreads(false) }}
            >
              <span className="mmp-menu-check" aria-hidden="true"><Icon name="plus" size={12} /></span>
              <span className="mmp-menu-label">新建对话</span>
            </button>
          ) : null}
        </div>
      ) : null}
      <div className="mmp-dock-body mmp-chat-body" ref={bodyRef} onScroll={onScroll}>
        {!messages.length && !showRunCard ? (
          <div className="mmp-chat-empty">
            <p className="mmp-muted">
              {step === 'compose'
                ? '可以让我定向修改、精简或检查当前提示词；满意后点「采用此版」才会生效。'
                : '可以继续追问生成原因，或直接让我补充、修改导图和表格。'}
            </p>
            {onSend ? (
              <div className="mmp-chat-suggestions">
                {quickPrompts.map(prompt => (
                  <button
                    key={prompt}
                    type="button"
                    className="mmp-chat-sug"
                    disabled={isAnyBusy}
                    onClick={() => { stickRef.current = true; onSend(prompt) }}
                  >{prompt}</button>
                ))}
              </div>
            ) : null}
          </div>
        ) : (
          <div className="mmp-chat-list">
            {messages.map(msg => {
              if (msg.role === 'user' && msg.kind === 'action') {
                return (
                  <div key={msg.id} className="mmp-chat-action-pill">
                    <span>✦ {msg.text}</span>
                  </div>
                )
              }
              if (msg.role === 'user') {
                return (
                  <div key={msg.id} className="mmp-chat-msg is-user">
                    <div className="mmp-chat-bubble">{msg.text}</div>
                  </div>
                )
              }
              return (
                <div key={msg.id} className="mmp-chat-msg is-assistant">
                  <div className="mmp-chat-bubble">
                    {msg.reasoning ? (
                      <details className="mmp-dock-notes">
                        <summary>思考过程</summary>
                        <div className="mmp-dock-think">{msg.reasoning}</div>
                      </details>
                    ) : null}
                    {msg.text ? (
                      <div className="mmp-chat-text">{msg.text}</div>
                    ) : msg.status === 'running' ? (
                      <div className="mmp-chat-thinking"><span className="mmp-spinner" /><span>思考中…</span></div>
                    ) : null}
                    {msg.proposal && (onPreviewProposal || onApplyProposal) ? (
                      <div className="mmp-chat-proposal-ops">
                        {onPreviewProposal ? (
                          <button type="button" className="mmp-btn mmp-btn-soft" onClick={() => onPreviewProposal(msg.proposal)}>预览此版</button>
                        ) : null}
                        {onApplyProposal ? (
                          <button type="button" className="mmp-btn mmp-btn-primary" onClick={() => onApplyProposal(msg.proposal)}>采用此版</button>
                        ) : null}
                      </div>
                    ) : null}
                    {msg.changes?.length ? (
                      <div className="mmp-chat-changes">
                        <div className="mmp-dock-items">
                          {msg.changes.map((item, i) => <span key={i} className="mmp-dock-item">{item}</span>)}
                        </div>
                        {msg.kind !== 'action' && msg.status === 'done' ? (
                          <div className="mmp-chat-undo-hint">已应用到画布 · ⌘Z 可撤销</div>
                        ) : null}
                      </div>
                    ) : null}
                    {msg.error ? <div className="mmp-error">{msg.error}</div> : null}
                  </div>
                </div>
              )
            })}
            {showRunCard ? (
              <div className="mmp-chat-msg is-assistant">
                <div className="mmp-chat-bubble">
                  {run.reasoning ? (
                    <details className="mmp-dock-notes">
                      <summary>思考过程</summary>
                      <div className="mmp-dock-think">{run.reasoning}</div>
                    </details>
                  ) : null}
                  {run.explanation ? (
                    <details className="mmp-dock-notes" open>
                      <summary>生成依据</summary>
                      <div className="mmp-dock-explanation">{run.explanation}</div>
                    </details>
                  ) : null}
                  {run.items.length ? (
                    <div className="mmp-dock-items">{run.items.map((item, i) => <span key={i} className="mmp-dock-item">＋ {item}</span>)}</div>
                  ) : run.text && run.key !== COMPOSE_KEY ? (
                    <div className="mmp-dock-think">{run.text.slice(-600)}</div>
                  ) : run.status === 'running' ? (
                    <div className="mmp-chat-thinking"><span className="mmp-spinner" /><span>生成中…</span></div>
                  ) : null}
                  {run.error ? <div className="mmp-error">{run.error}</div> : null}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
      {onSend ? (
        <div className="mmp-chat-composer">
          <textarea
            ref={inputRef}
            className="mmp-textarea mmp-chat-input"
            rows={1}
            value={draft}
            placeholder="继续追问，或让我修改导图 / 表格…"
            aria-label="继续向 AI 提问"
            onChange={event => setDraft(event.target.value)}
            onKeyDown={event => {
              if (event.nativeEvent?.isComposing) return
              if (event.key === 'Enter' && !event.shiftKey && !event.metaKey && !event.ctrlKey) {
                event.preventDefault()
                submit()
              }
            }}
          />
          {isRunning ? (
            <button
              type="button"
              className="mmp-btn mmp-btn-soft mmp-chat-stop"
              title="停止当前请求"
              onClick={() => (onAbort ?? run?.abort)?.()}
            >停止</button>
          ) : (
            <button
              type="button"
              className="mmp-btn mmp-btn-primary mmp-chat-send"
              disabled={!draft.trim()}
              title="发送（Enter）"
              aria-label="发送"
              onClick={submit}
            ><Icon name="send" size={14} /></button>
          )}
        </div>
      ) : null}
    </div>
  )
}
