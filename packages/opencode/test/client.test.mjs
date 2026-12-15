import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import { renderToString } from 'react-dom/server'
import { ID } from '../src/rpc.js'

const memory = new Map()
globalThis.localStorage = {
  getItem: key => memory.has(key) ? memory.get(key) : null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key),
}

const {
  Editor, SettingsPage, bindTransport, createPluginReadyGate, generate, generateWithProgress, installNewSessionPill,
} = await import('./.build/client.mjs')

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase()
    this.children = []
    this.parentNode = null
    this.attributes = new Map()
    this.listeners = new Map()
    this.textContent = ''
  }
  get firstChild() { return this.children[0] ?? null }
  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.get(name) ?? null }
  addEventListener(type, fn) {
    const list = this.listeners.get(type) ?? []
    list.push(fn)
    this.listeners.set(type, list)
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type) ?? []
    this.listeners.set(type, list.filter(item => item !== fn))
  }
  dispatch(type, event = {}) {
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event)
  }
  append(...nodes) {
    for (const node of nodes) {
      node.remove()
      node.parentNode = this
      this.children.push(node)
    }
  }
  insertBefore(node, ref) {
    node.remove()
    const index = this.children.indexOf(ref)
    if (index === -1) this.children.push(node)
    else this.children.splice(index, 0, node)
    node.parentNode = this
  }
  remove() {
    if (!this.parentNode) return
    this.parentNode.children = this.parentNode.children.filter(child => child !== this)
    this.parentNode = null
  }
  querySelectorAll(selector) {
    const matches = []
    const visit = node => {
      for (const child of node.children) {
        if (selector.startsWith('.') ? (child.className ?? '').split(' ').includes(selector.slice(1)) : child.tagName.toLowerCase() === selector) matches.push(child)
        visit(child)
      }
    }
    visit(this)
    return matches
  }
  querySelector(selector) {
    if (selector === '[data-slot="session-plugin-pill"]') return this.nativePill ?? null
    return this.querySelectorAll(selector)[0] ?? null
  }
}

function fakeDocument(host = null) {
  let currentHost = host
  let observer
  class FakeObserver {
    constructor(callback) { this.callback = callback; this.connected = false }
    observe() { this.connected = true; observer = this }
    disconnect() { this.connected = false }
    trigger() { this.callback() }
  }
  const body = new FakeElement('body')
  return {
    body,
    defaultView: { MutationObserver: FakeObserver },
    createElement: tag => new FakeElement(tag),
    createElementNS: (_ns, tag) => new FakeElement(tag),
    querySelector: selector => selector === '[data-component="new-session"] [data-slot="new-session-composer"]' ? currentHost : null,
    setHost(value) {
      currentHost?.remove()
      currentHost = value
      if (value && !value.parentNode) body.append(value)
      observer?.trigger()
    },
    get observer() { return observer },
    disposeHost() { currentHost?.remove(); currentHost = null; observer?.trigger() },
  }
}

test('new-session pill mounts into the draft composer, opens the workbench, follows locale, and cleans up', () => {
  const host = new FakeElement('div')
  const doc = fakeDocument(host)
  let opened = 0
  const pill = installNewSessionPill({ document: doc, label: '提示导图', title: '提示导图', onOpen: () => { opened++ } })
  const button = host.firstChild
  assert.equal(button.tagName, 'BUTTON')
  assert.equal(button.className, 'mmp-new-session-pill')
  assert.equal(button.getAttribute('aria-label'), '提示导图')
  assert.equal(button.querySelectorAll('.mmp-new-session-pill-label')[0].textContent, '提示导图')
  assert.equal(button.querySelectorAll('svg').length, 1)

  let prevented = false
  button.dispatch('mousedown', { preventDefault: () => { prevented = true } })
  assert.equal(prevented, true)
  button.dispatch('click')
  assert.equal(opened, 1)

  pill.update('Mindmap Prompt')
  assert.equal(button.getAttribute('aria-label'), 'Mindmap Prompt')
  assert.equal(button.querySelectorAll('.mmp-new-session-pill-label')[0].textContent, 'Mindmap Prompt')

  doc.disposeHost()
  assert.equal(host.firstChild, null)
  const nextHost = new FakeElement('div')
  doc.setHost(nextHost)
  assert.equal(nextHost.firstChild, button)

  pill.dispose()
  assert.equal(nextHost.firstChild, null)
  assert.equal(doc.observer.connected, false)
  button.dispatch('click')
  assert.equal(opened, 1)
})

test('new-session pill stays out of the way when the host renders a native draft pill', () => {
  const host = new FakeElement('div')
  host.nativePill = new FakeElement('button')
  const doc = fakeDocument(host)
  const pill = installNewSessionPill({ document: doc, onOpen() { assert.fail('hidden pill must not open') } })
  assert.equal(host.firstChild, null)
  host.nativePill = null
  doc.setHost(host)
  assert.equal(host.firstChild.tagName, 'BUTTON')
  pill.dispose()
})

