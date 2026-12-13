import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { renderToString } from 'react-dom/server'

const memory = new Map()
globalThis.localStorage = {
  getItem: key => memory.has(key) ? memory.get(key) : null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key),
}

const { collectSentMessages, factory, maxNodeSeq, readComposerModel, readSessionContext, stream } = await import('./.build/client.mjs')
const modules = { react: React, 'react-dom': ReactDOM }
const plugin = factory(id => modules[id])

let services = {}
function registrations() {
  const out = []
  plugin.apply({
    get: name => services[name],
    effect: fn => fn(),
    slots: {
      inject: (_name, fn) => fn(),
      register: (options, component) => { out.push({ options, component }); return () => {} },
    },
  })
  return out
}

test('factory registers only the composer launcher and two settings entries', () => {
  assert.deepEqual(plugin.inject, ['slots'])
  const regs = registrations()
  assert.deepEqual(regs.map(r => r.options.name), ['conversation.input.left', 'plugins.bundle.config', 'settings.section'])
  const [launcher, options, settings] = regs
  assert.match(renderToString(React.createElement(launcher.component, {
    sessionId: 's0',
    inputActions: { setDraft() {}, submit() {} },
    useInput: selector => selector({ draft: '' }),
    useChat: selector => selector({ order: [], nodes: { values: () => [] } }),
  })), /mmp-launcher/)
  assert.match(renderToString(React.createElement(options.component, { view: 'page' })), /AI 使用的模型/)
  assert.match(renderToString(React.createElement(options.component, { view: 'summary' })), /mmp-set-summary/)
  assert.match(renderToString(React.createElement(settings.component, {})), /mmp-settings-h/)
})

test('stream() delivers NDJSON events across chunk boundaries and rejects malformed or error replies', async () => {
  const encoder = new TextEncoder()
  const respond = (chunks, type = 'application/x-ndjson') => async () => new Response(new ReadableStream({
    start(controller) { for (const c of chunks) controller.enqueue(encoder.encode(c)); controller.close() },
  }), { headers: { 'content-type': type } })
  const original = globalThis.fetch
  try {
    globalThis.fetch = respond(['{"type":"route","route":{"model":"m"}}\n{"type":"node","no', 'de":{"label":"A"}}\n{"type":"done","count":1}\n'])
    const seen = []
    const done = await stream('suggest', {}, e => seen.push(e.type))
    assert.deepEqual(seen, ['route', 'node', 'done'])
    assert.equal(done.count, 1)

    globalThis.fetch = respond(['{bad json}\n'])
    await assert.rejects(stream('suggest', {}, () => {}), /解析失败/)
    globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, error: '参数不对' }), { status: 400, headers: { 'content-type': 'application/json' } })
    await assert.rejects(stream('compose', {}, () => {}), /参数不对/)
  } finally {
    globalThis.fetch = original
  }
})

test('readSessionContext and readComposerModel tolerate missing services', async () => {
  services = {}
  registrations()
  assert.deepEqual(readSessionContext('x'), { title: '', workspace: '' })
  assert.equal(await readComposerModel('s'), undefined)
  services = {
    sessions: { list: { getSnapshot: () => ({ byId: { b: { blank: true, cwd: '/w' }, t: { title: 'T', cwd: '' } } }) } },
    modelDirectories: {
      directoryFor: () => ({
        store: { getSnapshot: () => ({ current: null }) },
        load: async () => ({ current: { provider: 'p', model: 'm' } }),
      }),
    },
  }
  registrations()
  assert.deepEqual(readSessionContext('b'), { title: '', workspace: '/w' })
  assert.deepEqual(readSessionContext('t'), { title: 'T', workspace: '' })
  assert.deepEqual(await readComposerModel('cold'), { provider: 'p', model: 'm' })
  services = {}
})

test('collectSentMessages and maxNodeSeq handle both v0.3 useChat stores and legacy session.nodes', () => {
  const v3Store = {
    values: () => [
      { kind: 'assistant', anchorSeq: 4, data: { turn: 1 } },
      { kind: 'user', anchorSeq: 2, data: { seq: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '第一条' }] } },
      { kind: 'steering', anchorSeq: 6, data: { seq: 6, source: { kind: 'user' }, content: [{ type: 'text', text: '插话' }] } },
      { kind: 'turn-tail', anchorSeq: 6.1, data: { turn: 1 } },
    ],
  }
  assert.equal(maxNodeSeq(v3Store, undefined), 6)
  assert.deepEqual(collectSentMessages(v3Store, undefined), [
    { kind: 'user', seq: 2, source: { kind: 'user' }, content: [{ type: 'text', text: '第一条' }] },
    { kind: 'steering', seq: 6, source: { kind: 'user' }, content: [{ type: 'text', text: '插话' }] },
  ])

  const legacy = [
    { kind: 'user', seq: 3, source: { kind: 'user' }, content: '旧版消息' },
    { kind: 'assistant', seq: 5, content: '回复' },
  ]
  assert.equal(maxNodeSeq(undefined, legacy), 5)
  assert.deepEqual(collectSentMessages(undefined, legacy), [
    { kind: 'user', seq: 3, source: { kind: 'user' }, content: '旧版消息' },
  ])
  assert.equal(maxNodeSeq(undefined, undefined), -1)
  assert.deepEqual(collectSentMessages(undefined, undefined), [])
})
