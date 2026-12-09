// Integration check against a real OpenCode V2 server and a local model stub.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { OpenCode } from '@opencode/client'
import { generateWithProgress } from '../src/client/api.js'

const cli = process.argv[2] || 'opencode'
const pluginDirectory = process.argv[3] ? resolve(process.argv[3]) : fileURLToPath(new URL('..', import.meta.url)).replace(/[\\/]$/, '')
const profile = await realpath(await mkdtemp(join(tmpdir(), 'mindmap-smoke-')))
const directory = join(profile, 'project')
const configHome = join(profile, 'config')
const received = []
const modelStarted = Promise.withResolvers()
const releaseModel = Promise.withResolvers()
const mock = createServer(async (req, res) => {
  let raw = ''
  for await (const chunk of req) raw += chunk
  const body = JSON.parse(raw || '{}')
  received.push(body)
  if (received.length === 1) {
    modelStarted.resolve()
    await releaseModel.promise
  }
  const instructions = JSON.stringify(body.messages)
  const text = instructions.includes('draft_markdown')
    ? '## 任务\n\n改进主页。'
    : instructions.includes('"user_message"')
      ? '{"type":"reply","text":"已补充声音维度。"}\n{"type":"add_node","label":"声音","options":["极简音效"]}'
      : instructions.includes('Lay out the matrix')
        ? '{"type":"header","label":"页面"}\n{"type":"column","label":"配色"}\n{"type":"row","label":"首页","cells":{"配色":"蓝色"}}'
        : '{"id":"style","parent":null,"label":"视觉风格","question":"使用哪种风格？","options":["极简"]}\n{"type":"generation-note","text":"按主页改进目标，先确定视觉方向。"}'
  const id = 'chatcmpl-mindmap-smoke'
  if (body.stream) {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const emit = choices => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', model: body.model, created: 1, choices })}\n\n`)
    emit([{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }])
    emit([{ index: 0, delta: {}, finish_reason: 'stop' }])
    res.end('data: [DONE]\n\n')
    return
  }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({
    id, object: 'chat.completion', created: 1, model: body.model,
    choices: [{ index: 0, message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
  }))
})
let child
let logs = ''

try {
  mock.listen(0, '127.0.0.1')
  await once(mock, 'listening')
  await mkdir(directory)
  await mkdir(join(configHome, 'opencode'), { recursive: true })
  await writeFile(join(configHome, 'opencode', 'opencode.json'), JSON.stringify({
    model: 'fixture/editor',
    plugins: [pluginDirectory],
    providers: {
      fixture: {
        name: 'Fixture',
        env: ['MINDMAP_SMOKE_KEY'],
        package: '@opencode/ai/providers/openai-compatible',
        settings: { baseURL: `http://127.0.0.1:${mock.address().port}/v1` },
        models: { editor: { name: 'Editor', limit: { context: 64000, output: 8000 } } },
      },
    },
  }))
  child = spawn(cli, ['serve', '--hostname', '127.0.0.1', '--port', '0', '--print-logs'], {
    cwd: directory,
    env: {
      ...process.env,
      HOME: profile,
      XDG_CONFIG_HOME: configHome,
      XDG_DATA_HOME: join(profile, 'data'),
      XDG_STATE_HOME: join(profile, 'state'),
      XDG_CACHE_HOME: join(profile, 'cache'),
      MINDMAP_SMOKE_KEY: 'unused-local-key',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let spawnError
  child.on('error', error => { spawnError = error })
  child.stderr.on('data', chunk => { logs += chunk })
  let stdout = ''
  child.stdout.on('data', chunk => { stdout += chunk; logs += chunk })
  const deadline = Date.now() + 30_000
  let base
  let password
  while ((!base || !password) && Date.now() < deadline) {
    if (spawnError) throw spawnError
    if (child.exitCode !== null) throw new Error(`OpenCode exited with ${child.exitCode}`)
    base = stdout.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0]
    password = stdout.match(/server password (\S+)/)?.[1]
    if (!base || !password) await setTimeout(125)
  }
  assert.ok(base && password, 'OpenCode announced the HTTP address and password')
  const authorization = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`
  const api = async (path, input) => {
    const response = await fetch(`${base}${path}`, {
      headers: { authorization, 'content-type': 'application/json' },
      ...(input === undefined ? {} : { method: 'POST', body: JSON.stringify(input) }),
      signal: AbortSignal.timeout(20_000),
    })
    const data = await response.json()
    assert.ok(response.ok, `${path}: HTTP ${response.status} ${JSON.stringify(data)}`)
    return data
  }
  const rpc = async (method, action, body = {}) => (await api(
    `/api/rpc/opencode-plugin-mindmap-prompt/${method}?location%5Bdirectory%5D=${encodeURIComponent(directory)}`,
    { input: { action, body } },
  )).output
  let installed
  const activationDeadline = Date.now() + 20_000
  while (!installed && Date.now() < activationDeadline) {
    const inventory = await api(`/api/plugin?location%5Bdirectory%5D=${encodeURIComponent(directory)}`)
    installed = inventory.data.find(plugin => plugin.id === 'opencode-plugin-mindmap-prompt' || plugin.source.path === pluginDirectory)
    if (!installed) await setTimeout(150)
  }
  assert.equal(installed?.state.status, 'active', `OpenCode plugin state: ${JSON.stringify(installed?.state)}`)
  assert.equal(installed.features.gui, true)
  const { data: session } = await api('/api/session', { title: 'Smoke', location: { directory } })
  const { value: models } = await rpc('workspace', 'models')
  assert.ok(models.some(provider => provider.id === 'fixture' && provider.models.some(model => model.id === 'editor')))
  assert.equal((await rpc('workspace', 'session-context', { sessionId: session.id })).value.available, true)
  await rpc('workspace', 'save-session-background', { sessionId: session.id, background: '一个文档网站' })
  assert.equal((await rpc('workspace', 'session-background', { sessionId: session.id })).value.background, '一个文档网站')

  const client = OpenCode.make({ baseUrl: base, headers: { authorization } })
  const progress = Promise.withResolvers()
  const generation = generateWithProgress(client, {
    action: 'suggest',
    body: { sessionId: session.id, withContext: true, request: { keyword: '改进主页' } },
  }, { location: { directory }, signal: AbortSignal.timeout(20_000) }, progress.resolve)
  const [route] = await Promise.race([
    Promise.all([progress.promise, modelStarted.promise]),
    generation.then(() => assert.fail('Generation must report the model before its result is available')),
  ])
  assert.equal(route.model, 'editor')
  console.log('OpenCode V2: model progress arrived while the provider response was still blocked')
  releaseModel.resolve()
  const { events } = await generation
  assert.ok(events.some(event => event.type === 'node' && event.node.options.includes('极简')))
  assert.deepEqual(events.find(event => event.type === 'explanation'), {
    type: 'explanation', text: '按主页改进目标，先确定视觉方向。',
  })
  assert.doesNotMatch(events.find(event => event.type === 'text').text, /generation-note/)
  assert.equal(events.at(-1).count, 1)
  const matrix = await rpc('generate', 'matrix', { sessionId: session.id, request: { keyword: '改进主页' } })
  assert.ok(matrix.events.some(event => event.type === 'row' && event.row.cells.配色 === '蓝色'))
  const polished = await rpc('generate', 'compose', {
    sessionId: session.id, request: { keyword: '改进主页', source: '## 任务\n\n改进主页。必须离线可用。' },
  })
  assert.match(polished.events.at(-1).prompt, /改进主页/)
  assert.match(JSON.stringify(received.at(-1).messages), /必须离线可用/)
  assert.ok(!polished.events.some(event => event.type === 'explanation'))
  const chatted = await rpc('generate', 'chat', {
    sessionId: session.id, request: { message: '补充声音', activeView: 'map', keyword: '改进主页', outline: '- 视觉风格' },
  })
  assert.ok(chatted.events.some(event => event.type === 'reply' && event.text === '已补充声音维度。'))
  assert.ok(chatted.events.some(event => event.type === 'chat_add_node' && event.node.label === '声音'))
  assert.equal(received.length, 4)
  assert.ok(received.every(body => body.model === 'editor' && !body.tools?.length))
  const { data: messages } = await api(`/api/session/${session.id}/context`)
  assert.ok(!messages.some(message => message.type === 'user' || message.type === 'assistant'))
  console.log('OpenCode V2: plugin RPC, model discovery, session storage and stateless generation passed')
} catch (error) {
  console.error(logs.replace(/server password \S+/g, 'server password [redacted]').split('\n').slice(-25).join('\n').trim())
  throw error
} finally {
  releaseModel.resolve()
  if (child && child.exitCode === null && child.pid) {
    const exit = once(child, 'exit')
    child.kill()
    await exit
  }
  mock.closeAllConnections()
  await new Promise(resolve => mock.close(resolve))
  await rm(profile, { recursive: true, force: true })
}
