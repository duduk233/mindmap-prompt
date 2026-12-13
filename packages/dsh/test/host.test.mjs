import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { API_PREFIX, apply, createHandler, resolveConfig } from '../src/host/index.js'
import { parseModelSetting, resolveBaseRoute } from '@mindmap-prompt/core/model-route.js'
import { createSettingsStore } from '@mindmap-prompt/core/node/settings.js'
import { listModels, resolveRoute, streamModel } from '../src/host/generation.js'
import { readConversation } from '../src/host/conversation.js'

function fakeLlm(text, seen = [], extra = {}) {
  return {
    listProviders: () => [{ id: 'p', name: 'P' }],
    listModels: async () => [{ id: 'm', name: 'M' }],
    async *stream(options) {
      seen.push(options)
      yield { type: 'reasoning-delta', index: 0, text: '想一想…' }
      for (let i = 0; i < text.length; i += 7) yield { type: 'text-delta', index: 0, text: text.slice(i, i + 7) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
    ...extra,
  }
}

async function post(handler, action, body, options = {}) {
  const raw = options.rawBody ?? Buffer.from(JSON.stringify(body))
  const request = Readable.from([raw])
  request.method = options.method ?? 'POST'
  request.url = `${API_PREFIX}/${action}`
  const response = {
    statusCode: 0, headers: {}, body: '', headersSent: false, writableEnded: false,
    setHeader(k, v) { this.headers[k] = v },
    flushHeaders() { this.headersSent = true },
    write(text) { this.body += text },
    end(text) { if (text) this.body += text; this.writableEnded = true },
    once() {},
  }
  await handler(request, response, options.peer)
  if (String(response.headers['content-type']).includes('ndjson')) {
    const events = response.body.trim().split('\n').map(line => JSON.parse(line))
    return { status: response.statusCode, headers: response.headers, events, done: events.find(e => e.type === 'done'), error: events.find(e => e.type === 'error') }
  }
  return { status: response.statusCode, headers: response.headers, json: JSON.parse(response.body) }
}

async function withDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'mmp-host-'))
  try {
    return await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('resolveConfig validates pairs, ranges, absolute dataDir, and apply releases route on unload', () => {
  assert.equal(resolveConfig({}).maxTokens, 8192)
  assert.throws(() => resolveConfig({ provider: 'x' }), /provider 和 model/)
  assert.throws(() => resolveConfig({ maxTokens: 1 }), /maxTokens/)
  assert.throws(() => resolveConfig({ dataDir: 'relative/path' }), /绝对路径/)
  const c = resolveConfig({ provider: 'a', model: 'b', reasoningEffort: 'low', dataDir: '/d' })
  assert.deepEqual([c.provider, c.model, c.reasoningEffort, c.dataDir], ['a', 'b', 'low', '/d'])
  assert.equal('templatesDir' in c, false)

  const routes = new Map()
  const webServer = {
    register: r => {
      if (routes.has(r.path)) throw new Error(`duplicate ${r.path}`)
      routes.set(r.path, r)
      return () => routes.delete(r.path)
    },
  }
  const activate = () => {
    const disposers = []
    apply({ webServer, llm: fakeLlm(''), effect: fn => { disposers.push(fn()) } }, {})
    return () => disposers.forEach(d => d())
  }
  const unload = activate()
  assert.equal(routes.get('/mindmap-prompt/api').kind, 'prefix')
  unload()
  assert.equal(routes.size, 0)
  activate()
  assert.equal(routes.size, 1)
})

test('HTTP semantics: 405 on GET, 404 on unknown action, 413 on oversized body, 400 on bad JSON, 403 on non-owner peer', () => withDir(async dir => {
  const handler = createHandler({ llm: fakeLlm('') }, resolveConfig({ dataDir: dir }))
  assert.equal((await post(handler, 'models', {}, { method: 'GET' })).status, 405)
  assert.equal((await post(handler, 'nope', {})).status, 404)
  assert.equal((await post(handler, 'models', {}, { rawBody: Buffer.from('{bad') })).status, 400)
  assert.equal((await post(handler, 'models', {}, { rawBody: Buffer.alloc(1024 * 1024 + 16, 65) })).status, 413)
  assert.equal((await post(handler, 'models', {}, { peer: { principal: { kind: 'share-viewer' } } })).status, 403)
  assert.equal((await post(handler, 'models', {}, { peer: { principal: { kind: 'owner' } } })).status, 200)
}))

test('suggest streams route, reasoning, deduplicated nodes, and candidate values', () => withDir(async dir => {
  const seen = []
  const lines = [
    '{"id":"a","parent":null,"label":"视觉风格","question":"整体走什么风格？"}',
    '{"id":"a1","parent":"a","label":"美术流派","question":"参考哪种画风？","options":["日系二次元","像素风","日系二次元"]}',
    '{"id":"a2","parent":"a","label":"美术流派","question":"重复同级也会跳过"}',
    '{"id":"b","parent":null,"label":"已存在","question":""}',
    'not json',
  ].join('\n')
  const ctx = {
    llm: fakeLlm(lines, seen),
    get: name => name === 'sessions' ? { get: id => id === 's1' ? { requestHeader: () => ({ config: { provider: 'deepseek', model: 'deepseek-chat' } }) } : undefined, list: () => [] } : undefined,
  }
  const handler = createHandler(ctx, resolveConfig({ dataDir: dir }))
  const { status, headers, events, done, error } = await post(handler, 'suggest', { sessionId: 's1', request: { mode: 'children', keyword: '好看', background: '卡牌手游', existing: ['已存在'] } })
  assert.equal(status, 200)
  assert.equal(headers['cache-control'], 'no-store, no-transform')
  assert.equal(error, undefined)
  assert.deepEqual(events[0], { type: 'route', route: { provider: 'deepseek', model: 'deepseek-chat', source: 'session' } })
  assert.ok(events.some(e => e.type === 'reasoning' && e.text === '想一想…'))
  const nodes = events.filter(e => e.type === 'node').map(e => e.node)
  assert.deepEqual(nodes.map(n => [n.label, n.parentRef]), [['视觉风格', null], ['美术流派', 'a']])
  assert.deepEqual(nodes[1].options, ['日系二次元', '像素风'])
  assert.equal(done.count, 2)

  // Candidate values skip duplicates and existing items.
  const valHandler = createHandler({ llm: fakeLlm('{"value":"极简"}\n{"value":"极简"}\n{"value":"玻璃拟态"}\n{"value":"旧的"}') }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir }))
  const valRes = await post(valHandler, 'suggest', { request: { mode: 'values', label: '风格', existing: ['旧的'] } })
  assert.deepEqual(valRes.events.filter(e => e.type === 'value').map(e => e.value), ['极简', '玻璃拟态'])
}))

