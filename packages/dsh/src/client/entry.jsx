/**
 * Browser half of dsh-plugin-mindmap-prompt.
 *
 * Contributes three entries to the dsh Web / Desktop client:
 *  - a launcher button in the composer tool row (`conversation.input.left`)
 *    that opens the editor in a modal;
 *  - the plugin's options on its page in dsh's plugin manager (`plugins.bundle.config`);
 *  - a matching section in dsh's Settings (`settings.section`).
 */
import { extractTextBlocks } from '@mindmap-prompt/core/conversation.js'
import { bindReact, createPortal, h, useEffect, useRef, useState } from '@mindmap-prompt/editor/react.js'
import { configureEditor } from '@mindmap-prompt/editor/api.js'
import { Editor } from '@mindmap-prompt/editor/Editor.jsx'
import { SettingsPage } from '@mindmap-prompt/editor/SettingsPage.jsx'
import { Icon } from '@mindmap-prompt/editor/common.jsx'
import { L, useT } from '@mindmap-prompt/editor/i18n.js'
import { disposePersistence, getDocEntry } from '@mindmap-prompt/editor/store.js'
import { archiveIfSent } from '@mindmap-prompt/editor/archive.js'
import { readTextSelection } from '@mindmap-prompt/editor/clipboard.js'
import { hasActiveOverlay, isEditableTarget } from '@mindmap-prompt/editor/uiPrimitives.js'
import CSS from '@mindmap-prompt/editor/styles.css'
import layoutCSS from './layout.css'
import { call, stream } from './api.js'

const ID = 'dsh-plugin-mindmap-prompt'
const STYLE_ID = 'dsh-mindmap-prompt-style'
const FOCUSABLE = 'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'
const pendingSeqs = new Map()

let clientCtx

function ensureStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const style = document.createElement('style')
  style.id = STYLE_ID
  style.textContent = `${CSS}\n${layoutCSS}`
  document.head.appendChild(style)
}

function removeStyle() {
  if (typeof document === 'undefined') return
  document.getElementById(STYLE_ID)?.remove()
}

export async function readComposerModel(sessionId) {
  let resolver
  try {
    resolver = clientCtx?.get?.('modelDirectories')
  } catch {
    return undefined
  }
  if (!resolver || typeof resolver.directoryFor !== 'function') return undefined
  try {
    const directory = resolver.directoryFor(sessionId)
    let current = directory.store.getSnapshot()?.current
    if (!current) current = (await directory.load())?.current
    if (!current?.provider || !current?.model) return undefined
    return current.reasoningEffort
      ? { provider: current.provider, model: current.model, reasoningEffort: String(current.reasoningEffort) }
      : { provider: current.provider, model: current.model }
  } catch (error) {
    console.warn('[mindmap-prompt] could not read the composer model selection', error)
    return undefined
  }
}

export function readSessionContext(sessionId) {
  try {
    const list = clientCtx?.get?.('sessions')?.list
    const row = list?.getSnapshot?.()?.byId?.[sessionId]
    if (!row || row.blank) return { title: '', workspace: row?.cwd || '' }
    return { title: String(row.displayTitle ?? row.title ?? ''), workspace: String(row.cwd || '') }
  } catch (error) {
    console.warn('[mindmap-prompt] could not read the session title', error)
    return { title: '', workspace: '' }
  }
}

function trapFocus(container, event, { stop = false } = {}) {
  if (!container) return false
  const nodes = [...container.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null)
  if (!nodes.length) return false
  const first = nodes[0]
  const last = nodes[nodes.length - 1]
  const outside = !container.contains(document.activeElement)
  if (event.shiftKey && (outside || document.activeElement === first || document.activeElement === container)) {
    event.preventDefault()
    if (stop) event.stopPropagation()
    last.focus()
    return true
  }
  if (!event.shiftKey && (outside || document.activeElement === last)) {
    event.preventDefault()
    if (stop) event.stopPropagation()
    first.focus()
    return true
  }
  return false
}

function useDraft(useInput) {
  return typeof useInput === 'function' ? useInput(state => state?.draft ?? '') : ''
}

/** Extract normalized user/steering messages from v0.3 `useChat` or legacy `session.nodes`. */
export function collectSentMessages(chatNodes, legacyNodes) {
  const source = typeof chatNodes?.values === 'function'
    ? chatNodes.values()
    : Array.isArray(chatNodes)
      ? chatNodes
      : Array.isArray(legacyNodes) ? legacyNodes : undefined
  if (!source) return []
  const out = []
  for (const node of source) {
    const kind = node?.kind
    if (kind !== 'user' && kind !== 'steering') continue
    const data = node.data && typeof node.data === 'object' ? node.data : node
    const seq = Number.isSafeInteger(data.seq) ? data.seq : node.anchorSeq
    out.push({ kind, seq, source: data.source, content: data.content })
  }
  return out
}

