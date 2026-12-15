/**
 * Shared Node host primitives for dsh and opencode:
 * - `resolveHostConfig`: unified host plugin configuration validation
 * - `prepareGeneration`: unified parse-before-I/O generation request setup
 * - `formatTimeoutError`: uniform AI timeout error formatting
 * - `createWorkspaceHost`: directory-shared stores + all 18 workspace actions
 */
import { isAbsolute, join, resolve } from 'node:path'
import { MAX_FIELD } from '../ai-protocol.js'
import { HttpError, badRequest, localizeError } from '../error.js'
import { GENERATION_OPS } from '../generation.js'
import { isEnglish, resolveLocale } from '../i18n.js'
import { parseModelSetting, parseSelection, parseSessionChoice, resolveBaseRoute } from '../model-route.js'
import { createHistoryStore } from './history.js'
import { createPromptStore } from './prompts.js'
import {
  FORBIDDEN_KEYS, MAX_SESSION_ID, parseSessionId as defaultParseSessionId,
  createSessionStore, createSettingsStore,
} from './settings.js'
import { createTemplateStore } from './templates.js'

export { defaultParseSessionId }

// Share the 5 serialized stores across all host instances using the same data directory.
const storesByDirectory = new Map()

/**
 * Return the process-shared store bundle for `dataDir`.
 * @param {string} dataDir absolute directory path
 */
function getSharedStores(dataDir) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) {
    throw new TypeError('dataDir 必须是绝对路径')
  }
  const dir = resolve(dataDir)
  if (!storesByDirectory.has(dir)) {
    storesByDirectory.set(dir, {
      templates: createTemplateStore(join(dir, 'templates')),
      settings: createSettingsStore(join(dir, 'settings.json')),
      sessions: createSessionStore(join(dir, 'session-models.json')),
      prompts: createPromptStore(join(dir, 'prompts')),
      history: createHistoryStore(join(dir, 'history.json')),
    })
  }
  return storesByDirectory.get(dir)
}

/**
 * Validate and normalize host plugin configuration (`provider`/`model`,
 * `reasoningEffort`, `timeoutMs`, `dataDir`, optional `maxTokens`).
 * @param {any} raw
 * @param {{
 *   prefix: string,
 *   defaultDataDir: string,
 *   includeMaxTokens?: boolean,
 *   badError?: (message: string) => Error,
 * }} options
 */
export function resolveHostConfig(raw = {}, options) {
  const { prefix, defaultDataDir, includeMaxTokens = false, badError = message => new Error(`${prefix}: ${message}`) } = options
  const config = raw && typeof raw === 'object' ? raw : {}
  const model = config.provider !== undefined || config.model !== undefined
    ? parseModelSetting({ ...config, mode: 'model' })
    : undefined
  const int = (key, fallback, min, max) => {
    const value = config[key] === undefined ? fallback : Number(config[key])
    if (!Number.isInteger(value) || value < min || value > max) {
      throw badError(`${key} 必须是 ${min}–${max} 之间的整数`)
    }
    return value
  }
  const dataDir = config.dataDir ?? defaultDataDir
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) {
    throw badError('dataDir 必须是绝对路径')
  }
  const { mode: _, ...route } = model ?? {}
  return {
    ...route,
    ...includeMaxTokens ? { maxTokens: int('maxTokens', 8192, 256, 65536) } : {},
    timeoutMs: int('timeoutMs', 120000, 5000, 600000),
    dataDir,
  }
}

/**
 * Format an AI request timeout message consistently across hosts.
 * @param {number} timeoutMs
 * @param {string} [detail]
 * @param {unknown} [locale]
 */
export function formatTimeoutError(timeoutMs, detail = '', locale) {
  const seconds = Math.round(timeoutMs / 1000)
  return isEnglish(locale)
    ? `AI request timed out (${seconds}s${detail ? `, ${detail}` : ''})`
    : `AI 调用超时（${seconds} 秒${detail ? `，${detail}` : ''}）`
}

