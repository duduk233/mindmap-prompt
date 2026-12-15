import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import * as React from 'react'
import * as ReactDOM from 'react-dom'
import { renderToString } from 'react-dom/server'
import { createDoc, suggestionToNode } from '@mindmap-prompt/core/model.js'

const here = dirname(fileURLToPath(import.meta.url))

const memory = new Map()
globalThis.localStorage = {
  getItem: key => memory.has(key) ? memory.get(key) : null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key),
}

const {
  bindReact, configureEditor, onSettingsChanged,
  getEntry, subscribe, setDoc, undo, redo, flushPersistence, disposePersistence,
  createThread, selectThread, deleteThread, ensureScopeThread, appendChat, patchChat, clearChat,
  computeLineDiff, diffSummary,
  applyChatEventToDoc, findNodeByLabel,
  matchesSentPrompt, buildHistoryEntry, archiveAndClear, archiveIfSent,
  htmlListToTree, htmlTableToGrid, outlineHtmlText, readTextSelection,
  looksLikeOutline, getSessionChoice, invalidateSessionChoice, effortName, lowestEffort,
  hasActiveOverlay, rovingKeyDown, isEditableTarget,
  Editor, Grid, boxesInRect, layoutMap, resolveOutputSource, formatRelativeTime,
  deriveLibraryTerms, filterLibraryItems,
  appendDraftSegment,
  Starter, DraftSelectTrigger, LibraryTrigger, QuickLibrary, LibrarySearchPanel, TableHero, AiDock, ComposeStep, CandidateBar, ContextBar, SettingsCard, SettingsPage, getLocale, setLanguage,
} = await import('./.build/editor.mjs')

bindReact(React, ReactDOM)
configureEditor({
  storagePrefix: 'test-mmp',
  request: async () => ({}),
  generate: async () => ({ count: 0 }),
})

const sample = () => createDoc({
  title: '好看',
  background: '卡牌手游',
  nodes: [
    suggestionToNode({
      label: '视觉风格',
      question: '整体风格？',
      children: [{ label: '流派', question: '参考哪种画风？', options: ['日系二次元', '像素'] }],
    }),
    { label: '色调', children: [{ label: '#FF9F1C', answer: true }] },
    { label: '动效', children: [{ label: '不要闪烁动画', answer: true }] },
  ],
  matrix: {
    rowHeader: '状态',
    columns: [{ id: 'c1', label: '动效', question: '哪个动效？' }],
    rows: [{ id: 'r1', label: '开局', cells: { c1: '淡入 200ms' }, options: { c1: ['淡入', '弹跳'] } }],
  },
})

test('Include draft only uses the current composer text, not a previous task', () => {
  const sid = 's-empty-composer'
  memory.set(`test-mmp:doc:${sid}`, JSON.stringify(createDoc({ title: '空输入', task: '上次草稿' })))
  memory.set('test-mmp:view', 'map')
  const html = renderToString(React.createElement(Editor, {
    sessionId: sid,
    context: { title: '空输入', workspace: '/app/demo', draft: '' },
    onDeliver() {},
  }))
  assert.doesNotMatch(html, /上次草稿/)
  assert.match(html, /输入框为空，没有可插入的内容/)
  assert.match(html, /<button[^>]*class="mmp-insert-btn"[^>]*disabled=""[^>]*title="输入框为空，没有可插入的内容"/)
})

test('Editor renders map, grid, and flattened compose views with ARIA and 3-way output source', () => {
  const doc = sample()
  memory.set('test-mmp:doc:s-views', JSON.stringify(doc))

  memory.set('test-mmp:view', 'map')
  const mapHtml = renderToString(React.createElement(Editor, {
    sessionId: 's-views',
    context: { title: 'B站视频', workspace: '/app/demo', draft: '把视频卡片改得更高级' },
    onDeliver() {},
  }))
  assert.match(mapHtml, /role="tree"/)
  assert.match(mapHtml, /role="treeitem"/)
  assert.match(mapHtml, /mmp-topic/)
  assert.match(mapHtml, /提示导图/)
  assert.match(mapHtml, /导图 \+ 表格/)
  assert.match(mapHtml, /会话：B站视频；项目：demo/)
  assert.match(mapHtml, /插入输入框/)
  assert.match(mapHtml, /插入会话上下文/)
  assert.match(mapHtml, /AI 对话/)
  assert.doesNotMatch(mapHtml, /is-ghost/)
  assert.ok(mapHtml.indexOf('撤销（⌘Z）') < mapHtml.indexOf('mmp-progress'))

  const freshHtml = renderToString(React.createElement(Editor, {
    sessionId: 's-fresh',
    context: { title: 'B站视频', workspace: '/app/demo', draft: '把视频卡片改得更高级' },
    onDeliver() {},
  }))
  assert.match(freshHtml, /id="mmp-context-notes"[^>]*>会话：B站视频；项目：demo<\/textarea>/)
  assert.doesNotMatch(freshHtml, /想做的事：把视频卡片改得更高级/)
  assert.match(freshHtml, /插入当前输入框内容到背景：把视频卡片改得更高级/)

  memory.set('test-mmp:view', 'grid')
  const gridHtml = renderToString(React.createElement(Editor, { sessionId: 's-views', context: {}, onDeliver() {} }))
  assert.match(gridHtml, /mmp-matrix/)
  assert.match(gridHtml, /mmp-table-root/)
  assert.match(gridHtml, /aria-label="开局 × 动效"/)
  assert.match(gridHtml, /tabindex="-1"/)

  const emptyGridHtml = renderToString(React.createElement(Grid, {
    matrix: null,
    mctl: { KEY: 'matrix', FILL_KEY: 'fill', MORE_KEY: 'more', createEmpty() {} },
    busy: new Map(),
  }))
  assert.match(emptyGridHtml, /mmp-table-ghost/)
  assert.doesNotMatch(emptyGridHtml, /对象 × 维度矩阵表/)

  memory.set('test-mmp:view', 'map')
  memory.set('test-mmp:doc:s-compose', JSON.stringify({ ...doc, step: 'compose' }))
  const composeHtml = renderToString(React.createElement(Editor, { sessionId: 's-compose', context: {}, onDeliver() {} }))
  assert.match(composeHtml, /填入输入框/)
  assert.match(composeHtml, /aria-haspopup="menu"/)
  assert.match(composeHtml, /AI 润色/)
  assert.match(composeHtml, /未填项由 AI 决定/)
  assert.match(composeHtml, /data-mmp-compose-editor/)
  assert.doesNotMatch(composeHtml, /AI 润色版/)
  assert.doesNotMatch(composeHtml, /返回修改/)

  memory.set('test-mmp:doc:s-compose-table', JSON.stringify({ ...doc, step: 'compose', outputSource: 'table' }))
  const tableComposeHtml = renderToString(React.createElement(Editor, { sessionId: 's-compose-table', context: {}, onDeliver() {} }))
  assert.match(tableComposeHtml, /淡入 200ms/)
  assert.doesNotMatch(tableComposeHtml, /未填项由 AI 决定/)

  memory.set('test-mmp:doc:s-custom-compose', JSON.stringify({ ...doc, step: 'compose', composed: '手改后的成稿', composedEdited: true }))
  const customHtml = renderToString(React.createElement(Editor, { sessionId: 's-custom-compose', context: {}, onDeliver() {} }))
  assert.match(customHtml, /手改后的成稿/)
  assert.match(customHtml, /按当前图重新生成/)

  const reviewHtml = renderToString(React.createElement(ComposeStep, {
    doc: { ...doc, step: 'compose', composed: '原稿第一行', composedEdited: true },
    brief: { task: '', background: '' },
    view: 'map',
    outputTemplate: '',
    update() {},
    busy: false,
    live: '',
    polishDraft: { base: '原稿第一行', text: '原稿第一行\n润色补充行' },
    onPolish() {},
    onAcceptPolish() {},
    onDiscardPolish() {},
    onRefinePolish() {},
    onBack() {},
    onRestart() {},
    onDeliver() {},
    copyText: async () => {},
    flash() {},
  }))
  assert.match(reviewHtml, /润色建议待确认/)
  assert.match(reviewHtml, /\+1 \/ −0 行/)
  assert.match(reviewHtml, /采用此版/)
  assert.match(reviewHtml, /继续微调/)
  assert.match(reviewHtml, /对比改动/)
  assert.match(reviewHtml, /润色补充行/)
})

