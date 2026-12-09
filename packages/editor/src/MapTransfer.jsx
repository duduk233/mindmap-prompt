/**
 * Mind-map outline import/export popover: Markdown highlighted first,
 * secondary formats (Tab / SimpleMindMap) tucked in a collapsible section.
 */
import { h, useEffect, useRef, useState } from './react.js'
import { MAX_OUTLINE_SIZE, mapOutlineMarkdown, mapOutlineSimpleMindMap, mapOutlineTabs } from '@mindmap-prompt/core/map-exchange.js'
import { copyWithFlash } from './clipboard.js'
import { Btn } from './common.jsx'
import { useDismissableLayer } from './uiPrimitives.js'

export function MapTransfer({ doc, branch, onImport, onClose, copyText, flash }) {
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
      flash('导图文件过大（上限 256 KB）', 'error')
      return
    }
    try {
      const source = await file.text()
      if (pendingFile.current === file) apply(source, branch?.id ?? null, 'markdown')
    } catch {
      if (pendingFile.current === file) flash('无法读取 Markdown 文件', 'error')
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
    link.download = `${title || '思维导图'}.md`
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    onClose()
  }

  const empty = !doc.nodes.length && !doc.title.trim()
  return (
    <section ref={popRef} className="mmp-transfer-pop" role="dialog" aria-label="导图导入与导出" data-mmp-overlay="true" onClick={e => e.stopPropagation()}>
      <div className="mmp-transfer-section">
        <div className="mmp-transfer-head">
          <b>导入</b>
          <span className="mmp-muted">{branch ? `追加到「${branch.label || '未命名'}」` : '追加到画布'}</span>
        </div>
        <textarea
          className="mmp-textarea mmp-transfer-input"
          autoFocus
          rows={3}
          value={text}
          aria-label="待导入的大纲"
          placeholder="粘贴 Markdown、Xmind 大纲、飞书 / Notion 列表或思绪节点"
          onChange={event => setText(event.target.value)}
        />
        <div className="mmp-transfer-actions">
          <Btn label="导入粘贴内容" kind="primary" disabled={!text.trim()} onClick={() => apply(text, branch?.id ?? null)} />
          <Btn label="导入 .md 文件" kind="soft" onClick={() => fileInput.current?.click()} />
          <input type="file" ref={fileInput} accept=".md,.markdown,text/markdown" onChange={readFile} hidden />
        </div>
      </div>
      <div className="mmp-transfer-section mmp-transfer-export">
        <div className="mmp-transfer-head">
          <b>导出 Markdown</b>
          <span className="mmp-muted">{branch ? `仅导出「${branch.label || '未命名'}」分支` : '整张导图'}</span>
        </div>
        <div className="mmp-transfer-actions">
          <Btn icon="copy" label="复制 Markdown" kind="soft" title="Markdown 大纲，Xmind 粘贴后会自动转成主题树" disabled={empty} onClick={() => copy(mapOutlineMarkdown, '已复制 Markdown 大纲，可直接粘贴成树')} />
          <Btn label="下载 .md" kind="soft" disabled={empty} onClick={download} />
        </div>
        <details className="mmp-transfer-more">
          <summary>更多格式</summary>
          <div className="mmp-transfer-actions">
            <Btn icon="copy" label="复制 Tab 大纲" kind="soft" title="Tab 缩进纯文本，适合幕布 / MindNode 等支持缩进大纲的工具" disabled={empty} onClick={() => copy(mapOutlineTabs, '已复制 Tab 缩进大纲，可直接粘贴成树')} />
            <Btn icon="copy" label="复制思绪节点" kind="soft" disabled={empty} onClick={() => copy(mapOutlineSimpleMindMap, '已复制思绪节点，可粘贴到思绪画布')} />
          </div>
        </details>
      </div>
    </section>
  )
}