/**
 * Create a host-agnostic workspace controller sharing serialized stores per
 * `dataDir` and implementing all 18 workspace actions, base route resolution,
 * and fail-fast conversation loading.
 * @param {{
 *   dataDir: string,
 *   configModel?: any,
 *   listModels: (signal?: AbortSignal) => Promise<any>,
 *   readConversation: (sessionId: string, signal?: AbortSignal) => Promise<{ available: boolean, reason?: string, text?: string, [k: string]: any }>,
 *   parseSessionId?: (value: unknown) => string | undefined,
 *   standaloneId?: string,
 * }} options
 */
export function createWorkspaceHost(options) {
  const stores = getSharedStores(options.dataDir)
  const configModel = parseSelection(options.configModel) ?? null
  const listModels = options.listModels
  const readConversation = options.readConversation
  const standaloneId = options.standaloneId
  const customParseSessionId = options.parseSessionId

  const parseSessionId = value => {
    const id = customParseSessionId ? customParseSessionId(value) : defaultParseSessionId(value)
    if (!id || typeof id !== 'string' || id.length > MAX_SESSION_ID || FORBIDDEN_KEYS.has(id)) return undefined
    return id
  }

  const requireSessionId = value => {
    const id = parseSessionId(value)
    if (!id) throw badRequest('会话 ID 无效', 'Invalid session id')
    return id
  }

  const isStandalone = id => Boolean(standaloneId && id === standaloneId)

  /**
   * Handle any of the 18 workspace actions.
   * @param {string} action
   * @param {any} [body]
   * @param {AbortSignal} [signal]
   */
  async function handleAction(action, body = {}, signal) {
    const payload = body && typeof body === 'object' ? body : {}
    try {
      return await handleActionInner(action, payload, signal)
    } catch (error) {
      throw localizeError(error, payload.locale)
    }
  }

  async function handleActionInner(action, payload, signal) {
    switch (action) {
      case 'models':
        return listModels(signal)
      case 'settings':
        return { ...await stores.settings.read(), config: configModel }
      case 'save-settings':
        return { ...await stores.settings.write(payload.settings), config: configModel }
      case 'session-model':
        return (await stores.sessions.get(requireSessionId(payload.sessionId))).model ?? { mode: 'plugin' }
      case 'save-session-model': {
        const choice = parseSessionChoice(payload.choice)
        await stores.sessions.patch(requireSessionId(payload.sessionId), {
          model: choice.mode === 'plugin' ? undefined : choice,
        })
        return choice
      }
      case 'session-context': {
        const id = requireSessionId(payload.sessionId)
        const { text: _text, ...info } = await readConversation(id, signal, payload.locale)
        const entry = await stores.sessions.get(id)
        return {
          ...info,
          firstPrompt: !isStandalone(id) && typeof info.firstPrompt === 'string' ? info.firstPrompt : '',
          withContext: !isStandalone(id) && entry.withContext === true,
          withDraft: entry.withDraft !== false,
          withFirstPrompt: !isStandalone(id) && entry.withFirstPrompt === true,
        }
      }
      case 'save-session-context': {
        const id = requireSessionId(payload.sessionId)
        const patch = {}
        if ('withContext' in payload) {
          patch.withContext = !isStandalone(id) && payload.withContext === true || undefined
        }
        if ('withDraft' in payload) {
          patch.withDraft = payload.withDraft === false ? false : undefined
        }
        if ('withFirstPrompt' in payload) {
          patch.withFirstPrompt = !isStandalone(id) && payload.withFirstPrompt === true || undefined
        }
        const entry = await stores.sessions.patch(id, patch)
        return {
          withContext: entry.withContext === true,
          withDraft: entry.withDraft !== false,
          withFirstPrompt: entry.withFirstPrompt === true,
        }
      }
      case 'session-background':
        return { background: (await stores.sessions.get(requireSessionId(payload.sessionId))).background ?? null }
      case 'save-session-background': {
        const raw = payload.background
        if (raw == null) {
          await stores.sessions.patch(requireSessionId(payload.sessionId), { background: undefined })
          return { background: null }
        }
        if (typeof raw !== 'string') throw badRequest('背景必须是文本', 'Background must be text')
        const clipped = raw.slice(0, MAX_FIELD)
        const background = clipped.trim() ? clipped : ''
        await stores.sessions.patch(requireSessionId(payload.sessionId), { background })
        return { background }
      }
      case 'templates':
        return { dir: stores.templates.dir, templates: await stores.templates.list() }
      case 'save-template':
        return stores.templates.save(payload.template)
      case 'delete-template':
        return stores.templates.remove(payload.id)
      case 'prompts': {
        const locale = payload.locale ?? (await stores.settings.read()).language
        return { dir: stores.prompts.dir, prompts: await stores.prompts.list(locale) }
      }
      case 'save-prompt': {
        const locale = payload.locale ?? (await stores.settings.read()).language
        return stores.prompts.save(payload.name, payload.content, locale)
      }
      case 'reset-prompt': {
        const locale = payload.locale ?? (await stores.settings.read()).language
        return stores.prompts.reset(payload.name, locale)
      }
      case 'history':
        return stores.history.list()
      case 'save-history':
        return stores.history.save(payload.entry)
      case 'delete-history':
        return stores.history.remove(payload.id)
      default:
        throw new HttpError(404, `未知的工作台操作 "${action}"`, `Unknown workspace action "${action}"`)
    }
  }

  /**
   * Resolve base route from per-session choice -> plugin setting -> config -> composer.
   * Returns `undefined` when the host should run its own fallback discovery.
   * @param {{ choice?: any, model?: any }} [body]
   */
  async function resolveRequestRoute(body = {}) {
    const { model: setting } = await stores.settings.read()
    return resolveBaseRoute(body?.choice, setting, configModel, body?.model)
  }

  /**
   * Load session conversation text when `withContext === true`.
   * Fails loudly when reading the conversation errors instead of silently degrading.
   * @param {string | undefined} sessionId
   * @param {boolean} withContext
   * @param {AbortSignal} [signal]
   * @returns {Promise<string | undefined>}
   */
  async function loadConversation(sessionId, withContext, signal, locale) {
    if (withContext !== true) return undefined
    const id = parseSessionId(sessionId)
    if (!id || isStandalone(id)) return undefined
    const result = await readConversation(id, signal, locale)
    if (result?.reason === 'error') {
      throw new HttpError(502, '读取当前会话上下文失败，请重试或取消携带上下文', 'Failed to read session context. Retry or turn off chat context.')
    }
    return result?.text || undefined
  }

  return {
    stores,
    configModel,
    parseSessionId,
    requireSessionId,
    handleAction,
    resolveRequestRoute,
    loadConversation,
    promptsAll: locale => stores.prompts.all(locale),
    resolveLocale: async locale => resolveLocale(locale ?? (await stores.settings.read()).language),
  }
}