test('layoutMap prevents horizontal and vertical overlaps and reports hiddenCount when collapsed', () => {
  const doc = sample()
  const { boxes, edges } = layoutMap('root', doc.nodes)
  for (const edge of edges) {
    assert.ok(edge.to.x >= edge.from.x + edge.from.w + 78)
  }
  const columns = new Map()
  for (const box of boxes) columns.set(box.x, [...(columns.get(box.x) || []), box])
  for (const list of columns.values()) {
    list.sort((a, b) => a.y - b.y)
    for (let i = 1; i < list.length; i++) {
      assert.ok(list[i].y >= list[i - 1].y + list[i - 1].h)
    }
  }
  const collapsed = layoutMap('root', [{ ...doc.nodes[0], collapsed: true }, doc.nodes[1]])
  assert.equal(collapsed.boxes.find(b => b.id === doc.nodes[0].id).hiddenCount, 1)

  const b0 = boxes[1]
  const b1 = boxes[2]
  assert.deepEqual(
    boxesInRect(boxes, { x1: b0.x + b0.w - 4, y1: b0.y + b0.h - 4, x2: b0.x - 10, y2: b0.y - 10 }),
    [b0.id],
  )
  assert.equal(boxesInRect(boxes, { x1: 9999, y1: 9999, x2: 10020, y2: 10020 }).length, 0)
  assert.ok(boxesInRect(boxes, { x1: b0.x, y1: Math.min(b0.y, b1.y), x2: Math.max(b0.x + b0.w, b1.x + b1.w), y2: Math.max(b0.y + b0.h, b1.y + b1.h) }).length >= 2)
})

test('resolveOutputSource defaults to WYSIWYG active view and honors explicit 3-way choice', () => {
  const both = sample()
  assert.equal(resolveOutputSource(both, 'map'), 'map')
  assert.equal(resolveOutputSource(both, 'grid'), 'table')
  assert.equal(resolveOutputSource({ ...both, outputSource: 'both' }, 'map'), 'both')
  assert.equal(resolveOutputSource({ ...both, outputSource: 'table' }, 'map'), 'table')
  assert.equal(resolveOutputSource({ ...both, outputSource: 'map' }, 'grid'), 'map')

  const onlyMap = createDoc({ title: 'k', nodes: [{ label: '风格' }] })
  assert.equal(resolveOutputSource(onlyMap, 'grid'), 'map')
  const onlyTable = createDoc({ title: 'k', matrix: both.matrix })
  assert.equal(resolveOutputSource(onlyTable, 'map'), 'table')
})

test('CandidateBar unifies option matching across all enabled children and merges concretize into 往下问', () => {
  const dim = createDoc({
    nodes: [{
      label: '流派',
      question: '参考哪种画风？',
      options: ['日系二次元', '像素'],
      children: [{ label: '像素' }], // hand-typed via Tab without answer: true
    }],
  }).nodes[0]
  const barHtml = renderToString(React.createElement(CandidateBar, {
    node: dim,
    ctl: { busy: new Map(), toggleAnswer() {}, ai() {}, patch() {}, toggleAiDecides() {} },
  }))
  assert.match(barHtml, /参考哪种画风？/)
  assert.match(barHtml, /aria-pressed="true"[^>]*>.*像素/)
  assert.match(barHtml, /aria-pressed="false"[^>]*>.*日系二次元/)
  assert.match(barHtml, /aria-label="输入自定义答案"/)
  assert.doesNotMatch(barHtml, /自己填写/)
  assert.doesNotMatch(barHtml, /具体化/)
})

