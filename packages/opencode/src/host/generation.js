/**
 * OpenCode host LLM adapter: provider/model discovery and buffered RPC generation.
 */
import { badRequest } from '@mindmap-prompt/core/error.js'
import { GENERATION_OPS, executeGeneration } from '@mindmap-prompt/core/generation.js'
import { isEnglish } from '@mindmap-prompt/core/i18n.js'

/**
 * Discover OpenCode's configured default model when no explicit route is chosen.
 * @param {any} ctx
 * @param {AbortSignal} [signal]
 */
export async function resolveFallbackRoute(ctx, signal) {
  const { data: model } = await ctx.model.default(undefined, { signal })
  if (!model) throw badRequest('找不到可用模型：请先在 OpenCode 连接模型服务，再选择一个模型', 'No model available: connect a model provider in OpenCode, then choose a model')
  return { provider: model.providerID, model: model.id, source: 'fallback' }
}

/**
 * List enabled provider models formatted for the editor's model selector.
 * @param {any} ctx
 * @param {AbortSignal} [signal]
 */
export async function listModels(ctx, signal) {
  const [{ data: models }, { data: providers }] = await Promise.all([
    ctx.model.list(undefined, { signal }),
    ctx.provider.list(undefined, { signal }),
  ])
  const names = new Map(providers.map(provider => [provider.id, provider.name]))
  const groups = new Map()
  for (const model of models) {
    if (!model.enabled) continue
    const id = model.providerID
    if (!groups.has(id)) groups.set(id, { id, name: names.get(id) || id, models: [] })
    groups.get(id).models.push({
      id: model.id,
      name: model.name,
      efforts: (model.variants ?? []).map(variant => ({ id: variant.id, name: variant.id })),
    })
  }
  return [...groups.values()]
}

const noteInstruction = '\n\nAfter the JSON Lines result, add one separate JSON line: {"type":"generation-note","text":"..."}. In one or two sentences in the user’s language, explain which stated requirements guided the result. Give a brief rationale, not private reasoning. Do not add other commentary.'

function splitGenerationNote(text) {
  let explanation = ''
  const lines = text.split('\n').filter(line => {
    if (!line.includes('"generation-note"')) return true
    let item
    try { item = JSON.parse(line) } catch { return true }
    if (item?.type !== 'generation-note') return true
    if (!explanation && typeof item.text === 'string') explanation = item.text.trim().slice(0, 600)
    return false
  })
  return { text: lines.join('\n'), explanation }
}

/**
 * Execute one generation action (`suggest`, `matrix`, `compose`, or `chat`) using
 * `GENERATION_OPS` and return the collected RPC event list.
 */
export async function runGeneration(ctx, { action, parsed, route, signal, prompts, locale, onStart }) {
  const en = isEnglish(locale)
  const model = {
    providerID: route.provider,
    id: route.model,
    ...route.reasoningEffort ? { variant: route.reasoningEffort } : {},
  }
  const wantsNote = Boolean(GENERATION_OPS[action]?.createParser && action !== 'chat')
  const events = [{ type: 'route', route, buffered: true }]
  let explanation = ''
  const done = await executeGeneration({
    action,
    parsed,
    prompts,
    locale,
    emit: event => events.push(event),
    invoke: async ({ system, user, onText }) => {
      const bridge = en ? 'Use the following JSON material to complete the task above:' : '使用以下 JSON 材料完成上述任务：'
      const prompt = `${system}${wantsNote ? noteInstruction : ''}\n\n${bridge}\n\n${user}`
      signal.throwIfAborted()
      await onStart?.(route)
      signal.throwIfAborted()
      const result = await ctx.experimental.generate.text({ model, prompt }, { signal })
      signal.throwIfAborted()
      if (typeof result?.text !== 'string' || !result.text.trim()) throw new Error(en ? 'The model did not return any text' : '模型没有返回文本')
      const split = wantsNote ? splitGenerationNote(result.text) : { text: result.text, explanation: '' }
      explanation = split.explanation
      events.push({ type: 'text', text: split.text.slice(-6000) })
      onText?.(split.text)
      return split.text
    },
  })
  if (explanation) events.push({ type: 'explanation', text: explanation })
  return [...events, { type: 'done', ...done }]
}
