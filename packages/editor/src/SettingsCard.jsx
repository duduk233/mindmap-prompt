/**
 * Plugin-wide language and default model selector for a host's settings page.
 */
import { h } from './react.js'
import { call, onSettingsChanged, useHostResource } from './api.js'
import { setLanguage, useLanguage, useT } from './i18n.js'
import { MODEL_SEP, effortName, findModel, lowestEffort } from './modelHelpers.js'
import { useTransientStatus } from './uiPrimitives.js'

const DEFAULT = 'default'
const COMPOSER = 'composer'

/** @param {{ view?: 'page' | 'summary' }} props */
export function SettingsCard({ view = 'page' }) {
  const t = useT()
  const activeLanguage = useLanguage()
  const [settings, setSettings, settingsError] = useHostResource('settings', onSettingsChanged)
  const [models, , modelsError] = useHostResource('models', null, { enabled: view !== 'summary' })
  const error = settingsError || modelsError
  const [status, showStatus] = useTransientStatus(2000)

  const setting = settings?.model ?? { mode: DEFAULT }
  const language = settings?.language ?? activeLanguage
  const config = settings?.config ?? null
  const effective = setting.mode === 'model' ? setting : setting.mode === DEFAULT && config ? config : null
  const summary = effective
    ? `${effective.model}${effective.reasoningEffort ? ` · ${t('推理', 'Reasoning')} ${effortName(effective.reasoningEffort)}` : ''}${setting.mode === DEFAULT ? t('（插件配置）', ' (Plugin config)') : ''}`
    : t('跟随输入框的模型', 'Follow composer model')
  if (view === 'summary') return <span className="mmp-set-summary">{t('AI 调用模型：', 'AI Model: ')}{summary}</span>

  const save = (patch, done = t('已保存', 'Saved')) => {
    showStatus(t('保存中…', 'Saving…'), { autoClear: false })
    call('save-settings', { settings: patch }).then(value => {
      setSettings(value)
      showStatus(done)
    }, e => showStatus(`${t('保存失败：', 'Save failed: ')}${e.message}`, { autoClear: false }))
  }
  const onLanguage = next => {
    const previous = language
    setLanguage(next)
    showStatus(t('保存中…', 'Saving…'), { autoClear: false })
    call('save-settings', { settings: { language: next } }).then(value => {
      setSettings(value)
      showStatus(t('已保存', 'Saved'))
    }, e => {
      setLanguage(previous)
      showStatus(`${t('保存失败：', 'Save failed: ')}${e.message}`, { autoClear: false })
    })
  }
  const key = setting.mode === 'model' ? `${setting.provider}${MODEL_SEP}${setting.model}` : setting.mode === COMPOSER || !config ? COMPOSER : DEFAULT
  const current = setting.mode === 'model' && models ? findModel(models, setting) : undefined
  const onModel = choice => {
    if (choice === DEFAULT || choice === COMPOSER) { save({ model: { mode: choice } }); return }
    const [provider, model] = choice.split(MODEL_SEP)
    const found = findModel(models || [], { provider, model })
    save({
      model: { mode: 'model', provider, model, ...found?.efforts.length ? { reasoningEffort: lowestEffort(found) } : {} },
    })
  }
  const isSaveError = status.startsWith('保存失败') || status.startsWith('Save failed')

  return (
    <section className="mmp-set-page">
      <div className="mmp-set-title">{t('语言与 AI 使用的模型', 'Language & AI Model')}</div>
      <p className="mmp-set-note">{t('用于 AI 展开、换候选和润色。展开和候选不需要深度思考，建议选一个快的小模型，并优先把推理强度设为最低或不思考。', 'Used for map expansion, candidate suggestions, and polishing. Fast lightweight models with the lowest reasoning effort or off work best.')}</p>
      <label className="mmp-set-row">
        <span className="mmp-set-label">{t('语言', 'Language')}</span>
        <select className="mmp-set-select" value={language} disabled={!settings} onChange={event => onLanguage(event.target.value)}>
          <option value="auto">{t('自动（跟随系统）', 'Auto (System)')}</option>
          <option value="en">English</option>
          <option value="zh">简体中文</option>
        </select>
      </label>
      <label className="mmp-set-row">
        <span className="mmp-set-label">{t('模型', 'Model')}</span>
        <select className="mmp-set-select" value={key} disabled={!settings} onChange={event => onModel(event.target.value)}>
          {config ? <option value={DEFAULT}>{t('插件配置：', 'Plugin config: ')}{config.model}</option> : null}
          <option value={COMPOSER}>{t('跟随输入框的模型', 'Follow composer model')}</option>
          {setting.mode === 'model' && !current ? <option value={key}>{setting.model}</option> : null}
          {(models || []).map(provider => (
            <optgroup key={provider.id} label={provider.name}>
              {provider.models.map(model => <option key={model.id} value={`${provider.id}${MODEL_SEP}${model.id}`}>{model.name}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      {setting.mode === 'model' && current?.efforts.length ? (
        <label className="mmp-set-row">
          <span className="mmp-set-label">{t('推理强度', 'Reasoning')}</span>
          <select className="mmp-set-select" value={setting.reasoningEffort || ''} onChange={event => save({ model: { ...setting, reasoningEffort: event.target.value || undefined } })}>
            {setting.reasoningEffort ? null : <option value="">{t('模型默认', 'Model default')}</option>}
            {current.efforts.map(effort => <option key={effort.id} value={effort.id}>{effortName(effort)}</option>)}
          </select>
        </label>
      ) : null}
      {!models && !error ? <p className="mmp-set-note">{t('读取模型列表…', 'Loading models…')}</p> : null}
      {models && !models.length ? <p className="mmp-set-note">{t('没有已配置的模型提供方，请先在「设置 → 模型」里添加。', 'No model providers configured yet. Add one in Settings → Models first.')}</p> : null}
      {error ? <p className="mmp-set-error">{error}</p> : null}
      {status ? <p className={isSaveError ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</p> : null}
    </section>
  )
}
