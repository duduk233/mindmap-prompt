/**
 * OpenCode server plugin entry: registers `workspace` and `generate` RPC
 * handlers backed by core's `createWorkspaceHost` and `prepareGeneration`.
 */
import { Plugin } from '@opencode/plugin'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { createTimeoutSignal } from '@mindmap-prompt/core/async.js'
import { HttpError, badRequest, localizeError } from '@mindmap-prompt/core/error.js'
import {
  createWorkspaceHost, formatTimeoutError, prepareGeneration, resolveHostConfig,
} from '@mindmap-prompt/core/node/host.js'
import { GENERATION_STARTED, ID, Mindmap, STANDALONE } from '../rpc.js'
import { listModels, resolveFallbackRoute, runGeneration } from './generation.js'
import { readConversation } from './conversation.js'

export function resolveConfig(options = {}) {
  return resolveHostConfig(options, {
    prefix: ID,
    defaultDataDir: join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'opencode', 'mindmap-prompt'),
    badError: badRequest,
  })
}

function parseOpencodeSessionId(value) {
  if (value === STANDALONE) return value
  if (typeof value === 'string' && /^ses_[A-Za-z0-9_-]{1,190}$/.test(value)) return value
  return undefined
}

export function createHandlers(ctx, config, publishStart) {
  const workspace = createWorkspaceHost({
    dataDir: config.dataDir,
    configModel: config,
    listModels: signal => listModels(ctx, signal),
    readConversation: (sessionId, signal, locale) => readConversation(ctx, sessionId, signal, locale),
    parseSessionId: parseOpencodeSessionId,
    standaloneId: STANDALONE,
  })

  async function generate(action, body, signal) {
    const { parsed, route, prompts, locale } = await prepareGeneration(workspace, action, body, {
      requireSession: true,
      resolveRoute: (_sid, base) => base ?? resolveFallbackRoute(ctx, signal),
      signal,
    })
    const requestId = body?.requestId
    const reportStart = publishStart && typeof requestId === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(requestId)
      ? async activeRoute => {
        try {
          await publishStart({ requestId, route: activeRoute })
        } catch {
          // The reply still includes the route if the progress event cannot be delivered.
        }
      }
      : undefined
    return runGeneration(ctx, {
      action,
      parsed,
      route,
      signal,
      prompts,
      locale,
      onStart: reportStart,
    })
  }

  const handle = (run, wrap, timed = false) => async ({ action, body }, call) => {
    const timeoutHandle = timed ? createTimeoutSignal(config.timeoutMs) : undefined
    const timeout = timeoutHandle?.signal
    const signal = timeout ? AbortSignal.any([call.signal, timeout]) : call.signal
    try {
      signal.throwIfAborted()
      return wrap(await run(action, body, signal))
    } catch (rawError) {
      const error = localizeError(rawError, body?.locale)
      if (!timeout?.aborted && !(error instanceof HttpError) && !call.signal?.aborted) {
        console.error('[mindmap-prompt] unexpected RPC error:', error)
      }
      const message = timeout?.aborted ? formatTimeoutError(config.timeoutMs, '', body?.locale) : error?.message || String(error)
      return call.error('failed', message, {})
    } finally {
      timeoutHandle?.dispose()
    }
  }

  return {
    workspace: handle((action, body, signal) => workspace.handleAction(action, body, signal), value => ({ value })),
    generate: handle(generate, events => ({ events }), true),
  }
}

export default Plugin.define({
  id: ID,
  async setup(ctx) {
    const handlers = createHandlers(ctx, resolveConfig(ctx.options), data => registration.events.emit(GENERATION_STARTED, data))
    const registration = await ctx.rpc.register(Mindmap, handlers)
    return () => registration.dispose()
  },
})
