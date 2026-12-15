/**
 * Top-level prompt editor controller and generation orchestrator.
 */
import { followDraft } from '@mindmap-prompt/core/draft.js'
import { createDoc, hasMatrixStructure, matrixDrafts, matrixProgress } from '@mindmap-prompt/core/model.js'
import { composeFallback, resolveOutputSource } from '@mindmap-prompt/core/render.js'
import { AiDock } from './AiDock.jsx'
import { call } from './api.js'
import { archiveAndClear, buildHistoryEntry } from './archive.js'
import { clearChat } from './chatStore.js'
import { copyFromBrowser } from './clipboard.js'
import { Btn, Icon } from './common.jsx'
import { ComposeStep } from './ComposeStep.jsx'
import { CHAT_KEY, COMPOSE_KEY, MATRIX_KEY, ROOT_ID } from './constants.js'
import { createMapActions } from './createMapActions.js'
import { createMatrixActions } from './createMatrixActions.js'
import { useLocale, useT } from './i18n.js'
import { MapStep } from './MapStep.jsx'
import { ModelMenu } from './ModelMenu.jsx'
import { Fragment, h, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from './react.js'
import { Starter, TableHero } from './StarterPanels.jsx'
import { readLocal, writeLocal } from './storage.js'
import { clearArchivedNotice, getDocEntry, redo, setDoc, subscribe, undo } from './store.js'
import { isComposingEvent } from './uiPrimitives.js'
import { useAiStream } from './useAiStream.js'
import { useChatAndPolish } from './useChatAndPolish.js'
import { useLibraryActions } from './useLibraryActions.js'
import { useSessionMeta } from './useSessionMeta.js'
import { ArchivedBanner, ContextBar, DraftBanner } from './WorkspaceChrome.jsx'

export function Editor({
  sessionId, context = {}, onDeliver, afterDeliver, onClose, onBusy, copyText = copyFromBrowser,
  canSend = true, sendLabel, sendTitle, fillLabel, fillTitle,
  standalone, embedded, largeWindow, onToggleSize, getModel,
}) {
  const locale = useLocale()
  const t = useT()
  const resolvedSendLabel = sendLabel ?? t('直接发送', 'Send')
  const read = useCallback(() => getDocEntry(sessionId), [sessionId])
  const entry = useSyncExternalStore(useCallback(listener => subscribe(sessionId, listener), [sessionId]), read, read)
  const provisional = useMemo(() => createDoc({ title: context.selection || '' }), [sessionId])
  const stored = entry.doc ?? provisional

  const [toast, setToast] = useState(null)
  const toastTimer = useRef(undefined)
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const flash = useCallback((text, kind = 'info', restore) => {
    clearTimeout(toastTimer.current)
    const item = { text, kind, restore }
    setToast(item)
    toastTimer.current = setTimeout(() => {
      setToast(current => current === item ? null : current)
    }, kind === 'error' || restore ? 7000 : 2600)
  }, [])

  const docRef = useRef(stored)
  const update = useCallback(
    (fn, tag, options) => setDoc(sessionId, current => fn(current ?? docRef.current), tag, options),
    [sessionId],
  )

  const {
    draft, rawDraft, draftChanged, followsComposer, ownWords,
    notesReady, effectiveNotes, notesStatus, setNotes,
    taskText, background, brief, convo, withContextRef,
    insertDraft, insertFirstPrompt, insertTemplate, draftIncluded, firstPromptIncluded, setWithContext,
    outputTemplate, templates, history, setHistory,
  } = useSessionMeta({ sessionId, context, stored, standalone, update, flash })

  const briefRef = useRef(brief)
  briefRef.current = brief

  const doc = useMemo(() => ({ ...stored, background }), [stored, background])
  docRef.current = doc

  const [view, setViewState] = useState(() => readLocal('view') === 'grid' ? 'grid' : 'map')
  const [selectedId, setSelectedId] = useState(() => !doc.nodes.length && !doc.matrix ? ROOT_ID : null)
  const selectedIdRef = useRef(selectedId)
  selectedIdRef.current = selectedId
  const [delivering, setDelivering] = useState(false)
  const deliveryLock = useRef(false)
  const [editRequest, setEditRequest] = useState(null)
  const [wantColumns, setWantColumns] = useState('')
  const [chatOpen, setChatOpen] = useState(false)
  const rootRef = useRef(null)

  const currentPromptText = useCallback((d = docRef.current) => d.composedEdited === true ? d.composed : composeFallback(d, {
    task: briefRef.current.task,
    background: briefRef.current.background,
    outputSource: resolveOutputSource(d, view),
    template: outputTemplate,
    locale,
  }), [outputTemplate, view, locale])

  const aiStream = useAiStream({ sessionId, getModel, withContextRef, onBusy, flash })
  const { busy, run, setRun, abortKey, stopAll } = aiStream

  const {
    live, polishDraft, setPolishDraft, clearPolishState, runTrackedStream, ensureComposeThread,
    polish, acceptPolish, abortPolish, sendChat,
  } = useChatAndPolish({
    sessionId, docRef, view, selectedIdRef, setSelectedId,
    update, currentPromptText, flash, aiStream,
  })

  useEffect(() => { clearPolishState() }, [stored.id, clearPolishState])

  const { ai, ctl } = createMapActions({
    sessionId, docRef, draft, update, runStream: runTrackedStream,
    busy, flash, setSelectedId, editRequest, setEditRequest,
  })

  const mctl = createMatrixActions({
    docRef, stored, draft, wantColumns, update, runStream: runTrackedStream, flash,
  })

  // Global undo/redo (⌘Z / ⇧⌘Z / Ctrl+Y) across mind map, matrix, and compose views.
  useEffect(() => {
    const onKey = event => {
      const root = rootRef.current
      const target = event.target
      if (!root || event.defaultPrevented) return
      if (!(root.contains(target) || target === root.closest('[data-mmp-undo-scope]'))) return
      const isTextField = /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName)
      const isComposeTextarea = !!target?.hasAttribute?.('data-mmp-compose-editor')
      if (isTextField && !isComposeTextarea) return
      undoKeys(event, sessionId)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [sessionId])

  const setView = next => {
    setViewState(next)
    writeLocal('view', next)
  }

  const resetDoc = nextView => {
    stopAll()
    clearChat(sessionId, { all: true })
    clearPolishState()
    update(d => {
      const { pendingSend: _, outputSource: __, markUnfilledAsAi: ___, composedEdited: ____, ...rest } = d
      return {
        ...rest,
        title: followDraft(d.title, d.draftSeen, draft) ?? '',
        nodes: [],
        step: 'map',
        composed: '',
        draftSeen: draft,
        matrix: null,
        task: rawDraft || (String(context.draft || '').trim() ? d.task : undefined),
      }
    })
    setSelectedId(null)
    if (nextView) setView(nextView)
    if ((nextView ?? view) === 'map') setEditRequest(ROOT_ID)
  }

  const restart = () => {
    resetDoc('map')
    flash(t('已清空画布，按 ⌘Z 可恢复', 'Canvas cleared (⌘Z to undo)'))
  }
  const restartFromDraft = () => {
    resetDoc()
    flash(t('已按输入框的新内容重新开始，按 ⌘Z 可撤销', 'Restarted from updated composer draft (⌘Z to undo)'))
  }
  const keepMap = () => update(d => ({ ...d, draftSeen: draft }))

  const deliver = async (text, mode) => {
    if (deliveryLock.current || !text.trim()) return
    deliveryLock.current = true
    setDelivering(true)
    const snapshot = getDocEntry(sessionId).doc
    try {
      const result = await onDeliver(text, mode)
      if (!result) return
      if (mode === 'send' && result !== 'pending') {
        try {
          if (getDocEntry(sessionId).doc === snapshot) {
            if (taskText && taskText !== snapshot?.task) update(d => ({ ...d, task: taskText }), '', { history: false })
            await archiveAndClear(sessionId, text, { notice: true })
            if (!getDocEntry(sessionId).doc?.nodes.length) setSelectedId(null)
          } else if (snapshot) {
            await call('save-history', { entry: buildHistoryEntry(snapshot, sessionId, text) })
          }
        } catch (error) {
          flash(t(`已发送，历史保存失败，画布仍保留：${error.message}`, `Sent, but saving history failed (canvas kept): ${error.message}`), 'error')
          return
        }
      } else if (!standalone) {
        update(
          d => ({ ...d, ...taskText ? { task: taskText } : {}, delivered: text, pendingSend: true }),
          '',
          { history: false },
        )
      }
      afterDeliver?.()
    } catch (error) {
      flash(error?.message || String(error), 'error')
    } finally {
      deliveryLock.current = false
      setDelivering(false)
    }
  }

  const library = useLibraryActions({
    docRef, draft, ownWords, update, setView, setSelectedId, setHistory, clearPolishState, flash,
  })

  const started = doc.nodes.length > 0 || busy.has(ROOT_ID)
  const libraryProps = {
    history,
    templates,
    onLoadHistory: library.loadHistory,
    onPinHistory: library.pinHistoryAsTemplate,
    onRemoveHistory: library.removeHistory,
    onApplyTemplate: library.applyTemplate,
  }
  const starter = started ? null : (
    <Starter
      doc={doc}
      draft={ownWords}
      update={update}
      onExpand={() => ai(null, 'children')}
      libraryProps={libraryProps}
    />
  )
  const matrixFilled = matrixProgress(doc.matrix).filled + matrixDrafts(doc.matrix)
  const tableHero = (
    <TableHero
      doc={doc}
      draft={ownWords}
      started={!!doc.matrix}
      filledCount={matrixFilled}
      busy={busy.has(MATRIX_KEY)}
      wantColumns={wantColumns}
      onWantColumns={setWantColumns}
      ctl={ctl}
      mctl={mctl}
      onExpand={mctl.generate}
      copyText={copyText}
      flash={flash}
      libraryProps={libraryProps}
    />
  )

  const goCompose = () => {
    const source = resolveOutputSource(docRef.current, view)
    update(d => ({ ...d, step: 'compose', outputSource: source }))
  }

  const showArchivedBanner = !!entry.archivedTitle && !doc.nodes.length && !hasMatrixStructure(doc.matrix) && entry.past.length > 0

  const topRight = (
    <Fragment>
      <ModelMenu sessionId={sessionId} getModel={getModel} flash={flash} />
      {onToggleSize ? (
        <Btn icon={largeWindow ? 'minimize' : 'maximize'} title={largeWindow ? t('缩小工作台', 'Compact window') : t('放大工作台', 'Expand window')} onClick={onToggleSize} />
      ) : null}
      {onClose ? (
        <button type="button" className="mmp-btn mmp-btn-icon mmp-close-btn" title={t('关闭（Esc）', 'Close (Esc)')} aria-label={t('关闭', 'Close')} onClick={onClose}>
          <Icon name="close" size={14} />
        </button>
      ) : null}
    </Fragment>
  )

  return (
    <div ref={rootRef} className={`mmp-root${embedded ? ' is-embedded' : ''}`}>
      {draftChanged ? <DraftBanner draft={draft} title={doc.title} onRestart={restartFromDraft} onKeep={keepMap} /> : null}
      {!draftChanged && showArchivedBanner ? (
        <ArchivedBanner
          title={entry.archivedTitle}
          onUndo={() => undo(sessionId)}
          onDismiss={() => clearArchivedNotice(sessionId)}
        />
      ) : null}
      {doc.step === 'map' ? (
        <MapStep
          doc={doc}
          brief={brief}
          outputTemplate={outputTemplate}
          ctl={ctl}
          mctl={mctl}
          view={view}
          setView={setView}
          selectedId={selectedId}
          onSelect={setSelectedId}
          canUndo={entry.past.length > 0}
          canRedo={entry.future.length > 0}
          onSaveTemplate={library.saveCurrentAsTemplate}
          onRestart={restart}
          onNext={goCompose}
          onDeliver={deliver}
          delivering={delivering}
          fillLabel={fillLabel}
          fillTitle={fillTitle}
          copyText={copyText}
          flash={flash}
          starter={starter}
          tableHero={tableHero}
          topRight={topRight}
          contextBar={
            <ContextBar
              notes={effectiveNotes}
              notesLoading={!notesReady}
              onNotes={setNotes}
              status={notesStatus}
              task={standalone ? (stored.task || '') : ''}
              onTask={standalone ? task => update(d => ({ ...d, task }), 'task') : undefined}
              draftText={rawDraft}
              composerHasDelivered={!!String(context.draft || '').trim() && !draft}
              onInsertDraft={insertDraft}
              draftIncluded={draftIncluded}
              convo={convo}
              onWithContext={setWithContext}
              onInsertFirstPrompt={insertFirstPrompt}
              firstPromptIncluded={firstPromptIncluded}
              templates={templates}
              onInsertTemplate={insertTemplate}
            />
          }
        />
      ) : (
        <ComposeStep
          doc={doc}
          brief={brief}
          view={view}
          outputTemplate={outputTemplate}
          update={update}
          canUndo={entry.past.length > 0}
          canRedo={entry.future.length > 0}
          onUndo={ctl.undo}
          onRedo={ctl.redo}
          onAcceptDrafts={mctl.acceptDrafts}
          busy={busy.has(COMPOSE_KEY)}
          live={live}
          polishDraft={polishDraft}
          onPolish={polish}
          onAcceptPolish={acceptPolish}
          onDiscardPolish={clearPolishState}
          onRefinePolish={() => {
            ensureComposeThread(doc.title.trim())
            setChatOpen(true)
          }}
          onAbortPolish={abortPolish}
          onBack={() => update(d => ({ ...d, step: 'map' }))}
          onRestart={restart}
          onDeliver={deliver}
          delivering={delivering}
          canSend={!standalone && canSend}
          sendLabel={resolvedSendLabel}
          sendTitle={sendTitle}
          fillLabel={fillLabel}
          fillTitle={fillTitle}
          copyText={copyText}
          flash={flash}
          topRight={topRight}
        />
      )}
      <AiDock
        sessionId={sessionId}
        scopeRootRef={rootRef}
        run={run}
        open={chatOpen}
        onOpenChange={setChatOpen}
        step={doc.step}
        busy={busy.has(CHAT_KEY)}
        polishBusy={busy.has(COMPOSE_KEY)}
        activeView={view}
        hasContent={!!(doc.nodes.length || doc.matrix)}
        hasKeyword={!!doc.title.trim()}
        onSend={sendChat}
        onAbort={() => {
          if (busy.has(CHAT_KEY)) abortKey(CHAT_KEY)
          else run?.abort?.()
        }}
        onPreviewProposal={proposal => {
          setPolishDraft(prev => ({ text: proposal, base: prev?.base ?? currentPromptText() }))
          if (docRef.current.step !== 'compose') update(cur => ({ ...cur, step: 'compose' }), '', { history: false })
        }}
        onApplyProposal={proposal => {
          acceptPolish(proposal)
          if (docRef.current.step !== 'compose') update(cur => ({ ...cur, step: 'compose' }), '', { history: false })
        }}
        onClose={() => setRun(null)}
      />
      {toast ? (
        <div className={`mmp-toast is-${toast.kind}`} role="status">
          {toast.text}
          {toast.restore ? (
            <button
              type="button"
              className="mmp-link"
              onClick={() => {
                if (toast.restore()) setToast(null)
                else flash(t('画布已有后续修改，可从工具栏逐步撤销', 'Canvas changed since then; use toolbar Undo'))
              }}
            >{t('撤销', 'Undo')}</button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function undoKeys(event, sessionId) {
  if (!(event.metaKey || event.ctrlKey) || event.altKey || isComposingEvent(event)) return
  const key = event.key.toLowerCase()
  if (key === 'z') {
    event.preventDefault()
    event.shiftKey ? redo(sessionId) : undo(sessionId)
  } else if (key === 'y' && !event.shiftKey) {
    event.preventDefault()
    redo(sessionId)
  }
}
