import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDoc, updateNode } from '../src/model.js'
import {
  collectSelectedBranches, insertMapOutline, mapOutlineHtml, mapOutlineMarkdown,
  mapOutlineSimpleMindMap, mapOutlineTabs, parseMapHtml, parseMapOutline,
} from '../src/map-exchange.js'
import { toMarkdown } from '../src/render.js'

const plainTree = nodes => nodes.map(node => [node.label, plainTree(node.children)])

test('Xmind clipboard keeps topic order, indentation and literal labels', () => {
  const outline = '发布\r\n\t前端\r\n\t\t# 验收\r\n\t\t1. 排期\r\n\t后端\r\n\r\n归档'
  const branches = parseMapOutline(outline)
  assert.deepEqual(plainTree(branches), [
    ['发布', [['前端', [['# 验收', []], ['1. 排期', []]]], ['后端', []]]],
    ['归档', []],
  ])
  assert.deepEqual(plainTree(parseMapOutline('    A\n      B\n    C')), [['A', [['B', []]]], ['C', []]])
  assert.deepEqual(plainTree(parseMapOutline('甲\n乙')), [['甲', []], ['乙', []]])
  assert.deepEqual(plainTree(parseMapOutline('甲\n乙', undefined, 'markdown')), [['甲 乙', []]])
  assert.throws(() => parseMapOutline(Array(1001).fill('节点').join('\n')), /1000/)
})

test('Xmind clipboard topics that look like Markdown markers stay literal topics', () => {
  assert.deepEqual(plainTree(parseMapOutline('# 一级\n\t- 子项\n\t\t1. 深层')), [
    ['# 一级', [['- 子项', [['1. 深层', []]]]]],
  ])
  assert.deepEqual(plainTree(parseMapOutline('1. 一级\n\t二\n\t\t三')), [
    ['1. 一级', [['二', [['三', []]]]]],
  ])
  assert.deepEqual(plainTree(parseMapOutline('- 一级\n\t子项')), [
    ['- 一级', [['子项', []]]],
  ])
})

test('Markdown with tab-indented lists still parses as Markdown even when lines exceed MAX_NODES', () => {
  assert.deepEqual(plainTree(parseMapOutline('# 标题\n\n- 项目\n\t- 子项\n\t\t- 深层')), [
    ['标题', [['项目', [['子项', [['深层', []]]]]]]],
  ])
  // Long Markdown paragraph (>1000 lines) plus a tab-indented bullet still parses cleanly via Markdown fallback.
  const longPara = Array(1050).fill('普通段落行').join('\n')
  const md = `# 标题\n\n${longPara}\n\n- 项目\n\t- 子项`
  const parsed = parseMapOutline(md)
  assert.equal(parsed[0].label, '标题')
  assert.equal(parsed[0].children.length, 2)
})

test('Markmap front matter and SimpleMindMap-style headings and lists round-trip as an ordered tree', () => {
  const text = `---
markmap:
  layout: two-sided
---
# 导图互通测试

## 文案

### 语气：简洁

- 中文与 Emoji 🚀
  1. 四级分支
  2. 四级分支

### 半小时内可回滚

## 验收

- 1\\. 从字面保留编号
- \\- 保留破折号
- 保留 \\*\\*星号\\*\\* 和 \\# 号
`
  const branches = parseMapOutline(text)
  assert.deepEqual(plainTree(branches), [
    ['导图互通测试', [
      ['文案', [
        ['语气：简洁', [['中文与 Emoji 🚀', [['四级分支', []], ['四级分支', []]]]]],
        ['半小时内可回滚', []],
      ]],
      ['验收', [['1. 从字面保留编号', []], ['- 保留破折号', []], ['保留 **星号** 和 # 号', []]]],
    ]],
  ])
  const doc = insertMapOutline(createDoc(), null, branches)
  assert.equal(doc.title, '导图互通测试')
  const exported = mapOutlineMarkdown(doc)
  assert.deepEqual(plainTree(parseMapOutline(exported)), plainTree(branches))
  assert.deepEqual(plainTree(parseMapOutline(mapOutlineMarkdown(doc, doc.nodes[1]))), plainTree([doc.nodes[1]]))
})

test('SimpleMindMap clipboard accepts multiple branches, optional htmlToText, and exports its native JSON shape', () => {
  const input = JSON.stringify({
    simpleMindMap: true,
    data: [
      {
        data: { text: '<p>验收 &amp; 回滚</p>', uid: 'external-id', richText: true, expand: false },
        children: [{ data: { text: '十分钟内可回滚' }, children: [] }],
      },
      { data: { text: '验收 & 回滚' }, children: [] },
    ],
  })
  // Calling without htmlToText falls back gracefully instead of throwing TypeError.
  assert.equal(parseMapOutline(input)[0].label, '<p>验收 &amp; 回滚</p>')
  const branches = parseMapOutline(input, html => html.replace(/<\/?p>/g, '').replace('&amp;', '&'))
  assert.deepEqual(plainTree(branches), [
    ['验收 & 回滚', [['十分钟内可回滚', []]]],
    ['验收 & 回滚', []],
  ])
  assert.notEqual(branches[0].id, 'external-id')
  assert.equal(branches[0].collapsed, true)
  assert.deepEqual(plainTree(parseMapOutline(mapOutlineSimpleMindMap({}, branches[0]))), plainTree(branches.slice(0, 1)))
  assert.equal(JSON.parse(mapOutlineSimpleMindMap({}, branches[0])).data[0].data.expand, false)
  assert.throws(() => parseMapOutline('{"simpleMindMap":true, "data":{} }'), /思绪节点格式/)
})

