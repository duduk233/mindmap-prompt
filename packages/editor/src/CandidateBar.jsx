/**
 * Contextual floating bar for a selected mind-map node: guiding question
 * (inline-editable), candidate chips, custom answer input, AI actions,
 * AI-decides toggle, more menu trigger, and next-open jump.
 */
import { h, useEffect, useState } from './react.js'
import { Btn, Icon, InlineEdit } from './common.jsx'
import { isComposingEvent } from './uiPrimitives.js'

/** One-line state badge for a node: 已忽略 / AI 决定. */
export function StateTag({ node }) {
  if (!node.enabled) return <em className="mmp-tag is-muted">已忽略</em>
  if (node.aiDecides) return <em className="mmp-tag is-decide">AI 决定</em>
  return null
}

function OptionChips({ node, ctl }) {
  if (!node.options.length || !node.enabled) return null
  const picked = new Set()
  for (const child of node.children) {
    if (child.enabled) picked.add(child.label.trim())
  }
  return (
    <div className="mmp-chips" aria-label="候选答案">
      {node.options.map((option, index) => {
        const isOn = picked.has(option.trim())
        return (
          <span key={option} className={`mmp-chip${isOn ? ' is-on' : ''}`}>
            <button
              type="button"
              className="mmp-chip-text"
              aria-pressed={isOn}
              onClick={event => {
                event.stopPropagation()
                ctl.toggleAnswer(node.id, option)
              }}
            >
              {index < 9 ? <span className="mmp-chip-num" aria-hidden="true">{index + 1}</span> : null}
              {option}
            </button>
          </span>
        )
      })}
    </div>
  )
}

function canSuggestAnswers(node) {
  return node.enabled && (
    !!node.options.length || (!node.answer && (!node.children.length || !!node.question)) ||
    node.children.some(child => child.answer)
  )
}

/**
 * AI actions for the selected node.
 * On answer nodes, 「往下问」 automatically invokes `concretize` to unpack concrete craft parameters.
 */
export function NodeActions({ node, ctl, children }) {
  const busy = ctl.busy.get(node.id)
  const drillMode = node.answer ? 'concretize' : 'children'
  const drillBusy = busy === 'children' || busy === 'concretize'
  return (
    <div className="mmp-actions" onClick={event => event.stopPropagation()}>
      <Btn
        icon="spark"
        label={drillBusy ? '思考中…' : '往下问'}
        title={node.answer ? '让 AI 把这个回答拆成具体参数或做法（⌘↩）' : '问 AI：这里还可以从哪些方面细化（⌘↩）'}
        disabled={!!busy}
        onClick={() => ctl.ai(node.id, drillMode)}
      />
      {canSuggestAnswers(node) ? (
        <Btn
          icon="layers"
          label={busy === 'values' ? '思考中…' : node.options.length ? '换候选' : 'AI 给候选'}
          title="让 AI 推荐可直接选用的候选回答"
          disabled={!!busy}
          onClick={() => ctl.ai(node.id, 'values')}
        />
      ) : null}
      {children}
    </div>
  )
}

/**
 * Compact contextual bar for the selected node.
 */
export function CandidateBar({ node, ctl, editingQuestion, onStartEditQuestion, onStopEditQuestion, onBlurInput, onMore, onNext }) {
  const leaf = !node.children.length
  const [customAnswer, setCustomAnswer] = useState('')

  useEffect(() => {
    setCustomAnswer('')
  }, [node.id])

  const commitCustomAnswer = () => {
    const trimmed = customAnswer.trim()
    if (!trimmed) return
    ;(ctl.addAnswer || ctl.toggleAnswer)(node.id, trimmed)
    setCustomAnswer('')
  }

  return (
    <div className="mmp-cand-bar" onClick={event => event.stopPropagation()}>
      {editingQuestion ? (
        <InlineEdit
          key={node.id}
          className="mmp-input mmp-cand-q-input"
          value={node.question || ''}
          placeholder="输入引导问句…"
          ariaLabel="引导问句"
          selectOnFocus={false}
          onFinish={next => {
            if (next !== undefined) ctl.patch(node.id, { question: next })
            onStopEditQuestion?.()
            onBlurInput?.()
          }}
        />
      ) : node.question ? (
        <button
          type="button"
          className="mmp-cand-question"
          title="点击编辑引导问句"
          onClick={onStartEditQuestion}
        >
          {node.question}
        </button>
      ) : null}
      {node.options.length ? <OptionChips node={node} ctl={ctl} /> : null}
      {!node.answer && node.enabled ? (
        <div className="mmp-cand-custom">
          <input
            className="mmp-input mmp-cand-custom-input"
            value={customAnswer}
            placeholder="输入自己的答案，按 ↩ 添加"
            aria-label="输入自定义答案"
            onChange={event => setCustomAnswer(event.target.value)}
            onKeyDown={event => {
              event.stopPropagation()
              if (isComposingEvent(event)) return
              if (event.key === 'Enter') {
                event.preventDefault()
                commitCustomAnswer()
              } else if (event.key === 'Escape') {
                event.preventDefault()
                event.currentTarget.blur()
                onBlurInput?.()
              }
            }}
          />
          {customAnswer.trim() ? (
            <button
              type="button"
              className="mmp-btn mmp-btn-primary mmp-cand-custom-add"
              onClick={commitCustomAnswer}
            >添加</button>
          ) : null}
        </div>
      ) : null}
      <NodeActions node={node} ctl={ctl}>
        {leaf && node.enabled ? (
          <Btn
            icon="dice"
            label="交给 AI"
            title="不确定：交给执行任务的 AI 按上下文决定"
            active={!!node.aiDecides}
            onClick={() => ctl.toggleAiDecides(node.id)}
          />
        ) : null}
        {onMore ? (
          <Btn icon="more" title="更多操作（右键节点也可打开）" onClick={onMore} />
        ) : null}
        {onNext ? (
          <button type="button" className="mmp-btn mmp-btn-soft mmp-next" title="跳到下一个还没回答的项" onClick={onNext}>
            <span>下一个</span><Icon name="arrow" size={12} />
          </button>
        ) : null}
      </NodeActions>
    </div>
  )
}
