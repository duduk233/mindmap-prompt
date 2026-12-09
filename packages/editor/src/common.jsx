/**
 * Shared editor UI primitives: stroke icons, buttons, two-step non-blocking
 * confirm button, and auto-growing textarea.
 */
import { h, useEffect, useLayoutEffect, useRef, useState } from './react.js'
import { isComposingEvent, useDismissableLayer } from './uiPrimitives.js'

/** Pruned inline SVG stroke icon set (only icons actually used in the UI). */
const PATHS = {
  edit: 'M4 20h4L18.5 9.5a2.1 2.1 0 0 0-4-4L4 16v4M13.5 6.5l4 4',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M18 6l-2.5 2.5M8.5 15.5L6 18',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  close: 'M6 6l12 12M18 6L6 18',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  send: 'M4 12l16-8-6 16-3-7z',
  undo: 'M9 14L4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3',
  redo: 'M15 14l5-5-5-5M20 9H9a5 5 0 0 0 0 10h3',
  map: 'M12 12m-2.5 0a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M14.5 12H19M9.5 12H5M13.8 10.2l3.4-3.7M13.8 13.8l3.4 3.7M10.2 10.2L6.8 6.5M10.2 13.8l-3.4 3.7',
  fill: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  bookmark: 'M6 4h12v16l-6-4-6 4z',
  check: 'M5 12.5l4.5 4.5L19 7',
  ban: 'M12 12m-8 0a8 8 0 1 0 16 0a8 8 0 1 0-16 0M6.4 6.4l11.2 11.2',
  dice: 'M5 5h14v14H5zM9 9h.01M15 15h.01M15 9h.01M9 15h.01',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  restart: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  back: 'M19 12H5M11 6l-6 6 6 6',
  layers: 'M12 4l8 4-8 4-8-4zM4 12l8 4 8-4M4 16l8 4 8-4',
  help: 'M9.2 9.2a3 3 0 0 1 5.6 1.3c0 2-3 2.5-3 4.5M12 18.5h.01',
  more: 'M5 12h.5m6.25 0h.5m6.25 0h.5',
  maximize: 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5',
  minimize: 'M4 9h5V4m11 5h-5V4M4 15h5v5m11-5v5h-5',
  transfer: 'M7 16V4m0 0L3 8m4-4l4 4M17 8v12m0 0l4-4m-4 4l-4-4',
  chat: 'M21 11.5a8.5 8.5 0 0 1-8.5 8.5 8.6 8.6 0 0 1-3.8-.9L3 21l1.9-5.7a8.6 8.6 0 0 1-.9-3.8 8.5 8.5 0 1 1 17 0z',
}

