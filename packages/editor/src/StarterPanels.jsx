/**
 * Onboarding starter panels (`Starter`, `TableHero`) and draft word-selection
 * popover (`DraftSelectTrigger`).
 */
import { segmentWords } from '@mindmap-prompt/core/draft.js'
import { matrixRangeToHtml, matrixRangeToTsv } from '@mindmap-prompt/core/matrix-exchange.js'
import { copyRichText, copyWithFlash } from './clipboard.js'
import { Btn, ConfirmButton, Icon, InlineEdit } from './common.jsx'
import { useT } from './i18n.js'
import {
  LibraryTrigger, QuickLibrary, deriveLibraryTerms,
  filterLibraryItems, formatRelativeTime,
} from './LibraryPicker.jsx'
import { h, Fragment, useEffect, useMemo, useRef, useState } from './react.js'
import { isComposingEvent, useDismissableLayer } from './uiPrimitives.js'

export { LibraryTrigger, QuickLibrary, deriveLibraryTerms, filterLibraryItems, formatRelativeTime }

/** Segmented words extracted from the composer draft. */
function DraftWordChips({ words, keyword, onSelect }) {
  const [expanded, setExpanded] = useState(false)
  if (!words.length) return null
  const visible = expanded ? words : words.slice(0, 6)
  return (
    <div className="mmp-chips mmp-word-chips">
      {visible.map(word => (
        <span key={word} className={`mmp-chip${word === keyword ? ' is-on' : ''}`}>
          <button type="button" className="mmp-chip-text" onClick={() => onSelect(word === keyword ? '' : word)}>{word}</button>
        </span>
      ))}
      {!expanded && words.length > 6 ? (
        <button type="button" className="mmp-link mmp-word-more" onClick={() => setExpanded(true)}>+{words.length - 6}</button>
      ) : null}
    </div>
  )
}

/** Append a newly highlighted draft segment directly into the editable topic text. */
export function appendDraftSegment(current, segment) {
  const add = String(segment || '').replace(/\s+/g, ' ').trim()
  if (!add) return String(current || '')
  return `${String(current || '')}${add}`
}