test('import appends to a chosen node and renders cleanly after reloading', () => {
  const existing = createDoc({ title: '当前任务', nodes: [{ label: '现有项', collapsed: true }] })
  const branches = parseMapOutline('- 回滚要求\n  - 十分钟内完成\n- 最后提交说明')
  const merged = insertMapOutline(existing, existing.nodes[0].id, branches)
  assert.strictEqual(insertMapOutline(existing, 'missing', branches), existing)
  assert.equal(merged.title, existing.title)
  assert.equal(merged.nodes[0].collapsed, false)
  assert.deepEqual(plainTree(merged.nodes[0].children), plainTree(branches))
  const saved = createDoc(JSON.parse(JSON.stringify(merged)), { keepIds: true })
  const edited = updateNode(saved, branches[0].children[0].id, { label: '五分钟内完成' })
  assert.equal(toMarkdown(edited), '## 现有项\n\n- **回滚要求**\n  - **五分钟内完成**\n- **最后提交说明**\n')
  const titleOnly = insertMapOutline(createDoc(), null, parseMapOutline('# 已确定的单节点'))
  assert.equal(toMarkdown(titleOnly), '- **已确定的单节点**\n')
})

test('Xmind Tab export, HTML lossless internal round-trip (branch & whole doc), &#34; entities, and Unicode bullets', () => {
  const doc = createDoc({
    title: '视觉优化',
    nodes: [
      {
        label: '配色',
        question: '主色调偏好？',
        options: ['低饱和蓝', '柔和米白'],
        children: [{ label: '低饱和蓝', answer: true }],
      },
      { label: '动效', aiDecides: true },
    ],
  })
  const tabs = mapOutlineTabs(doc)
  assert.equal(tabs, '视觉优化\n\t配色\n\t\t低饱和蓝\n\t动效：（由 AI 决定）')
  assert.deepEqual(plainTree(parseMapOutline(tabs)), [
    ['视觉优化', [['配色', [['低饱和蓝', []]]], ['动效：（由 AI 决定）', []]]],
  ])

  // Branch HTML lossless round-trip.
  const branchHtml = mapOutlineHtml(doc, doc.nodes[0])
  assert.match(branchHtml, /^<ul data-mmp="[^"]+"><li>配色<ul><li>低饱和蓝<\/li><\/ul><\/li><\/ul>$/)
  const revivedBranch = parseMapHtml(branchHtml)
  assert.equal(revivedBranch.length, 1)
  assert.equal(revivedBranch[0].label, '配色')
  assert.equal(revivedBranch[0].question, '主色调偏好？')
  assert.deepEqual(revivedBranch[0].options, ['低饱和蓝', '柔和米白'])
  assert.equal(revivedBranch[0].children[0].answer, true)
  assert.notEqual(revivedBranch[0].id, doc.nodes[0].id)

  // Whole-doc HTML preserves doc.title and restores cleanly via insertMapOutline.
  const fullHtml = mapOutlineHtml(doc)
  const revivedFull = parseMapHtml(fullHtml)
  assert.equal(revivedFull.length, 1)
  assert.equal(revivedFull[0].label, '视觉优化')
  const restored = insertMapOutline(createDoc(), null, revivedFull)
  assert.equal(restored.title, '视觉优化')
  assert.equal(restored.nodes[0].question, '主色调偏好？')
  assert.equal(restored.nodes[1].aiDecides, true)

  // Numeric &#34; entities and single-quoted data-mmp attribute decode cleanly; invalid nodes are rejected.
  const numericEntityHtml = fullHtml.replace(/&quot;/g, '&#34;')
  assert.equal(parseMapHtml(numericEntityHtml)[0].label, '视觉优化')
  assert.equal(parseMapHtml('<ul data-mmp="{&quot;mmp&quot;:1,&quot;nodes&quot;:[null]}"></ul>'), null)

  const bullets = parseMapOutline('• 目标用户\n  ◦ 开发者\n  ◦ 产品经理\n• 核心场景')
  assert.deepEqual(plainTree(bullets), [
    ['目标用户', [['开发者', []], ['产品经理', []]]],
    ['核心场景', []],
  ])
})

test('collectSelectedBranches deduplicates ancestors and exports multi-branch Tabs & HTML round-trips', () => {
  const doc = createDoc({
    title: '视频脚本',
    nodes: [
      {
        label: '视觉',
        question: '画风偏好？',
        children: [{ label: '色温', children: [{ label: '暖调', answer: true }] }],
      },
      { label: '声音', children: [{ label: '人声', question: '语速？' }, { label: '配乐' }] },
      { label: '字幕' },
    ],
  })
  const vis = doc.nodes[0]
  const warmth = vis.children[0]
  const voice = doc.nodes[1].children[0]
  const sub = doc.nodes[2]

  // Selecting both ancestor `vis` and descendant `warmth` keeps only `vis`, plus leaf `voice` & `sub`.
  const picked = collectSelectedBranches(doc.nodes, new Set([sub.id, warmth.id, vis.id, voice.id]))
  assert.deepEqual(picked.map(n => n.label), ['视觉', '人声', '字幕'])

  const tabs = mapOutlineTabs(doc, picked)
  assert.equal(tabs, '视觉\n\t色温\n\t\t暖调\n人声\n字幕')

  const html = mapOutlineHtml(doc, picked)
  const revived = parseMapHtml(html)
  assert.deepEqual(revived.map(n => n.label), ['视觉', '人声', '字幕'])
  assert.equal(revived[0].question, '画风偏好？')
  assert.equal(revived[1].question, '语速？')
})
