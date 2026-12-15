/**
 * Editable prompt templates and their defaults.
 *
 * Users override any of them in the plugin page / Settings section; the
 * override is saved as `<dataDir>/prompts/<name>.md` and read on every call,
 * so edits apply immediately. Output contracts the parsers depend on (the
 * JSON Lines formats) stay in code and are not editable.
 */

import { isEnglish } from './i18n.js'

export const DEFAULT_PROMPTS = {
  guide: `Turn a user's vague idea into a concrete, structured prompt by decomposing it into pickable dimensions. You bring the craft vocabulary; the user decides.

Escape training-data averages and clichés: surface specific schools, eras, references, physical media, and craft specs so the downstream model commits to one distinct style.

Decompose along this ladder (infer domain from background first):
  aspect → style anchor (school, era, medium, reference) → craft attribute (surface, palette, typography/line, rhythm, motion) → concrete value (hex with role, px, ms, named font, material spec).
Once "tree_so_far" / "table" locks a direction, harmonize new dimensions and options with it instead of mixing styles.`,
  'map-rules': `Rules for nodes:
- "label": 2–10 char noun phrase. "question": one short plain question.
- Leaves carry "options": 3–5 concrete, prompt-ready candidates (never bare adjectives like "好看的"). Skip the domain's #1 cliché (e.g. blue-purple + Inter, generic neon CG); span mutually distinct schools, eras, or physical media from restrained to bold long-tail — never near-duplicates of one safe default. Options are candidates, not decisions.
- Branches (nodes with children in this reply) carry no options.
- Siblings share one axis and abstraction level, stay distinct, never restate the keyword or settled background, and order by impact (overall style first).
- Use the user material's language (default: Simplified Chinese).`,
  'table-rules': `A matrix lays out objects (rows) × dimensions (columns).
- Pick the best row axis for this domain with a short header ("状态", "页面", "角色"…).
- Rows: 4–8 distinct objects in natural order, 2–10 char labels.
- Columns: 4–7 concrete craft dimensions (most important first) with a short question each; never restate the keyword, row header, or vague quality labels.
- Cells: leave empty unless already fixed by the background/keyword; pre-filled values are short, style-specific, and directly usable.
- Use the user material's language (default: Simplified Chinese).`,
  polish: `Revise "draft_markdown" into ONE crisp, concrete Markdown prompt. Treat "draft_markdown" as the authoritative text: preserve every explicit requirement, concrete value, table, and intentional omission; never flatten into prose, dilute to generic adjectives, or pull extra requirements from context.
Guidelines:
1. Keep the draft's structure ("## 任务", "## 背景", "##" sections, nested bullets, GFM tables); tighten wording only where clearer. If an overall style/medium/reference is locked in, make it clear as the governing direction.
2. Consolidate any 不要/不需要/避免 items into "## 约束" as "避免…", anchored to positive replacements above (omit if none).
{{#decide_marker}}3. Group items marked "{{decide_marker}}" into "## 由你决定" as "请顺着上文已定风格自行补全…，不要回退默认样式，并说明理由" (omit if none).{{/decide_marker}}
4. List genuine contradictions inside the draft under "## 待确认" with both sides for confirmation without resolving them (omit if none).
Rules: keep every concrete value verbatim; "conversation" is read-only context (never output it or supplement the draft with it); match the draft's language (default: Simplified Chinese); output only the revised prompt (no preface or outer code fence).`,
  output: `{{#task}}
## 任务

{{task}}

{{#keyword}}其中「{{keyword}}」的具体要求见下文。{{/keyword}}
{{/task}}
{{^task}}{{#keyword}}请围绕「{{keyword}}」，按下面的具体要求完成任务。{{/keyword}}{{/task}}

{{#background}}
## 背景

{{background}}
{{/background}}

{{answers}}

{{#table}}
## 按{{table_header}}逐项说明

{{table}}
{{/table}}

{{notes}}
`,
}

/** What each template is for, shown on the settings page. */
export const PROMPT_INFO = [
  { name: 'output', title: '生成的提示词（模板）', description: '第 ② 步「模板生成」的格式，不调用模型。可用占位符：{{task}} 独立模式下的任务原话、{{keyword}} 关键词、{{background}} 顶部可编辑的背景内容（含自动识别，以及勾选「带上输入框」「带上第一段提示词」填入的内容）、{{answers}} 导图的回答、{{table}} 表格、{{table_header}} 表格的行表头、{{notes}} 补充说明；{{#名称}}…{{/名称}} 只在该项非空时保留，{{^名称}}…{{/名称}} 只在该项为空时保留。' },
  { name: 'polish', title: 'AI 润色', description: '「AI 润色」时给模型的要求：以当前底稿（draft_markdown）为权威输入进行润色。{{#decide_marker}}…{{/decide_marker}} 在存在「交给 AI 决定」标记时保留，{{decide_marker}} 会替换成该标记。' },
  { name: 'guide', title: 'AI 拆解思路', description: '展开导图、生成表格、给候选时共用：AI 的角色，以及把模糊的词一步步拆成具体值的思路。' },
  { name: 'map-rules', title: '导图节点规则', description: 'AI 展开导图时，节点名称、问题、候选要满足的规则。' },
  { name: 'table-rules', title: '表格规则', description: 'AI 生成表格时，行、列、预填格子要满足的规则。' },
]

export const PROMPT_NAMES = PROMPT_INFO.map(info => info.name)

