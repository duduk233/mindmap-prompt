/**
 * Mind-map outline import/export popover: Markdown highlighted first,
 * secondary formats (Tab / SimpleMindMap) tucked in a collapsible section.
 */
import { h, useEffect, useRef, useState } from './react.js'
import { MAX_OUTLINE_SIZE, mapOutlineMarkdown, mapOutlineSimpleMindMap, mapOutlineTabs } from '@mindmap-prompt/core/map-exchange.js'
import { copyWithFlash } from './clipboard.js'
import { Btn } from './common.jsx'
import { useT } from './i18n.js'
import { useDismissableLayer } from './uiPrimitives.js'

export function MapTransfer({ doc, branch, onImport, onClose, copyText, flash }) {
  const t = useT()
  const [text, setText] = useState('')
  const popRef = useRef(null)
  const fileInput = useRef(null)
  const pendingFile = useRef(null)

  useEffect(() => () => { pendingFile.current = null }, [])

  useDismissableLayer({
    open: true,
    refs: { get current() { return popRef.current?.closest('.mmp-transfer-anchor') ?? popRef.current } },
    onClose,
  })

  const apply = (source, parentId, format) => {
    if (onImport(source, parentId, format)) onClose()
  }

  const readFile = async event => {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    pendingFile.current = file
    if (file.size > MAX_OUTLINE_SIZE) {
      flash(t('导图文件过大（上限 256 KB）', 'Outline file is too large (256 KB limit)'), 'error')
      return
    }
    try {
      const source = await file.text()
      if (pendingFile.current === file) apply(source, branch?.id ?? null, 'markdown')
    } catch {
      if (pendingFile.current === file) flash(t('无法读取 Markdown 文件', 'Could not read Markdown file'), 'error')
    }
  }

  const copy = async (format, message) => {
    if (await copyWithFlash(() => copyText(format(doc, branch)), message, flash)) {
      onClose()
    }
  }

  const download = () => {
    const title = doc.title.trim().replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 100).replace(/[. ]+$/, '')
    const url = URL.createObjectURL(new Blob([mapOutlineMarkdown(doc)], { type: 'text/markdown;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${title || t('思维导图', 'mindmap')}.md`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    onClose()
  }

  const empty = !doc.nodes.length && !doc.title.trim()
  const branchLabel = branch ? (branch.label || t('未命名', 'Untitled')) : ''
  return (
    <section ref={popRef} className="mmp-transfer-pop" role="dialog" aria-label={t('导图导入与导出', 'Import & Export Outline')} data-mmp-overlay="true" onClick={e => e.stopPropagation()}>
      <div className="mmp-transfer-section">
        <div className="mmp-transfer-head">
          <b>{t('导入', 'Import')}</b>
          <span className="mmp-muted">{branch ? t(`追加到「${branchLabel}」`, `Append to "${branchLabel}"`) : t('追加到画布', 'Append to canvas')}</span>
        </div>
        <textarea
          className="mmp-textarea mmp-transfer-input"
          autoFocus
          rows={3}
          value={text}
          aria-label={t('待导入的大纲', 'Outline to import')}
          placeholder={t('粘贴 Markdown、Xmind 大纲、飞书 / Notion 列表或思绪节点', 'Paste Markdown, XMind outline, Notion/Lark list, or SimpleMindMap JSON')}
          onChange={event => setText(event.target.value)}
        />
        <div className="mmp-transfer-actions">
          <Btn label={t('导入粘贴内容', 'Import pasted')} kind="primary" disabled={!text.trim()} onClick={() => apply(text, branch?.id ?? null)} />
          <Btn label={t('导入 .md 文件', 'Import .md file')} kind="soft" onClick={() => fileInput.current?.click()} />
          <input type="file" ref={fileInput} accept=".md,.markdown,text/markdown" onChange={readFile} hidden />
        </div>
      </div>
      <div className="mmp-transfer-section mmp-transfer-export">
        <div className="mmp-transfer-head">
          <b>{t('导出 Markdown', 'Export Markdown')}</b>
          <span className="mmp-muted">{branch ? t(`仅导出「${branchLabel}」分支`, `Branch "${branchLabel}" only`) : t('整张导图', 'Entire map')}</span>
        </div>
        <div className="mmp-transfer-actions">
          <Btn icon="copy" label={t('复制 Markdown', 'Copy Markdown')} kind="soft" title={t('Markdown 大纲，Xmind 粘贴后会自动转成主题树', 'Markdown outline; pastes into XMind as a topic tree')} disabled={empty} onClick={() => copy(mapOutlineMarkdown, t('已复制 Markdown 大纲，可直接粘贴成树', 'Copied Markdown outline'))} />
          <Btn label={t('下载 .md', 'Download .md')} kind="soft" disabled={empty} onClick={download} />
        </div>
        <details className="mmp-transfer-more">
          <summary>{t('更多格式', 'More formats')}</summary>
          <div className="mmp-transfer-actions">
            <Btn icon="copy" label={t('复制 Tab 大纲', 'Copy Tab outline')} kind="soft" title={t('Tab 缩进纯文本，适合幕布 / MindNode 等支持缩进大纲的工具', 'Tab-indented plain text for MindNode, XMind, and outliners')} disabled={empty} onClick={() => copy(mapOutlineTabs, t('已复制 Tab 缩进大纲，可直接粘贴成树', 'Copied tab-indented outline'))} />
            <Btn icon="copy" label={t('复制思绪节点', 'Copy SimpleMindMap')} kind="soft" disabled={empty} onClick={() => copy(mapOutlineSimpleMindMap, t('已复制思绪节点，可粘贴到思绪画布', 'Copied SimpleMindMap nodes'))} />
          </div>
        </details>
      </div>
    </section>
  )
}
