/**
 * Smart history & template search, auto-filtering popover (`LibraryTrigger`),
 * and tabbed picker (`QuickLibrary`).
 */
import { segmentWords } from '@mindmap-prompt/core/draft.js'
import { describeTemplate } from '@mindmap-prompt/core/model.js'
import { Icon } from './common.jsx'
import { L, useLocale, useT } from './i18n.js'
import { Fragment, h, useEffect, useMemo, useRef, useState } from './react.js'
import { rovingKeyDown, useDismissableLayer } from './uiPrimitives.js'

const POPOVER_LIMIT = 8

function collectNodeText(nodes, out) {
  for (const n of nodes || []) {
    if (n?.label) out.push(n.label)
    if (n?.children?.length) collectNodeText(n.children, out)
  }
}

function libraryItemCorpus(item, kind) {
  const doc = kind === 'history' ? item?.doc : item
  const parts = [item?.title]
  if (kind === 'history') {
    if (item?.prompt) parts.push(item.prompt.slice(0, 400))
    if (doc?.title) parts.push(doc.title)
  }
  collectNodeText(doc?.nodes, parts)
  const m = doc?.matrix
  if (m) {
    parts.push(m.rowHeader)
    for (const c of m.columns || []) parts.push(c.label)
    for (const r of m.rows || []) parts.push(r.label)
  }
  return parts.filter(Boolean).join('\n').toLowerCase()
}

/** Derive deduplicated lowercase filter terms from current root topic and composer draft. */
export function deriveLibraryTerms(title, draft) {
  const terms = []
  const seen = new Set()
  const add = raw => {
    const t = String(raw || '').trim()
    if (!t) return
    const key = t.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      terms.push(t)
    }
  }
  add(title)
  for (const w of segmentWords(draft || '')) add(w)
  return terms.slice(0, 8)
}

/**
 * Filter history or template items against manual query text (AND across tokens)
 * or auto-derived composer terms (OR across keywords).
 */
export function filterLibraryItems(items, query, kind) {
  if (typeof query === 'string') {
    const tokens = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    if (!tokens.length) return items
    return items.filter(item => {
      const text = libraryItemCorpus(item, kind)
      return tokens.every(tok => text.includes(tok))
    })
  }
  const terms = (Array.isArray(query) ? query : []).map(t => String(t || '').trim().toLowerCase()).filter(Boolean)
  if (!terms.length) return items
  return items.filter(item => {
    const text = libraryItemCorpus(item, kind)
    return terms.some(tok => text.includes(tok))
  })
}