test('QuickLibrary renders flat templates and recent history without auto-cached templates', () => {
  const html = renderToString(React.createElement(QuickLibrary, {
    history: [{ id: 'h-1', title: '桂湖公园', savedAt: Date.now(), summary: { mapAnswered: 1, mapTotal: 2, matrixRows: 0, matrixCols: 0 } }],
    templates: [{ id: 'tpl-1', title: '视觉模板', updatedAt: Date.now(), nodes: [{ label: '风格' }] }],
    onLoadHistory() {},
    onPinHistory() {},
    onRemoveHistory() {},
    onApplyTemplate() {},
  }))
  assert.match(html, /最近历史/)
  assert.match(html, /模板/)
  assert.match(html, /桂湖公园/)
  assert.equal(formatRelativeTime(Date.now()), '刚刚')

  const tplOnly = renderToString(React.createElement(QuickLibrary, {
    history: [],
    templates: [{ id: 'tpl-1', title: '视觉模板', updatedAt: Date.now(), nodes: [{ label: '风格' }, { label: '配色' }] }],
    onLoadHistory() {},
    onPinHistory() {},
    onRemoveHistory() {},
    onApplyTemplate() {},
  }))
  assert.match(tplOnly, /视觉模板/)
  assert.match(tplOnly, /导图 2 节点/)

  // Smart library filtering & clean Starter onboarding card
  const terms = deriveLibraryTerms('动画', '做一个酷炫的动画弹窗')
  assert.ok(terms.includes('动画'))
  assert.ok(terms.includes('酷炫'))
  const tpls = [
    { id: 't1', title: 'UI 动画节奏', nodes: [{ label: '缓动曲线' }] },
    { id: 't2', title: '后端接口规范', nodes: [{ label: '鉴权' }] },
  ]
  assert.deepEqual(filterLibraryItems(tpls, terms, 'templates').map(t => t.id), ['t1'])
  assert.deepEqual(filterLibraryItems(tpls, '接口', 'templates').map(t => t.id), ['t2'])

  const starterHtml = renderToString(React.createElement(Starter, {
    doc: createDoc({ title: '动画' }),
    draft: '做酷炫的动画弹窗',
    update() {},
    onExpand() {},
    libraryProps: { history: [], templates: tpls, onLoadHistory() {}, onPinHistory() {}, onRemoveHistory() {}, onApplyTemplate() {} },
  }))
  assert.match(starterHtml, /AI 展开「动画」/)
  assert.match(starterHtml, /⌘↩<\/kbd>/)
  assert.match(starterHtml, /Tab<\/kbd> 加节点/)
  assert.match(starterHtml, /⌘V<\/kbd> 粘贴/)
  assert.match(starterHtml, /酷炫/)
  assert.match(starterHtml, /弹窗/)
  assert.match(starterHtml, /从输入框选词/)
  assert.match(starterHtml, /从模板导入/)
  assert.doesNotMatch(starterHtml, /后端接口规范/)
  assert.ok(starterHtml.indexOf('AI 展开') < starterHtml.indexOf('酷炫'))
  assert.ok(starterHtml.indexOf('酷炫') < starterHtml.indexOf('从输入框选词'))
  assert.ok(starterHtml.indexOf('从输入框选词') < starterHtml.indexOf('从模板导入'))

  const emptyDraftSelect = renderToString(React.createElement(DraftSelectTrigger, {
    draft: '   ',
    keyword: '',
    onSelect() {},
  }))
  assert.match(emptyDraftSelect, /aria-haspopup="dialog"/)
  assert.match(emptyDraftSelect, /disabled=""/)

  const filledDraftSelect = renderToString(React.createElement(DraftSelectTrigger, {
    draft: '把结算页改得更高级一点',
    keyword: '结算页',
    onSelect() {},
  }))
  assert.match(filledDraftSelect, /aria-haspopup="dialog"/)
  assert.doesNotMatch(filledDraftSelect, /disabled=""/)

  assert.equal(appendDraftSegment('', '视频卡片'), '视频卡片')
  assert.equal(appendDraftSegment('视频卡片', '  高级\n视觉 '), '视频卡片高级 视觉')
  assert.equal(appendDraftSegment('视频卡片 ', '动效'), '视频卡片 动效')
  assert.equal(appendDraftSegment('视频卡片', '   '), '视频卡片')

  const ctxHtml = renderToString(React.createElement(ContextBar, {
    notes: '项目：demo',
    onNotes() {},
    task: '原始草稿内容',
    draftText: '把首页改好看',
    convo: { available: true, withContext: true, messages: 6, total: 10, chars: 1800 },
    onWithContext() {},
    onInsertDraft() {},
    onInsertFirstPrompt() {},
  }))
  assert.match(ctxHtml, /项目：demo/)
  assert.match(ctxHtml, /插入输入框/)
  assert.match(ctxHtml, /插入当前输入框内容到背景/)
  assert.match(ctxHtml, /插入会话上下文/)
  assert.match(ctxHtml, />6 条</)

  const tableHeroEmptyHtml = renderToString(React.createElement(TableHero, {
    doc: createDoc({ title: '' }),
    draft: '设计详情页',
    started: false,
    filledCount: 0,
    busy: false,
    wantColumns: '',
    onWantColumns() {},
    ctl: { setTitle() {} },
    mctl: { createEmpty() {} },
    onExpand() {},
    libraryProps: { history: [], templates: tpls, onLoadHistory() {}, onPinHistory() {}, onRemoveHistory() {}, onApplyTemplate() {} },
  }))
  assert.match(tableHeroEmptyHtml, /mmp-table-root/)
  assert.match(tableHeroEmptyHtml, /输入表格主题/)
  assert.match(tableHeroEmptyHtml, /AI 生成表格/)
  assert.match(tableHeroEmptyHtml, /从输入框选词/)
  assert.match(tableHeroEmptyHtml, /从模板导入/)
  assert.doesNotMatch(tableHeroEmptyHtml, /AI 按当前任务生成表格/)

  const tableHeroHtml = renderToString(React.createElement(TableHero, {
    doc: createDoc({ title: '详情页' }),
    draft: '设计详情页',
    started: false,
    filledCount: 0,
    busy: false,
    wantColumns: '',
    onWantColumns() {},
    ctl: { setTitle() {} },
    mctl: { createEmpty() {} },
    onExpand() {},
    libraryProps: { history: [], templates: tpls, onLoadHistory() {}, onPinHistory() {}, onRemoveHistory() {}, onApplyTemplate() {} },
  }))
  assert.match(tableHeroHtml, /AI 生成「详情页」表格/)
})

