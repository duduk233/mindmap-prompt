import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createDoc } from '../src/model.js'
import { writeAtomic } from '../src/node/fs.js'
import { createHistoryStore } from '../src/node/history.js'
import { createPromptStore } from '../src/node/prompts.js'
import { createSessionStore, createSettingsStore } from '../src/node/settings.js'
import { createTemplateStore } from '../src/node/templates.js'
import { digestConversation, emptyConversation, firstPromptFromText } from '../src/conversation.js'
import { GENERATION_OPS } from '../src/generation.js'
import {
  createWorkspaceHost, prepareGeneration, resolveHostConfig,
} from '../src/node/host.js'

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'mmp-core-test-'))
  try {
    await fn(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('writeAtomic writes cleanly and recovers from corrupted JSON in stores', async () => {
  await withTempDir(async dir => {
    const file = join(dir, 'nested', 'data.json')
    await writeAtomic(file, '{"ok":true}')
    assert.equal(await readFile(file, 'utf8'), '{"ok":true}')

    // Corrupted JSON falls back cleanly without throwing.
    const histFile = join(dir, 'history.json')
    await writeFile(histFile, '{corrupted json', 'utf8')
    const history = createHistoryStore(histFile)
    assert.deepEqual(await history.list(), [])

    const settingsFile = join(dir, 'settings.json')
    await writeFile(settingsFile, 'not-json', 'utf8')
    const settings = createSettingsStore(settingsFile)
    assert.deepEqual((await settings.read()).model, { mode: 'default' })
  })
})

test('history & session stores prevent cold-start read/write races and detect external edits', async () => {
  await withTempDir(async dir => {
    const histFile = join(dir, 'history.json')
    const storeA = createHistoryStore(histFile)
    const storeB = createHistoryStore(histFile)
    const doc = createDoc({ title: '测试导图', nodes: [{ label: '配色' }] })

    // Concurrent cold-start list + saves must never lose writes.
    const [listed, s1, s2] = await Promise.all([
      storeA.list(),
      storeA.save({ id: 'h-1', title: '第一条', prompt: 'p1', doc }),
      storeA.save({ id: 'h-2', title: '第二条', prompt: 'p2', doc }),
    ])
    assert.ok(Array.isArray(listed))
    assert.equal(s1.id, 'h-1')
    assert.equal(s2.id, 'h-2')
    const afterConcurrent = await storeA.list()
    assert.deepEqual(afterConcurrent.map(e => e.id), ['h-2', 'h-1'])

    // External write via a second store instance (simulating another host/process) is picked up.
    await storeB.save({ id: 'h-3', title: '外部写入', prompt: 'p3', doc })
    const reloaded = await storeA.list()
    assert.deepEqual(reloaded.map(e => e.id), ['h-3', 'h-2', 'h-1'])
  })
})

test('session store blocks prototype-chain keys, enforces size limits, and isolates cache copies', async () => {
  await withTempDir(async dir => {
    const sessions = createSessionStore(join(dir, 'session-models.json'))
    for (const bad of ['__proto__', 'constructor', 'prototype', '', '   ', 'x'.repeat(201)]) {
      await assert.rejects(() => sessions.get(bad), /会话 ID 无效/)
      await assert.rejects(() => sessions.patch(bad, { background: 'x' }), /会话 ID 无效/)
    }
    await assert.rejects(() => sessions.patch('ses_1', { constructor: 'bad' }), /非法的字段名/)
    await assert.rejects(() => sessions.patch('ses_1', { background: 'x'.repeat(20000) }), /过大/)

    await sessions.patch('ses_1', { background: '背景 A', withContext: true })
    const fetched = await sessions.get('ses_1')
    fetched.background = '被外部篡改'
    assert.equal((await sessions.get('ses_1')).background, '背景 A', 'get() must return a shallow copy')
  })
})

test('template store serializes writes, sanitizes via toTemplate, rejects traversal, and returns flat list', async () => {
  await withTempDir(async dir => {
    const tplDir = join(dir, 'templates')
    const templates = createTemplateStore(tplDir)

    await assert.rejects(() => templates.save({ id: '../escape', nodes: [] }), /模板 id/)
    await assert.rejects(() => templates.remove('../escape'), /模板 id/)

    // Drop an invalidly named JSON file on disk — list() must skip it.
    await writeAtomic(join(tplDir, 'bad name.json'), JSON.stringify({ title: 'bad', nodes: [] }))

    const saved = await templates.save({
      id: 'tpl-1',
      title: '品牌视觉',
      pinned: true,
      background: '脏字段不应落盘',
      extraGarbage: 123,
      nodes: [
        { label: '顶层答案应过滤', answer: true },
        { label: '风格', question: '什么风格？', options: ['写实'], children: [{ label: '复古', answer: true }] },
      ],
    })
    assert.equal(saved.id, 'tpl-1')
    assert.equal('pinned' in saved, false)
    assert.equal('background' in saved, false)
    assert.equal('extraGarbage' in saved, false)
    assert.deepEqual(saved.nodes, [{ label: '风格', question: '什么风格？' }])

    const list = await templates.list()
    assert.equal(list.length, 1)
    assert.equal(list[0].id, 'tpl-1')
    assert.equal(list[0].title, '品牌视觉')
    assert.deepEqual(list[0].nodes, [{ label: '风格', question: '什么风格？' }])
    assert.equal('template' in list[0], false, 'flat template structure without double wrapper')

    // Serialized save + remove never resurrects removed template.
    await Promise.all([
      templates.save({ id: 'tpl-race', title: '竞态', nodes: [{ label: 'a' }] }),
      templates.remove('tpl-race'),
    ])
    assert.equal((await templates.list()).some(t => t.id === 'tpl-race'), false)
  })
})

test('prompt store works when methods are destructured and serializes save/reset', async () => {
  await withTempDir(async dir => {
    const { save, reset, all, list } = createPromptStore(join(dir, 'prompts'))
    await save('guide', '自定义拆解思路')
    assert.equal((await all()).guide, '自定义拆解思路')
    // Saving empty string resets to default even when destructured (no `this.reset` crash).
    const res = await save('guide', '   ')
    assert.equal(res.custom, false)
    assert.equal((await list()).find(p => p.name === 'guide').custom, false)
    await assert.rejects(() => reset('unknown'), /未知的提示词模板/)
  })
})

test('digestConversation strips system-reminder, collapses blank lines, clips per-message and budgets newest-first', () => {
  const result = digestConversation([
    { role: 'user', text: '旧消息一\n\n旧消息第二段' },
    { role: 'system', text: '应忽略系统消息' },
    { role: 'assistant', text: '回复<system-reminder>内部注入</system-reminder>\n\n\n\n正文' },
    { role: 'user', text: '新消息二' },
  ], { budget: 20, perMessage: 20 })
  assert.equal(result.available, true)
  assert.doesNotMatch(result.text, /内部注入|应忽略|旧消息一/)
  assert.doesNotMatch(result.text, /\n{3,}/)
  assert.match(result.text, /新消息二/)
  assert.equal(result.firstPrompt, '旧消息一')
  assert.equal(result.messages, 2)
  assert.equal('count' in result, false)
  assert.equal(result.total, 3)
  assert.equal(result.truncated, true)

  const english = digestConversation([
    { role: 'user', text: 'First paragraph\n\nSecond paragraph' },
    { role: 'assistant', text: 'Reply' },
  ], { locale: 'en' })
  assert.equal(english.firstPrompt, 'First paragraph')
  assert.match(english.text, /User: First paragraph/)
  assert.match(english.text, /Assistant: Reply/)
})

test('firstPromptFromText reads a whole message first paragraph even when its session context was compacted', () => {
  assert.equal(firstPromptFromText('最早的第一段\r\n\r\n第二段'), '最早的第一段')
  assert.equal(firstPromptFromText('<system-reminder>注入</system-reminder>\n\n正文\n\n后续'), '正文')
  assert.equal(firstPromptFromText('一二三四五六', 4), '一二三四…')
  assert.equal(firstPromptFromText(''), '')
  assert.equal(firstPromptFromText(undefined), '')
})

test('GENERATION_OPS exposes unified suggest/matrix/compose/chat contracts', () => {
  assert.deepEqual(Object.keys(GENERATION_OPS).sort(), ['chat', 'compose', 'matrix', 'suggest'])
  assert.equal(typeof GENERATION_OPS.suggest.createParser, 'function')
  assert.equal(typeof GENERATION_OPS.matrix.createParser, 'function')
  assert.equal(typeof GENERATION_OPS.chat.createParser, 'function')
  assert.equal(GENERATION_OPS.compose.createParser, null)
  assert.equal(typeof GENERATION_OPS.compose.unwrap, 'function')
})

test('createWorkspaceHost shares stores per dataDir, handles all 18 actions, clears empty background, and fails loudly on conversation error', async () => {
  await withTempDir(async dir => {
    let convResult = { available: true, text: '用户：你好', firstPrompt: '第一段提示词', count: 1, messages: 1, total: 1, chars: 5, truncated: false }
    const hostA = createWorkspaceHost({
      dataDir: dir,
      configModel: { provider: 'cfg', model: 'm1' },
      listModels: async () => [{ id: 'cfg', name: 'Cfg', models: [] }],
      readConversation: async () => convResult,
      standaloneId: 'standalone',
    })
    const hostB = createWorkspaceHost({
      dataDir: dir,
      listModels: async () => [],
      readConversation: async () => convResult,
      standaloneId: 'standalone',
    })
    assert.strictEqual(hostA.stores, hostB.stores, 'same dataDir shares serialized stores')

    // Reject relative dataDir.
    assert.throws(() => createWorkspaceHost({ dataDir: 'relative/path', listModels: async () => [], readConversation: async () => convResult }), /绝对路径/)

    // 1. models
    assert.equal((await hostA.handleAction('models')).length, 1)
    // 2-3. settings / save-settings
    assert.deepEqual((await hostA.handleAction('settings')).config, { provider: 'cfg', model: 'm1' })
    await hostA.handleAction('save-settings', { settings: { model: { mode: 'model', provider: 'p', model: 'm2' } } })
    assert.equal((await hostB.handleAction('settings')).model.model, 'm2')
    // 4-5. session-model / save-session-model
    assert.deepEqual(await hostA.handleAction('session-model', { sessionId: 's1' }), { mode: 'plugin' })
    await hostA.handleAction('save-session-model', { sessionId: 's1', choice: { mode: 'session' } })
    assert.deepEqual(await hostA.handleAction('session-model', { sessionId: 's1' }), { mode: 'session' })
    // 6-7. session-context / save-session-context (standalone disables withContext / withFirstPrompt)
    await hostA.handleAction('save-session-context', { sessionId: 'standalone', withContext: true, withDraft: false, withFirstPrompt: true })
    const standaloneCtx = await hostA.handleAction('session-context', { sessionId: 'standalone' })
    assert.equal(standaloneCtx.withContext, false)
    assert.equal(standaloneCtx.withDraft, false)
    assert.equal(standaloneCtx.withFirstPrompt, false)
    assert.equal(standaloneCtx.firstPrompt, '')
    await hostA.handleAction('save-session-context', { sessionId: 's1', withContext: true, withFirstPrompt: true })
    const sessionCtx = await hostA.handleAction('session-context', { sessionId: 's1' })
    assert.equal(sessionCtx.withContext, true)
    assert.equal(sessionCtx.withFirstPrompt, true)
    assert.equal(sessionCtx.firstPrompt, '第一段提示词')
    // Host-level validation errors localize from the request locale.
    const englishErr = await hostA.handleAction('session-background', { sessionId: '__proto__', locale: 'en' }).catch(error => error)
    assert.match(englishErr.message, /Invalid session id/)
    assert.match((await hostA.handleAction('session-background', { sessionId: '__proto__' }).catch(error => error)).message, /会话 ID 无效/)
    // 8-9. session-background / save-session-background (explicit clear keeps '', null resets to null)
    await hostA.handleAction('save-session-background', { sessionId: 's1', background: '我的背景' })
    assert.deepEqual(await hostA.handleAction('session-background', { sessionId: 's1' }), { background: '我的背景' })
    assert.deepEqual(await hostA.handleAction('save-session-background', { sessionId: 's1', background: '   ' }), { background: '' })
    assert.deepEqual(await hostA.handleAction('session-background', { sessionId: 's1' }), { background: '' })
    assert.deepEqual(await hostA.handleAction('save-session-background', { sessionId: 's1', background: null }), { background: null })
    assert.deepEqual(await hostA.handleAction('session-background', { sessionId: 's1' }), { background: null })
    // 10-12. templates / save-template / delete-template
    await hostA.handleAction('save-template', { template: { id: 'tpl-a', title: '模板 A', nodes: [{ label: '风格' }] } })
    assert.equal((await hostA.handleAction('templates')).templates.length, 1)
    await hostA.handleAction('delete-template', { id: 'tpl-a' })
    assert.equal((await hostA.handleAction('templates')).templates.length, 0)
    // 13-15. prompts / save-prompt / reset-prompt
    await hostA.handleAction('save-prompt', { name: 'guide', content: '新指南' })
    assert.equal((await hostA.promptsAll()).guide, '新指南')
    await hostA.handleAction('reset-prompt', { name: 'guide' })
    assert.equal((await hostA.handleAction('prompts')).prompts.find(p => p.name === 'guide').custom, false)
    // 16-18. history / save-history / delete-history
    const savedHist = await hostA.handleAction('save-history', { entry: { id: 'h-a', prompt: '你好', doc: createDoc({ title: 'T' }) } })
    assert.equal((await hostA.handleAction('history')).length, 1)
    await hostA.handleAction('delete-history', { id: savedHist.id })
    assert.equal((await hostA.handleAction('history')).length, 0)

    // Unknown action throws 404 HttpError.
    await assert.rejects(() => hostA.handleAction('unknown-action'), err => err.status === 404)

    // loadConversation succeeds normally and fails loudly on `reason: 'error'`.
    assert.equal(await hostA.loadConversation('s1', true), '用户：你好')
    assert.equal(await hostA.loadConversation('s1', false), undefined)
    convResult = { available: false, reason: 'error', text: '' }
    await assert.rejects(() => hostA.loadConversation('s1', true), /读取当前会话上下文失败/)
  })
})

test('conversation CRLF/emptyConversation, resolveHostConfig, and prepareGeneration parse-before-IO', async () => {
  assert.deepEqual(emptyConversation('missing'), {
    available: false, reason: 'missing', messages: 0, total: 0, chars: 0, truncated: false,
  })
  assert.equal('count' in emptyConversation(), false)
  assert.equal('text' in emptyConversation(), false)

  const crlf = digestConversation([
    { role: 'user', text: '第一行\r\n\r\n\r\n\r\n第二行' },
  ], { budget: 200, perMessage: 200 })
  assert.equal(crlf.text, '用户：第一行\n\n第二行')

  await withTempDir(async dir => {
    const resolved = resolveHostConfig({ dataDir: dir, timeoutMs: 5000 }, { prefix: 'test', defaultDataDir: '/tmp/default' })
    assert.equal(resolved.dataDir, dir)
    assert.equal(resolved.timeoutMs, 5000)

    let routeCalls = 0
    let convCalls = 0
    let promptCalls = 0
    const workspace = createWorkspaceHost({
      dataDir: dir,
      listModels: async () => [],
      readConversation: async () => { convCalls++; return { available: true, text: 'hi' } },
    })
    workspace.resolveRequestRoute = async () => { routeCalls++; return { provider: 'p', model: 'm' } }
    workspace.promptsAll = async () => { promptCalls++; return {} }

    // Unknown action fails before any route/conversation/prompt IO.
    await assert.rejects(
      () => prepareGeneration(workspace, 'unknown', { request: {} }),
      err => err.status === 404,
    )
    await assert.rejects(
      () => prepareGeneration(workspace, 'chat', { locale: 'en', request: {} }),
      /Enter a follow-up message/,
    )
    await assert.rejects(
      () => prepareGeneration(workspace, 'chat', { request: {} }),
      /请输入想追问的内容/,
    )
    // Invalid suggest request throws badRequest before any IO.
    await assert.rejects(
      () => prepareGeneration(workspace, 'suggest', { request: null }),
      err => err.status === 400,
    )
    assert.equal(routeCalls, 0)
    assert.equal(convCalls, 0)
    assert.equal(promptCalls, 0)

    // Valid request proceeds through IO and returns route/system/user/parser.
    const prepared = await prepareGeneration(workspace, 'suggest', {
      sessionId: 's1',
      request: { keyword: '海报' },
    })
    assert.equal(prepared.route.model, 'm')
    assert.equal(typeof prepared.op.createParser, 'function')
    assert.equal(routeCalls, 1)
    assert.equal(promptCalls, 1)
  })
})
