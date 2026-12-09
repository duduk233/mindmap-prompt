/**
 * Plugin-wide default model selector for a host's settings page.
 */
import { h } from './react.js'
import { call, onSettingsChanged, useHostResource } from './api.js'
import { MODEL_SEP, findModel, lowestEffort } from './modelHelpers.js'
import { useTransientStatus } from './uiPrimitives.js'

const DEFAULT = 'default'
const COMPOSER = 'composer'

/** @param {{ view?: 'page' | 'summary' }} props */
export function SettingsCard({ view = 'page' }) {
  const [settings, setSettings, settingsError] = useHostResource('settings', onSettingsChanged)
  const [models, , modelsError] = useHostResource('models', null, { enabled: view !== 'summary' })
  const error = settingsError || modelsError
  const [status, showStatus] = useTransientStatus(2000)

  const setting = settings?.model ?? { mode: DEFAULT }
  const config = settings?.config ?? null
  const effective = setting.mode === 'model' ? setting : setting.mode === DEFAULT && config ? config : null
  const summary = effective
    ? `${effective.model}${effective.reasoningEffort ? ` · 推理 ${effective.reasoningEffort}` : ''}${setting.mode === DEFAULT ? '（插件配置）' : ''}`
    : '跟随输入框的模型'
  if (view === 'summary') return <span className="mmp-set-summary">AI 调用模型：{summary}</span>

  const save = (model, done = '已保存') => {
    showStatus('保存中…', { autoClear: false })
    call('save-settings', { settings: { model } }).then(value => {
      setSettings(value)
      showStatus(done)
    }, e => showStatus(`保存失败：${e.message}`, { autoClear: false }))
  }
  const key = setting.mode === 'model' ? `${setting.provider}${MODEL_SEP}${setting.model}` : setting.mode === COMPOSER || !config ? COMPOSER : DEFAULT
  const current = setting.mode === 'model' && models ? findModel(models, setting) : undefined
  const onModel = choice => {
    if (choice === DEFAULT || choice === COMPOSER) { save({ mode: choice }); return }
    const [provider, model] = choice.split(MODEL_SEP)
    const found = findModel(models || [], { provider, model })
    save({ mode: 'model', provider, model, ...found?.efforts.length ? { reasoningEffort: lowestEffort(found) } : {} })
  }

  return (
    <section className="mmp-set-page">
      <div className="mmp-set-title">AI 使用的模型</div>
      <p className="mmp-set-note">用于 AI 展开、换候选和润色。展开和候选不需要深度思考，建议选一个快的小模型，并把推理强度设为最低。</p>
      <label className="mmp-set-row">
        <span className="mmp-set-label">模型</span>
        <select className="mmp-set-select" value={key} disabled={!settings} onChange={event => onModel(event.target.value)}>
          {config ? <option value={DEFAULT}>插件配置：{config.model}</option> : null}
          <option value={COMPOSER}>跟随输入框的模型</option>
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
          <span className="mmp-set-label">推理强度</span>
          <select className="mmp-set-select" value={setting.reasoningEffort || ''} onChange={event => save({ ...setting, reasoningEffort: event.target.value || undefined })}>
            {setting.reasoningEffort ? null : <option value="">模型默认</option>}
            {current.efforts.map(effort => <option key={effort.id} value={effort.id}>{effort.name}</option>)}
          </select>
        </label>
      ) : null}
      {!models && !error ? <p className="mmp-set-note">读取模型列表…</p> : null}
      {models && !models.length ? <p className="mmp-set-note">没有已配置的模型提供方，请先在「设置 → 模型」里添加。</p> : null}
      {error ? <p className="mmp-set-error">{error}</p> : null}
      {status ? <p className={status.startsWith('保存失败') ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</p> : null}
    </section>
  )
}