test('AiDock renders persistent idle bubble, multi-thread switcher, and compact running capsule', () => {
  const idleHtml = renderToString(React.createElement(AiDock, {
    messages: [{ id: 'm1', role: 'user', text: '继续' }],
    onSend() {},
  }))
  assert.match(idleHtml, /mmp-dock is-idle/)
  assert.match(idleHtml, /AI 对话/)
  assert.match(idleHtml, /mmp-chat-count">1/)

  const openThreadsHtml = renderToString(React.createElement(AiDock, {
    open: true,
    threads: [
      { id: 't1', title: '导图追问', scope: 'map', messages: [{ id: 'a1', role: 'user', text: '补充维度' }], updatedAt: 1 },
      { id: 't2', title: '润色微调', scope: 'compose', messages: [{ id: 'a2', role: 'assistant', text: '已生成新版', proposal: '新版提示词' }], updatedAt: 2 },
    ],
    activeThreadId: 't2',
    messages: [{ id: 'a2', role: 'assistant', text: '已生成新版', proposal: '新版提示词' }],
    onSend() {},
    onSelectThread() {},
    onCreateThread() {},
    onPreviewProposal() {},
    onApplyProposal() {},
  }))
  assert.match(openThreadsHtml, /润色微调/)
  assert.match(openThreadsHtml, /mmp-chat-thread-btn/)
  assert.match(openThreadsHtml, /预览此版/)
  assert.match(openThreadsHtml, /采用此版/)

  const html = renderToString(React.createElement(AiDock, {
    run: {
      id: 'r1',
      key: 'root',
      title: '展开「好看」',
      status: 'running',
      route: { model: 'gpt-4o-mini', source: 'picked' },
      reasoning: 'thinking...',
      text: '',
      items: ['风格'],
      error: '',
      abort() {},
    },
    onClose() {},
  }))
  assert.match(html, /展开「好看」/)
  assert.match(html, /aria-live="polite"/)
  assert.doesNotMatch(html, /thinking\.\.\./)
  assert.doesNotMatch(html, /mmp-dock-resize/)
})

test('store chat state survives undo/redo and clears on archive, while applyChatEventToDoc updates map & matrix safely', async () => {
  const cid = 'chat-state-1'
  setDoc(cid, () => createDoc({ title: '海报' }))
  let docNotified = 0
  const unsubDoc = subscribe(cid, () => { docNotified += 1 })
  appendChat(cid, { id: 'm1', role: 'user', text: '再加一个维度' })
  appendChat(cid, { id: 'm2', role: 'assistant', text: '', status: 'running' })
  patchChat(cid, 'm2', m => ({ ...m, text: '已加好。', status: 'done' }))
  assert.equal(docNotified, 0)
  unsubDoc()
  assert.equal(getEntry(cid).chat.length, 2)
  assert.equal(getEntry(cid).chat[1].text, '已加好。')

  setDoc(cid, d => ({ ...d, title: '海报 v2' }))
  undo(cid)
  assert.equal(getEntry(cid).doc.title, '海报')
  assert.equal(getEntry(cid).chat.length, 2)
  redo(cid)
  assert.equal(getEntry(cid).chat.length, 2)

  clearChat(cid)
  assert.equal(getEntry(cid).chat.length, 0)

  // Multi-thread creation, switching, isolated clearing, deletion & diff helper
  const tMap = createThread(cid, { scope: 'map', title: '导图讨论' })
  appendChat(cid, { id: 'tm1', role: 'user', text: '加一个节点' })
  const tCompose = createThread(cid, { scope: 'compose', title: '润色讨论' })
  appendChat(cid, { id: 'tc1', role: 'user', text: '精简语气' })
  assert.equal(getEntry(cid).threads.length, 3)
  assert.equal(getEntry(cid).activeThreadId, tCompose)
  assert.equal(getEntry(cid).chat[0].text, '精简语气')

  selectThread(cid, tMap)
  assert.equal(getEntry(cid).chat[0].text, '加一个节点')
  clearChat(cid) // clears only active thread
  assert.equal(getEntry(cid).chat.length, 0)
  selectThread(cid, tCompose)
  assert.equal(getEntry(cid).chat.length, 1)
  deleteThread(cid, tMap)
  assert.equal(getEntry(cid).threads.length, 2)
  clearChat(cid, { all: true })
  assert.equal(getEntry(cid).threads.length, 0)

  const diff = computeLineDiff('第一行\n旧约束\n末尾', '第一行\n新约束\n补充行\n末尾')
  assert.deepEqual(diffSummary(diff), { added: 2, removed: 1 })

  // applyChatEventToDoc: root add, parent_label add, temp parentRef chaining, update, remove, matrix draft ops
  let doc = createDoc({
    title: '视频',
    nodes: [{ id: 'v1', label: '视觉风格', question: '旧问题？' }],
  })
  const refs = new Map()
  let res = applyChatEventToDoc(doc, {
    type: 'chat_add_node',
    node: { ref: 's1', parentRef: null, parentLabel: '', label: '声音', question: '配乐怎么选？', options: ['纯音乐'] },
  }, { refs })
  doc = res.doc
  assert.equal(res.change, '+ 声音')

  res = applyChatEventToDoc(doc, {
    type: 'chat_add_node',
    node: { ref: 's2', parentRef: 's1', parentLabel: '', label: '人声', question: '', options: [] },
  }, { refs })
  doc = res.doc
  assert.equal(doc.nodes[1].children[0].label, '人声')

  res = applyChatEventToDoc(doc, {
    type: 'chat_add_node',
    node: { ref: 'c1', parentRef: null, parentLabel: '视觉风格', label: '色温', question: '偏冷还是偏暖？', options: ['暖色调'] },
  }, { refs })
  doc = res.doc
  assert.equal(doc.nodes[0].children[0].label, '色温')

  res = applyChatEventToDoc(doc, {
    type: 'chat_update_node',
    target: '视觉风格',
    patch: { question: '整体走什么视觉风格？' },
  }, { refs })
  doc = res.doc
  assert.equal(doc.nodes[0].question, '整体走什么视觉风格？')

  const childId = doc.nodes[0].children[0].id
  assert.equal(findNodeByLabel(doc.nodes, '视觉风格 / 色温')?.node.id, childId)

  res = applyChatEventToDoc(doc, { type: 'chat_remove_node', target: '色温' }, { refs, selectedId: childId })
  doc = res.doc
  assert.equal(res.removedSelected, true)
  assert.equal(doc.nodes[0].children.length, 0)

  // Matrix events via chat mark cells as AI drafts
  res = applyChatEventToDoc(doc, { type: 'column', column: { label: '字幕', question: '样式？' } }, { refs })
  doc = res.doc
  res = applyChatEventToDoc(doc, { type: 'row', row: { label: '开场', cells: { 字幕: '大号居底' } } }, { refs })
  doc = res.doc
  const colId = doc.matrix.columns[0].id
  assert.equal(doc.matrix.rows[0].cells[colId], '大号居底')
  assert.equal(doc.matrix.rows[0].drafts[colId], true)
})

test('store preserves task across undo/redo, tracks user revision separately from silent updates, evicts LRU beyond 50 sessions, and clears delivered on archive undo', async () => {
  const id = 'meta-undo'
  setDoc(id, () => createDoc({ title: 'a' }))
  const revAfterA = getEntry(id).revision
  setDoc(id, d => ({ ...d, title: 'b' }))
  const revAfterB = getEntry(id).revision
  assert.equal(revAfterB, revAfterA + 1)

  // Silent metadata update must NOT bump user revision.
  setDoc(id, d => ({ ...d, task: '原话' }), '', { history: false })
  assert.equal(getEntry(id).revision, revAfterB)

  undo(id)
  assert.equal(getEntry(id).doc.title, 'a')
  assert.equal(getEntry(id).doc.task, '原话')
  redo(id)
  assert.equal(getEntry(id).doc.title, 'b')

  // LRU eviction beyond 50 sessions
  for (let i = 0; i < 53; i++) setDoc(`lru-${i}`, () => createDoc({ title: `t-${i}` }))
  flushPersistence()
  assert.equal(memory.has('test-mmp:doc:lru-0'), false)
  assert.equal(memory.has('test-mmp:doc:lru-52'), true)

  // archiveAndClear rollback on failure + clean undo without stale pendingSend or delivered
  const doc = createDoc({
    title: '桂湖公园',
    nodes: [{ label: '风格', children: [{ label: '江南园林', answer: true }] }],
    delivered: '## 任务\n设计桂湖公园',
    pendingSend: true,
  })
  const entry = buildHistoryEntry(doc, 'sess-1')
  assert.deepEqual(entry.summary, { mapAnswered: 1, mapTotal: 1, matrixRows: 0, matrixCols: 0 })
  assert.equal(matchesSentPrompt('## 任务\n设计桂湖公园', doc.delivered), true)

  setDoc('arc-1', () => doc)
  appendChat('arc-1', { id: 'cm1', role: 'user', text: '测试归档清空对话' })
  await assert.rejects(
    archiveAndClear('arc-1', '## 任务\n设计桂湖公园', { persist: () => { throw new Error('磁盘不可写') } }),
    /磁盘不可写/,
  )
  assert.equal(getEntry('arc-1').doc.title, '桂湖公园')
  assert.equal(getEntry('arc-1').chat.length, 1)

  const archived = await archiveAndClear('arc-1', '## 任务\n设计桂湖公园', { notice: true, persist: () => Promise.resolve() })
  assert.equal(archived.title, '桂湖公园')
  assert.equal(getEntry('arc-1').archivedTitle, '桂湖公园')
  assert.equal(getEntry('arc-1').chat.length, 0)
  assert.equal(await archiveAndClear('arc-1', '## 任务\n设计桂湖公园', { persist: () => Promise.resolve() }), null)

  undo('arc-1')
  assert.equal(getEntry('arc-1').doc.title, '桂湖公园')
  assert.equal(getEntry('arc-1').doc.pendingSend, undefined)
  assert.equal(getEntry('arc-1').doc.delivered, undefined)
})

test('SettingsPage renders page and summary views and styles.css uses pure --mmp-* tokens', async () => {
  const pageHtml = renderToString(React.createElement(SettingsPage))
  assert.match(pageHtml, /mmp-options/)
  assert.match(pageHtml, /AI 使用的模型/)
  assert.match(pageHtml, /读取模板库/)
  assert.match(pageHtml, /读取提示词模板/)

  const summaryHtml = renderToString(React.createElement(SettingsPage, { view: 'summary' }))
  assert.match(summaryHtml, /mmp-set-summary/)
  assert.match(summaryHtml, /AI 调用模型/)

  const css = await readFile(join(here, '../src/styles.css'), 'utf8')
  assert.doesNotMatch(css, /--dsw-alias-/)
  assert.match(css, /\.mmp-dark/)
  assert.match(css, /\.mmp-marquee/)
  assert.match(css, /\.mmp-sel-bar/)
  assert.match(css, /\.mmp-matrix-cell\.is-in-range/)
  assert.match(css, /\.mmp-polish-bar/)
  assert.match(css, /\.mmp-chat-thread-pop/)
  assert.match(css, /\.mmp-set-summary/)
  assert.match(css, /\.mmp-accordion/)
  assert.match(css, /\.mmp-ctx-placeholder/)
  assert.doesNotMatch(css, /\.mmp-ctx-tag\b/)
  assert.doesNotMatch(css, /\.mmp-prompt-head\b/)
  assert.doesNotMatch(css, /\.mmp-lib-tabs\b/)
  assert.doesNotMatch(css, /\.mmp-set-btn\b/)
  assert.doesNotMatch(css, /\.mmp-ctx-sep\b/)
  assert.doesNotMatch(css, /\.mmp-context-pills\s*\{\s*display:\s*none/)

  const opencodeCss = await readFile(join(here, '../../opencode/src/client/layout.css'), 'utf8')
  assert.doesNotMatch(opencodeCss, /--dsw-alias-/)
})

test('api focus listener debounces rapid window focus events', async () => {
  const listeners = new Map()
  const prevAdd = globalThis.addEventListener
  const prevRemove = globalThis.removeEventListener
  globalThis.addEventListener = (type, fn) => {
    if (!listeners.has(type)) listeners.set(type, new Set())
    listeners.get(type).add(fn)
  }
  globalThis.removeEventListener = (type, fn) => {
    listeners.get(type)?.delete(fn)
  }
  try {
    let calls = 0
    const off = onSettingsChanged(() => { calls += 1 })
    const emitFocus = () => { for (const fn of listeners.get('focus') || []) fn() }
    emitFocus()
    emitFocus()
    emitFocus()
    assert.equal(calls, 0)
    await new Promise(resolve => setTimeout(resolve, 360))
    assert.equal(calls, 1)
    off()
    assert.equal(listeners.get('focus')?.size ?? 0, 0)
  } finally {
    globalThis.addEventListener = prevAdd
    globalThis.removeEventListener = prevRemove
  }
})

test('editor regressions: standalone task undo, chatApply edge cases, CRLF diff, looksLikeOutline, and getSessionChoice LRU', async () => {
  // 1. Standalone user task edit is undoable/redoable & clearChat resets thread title
  const sid = 'task-undo-1'
  setDoc(sid, () => createDoc({ title: '海报' }))
  setDoc(sid, d => ({ ...d, task: '任务一' }), 't1')
  setDoc(sid, d => ({ ...d, task: '任务二' }), 't2')
  undo(sid)
  assert.equal(getEntry(sid).doc.task, '任务一')
  redo(sid)
  assert.equal(getEntry(sid).doc.task, '任务二')

  const th = createThread(sid, { scope: 'map', title: '初始标题' })
  appendChat(sid, { id: 'm-clr', role: 'user', text: '提问' }, { threadId: th })
  clearChat(sid)
  assert.equal(getEntry(sid).threads.find(t => t.id === th).title, '')
  disposePersistence()

  // 2. chatApply: node label with `/`, missing multi-segment path returns undefined, unknown parentLabel skips root, duplicate parent writes refs
  let doc = createDoc({
    title: '端开发',
    nodes: [{ id: 'p1', label: 'iOS / Android', children: [] }],
    matrix: { rowHeader: '端', columns: [{ id: 'c1', label: '字号' }], rows: [{ id: 'r1', label: '标题', cells: {}, options: {}, drafts: {} }] },
  })
  assert.equal(findNodeByLabel(doc.nodes, 'iOS / Android')?.node.id, doc.nodes[0].id)
  assert.equal(findNodeByLabel(doc.nodes, '不存在 / iOS / Android'), undefined)

  const refs = new Map()
  let res = applyChatEventToDoc(doc, { type: 'chat_add_node', node: { ref: 'x1', parentRef: null, parentLabel: '未知父级', label: '孤立' } }, { refs })
  assert.equal(res.doc.nodes.length, 1)

  res = applyChatEventToDoc(doc, { type: 'chat_add_node', node: { ref: 'dup', parentRef: null, parentLabel: '', label: 'ios / android' } }, { refs })
  assert.equal(res.doc.nodes.length, 1)
  res = applyChatEventToDoc(res.doc, { type: 'chat_add_node', node: { ref: 'ch', parentRef: 'dup', parentLabel: '', label: '间距' } }, { refs })
  assert.equal(res.doc.nodes[0].children[0].label, '间距')

  res = applyChatEventToDoc(res.doc, { type: 'fill', row: { label: ' 标题 ', cells: { ' 字号 ': '   ' } } }, { refs })
  assert.equal(Object.keys(res.doc.matrix.rows[0].drafts).length, 0)

  // 3. CRLF normalization in diff.js
  assert.deepEqual(diffSummary(computeLineDiff('line1\r\nline2', 'line1\nline2')), { added: 0, removed: 0 })

  // 4. looksLikeOutline, clipboard non-DOM guards, & getSessionChoice LRU
  assert.equal(looksLikeOutline('- 风格\n  - 极简', ''), true)
  assert.equal(looksLikeOutline('普通一句话', ''), false)
  assert.equal(outlineHtmlText('<p>a</p>'), '')
  assert.equal(htmlListToTree('<ul><li>a</li></ul>'), null)
  assert.equal(htmlTableToGrid('<table><tr><td>a</td></tr></table>'), null)

  for (let i = 0; i < 62; i++) {
    const val = await getSessionChoice(`choice-lru-${i}`)
    assert.deepEqual(val, {})
  }
  let called = 0
  configureEditor({
    storagePrefix: 'test-mmp',
    request: async () => { called += 1; return { mode: 'session' } },
    generate: async () => ({ count: 0 }),
  })
  assert.deepEqual(await getSessionChoice('choice-lru-61'), {})
  assert.equal(called, 0)
  assert.deepEqual(await getSessionChoice('choice-lru-0'), { mode: 'session' })
  assert.equal(called, 1)
  invalidateSessionChoice('choice-lru-61')
  assert.deepEqual(await getSessionChoice('choice-lru-61'), { mode: 'session' })
  assert.equal(called, 2)
  configureEditor({
    storagePrefix: 'test-mmp',
    request: async () => ({}),
    generate: async () => ({ count: 0 }),
  })
})

test('SettingsCard keeps selectors disabled before settings load so saves cannot clobber stored values', () => {
  const html = renderToString(React.createElement(SettingsCard))
  assert.equal((html.match(/<select[^>]*class="mmp-set-select"[^>]*disabled=""/g) || []).length, 2)
})

test('getSessionChoice retries after a failed request instead of caching the fallback forever', async () => {
  let attempts = 0
  configureEditor({
    storagePrefix: 'test-mmp',
    request: async action => {
      if (action !== 'session-model') return {}
      attempts += 1
      if (attempts === 1) throw new Error('temporary offline')
      return { mode: 'session' }
    },
    generate: async () => ({ count: 0 }),
  })
  try {
    const sid = 'choice-retry-once'
    assert.deepEqual(await getSessionChoice(sid), { mode: 'plugin' })
    assert.deepEqual(await getSessionChoice(sid), { mode: 'session' })
    assert.equal(attempts, 2)
  } finally {
    configureEditor({
      storagePrefix: 'test-mmp',
      request: async () => ({}),
      generate: async () => ({ count: 0 }),
    })
  }
})

test('uiPrimitives, readTextSelection, and archiveIfSent behave consistently', async () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' }), true)
  assert.equal(isEditableTarget({ tagName: 'TEXTAREA' }), true)
  assert.equal(isEditableTarget({ tagName: 'SELECT' }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true }), true)
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: false }), false)
  assert.equal(isEditableTarget(null), false)

  const inside = { id: 'inner' }
  const overlayA = { id: 'a', contains: el => el === inside }
  const overlayB = { id: 'b', contains: () => false }
  const fakeRoot = { querySelectorAll: () => [overlayA] }
  assert.equal(hasActiveOverlay(fakeRoot), true)
  assert.equal(hasActiveOverlay(fakeRoot, { exclude: overlayA }), false)
  assert.equal(hasActiveOverlay({ querySelectorAll: () => [inside] }, { exclude: overlayA }), false)
  assert.equal(hasActiveOverlay({ querySelectorAll: () => [overlayA, overlayB] }, { exclude: overlayA }), true)

  const prevDoc = globalThis.document
  const prevWin = globalThis.window
  let focused = null
  let clicked = 0
  const items = [
    { focus: () => { focused = 0 }, click: () => { clicked += 1 } },
    { focus: () => { focused = 1 }, click: () => { clicked += 1 } },
    { focus: () => { focused = 2 }, click: () => { clicked += 1 } },
  ]
  globalThis.document = {
    get activeElement() { return items[focused ?? -1] || null },
  }
  try {
    let prevented = false
    const container = { querySelectorAll: () => items }
    rovingKeyDown({ key: 'ArrowDown', currentTarget: container, preventDefault: () => { prevented = true } }, 'button')
    assert.equal(prevented, true)
    assert.equal(focused, 0)
    rovingKeyDown({ key: 'End', currentTarget: container, preventDefault() {} }, 'button', { activateOnFocus: true })
    assert.equal(focused, 2)
    assert.equal(clicked, 1)
    rovingKeyDown({ key: 'ArrowRight', currentTarget: container, preventDefault() {} }, 'button', { orientation: 'horizontal' })
    assert.equal(focused, 0)
  } finally {
    globalThis.document = prevDoc
  }

  let activeEl = { tagName: 'INPUT', value: 'abc', selectionStart: 0, selectionEnd: 1 }
  globalThis.document = {
    get activeElement() { return activeEl },
  }
  globalThis.window = {
    getSelection: () => ({ rangeCount: 1, isCollapsed: false, toString: () => '  选中文字  ' }),
  }
  try {
    assert.equal(readTextSelection(), 'a')
    activeEl = { tagName: 'INPUT', value: 'abc', selectionStart: 1, selectionEnd: 1 }
    assert.equal(readTextSelection(), '选中文字')
    globalThis.window = { getSelection: () => ({ rangeCount: 1, isCollapsed: true, toString: () => 'ignored' }) }
    assert.equal(readTextSelection(), '')
  } finally {
    globalThis.document = prevDoc
    globalThis.window = prevWin
  }

  const doc = createDoc({
    title: '画册',
    nodes: [{ label: '风格', children: [{ label: '极简', answer: true }] }],
    delivered: '请生成一本画册',
    pendingSend: true,
  })
  setDoc('arc-if-sent', () => doc)
  assert.equal(archiveIfSent('arc-if-sent', '无关消息'), false)
  assert.equal(getEntry('arc-if-sent').doc.title, '画册')
  const archived = archiveIfSent('arc-if-sent', '请生成一本画册', { persist: () => Promise.resolve() })
  assert.equal(archived, true)
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(getEntry('arc-if-sent').doc.nodes.length, 0)
})