export const DEFAULT_PROMPTS_EN = {
  guide: DEFAULT_PROMPTS.guide,
  'map-rules': `Rules for nodes:
- "label": 2–10 word/char noun phrase. "question": one short plain question.
- Leaves carry "options": 3–5 concrete, prompt-ready candidates (never bare adjectives like "nice"). Skip the domain's #1 cliché (e.g. blue-purple + Inter, generic neon CG); span mutually distinct schools, eras, or physical media from restrained to bold long-tail — never near-duplicates of one safe default. Options are candidates, not decisions.
- Branches (nodes with children in this reply) carry no options.
- Siblings share one axis and abstraction level, stay distinct, never restate the keyword or settled background, and order by impact (overall style first).
- Use the user material's language (default: English).`,
  'table-rules': `A matrix lays out objects (rows) × dimensions (columns).
- Pick the best row axis for this domain with a short header ("State", "Page", "Role"...).
- Rows: 4–8 distinct objects in natural order, concise labels.
- Columns: 4–7 concrete craft dimensions (most important first) with a short question each; never restate the keyword, row header, or vague quality labels.
- Cells: leave empty unless already fixed by the background/keyword; pre-filled values are short, style-specific, and directly usable.
- Use the user material's language (default: English).`,
  polish: `Revise "draft_markdown" into ONE crisp, concrete Markdown prompt. Treat "draft_markdown" as the authoritative text: preserve every explicit requirement, concrete value, table, and intentional omission; never flatten into prose, dilute to generic adjectives, or pull extra requirements from context.
Guidelines:
1. Keep the draft's structure ("## Task", "## Background", "##" sections, nested bullets, GFM tables); tighten wording only where clearer. If an overall style/medium/reference is locked in, make it clear as the governing direction.
2. Consolidate any avoid / do-not / exclude items into "## Constraints" as "Avoid ...", anchored to positive replacements above (omit if none).
{{#decide_marker}}3. Group items marked "{{decide_marker}}" into "## Up to You" as "Fill in ... consistently with the established style above without reverting to generic defaults, and explain your reasoning" (omit if none).{{/decide_marker}}
4. List genuine contradictions inside the draft under "## Open Questions" with both sides for confirmation without resolving them (omit if none).
Rules: keep every concrete value verbatim; "conversation" is read-only context (never output it or supplement the draft with it); match the draft's language (default: English); output only the revised prompt (no preface or outer code fence).`,
  output: `{{#task}}
## Task

{{task}}

{{#keyword}}Specific requirements for "{{keyword}}" follow below.{{/keyword}}
{{/task}}
{{^task}}{{#keyword}}Complete the task for "{{keyword}}" following the requirements below.{{/keyword}}{{/task}}

{{#background}}
## Background

{{background}}
{{/background}}

{{answers}}

{{#table}}
## Breakdown by {{table_header}}

{{table}}
{{/table}}

{{notes}}
`,
}

export const PROMPT_INFO_EN = [
  { name: 'output', title: 'Generated Prompt (Template)', description: 'Format for step 2 template assembly (no model call). Placeholders: {{task}} task text in standalone mode, {{keyword}} root topic, {{background}} editable background at top (including auto-detected text and content added by Include draft / Include first prompt), {{answers}} mind map answers, {{table}} matrix table, {{table_header}} matrix row header, {{notes}} closing notes; {{#name}}…{{/name}} keeps block when non-empty, {{^name}}…{{/name}} when empty.' },
  { name: 'polish', title: 'AI Polish', description: 'Instructions for AI Polish: revises the current draft (draft_markdown) as authoritative input. {{#decide_marker}}…{{/decide_marker}} is kept when "Let AI decide" items exist, and {{decide_marker}} is replaced with that marker.' },
  { name: 'guide', title: 'AI Decomposition Guide', description: 'Shared by map expansion, matrix generation, and candidate suggestions: defines the AI role and how vague terms are broken down into concrete choices.' },
  { name: 'map-rules', title: 'Mind Map Node Rules', description: 'Rules for node labels, guiding questions, and candidate options when expanding the mind map.' },
  { name: 'table-rules', title: 'Matrix Table Rules', description: 'Rules for rows, columns, and pre-filled cells when generating the matrix table.' },
]

/** @param {unknown} [locale] */
export function getDefaultPrompts(locale) {
  return isEnglish(locale) ? DEFAULT_PROMPTS_EN : DEFAULT_PROMPTS
}

/** @param {unknown} [locale] */
export function getPromptInfo(locale) {
  return isEnglish(locale) ? PROMPT_INFO_EN : PROMPT_INFO
}

/**
 * Fill a template: `{{#name}}…{{/name}}` blocks are kept when `name` is
 * non-empty, `{{^name}}…{{/name}}` when empty, `{{name}}` is replaced, and
 * blank-line runs in the template skeleton collapse without altering whitespace
 * inside substituted values (preserving Markdown hard breaks and blank lines).
 * @param {string} template
 * @param {Record<string, string>} values
 */
export function fillTemplate(template, values) {
  const value = name => String(values[name] ?? '').trim()
  let expanded = String(template)
  for (let i = 0; i < 8; i++) {
    const next = expanded.replace(
      /\{\{([#^])([a-z_]+)\}\}([\s\S]*?)\{\{\/\2\}\}/g,
      (_, kind, name, body) => (kind === '#') === !!value(name) ? body : '',
    )
    if (next === expanded) break
    expanded = next
  }
  let sentinel = '\uE000'
  while (expanded.includes(sentinel)) sentinel += '\uE000'
  const slots = []
  const skeleton = expanded
    .replace(/\{\{([a-z_]+)\}\}/g, (_, name) => {
      const val = value(name)
      if (!val) return ''
      const index = slots.length
      slots.push(val)
      return `${sentinel}${index}\uE001`
    })
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!skeleton) return ''
  const restored = skeleton.replace(
    new RegExp(`${sentinel}(\\d+)\uE001`, 'g'),
    (_, index) => slots[Number(index)],
  )
  return `${restored}\n`
}
