/**
 * Manages concurrent AI streaming calls, abort controllers, frame-batched
 * deltas, and compact AiDock run state without domain-specific coupling.
 */
import { summarizeStreamEvent } from '@mindmap-prompt/core/generation.js'
import { generate } from './api.js'
import { getLocale } from './i18n.js'
import { getSessionChoice } from './modelHelpers.js'
import { useEffect, useRef, useState } from './react.js'

export function useAiStream({ sessionId, getModel, withContextRef, onBusy, flash }) {
  const [busy, setBusy] = useState(() => new Map())
  const [run, setRun] = useState(null)
  const aborts = useRef(new Map())
  const dismissTimer = useRef(undefined)
  const seqRef = useRef(0)

  const isBusy = busy.size > 0
  useEffect(() => { onBusy?.(isBusy) }, [isBusy])

  useEffect(() => () => {
    clearTimeout(dismissTimer.current)
    for (const controller of aborts.current.values()) controller.abort()
    aborts.current.clear()
  }, [])

  const setBusyKey = (key, mode) => setBusy(prev => {
    const next = new Map(prev)
    if (mode) next.set(key, mode)
    else next.delete(key)
    return next
  })

  const abortKey = key => aborts.current.get(key)?.abort()

  const stopAll = () => {
    clearTimeout(dismissTimer.current)
    for (const controller of aborts.current.values()) controller.abort()
    aborts.current.clear()
    setBusy(new Map())
    setRun(null)
  }

  const runStream = async (key, mode, title, action, body, onItem, hooks) => {
    clearTimeout(dismissTimer.current)
    aborts.current.get(key)?.abort()
    const controller = new AbortController()
    aborts.current.set(key, controller)
    setBusyKey(key, mode)
    const id = `${key}:${Date.now()}:${++seqRef.current}`
    const snap = {
      id, key, action, mode, title,
      status: 'running', route: null, buffered: false,
      reasoning: '', explanation: '', text: '', items: [], error: '',
      abort: () => controller.abort(),
    }
    const patchRun = fn => {
      Object.assign(snap, fn(snap))
      setRun(current => current?.id === id ? fn(current) : current)
    }
    setRun({ ...snap })

    let pendingReasoning = ''
    let pendingText = ''
    let rafId = 0
    const flushDeltas = () => {
      rafId = 0
      const rChunk = pendingReasoning
      const tChunk = pendingText
      pendingReasoning = ''
      pendingText = ''
      if (!rChunk && !tChunk) return
      patchRun(r => ({
        ...r,
        ...rChunk ? { reasoning: (r.reasoning + rChunk).slice(-6000) } : {},
        ...tChunk ? { text: (r.text + tChunk).slice(-6000) } : {},
      }))
      if (rChunk) hooks?.onDelta?.('reasoning', rChunk, controller.signal)
      if (tChunk) hooks?.onDelta?.('text', tChunk, controller.signal)
    }
    const scheduleFlush = () => {
      if (rafId) return
      if (typeof requestAnimationFrame === 'function') rafId = requestAnimationFrame(flushDeltas)
      else flushDeltas()
    }
    const cancelFlush = () => {
      if (rafId && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(rafId)
      rafId = 0
    }

    try {
      const [model, choice] = await Promise.all([
        getModel ? getModel(sessionId) : undefined,
        getSessionChoice(sessionId),
      ])
      if (controller.signal.aborted) throw new Error('aborted')
      const done = await generate(
        action,
        { sessionId, model, choice, withContext: withContextRef.current, request: body },
        event => {
          if (controller.signal.aborted) return
          if (event.type === 'route') {
            patchRun(r => ({ ...r, route: event.route, buffered: event.buffered === true }))
            hooks?.onRoute?.(event.route)
          } else if (event.type === 'explanation') {
            patchRun(r => ({ ...r, explanation: event.text }))
          } else if (event.type === 'reasoning') {
            pendingReasoning += event.text
            scheduleFlush()
          } else if (event.type === 'text') {
            pendingText += event.text
            scheduleFlush()
          } else if (event.type === 'reply' || event.type === 'chat_draft') {
            flushDeltas()
            onItem?.(event, id)
          } else {
            const label = summarizeStreamEvent(event, getLocale())
            if (label !== null) {
              flushDeltas()
              patchRun(r => ({ ...r, items: [...r.items, label] }))
              onItem?.(event, id)
            }
          }
        },
        controller.signal,
      )
      if (controller.signal.aborted) throw new Error('aborted')
      flushDeltas()
      patchRun(r => ({ ...r, status: 'done' }))
      hooks?.onFinish?.({ ...snap })
      if (aborts.current.size <= 1) {
        dismissTimer.current = setTimeout(() => {
          setRun(current => current?.id === id && current.status === 'done' ? null : current)
        }, 4500)
      }
      return done
    } catch (error) {
      cancelFlush()
      if (!controller.signal.aborted) flushDeltas()
      if (controller.signal.aborted) {
        patchRun(r => ({ ...r, status: 'stopped' }))
      } else {
        const message = error?.message || String(error)
        patchRun(r => ({ ...r, status: 'error', error: message }))
        flash(message, 'error')
      }
      hooks?.onFinish?.({ ...snap })
      return undefined
    } finally {
      cancelFlush()
      if (aborts.current.get(key) === controller) {
        aborts.current.delete(key)
        setBusyKey(key, undefined)
      }
    }
  }

  return { busy, run, setRun, runStream, abortKey, stopAll }
}
