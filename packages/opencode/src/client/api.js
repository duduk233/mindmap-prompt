import { abortError, awaitWithSignal } from '@mindmap-prompt/core/async.js'
import { configureEditor } from '@mindmap-prompt/editor/api.js'
import { L } from '@mindmap-prompt/editor/i18n.js'
import { GENERATION_STARTED, ID, Mindmap } from '../rpc.js'

function sleep(ms, signal) {
  if (signal?.aborted) return Promise.reject(abortError(signal))
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortError(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Cache server-plugin readiness per location directory so we do not issue a
 * `client.plugin.list` RPC before every workspace/generate call. Call
 * `invalidate(location)` if a subsequent RPC returns `rpc.not_found`/`rpc.unavailable`.
 */
export function createPluginReadyGate({ timeoutMs = 8000, intervalMs = 150 } = {}) {
  const ready = new Set()
  const inflight = new Map()
  const keyOf = location => location?.directory ?? ''

  async function poll(client, location) {
    const pollSignal = AbortSignal.timeout(timeoutMs)
    const deadline = Date.now() + timeoutMs
    try {
      do {
        pollSignal.throwIfAborted()
        const { data } = await client.plugin.list(location ? { location } : undefined, { signal: pollSignal })
        const entry = data.find(plugin => plugin.id === ID)
        if (entry?.state.status === 'active') return
        if (entry?.state.status === 'failed') throw new Error(entry.state.error)
        await sleep(intervalMs, pollSignal)
      } while (Date.now() < deadline)
    } catch (error) {
      if (!pollSignal.aborted) throw error
    }
    throw new Error(L('提示导图插件的服务端尚未就绪，请稍后重试', 'Mindmap Prompt server is not ready yet. Please try again shortly.'))
  }

  return {
    async ensure(client, location, signal) {
      signal?.throwIfAborted()
      const key = keyOf(location)
      if (ready.has(key)) return
      let pending = inflight.get(key)
      if (!pending) {
        pending = poll(client, location).then(() => {
          ready.add(key)
        }).finally(() => {
          if (inflight.get(key) === pending) inflight.delete(key)
        })
        inflight.set(key, pending)
      }
      await awaitWithSignal(pending, signal)
    },
    invalidate(location) {
      const key = keyOf(location)
      ready.delete(key)
      inflight.delete(key)
    },
  }
}

export async function generateWithProgress(client, payload, options = {}, onRoute) {
  const requestId = crypto.randomUUID()
  const finished = new AbortController()
  const callerSignal = options?.signal
  const signal = callerSignal ? AbortSignal.any([callerSignal, finished.signal]) : finished.signal
  const eventType = `rpc.${ID}.${GENERATION_STARTED}`
  const ready = Promise.withResolvers()
  const timer = setTimeout(ready.resolve, 1000)
  void (async () => {
    try {
      for await (const event of client.event.subscribe({ signal, types: [eventType] })) {
        if (event.type === 'server.connected') ready.resolve()
        if (event.type === eventType && event.data.requestId === requestId && !signal.aborted) {
          onRoute?.(event.data.route)
          break
        }
      }
    } catch {
      // Generation can still finish if the progress connection is unavailable.
    } finally {
      ready.resolve()
    }
  })()
  try {
    await awaitWithSignal(ready.promise, callerSignal)
    callerSignal?.throwIfAborted()
    return await client.rpc(Mindmap).generate({
      ...payload, body: { ...payload.body, requestId },
    }, options)
  } finally {
    clearTimeout(timer)
    finished.abort()
  }
}

export function bindTransport(transport) {
  async function invoke(method, action, body, signal, onRoute) {
    if (!transport) throw new Error(L('提示导图插件未连接到 OpenCode 服务', 'Mindmap Prompt is not connected to the OpenCode service'))
    try {
      return await transport(method, { action, body }, signal, onRoute)
    } catch (error) {
      if (error?.type === 'rpc.not_found' || error?.type === 'rpc.unavailable') {
        throw new Error(L('提示导图插件的服务端未加载，请检查 OpenCode 全局插件设置', 'Mindmap Prompt server plugin is not loaded; check OpenCode global plugin settings'))
      }
      throw new Error(error?.message || String(error), { cause: error })
    }
  }

  configureEditor({
    storagePrefix: 'opencode-mindmap-prompt',
    async request(action, body, signal) {
      const { value } = await invoke('workspace', action, body, signal)
      return value
    },
    async generate(action, body, onEvent, signal) {
      let announced = false
      const { events } = await invoke('generate', action, body, signal, route => {
        if (signal?.aborted) return
        announced = true
        onEvent({ type: 'route', route, buffered: true })
      })
      signal?.throwIfAborted()
      const done = events.at(-1)
      if (done?.type !== 'done') throw new Error(L('生成中断，未收到完整结果', 'Generation interrupted before a complete result arrived'))
      for (const event of events) {
        if (announced && event.type === 'route') continue
        onEvent(event.type === 'route' ? { ...event, buffered: true } : event)
      }
      return done
    },
  })
}