/** Highest integer sequence number present in v0.3 `useChat` or legacy `session.nodes`. */
export function maxNodeSeq(chatNodes, legacyNodes) {
  const source = typeof chatNodes?.values === 'function'
    ? chatNodes.values()
    : Array.isArray(chatNodes)
      ? chatNodes
      : Array.isArray(legacyNodes) ? legacyNodes : undefined
  if (!source) return -1
  let max = -1
  for (const node of source) {
    const seq = Number.isSafeInteger(node?.data?.seq)
      ? node.data.seq
      : Number.isSafeInteger(node?.seq)
        ? node.seq
        : Number.isSafeInteger(node?.anchorSeq) ? node.anchorSeq : -1
    if (seq > max) max = seq
  }
  return max
}

function useWatchSent(sessionId, chatOrder, chatNodes, legacyNodes) {
  const sid = sessionId ? String(sessionId) : ''
  useEffect(() => {
    if (!sid) return
    const doc = getDocEntry(sid).doc
    if (!doc?.pendingSend) {
      pendingSeqs.delete(sid)
      return
    }
    const afterSeq = pendingSeqs.get(sid)
    if (afterSeq === undefined) return
    for (const message of collectSentMessages(chatNodes, legacyNodes)) {
      if (!(message.seq > afterSeq)) continue
      if (message.source?.kind && message.source.kind !== 'user') continue
      const text = extractTextBlocks(message.content)
      if (archiveIfSent(sid, text)) {
        pendingSeqs.delete(sid)
        break
      }
    }
  }, [sid, chatOrder, chatNodes, legacyNodes])
}

/** Composer tool-row launcher + accessible modal dialog. */
function ComposerButton(props) {
  const { sessionId, session, inputActions, useInput, useChat } = props
  const t = useT()
  const [open, setOpen] = useState(false)
  const [largeWindow, setLargeWindow] = useState(true)
  const [confirmClose, setConfirmClose] = useState(false)
  const draft = useDraft(useInput)
  const chatOrder = typeof useChat === 'function' ? useChat(state => state?.order) : undefined
  const chatNodes = typeof useChat === 'function' ? useChat(state => state?.nodes) : undefined
  useWatchSent(sessionId, chatOrder, chatNodes, session?.nodes)
  const launcherRef = useRef(null)
  const cardRef = useRef(null)
  const alertRef = useRef(null)
  const busyRef = useRef(false)

  const closeNow = () => {
    busyRef.current = false
    setConfirmClose(false)
    setOpen(false)
    setTimeout(() => launcherRef.current?.focus?.({ preventScroll: true }), 0)
  }

  const requestClose = () => {
    if (busyRef.current && !confirmClose) {
      setConfirmClose(true)
      return
    }
    closeNow()
  }

  const requestCloseRef = useRef(requestClose)
  requestCloseRef.current = requestClose
  const confirmCloseRef = useRef(confirmClose)
  confirmCloseRef.current = confirmClose

  useEffect(() => {
    if (!open || !sessionId) return undefined
    const onKeyCapture = event => {
      if (confirmCloseRef.current) {
        if (event.key === 'Escape' && !event.isComposing) {
          event.preventDefault()
          event.stopPropagation()
          setConfirmClose(false)
          return
        }
        if (event.key === 'Tab') trapFocus(alertRef.current, event, { stop: true })
        return
      }
      if (event.key === 'Tab') trapFocus(cardRef.current, event)
    }
    const onKeyBubble = event => {
      if (event.isComposing || event.key !== 'Escape' || event.defaultPrevented) return
      if (hasActiveOverlay(cardRef.current)) return
      const target = event.target
      if (cardRef.current?.contains(target) && isEditableTarget(target)) return
      event.preventDefault()
      event.stopPropagation()
      requestCloseRef.current()
    }
    const onFocusIn = event => {
      const card = cardRef.current
      if (card && !card.contains(event.target)) card.focus({ preventScroll: true })
    }
    const onFocusOut = () => setTimeout(() => {
      const card = cardRef.current
      if (card && (document.activeElement === document.body || document.activeElement === null)) {
        card.focus({ preventScroll: true })
      }
    }, 0)
    document.addEventListener('keydown', onKeyCapture, true)
    document.addEventListener('keydown', onKeyBubble, false)
    document.addEventListener('focusin', onFocusIn, true)
    document.addEventListener('focusout', onFocusOut, true)
    if (!cardRef.current?.contains(document.activeElement)) cardRef.current?.focus({ preventScroll: true })
    return () => {
      document.removeEventListener('keydown', onKeyCapture, true)
      document.removeEventListener('keydown', onKeyBubble, false)
      document.removeEventListener('focusin', onFocusIn, true)
      document.removeEventListener('focusout', onFocusOut, true)
    }
  }, [open, sessionId])

  useEffect(() => {
    if (!open || !sessionId) return undefined
    if (confirmClose) {
      alertRef.current?.querySelector('button')?.focus?.({ preventScroll: true })
    } else if (!cardRef.current?.contains(document.activeElement)) {
      cardRef.current?.focus({ preventScroll: true })
    }
  }, [open, sessionId, confirmClose])

  const [context, setContext] = useState({})
  const deliver = (text, mode) => {
    if (!inputActions) return false
    if (mode === 'send' && sessionId) {
      pendingSeqs.set(String(sessionId), maxNodeSeq(chatNodes, session?.nodes))
    }
    inputActions.setDraft(text)
    if (mode === 'send') {
      setTimeout(() => inputActions.submit(), 0)
      return 'pending'
    }
    return true
  }

  const captureSelection = event => {
    const selection = readTextSelection({ anchor: event.currentTarget })
    if (selection) event.preventDefault()
    setContext({ ...readSessionContext(String(sessionId)), selection })
  }

  return (
    <span>
      <button
        ref={launcherRef}
        type="button"
        className={`mmp-launcher${open ? ' is-open' : ''}`}
        title={t('提示导图：先在输入框选中想展开的词（可选），再点这里', 'Mindmap Prompt: optionally select a phrase in the composer, then click here')}
        aria-label={t('提示导图', 'Mindmap Prompt')}
        aria-expanded={open}
        aria-pressed={open}
        disabled={!sessionId}
        onMouseDown={captureSelection}
        onClick={event => {
          if (event.detail === 0) setContext({ ...readSessionContext(String(sessionId)), selection: '' })
          setConfirmClose(false)
          setOpen(true)
        }}
      >
        <Icon name="map" size={15} />
        <span>{t('提示导图', 'Mindmap Prompt')}</span>
      </button>
      {open && sessionId ? createPortal(
        <div className="mmp-modal mmp-theme" data-window-drag-exclude="" role="dialog" aria-modal="true" aria-label={t('提示导图', 'Mindmap Prompt')}>
          <div className="mmp-modal-mask" onClick={requestClose} />
          <div className={`mmp-modal-card${largeWindow ? '' : ' is-compact'}`} data-mmp-undo-scope ref={cardRef} tabIndex={-1}>
            {confirmClose ? (
              <div className="mmp-alert-mask" onClick={() => setConfirmClose(false)}>
                <div ref={alertRef} className="mmp-alert-card" role="alertdialog" aria-modal="true" aria-label={t('停止当前生成并关闭', 'Stop generation and close')} tabIndex={-1} onClick={e => e.stopPropagation()}>
                  <div className="mmp-alert-title">{t('停止当前生成并关闭？', 'Stop current generation and close?')}</div>
                  <p className="mmp-alert-body">{t('AI 正在生成内容，关闭后会中止本次请求。', 'AI is still generating. Closing now will cancel the request.')}</p>
                  <div className="mmp-alert-actions">
                    <button type="button" className="mmp-btn mmp-btn-soft" onClick={() => setConfirmClose(false)}>{t('继续等待', 'Keep waiting')}</button>
                    <button type="button" className="mmp-btn mmp-btn-danger" onClick={closeNow}>{t('停止并关闭', 'Stop & close')}</button>
                  </div>
                </div>
              </div>
            ) : null}
            <Editor
              key={String(sessionId)}
              sessionId={String(sessionId)}
              context={{ ...context, draft }}
              getModel={readComposerModel}
              largeWindow={largeWindow}
              onToggleSize={() => setLargeWindow(value => !value)}
              onClose={requestClose}
              onBusy={on => { busyRef.current = on; if (!on) setConfirmClose(false) }}
              onDeliver={deliver}
              sendTitle={t('将提示词填入输入框并立即发送', 'Insert prompt into composer and send immediately')}
              afterDeliver={closeNow}
            />
          </div>
        </div>,
        document.body,
      ) : null}
    </span>
  )
}

