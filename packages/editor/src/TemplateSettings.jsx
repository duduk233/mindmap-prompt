/**
 * Saved template library manager shown on the plugin's options page and in
 * Settings → 提示导图. Uses the flat template schema `{ id, title, updatedAt, nodes, matrix? }`.
 */
import { h, Fragment, useEffect, useState } from './react.js'
import { DEFAULT_ROW_HEADER, describeTemplate, hasMatrixStructure } from '@mindmap-prompt/core/model.js'
import { call, onTemplatesChanged, useHostResource } from './api.js'
import { Btn, ConfirmButton } from './common.jsx'
import { isComposingEvent, useTransientStatus } from './uiPrimitives.js'

export function TemplateSettings() {
  const [data, setData, error] = useHostResource('templates', onTemplatesChanged)
  const [status, showStatus] = useTransientStatus(2200)

  if (error) return <p className="mmp-set-error">{error}</p>
  if (!data) return <p className="mmp-set-note">读取模板库…</p>
  const templates = Array.isArray(data.templates) ? data.templates : []

  const remove = item => {
    call('delete-template', { id: item.id }).then(
      () => {
        setData(current => current ? { ...current, templates: current.templates.filter(x => x.id !== item.id) } : current)
        showStatus(`已删除「${item.title}」`)
      },
      e => showStatus(`失败：${e.message}`, { autoClear: false }),
    )
  }

  return (
    <section className="mmp-set-page mmp-accordions">
      <div className="mmp-tpl-head-row">
        <div className="mmp-set-title">模板库</div>
        {status ? <span className={status.startsWith('失败') ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</span> : null}
      </div>
      <p className="mmp-set-note">
        保存在 <code className="mmp-code">{data.dir}</code>。模板会出现在空画布上，可反复套用相同的导图/表格骨架与引导问句（不含具体答案与候选）。
      </p>
      {templates.length ? (
        templates.map(item => <TemplateItem key={item.id} item={item} onRemove={() => remove(item)} />)
      ) : (
        <p className="mmp-set-note">还没有保存的模板。在画布顶栏点「存模板」，或在空画布「从模板导入」里将历史存为模板即可加入这里。</p>
      )}
    </section>
  )
}

function TemplateItem({ item, onRemove }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState(item.title)
  const [status, showStatus] = useTransientStatus(2000)

  useEffect(() => setName(item.title), [item.title])

  const trimmed = name.trim()
  const dirty = !!trimmed && trimmed !== item.title
  const saveName = () => {
    if (!dirty) return
    showStatus('保存中…', { autoClear: false })
    const next = {
      id: item.id,
      title: trimmed,
      nodes: item.nodes || [],
      ...item.matrix ? { matrix: item.matrix } : {},
    }
    call('save-template', { template: next }).then(
      () => showStatus('已保存'),
      e => showStatus(`失败：${e.message}`, { autoClear: false }),
    )
  }

  const nodes = item.nodes || []
  const matrix = item.matrix
  return (
    <div className={`mmp-accordion${open ? ' is-open' : ''}`}>
      <button type="button" className="mmp-accordion-head" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span className="mmp-accordion-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="mmp-accordion-title">{item.title}</span>
        <span className="mmp-accordion-badge is-default">{describeTemplate(item) || '空结构'}</span>
        <span className="mmp-grow" />
        <span className="mmp-muted">{formatDate(item.updatedAt)}</span>
      </button>
      {open ? (
        <Fragment>
          <div className="mmp-tpl-edit-row">
            <label className="mmp-set-label" htmlFor={`mmp-tpl-name-${item.id}`}>模板名称</label>
            <input
              id={`mmp-tpl-name-${item.id}`}
              className="mmp-set-select mmp-tpl-input"
              value={name}
              onChange={event => setName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !isComposingEvent(event)) saveName() }}
            />
            <Btn label="保存名称" kind="primary" disabled={!dirty} onClick={saveName} />
          </div>
          <div className="mmp-tpl-preview">
            {nodes.length ? (
              <div>
                <div className="mmp-tpl-section-k">导图结构</div>
                <ul className="mmp-tpl-tree">
                  {nodes.map((n, i) => (
                    <li key={i}>
                      <b>{n.label || '未命名'}</b>
                      {n.children?.length ? <span className="mmp-muted">：{n.children.map(c => c.label).filter(Boolean).join('、')}</span> : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {hasMatrixStructure(matrix) ? (
              <div>
                <div className="mmp-tpl-section-k">表格结构</div>
                <div className="mmp-muted">
                  行（{matrix.rowHeader || DEFAULT_ROW_HEADER}）：{(matrix.rows || []).map(r => r.label).filter(Boolean).join('、') || '无'}
                </div>
                <div className="mmp-muted">
                  列：{(matrix.columns || []).map(c => c.label).filter(Boolean).join('、') || '无'}
                </div>
              </div>
            ) : null}
          </div>
          <div className="mmp-accordion-actions">
            <ConfirmButton
              className="mmp-btn mmp-btn-danger"
              label="删除模板"
              confirmLabel="再点一次确认删除"
              onConfirm={onRemove}
            />
            <span className={status.startsWith('失败') ? 'mmp-set-error' : 'mmp-set-note'} role="status">{status}</span>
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
