import { abortError, awaitWithSignal, createTimeoutSignal } from '@mindmap-prompt/core/async.js'
import { badRequest } from '@mindmap-prompt/core/error.js'
import { executeGeneration } from '@mindmap-prompt/core/generation.js'
import { isEnglish } from '@mindmap-prompt/core/i18n.js'
import { formatTimeoutError } from '@mindmap-prompt/core/node/host.js'
import { safeGet } from './cordis.js'

const MODEL_CACHE_TTL_MS = 15_000
const MODEL_INFO_TIMEOUT_MS = 15_000
const MODEL_INFO_CONCURRENCY = 8
const modelListCache = new WeakMap()

/** Request purpose declared on side calls (model-hidden transport metadata). */
const PURPOSE = 'mindmap-prompt'

/**
 * Pick the route for a side call: base priority chain (per-session custom ->
 * plugin setting -> cordis config -> composer model), falling back to live
 * session history, recent sessions, or the first available provider model.
 * @param {any} ctx
 * @param {string | undefined} sessionId
 * @param {any} [routeInput] pre-resolved route
 */
export async function resolveRoute(ctx, sessionId, routeInput) {
  if (routeInput?.provider && routeInput?.model) return routeInput
  const sessions = safeGet(ctx, 'sessions')
  const fromSession = session => {
    const header = typeof session?.requestHeader === 'function' ? session.requestHeader() : undefined
    const route = header?.config
    if (!route?.provider || !route?.model) return undefined
    return route.reasoningEffort
      ? { provider: route.provider, model: route.model, reasoningEffort: route.reasoningEffort }
      : { provider: route.provider, model: route.model }
  }
  if (sessionId && sessions?.get) {
    const route = fromSession(sessions.get(sessionId))
    if (route) return { ...route, source: 'session' }
  }
  const all = typeof sessions?.list === 'function'
    ? sessions.list()
    : typeof sessions?.values === 'function' ? [...sessions.values()] : []
  for (const session of [...all].reverse()) {
    const route = fromSession(session)
    if (route) return { ...route, source: 'recent-session' }
  }
  const providers = typeof ctx.llm?.listProviders === 'function' ? ctx.llm.listProviders() : []
  for (const provider of providers) {
    const models = await ctx.llm.listModels(provider.id).catch(() => [])
    if (models.length) return { provider: provider.id, model: models[0].id, source: 'fallback' }
  }
  throw badRequest(
    '找不到可用模型：请在编辑器右上角的模型菜单或 dsh「插件」页里选择模型，或在输入框选择一个模型',
    'No model available: choose one from the editor model menu, the dsh Plugins page, or the composer model picker',
  )
}

/**
 * Stream one side call through `ctx.llm.prepareCall` (or `ctx.llm.stream` in mocks),
 * carrying `sessionId` and `purpose`.
 * @param {any} ctx
 * @param {{ maxTokens: number, timeoutMs: number }} config
 * @param {{ route: any, sessionId?: string, system: string, user: string, signal?: AbortSignal, onDelta: (kind: 'reasoning' | 'text', text: string) => void }} call
 * @returns {Promise<string>}
 */
