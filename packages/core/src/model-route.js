/**
 * Shared model selection, plugin setting, session choice validation, and base
 * route resolution across hosts and stores.
 */
import { badRequest } from './error.js'

const MAX_MODEL_NAME = 200
const MAX_EFFORT_NAME = 64

/**
 * @typedef {{ provider: string, model: string, reasoningEffort?: string }} Route
 * @typedef {{ mode: 'default' } | { mode: 'composer' } | ({ mode: 'model' } & Route)} ModelSetting
 * @typedef {{ mode: 'plugin' } | { mode: 'session' } | ({ mode: 'model' } & Route)} SessionChoice
 * @typedef {Route & { source: 'custom' | 'picked' | 'config' | 'composer' }} ResolvedBaseRoute
 */

function extractRouteFields(value) {
  if (!value || typeof value !== 'object') return { provider: '', model: '', reasoningEffort: undefined }
  const provider = typeof value.provider === 'string' ? value.provider.trim() : ''
  const model = typeof value.model === 'string' ? value.model.trim() : ''
  const reasoningEffort = typeof value.reasoningEffort === 'string' && value.reasoningEffort.trim()
    ? value.reasoningEffort.trim().slice(0, MAX_EFFORT_NAME)
    : undefined
  return { provider, model, reasoningEffort }
}

/**
 * Validate a model selection (composer selection, config model, or saved route).
 * Returns `undefined` when incomplete or invalid.
 * @param {any} value
 * @returns {Route | undefined}
 */
export function parseSelection(value) {
  const { provider, model, reasoningEffort } = extractRouteFields(value)
  if (!provider || !model || provider.length > MAX_MODEL_NAME || model.length > MAX_MODEL_NAME) return undefined
  return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
}

/**
 * Strict route validation with descriptive errors for explicit `mode: 'model'` inputs.
 * @param {any} input
 * @param {string} label
 * @returns {Route}
 */
function requireRoute(input, label, labelEn = label) {
  const { provider, model, reasoningEffort } = extractRouteFields(input)
  if (!provider || !model) throw badRequest(`${label}不完整：需要 provider 和 model`, `${labelEn} is incomplete: provider and model are required`)
  if (provider.length > MAX_MODEL_NAME || model.length > MAX_MODEL_NAME) throw badRequest('模型名称过长', 'Model name is too long')
  return reasoningEffort ? { provider, model, reasoningEffort } : { provider, model }
}

/**
 * Validate a plugin-wide default model setting (`settings.json`).
 * @param {any} input
 * @returns {ModelSetting}
 */
export function parseModelSetting(input) {
  const mode = input?.mode
  if (mode === undefined || mode === null || mode === 'default') return { mode: 'default' }
  if (mode === 'composer') return { mode: 'composer' }
  if (mode !== 'model') throw badRequest(`未知的模型设置：${String(mode)}`, `Unknown model setting: ${String(mode)}`)
  return { mode: 'model', ...requireRoute(input, '模型设置', 'Model setting') }
}

/**
 * Validate a per-session model choice (`session-models.json` or request body).
 * @param {any} value
 * @returns {SessionChoice}
 */
export function parseSessionChoice(value) {
  if (!value || value.mode === undefined || value.mode === null || value.mode === 'plugin') return { mode: 'plugin' }
  if (value.mode === 'session') return { mode: 'session' }
  if (value.mode !== 'model') throw badRequest(`未知的会话模型选择：${String(value.mode)}`, `Unknown session model choice: ${String(value.mode)}`)
  return { mode: 'model', ...requireRoute(value, '会话模型选择', 'Session model choice') }
}

/**
 * Resolve the host-independent priority chain:
 * per-session custom model -> plugin picked setting -> host config model -> composer model.
 * Returns `undefined` when the host should fall back to live session or provider discovery.
 * @param {any} choiceValue
 * @param {any} settingValue
 * @param {any} configValue
 * @param {any} composerValue
 * @returns {ResolvedBaseRoute | undefined}
 */
export function resolveBaseRoute(choiceValue, settingValue, configValue, composerValue) {
  const choice = parseSessionChoice(choiceValue)
  if (choice.mode === 'model') {
    const { mode: _, ...route } = choice
    return { ...route, source: 'custom' }
  }
  if (choice.mode !== 'session') {
    const setting = settingValue ? parseModelSetting(settingValue) : { mode: 'default' }
    if (setting.mode === 'model') {
      const { mode: _, ...route } = setting
      return { ...route, source: 'picked' }
    }
    const config = parseSelection(configValue)
    if (setting.mode === 'default' && config) return { ...config, source: 'config' }
  }
  const composer = parseSelection(composerValue)
  if (composer) return { ...composer, source: 'composer' }
  return undefined
}