function SettingsSection() {
  const t = useT()
  return (
    <div className="mmp-settings-section mmp-theme">
      <h2 className="mmp-settings-h">{t('提示导图', 'Mindmap Prompt')}</h2>
      <p className="mmp-set-note">{t('输入框里「提示导图」按钮打开的编辑器用到的模型、模板库和提示词模板。这些选项也在「插件」页 → dsh-plugin-mindmap-prompt 里。', 'Language, model, template library, and prompt templates for the Mindmap Prompt editor. Also available under Plugins → dsh-plugin-mindmap-prompt.')}</p>
      <SettingsPage />
    </div>
  )
}

export function factory(require) {
  bindReact(require('react'), require('react-dom'))
  configureEditor({ storagePrefix: 'dsh-mindmap-prompt', request: call, generate: stream })
  return {
    inject: ['slots'],
    apply(ctx) {
      clientCtx = ctx
      ctx.effect(() => () => { if (clientCtx === ctx) clientCtx = undefined }, 'mindmap-prompt: release context')
      ensureStyle()
      ctx.effect(() => removeStyle, 'mindmap-prompt: style cleanup')
      ctx.effect(() => disposePersistence, 'mindmap-prompt: draft cleanup')
      ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
        name: 'conversation.input.left',
        id: 'mindmap-prompt',
        order: 50,
      }, ComposerButton))
      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: ID,
      }, SettingsPage))
      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section',
        id: 'mindmap-prompt',
        order: 90,
        label: () => L('提示导图', 'Mindmap Prompt'),
      }, SettingsSection))
    },
  }
}

if (typeof window !== 'undefined' && window.__ModuleLoader__) {
  window.__ModuleLoader__.load({ id: ID, factory })
}