test('fallback JSON document/array parsing and compose streaming', () => withDir(async dir => {
  const doc = '```json\n{"nodes":[{"label":"色彩","question":"?","children":[{"label":"主色","options":["#3A6DF0"]}]}]}\n```'
  const ok = await post(createHandler({ llm: fakeLlm(doc) }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir })), 'suggest', { request: { keyword: 'k' } })
  assert.deepEqual(ok.events.filter(e => e.type === 'node').map(e => e.node.label), ['色彩', '主色'])

  const arr = await post(createHandler({ llm: fakeLlm('["极简","复古"]') }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir })), 'suggest', { request: { mode: 'values', keyword: 'k' } })
  assert.deepEqual(arr.events.filter(e => e.type === 'value').map(e => e.value), ['极简', '复古'])

  const bad = await post(createHandler({ llm: fakeLlm('no json here') }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir })), 'suggest', { request: { keyword: 'k' } })
  assert.match(bad.error.error, /没有给出可用的节点/)

  const composeHandler = createHandler({ llm: fakeLlm('```\n## 配色\n- **主色**：#3A6DF0\n```') }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir }))
  const composed = await post(composeHandler, 'compose', { request: { keyword: '好看', source: '## 配色\n\n- **主色**：#3A6DF0', includeDecideMarker: true } })
  assert.equal(composed.done.prompt, '## 配色\n- **主色**：#3A6DF0')
  assert.equal((await post(composeHandler, 'compose', { request: { keyword: 'k' } })).status, 400)
}))