test('ContextBar offers insert actions for current draft, first prompt, and chat context', () => {
  const offHtml = renderToString(React.createElement(ContextBar, {
    notes: '项目：demo',
    onNotes() {},
    draftText: '把首页改成极简风',
    convo: { available: true, withContext: false, messages: 3, total: 3, chars: 120, firstPrompt: '把首页改成极简风' },
    onWithContext() {},
    onInsertDraft() {},
    onInsertFirstPrompt() {},
    templates: [{ id: 'tpl-1', title: '产品方案', nodes: [{ label: '目标' }] }],
    onInsertTemplate() {},
  }))
  assert.doesNotMatch(offHtml, /mmp-ctx-placeholder/)
  assert.doesNotMatch(offHtml, /\{\{会话上下文\}\}/)
  assert.match(offHtml, /插入输入框/)
  assert.match(offHtml, /插入第一段提示词/)
  assert.match(offHtml, /插入会话上下文/)
  assert.match(offHtml, /结合模板/)
  assert.doesNotMatch(offHtml, /mmp-pill-toggle/)

  const onHtml = renderToString(React.createElement(ContextBar, {
    notes: '项目：demo',
    onNotes() {},
    draftText: '把首页改成极简风',
    convo: { available: true, withContext: true, messages: 3, total: 3, chars: 120 },
    onWithContext() {},
    onInsertDraft() {},
    onInsertFirstPrompt() {},
  }))
  assert.match(onHtml, /class="mmp-context-field"[\s\S]*mmp-ctx-placeholder[\s\S]*\{\{会话上下文\}\}[\s\S]*3 条[\s\S]*仅 AI 参考[\s\S]*aria-label="移除会话上下文"/)
  assert.doesNotMatch(onHtml, /mmp-ctx-tag/)
})

