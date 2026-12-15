/**
 * OpenCode's `ComposerPill` registry only renders for created sessions, so the
 * new-session draft screen gets an equivalent "提示导图" entry injected into
 * its composer. The entry opens the standalone workbench, matching the
 * `/mindmap` command and shortcut on that screen.
 */
const HOST_SELECTOR = '[data-component="new-session"] [data-slot="new-session-composer"]'
const NATIVE_PILL_SELECTOR = '[data-slot="session-plugin-pill"]'
const SVG_NS = 'http://www.w3.org/2000/svg'

function createIcon(doc) {
  const wrapper = doc.createElement('span')
  wrapper.className = 'mmp-new-session-pill-icon'
  wrapper.setAttribute('aria-hidden', 'true')
  const svg = doc.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('width', '14')
  svg.setAttribute('height', '14')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('aria-hidden', 'true')
  const path = doc.createElementNS(SVG_NS, 'path')
  path.setAttribute('d', 'M1.5 13.5V2.5H5.5L8.5 5.5H14.5V13.5H1.5Z')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')
  svg.append(path)
  wrapper.append(svg)
  return wrapper
}

export function installNewSessionPill(options = {}) {
  const doc = options.document ?? globalThis.document
  if (!doc) return { update() {}, dispose() {} }
  const Observer = options.MutationObserver ?? doc.defaultView?.MutationObserver ?? globalThis.MutationObserver
  let label = options.label ?? '提示导图'
  let title = options.title ?? label
  let button
  let labelElement
  let observer
  let disposed = false

  const onMouseDown = event => event.preventDefault()
  const onClick = () => {
    if (!disposed) options.onOpen?.()
  }

  const applyText = () => {
    if (!button) return
    // Assigning textContent replaces the text node even when the value is unchanged, which
    // would re-trigger this plugin's body-wide MutationObserver. Only write when it differs.
    if (labelElement.textContent !== label) labelElement.textContent = label
    if (button.getAttribute('aria-label') !== title) button.setAttribute('aria-label', title)
    if (button.title !== title) button.title = title
  }

  const ensureButton = () => {
    if (button) return
    button = doc.createElement('button')
    button.type = 'button'
    button.className = 'mmp-new-session-pill'
    labelElement = doc.createElement('span')
    labelElement.className = 'mmp-new-session-pill-label'
    button.append(createIcon(doc), labelElement)
    button.addEventListener('mousedown', onMouseDown)
    button.addEventListener('click', onClick)
    applyText()
  }

  const sync = () => {
    if (disposed) return
    if (button && doc.contains?.(button)) {
      if (button.parentNode?.querySelector?.(NATIVE_PILL_SELECTOR)) button.remove()
      return
    }
    const host = doc.querySelector(HOST_SELECTOR)
    if (!host || host.querySelector?.(NATIVE_PILL_SELECTOR)) {
      button?.remove()
      return
    }
    ensureButton()
    applyText()
    if (host.firstChild !== button) host.insertBefore(button, host.firstChild)
  }

  const target = doc.body ?? doc.documentElement
  if (target && typeof Observer === 'function') {
    observer = new Observer(() => sync())
    observer.observe(target, { childList: true, subtree: true })
  }
  sync()

  return {
    update(nextLabel, nextTitle = nextLabel) {
      if (disposed) return
      label = nextLabel
      title = nextTitle
      applyText()
    },
    dispose() {
      if (disposed) return
      disposed = true
      observer?.disconnect()
      if (!button) return
      button.removeEventListener('mousedown', onMouseDown)
      button.removeEventListener('click', onClick)
      button.remove()
      button = undefined
      labelElement = undefined
    },
  }
}