export function formatRelativeTime(value) {
  if (!value) return ''
  const ts = typeof value === 'number' ? value : Date.parse(value)
  if (!Number.isFinite(ts)) return ''
  const diff = Math.max(0, Date.now() - ts)
  const min = Math.floor(diff / 60000)
  if (min < 1) return L('刚刚', 'just now')
  if (min < 60) return L(`${min} 分钟前`, `${min}m ago`)
  const hour = Math.floor(min / 60)
  if (hour < 24) return L(`${hour} 小时前`, `${hour}h ago`)
  const day = Math.floor(hour / 24)
  if (day < 7) return L(`${day} 天前`, `${day}d ago`)
  const d = new Date(ts)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function describeHistory(item, t) {
  const s = item.summary || {}
  const parts = []
  if (s.mapTotal > 0) parts.push(s.mapAnswered > 0 ? t(`导图 ${s.mapAnswered}/${s.mapTotal}`, `Map ${s.mapAnswered}/${s.mapTotal}`) : t(`导图 ${s.mapTotal} 项`, `Map ${s.mapTotal}`))
  if (s.matrixRows > 0 && s.matrixCols > 0) parts.push(t(`表格 ${s.matrixRows}×${s.matrixCols}`, `Table ${s.matrixRows}×${s.matrixCols}`))
  return parts.join(' · ')
}

export function LibraryTrigger({ doc, draft, libraryProps }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const anchorRef = useRef(null)
  const history = libraryProps?.history || []
  const templates = libraryProps?.templates || []
  const total = history.length + templates.length
  if (!libraryProps) return null

  return (
    <div className="mmp-lib-anchor" ref={anchorRef}>
      <button
        type="button"
        className={`mmp-btn mmp-btn-soft mmp-word-btn${open ? ' is-active' : ''}`}
        disabled={!total}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={total ? t('按输入框或当前主题筛选，导入模板或最近历史', 'Filter by draft or topic to import a template or recent history') : t('暂无可导入的模板或历史', 'No templates or history yet')}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="bookmark" size={12} />
        <span>{t('从模板导入', 'Templates & History')}</span>
        {total > 0 ? <span className="mmp-lib-badge">{total}</span> : null}
      </button>
      {open ? (
        <LibraryPopover
          anchorRef={anchorRef}
          doc={doc}
          draft={draft}
          libraryProps={libraryProps}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  )
}

function LibraryPopover({ anchorRef, doc, draft, libraryProps, onClose }) {
  const t = useT()
  useDismissableLayer({ open: true, refs: anchorRef, onClose })

  return (
    <div className="mmp-lib-pop" role="dialog" aria-label={t('导入历史或模板', 'Import history or template')} data-mmp-overlay="true">
      <LibrarySearchPanel
        autoFocus
        doc={doc}
        draft={draft}
        history={libraryProps.history || []}
        templates={libraryProps.templates || []}
        onLoadHistory={item => { libraryProps.onLoadHistory?.(item); onClose() }}
        onPinHistory={item => libraryProps.onPinHistory?.(item)}
        onRemoveHistory={item => libraryProps.onRemoveHistory?.(item)}
        onApplyTemplate={tpl => { libraryProps.onApplyTemplate?.(tpl); onClose() }}
      />
    </div>
  )
}

/**
 * Shared searchable library picker body (search box, auto-filter bar, and
 * history/template list). Reused by both the "从模板导入" popover and the
 * Background "结合模板" picker.
 */
export function LibrarySearchPanel({
  doc, draft, history = [], templates = [],
  autoFocus = false, autoFilter = true,
  onLoadHistory, onPinHistory, onRemoveHistory, onApplyTemplate,
  defaultTab, searchPlaceholder, searchAriaLabel, emptyText,
  templateActionLabel, templateTitle,
}) {
  const t = useT()
  const [search, setSearch] = useState('')
  const [showAll, setShowAll] = useState(false)
  const inputRef = useRef(null)
  const autoTerms = useMemo(
    () => autoFilter ? deriveLibraryTerms(doc?.title, draft) : [],
    [autoFilter, doc?.title, draft],
  )

  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true })
  }, [autoFocus])

  const hasManual = search.trim() !== ''
  const autoActive = !hasManual && !showAll && autoTerms.length > 0
  const matchedHist = autoActive ? filterLibraryItems(history, autoTerms, 'history') : history
  const matchedTpl = autoActive ? filterLibraryItems(templates, autoTerms, 'templates') : templates
  const autoHit = autoActive && (matchedHist.length > 0 || matchedTpl.length > 0)
  const filteredHistory = hasManual
    ? filterLibraryItems(history, search, 'history')
    : autoHit ? matchedHist : history
  const filteredTemplates = hasManual
    ? filterLibraryItems(templates, search, 'templates')
    : autoHit ? matchedTpl : templates

  return (
    <>
      <div className="mmp-lib-search">
        <input
          ref={inputRef}
          className="mmp-input mmp-lib-search-input"
          value={search}
          placeholder={searchPlaceholder || t('搜索历史或模板…', 'Search history or templates…')}
          aria-label={searchAriaLabel || t('筛选历史或模板', 'Filter history or templates')}
          onChange={event => setSearch(event.target.value)}
        />
        {search ? (
          <button type="button" className="mmp-x" title={t('清空搜索', 'Clear search')} aria-label={t('清空搜索', 'Clear search')} onClick={() => setSearch('')}>×</button>
        ) : null}
      </div>
      {autoHit ? (
        <div className="mmp-lib-filter-bar">
          <span className="mmp-muted">{t(`已筛选 ${filteredHistory.length + filteredTemplates.length} 条`, `Filtered ${filteredHistory.length + filteredTemplates.length} matches`)}</span>
          <button type="button" className="mmp-link" onClick={() => setShowAll(true)}>{t('显示全部', 'Show all')}</button>
        </div>
      ) : null}
      <QuickLibrary
        history={filteredHistory}
        templates={filteredTemplates}
        defaultTab={defaultTab ?? (filteredTemplates.length > 0 ? 'templates' : 'history')}
        emptyText={hasManual ? t(`没有找到「${search.trim()}」`, `No results for "${search.trim()}"`) : emptyText}
        onLoadHistory={onLoadHistory}
        onPinHistory={onPinHistory}
        onRemoveHistory={onRemoveHistory}
        onApplyTemplate={onApplyTemplate}
        templateActionLabel={templateActionLabel}
        templateTitle={templateTitle}
      />
    </>
  )
}

