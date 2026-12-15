/**
 * Shared model lookup, display formatting, and per-session choice cache helpers.
 */
import { call, storageKey } from './api.js'
import { L, getLocale } from './i18n.js'

export const MODEL_SEP = '\u0000'
const CHOICE_LIMIT = 60

const ROUTE_NOTE_ZH = {
  picked: '插件设置',
  config: '插件配置文件',
  composer: '跟随会话',
  custom: '本会话自定义',
  session: '会话上次使用的模型',
  'recent-session': '最近会话使用的模型',
  fallback: '默认模型',
}

const ROUTE_NOTE_EN = {
  picked: 'Plugin setting',
  config: 'Plugin config',
  composer: 'Follow session',
  custom: 'Session override',
  session: 'Last session model',
  'recent-session': 'Recent session model',
  fallback: 'Default model',
}

/** @type {Map<string, Promise<any>>} */
const choices = new Map()
const choiceKey = sessionId => storageKey(`choice:${sessionId}`)

export function rememberSessionChoice(sessionId, promise) {
  const key = choiceKey(sessionId)
  choices.delete(key)
  choices.set(key, promise)
  if (choices.size > CHOICE_LIMIT) {
    const oldest = choices.keys().next().value
    if (oldest !== undefined) choices.delete(oldest)
  }
}

export function invalidateSessionChoice(sessionId) {
  choices.delete(choiceKey(sessionId))
}

/**
 * The session's model choice, cached per session in memory.
 * @param {string} sessionId
 * @returns {Promise<{ mode: 'plugin' } | { mode: 'session' } | { mode: 'model', provider: string, model: string, reasoningEffort?: string }>}
 */
export function getSessionChoice(sessionId) {
  const key = choiceKey(sessionId)
  if (!choices.has(key)) {
    let pending
    pending = call('session-model', { sessionId }).catch(() => {
      if (choices.get(key) === pending) choices.delete(key)
      return { mode: 'plugin' }
    })
    rememberSessionChoice(sessionId, pending)
  }
  return choices.get(key)
}

export function findModel(providers, { provider, model }) {
  return (providers || []).find(p => p.id === provider)?.models.find(m => m.id === model)
}

/** Whether an effort id explicitly disables model thinking. */
export function isNoThinkingEffort(id) {
  return /^(off|none|disabled)$/i.test(String(id || ''))
}

/** Display label for a model effort, localizing explicit no-thinking variants. */
export function effortName(effort) {
  const id = typeof effort === 'string' ? effort : effort?.id
  if (isNoThinkingEffort(id)) return L('不思考', 'Off')
  return (typeof effort === 'object' && effort?.name) || String(id || '')
}

/** The cheapest effort a model offers (prefer explicit off / none, then low; else the adapter default). */
export function lowestEffort(model) {
  const efforts = model?.efforts || []
  const ids = efforts.map(e => e.id)
  for (const wanted of ['off', 'none', 'disabled', 'minimal', 'low']) {
    const found = ids.find(id => String(id).toLowerCase() === wanted)
    if (found !== undefined) return found
  }
  return model?.defaultEffort ?? ids[0]
}

export function routeText(route) {
  if (!route) return ''
  const en = getLocale() === 'en'
  const note = (en ? ROUTE_NOTE_EN : ROUTE_NOTE_ZH)[route.source]
  const suffix = note ? (en ? ` (${note})` : `（${note}）`) : ''
  return `${route.model}${route.reasoningEffort ? ` · ${effortName(route.reasoningEffort)}` : ''}${suffix}`
}
