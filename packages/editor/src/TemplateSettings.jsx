/**
 * Saved template library manager shown on the plugin's options page and in
 * Settings. Uses the flat template schema `{ id, title, updatedAt, nodes, matrix? }`.
 */
import { h, Fragment, useEffect, useState } from './react.js'
import { describeTemplate, getDefaultRowHeader, hasMatrixStructure } from '@mindmap-prompt/core/model.js'
import { call, onTemplatesChanged, useHostResource } from './api.js'
import { Btn, ConfirmButton } from './common.jsx'
import { useLocale, useT } from './i18n.js'
import { isComposingEvent, useTransientStatus } from './uiPrimitives.js'

export function TemplateSettings() {
  const t = useT()
  const [data, setData, error] = useHostResource('templates', onTemplatesChanged)
  const [status, showStatus] = useTransientStatus(2200)

  if (error) return <p className="mmp-set-error">{error}</p>
  if (!data) return <p className="mmp-set-note">{t('读取模板库…', 'Loading templates…')}</p>
  const templates = Array.isArray(data.templates) ? data.templates : []

  const remove = item => {
    call('delete-template', { id: item.id }).then(
      () => {
        setData(current => current ? { ...current, templates: current.templates.filter(x => x.id !== item.id) } : current)
        showStatus(t(`已删除「${item.title}」`, `Deleted "${item.title}"`))
      },
      e => showStatus(`${t('失败：', 'Failed: ')}${e.message}`, { autoClear: false }),
    )
  }
  const isError = status.startsWith('失败') || status.startsWith('Failed')

  return (
    <section className="mmp-set-page mmp-accordions">
      <div className="mmp-tpl-head-row">
        <div className="mmp-set-title">{t('模板库', 'Templates')}</div>
        {status ? <span className={isError ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</span> : null}
      </div>
      <p className="mmp-set-note">
        {t(
          <Fragment>保存在 <code className="mmp-code">{data.dir}</code>。模板会出现在空画布上，可反复套用相同的导图/表格骨架与引导问句（不含具体答案与候选）。</Fragment>,
          <Fragment>Stored in <code className="mmp-code">{data.dir}</code>. Templates appear on empty canvases so you can reuse map/matrix skeletons and guiding questions without saved answers.</Fragment>,
        )}
      </p>
      {templates.length ? (
        templates.map(item => <TemplateItem key={item.id} item={item} onRemove={() => remove(item)} />)
      ) : (
        <p className="mmp-set-note">{t('还没有保存的模板。在画布顶栏点「存模板」，或在空画布「从模板导入」里将历史存为模板即可加入这里。', 'No saved templates yet. Click "Save template" in the editor toolbar or save any history entry as a template from the empty canvas.')}</p>
      )}
    </section>
  )
}

function TemplateItem({ item, onRemove }) {
  const locale = useLocale()
  const t = useT()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(item.title)
  const [status, showStatus] = useTransientStatus(2000)

  useEffect(() => setName(item.title), [item.title])

  const trimmed = name.trim()
  const dirty = !!trimmed && trimmed !== item.title
  const saveName = () => {
    if (!dirty) return
    showStatus(t('保存中…', 'Saving…'), { autoClear: false })
    const next = {
      id: item.id,
      title: trimmed,
      nodes: item.nodes || [],
      ...item.matrix ? { matrix: item.matrix } : {},
    }
    call('save-template', { template: next }).then(
      () => showStatus(t('已保存', 'Saved')),
      e => showStatus(`${t('失败：', 'Failed: ')}${e.message}`, { autoClear: false }),
    )
  }

  const nodes = item.nodes || []
  const matrix = item.matrix
  const joiner = t('、', ', ')
  const isError = status.startsWith('失败') || status.startsWith('Failed')
  return (
    <div className={`mmp-accordion${open ? ' is-open' : ''}`}>
      <button type="button" className="mmp-accordion-head" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span className="mmp-accordion-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="mmp-accordion-title">{item.title}</span>
        <span className="mmp-accordion-badge is-default">{describeTemplate(item, locale) || t('空结构', 'Empty')}</span>
        <span className="mmp-grow" />
        <span className="mmp-muted">{formatDate(item.updatedAt)}</span>
      </button>
      {open ? (
        <Fragment>
          <div className="mmp-tpl-edit-row">
            <label className="mmp-set-label" htmlFor={`mmp-tpl-name-${item.id}`}>{t('模板名称', 'Template name')}</label>
            <input
              id={`mmp-tpl-name-${item.id}`}
              className="mmp-set-select mmp-tpl-input"
              value={name}
              onChange={event => setName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !isComposingEvent(event)) saveName() }}
            />
            <Btn label={t('保存名称', 'Rename')} kind="primary" disabled={!dirty} onClick={saveName} />
          </div>
          <div className="mmp-tpl-preview">
            {nodes.length ? (
              <div>
                <div className="mmp-tpl-section-k">{t('导图结构', 'Mind map structure')}</div>
                <ul className="mmp-tpl-tree">
                  {nodes.map((n, i) => (
                    <li key={i}>
                      <b>{n.label || t('未命名', 'Untitled')}</b>
                      {n.children?.length ? <span className="mmp-muted">{t('：', ': ')}{n.children.map(c => c.label).filter(Boolean).join(joiner)}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {hasMatrixStructure(matrix) ? (
              <div>
                <div className="mmp-tpl-section-k">{t('表格结构', 'Matrix structure')}</div>
                <div className="mmp-muted">
                  {t(`行（${matrix.rowHeader || getDefaultRowHeader(locale)}）：`, `Rows (${matrix.rowHeader || getDefaultRowHeader(locale)}): `)}{(matrix.rows || []).map(r => r.label).filter(Boolean).join(joiner) || t('无', 'None')}
                </div>
                <div className="mmp-muted">
                  {t('列：', 'Columns: ')}{(matrix.columns || []).map(c => c.label).filter(Boolean).join(joiner) || t('无', 'None')}
                </div>
              </div>
            ) : null}
          </div>
          <div className="mmp-accordion-actions">
            <ConfirmButton
              className="mmp-btn mmp-btn-danger"
              label={t('删除模板', 'Delete template')}
              confirmLabel={t('再点一次确认删除', 'Click again to delete')}
              onConfirm={onRemove}
            />
            <span className={isError ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</span>
          </div>
        </Fragment>
      ) : null}
    </div>
  )
}

function formatDate(ts) {
  if (!ts) return ''
  const d = new Date(ts)
  if (Number.isNaN(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
