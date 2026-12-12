/**
 * Contextual floating bar for a selected mind-map node: guiding question
 * (inline-editable), candidate chips, custom answer input, AI actions,
 * AI-decides toggle, more menu trigger, and next-open jump.
 */
import { h, useEffect, useState } from './react.js'
import { Btn, Icon, InlineEdit } from './common.jsx'
import { useT } from './i18n.js'
import { isComposingEvent } from './uiPrimitives.js'

/** One-line state badge for a node: Ignored / Let AI decide. */
export function StateTag({ node }) {
  const t = useT()
  if (!node.enabled) return <em className="mmp-tag is-muted">{t('已忽略', 'Ignored')}</em>
  if (node.aiDecides) return <em className="mmp-tag is-decide">{t('AI 决定', 'AI decides')}</em>
  return null
}

function OptionChips({ node, ctl }) {
  const t = useT()
  if (!node.options.length || !node.enabled) return null
  const picked = new Set()
  for (const child of node.children) {
    if (child.enabled) picked.add(child.label.trim())
  }
  return (
    <div className="mmp-chips" aria-label={t('候选答案', 'Candidate options')}>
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
 * On answer nodes, Drill Down automatically invokes `concretize` to unpack concrete craft parameters.
 */
export function NodeActions({ node, ctl, children }) {
  const t = useT()
  const busy = ctl.busy.get(node.id)
  const drillMode = node.answer ? 'concretize' : 'children'
  const drillBusy = busy === 'children' || busy === 'concretize'
  return (
    <div className="mmp-actions" onClick={event => event.stopPropagation()}>
      <Btn
        icon="spark"
        label={drillBusy ? t('思考中…', 'Thinking…') : t('往下问', 'Expand')}
        title={node.answer ? t('让 AI 把这个回答拆成具体参数或做法（⌘↩）', 'Break this answer down into concrete parameters (⌘↩)') : t('问 AI：这里还可以从哪些方面细化（⌘↩）', 'Ask AI to expand sub-dimensions here (⌘↩)')}
        disabled={!!busy}
        onClick={() => ctl.ai(node.id, drillMode)}
      />
      {canSuggestAnswers(node) ? (
        <Btn
          icon="layers"
          label={busy === 'values' ? t('思考中…', 'Thinking…') : node.options.length ? t('换候选', 'More options') : t('AI 给候选', 'Suggest options')}
          title={t('让 AI 推荐可直接选用的候选回答', 'Ask AI for concrete candidate options')}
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
  const t = useT()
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
          placeholder={t('输入引导问句…', 'Enter guiding question…')}
          ariaLabel={t('引导问句', 'Guiding question')}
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
          title={t('点击编辑引导问句', 'Click to edit guiding question')}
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
            placeholder={t('输入自己的答案，按 ↩ 添加', 'Type your own answer, press ↩ to add')}
            aria-label={t('输入自定义答案', 'Custom answer')}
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
            >{t('添加', 'Add')}</button>
          ) : null}
        </div>
      ) : null}
      <NodeActions node={node} ctl={ctl}>
        {leaf && node.enabled ? (
          <Btn
            icon="dice"
            label={t('交给 AI', 'Let AI decide')}
            title={t('不确定：交给执行任务的 AI 按上下文决定', 'Unsure: let the downstream model decide consistently with your tree')}
            active={!!node.aiDecides}
            onClick={() => ctl.toggleAiDecides(node.id)}
          />
        ) : null}
        {onMore ? (
          <Btn icon="more" title={t('更多操作（右键节点也可打开）', 'More actions (or right-click node)')} onClick={onMore} />
        ) : null}
        {onNext ? (
          <button type="button" className="mmp-btn mmp-btn-soft mmp-next" title={t('跳到下一个还没回答的项', 'Jump to next open item')} onClick={onNext}>
            <span>{t('下一个', 'Next')}</span><Icon name="arrow" size={12} />
          </button>
        ) : null}
      </NodeActions>
    </div>
  )
}
