/**
 * Browser client for the host JSON / NDJSON API.
 */
import { L, getLocale } from '@mindmap-prompt/editor/i18n.js'

const PREFIX = '/mindmap-prompt/api/'

function localeHeaders() {
  return { 'content-type': 'application/json', 'x-mindmap-locale': getLocale() }
}

async function readEnvelope(response) {
  try {
    return await response.json()
  } catch {
    throw new Error(L(
      `插件服务无响应（HTTP ${response.status}）。请确认 dsh-plugin-mindmap-prompt 的 host 部分已加载。`,
      `Plugin service did not respond (HTTP ${response.status}). Make sure the dsh-plugin-mindmap-prompt host half is loaded.`,
    ))
  }
}

/**
 * @param {string} action
 * @param {object} [body]
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>}
 */
export async function call(action, body = {}, signal) {
  const response = await fetch(PREFIX + action, {
    method: 'POST',
    headers: localeHeaders(),
    body: JSON.stringify(body),
    signal,
  })
  const envelope = await readEnvelope(response)
  if (!response.ok || !envelope.ok) throw new Error(envelope.error || `HTTP ${response.status}`)
  return envelope.value
}

/**
 * Call a streaming action (`suggest`, `matrix`, `compose`, `chat`): the host answers
 * NDJSON, one event per line, delivered to `onEvent` as it arrives.
 * @param {string} action
 * @param {object} body
 * @param {(event: any) => void} onEvent
 * @param {AbortSignal} [signal]
 * @returns {Promise<any>} the `done` event
 */
export async function stream(action, body, onEvent, signal) {
  const response = await fetch(PREFIX + action, {
    method: 'POST',
    headers: localeHeaders(),
    body: JSON.stringify(body),
    signal,
  })
  const type = response.headers.get('content-type') || ''
  if (!type.includes('ndjson') || !response.body) {
    const envelope = await readEnvelope(response)
    throw new Error(envelope?.error || `HTTP ${response.status}`)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let done
  let failure
  const handle = line => {
    const trimmed = line.trim()
    if (!trimmed) return
    let event
    try {
      event = JSON.parse(trimmed)
    } catch {
      failure ??= new Error(L('AI 流式响应解析失败，请重试', 'Failed to parse the AI stream response. Please try again.'))
      return
    }
    if (event.type === 'error') failure = new Error(event.error)
    else if (event.type === 'done') done = event
    onEvent(event)
  }
  try {
    for (;;) {
      const { value, done: ended } = await reader.read()
      if (ended) break
      buffer += decoder.decode(value, { stream: true })
      let index
      while ((index = buffer.indexOf('\n')) >= 0) {
        handle(buffer.slice(0, index))
        buffer = buffer.slice(index + 1)
      }
    }
    handle(buffer + decoder.decode())
  } finally {
    reader.cancel().catch(() => {})
  }
  if (failure) throw failure
  if (!done) throw new Error(L('生成中断，未收到完整结果', 'Generation interrupted before a complete result arrived'))
  return done
}
