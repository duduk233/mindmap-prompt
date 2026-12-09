/**
 * Onboarding starter panels (`Starter`, `TableHero`) and draft word-selection
 * popover (`DraftSelectTrigger`).
 */
import { segmentWords } from '@mindmap-prompt/core/draft.js'
import { matrixRangeToHtml, matrixRangeToTsv } from '@mindmap-prompt/core/matrix-exchange.js'
import { copyRichText, copyWithFlash } from './clipboard.js'
import { Btn, ConfirmButton, Icon, InlineEdit } from './common.jsx'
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
        title={text ? '打开输入框原文，划选文字填入主题（支持多段选取与编辑）' : '输入框为空，输入内容后可选取'}
        onClick={() => setOpen(v => !v)}
      >
        <Icon name="edit" size={12} />
        <span>从输入框选词</span>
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
    <div className="mmp-lib-pop mmp-draft-pop" role="dialog" aria-label="从输入框选词" data-mmp-overlay="true">
      <div className="mmp-draft-select-head">
        <span className="mmp-lib-heading">输入框文本</span>
        <button type="button" className="mmp-x" title="关闭" aria-label="关闭" onClick={onClose}>×</button>
      </div>
      <textarea
        id="mmp-draft-source"
        ref={sourceRef}
        readOnly
        aria-label="输入框原文"
        className="mmp-textarea mmp-draft-select-area"
        value={text}
        rows={Math.min(6, Math.max(3, text.split('\n').length + 1))}
        onMouseDown={() => { draggingRef.current = true }}
        onKeyDown={onEnterApply}
      />
      <label className="mmp-draft-label" htmlFor="mmp-draft-target">主题</label>
      <textarea
        id="mmp-draft-target"
        ref={targetRef}
        aria-label="主题内容"
        className="mmp-textarea mmp-draft-edit-area"
        value={value}
        rows={2}
        placeholder="从上方划词填入，或直接输入"
        onChange={event => setValue(event.target.value)}
        onKeyDown={onEnterApply}
      />
      <div className="mmp-draft-select-foot">
        {value ? (
          <button
            type="button"
            className="mmp-link mmp-word-more"
            onClick={() => { setValue(''); targetRef.current?.focus() }}
          >清空</button>
        ) : <span />}
        <button
          type="button"
          className="mmp-btn mmp-btn-primary mmp-word-btn"
          disabled={!value.trim()}
          onClick={apply}
        >
          <span>设为主题</span>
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
  const words = useMemo(() => segmentWords(draft || ''), [draft])
  const keyword = doc.title.trim()
  const selectWord = word => update(d => ({ ...d, title: word }), 'title')

  return (
    <div className="mmp-starter">
      <div className="mmp-starter-head">
        <Btn
          icon="spark"
          label={keyword ? `AI 展开「${keyword}」` : 'AI 展开'}
          kind="primary"
          className="mmp-btn-lg"
          kbd="⌘↩"
          disabled={!keyword}
          title={keyword ? `让 AI 围绕「${keyword}」展开维度` : '先在左侧输入关键词，或点下方分词填入'}
          onClick={onExpand}
        />
        <div className="mmp-starter-hints">
          <span><kbd className="mmp-kbd">Tab</kbd> 加节点</span>
          <span><kbd className="mmp-kbd">⌘V</kbd> 粘贴</span>
        </div>
      </div>
      <DraftWordChips words={words} keyword={keyword} onSelect={selectWord} />
      <StarterToolsBar doc={doc} draft={draft} keyword={keyword} onSelectWord={selectWord} libraryProps={libraryProps} />
    </div>
  )
}

function TableRootPill({ value, placeholder, compact, onChange, onExpand, canRun }) {
  const [editing, setEditing] = useState(false)
  const trimmed = value.trim()

  if (editing) {
    return (
      <div className={`mmp-topic is-root mmp-table-root is-editing${compact ? ' is-compact' : ''}`}>
        <InlineEdit
          value={value}
          placeholder={placeholder}
          ariaLabel="表格主题"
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
      title={compact ? '点击编辑表格主题' : '点击输入表格主题'}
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
  const [showCols, setShowCols] = useState(false)
  const words = useMemo(() => segmentWords(draft || ''), [draft])
  const keyword = doc.title.trim()
  const hasSeed = !!keyword
  const showColumnsRow = !started && (showCols || !!wantColumns.trim())

  const copyTable = () => {
    if (!doc.matrix) return
    return copyWithFlash(
      () => copyRichText(matrixRangeToTsv(doc.matrix), matrixRangeToHtml(doc.matrix), copyText),
      '已复制整张表格（可粘贴到 Numbers / Excel / 飞书）',
      flash,
    )
  }

  if (started) {
    return (
      <div className="mmp-table-bar">
        <TableRootPill
          value={doc.title}
          placeholder="未命名表格"
          compact
          onChange={title => ctl.setTitle(title)}
        />
        <span className="mmp-grow" />
        <Btn icon="copy" label="复制表格" kind="soft" title="复制整张表格（兼容 Numbers / Excel / 飞书）" onClick={copyTable} />
        {busy ? (
          <Btn label="生成中…" kind="primary" loading disabled />
        ) : (
          <ConfirmButton
            icon="spark"
            label="重新生成表格"
            confirmLabel={`确认替换（已填 ${filledCount} 格）`}
            kind="soft"
            disabled={!hasSeed}
            needsConfirm={filledCount > 0}
            title="按当前主题重新生成整张表（会替换当前内容，可撤销）"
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
        placeholder="输入表格主题"
        onChange={title => ctl.setTitle(title)}
        onExpand={onExpand}
        canRun={hasSeed}
      />
      <div className="mmp-starter mmp-table-starter">
        <div className="mmp-starter-head">
          {busy ? (
            <Btn label="生成中…" kind="primary" className="mmp-btn-lg" loading disabled />
          ) : (
            <Btn
              icon="spark"
              label={keyword ? `AI 生成「${keyword}」表格` : 'AI 生成表格'}
              kind="primary"
              className="mmp-btn-lg"
              kbd="⌘↩"
              disabled={!hasSeed}
              title={hasSeed ? `围绕「${keyword}」生成多维度表格` : '先在左侧输入表格主题，或点下方分词填入'}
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
              <Btn icon="plus" label="新建空表" kind="soft" className="mmp-word-btn" onClick={mctl.createEmpty} />
              {!showColumnsRow ? (
                <Btn label="指定列" kind="soft" className="mmp-word-btn" title="可选：提前指定希望表格包含哪些列" onClick={() => setShowCols(true)} />
              ) : null}
            </Fragment>
          }
        />
        {showColumnsRow ? (
          <div className="mmp-table-cols-row">
            <label className="mmp-keyword-label" htmlFor="mmp-columns-input">想要的列</label>
            <input
              id="mmp-columns-input"
              className="mmp-input mmp-keyword-input"
              value={wantColumns}
              placeholder="如：动效、音效、文案"
              onChange={event => onWantColumns(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter' && !isComposingEvent(event) && hasSeed && !busy) onExpand() }}
            />
            <button
              type="button"
              className="mmp-x"
              title="收起并清空"
              aria-label="收起想要的列"
              onClick={() => { onWantColumns(''); setShowCols(false) }}
            >×</button>
          </div>
        ) : null}
      </div>
    </div>
  )
}