test('model settings, mtime reload on external edit, prepareCall, per-session choices, and prototype-key defense', () => withDir(async dir => {
  const seen = []
  const prepared = []
  const llm = fakeLlm('{"value":"a"}', seen, {
    prepareCall: async (config, signal) => {
      assert.ok(signal instanceof AbortSignal)
      prepared.push(config)
      return {
        config: { ...config, temperature: 0.2 },
        async *stream(options) {
          seen.push(options)
          yield { type: 'text-delta', index: 0, text: '{"value":"a"}' }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
    resolveModelInfo: async (provider, model) => ({ provider, id: model, name: model, reasoning: { efforts: [{ id: 'low', name: '低' }], defaultEffort: 'low' } }),
  })
  const handler = createHandler({ llm }, resolveConfig({ provider: 'cfg', model: 'cfg-model', reasoningEffort: 'low', dataDir: dir }))
  const listed = await post(handler, 'models', {})
  assert.equal(listed.json.value[0].models[0].efforts[0].id, 'low')

  await post(handler, 'save-settings', { settings: { model: { mode: 'model', provider: 'p', model: 'm', reasoningEffort: 'low' } } })
  const res = await post(handler, 'suggest', { sessionId: 'sess-42', model: { provider: 'deepseek', model: 'v4' }, request: { mode: 'values' } })
  assert.deepEqual(res.events[0].route, { provider: 'p', model: 'm', reasoningEffort: 'low', source: 'picked' })
  assert.equal(seen.at(-1).sessionId, 'sess-42')
  assert.equal(seen.at(-1).purpose, 'mindmap-prompt')
  assert.equal(prepared.length, 1)

  // External disk edit to settings.json is picked up via mtime+size check.
  const settingsFile = join(dir, 'settings.json')
  await writeFile(settingsFile, JSON.stringify({ model: { mode: 'composer' } }))
  const future = new Date(Date.now() + 5000)
  await utimes(settingsFile, future, future)
  const afterDiskEdit = await post(handler, 'suggest', { sessionId: 'sess-42', model: { provider: 'deepseek', model: 'v4' }, request: { mode: 'values' } })
  assert.deepEqual(afterDiskEdit.events[0].route, { provider: 'deepseek', model: 'v4', source: 'composer' })

  // Corrupt settings file survives cleanly and config fallback uses resolveBaseRoute.
  await writeFile(join(dir, 'bad.json'), '{not json')
  const { model: badSetting } = await createSettingsStore(join(dir, 'bad.json')).read()
  assert.deepEqual(resolveBaseRoute(undefined, badSetting, { provider: 'c', model: 'cm' }), { provider: 'c', model: 'cm', source: 'config' })
  assert.throws(() => parseModelSetting({ mode: 'weird' }), /未知/)

  // Per-session model & background state (explicit clear keeps '', null resets to null).
  await post(handler, 'save-session-model', { sessionId: 's1', choice: { mode: 'model', provider: 'p', model: 'm' } })
  await post(handler, 'save-session-background', { sessionId: 's1', background: '二次元卡牌手游' })
  assert.deepEqual((await post(handler, 'session-model', { sessionId: 's1' })).json.value, { mode: 'model', provider: 'p', model: 'm' })
  assert.deepEqual((await post(handler, 'session-background', { sessionId: 's1' })).json.value, { background: '二次元卡牌手游' })
  assert.deepEqual((await post(handler, 'save-session-background', { sessionId: 's1', background: '   ' })).json.value, { background: '' })
  assert.deepEqual((await post(handler, 'session-background', { sessionId: 's1' })).json.value, { background: '' })
  assert.deepEqual((await post(handler, 'save-session-background', { sessionId: 's1', background: null })).json.value, { background: null })
  assert.equal((await post(handler, 'save-session-background', { sessionId: 's1', background: 5 })).status, 400)

  // Prototype-chain keys are rejected as invalid session IDs.
  assert.equal((await post(handler, 'session-background', { sessionId: 'constructor' })).status, 400)
  assert.equal((await post(handler, 'save-session-background', { sessionId: '__proto__', background: 'x' })).status, 400)
}))

test('listModels cache is not poisoned when the first caller aborts mid-fetch', async () => {
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const llm = {
    listProviders: () => [{ id: 'p', name: 'P' }],
    listModels: async () => [{ id: 'm', name: 'M' }],
    resolveModelInfo: async (_provider, _model, signal) => {
      started.resolve()
      await gate.promise
      signal?.throwIfAborted()
      return { reasoning: { efforts: [{ id: 'low', name: '低' }], defaultEffort: 'low' } }
    },
  }
  const callerA = new AbortController()
  const pendingA = listModels({ llm }, callerA.signal)
  await started.promise
  callerA.abort(new Error('caller A left'))
  await assert.rejects(pendingA, /caller A left/)

  gate.resolve()
  const modelsB = await listModels({ llm })
  assert.deepEqual(modelsB[0].models[0].efforts, [{ id: 'low', name: '低' }])
})

test('max-tokens without output and route fallback chain', async () => {
  await withDir(async dir => {
    const llm = { async *stream() { yield { type: 'reasoning-delta', index: 0, text: 'thinking' }; yield { type: 'finish', reason: { kind: 'max-tokens' } } } }
    const { error } = await post(createHandler({ llm }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir })), 'suggest', { request: { mode: 'values' } })
    assert.match(error.error, /maxTokens/)
  })
  const sessions = { get: () => undefined, list: () => [{ requestHeader: () => ({ config: { provider: 'new', model: 'n' } }) }] }
  assert.deepEqual(await resolveRoute({ get: () => sessions, llm: fakeLlm('') }, 'x'), { provider: 'new', model: 'n', source: 'recent-session' })
  assert.deepEqual(await resolveRoute({ get: () => { throw new Error('absent') }, llm: fakeLlm('') }, 'x'), { provider: 'p', model: 'm', source: 'fallback' })
  await assert.rejects(resolveRoute({ llm: { listProviders: () => [] } }, 'x'), /找不到可用模型/)
})

test('matrix streaming emits deduplicated header, columns, and known-column rows', () => withDir(async dir => {
  const lines = [
    '{"type":"header","label":"状态"}',
    '{"type":"column","label":"对应用例","question":"哪个测试用例？"}',
    '{"type":"row","label":"开局","cells":{"对应用例":"boot","不存在的列":"x"}}',
    '{"type":"row","label":"开局"}',
  ].join('\n') + '\n'
  const handler = createHandler({ llm: fakeLlm(lines) }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir }))
  const res = await post(handler, 'matrix', { sessionId: 's', request: { mode: 'matrix', keyword: '游戏反馈' } })
  assert.deepEqual(res.events.filter(e => ['header', 'column', 'row', 'done'].includes(e.type)), [
    { type: 'header', label: '状态' },
    { type: 'column', column: { label: '对应用例', question: '哪个测试用例？' } },
    { type: 'row', row: { label: '开局', cells: { 对应用例: 'boot' } } },
    { type: 'done', count: 3 },
  ])
}))