test('ContextBar includes the first prompt as real background text without a placeholder', () => {
  const html = renderToString(React.createElement(ContextBar, {
    notes: '项目：demo\n第一段提示词：把首页改成极简风',
    onNotes() {},
    draftText: '',
    convo: { available: true, withContext: false, messages: 2, total: 2, chars: 80, firstPrompt: '把首页改成极简风' },
    onWithContext() {},
    onInsertDraft() {},
    onInsertFirstPrompt() {},
    firstPromptIncluded: true,
  }))
  assert.match(html, /插入第一段提示词/)
  assert.match(html, /第一段提示词已在背景中/)
  assert.match(html, /<button[^>]*class="mmp-insert-btn"[^>]*disabled=""/)
  assert.doesNotMatch(html, /\{\{第一段提示词\}\}/)
})

test('ComposeStep preserves an intentionally cleared prompt when composedEdited is set', () => {
  const cleared = createDoc({
    title: '海报',
    step: 'compose',
    composed: '',
    composedEdited: true,
    nodes: [{ label: '风格', children: [{ label: '极简', answer: true }] }],
  })
  assert.equal(cleared.composedEdited, true)
  const clearedHtml = renderToString(React.createElement(ComposeStep, {
    doc: cleared,
    brief: { task: '', background: '' },
    view: 'map',
    update() {},
    onDeliver() {},
  }))
  assert.match(clearedHtml, /<textarea[^>]*class="mmp-textarea mmp-input mmp-compose-text"[^>]*><\/textarea>/)
  assert.match(clearedHtml, /按当前图重新生成/)
  assert.doesNotMatch(clearedHtml, /请围绕「海报」/)

  const untouched = createDoc({ title: '海报', step: 'compose', nodes: [{ label: '风格', children: [{ label: '极简', answer: true }] }] })
  const untouchedHtml = renderToString(React.createElement(ComposeStep, {
    doc: untouched,
    brief: { task: '', background: '' },
    view: 'map',
    update() {},
    onDeliver() {},
  }))
  assert.match(untouchedHtml, /请围绕「海报」/)
})