export function QuickLibrary({ history, templates, defaultTab, onLoadHistory, onPinHistory, onRemoveHistory, onApplyTemplate, emptyText, templateActionLabel, templateTitle }) {
  const locale = useLocale()
  const t = useT()
  const hasHistory = history.length > 0
  const hasTemplates = templates.length > 0
  const [tab, setTab] = useState(() => defaultTab ?? (hasHistory ? 'history' : 'templates'))
  const [expanded, setExpanded] = useState(false)
  if (!hasHistory && !hasTemplates) {
    return emptyText ? <div className="mmp-muted mmp-lib-empty">{emptyText}</div> : null
  }
  const activeTab = (tab === 'history' && hasHistory) || !hasTemplates ? (hasHistory ? 'history' : 'templates') : 'templates'
  const items = activeTab === 'history' ? history : templates
  const visible = expanded ? items : items.slice(0, POPOVER_LIMIT)

  return (
    <div className="mmp-lib">
      <div className="mmp-lib-head">
        {hasHistory && hasTemplates ? (
          <div
            className="mmp-seg mmp-seg-sm"
            role="tablist"
            onKeyDown={event => rovingKeyDown(event, '[role="tab"]:not(:disabled)', { orientation: 'horizontal', activateOnFocus: true })}
          >
            <button type="button" role="tab" aria-selected={activeTab === 'history'} className={activeTab === 'history' ? 'is-active' : ''} onClick={() => { setTab('history'); setExpanded(false) }}>
              {t('最近历史', 'Recent')} <span className="mmp-lib-count">{history.length}</span>
            </button>
            <button type="button" role="tab" aria-selected={activeTab === 'templates'} className={activeTab === 'templates' ? 'is-active' : ''} onClick={() => { setTab('templates'); setExpanded(false) }}>
              {t('模板', 'Templates')} <span className="mmp-lib-count">{templates.length}</span>
            </button>
          </div>
        ) : (
          <span className="mmp-lib-heading">{activeTab === 'history' ? t(`最近历史 (${history.length})`, `Recent (${history.length})`) : t(`模板 (${templates.length})`, `Templates (${templates.length})`)}</span>
        )}
        <span className="mmp-grow" />
      </div>
      <div className="mmp-lib-list">
        {activeTab === 'history' ? visible.map(item => (
          <div key={item.id} className="mmp-lib-row">
            <button type="button" className="mmp-lib-main" title={item.prompt ? item.prompt.slice(0, 260) : item.title} onClick={() => onLoadHistory(item)}>
              <span className="mmp-lib-title">{item.title}</span>
              <span className="mmp-lib-meta">{[describeHistory(item, t), formatRelativeTime(item.savedAt)].filter(Boolean).join(' · ')}</span>
            </button>
            <div className="mmp-lib-ops">
              <button type="button" className="mmp-lib-act" title={t('保存为模板（仅保留结构与引导问句）', 'Save as template (structure & questions only)')} onClick={() => onPinHistory(item)}>{t('存为模板', 'Save tpl')}</button>
              <button type="button" className="mmp-x" title={t('删除这条历史记录', 'Delete history entry')} aria-label={t(`删除历史记录「${item.title}」`, `Delete history "${item.title}"`)} onClick={() => onRemoveHistory(item)}>×</button>
            </div>
          </div>
        )) : visible.map(tpl => (
          <div key={tpl.id} className="mmp-lib-row">
            <button type="button" className="mmp-lib-main" title={templateTitle ? templateTitle(tpl) : t(`套用模板「${tpl.title}」`, `Apply template "${tpl.title}"`)} onClick={() => onApplyTemplate(tpl)}>
              <span className="mmp-lib-title">{tpl.title}</span>
              <span className="mmp-lib-meta">{describeTemplate(tpl, locale)}</span>
            </button>
            <div className="mmp-lib-ops">
              <button type="button" className="mmp-lib-act" onClick={() => onApplyTemplate(tpl)}>{templateActionLabel || t('使用', 'Use')}</button>
            </div>
          </div>
        ))}
      </div>
      {items.length > POPOVER_LIMIT ? (
        <button type="button" className="mmp-link mmp-lib-more" onClick={() => setExpanded(v => !v)}>
          {expanded ? t('收起', 'Show less') : t(`查看全部 ${items.length} 条`, `Show all ${items.length}`)}
        </button>
      ) : null}
    </div>
  )
}
