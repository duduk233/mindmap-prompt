import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import plugin, { createHandlers, resolveConfig } from '../src/host/index.js'
import { Mindmap, STANDALONE } from '../src/rpc.js'
import { readConversation } from '../src/host/conversation.js'
import { resolveBaseRoute } from '@mindmap-prompt/core/model-route.js'
import { listModels, resolveFallbackRoute } from '../src/host/generation.js'

const selected = { provider: 'test', model: 'editor', reasoningEffort: 'low' }
const sessionId = 'ses_test'

async function withHandlers(t, ctx = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'mindmap-rpc-'))
  t.after(() => rm(dataDir, { recursive: true, force: true }))
  const handlers = createHandlers(ctx, resolveConfig({ dataDir }))
  const call = { signal: new AbortController().signal, error: (type, message) => ({ type, message }) }
  return {
    generate: (action, body, signal = call.signal) => handlers.generate({ action, body }, { ...call, signal }),
    workspace: (action, body = {}) => handlers.workspace({ action, body }, call),
    dataDir,
  }
}

test('registers the same RPC the GUI imports and disposes it on unload', async t => {
  const { dataDir } = await withHandlers(t)
  let disposed = false
  const cleanup = await plugin.setup({
    options: { dataDir },
    rpc: { async register(contract, handlers) {
      assert.equal(contract, Mindmap)
      assert.deepEqual(Object.keys(handlers), ['workspace', 'generate'])
      return { dispose: () => { disposed = true } }
    } },
  })
  assert.equal(disposed, false)
  await cleanup()
  assert.equal(disposed, true)
  assert.throws(() => resolveConfig({ provider: 'test' }), /provider 和 model/)
  assert.throws(() => resolveConfig({ timeoutMs: 1 }), /timeoutMs/)
  assert.throws(() => resolveConfig({ dataDir: 'relative' }), /绝对路径/)
})

test('resolves models in order: session override, plugin setting, composer and OpenCode default', async () => {
  const ctx = { model: { default: async () => ({ data: { providerID: 'host', id: 'default' } }) } }
  const setting = { mode: 'model', provider: 'settings', model: 'plugin-default' }
  const config = { provider: 'config', model: 'configured' }
  const resolveRoute = (choice, set, cfg, sel) => resolveBaseRoute(choice, set, cfg, sel) ?? resolveFallbackRoute(ctx)
  assert.equal((await resolveRoute({ mode: 'model', ...selected }, setting, config, selected)).source, 'custom')
  assert.equal((await resolveRoute(undefined, setting, config, selected)).source, 'picked')
  assert.equal((await resolveRoute(undefined, { mode: 'default' }, config, selected)).source, 'config')
  assert.deepEqual(await resolveRoute({ mode: 'session' }, setting, config, selected), { ...selected, source: 'composer' })
  assert.deepEqual(await resolveRoute(undefined, { mode: 'composer' }, config, undefined), {
    provider: 'host', model: 'default', source: 'fallback',
  })
})

test('generation keeps context opt-in, fails loudly on context error, and returns parsed nodes and cleaned Markdown', async t => {
  const seen = []
  let reads = 0
  let failContext = false
  const ctx = {
    session: { context: async () => {
      reads++
      if (failContext) throw new Error('session unreadable')
      return [
        { type: 'user', text: '需要极简设计 <system-reminder>内部工作目录</system-reminder>' },
        { type: 'assistant', content: [
          { type: 'reasoning', text: '私有分析' },
          { type: 'tool', text: '工具返回' },
          { type: 'text', text: '收到。' },
        ] },
      ]
    } },
    experimental: { generate: { text: async (input, options) => {
      assert.ok(options.signal)
      seen.push(input)
      const text = input.prompt.includes('draft_markdown') ? '```markdown\n## 任务\n\n改进主页\n```'
        : '{"id":"a","label":"配色","options":["深海蓝"]}\n{"parent":"a","label":"主色","options":["#000066"]}'
      return { text }
    } } },
  }
  const { generate } = await withHandlers(t, ctx)
  const { events } = await generate('suggest', { sessionId, model: selected, request: { keyword: '主页' } })
  assert.equal(reads, 0)
  assert.deepEqual(seen[0].model, { providerID: 'test', id: 'editor', variant: 'low' })
  assert.deepEqual(events.map(event => event.type), ['route', 'text', 'node', 'node', 'done'])
  assert.equal(events[3].node.parentRef, events[2].node.ref)
  assert.equal(events[2].node.value, undefined)
  const result = await generate('compose', { sessionId, model: selected, withContext: true, request: { source: '- 深海蓝' } })
  assert.equal(reads, 1)
  assert.match(seen[1].prompt, /需要极简设计/)
  assert.doesNotMatch(seen[1].prompt, /内部工作目录|私有分析|工具返回/)
  assert.equal(result.events.at(-1).prompt, '## 任务\n\n改进主页')

  failContext = true
  const failed = await generate('suggest', { sessionId, model: selected, withContext: true, request: { keyword: '主页' } })
  assert.equal(failed.type, 'failed')
  assert.match(failed.message, /读取当前会话上下文失败/)
})

test('matrix generation emits axes, rows and unaccepted cell drafts', async t => {
  let text = [
    '{"type":"header","label":"页面"}',
    '{"type":"column","id":"c1","label":"配色"}',
    '{"type":"row","label":"主页","cells":{"c1":"蓝色"}}',
  ].join('\n')
  const { generate } = await withHandlers(t, { experimental: { generate: { text: async () => ({ text }) } } })
  const body = { sessionId, model: selected, request: { keyword: '主页' } }
  const { events } = await generate('matrix', body)
  assert.ok(events.some(event => event.type === 'row' && event.row.label === '主页'))
  const bail = new AbortController()
  bail.abort(new Error('cancelled'))
  const aborted = await generate('matrix', body, bail.signal)
  assert.equal(aborted.type, 'failed')
  assert.equal(aborted.message, 'cancelled')
  text = '无有效数据'
  assert.match((await generate('matrix', body)).message, /没有给出可用的表格/)
})

