/**
 * Host half of dsh-plugin-mindmap-prompt: a JSON / NDJSON API under
 * `/mindmap-prompt/api/<action>` backed by the shared workspace controller in
 * `@mindmap-prompt/core/node/host.js` and streamed dsh LLM side calls.
 */
import { join } from 'node:path'
import { homedir } from 'node:os'
import { HttpError, badRequest } from '@mindmap-prompt/core/error.js'
import { GENERATION_OPS } from '@mindmap-prompt/core/generation.js'
import {
  createWorkspaceHost, defaultParseSessionId, prepareGeneration, resolveHostConfig,
} from '@mindmap-prompt/core/node/host.js'
import { listModels, resolveRoute, runGeneration } from './generation.js'
import { readConversation } from './conversation.js'

export const name = 'dsh-plugin-mindmap-prompt'
export const inject = ['webServer', 'llm']

export const API_PREFIX = '/mindmap-prompt/api'
const MAX_BODY = 1024 * 1024

/**
 * @typedef {{ provider?: string, model?: string, reasoningEffort?: string, maxTokens: number, timeoutMs: number, dataDir: string }} ResolvedConfig
 */

/**
 * Validate plugin config from cordis.yml. Misconfiguration fails at load.
 * @param {any} raw
 * @returns {ResolvedConfig}
 */
export function resolveConfig(raw = {}) {
  return resolveHostConfig(raw, {
    prefix: name,
    defaultDataDir: join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'mindmap-prompt'),
    includeMaxTokens: true,
  })
}

/**
 * Build the request handler (exported for tests).
 * @param {any} ctx
 * @param {ResolvedConfig} config
 */
export function createHandler(ctx, config) {
  const workspace = createWorkspaceHost({
    dataDir: config.dataDir,
    configModel: config,
    listModels: signal => listModels(ctx, signal),
    readConversation: (sessionId, signal) => readConversation(ctx, sessionId, signal),
    parseSessionId: defaultParseSessionId,
  })

  return async function handler(request, response, peer) {
    if (peer && peer.principal?.kind !== 'owner') {
      sendJson(response, 403, { ok: false, error: '仅限当前工作区所有者访问' })
      return
    }
    if (request.method !== 'POST') {
      sendJson(response, 405, { ok: false, error: 'POST required' })
      return
    }
    const action = new URL(request.url, 'http://localhost').pathname.slice(API_PREFIX.length).replace(/^\/+|\/+$/g, '')
    const abort = new AbortController()
    response.once?.('close', () => { if (!response.writableEnded) abort.abort() })
    try {
      const body = await readBody(request)
      if (Object.hasOwn(GENERATION_OPS, action)) {
        const { parsed, sessionId, route, prompts, locale } = await prepareGeneration(workspace, action, body, {
          resolveRoute: (sid, base) => resolveRoute(ctx, sid, base),
          signal: abort.signal,
        })
        const run = { ...config, prompts, locale }
        const emit = startStream(response)
        emit({ type: 'route', route })
        try {
          const result = await runGeneration(ctx, run, action, parsed, route, emit, abort.signal, sessionId)
          emit({ type: 'done', ...result })
        } catch (error) {
          if (!abort.signal.aborted) emit({ type: 'error', error: error?.message || String(error) })
        }
        response.end()
        return
      }

      const value = await workspace.handleAction(action, body, abort.signal)
      sendJson(response, 200, { ok: true, value })
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { ok: false, error: error.message })
        return
      }
      console.error('[mindmap-prompt] unexpected API error:', error)
      sendJson(response, 500, { ok: false, error: '插件内部处理出错，请查看服务端日志' })
    }
  }
}

/**
 * Switch the response to NDJSON streaming.
 * @param {import('node:http').ServerResponse} response
 * @returns {(event: object) => void}
 */
function startStream(response) {
  response.statusCode = 200
  response.setHeader('content-type', 'application/x-ndjson; charset=utf-8')
  response.setHeader('cache-control', 'no-store, no-transform')
  response.setHeader('x-accel-buffering', 'no')
  response.flushHeaders?.()
  return event => {
    if (!response.writableEnded) response.write(`${JSON.stringify(event)}\n`)
  }
}

/**
 * @param {any} ctx cordis context with `webServer` and `llm`
 * @param {any} rawConfig
 */
export function apply(ctx, rawConfig) {
  const config = resolveConfig(rawConfig)
  const handler = createHandler(ctx, config)
  ctx.effect(() => ctx.webServer.register({ kind: 'prefix', path: API_PREFIX, handler }), 'mindmap-prompt: api route')
}

/** @param {import('node:http').IncomingMessage} request @returns {Promise<any>} */
async function readBody(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY) {
      request.resume?.()
      throw new HttpError(413, '请求体过大（上限 1 MiB）')
    }
    chunks.push(chunk)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (!text) return {}
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw badRequest('请求体不是合法的 JSON')
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw badRequest('请求体必须是 JSON 对象')
  return body
}

/** @param {import('node:http').ServerResponse} response @param {number} status @param {unknown} payload */
function sendJson(response, status, payload) {
  if (response.headersSent) return
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.setHeader('cache-control', 'no-store')
  response.end(JSON.stringify(payload))
}