test('new-session pill does not loop when a textContent write triggers the observer', () => {
  const host = new FakeElement('div')
  const doc = fakeDocument(host)
  const pill = installNewSessionPill({ document: doc, label: '提示导图', title: '提示导图' })
  const button = host.firstChild
  const labelElement = button.querySelectorAll('.mmp-new-session-pill-label')[0]

  // Chromium replaces the text node on every textContent assignment, even with the same
  // value, and reports a childList mutation. Model that to catch feedback loops.
  let text = labelElement.textContent
  let notifications = 0
  Object.defineProperty(labelElement, 'textContent', {
    get: () => text,
    set: value => {
      text = String(value)
      notifications += 1
      if (notifications > 10) throw new Error('MutationObserver feedback loop')
      doc.observer.trigger()
    },
  })

  // A DOM mutation while the pill is already mounted must not rewrite the label.
  doc.observer.trigger()
  assert.equal(notifications, 0)

  pill.update('Mindmap Prompt')
  assert.equal(notifications, 1)
  assert.equal(labelElement.textContent, 'Mindmap Prompt')

  // Updating to the same label is a no-op, not another mutation.
  pill.update('Mindmap Prompt')
  assert.equal(notifications, 1)

  pill.dispose()
})

test('OpenCode editor and settings entrypoints render with session context', () => {
  const settingsHtml = renderToString(React.createElement(SettingsPage))
  assert.match(settingsHtml, /AI 使用的模型/)
  assert.match(settingsHtml, /模板/)
  assert.match(settingsHtml, /提示词模板/)
  const html = renderToString(React.createElement(Editor, {
    sessionId: 'oc-fresh',
    context: { title: '卡牌手游 UI 重构', workspace: '/tmp/card-game', draft: '把首页改得更好看' },
    canSend: true,
    onDeliver() {},
  }))
  assert.match(html, /mmp-topic/)
  assert.match(html, /卡牌手游 UI 重构/)
})

test('generation reports the model before the reply, handles rejection, and discards results after cancellation', async t => {
  t.after(() => bindTransport(undefined))
  const controller = new AbortController()
  const reply = Promise.withResolvers()
  const model = { provider: 'fixture', model: 'editor', source: 'composer' }
  bindTransport(async (method, payload, signal, onRoute) => {
    assert.equal(method, 'generate')
    assert.equal(payload.action, 'suggest')
    assert.equal(signal, controller.signal)
    onRoute(model)
    await reply.promise
    return { events: [{ type: 'route', route: model }, { type: 'node' }, { type: 'done', count: 1 }] }
  })
  const seen = []
  const pending = generate('suggest', {}, event => seen.push(event), controller.signal)
  assert.deepEqual(seen, [{ type: 'route', route: model, buffered: true }])
  reply.resolve()
  assert.equal((await pending).count, 1)
  assert.deepEqual(seen.map(event => event.type), ['route', 'node', 'done'])
  controller.abort()
  await assert.rejects(generate('suggest', {}, () => assert.fail('cancelled result applied'), controller.signal), { name: 'AbortError' })
  bindTransport(async () => { throw { type: 'failed', message: '参数不对' } })
  await assert.rejects(generate('compose', {}, () => {}), /参数不对/)
})

test('plugin ready gate caches activation per directory, isolates caller abort, and re-checks after invalidation', async () => {
  let listCalls = 0
  const release = Promise.withResolvers()
  const started = Promise.withResolvers()
  const client = {
    plugin: {
      list: async () => {
        listCalls++
        if (listCalls === 1) {
          started.resolve()
          await release.promise
        }
        return { data: [{ id: ID, state: { status: 'active' } }] }
      },
    },
  }
  const gate = createPluginReadyGate({ timeoutMs: 2000, intervalMs: 10 })
  const loc = { directory: '/proj-a' }

  const callerA = new AbortController()
  const waitA = gate.ensure(client, loc, callerA.signal)
  const waitB = gate.ensure(client, loc)
  await started.promise
  callerA.abort(new Error('caller A cancelled'))
  await assert.rejects(waitA, /caller A cancelled/)

  release.resolve()
  await waitB
  assert.equal(listCalls, 1)

  // Cached hit does not call plugin.list again.
  await gate.ensure(client, loc)
  assert.equal(listCalls, 1)

  // Invalidating forces re-check on next call.
  gate.invalidate(loc)
  await gate.ensure(client, loc)
  assert.equal(listCalls, 2)
})

test('generateWithProgress tolerates omitted signal and cleans up subscriptions', async () => {
  const routes = []
  let rpcPayload
  const client = {
    event: {
      async *subscribe() {
        yield { type: 'server.connected' }
      },
    },
    rpc: () => ({
      generate: async payload => {
        rpcPayload = payload
        return { events: [{ type: 'done', count: 1 }] }
      },
    }),
  }
  const result = await generateWithProgress(client, { action: 'suggest', body: { sessionId: 'ses_1' } }, undefined, r => routes.push(r))
  assert.equal(result.events[0].count, 1)
  assert.equal(typeof rpcPayload.body.requestId, 'string')
})
