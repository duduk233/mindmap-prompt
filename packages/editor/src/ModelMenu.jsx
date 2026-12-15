/**
 * Per-session flat model selector in the editor header:
 * Default (resolved plugin/config model) / Follow current session / Any provider model.
 */
import { h, Fragment, useEffect, useRef, useState } from './react.js'
import { resolveBaseRoute } from '@mindmap-prompt/core/model-route.js'
import { call, onSessionChanged, onSettingsChanged } from './api.js'
import { Icon } from './common.jsx'
import { useT } from './i18n.js'
import {
  MODEL_SEP, effortName, findModel, getSessionChoice, invalidateSessionChoice,
  lowestEffort, rememberSessionChoice,
} from './modelHelpers.js'
import { rovingKeyDown, useDismissableLayer } from './uiPrimitives.js'

export function ModelMenu({ sessionId, getModel, flash }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [choice, setChoice] = useState(null)
  const [plugin, setPlugin] = useState(null)
  const [composer, setComposer] = useState(undefined)
  const [models, setModels] = useState(null)
  const [error, setError] = useState('')
  const root = useRef(null)
  const btnRef = useRef(null)
  const menuRef = useRef(null)

  useEffect(() => {
    let live = true
    const syncChoice = () => getSessionChoice(sessionId).then(value => { if (live) setChoice(value) })
    syncChoice()
    const load = () => call('settings').then(value => { if (live) setPlugin(value) }, () => {})
    load()
    const offSettings = onSettingsChanged(load)
    const offSession = onSessionChanged(sessionId, (action, value) => {
      if (action !== 'save-session-model') return
      if (value) rememberSessionChoice(sessionId, Promise.resolve(value))
      else invalidateSessionChoice(sessionId)
      syncChoice()
    })
    return () => { live = false; offSettings(); offSession() }
  }, [sessionId])

  useDismissableLayer({
    open,
    refs: root,
    onClose: () => setOpen(false),
    returnFocusRef: btnRef,
  })

  useEffect(() => {
    if (!open) return undefined
    let live = true
    menuRef.current?.querySelector('[aria-checked="true"], [role="menuitemradio"]')?.focus({ preventScroll: true })
    Promise.resolve().then(() => getModel?.(sessionId)).then(
      value => { if (live) setComposer(value ?? null) },
      () => { if (live) setComposer(null) },
    )
    call('settings').then(value => { if (live) setPlugin(value) }, () => {})
    if (!models) {
      setError('')
      call('models').then(
        value => { if (live) setModels(value) },
        e => { if (live) setError(e.message) },
      )
    }
    return () => { live = false }
  }, [open, sessionId])

  const save = next => {
    const previous = choice ?? { mode: 'plugin' }
    setChoice(next)
    rememberSessionChoice(sessionId, Promise.resolve(next))
    call('save-session-model', { sessionId, choice: next }).catch(e => {
      setChoice(previous)
      rememberSessionChoice(sessionId, Promise.resolve(previous))
      flash?.(`${t('保存模型选择失败：', 'Failed to save model selection: ')}${e.message}`, 'error')
    })
  }

  const effortText = route => route?.reasoningEffort ? ` · ${effortName(route.reasoningEffort)}` : ''
  const defaultRoute = resolveBaseRoute({ mode: 'plugin' }, plugin?.model, plugin?.config, composer || undefined)
  const mode = choice?.mode ?? 'plugin'
  const found = mode === 'model' ? findModel(models || [], choice) : undefined
  const activeRoute = mode === 'model' ? choice : mode === 'session' ? composer : defaultRoute
  const activeInfo = activeRoute?.provider && activeRoute?.model ? findModel(models || [], activeRoute) : undefined
  const activeEffort = activeRoute?.reasoningEffort || activeInfo?.defaultEffort || ''

  const buttonLabel = mode === 'model'
    ? `${choice.model}${effortText(choice)}`
    : mode === 'session'
      ? (composer ? `${composer.model}${effortText(composer)}` : t('跟随会话', 'Follow session'))
      : defaultRoute ? `${defaultRoute.model}${effortText(defaultRoute)}` : t('默认', 'Default')

  const defaultDesc = defaultRoute
    ? `${defaultRoute.model}${effortText(defaultRoute)}`
    : t('跟随当前会话', 'Follow current session')
  const sessionDesc = composer
    ? `${composer.model}${effortText(composer)}`
    : composer === undefined ? t('读取中…', 'Loading…') : t('宿主模型', 'Host model')

  const pickItem = next => {
    save(next)
    setOpen(false)
    btnRef.current?.focus({ preventScroll: true })
  }

  const pickModel = (provider, modelInfo) => {
    if (mode === 'model' && choice.provider === provider && choice.model === modelInfo.id) {
      setOpen(false)
      btnRef.current?.focus({ preventScroll: true })
      return
    }
    const next = {
      mode: 'model',
      provider,
      model: modelInfo.id,
      ...modelInfo.efforts?.length ? { reasoningEffort: lowestEffort(modelInfo) } : {},
    }
    if (modelInfo.efforts?.length) save(next)
    else pickItem(next)
  }

  return (
    <div className="mmp-model" ref={root}>
      <button
        ref={btnRef}
        type="button"
        className={`mmp-model-btn${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title={t('本会话 AI 调用使用的模型', 'Model used for AI calls in this session')}
        onClick={() => setOpen(v => !v)}
      >
        <span className="mmp-model-k">{t('模型', 'Model')}</span>
        <span className="mmp-model-v">{buttonLabel}</span>
        <span className="mmp-model-caret" aria-hidden="true">▾</span>
      </button>
      {open ? (
        <div
          ref={menuRef}
          className="mmp-model-pop"
          role="menu"
          aria-label={t('本会话的模型', 'Session model')}
          data-mmp-overlay="true"
          onKeyDown={event => rovingKeyDown(event, '[role="menuitemradio"]')}
        >
          <div className="mmp-model-list">
            <button
              type="button"
              role="menuitemradio"
              aria-checked={mode === 'plugin'}
              className={`mmp-menu-item${mode === 'plugin' ? ' is-checked' : ''}`}
              onClick={() => pickItem({ mode: 'plugin' })}
            >
              <span className="mmp-menu-check" aria-hidden="true">{mode === 'plugin' ? <Icon name="check" size={13} /> : null}</span>
              <span className="mmp-menu-label">{t('默认', 'Default')}</span>
              <span className="mmp-menu-sub">{defaultDesc}</span>
            </button>
            <button
              type="button"
              role="menuitemradio"
              aria-checked={mode === 'session'}
              className={`mmp-menu-item${mode === 'session' ? ' is-checked' : ''}`}
              onClick={() => pickItem({ mode: 'session' })}
            >
              <span className="mmp-menu-check" aria-hidden="true">{mode === 'session' ? <Icon name="check" size={13} /> : null}</span>
              <span className="mmp-menu-label">{t('跟随当前会话', 'Follow current session')}</span>
              <span className="mmp-menu-sub">{sessionDesc}</span>
            </button>
            {mode === 'model' && !found ? (
              <Fragment>
                <div className="mmp-menu-sep" />
                <button
                  type="button"
                  role="menuitemradio"
                  aria-checked="true"
                  className="mmp-menu-item is-checked"
                  onClick={() => setOpen(false)}
                >
                  <span className="mmp-menu-check" aria-hidden="true"><Icon name="check" size={13} /></span>
                  <span className="mmp-menu-label">{choice.model}</span>
                </button>
              </Fragment>
            ) : null}
            {(models || []).map(provider => (
              <Fragment key={provider.id}>
                <div className="mmp-menu-sep" />
                <div className="mmp-menu-section">{provider.name}</div>
                {provider.models.map(model => {
                  const checked = mode === 'model' && choice.provider === provider.id && choice.model === model.id
                  return (
                    <button
                      key={`${provider.id}${MODEL_SEP}${model.id}`}
                      type="button"
                      role="menuitemradio"
                      aria-checked={checked}
                      className={`mmp-menu-item${checked ? ' is-checked' : ''}`}
                      onClick={() => pickModel(provider.id, model)}
                    >
                      <span className="mmp-menu-check" aria-hidden="true">{checked ? <Icon name="check" size={13} /> : null}</span>
                      <span className="mmp-menu-label">{model.name}</span>
                    </button>
                  )
                })}
              </Fragment>
            ))}
            {!models && !error ? <div className="mmp-menu-note">{t('读取模型列表…', 'Loading models…')}</div> : null}
            {error ? <div className="mmp-menu-note is-error">{error}</div> : null}
          </div>
          {activeRoute?.provider && activeRoute?.model && activeInfo?.efforts?.length ? (
            <div className="mmp-model-effort-bar">
              <span className="mmp-muted">{t('思考强度', 'Reasoning')}</span>
              <div
                className="mmp-seg mmp-seg-sm"
                role="radiogroup"
                aria-label={t('思考强度', 'Reasoning effort')}
                onKeyDown={event => rovingKeyDown(event, '[role="radio"]', { orientation: 'horizontal', activateOnFocus: true })}
              >
                {activeInfo.efforts.map(effort => {
                  const on = activeEffort === effort.id
                  return (
                    <button
                      key={effort.id}
                      type="button"
                      role="radio"
                      aria-checked={on}
                      className={on ? 'is-active' : ''}
                      onClick={() => save({
                        mode: 'model',
                        provider: activeRoute.provider,
                        model: activeRoute.model,
                        reasoningEffort: effort.id,
                      })}
                    >{effortName(effort)}</button>
                  )
                })}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
