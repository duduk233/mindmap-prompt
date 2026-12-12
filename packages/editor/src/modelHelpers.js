/**
 * Shared model lookup, display formatting, and per-session choice cache helpers.
 */
import { call, storageKey } from './api.js'
import { getLocale } from './i18n.js'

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
    rememberSessionChoice(sessionId, call('session-model', { sessionId }).catch(() => ({ mode: 'plugin' })))
  }
  return choices.get(key)
}

export function findModel(providers, { provider, model }) {
  return (providers || []).find(p => p.id === provider)?.models.find(m => m.id === model)
}

/** The cheapest effort a model offers (prefer an explicit off / low; else the adapter default). */
export function lowestEffort(model) {
  const ids = (model?.efforts || []).map(e => e.id)
  return ids.find(id => /^(off|none|minimal|low)$/i.test(id)) ?? model?.defaultEffort ?? ids[0]
}

export function routeText(route) {
  if (!route) return ''
  const en = getLocale() === 'en'
  const note = (en ? ROUTE_NOTE_EN : ROUTE_NOTE_ZH)[route.source]
  const suffix = note ? (en ? ` (${note})` : `（${note}）`) : ''
  return `${route.model}${route.reasoningEffort ? ` · ${route.reasoningEffort}` : ''}${suffix}`
}
