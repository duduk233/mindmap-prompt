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

const { factory, readComposerModel, readSessionContext, stream } = await import('./.build/client.mjs')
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
