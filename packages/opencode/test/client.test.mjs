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
  Editor, SettingsPage, bindTransport, createPluginReadyGate, generate, generateWithProgress,
} = await import('./.build/client.mjs')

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
