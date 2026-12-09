/**
 * Auto-archive a sent prompt into recent history and clear the working canvas.
 */
import { isDeliveredDraft } from '@mindmap-prompt/core/draft.js'
import { createDoc, hasMatrixStructure, normalizeHistoryEntry } from '@mindmap-prompt/core/model.js'
import { call } from './api.js'
import { clearChat } from './chatStore.js'
import { getDocEntry, setDoc } from './store.js'

const archiving = new Map()

export const matchesSentPrompt = isDeliveredDraft

/**
 * Build a portable recent-history record from a PromptDoc.
 * @param {import('@mindmap-prompt/core/model.js').PromptDoc} doc
 * @param {string} sessionId
 * @param {string} [promptText]
 */
export function buildHistoryEntry(doc, sessionId, promptText) {
  return normalizeHistoryEntry({
    title: doc.title,
    prompt: String(promptText ?? doc.delivered ?? '').trim(),
    sessionId: String(sessionId || ''),
    savedAt: Date.now(),
    doc,
  })
}

/**
 * Archive the session's current doc into host history and reset the canvas
 * to an empty doc (preserving undo history so ⌘Z recovers it cleanly without
 * stale `pendingSend` or `delivered` flags).
 *
 * @param {string} sessionId
 * @param {string} [promptText]
 * @param {{ persist?: (entry: any) => Promise<any>, notice?: boolean }} [options]
 * @returns {Promise<any | null>}
 */
export async function archiveAndClear(sessionId, promptText, options = {}) {
  const sid = String(sessionId || '')
  if (!sid) return null
  const doc = getDocEntry(sid).doc
  if (!doc) return null
  const active = archiving.get(sid)
  if (active) return active.promise
  const hasContent = (doc.nodes?.length > 0) || hasMatrixStructure(doc.matrix)
  const finalPrompt = String(promptText ?? doc.delivered ?? '').trim()
  const stripPending = d => {
    if (!d?.pendingSend) return d
    const { pendingSend: _, ...rest } = d
    return rest
  }
  const stripArchiveFlags = d => {
    if (!d || (!d.pendingSend && d.delivered === undefined)) return d
    const { pendingSend: _, delivered: __, ...rest } = d
    return rest
  }
  if (!hasContent) {
    if (doc.pendingSend) setDoc(sid, stripPending, '', { history: false })
    return null
  }
  const entry = buildHistoryEntry(doc, sid, finalPrompt)
  const save = options.persist ?? (item => call('save-history', { entry: item }))
  const promise = Promise.resolve().then(() => save(entry)).then(() => {
    const current = getDocEntry(sid).doc
    if (current !== doc) {
      if (current?.pendingSend && current.delivered === doc.delivered) {
        setDoc(sid, stripPending, '', { history: false })
      }
      return entry
    }
    if (doc.pendingSend || doc.delivered !== undefined) {
      setDoc(sid, stripArchiveFlags, '', { history: false })
    }
    setDoc(
      sid,
      () => createDoc({ draftSeen: '', ...finalPrompt ? { delivered: finalPrompt } : {} }),
      '',
      { archived: true, archivedTitle: options.notice ? entry.title : undefined },
    )
    clearChat(sid, { all: true })
    return entry
  })
  archiving.set(sid, { text: finalPrompt, promise })
  try {
    return await promise
  } finally {
    if (archiving.get(sid)?.promise === promise) archiving.delete(sid)
  }
}

/**
 * If `sessionId` has a `pendingSend` matching `sentText`, trigger archival and
 * return `true`. Shared by host watch hooks.
 * @param {string} sessionId
 * @param {string} sentText
 * @param {{ persist?: (entry: any) => Promise<any>, notice?: boolean }} [options]
 */
export function archiveIfSent(sessionId, sentText, options = { notice: true }) {
  const sid = String(sessionId || '')
  if (!sid) return false
  const doc = getDocEntry(sid).doc
  if (!doc?.pendingSend || !isDeliveredDraft(sentText, doc.delivered)) return false
  archiveAndClear(sid, sentText, options).catch(error => {
    console.warn('[mindmap-prompt] save history failed', error)
  })
  return true
}
