/**
 * Editable prompt templates shown on the plugin page and in Settings.
 */
import { h, Fragment, useEffect, useState } from './react.js'
import { call, onSettingsChanged, useHostResource } from './api.js'
import { Btn } from './common.jsx'
import { useT } from './i18n.js'
import { useTransientStatus } from './uiPrimitives.js'

export function PromptSettings() {
  const t = useT()
  const [data, setData, error] = useHostResource('prompts', onSettingsChanged)

  const replace = next => setData(current => current ? ({
    ...current,
    prompts: current.prompts.map(p => p.name === next.name ? { ...p, ...next } : p),
  }) : current)

  if (error) return <p className="mmp-set-error">{error}</p>
  if (!data) return <p className="mmp-set-note">{t('读取提示词模板…', 'Loading prompt templates…')}</p>
  return (
    <section className="mmp-set-page mmp-accordions">
      <div className="mmp-set-title">{t('提示词模板', 'Prompt Templates')}</div>
      <p className="mmp-set-note">
        {t(
          <Fragment>改动保存在 <code className="mmp-code">{data.dir}</code>，也可以直接用编辑器改那里的 <code className="mmp-code">.md</code> 文件；下一次调用就生效，不用重启。清空或恢复默认会删除对应文件。</Fragment>,
          <Fragment>Edits are saved to <code className="mmp-code">{data.dir}</code> (you can also edit the <code className="mmp-code">.md</code> files directly). Changes apply on the next call without restarting; clearing or resetting removes the override file.</Fragment>,
        )}
      </p>
      {data.prompts.map(prompt => <PromptItem key={prompt.name} prompt={prompt} onSaved={replace} />)}
    </section>
  )
}

function PromptItem({ prompt, onSaved }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(prompt.content)
  const [status, showStatus] = useTransientStatus(2000)

  useEffect(() => setText(prompt.content), [prompt.content])

  const dirty = text !== prompt.content
  const run = (action, body, done) => {
    showStatus(t('保存中…', 'Saving…'), { autoClear: false })
    call(action, body).then(value => {
      onSaved(value)
      setText(value.content)
      showStatus(done)
    }, e => showStatus(`${t('失败：', 'Failed: ')}${e.message}`, { autoClear: false }))
  }
  const isError = status.startsWith('失败') || status.startsWith('Failed')
  return (
    <div className={`mmp-accordion${open ? ' is-open' : ''}`}>
      <button type="button" className="mmp-accordion-head" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span className="mmp-accordion-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="mmp-accordion-title">{prompt.title}</span>
        {prompt.custom ? <span className="mmp-accordion-badge">{t('已修改', 'Custom')}</span> : <span className="mmp-accordion-badge is-default">{t('默认', 'Default')}</span>}
        <span className="mmp-grow" />
        <span className="mmp-muted">{prompt.name}.md</span>
      </button>
      {open ? (
        <Fragment>
          <p className="mmp-set-note">{prompt.description}</p>
          <textarea
            className="mmp-accordion-text"
            aria-label={prompt.title}
            spellCheck={false}
            value={text}
            rows={Math.min(24, Math.max(6, text.split('\n').length + 1))}
            onChange={event => setText(event.target.value)}
          />
          <div className="mmp-accordion-actions">
            <Btn label={t('保存', 'Save')} kind="primary" disabled={!dirty} onClick={() => run('save-prompt', { name: prompt.name, content: text }, t('已保存', 'Saved'))} />
            <Btn label={t('撤销修改', 'Revert')} kind="soft" disabled={!dirty} onClick={() => setText(prompt.content)} />
            <Btn label={t('恢复默认', 'Reset')} kind="soft" disabled={!prompt.custom && !dirty} onClick={() => run('reset-prompt', { name: prompt.name }, t('已恢复默认', 'Reset to default'))} />
            <span className={isError ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</span>
          </div>
        </Fragment>
      ) : null}
    </div>
  )
}