/**
 * Parse and prepare a generation call in uniform order:
 * 1. Validate `action` and parse `body.request` synchronously BEFORE any I/O.
 * 2. Parse/require `sessionId`, resolve model route, load conversation (if
 *    `withContext`), and load editable prompts.
 * @param {ReturnType<typeof createWorkspaceHost>} workspace
 * @param {string} action
 * @param {any} body
 * @param {{
 *   requireSession?: boolean,
 *   resolveRoute?: (sessionId: string | undefined, baseRoute: any) => Promise<any>,
 *   signal?: AbortSignal,
 * }} [options]
 */
export async function prepareGeneration(workspace, action, body, options = {}) {
  const payload = body && typeof body === 'object' ? body : {}
  try {
    if (!Object.hasOwn(GENERATION_OPS, action)) {
      throw new HttpError(404, `未知的生成操作 "${action}"`, `Unknown generation action "${action}"`)
    }
    const op = GENERATION_OPS[action]
    const parsed = op.parse(payload.request)
    const sessionId = options.requireSession
      ? workspace.requireSessionId(payload.sessionId)
      : workspace.parseSessionId(payload.sessionId)
    const baseRoute = await workspace.resolveRequestRoute(payload)
    const route = options.resolveRoute
      ? await options.resolveRoute(sessionId, baseRoute)
      : baseRoute
    const locale = await workspace.resolveLocale(payload.locale)
    const conversation = await workspace.loadConversation(sessionId, payload.withContext === true, options.signal, locale)
    if (conversation) parsed.conversation = conversation
    const prompts = await workspace.promptsAll(locale)
    return { action, op, parsed, sessionId, route, conversation, prompts, locale }
  } catch (error) {
    throw localizeError(error, payload.locale)
  }
}
