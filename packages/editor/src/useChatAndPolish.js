/**
 * Manages AI follow-up chat threads, live streaming action logs, and
 * non-destructive AI polish draft generation/review.
 */
import { applyChatEventToDoc } from '@mindmap-prompt/core/chat.js'
import { AI_DECIDES, AI_DECIDES_EN, findNode, newId } from '@mindmap-prompt/core/model.js'
import { outlineText, renderMatrix } from '@mindmap-prompt/core/render.js'
import { appendChat, createThread, getChatEntry, patchChat, selectThread } from './chatStore.js'
import { CHAT_KEY, COMPOSE_KEY, ROOT_ID } from './constants.js'
import { L, getLocale } from './i18n.js'
import { useCallback, useRef, useState } from './react.js'

export function useChatAndPolish({
  sessionId,
  docRef,
  view,
  selectedIdRef,
  setSelectedId,
  update,
  currentPromptText,
  flash,
  aiStream,
}) {
  const { busy, runStream, abortKey } = aiStream
  const [polishDraft, setPolishDraft] = useState(null)
  const [live, setLive] = useState('')
  const polishSeqRef = useRef(0)

  const clearPolishState = useCallback(() => {
    setPolishDraft(null)
    setLive('')
  }, [])

  const findScopeThread = useCallback(scope => {
    const cur = getChatEntry(sessionId)
    const active = cur.threads.find(t => t.id === cur.activeThreadId)
    if (active?.scope === scope) return active.id
    for (let i = cur.threads.length - 1; i >= 0; i--) {
      if (cur.threads[i].scope === scope) return cur.threads[i].id
    }
    return undefined
  }, [sessionId])

  const recordActionFinish = useCallback(snap => {
    if (snap.action !== 'suggest' && snap.action !== 'matrix') return
    if (!snap.items.length && snap.status !== 'done' && snap.status !== 'error') return
    const summary = snap.status === 'error'
      ? (snap.error || L('生成失败', 'Generation failed'))
      : snap.explanation || (snap.items.length ? L(`已生成 ${snap.items.length} 项`, `Generated ${snap.items.length} items`) : L('已完成', 'Done'))
    const now = Date.now()
    appendChat(sessionId, [
      { id: newId('cu-'), role: 'user', kind: 'action', text: snap.title, at: now },
      {
        id: newId('ca-'), role: 'assistant', kind: 'action', text: summary,
        reasoning: snap.reasoning || '', route: snap.route || null,
        changes: snap.items || [], status: snap.status, error: snap.error || '', at: now,
      },
    ], { threadId: findScopeThread('map'), scope: 'map', title: snap.title })
  }, [sessionId, findScopeThread])

  const runTrackedStream = useCallback(
    (key, mode, title, action, body, onItem) => runStream(key, mode, title, action, body, onItem, { onFinish: recordActionFinish }),
    [runStream, recordActionFinish],
  )

  const ensureComposeThread = titleHint => {
    const existingId = findScopeThread('compose')
    if (existingId) {
      selectThread(sessionId, existingId)
      return existingId
    }
    const label = titleHint ? L(`润色「${String(titleHint).slice(0, 12)}」`, `Polish "${String(titleHint).slice(0, 16)}"`) : L('润色微调', 'Polish')
    return createThread(sessionId, { scope: 'compose', title: label })
  }

  const polish = async source => {
    const d = docRef.current
    if (busy.has(CHAT_KEY)) abortKey(CHAT_KEY)
    const seq = ++polishSeqRef.current
    setPolishDraft(null)
    setLive('')
    const threadId = ensureComposeThread(d.title.trim())
    const done = await runStream(
      COMPOSE_KEY,
      'compose',
      L('AI 润色', 'AI Polish'),
      'compose',
      { keyword: d.title, source, includeDecideMarker: source.includes(AI_DECIDES) || source.includes(AI_DECIDES_EN) },
      undefined,
      {
        onDelta: (kind, chunk, signal) => {
          if (kind === 'text' && !signal.aborted && polishSeqRef.current === seq) {
            setLive(prev => prev + chunk)
          }
        },
      },
    )
    if (polishSeqRef.current === seq) setLive('')
    if (!done?.prompt) return
    setPolishDraft({ text: done.prompt, base: source })
    if (!getChatEntry(sessionId).threads.some(t => t.id === threadId)) return
    const now = Date.now()
    appendChat(sessionId, [
      { id: newId('cu-'), role: 'user', kind: 'action', text: d.title.trim() ? L(`AI 润色「${d.title.trim()}」`, `AI Polish "${d.title.trim()}"`) : L('AI 润色当前提示词', 'AI Polish current prompt'), at: now },
      {
        id: newId('ca-'), role: 'assistant', kind: 'action',
        text: L('已生成润色建议，可在主区对比后决定是否采用，或直接告诉我哪里需要继续微调。', 'Polish proposal ready. Review the diff above before accepting, or tell me what else to adjust.'),
        proposal: done.prompt, status: 'done', at: now,
      },
    ], { threadId, scope: 'compose' })
  }

  const acceptPolish = nextText => {
    const text = String(nextText ?? '')
    if (!text.trim()) return
    update(current => ({ ...current, composed: text }))
    clearPolishState()
    flash(L('已采用润色结果（⌘Z 可撤销）', 'Applied polished prompt (⌘Z to undo)'))
  }

  const abortPolish = () => {
    polishSeqRef.current += 1
    abortKey(COMPOSE_KEY)
    setLive('')
  }

  const sendChat = async rawText => {
    const message = String(rawText || '').trim()
    if (!message || busy.has(CHAT_KEY)) return
    const d = docRef.current
    const inCompose = d.step === 'compose'
    if (inCompose && busy.has(COMPOSE_KEY)) abortPolish()
    const scope = inCompose ? 'compose' : 'map'
    const stateBefore = getChatEntry(sessionId)
    const activeThread = stateBefore.threads.find(t => t.id === stateBefore.activeThreadId)
    const targetThreadId = activeThread
      ? activeThread.id
      : createThread(sessionId, { scope, title: message.slice(0, 18) })
    const targetThread = getChatEntry(sessionId).threads.find(t => t.id === targetThreadId)
    const prior = (targetThread?.messages || [])
      .filter(m => m.status !== 'running' && (m.text || m.changes?.length))
      .slice(-16)
      .map(m => ({
        role: m.role,
        text: m.kind === 'action' && m.changes?.length
          ? `${m.text}（${m.changes.slice(0, 12).join('、')}）`
          : m.proposal
            ? `${m.text}\n[已生成版本摘要：${m.proposal.slice(0, 300)}]`
            : m.text,
      }))
    const hit = selectedIdRef.current && selectedIdRef.current !== ROOT_ID
      ? findNode(d.nodes, selectedIdRef.current)
      : undefined
    const selectedPath = hit ? [...hit.path.map(p => p.label), hit.node.label] : []
    const request = {
      message,
      history: prior,
      activeView: inCompose ? 'compose' : view,
      keyword: d.title,
      background: d.background,
      outline: inCompose ? '' : outlineText(d.nodes, 0, undefined, getLocale()),
      table: inCompose ? '' : renderMatrix(d.matrix, { locale: getLocale() }),
      draft: inCompose ? currentPromptText(d) : '',
      proposed: inCompose ? (polishDraft?.text || '') : '',
      rowHeader: inCompose ? '' : (d.matrix?.rowHeader || ''),
      columns: inCompose ? [] : (d.matrix?.columns || []).map(c => c.label.trim()).filter(Boolean),
      rows: inCompose ? [] : (d.matrix?.rows || []).map(r => r.label.trim()).filter(Boolean),
      selectedPath: inCompose ? [] : selectedPath,
    }
    const now = Date.now()
    const assistantMsgId = newId('ca-')
    appendChat(sessionId, [
      { id: newId('cu-'), role: 'user', kind: 'chat', text: message, at: now },
      { id: assistantMsgId, role: 'assistant', kind: 'chat', text: '', reasoning: '', route: null, changes: [], status: 'running', error: '', at: now },
    ], { threadId: targetThreadId, scope })

    const refs = new Map()
    let appliedCount = 0
    let draftedPrompt = ''
    await runStream(
      CHAT_KEY,
      'chat',
      L('AI 对话', 'AI Chat'),
      'chat',
      request,
      (event, runId) => {
        if (event.type === 'reply') {
          const piece = String(event.text || '').trim()
          if (!piece) return
          patchChat(sessionId, assistantMsgId, msg => ({
            ...msg,
            text: msg.text ? `${msg.text}\n\n${piece}` : piece,
          }), targetThreadId)
          return
        }
        if (event.type === 'chat_draft') {
          const nextDraft = String(event.text || '').trim()
          if (!nextDraft) return
          draftedPrompt = nextDraft
          setPolishDraft(prev => ({ text: nextDraft, base: prev?.base || currentPromptText(docRef.current) }))
          patchChat(sessionId, assistantMsgId, msg => ({ ...msg, proposal: nextDraft }), targetThreadId)
          return
        }
        let change
        let removedSelected = false
        update(current => {
          const res = applyChatEventToDoc(current, event, { refs, selectedId: selectedIdRef.current })
          change = res.change
          removedSelected = res.removedSelected === true
          return res.doc
        }, `ai:${runId}`)
        if (removedSelected) setSelectedId(null)
        if (change) {
          appliedCount += 1
          patchChat(sessionId, assistantMsgId, msg => ({
            ...msg,
            changes: [...(msg.changes || []), change],
          }), targetThreadId)
        }
      },
      {
        onRoute: route => patchChat(sessionId, assistantMsgId, msg => ({ ...msg, route }), targetThreadId),
        onDelta: (kind, chunk) => {
          if (kind !== 'reasoning') return
          patchChat(sessionId, assistantMsgId, msg => ({
            ...msg,
            reasoning: ((msg.reasoning || '') + chunk).slice(-6000),
          }), targetThreadId)
        },
        onFinish: snap => {
          patchChat(sessionId, assistantMsgId, msg => ({
            ...msg,
            status: snap.status,
            error: snap.error || '',
            ...(!msg.text && snap.status === 'done'
              ? (draftedPrompt
                  ? { text: L('已生成新版润色建议，可在上方对比后决定是否采用。', 'Updated polish proposal ready to review above.') }
                  : appliedCount > 0
                    ? { text: L(`已按你的要求更新画布（共 ${appliedCount} 项改动）。`, `Updated canvas with ${appliedCount} ${appliedCount === 1 ? 'change' : 'changes'}.`) }
                    : {})
              : {}),
          }), targetThreadId)
          if (draftedPrompt && snap.status === 'done') {
            if (docRef.current.step !== 'compose') update(cur => ({ ...cur, step: 'compose' }), '', { history: false })
            flash(L('已生成新版润色建议，确认后可点「采用此版」', 'Updated polish proposal ready — click Accept to apply'))
          } else if (appliedCount > 0 && snap.status === 'done') {
            flash(L(`已按追问更新画布（${appliedCount} 项，⌘Z 可撤销）`, `Updated canvas (${appliedCount} ${appliedCount === 1 ? 'change' : 'changes'}, ⌘Z to undo)`))
          }
        },
      },
    )
  }

  return {
    live,
    polishDraft,
    setPolishDraft,
    clearPolishState,
    runTrackedStream,
    ensureComposeThread,
    polish,
    acceptPolish,
    abortPolish,
    sendChat,
  }
}
