/**
 * Session-scoped metadata (background notes, conversation context toggles,
 * composer draft synchronization) and global editor libraries.
 */
import {
  MAX_DRAFT_BG, cleanDraft, followDraft, joinBackground,
  normalizeText, removeBackgroundDraft, sessionBackground,
} from '@mindmap-prompt/core/draft.js'
import {
  call, onHistoryChanged, onSessionChanged, onSettingsChanged,
  onTemplatesChanged, useHostResource,
} from './api.js'
import { L } from './i18n.js'
import { useEffect, useMemo, useRef, useState } from './react.js'
import { useTransientStatus } from './uiPrimitives.js'

function draftChangedOf(stored, draft) {
  return (stored.nodes.length > 0 || !!stored.matrix) && !!draft && (stored.draftSeen === undefined
    ? !!stored.title.trim() && !draft.includes(stored.title.trim())
    : normalizeText(stored.draftSeen) !== normalizeText(draft))
}

export function useSessionMeta({ sessionId, context = {}, stored, standalone, update, flash }) {
  const activeSessionRef = useRef(sessionId)
  activeSessionRef.current = sessionId

  // undefined = loading, null = untouched (prefill with autoNotes), string = saved by user
  const [notes, setNotesState] = useState(undefined)
  const [notesStatus, showNotesStatus, clearNotesStatus] = useTransientStatus(2200)
  const notesTimer = useRef(undefined)
  const notesPending = useRef(null)

  const flushPendingNotes = () => {
    clearTimeout(notesTimer.current)
    notesTimer.current = undefined
    const pending = notesPending.current
    if (!pending) return
    notesPending.current = null
    call('save-session-background', { sessionId: pending.sessionId, background: pending.value }).catch(() => {})
  }

  useEffect(() => () => flushPendingNotes(), [sessionId])

  useEffect(() => {
    let live = true
    setNotesState(undefined)
    clearNotesStatus()
    call('session-background', { sessionId }).then(
      value => {
        if (live && notesPending.current?.sessionId !== sessionId) setNotesState(value?.background ?? null)
      },
      () => {
        if (live && notesPending.current?.sessionId !== sessionId) setNotesState(null)
      },
    )
    const off = onSessionChanged(sessionId, (action, value) => {
      if (action === 'save-session-background' && live && notesPending.current?.sessionId !== sessionId) {
        setNotesState(value?.background ?? null)
      }
    })
    return () => { live = false; off() }
  }, [sessionId])

  const setNotes = value => {
    const targetSid = sessionId
    setNotesState(value)
    clearNotesStatus()
    clearTimeout(notesTimer.current)
    notesPending.current = { sessionId: targetSid, value }
    notesTimer.current = setTimeout(() => {
      notesTimer.current = undefined
      if (notesPending.current?.sessionId === targetSid) notesPending.current = null
      call('save-session-background', { sessionId: targetSid, background: value }).then(
        () => { if (activeSessionRef.current === targetSid) showNotesStatus(L('已保存', 'Saved')) },
        error => { if (activeSessionRef.current === targetSid) showNotesStatus(`${L('保存失败：', 'Save failed: ')}${error.message}`, { autoClear: false }) },
      )
    }, 600)
  }

  const [convo, setConvo] = useState(null)
  const withContextRef = useRef(false)
  withContextRef.current = convo?.withContext === true

  useEffect(() => {
    let live = true
    setConvo(null)
    call('session-context', { sessionId }).then(
      value => { if (live) setConvo(value) },
      () => { if (live) setConvo({ available: false, withContext: false }) },
    )
    const off = onSessionChanged(sessionId, (action, value) => {
      if (action === 'save-session-context' && live && value) {
        setConvo(current => current ? { ...current, ...value } : value)
      }
    })
    return () => { live = false; off() }
  }, [sessionId])

  const withDraft = convo?.withDraft !== false
  const setWithDraft = on => {
    const targetSid = sessionId
    const prev = convo?.withDraft
    setConvo(current => ({ ...current, withDraft: on }))
    call('save-session-context', { sessionId: targetSid, withDraft: on }).catch(error => {
      if (activeSessionRef.current === targetSid) setConvo(current => ({ ...current, withDraft: prev }))
      flash(`${L('保存失败：', 'Save failed: ')}${error.message}`, 'error')
    })
  }

  const contextSeq = useRef(0)
  const setWithContext = on => {
    const targetSid = sessionId
    const seq = ++contextSeq.current
    const prev = convo?.withContext === true
    withContextRef.current = on
    setConvo(current => ({ ...current, withContext: on }))
    call('save-session-context', { sessionId: targetSid, withContext: on }).catch(error => {
      if (activeSessionRef.current === targetSid && seq === contextSeq.current) {
        withContextRef.current = prev
        setConvo(current => ({ ...current, withContext: prev }))
      }
      flash(`${L('保存失败：', 'Save failed: ')}${error.message}`, 'error')
    })
    if (on) {
      call('session-context', { sessionId: targetSid }).then(
        value => {
          if (activeSessionRef.current !== targetSid) return
          setConvo(current => ({
            ...value,
            withContext: seq === contextSeq.current ? true : current?.withContext === true,
            withDraft: current?.withDraft !== false,
          }))
        },
        () => {},
      )
    }
  }

  const [outputTemplate] = useHostResource('prompts', onSettingsChanged, {
    initial: undefined,
    map: value => value.prompts.find(p => p.name === 'output')?.content,
    onError: error => console.warn('[mindmap-prompt] read prompt templates failed', error),
  })
  const [templates] = useHostResource('templates', onTemplatesChanged, {
    initial: [],
    map: res => Array.isArray(res?.templates) ? res.templates : [],
    onError: error => console.warn('[mindmap-prompt] list templates failed', error),
  })
  const [history, setHistory] = useHostResource('history', onHistoryChanged, {
    initial: [],
    map: list => Array.isArray(list) ? list : [],
    onError: error => console.warn('[mindmap-prompt] list history failed', error),
  })

  // Derive composer draft, editable background notes, and workspace brief cohesively.
  const draft = cleanDraft(context.draft, stored.delivered)
  const rawDraft = draft ? String(context.draft || '').trim() : ''
  const draftChanged = draftChangedOf(stored, draft)
  const followsComposer = !(stored.nodes.length || stored.matrix) || !draftChanged
  const ownWords = followsComposer && rawDraft ? rawDraft : stored.task || ''
  const autoNotes = sessionBackground(context)
  const notesReady = notes !== undefined
  const defaultNotes = !standalone && withDraft ? joinBackground(autoNotes, ownWords) : autoNotes
  const effectiveNotes = notesReady && notes !== null ? notes : defaultNotes
  const ownNotes = effectiveNotes.trim()
  const taskText = standalone ? (stored.task || '') : ''
  const background = standalone ? joinBackground(ownNotes, taskText) : ownNotes
  const brief = useMemo(() => ({ task: taskText, background: ownNotes }), [taskText, ownNotes])

  const toggleWithDraft = on => {
    setWithDraft(on)
    if (standalone || notes === null || notes === undefined) return
    if (on) {
      if (ownWords && !notes.includes(ownWords.slice(0, MAX_DRAFT_BG))) {
        setNotes(joinBackground(notes, ownWords))
      }
    } else {
      const next = removeBackgroundDraft(notes, ownWords)
      if (next !== notes) setNotes(next)
    }
  }

  useEffect(() => {
    if (context.selection && !stored.nodes.length && !stored.matrix) {
      if (stored.title !== context.selection || stored.draftSeen !== draft) {
        update(d => ({ ...d, title: context.selection, draftSeen: draft }), 'sync')
      }
      return
    }
    if (stored.nodes.length || stored.matrix || stored.draftSeen === draft) return
    const title = followDraft(stored.title, stored.draftSeen, draft)
    update(d => ({ ...d, draftSeen: draft, ...title !== undefined ? { title } : {} }), 'sync')
  }, [draft, context.selection])

  useEffect(() => {
    if (followsComposer && rawDraft && rawDraft !== stored.task) {
      update(d => ({ ...d, task: rawDraft }), '', { history: false })
    }
  }, [rawDraft, followsComposer])

  return {
    draft,
    rawDraft,
    draftChanged,
    followsComposer,
    ownWords,
    notesReady,
    effectiveNotes,
    notesStatus,
    setNotes,
    taskText,
    background,
    brief,
    convo,
    withDraft,
    withContextRef,
    toggleWithDraft,
    setWithContext,
    outputTemplate,
    templates,
    history,
    setHistory,
  }
}
