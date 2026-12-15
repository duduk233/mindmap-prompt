<div align="center">

<img src="docs/cover.png" alt="提示导图 · Mindmap Prompt" width="100%" />

# 提示导图 · Mindmap Prompt

**用思维导图来写 AI 提示词**

**简体中文** · [English](README.en.md)

[为什么做](#为什么做) · [核心能力](#核心能力) · [快速开始](#快速开始) · [项目架构](#项目架构)

</div>

---

**提示导图**是一款集成在 AI 应用内的提示词优化插件。对于复杂的长提示词，纯文本只有一个线性层次，不妨改用结构清晰的**思维导图**来组织，输入给模型作为提示词。面对复杂需求，可以拆解成树形结构，方便梳理思路；对于难以量化的需求，支持让 AI 展开具体维度与参考选项，帮你把模糊的感觉落成结构化的清晰表达。

## 为什么做

面对复杂或偏主观的需求时，直接在单一聊天框里堆砌长段文字很难写清楚：维度之间容易纠缠、边界容易遗漏；而只写一句模糊要求，模型又会落回千篇一律的「AI 默认模板」。

**用思维导图写提示词**，把一维的文本输入框升级成二维的树状画布——你可以像画大纲一样并行展开风格、约束、结构与细节，写不出来的分支随时让 AI 帮你展开或补全，确认后再整合成一段精准的提示词发给 AI。

| 线性聊天框手写提示词 | 用「提示导图」组织后再发送 |
|---|---|
| 一句话太模糊（「把这个看板做得更有高级感」），AI 只能给默认答案 | 用分支一次摊开 **布局网格 / 表面质感 / 配色主次 / 排除项**，结构一目了然 |
| 几十条细节挤在一段话里，改一个条件要通篇重写 | **节点即文本**，像改 XMind 一样增删、拖拽、局部修改，互不打架 |
| 边聊边打磨提示词，把主对话历史刷得又长又乱 | 拆解、对比润色与追问全在旁路完成，**主聊天流只留下你真正发出的定稿** |

```text
                       ┌─ 布局骨架 ──▶ 瑞士国际主义网格
                       ├─ 表面质感 ──▶ 暖灰纸感 #F3F1EC + 1px 细线，无投影
「看板做得高级一点」 ──┼─ 配色主次 ──▶ 炭黑正文 #18181B + 唯一信号橙 #EA580C
                       ├─ 明确边界 ──▶ 不要蓝紫渐变与毛玻璃悬浮卡片
                       └─ 其余细节 ──▶ ✦ 交给 AI 决定（顺着已定结构补全，勿回退默认）
```

## 核心能力

- **思维导图写提示词** — **节点即文本**，支持 **XMind 双向复制粘贴**（及 Markdown / Markmap / 思绪大纲互导），可从输入框划选主题或导入骨架模板起稿；自由增删、移动与复制多选分支，随时按需让 AI 展开维度或对局部留白标注「交给 AI 决定」。顶部**背景**可按需插入输入框内容、会话最早的第一段提示词与会话上下文，其中第一段提示词取整个会话最早的用户消息（即使会话已压缩），直接写入背景文本，不使用占位符。
- **非破坏性润色与侧边 AI 对话** — **AI 润色**以「润色建议 / 对比改动 / 原稿」视图对照审查，确认采用才生效；左下角常驻 **AI 对话**抽屉支持多会话切换，随时追问生成依据或让 AI 直接增改导图节点。
- **旁路执行与模板沉淀** — 拆解、对话与润色均走旁路，主聊天流只留定稿；全视图统一撤销栈与最近历史自动归档，一键保存纯骨架模板反复复用。
- **多维矩阵表** — 面对多状态、多页面、多角色的对齐需求，可切换二维表格逐项对齐（支持与 Excel、Numbers、飞书及 Markdown 表格双向粘贴），并自由选择按导图、表格或双视图输出；AI 起草内容采用前按空白处理。
- **零侵入定制** — 全部快捷键内置于画布右下角 **`?`** 帮助面板；提示词模板（`output` / `polish` / `guide` / `map-rules` / `table-rules`）可在插件设置中直接编辑并即时生效。

## 快速开始

环境要求：**Node.js 22.19+**，选择当前适配的宿主接入你的 AI 软件：

| 适配宿主 | 打开方式 | 宿主专项说明 |
|---|---|---|
| **OpenCode Desktop**（`2.4.3+`） | 输入框上方 **「提示导图」**（含新会话草稿）、`/mindmap` 或 `⌘⇧M` | [packages/opencode/README.md](packages/opencode/README.md) |
| **DeepSeek Harness**（`dsh`） | 输入框左下角 **「提示导图」**（支持划选关键词带入，流式生长） | [packages/dsh/README.md](packages/dsh/README.md) |

<details open>
<summary><b>OpenCode Desktop 安装步骤</b></summary>

```sh
git clone https://github.com/duduk233/mindmap-prompt.git
cd mindmap-prompt
npm ci
npm run build -w opencode-plugin-mindmap-prompt
```

将 `packages/opencode` 的**绝对路径**写入 `~/.config/opencode/opencode.json(c)`：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/path/to/mindmap-prompt/packages/opencode"]
}
```

</details>

<details open>
<summary><b>DeepSeek Harness（dsh）安装步骤</b></summary>

**方式一：通过 npm 包直接安装（推荐）**

```sh
dsh plugin --profile web add dsh-plugin-mindmap-prompt
dsh --profile web
```

> Desktop 版也可在应用的插件管理页直接搜索或输入 `dsh-plugin-mindmap-prompt` 安装。

**方式二：从源码本地构建安装**

```sh
git clone https://github.com/duduk233/mindmap-prompt.git
cd mindmap-prompt
npm ci
npm run build -w dsh-plugin-mindmap-prompt
dsh plugin --profile web add ./packages/dsh
dsh --profile web
```

</details>

## 项目架构

采用 npm Workspaces 组织，遵循**「共享核心 + 宿主薄适配」**原则，方便接入新的 AI 软件：

```text
mindmap-prompt/
├── packages/
│   ├── core/       纯函数数据模型、渲染与大纲/表格互导、AI 协议与 Node 持久化/Host 核心
│   ├── editor/     两端共用的 React 导图 / 矩阵表 / 润色对比 / AI 对话 / 设置工作台
│   ├── dsh/        DeepSeek Harness 插件适配（NDJSON 实时流式）
│   └── opencode/   OpenCode Desktop 插件适配（RPC 与旁路生成）
└── scripts/        仓库发布清单校验（verify.mjs）与构建清理（clean.mjs）
```

常用开发命令：

```sh
npm run check                                   # 运行全部单元测试、双端构建与产物校验
npm run dev -w dsh-plugin-mindmap-prompt        # 监听构建 dsh 版
npm run dev -w opencode-plugin-mindmap-prompt   # 监听构建 OpenCode 版
npm run clean                                   # 清理 dist/、test/.build/ 与打包产物
```

欢迎阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解模块边界与提交流程。本项目基于 [MIT License](LICENSE) 开源。