test('uses one write queue across locations, flat templates, and standalone data', async t => {
  const { workspace, dataDir } = await withHandlers(t)
  const other = createHandlers({}, resolveConfig({ dataDir })).workspace
  const call = { signal: new AbortController().signal }
  await Promise.all([
    workspace('save-session-background', { sessionId, background: '一段背景' }),
    other({ action: 'save-session-model', body: { sessionId, choice: { mode: 'session' } } }, call),
  ])
  assert.deepEqual((await workspace('session-background', { sessionId })).value, { background: '一段背景' })
  assert.deepEqual((await workspace('save-session-background', { sessionId, background: '  ' })).value, { background: '' })
  assert.deepEqual((await workspace('save-session-background', { sessionId, background: null })).value, { background: null })
  assert.deepEqual((await workspace('session-model', { sessionId })).value, { mode: 'session' })
  const id = 'standalone'
  await workspace('save-session-context', { sessionId: id, withContext: true })
  assert.equal((await workspace('session-context', { sessionId: id })).value.withContext, false)
  await workspace('save-template', { template: { nodes: [{ label: '风格', children: [{ label: '极简', answer: true }] }], id: 'a', title: '我的模板' } })
  const savedTemplate = (await workspace('templates')).value.templates[0]
  assert.equal(savedTemplate.id, 'a')
  assert.equal('pinned' in savedTemplate, false)
  assert.equal(savedTemplate.nodes[0].children, undefined)
  assert.match((await workspace('save-session-background', { sessionId: 'constructor' })).message, /会话 ID/)
})

test('only recent visible conversation text is included within the budget and malformed content is tolerated', async () => {
  const messages = [
    { type: 'assistant', content: null },
    { type: 'assistant', content: [{ type: 'text', text: 123 }, { type: 'text', text: '正常文本' }] },
    ...Array.from({ length: 10 }, (_, i) => ({ type: 'user', text: `${i}：${'甲'.repeat(4000)}` })),
  ]
  const result = await readConversation({ session: { context: async () => messages } }, sessionId)
  assert.ok(result.chars <= 12000)
  assert.equal(result.truncated, true)
  assert.match(result.text, /用户：9：/)
  assert.doesNotMatch(result.text, /用户：0：/)
})

test('chat generation omits generation-note and returns reply and incremental edit events', async t => {
  let capturedPrompt = ''
  const ctx = {
    experimental: { generate: { text: async input => {
      capturedPrompt = input.prompt
      return {
        text: [
          '{"type":"reply","text":"已补全配色建议。"}',
          '{"type":"add_node","id":"n1","parent":null,"parent_label":"视觉","label":"配色","options":["雾霾蓝"]}',
        ].join('\n'),
      }
    } } },
  }
  const { generate } = await withHandlers(t, ctx)
  const { events } = await generate('chat', {
    sessionId,
    model: selected,
    request: { message: '补充配色', activeView: 'map', keyword: '主页', outline: '- 视觉' },
  })
  assert.doesNotMatch(capturedPrompt, /"generation-note"/)
  assert.ok(events.some(e => e.type === 'reply' && e.text === '已补全配色建议。'))
  assert.ok(events.some(e => e.type === 'chat_add_node' && e.node.label === '配色' && e.node.parentLabel === '视觉'))
  assert.equal(events.at(-1).type, 'done')
  assert.equal(events.at(-1).count, 2)

  // Chat in compose mode returns chat_draft
  const composeChatCtx = {
    experimental: { generate: { text: async () => ({ text: '{"type":"reply","text":"已精简。"}\n{"type":"draft","text":"## 精简版"}' }) } },
  }
  const { generate: genComposeChat } = await withHandlers(t, composeChatCtx)
  const composeChat = await genComposeChat('chat', {
    sessionId,
    model: selected,
    request: { message: '精简', activeView: 'compose', draft: '## 原稿' },
  })
  assert.ok(composeChat.events.some(e => e.type === 'chat_draft' && e.text === '## 精简版'))
})

test('listModels handles omitted variants, readConversation omits dead count, and generate validates request before I/O', async t => {
  const models = await listModels({
    model: { list: async () => ({ data: [{ id: 'm1', name: 'M1', providerID: 'p1', enabled: true }] }) },
    provider: { list: async () => ({ data: [{ id: 'p1', name: 'P1' }] }) },
  })
  assert.equal(models.length, 1)
  assert.deepEqual(models[0].models[0].efforts, [])

  const emptyConv = await readConversation({}, STANDALONE)
  assert.equal(emptyConv.available, false)
  assert.equal(emptyConv.reason, 'not-loaded')
  assert.equal('count' in emptyConv, false)
  const zeroTurnsConv = await readConversation({ session: { context: async () => [] } }, sessionId)
  assert.equal('count' in zeroTurnsConv, false)

  let defaultModelCalls = 0
  let contextCalls = 0
  const { generate } = await withHandlers(t, {
    model: { default: async () => { defaultModelCalls += 1; return { data: null } } },
    session: { context: async () => { contextCalls += 1; return [] } },
  })
  const invalid = await generate('suggest', { sessionId, withContext: true, request: null })
  assert.equal(invalid.type, 'failed')
  assert.equal(defaultModelCalls, 0)
  assert.equal(contextCalls, 0)
})