test('prompt templates, conversation context extraction, fail-fast on context error, and flat template/history stores', () => withDir(async dir => {
  const seen = []
  const session = {
    deriveMessages: () => [
      { role: 'system', content: [{ type: 'text', text: 'SYSTEM PROMPT' }] },
      { role: 'user', content: [{ type: 'text', text: '做一个像素风小游戏' }] },
      { role: 'assistant', content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: '好的' }] },
      { role: 'user', content: 'Time sampled', source: { kind: 'time-context' } },
      { role: 'user', content: [{ type: 'text', text: '<system-reminder>cwd</system-reminder>' }] },
    ],
  }
  const brokenSession = { deriveMessages: () => { throw new Error('disk broken') } }
  const handler = createHandler({
    llm: fakeLlm('{"value":"a"}', seen),
    sessions: { get: id => id === 's1' ? session : id === 's-err' ? brokenSession : undefined },
  }, resolveConfig({ provider: 'p', model: 'm', dataDir: dir }))

  // Editable prompt templates.
  await post(handler, 'save-prompt', { name: 'guide', content: '你是游戏 UI 顾问。' })
  await post(handler, 'suggest', { sessionId: 's1', withContext: true, request: { mode: 'values', label: 'x', conversation: 'FORGED' } })
  assert.match(seen.at(-1).system, /^你是游戏 UI 顾问。/)
  const userMsg = seen.at(-1).messages[0].content[0].text
  assert.match(userMsg, /"conversation": "用户：做一个像素风小游戏\\n\\n助手：好的"/)
  assert.doesNotMatch(userMsg, /SYSTEM PROMPT|思考|FORGED|system-reminder|Time sampled/)
  await post(handler, 'reset-prompt', { name: 'guide' })
  assert.deepEqual(await readdir(join(dir, 'prompts')), [])

  // withContext fails loudly instead of silently degrading when reading conversation errors.
  const errRes = await post(handler, 'suggest', { sessionId: 's-err', withContext: true, request: { mode: 'values', label: 'x' } })
  assert.equal(errRes.status, 502)
  assert.match(errRes.json.error, /读取当前会话上下文失败/)

  // Stored read-only session fallback.
  const closed = []
  const stored = {
    sessions: { get: () => undefined },
    sessionPersistence: {
      open: async id => ({
        read: async () => ({ events: [{ type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: '旧问题' }] } }] }),
        close: async () => { closed.push(id) },
      }),
    },
  }
  assert.equal((await readConversation(stored, 'old')).text, '用户：旧问题')
  assert.deepEqual(closed, ['old'])

  // Flat user templates store (no pinned field, path traversal rejected).
  await post(handler, 'save-template', { template: { id: 'tpl-a', title: '模板 A', nodes: [{ label: 'A', children: [{ label: '答案', answer: true }] }] } })
  assert.equal((await post(handler, 'save-template', { template: { id: '../evil', nodes: [] } })).status, 400)
  const tplRes = (await post(handler, 'templates', {})).json.value
  assert.equal(tplRes.dir, join(dir, 'templates'))
  assert.equal(tplRes.templates.length, 1)
  assert.equal(tplRes.templates[0].id, 'tpl-a')
  assert.equal('pinned' in tplRes.templates[0], false)
  assert.equal(tplRes.templates[0].nodes[0].children, undefined)

  const savedHist = (await post(handler, 'save-history', {
    entry: {
      id: 'h1',
      title: '桂湖公园',
      prompt: '## 任务\n设计公园',
      savedAt: 1733011200000,
      doc: { title: '桂湖公园', nodes: [{ label: '风格', children: [{ label: '江南园林', answer: true }] }, { label: '色调' }] },
    },
  })).json.value
  assert.deepEqual(savedHist.summary, { mapAnswered: 1, mapTotal: 2, matrixRows: 0, matrixCols: 0 })
  assert.equal(typeof savedHist.savedAt, 'number')
  await post(handler, 'delete-history', { id: 'h1' })
  assert.deepEqual((await post(handler, 'history', {})).json.value, [])

  // Streaming follow-up chat endpoint returns reply + incremental node ops.
  const chatLines = [
    '{"type":"reply","text":"已补充声音维度。"}',
    '{"type":"add_node","id":"c1","parent":null,"parent_label":"风格","label":"声音","options":["胶片噪声"]}',
  ].join('\n')
  const chatHandler = createHandler(
    { llm: fakeLlm(chatLines) },
    resolveConfig({ provider: 'p', model: 'm', dataDir: dir }),
  )
  const chatRes = await post(chatHandler, 'chat', {
    sessionId: 's1',
    request: { message: '补充声音', activeView: 'map', keyword: '视频', outline: '- 风格' },
  })
  assert.equal(chatRes.status, 200)
  assert.equal(chatRes.error, undefined)
  assert.ok(chatRes.events.some(e => e.type === 'reply' && e.text === '已补充声音维度。'))
  assert.ok(chatRes.events.some(e => e.type === 'chat_add_node' && e.node.label === '声音' && e.node.parentLabel === '风格'))
  // Chat in compose mode emits reply + chat_draft
  const composeChatHandler = createHandler(
    { llm: fakeLlm('{"type":"reply","text":"已精简约束。"}\n{"type":"draft","text":"## 精简版"}') },
    resolveConfig({ provider: 'p', model: 'm', dataDir: dir }),
  )
  const composeChatRes = await post(composeChatHandler, 'chat', {
    sessionId: 's1',
    request: { message: '精简', activeView: 'compose', draft: '## 原稿' },
  })
  assert.ok(composeChatRes.events.some(e => e.type === 'chat_draft' && e.text === '## 精简版'))

  // prepareCall timeout throws friendly Chinese error message
  await assert.rejects(
    streamModel({
      llm: {
        prepareCall: async (_cfg, signal) => new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        }),
      },
    }, { maxTokens: 512, timeoutMs: 40 }, {
      route: { provider: 'p', model: 'm' },
      system: 'sys',
      user: 'usr',
      onDelta() {},
    }),
    /AI 调用超时/,
  )

  // readConversation omits dead `count` on empty result and propagates AbortSignal abort.
  const emptyConv = await readConversation({}, 'missing-session')
  assert.equal(emptyConv.available, false)
  assert.equal('count' in emptyConv, false)

  const preAborted = new AbortController()
  preAborted.abort(new Error('client aborted'))
  await assert.rejects(
    () => readConversation({ conversations: { load: async () => ({ messages: [] }) } }, 's1', preAborted.signal),
    /client aborted/,
  )
}))