/** Button + popover with read-only source draft above and editable topic input below. */
export function DraftSelectTrigger({ draft, keyword, onSelect }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const anchorRef = useRef(null)
  const text = String(draft || '').trim()

  return (
    <div className="mmp-lib-anchor" ref={anchorRef}>
      <button
        type="button"
        className={`mmp-btn mmp-btn-soft mmp-word-btn${open ? ' is-active' : ''}`}
        disabled={!text}
        aria-expanded={open}
        aria-haspopup="dialog"
        title={text ? t('打开输入框原文，划选文字填入主题（支持多段选取与编辑）', 'Open composer draft and highlight text to set the topic') : t('输入框为空，输入内容后可选取', 'Composer is empty')}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="edit" size={12} />
        <span>{t('从输入框选词', 'Pick from draft')}</span>
      </button>
      {open && text ? (
        <DraftSelectPopover
          anchorRef={anchorRef}
          text={text}
          keyword={keyword}
          onSelect={onSelect}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  )
}

function DraftSelectPopover({ anchorRef, text, keyword, onSelect, onClose }) {
  const t = useT()
  const sourceRef = useRef(null)
  const targetRef = useRef(null)
  const draggingRef = useRef(false)
  const [value, setValue] = useState(() => String(keyword || '').trim())

  useDismissableLayer({ open: true, refs: anchorRef, onClose })

  useEffect(() => {
    targetRef.current?.focus({ preventScroll: true })
    const onMouseUp = () => {
      if (!draggingRef.current) return
      draggingRef.current = false
      const el = sourceRef.current
      if (!el) return
      const selected = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0).trim()
      if (selected) setValue(prev => appendDraftSegment(prev, selected))
    }
    document.addEventListener('mouseup', onMouseUp, true)
    return () => document.removeEventListener('mouseup', onMouseUp, true)
  }, [])

  const apply = () => {
    const trimmed = value.trim()
    if (!trimmed) return
    onSelect(trimmed)
    onClose()
  }

  const onEnterApply = event => {
    if (event.key === 'Enter' && !event.shiftKey && !isComposingEvent(event)) {
      event.preventDefault()
      event.stopPropagation()
      if (value.trim()) apply()
    }
  }

  return (
    <div className="mmp-lib-pop mmp-draft-pop" role="dialog" aria-label={t('从输入框选词', 'Pick from draft')} data-mmp-overlay="true">
      <div className="mmp-draft-select-head">
        <span className="mmp-lib-heading">{t('输入框文本', 'Composer draft')}</span>
        <button type="button" className="mmp-x" title={t('关闭', 'Close')} aria-label={t('关闭', 'Close')} onClick={onClose}>×</button>
      </div>
      <textarea
        id="mmp-draft-source"
        ref={sourceRef}
        readOnly
        aria-label={t('输入框原文', 'Composer draft text')}
        className="mmp-textarea mmp-draft-select-area"
        value={text}
        rows={Math.min(6, Math.max(3, text.split('\n').length + 1))}
        onMouseDown={() => { draggingRef.current = true }}
        onKeyDown={onEnterApply}
      />
      <label className="mmp-draft-label" htmlFor="mmp-draft-target">{t('主题', 'Topic')}</label>
      <textarea
        id="mmp-draft-target"
        ref={targetRef}
        aria-label={t('主题内容', 'Topic text')}
        className="mmp-textarea mmp-draft-edit-area"
        value={value}
        rows={2}
        placeholder={t('从上方划词填入，或直接输入', 'Highlight text above or type directly')}
        onChange={event => setValue(event.target.value)}
        onKeyDown={onEnterApply}
      />
      <div className="mmp-draft-select-foot">
        {value ? (
          <button
            type="button"
            className="mmp-link mmp-word-more"
            onClick={() => { setValue(''); targetRef.current?.focus() }}
          >{t('清空', 'Clear')}</button>
        ) : <span />}
        <button
          type="button"
          className="mmp-btn mmp-btn-primary mmp-word-btn"
          disabled={!value.trim()}
          onClick={apply}
        >
          <span>{t('设为主题', 'Set topic')}</span>
          <kbd className="mmp-kbd mmp-btn-kbd">↩</kbd>
        </button>
      </div>
    </div>
  )
}

function StarterToolsBar({ doc, draft, keyword, onSelectWord, libraryProps, extra }) {
  return (
    <div className="mmp-starter-bar">
      <DraftSelectTrigger draft={draft} keyword={keyword} onSelect={onSelectWord} />
      {libraryProps ? (
        <Fragment>
          <span className="mmp-starter-sep" aria-hidden="true" />
          <LibraryTrigger doc={doc} draft={draft} libraryProps={libraryProps} />
        </Fragment>
      ) : null}
      {extra}
    </div>
  )
}

export function Starter({ doc, draft, update, onExpand, libraryProps }) {
  const t = useT()
  const words = useMemo(() => segmentWords(draft || ''), [draft])
  const keyword = doc.title.trim()
  const selectWord = word => update(d => ({ ...d, title: word }), 'title')

  return (
    <div className="mmp-starter">
      <div className="mmp-starter-head">
        <Btn
          icon="spark"
          label={keyword ? t(`AI 展开「${keyword}」`, `Expand "${keyword}" with AI`) : t('AI 展开', 'AI Expand')}
          kind="primary"
          className="mmp-btn-lg"
          kbd="⌘↩"
          disabled={!keyword}
          title={keyword ? t(`让 AI 围绕「${keyword}」展开维度`, `Let AI expand dimensions for "${keyword}"`) : t('先在左侧输入关键词，或点下方分词填入', 'Enter a topic on the left or click a word chip below')}
          onClick={onExpand}
        />
        <div className="mmp-starter-hints">
          <span><kbd className="mmp-kbd">Tab</kbd>{` ${t('加节点', 'Add node')}`}</span>
          <span><kbd className="mmp-kbd">⌘V</kbd>{` ${t('粘贴', 'Paste')}`}</span>
        </div>
      </div>
      <DraftWordChips words={words} keyword={keyword} onSelect={selectWord} />
      <StarterToolsBar doc={doc} draft={draft} keyword={keyword} onSelectWord={selectWord} libraryProps={libraryProps} />
    </div>
  )
}

function TableRootPill({ value, placeholder, compact, onChange, onExpand, canRun }) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const trimmed = value.trim()

  if (editing) {
    return (
      <div className={`mmp-topic is-root mmp-table-root is-editing${compact ? ' is-compact' : ''}`}>
        <InlineEdit
          value={value}
          placeholder={placeholder}
          ariaLabel={t('表格主题', 'Table topic')}
          onFinish={(next, _refocus, modEnter) => {
            if (next !== undefined) onChange(next)
            setEditing(false)
            if (modEnter && ((next ?? trimmed) || canRun)) setTimeout(() => onExpand?.(), 0)
          }}
        />
      </div>
    )
  }

  return (
    <button
      type="button"
      className={`mmp-topic is-root mmp-table-root${trimmed ? '' : ' is-placeholder'}${compact ? ' is-compact' : ''}`}
      title={compact ? t('点击编辑表格主题', 'Click to edit table topic') : t('点击输入表格主题', 'Click to enter table topic')}
      onClick={() => setEditing(true)}
    >
      <span className="mmp-topic-line">
        <span className="mmp-topic-label">{trimmed || placeholder}</span>
      </span>
    </button>
  )
}

