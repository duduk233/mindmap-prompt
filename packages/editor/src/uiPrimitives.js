/**
 * Shared accessible interaction primitives & hooks:
 * - `isEditableTarget`: unified form/contenteditable check
 * - `rovingKeyDown`: arrow/Home/End keyboard navigation across ARIA controls
 * - `useDismissableLayer` & `hasActiveOverlay`: Esc/outside-click layer dismissal
 * - `useTransientStatus`: auto-clearing status flash helper
 */
import { useCallback, useEffect, useRef, useState } from './react.js'

const EDITABLE_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT'])

export function isEditableTarget(target) {
  return Boolean(target && (EDITABLE_TAGS.has(target.tagName) || target.isContentEditable))
}

export function isComposingEvent(event) {
  return Boolean(event?.isComposing || event?.nativeEvent?.isComposing)
}

export function hasActiveOverlay(root, { exclude } = {}) {
  const scope = root ?? (typeof document !== 'undefined' ? document : null)
  const nodes = scope?.querySelectorAll?.('[data-mmp-overlay="true"]') || []
  for (const el of nodes) {
    if (!exclude || (el !== exclude && !exclude.contains?.(el))) return true
  }
  return false
}

/**
 * Keyboard navigation handler for menus, radio groups, and tabs.
 * @param {KeyboardEvent} event
 * @param {string} selector
 * @param {{ orientation?: 'vertical' | 'horizontal', activateOnFocus?: boolean }} [options]
 */
export function rovingKeyDown(event, selector, options = {}) {
  const { orientation = 'vertical', activateOnFocus = false } = options
  const prevKey = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp'
  const nextKey = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown'
  if (event.key !== prevKey && event.key !== nextKey && event.key !== 'Home' && event.key !== 'End') return
  const container = event.currentTarget
  const items = [...(container?.querySelectorAll(selector) || [])]
  if (!items.length) return
  event.preventDefault()
  const index = items.indexOf(document.activeElement)
  const targetIndex = event.key === 'Home' ? 0
    : event.key === 'End' ? items.length - 1
    : index < 0 ? 0 : (index + (event.key === nextKey ? 1 : -1) + items.length) % items.length
  const next = items[targetIndex]
  next?.focus()
  if (activateOnFocus && next && index >= 0 && items.length > 1) next.click()
}

/**
 * Dismiss an open popover, menu, or dialog on outside `pointerdown` or `Escape`,
 * optionally restoring focus to `returnFocusRef`.
 */
export function useDismissableLayer({
  open = true,
  refs,
  onClose,
  returnFocusRef,
  phase = 'capture',
  dismissOnOutside = true,
  guard,
}) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const guardRef = useRef(guard)
  guardRef.current = guard
  const refsRef = useRef(refs)
  refsRef.current = refs

  useEffect(() => {
    if (!open) return undefined
    const list = () => (Array.isArray(refsRef.current) ? refsRef.current : [refsRef.current]).filter(Boolean)
    const contains = target => list().some(ref => ref?.current?.contains?.(target))

    const onPointerDown = event => {
      if (list().some(ref => ref?.current) && !contains(event.target)) {
        onCloseRef.current?.()
      }
    }
    const onKeyDown = event => {
      if (event.isComposing || event.defaultPrevented || event.key !== 'Escape') return
      if (guardRef.current && guardRef.current(event) === false) return
      event.preventDefault()
      event.stopPropagation()
      onCloseRef.current?.()
      returnFocusRef?.current?.focus?.({ preventScroll: true })
    }
    const useCapture = phase !== 'bubble'
    if (dismissOnOutside) document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, useCapture)
    return () => {
      if (dismissOnOutside) document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, useCapture)
    }
  }, [open, phase, dismissOnOutside, returnFocusRef])
}

/**
 * Transient status message with automatic timeout cleanup.
 * @param {number} [defaultMs]
 */
export function useTransientStatus(defaultMs = 2200) {
  const [status, setStatus] = useState('')
  const timerRef = useRef(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const clearStatus = useCallback(() => {
    clearTimeout(timerRef.current)
    setStatus('')
  }, [])

  const showStatus = useCallback((text, options = {}) => {
    const ms = options.ms ?? defaultMs
    clearTimeout(timerRef.current)
    setStatus(text)
    if (options.autoClear !== false && ms > 0) {
      timerRef.current = setTimeout(() => {
        setStatus(current => current === text ? '' : current)
      }, ms)
    }
  }, [defaultMs])

  return [status, showStatus, clearStatus]
}