/** @param {{ name: keyof typeof PATHS, size?: number }} props */
export function Icon({ name, size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}

/**
 * Standard button primitive supporting `kind`, optional icon, trailing `<kbd>`,
 * loading spinner, active/pressed/expanded states, and extra class names.
 */
export function Btn({
  icon, label, title, onClick, kind = 'ghost', className = '',
  kbd, loading = false, disabled, active, ariaExpanded, ariaPressed,
}) {
  return (
    <button
      type="button"
      className={`mmp-btn mmp-btn-${kind}${active ? ' is-active' : ''}${label ? '' : ' mmp-btn-icon'}${className ? ` ${className}` : ''}`}
      title={title || label}
      aria-label={label ? undefined : title}
      aria-expanded={ariaExpanded}
      aria-pressed={ariaPressed}
      disabled={disabled || loading}
      onClick={event => { event.stopPropagation(); onClick?.(event) }}
    >
      {loading ? <span className="mmp-spinner" /> : icon ? <Icon name={icon} size={label ? 14 : 16} /> : null}
      {label ? <span>{label}</span> : null}
      {kbd ? <kbd className="mmp-kbd mmp-btn-kbd">{kbd}</kbd> : null}
    </button>
  )
}

/**
 * Non-blocking two-step confirmation button. Uses outside `pointerdown` + timeout
 * rather than `onBlur` so macOS WebKit buttons work reliably.
 */
export function ConfirmButton({ icon, label, confirmLabel = '再点一次确认', title, kind = 'ghost', className = '', disabled, needsConfirm = true, onConfirm }) {
  const [armed, setArmed] = useState(false)
  const btnRef = useRef(null)
  useDismissableLayer({ open: armed, refs: btnRef, onClose: () => setArmed(false) })
  useEffect(() => {
    if (!armed) return undefined
    const timer = setTimeout(() => setArmed(false), 3200)
    return () => clearTimeout(timer)
  }, [armed])
  const baseClass = className || `mmp-btn mmp-btn-${armed ? 'danger' : kind}${label ? '' : ' mmp-btn-icon'}`
  return (
    <button
      ref={btnRef}
      type="button"
      className={armed && className ? `${className} is-danger` : baseClass}
      title={armed ? confirmLabel : (title || label)}
      aria-label={label || armed ? undefined : title}
      disabled={disabled}
      onClick={event => {
        event.stopPropagation()
        if (!needsConfirm || armed) {
          setArmed(false)
          onConfirm?.()
        } else {
          setArmed(true)
        }
      }}
    >
      {icon ? <Icon name={icon} size={14} /> : null}
      {label || armed ? <span>{armed ? confirmLabel : label}</span> : null}
    </button>
  )
}

/** Textarea that grows with its content. */
export function AutoTextarea({ id, value, onChange, placeholder, ariaLabel, className = '', minRows = 1, onKeyDown, onFocus, onBlur, onClick, autoFocus, composeEditor }) {
  const ref = useRef(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <textarea
      ref={ref}
      id={id}
      className={`mmp-textarea ${className}`}
      rows={minRows}
      value={value}
      placeholder={placeholder}
      aria-label={ariaLabel}
      autoFocus={autoFocus}
      data-mmp-compose-editor={composeEditor ? '' : undefined}
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={onClick}
      onKeyDown={onKeyDown}
      onChange={event => onChange(event.target.value)}
    />
  )
}

/**
 * Single-shot inline text/textarea editor with IME composition guard, Escape
 * cancel, blur commit, optional external flush ref, and optional ⌘Z passthrough.
 */
export function InlineEdit({
  value, placeholder, ariaLabel, className, multiline = false,
  selectOnFocus = true, commitRef, onUndo, onFinish,
}) {
  const [text, setText] = useState(value)
  const done = useRef(false)
  const initial = useRef(value)
  const textRef = useRef(text)
  textRef.current = text
  const onFinishRef = useRef(onFinish)
  onFinishRef.current = onFinish

  const finish = (save, refocus, modEnter = false) => {
    if (done.current) return
    done.current = true
    const next = textRef.current.trim()
    onFinishRef.current(save && next !== initial.current.trim() ? next : undefined, refocus, modEnter)
  }

  useEffect(() => {
    if (!commitRef) return undefined
    commitRef.current = () => finish(true, false)
    return () => { commitRef.current = null }
  }, [commitRef])

  const onKeyDown = event => {
    event.stopPropagation()
    if (isComposingEvent(event)) return
    const mod = event.metaKey || event.ctrlKey
    if (event.key === 'Enter' && !(multiline && event.shiftKey)) {
      event.preventDefault()
      finish(true, true, mod)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      finish(false, true)
    } else if (onUndo && mod && event.key.toLowerCase() === 'z' && !event.shiftKey && text === initial.current) {
      event.preventDefault()
      finish(false, true)
      onUndo()
    }
  }

  const fieldProps = {
    value: text,
    placeholder,
    autoFocus: true,
    onClick: event => event.stopPropagation(),
    onFocus: selectOnFocus ? event => event.currentTarget.select() : undefined,
    onBlur: () => finish(true, false),
    onKeyDown,
  }
  if (multiline) {
    return <AutoTextarea {...fieldProps} ariaLabel={ariaLabel || placeholder} className={className || 'mmp-topic-answer'} onChange={setText} />
  }
  return (
    <input
      {...fieldProps}
      className={className || 'mmp-topic-input'}
      aria-label={ariaLabel || placeholder}
      onChange={event => setText(event.target.value)}
    />
  )
}