test('ensureScopeThread switches to a matching chat thread and keeps map/compose threads separate', () => {
  const sid = 's-thread-scope'
  clearChat(sid, { all: true })
  const mapId = createThread(sid, { scope: 'map', title: '导图对话' })
  const composeId = createThread(sid, { scope: 'compose', title: '润色对话' })
  assert.equal(getEntry(sid).activeThreadId, composeId)
  assert.equal(ensureScopeThread(sid, 'map'), mapId)
  assert.equal(getEntry(sid).activeThreadId, mapId)
  assert.equal(ensureScopeThread(sid, 'map'), mapId)
  assert.equal(ensureScopeThread(sid, 'compose'), composeId)
  assert.equal(getEntry(sid).activeThreadId, composeId)
  const freshSid = 's-thread-scope-fresh'
  clearChat(freshSid, { all: true })
  const newId = ensureScopeThread(freshSid, 'compose', '润色「色板」')
  assert.notEqual(newId, composeId)
  assert.equal(getEntry(freshSid).activeThreadId, newId)
  assert.equal(getEntry(freshSid).threads.find(t => t.id === newId).scope, 'compose')
})

test('effort labels localize none/off and lowestEffort prefers an explicit off variant', () => {
  setLanguage('zh')
  try {
    assert.equal(effortName({ id: 'none', name: 'none' }), '不思考')
    assert.equal(effortName('off'), '不思考')
    assert.equal(effortName({ id: 'low', name: 'low' }), 'low')
    assert.equal(lowestEffort({ efforts: [{ id: 'low' }, { id: 'none' }] }), 'none')
    assert.equal(lowestEffort({ efforts: [{ id: 'high' }], defaultEffort: 'high' }), 'high')
  } finally {
    setLanguage('auto')
  }
  setLanguage('en')
  try {
    assert.equal(effortName('none'), 'Off')
  } finally {
    setLanguage('auto')
  }
})