export async function streamModel(ctx, config, call) {
  const { route } = call
  const timeoutHandle = createTimeoutSignal(config.timeoutMs)
  const timeout = timeoutHandle.signal
  const combined = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout
  const message = {
    id: `mindmap-prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    role: 'user',
    content: [{ type: 'text', text: call.user }],
    source: { kind: 'plugin', plugin: 'dsh-plugin-mindmap-prompt' },
  }
  const proposed = {
    provider: route.provider,
    model: route.model,
    ...route.reasoningEffort ? { reasoningEffort: route.reasoningEffort } : {},
    maxTokens: config.maxTokens,
  }
  let text = ''
  let finish
  const en = isEnglish(config.locale)
  const timedOut = () => new Error(formatTimeoutError(
    config.timeoutMs,
    en ? 'increase timeoutMs in plugin config or pick a faster model' : '可在插件配置里调大 timeoutMs，或换一个更快的模型',
    config.locale,
  ))
  try {
    let resolved = proposed
    let dispatch = options => ctx.llm.stream(options)
    if (typeof ctx.llm.prepareCall === 'function') {
      const prepared = await ctx.llm.prepareCall(proposed, combined)
      resolved = prepared.config
      dispatch = options => prepared.stream(options)
    }
    const request = {
      ...resolved,
      system: call.system,
      messages: [message],
      ...call.sessionId ? { sessionId: call.sessionId } : {},
      purpose: PURPOSE,
      signal: combined,
    }
    for await (const chunk of dispatch(request)) {
      if (chunk.type === 'text-delta') {
        text += chunk.text
        call.onDelta('text', chunk.text)
      } else if (chunk.type === 'reasoning-delta') {
        call.onDelta('reasoning', chunk.text)
      } else if (chunk.type === 'finish') {
        finish = chunk.reason
      }
    }
  } catch (error) {
    if (timeout.aborted) throw timedOut()
    throw error
  } finally {
    timeoutHandle.dispose()
  }
  if (timeout.aborted) throw timedOut()
  combined.throwIfAborted()
  if (finish?.kind === 'max-tokens' && !text.trim()) {
    throw new Error(en
      ? `Model output hit maxTokens (${config.maxTokens}); reasoning models may spend the budget on thinking. Increase maxTokens or lower reasoning effort.`
      : `模型输出达到上限（maxTokens=${config.maxTokens}），推理模型可能把额度用在了思考上；可调大 maxTokens，或在模型选择里降低推理强度`)
  }
  if (finish && finish.kind !== 'stop' && finish.kind !== 'max-tokens') {
    throw new Error(en
      ? `Model call failed: ${finish.failure?.message || finish.kind}`
      : `模型调用失败：${finish.failure?.message || finish.kind}`)
  }
  return text
}

/**
 * Execute one generation action (`suggest`, `matrix`, `compose`, or `chat`) using the
 * shared `GENERATION_OPS` contract, streaming events to `emit`.
 */
export async function runGeneration(ctx, config, action, request, route, emit, signal, sessionId) {
  return executeGeneration({
    action,
    parsed: request,
    prompts: config.prompts,
    locale: config.locale,
    emit,
    invoke: ({ system, user, onText }) => streamModel(ctx, config, {
      route,
      sessionId,
      system,
      user,
      signal,
      onDelta: (kind, delta) => {
        emit({ type: kind, text: delta })
        if (kind === 'text') onText?.(delta)
      },
    }),
  })
}

/**
 * Models every registered provider offers, with bounded concurrency and a
 * short TTL cache per `ctx.llm` instance. The shared fetch uses its own
 * independent timeout signal so one caller aborting never poisons the cache.
 * @param {any} ctx
 * @param {AbortSignal} [signal]
 */
export async function listModels(ctx, signal) {
  const llm = ctx.llm
  if (!llm || typeof llm.listProviders !== 'function') return []
  if (signal?.aborted) throw abortError(signal)
  const now = Date.now()
  let cached = modelListCache.get(llm)
  if (!cached || cached.expiresAt <= now) {
    const fetchTimeout = createTimeoutSignal(MODEL_INFO_TIMEOUT_MS)
    const fetchSignal = fetchTimeout.signal
    const pending = Promise.all(llm.listProviders().map(async provider => {
      const models = await llm.listModels(provider.id).catch(() => [])
      const detailed = await mapLimit(models.slice(0, 60), MODEL_INFO_CONCURRENCY, async model => {
        const info = typeof llm.resolveModelInfo === 'function'
          ? await llm.resolveModelInfo(provider.id, model.id, fetchSignal).catch(() => undefined)
          : undefined
        return {
          id: model.id,
          name: model.name || model.id,
          ...model.description ? { description: model.description } : {},
          efforts: (info?.reasoning?.efforts ?? []).map(effort => ({ id: effort.id, name: effort.name || effort.id })),
          ...info?.reasoning?.defaultEffort ? { defaultEffort: info.reasoning.defaultEffort } : {},
        }
      })
      return { id: provider.id, name: provider.name || provider.id, models: detailed }
    }))
    cached = { expiresAt: now + MODEL_CACHE_TTL_MS, value: pending }
    modelListCache.set(llm, cached)
    pending.then(() => fetchTimeout.dispose(), () => {
      fetchTimeout.dispose()
      if (modelListCache.get(llm)?.value === pending) modelListCache.delete(llm)
    })
  }
  return awaitWithSignal(cached.value, signal)
}

/**
 * Map `items` with at most `limit` in-flight promises at once.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
async function mapLimit(items, limit, fn) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  })
  await Promise.all(workers)
  return results
}
