/**
 * Matrix view: objects (rows) × dimensions (columns), rendered into the final
 * prompt as a GFM table. Supports Apple Numbers-style multi-cell range selection,
 * keyboard navigation, TSV/HTML/Markdown clipboard copy & paste, and AI cell drafting.
 */
import { h, useEffect, useRef, useState } from './react.js'
import { matrixProgress } from '@mindmap-prompt/core/model.js'
import { matrixRangeToHtml, matrixRangeToTsv, normalizeRange } from '@mindmap-prompt/core/matrix-exchange.js'
import { copyRichText, copyWithFlash } from './clipboard.js'
import { AutoTextarea, Icon } from './common.jsx'
import { useT } from './i18n.js'
import { isEditableTarget } from './uiPrimitives.js'

/**
 * @param {{
 *   matrix: import('@mindmap-prompt/core/model.js').Matrix | null,
 *   mctl: any,
 *   busy: Map<string, string>,
 *   copyText?: (text: string) => Promise<void>,
 *   flash?: (text: string, kind?: string) => void,
 * }} props
 */
export function Grid({ matrix, mctl, busy, copyText, flash }) {
  const t = useT()
  const [sel, setSel] = useState(null) // { anchor: { r, c }, focus: { r, c } }
  const dragSelRef = useRef(null)
  const wrapRef = useRef(null)
  const cellRefs = useRef(new Map())

  useEffect(() => {
    const clearDrag = () => { dragSelRef.current = null }
    window.addEventListener('pointerup', clearDrag)
    window.addEventListener('pointercancel', clearDrag)
    return () => {
      window.removeEventListener('pointerup', clearDrag)
      window.removeEventListener('pointercancel', clearDrag)
    }
  }, [])

  useEffect(() => {
    if (!sel || !matrix) {
      if (sel && !matrix) setSel(null)
      return
    }
    const maxR = matrix.rows.length - 1
    const maxC = matrix.columns.length - 1
    if (maxR < 0 || maxC < 0) {
      setSel(null)
      return
    }
    const clamp = (pt) => ({
      r: Math.max(0, Math.min(maxR, pt.r)),
      c: Math.max(0, Math.min(maxC, pt.c)),
    })
    const na = clamp(sel.anchor)
    const nf = clamp(sel.focus)
    if (na.r !== sel.anchor.r || na.c !== sel.anchor.c || nf.r !== sel.focus.r || nf.c !== sel.focus.c) {
      setSel({ anchor: na, focus: nf })
    }
  }, [matrix, sel])

  const handlePaste = event => {
    if (!mctl.pasteGrid || event.target?.hasAttribute?.('data-matrix-head')) return
    const target = event.target
    if (target && /^(TEXTAREA|INPUT)$/.test(target.tagName || '')) {
      const start = target.selectionStart
      const end = target.selectionEnd
      if (typeof start === 'number' && typeof end === 'number' && start !== end) return
    }
    const text = event.clipboardData?.getData('text/plain') || ''
    const html = event.clipboardData?.getData('text/html') || ''
    if (!text.trim() && !html.trim()) return
    const activeRange = matrix ? normalizeRange(
      sel ? { r1: sel.anchor.r, r2: sel.focus.r, c1: sel.anchor.c, c2: sel.focus.c } : null,
      matrix.rows.length,
      matrix.columns.length,
    ) : null
    const res = mctl.pasteGrid(activeRange?.r1 ?? 0, activeRange?.c1 ?? 0, text, html)
    if (!res?.handled) return
    event.preventDefault()
    if (res.range) {
      setSel({ anchor: { r: res.range.r1, c: res.range.c1 }, focus: { r: res.range.r2, c: res.range.c2 } })
      document.activeElement?.blur?.()
      wrapRef.current?.focus({ preventScroll: true })
    }
  }

  if (!matrix) {
    return (
      <div className="mmp-matrix-empty" tabIndex={-1} onPaste={handlePaste}>
        <div className="mmp-table-ghost" aria-hidden="true">
          <div className="mmp-table-ghost-row is-head">
            <span>{t('对象 / 状态', 'Item / State')}</span>
            <span>{t('视觉质感', 'Surface')}</span>
            <span>{t('交互动效', 'Motion')}</span>
            <span>{t('反馈提示', 'Feedback')}</span>
          </div>
          <div className="mmp-table-ghost-row">
            <span>{t('开局', 'Start')}</span>
            <i />
            <i />
            <i />
          </div>
          <div className="mmp-table-ghost-row">
            <span>{t('完成', 'Done')}</span>
            <i />
            <i />
            <i />
          </div>
        </div>
      </div>
    )
  }

  const rowCount = matrix.rows.length
  const colCount = matrix.columns.length
  const range = sel
    ? normalizeRange({ r1: sel.anchor.r, r2: sel.focus.r, c1: sel.anchor.c, c2: sel.focus.c }, rowCount, colCount)
    : null
  const isMulti = !!(range && (range.r2 > range.r1 || range.c2 > range.c1))
  const row = !isMulti && range ? matrix.rows[range.r1] : undefined
  const column = !isMulti && range ? matrix.columns[range.c1] : undefined
  const stats = matrixProgress(matrix)
  const generating = busy.has(mctl.KEY)
  const cellKey = row && column ? mctl.cellKey(row.id, column.id) : ''
  const options = row && column ? row.options?.[column.id] || [] : []
  const current = row && column ? row.cells[column.id] || '' : ''

  const focusCell = (rIdx, cIdx) => {
    setSel({ anchor: { r: rIdx, c: cIdx }, focus: { r: rIdx, c: cIdx } })
    setTimeout(() => {
      const el = cellRefs.current.get(`${rIdx}:${cIdx}`)
      el?.querySelector?.('textarea')?.focus({ preventScroll: true })
    }, 0)
  }

  const copyRange = targetRange => {
    const norm = normalizeRange(targetRange, rowCount, colCount)
    if (!norm) return
    const rCount = norm.r2 - norm.r1 + 1
    const cCount = norm.c2 - norm.c1 + 1
    return copyWithFlash(
      () => copyRichText(matrixRangeToTsv(matrix, norm), matrixRangeToHtml(matrix, norm), copyText),
      t(`已复制 ${rCount}×${cCount} 格内容`, `Copied ${rCount}×${cCount} cells`),
      flash,
    )
  }

  const onCopy = event => {
    if (!range) return
    const target = event.target
    if (/^(INPUT|TEXTAREA)$/.test(target?.tagName)) {
      const start = target.selectionStart
      const end = target.selectionEnd
      if (typeof start === 'number' && typeof end === 'number' && start !== end) return
    }
    if (document.getSelection()?.isCollapsed === false) return
    event.clipboardData.setData('text/plain', matrixRangeToTsv(matrix, range))
    event.clipboardData.setData('text/html', matrixRangeToHtml(matrix, range))
    event.preventDefault()
    const rCount = range.r2 - range.r1 + 1
    const cCount = range.c2 - range.c1 + 1
    flash?.(t(`已复制 ${rCount}×${cCount} 格内容`, `Copied ${rCount}×${cCount} cells`))
  }

  const onWrapKeyDown = event => {
    if (isEditableTarget(event.target)) return
    const mod = event.metaKey || event.ctrlKey
    if (mod && event.key.toLowerCase() === 'a' && rowCount && colCount) {
      event.preventDefault()
      setSel({ anchor: { r: 0, c: 0 }, focus: { r: rowCount - 1, c: colCount - 1 } })
      return
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && range) {
      event.preventDefault()
      mctl.clearRange?.(range)
      return
    }
    if (event.key === 'Enter' && range && !event.shiftKey && !mod) {
      event.preventDefault()
      focusCell(range.r1, range.c1)
      return
    }
    if (event.key === 'Escape' && sel) {
      event.preventDefault()
      event.stopPropagation()
      setSel(null)
      return
    }
    if (sel && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault()
      const dr = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
      const dc = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
      const base = event.shiftKey ? sel.focus : sel.anchor
      const nr = Math.max(0, Math.min(rowCount - 1, base.r + dr))
      const nc = Math.max(0, Math.min(colCount - 1, base.c + dc))
      if (event.shiftKey) {
        setSel({ anchor: sel.anchor, focus: { r: nr, c: nc } })
      } else {
        setSel({ anchor: { r: nr, c: nc }, focus: { r: nr, c: nc } })
        cellRefs.current.get(`${nr}:${nc}`)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
      }
    }
  }

  return (
    <div
      ref={wrapRef}
      tabIndex={-1}
      className={`mmp-matrix-wrap${isMulti ? ' is-multi-select' : ''}`}
      onCopy={onCopy}
      onPaste={handlePaste}
      onKeyDown={onWrapKeyDown}
    >
      <div className="mmp-matrix-scroll">
        <table className="mmp-matrix">
          <thead>
            <tr>
              <th className="mmp-matrix-corner">
                <input
                  data-matrix-head=""
                  className="mmp-matrix-head-input"
                  value={matrix.rowHeader}
                  placeholder={t('行', 'Row')}
                  title={t('行表头（这些行是什么）', 'Row header (what each row represents)')}
                  aria-label={t('行表头', 'Row header')}
                  onChange={event => mctl.setHeader(event.target.value)}
                />
              </th>
              {matrix.columns.map((c, cIdx) => {
                const activeCol = !!(range && cIdx >= range.c1 && cIdx <= range.c2)
                return (
                  <th key={c.id} className={activeCol ? 'is-active' : ''}>
                    <div className="mmp-matrix-colhead">
                      <input
                        data-matrix-head=""
                        className="mmp-matrix-head-input"
                        value={c.label}
                        placeholder={t('列名', 'Column')}
                        title={c.question || t('列名', 'Column name')}
                        aria-label={`${t('列名', 'Column')} ${c.label || ''}`.trim()}
                        onChange={event => mctl.setColumn(c.id, { label: event.target.value })}
                      />
                      <button
                        type="button"
                        tabIndex={-1}
                        className="mmp-x"
                        title={t('删除这一列', 'Delete column')}
                        aria-label={t(`删除列「${c.label || '未命名'}」`, `Delete column "${c.label || 'Untitled'}"`)}
                        onClick={() => mctl.removeColumn(c.id)}
                      >×</button>
                    </div>
                    {c.question ? <div className="mmp-matrix-question">{c.question}</div> : null}
                  </th>
                )
              })}
              <th className="mmp-matrix-add">
                <button type="button" className="mmp-btn mmp-btn-icon" title={t('添加一列', 'Add column')} aria-label={t('添加一列', 'Add column')} onClick={mctl.addColumn}>
                  <Icon name="plus" size={14} />
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((r, rIdx) => {
              const activeRow = !!(range && rIdx >= range.r1 && rIdx <= range.r2)
              return (
                <tr key={r.id} className={activeRow ? 'is-active' : ''}>
                  <th className="mmp-matrix-rowhead">
                    <div className="mmp-matrix-rowhead-inner">
                      <input
                        data-matrix-head=""
                        className="mmp-matrix-head-input"
                        value={r.label}
                        placeholder={t('未命名', 'Untitled')}
                        aria-label={`${t('行名', 'Row')} ${r.label || ''}`.trim()}
                        onChange={event => mctl.setRow(r.id, event.target.value)}
                      />
                      <button
                        type="button"
                        tabIndex={-1}
                        className="mmp-x"
                        title={t('删除这一行', 'Delete row')}
                        aria-label={t(`删除行「${r.label || '未命名'}」`, `Delete row "${r.label || 'Untitled'}"`)}
                        onClick={() => mctl.removeRow(r.id)}
                      >×</button>
                    </div>
                  </th>
                  {matrix.columns.map((c, cIdx) => {
                    const isAnchor = !isMulti && range && range.r1 === rIdx && range.c1 === cIdx
                    const inRange = !!(range && rIdx >= range.r1 && rIdx <= range.r2 && cIdx >= range.c1 && cIdx <= range.c2)
                    const loading = busy.has(mctl.cellKey(r.id, c.id))
                    const isDraft = !!(r.drafts?.[c.id] && (r.cells[c.id] || '').trim())
                    const classes = [
                      'mmp-matrix-cell',
                      isAnchor ? 'is-selected' : '',
                      inRange ? 'is-in-range' : '',
                      inRange && rIdx === range.r1 ? 'is-range-top' : '',
                      inRange && rIdx === range.r2 ? 'is-range-bottom' : '',
                      inRange && cIdx === range.c1 ? 'is-range-left' : '',
                      inRange && cIdx === range.c2 ? 'is-range-right' : '',
                      isDraft ? 'is-draft' : '',
                    ].filter(Boolean).join(' ')
                    return (
                      <td
                        key={c.id}
                        ref={el => {
                          const key = `${rIdx}:${cIdx}`
                          if (el) cellRefs.current.set(key, el)
                          else cellRefs.current.delete(key)
                        }}
                        className={classes}
                        title={isDraft ? t('AI 草稿：还没写进提示词，改一下或采用后才算你的内容', 'AI draft: excluded from prompt until edited or accepted') : undefined}
                        onPointerDown={event => {
                          if (event.button !== 0) return
                          if (event.shiftKey && sel) {
                            event.preventDefault()
                            setSel({ anchor: sel.anchor, focus: { r: rIdx, c: cIdx } })
                            if (rIdx !== sel.anchor.r || cIdx !== sel.anchor.c) {
                              window.getSelection?.()?.removeAllRanges?.()
                              document.activeElement?.blur?.()
                              wrapRef.current?.focus({ preventScroll: true })
                            }
                            return
                          }
                          dragSelRef.current = { r: rIdx, c: cIdx }
                          setSel({ anchor: { r: rIdx, c: cIdx }, focus: { r: rIdx, c: cIdx } })
                        }}
                        onPointerEnter={() => {
                          if (!dragSelRef.current) return
                          const anchor = dragSelRef.current
                          setSel({ anchor, focus: { r: rIdx, c: cIdx } })
                          if (rIdx !== anchor.r || cIdx !== anchor.c) {
                            window.getSelection?.()?.removeAllRanges?.()
                            document.activeElement?.blur?.()
                            wrapRef.current?.focus({ preventScroll: true })
                          }
                        }}
                        onClick={event => {
                          if (event.shiftKey) return
                          if (!isMulti && event.target.tagName !== 'TEXTAREA') {
                            event.currentTarget.querySelector('textarea')?.focus()
                          }
                        }}
                      >
                        <AutoTextarea
                          className="mmp-matrix-input"
                          value={r.cells[c.id] || ''}
                          ariaLabel={`${r.label || t('未命名行', 'Untitled row')} × ${c.label || t('未命名列', 'Untitled column')}`}
                          placeholder={isAnchor ? t('输入内容…', 'Type value…') : ''}
                          onFocus={() => {
                            if (dragSelRef.current) return
                            setSel({ anchor: { r: rIdx, c: cIdx }, focus: { r: rIdx, c: cIdx } })
                          }}
                          onKeyDown={event => {
                            if (event.nativeEvent?.isComposing) return
                            const mod = event.metaKey || event.ctrlKey
                            if (mod && event.key === 'Enter') {
                              event.preventDefault()
                              if (!busy.has(mctl.cellKey(r.id, c.id))) mctl.cellAi(r.id, c.id)
                              return
                            }
                            if (mod && event.key.toLowerCase() === 'a' && !event.currentTarget.value && rowCount && colCount) {
                              event.preventDefault()
                              event.currentTarget.blur()
                              wrapRef.current?.focus({ preventScroll: true })
                              setSel({ anchor: { r: 0, c: 0 }, focus: { r: rowCount - 1, c: colCount - 1 } })
                              return
                            }
                            if (event.key === 'Tab') {
                              event.preventDefault()
                              const total = rowCount * colCount
                              const cur = rIdx * colCount + cIdx
                              const next = (cur + (event.shiftKey ? -1 : 1) + total) % total
                              focusCell(Math.floor(next / colCount), next % colCount)
                              return
                            }
                            if (event.key === 'Enter' && !event.shiftKey && !mod) {
                              event.preventDefault()
                              focusCell(Math.min(rowCount - 1, rIdx + 1), cIdx)
                              return
                            }
                            if (!mod && !event.altKey && !event.shiftKey && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) {
                              const el = event.currentTarget
                              const val = el.value || ''
                              const atStart = el.selectionStart === 0 && el.selectionEnd === 0
                              const atEnd = el.selectionStart === val.length && el.selectionEnd === val.length
                              const singleLine = !val.includes('\n')
                              if (event.key === 'ArrowLeft' && atStart) {
                                event.preventDefault()
                                focusCell(rIdx, Math.max(0, cIdx - 1))
                                return
                              }
                              if (event.key === 'ArrowRight' && atEnd) {
                                event.preventDefault()
                                focusCell(rIdx, Math.min(colCount - 1, cIdx + 1))
                                return
                              }
                              if (event.key === 'ArrowUp' && (atStart || singleLine)) {
                                event.preventDefault()
                                focusCell(Math.max(0, rIdx - 1), cIdx)
                                return
                              }
                              if (event.key === 'ArrowDown' && (atEnd || singleLine)) {
                                event.preventDefault()
                                focusCell(Math.min(rowCount - 1, rIdx + 1), cIdx)
                                return
                              }
                            }
                            if (event.key === 'Escape') {
                              event.preventDefault()
                              event.stopPropagation()
                              event.currentTarget.blur()
                              wrapRef.current?.focus({ preventScroll: true })
                            }
                          }}
                          onChange={value => mctl.setCell(r.id, c.id, value)}
                        />
                        {loading ? <span className="mmp-spinner mmp-matrix-spin" /> : null}
                      </td>
                    )
                  })}
                  <td className="mmp-matrix-spacer" />
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="mmp-matrix-actions">
        <button
          type="button"
          className="mmp-btn mmp-btn-primary"
          disabled={generating || busy.has(mctl.FILL_KEY) || stats.filled + mctl.drafts >= stats.total}
          title={t('AI 一次性给所有空白格写一版草稿，同一列写法一致；不会改动已填的格子', 'Draft all empty cells consistently per column without touching filled cells')}
          onClick={mctl.fill}
        >
          {busy.has(mctl.FILL_KEY) ? <span className="mmp-spinner" /> : <Icon name="spark" size={14} />}
          <span>{busy.has(mctl.FILL_KEY) ? t('填写中…', 'Drafting…') : t('AI 填写空白格', 'AI Fill Empty Cells')}</span>
        </button>
        <button type="button" className="mmp-btn mmp-btn-soft" onClick={mctl.addRow}><Icon name="plus" size={14} /><span>{t('添加一行', 'Add row')}</span></button>
        <button type="button" className="mmp-btn mmp-btn-soft" disabled={generating || busy.has(mctl.MORE_KEY)} onClick={() => mctl.more('rows')}><Icon name="spark" size={14} /><span>{t('AI 补充行', 'AI Add Rows')}</span></button>
        <button type="button" className="mmp-btn mmp-btn-soft" disabled={generating || busy.has(mctl.MORE_KEY)} onClick={() => mctl.more('columns')}><Icon name="spark" size={14} /><span>{t('AI 补充列', 'AI Add Columns')}</span></button>
      </div>
      {mctl.drafts ? (
        <div className="mmp-matrix-drafts" role="status">
          <span className="mmp-ai-badge" aria-hidden="true">AI</span>
          <span>{t(`${mctl.drafts} 格 AI 草稿，采用后生效`, `${mctl.drafts} AI draft cell${mctl.drafts === 1 ? '' : 's'} — accept to include in prompt`)}</span>
          <span className="mmp-grow" />
          <button type="button" className="mmp-btn mmp-btn-soft" onClick={mctl.acceptDrafts}><Icon name="check" size={14} /><span>{t('全部采用', 'Accept all')}</span></button>
          <button type="button" className="mmp-btn" onClick={mctl.clearDrafts}>{t('全部清除', 'Clear all')}</button>
        </div>
      ) : null}
      {isMulti && range ? (
        <div className="mmp-matrix-pick mmp-matrix-range-bar" role="toolbar" aria-label={t('表格选区操作', 'Range selection actions')}>
          <div className="mmp-matrix-pick-head">
            <span>{t('已选 ', 'Selected ')}<b>{range.r2 - range.r1 + 1} × {range.c2 - range.c1 + 1}</b>{t(' 格', ' cells')}</span>
            <span className="mmp-muted">{t('支持直接 ⌘C 复制或 ⌘V 粘贴整块', '⌘C to copy or ⌘V to paste range')}</span>
            <span className="mmp-grow" />
            <button type="button" className="mmp-btn mmp-btn-primary" onClick={() => copyRange(range)}>
              <Icon name="copy" size={13} /><span>{t('复制选区', 'Copy range')}</span><kbd className="mmp-kbd mmp-btn-kbd">⌘C</kbd>
            </button>
            {mctl.clearRange ? (
              <button type="button" className="mmp-btn mmp-btn-soft" onClick={() => mctl.clearRange(range)}>
                <Icon name="trash" size={13} /><span>{t('清空选区', 'Clear range')}</span>
              </button>
            ) : null}
            <button type="button" className="mmp-x" title={t('取消选区', 'Clear selection')} aria-label={t('取消选区', 'Clear selection')} onClick={() => setSel(null)}>×</button>
          </div>
        </div>
      ) : row && column ? (
        <div className="mmp-matrix-pick">
          <div className="mmp-matrix-pick-head">
            <b>{row.label || t('未命名', 'Untitled')}</b><span className="mmp-muted"> × </span><b>{column.label || t('未命名', 'Untitled')}</b>
            {column.question ? <span className="mmp-muted">　{column.question}</span> : null}
            <span className="mmp-grow" />
            {row.drafts?.[column.id] && current.trim() ? (
              <button type="button" className="mmp-btn mmp-btn-soft" title={t('把这一格的 AI 草稿写进提示词', 'Accept this AI draft cell into the prompt')} onClick={() => mctl.acceptCell(row.id, column.id)}>
                <Icon name="check" size={14} /><span>{t('采用这格', 'Accept cell')}</span>
              </button>
            ) : null}
            <button
              type="button"
              className={`mmp-btn mmp-btn-soft${current.trim() === '—' ? ' is-active' : ''}`}
              title={t('明确标为「—（不适用）」，避免留空时被 AI 当成待补全项', 'Mark as "—" (N/A) so AI does not treat it as a blank to fill')}
              onClick={() => mctl.setCell(row.id, column.id, current.trim() === '—' ? '' : '—')}
            >
              <span>{t('不适用 (—)', 'N/A (—)')}</span>
            </button>
            <button type="button" className="mmp-btn mmp-btn-soft" disabled={busy.has(cellKey)} onClick={() => mctl.cellAi(row.id, column.id)}>
              {busy.has(cellKey) ? <span className="mmp-spinner" /> : <Icon name="spark" size={14} />}
              <span>{options.length ? t('换一批候选', 'More options') : t('AI 给候选', 'Suggest options')}</span>
            </button>
            <button type="button" className="mmp-x" title={t('收起', 'Close')} aria-label={t('收起单元格候选面板', 'Close cell panel')} onClick={() => setSel(null)}>×</button>
          </div>
          {options.length ? (
            <div className="mmp-chips">
              {options.map(option => (
                <span key={option} className={`mmp-chip${current.trim() === option ? ' is-on' : ''}`}>
                  <button type="button" className="mmp-chip-text" title={t('填入这一格（再点一次清空）', 'Fill cell (click again to clear)')} onClick={() => mctl.setCell(row.id, column.id, current.trim() === option ? '' : option)}>
                    {option}
                  </button>
                </span>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