export function TableHero({
  doc, draft, started, filledCount, busy, wantColumns, onWantColumns,
  ctl, mctl, onExpand, copyText, flash, libraryProps,
}) {
  const t = useT()
  const [showCols, setShowCols] = useState(false)
  const words = useMemo(() => segmentWords(draft || ''), [draft])
  const keyword = doc.title.trim()
  const hasSeed = !!keyword
  const showColumnsRow = !started && (showCols || !!wantColumns.trim())

  const copyTable = () => {
    if (!doc.matrix) return
    return copyWithFlash(
      () => copyRichText(matrixRangeToTsv(doc.matrix), matrixRangeToHtml(doc.matrix), copyText),
      t('已复制整张表格（可粘贴到 Numbers / Excel / 飞书）', 'Copied entire table (paste into Excel / Numbers / Markdown)'),
      flash,
    )
  }

  if (started) {
    return (
      <div className="mmp-table-bar">
        <TableRootPill
          value={doc.title}
          placeholder={t('未命名表格', 'Untitled table')}
          compact
          onChange={title => ctl.setTitle(title)}
        />
        <span className="mmp-grow" />
        <Btn icon="copy" label={t('复制表格', 'Copy table')} kind="soft" title={t('复制整张表格（兼容 Numbers / Excel / 飞书）', 'Copy entire table (Excel / Numbers / Lark compatible)')} onClick={copyTable} />
        {busy ? (
          <Btn label={t('生成中…', 'Generating…')} kind="primary" loading disabled />
        ) : (
          <ConfirmButton
            icon="spark"
            label={t('重新生成表格', 'Regenerate table')}
            confirmLabel={t(`确认替换（已填 ${filledCount} 格）`, `Replace (${filledCount} filled)?`)}
            kind="soft"
            disabled={!hasSeed}
            needsConfirm={filledCount > 0}
            title={t('按当前主题重新生成整张表（会替换当前内容，可撤销）', 'Regenerate the entire table for this topic (replaces current content, undoable)')}
            onConfirm={onExpand}
          />
        )}
      </div>
    )
  }

  return (
    <div
      className="mmp-table-empty-hero"
      onKeyDown={event => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && hasSeed && !busy) {
          event.preventDefault()
          onExpand()
        }
      }}
    >
      <TableRootPill
        value={doc.title}
        placeholder={t('输入表格主题', 'Enter table topic')}
        onChange={title => ctl.setTitle(title)}
        onExpand={onExpand}
        canRun={hasSeed}
      />
      <div className="mmp-starter mmp-table-starter">
        <div className="mmp-starter-head">
          {busy ? (
            <Btn label={t('生成中…', 'Generating…')} kind="primary" className="mmp-btn-lg" loading disabled />
          ) : (
            <Btn
              icon="spark"
              label={keyword ? t(`AI 生成「${keyword}」表格`, `Generate "${keyword}" table`) : t('AI 生成表格', 'AI Generate Table')}
              kind="primary"
              className="mmp-btn-lg"
              kbd="⌘↩"
              disabled={!hasSeed}
              title={hasSeed ? t(`围绕「${keyword}」生成多维度表格`, `Generate a matrix table for "${keyword}"`) : t('先在左侧输入表格主题，或点下方分词填入', 'Enter a table topic on the left or click a word chip below')}
              onClick={onExpand}
            />
          )}
        </div>
        <DraftWordChips words={words} keyword={keyword} onSelect={word => ctl.setTitle(word)} />
        <StarterToolsBar
          doc={doc}
          draft={draft}
          keyword={keyword}
          onSelectWord={word => ctl.setTitle(word)}
          libraryProps={libraryProps}
          extra={
            <Fragment>
              <span className="mmp-starter-sep" aria-hidden="true" />
              <Btn icon="plus" label={t('新建空表', 'Blank table')} kind="soft" className="mmp-word-btn" onClick={mctl.createEmpty} />
              {!showColumnsRow ? (
                <Btn label={t('指定列', 'Specify columns')} kind="soft" className="mmp-word-btn" title={t('可选：提前指定希望表格包含哪些列', 'Optional: specify columns to include')} onClick={() => setShowCols(true)} />
              ) : null}
            </Fragment>
          }
        />
        {showColumnsRow ? (
          <div className="mmp-table-cols-row">
            <label className="mmp-keyword-label" htmlFor="mmp-columns-input">{t('想要的列', 'Columns')}</label>
            <input
              id="mmp-columns-input"
              className="mmp-input mmp-keyword-input"
              value={wantColumns}
              placeholder={t('如：动效、音效、文案', 'e.g. motion, audio, copy')}
              onChange={event => onWantColumns(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !isComposingEvent(event) && hasSeed && !busy) onExpand() }}
            />
            <button
              type="button"
              className="mmp-x"
              title={t('收起并清空', 'Collapse and clear')}
              aria-label={t('收起想要的列', 'Hide columns input')}
              onClick={() => { onWantColumns(''); setShowCols(false) }}
            >×</button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