test('LibrarySearchPanel renders the shared template search picker used by Combine template', () => {
  const html = renderToString(React.createElement(LibrarySearchPanel, {
    autoFocus: false,
    doc: { title: '' },
    draft: '',
    templates: [{ id: 'tpl-1', title: '产品方案', nodes: [{ label: '目标' }] }],
    searchPlaceholder: '搜索模板…',
    templateActionLabel: '使用',
    templateTitle: tpl => `结合模板「${tpl.title}」`,
    onApplyTemplate() {},
  }))
  assert.match(html, /aria-label="筛选历史或模板"/)
  assert.match(html, /placeholder="搜索模板…"/)
  assert.match(html, /placeholder="搜索模板…"/)
  assert.match(html, /产品方案/)
  assert.match(html, /导图 1 节点/)
  assert.match(html, /结合模板「产品方案」/)
})

test('editor UI switches cleanly to English when language is set to en', () => {
  setLanguage('en')
  try {
    assert.equal(getLocale(), 'en')
    const settingsHtml = renderToString(React.createElement(SettingsPage))
    assert.match(settingsHtml, /Language &amp; AI Model/)
    assert.match(settingsHtml, /Follow composer model/)
    assert.match(settingsHtml, /Loading templates…/)
    assert.match(settingsHtml, /Loading prompt templates…/)

    const ctxHtml = renderToString(React.createElement(ContextBar, {
      notes: 'Project: demo',
      onNotes() {},
      draftText: 'Make it minimal',
      convo: { available: true, withContext: true, messages: 3, total: 3, chars: 120, firstPrompt: 'Make it minimal' },
      onWithContext() {},
      onInsertDraft() {},
      onInsertFirstPrompt() {},
    }))
    assert.match(ctxHtml, /\{\{Conversation Context\}\}/)
    assert.match(ctxHtml, /3 msgs/)
    assert.match(ctxHtml, /AI ref only/)
    assert.match(ctxHtml, /Insert draft/)
    assert.match(ctxHtml, /Insert first prompt/)
    assert.match(ctxHtml, /Insert chat context/)
  } finally {
    setLanguage('auto')
  }
})
