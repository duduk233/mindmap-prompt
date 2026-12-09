# 参与贡献 · Contributing

欢迎为**提示导图（Mindmap Prompt）**提交 Issue 和 Pull Request。本文档介绍仓库分层、本地验证流程与提交规范。

## 环境要求

- **Node.js 22.19+**（仓库根目录提供 `.node-version`）
- **npm 10+**（使用根工作区 `npm ci` 安装一次依赖即可）

```sh
npm ci
npm run check
```

## 目录与职责边界

本项目采用 npm Workspaces Monorepo，遵循「共享核心 + 宿主薄适配」原则：

| 包 | 目录 | 职责与边界 |
|---|---|---|
| `@mindmap-prompt/core` | `packages/core` | 纯函数数据模型与树表操作（`model.js`）、Markdown/矩阵渲染与输出源裁决（`render.js`）、大纲与表格互导（`map-exchange.js` / `matrix-exchange.js`）、草稿与分词（`draft.js`）、模型路由与报错（`model-route.js` / `error.js`）、公共动作与 HTML/异步原语（`actions.js` / `html.js` / `async.js`）、提示词构建、流式 JSON Lines 解析、画布事件应用与生成执行器（`ai-protocol.js` / `prompts.js` / `suggest.js` / `compose.js` / `matrix.js` / `chat.js` / `generation.js` / `conversation.js`），以及两端共用的 Node 持久化与 Host 控制器（`src/node/`、`host.js`）。**不依赖任何宿主或 DOM。** |
| `@mindmap-prompt/editor` | `packages/editor` | 两端共用的 React 思维导图（`MindMap.jsx` / `MindMapTopic.jsx` / `MindMapOverlays.jsx` / `mindmapLayout.js` / `useMindMapPointers.js`）/ 矩阵表（`Grid.jsx`）/ 非破坏性润色对比（`diff.js`）/ AI 对话与流式动作（`AiDock.jsx` / `chatStore.js` / `useChatAndPolish.js` / `useAiStream.js`）/ 文档状态与撤销栈（`store.js`）/ 动作工厂（`createMapActions.js` / `createMatrixActions.js`）/ UI 原语、模板历史检索与设置（`uiPrimitives.js` / `LibraryPicker.jsx` / `StarterPanels.jsx` / `WorkspaceChrome.jsx` / `SettingsPage.jsx`）。通过 `api.js` 注入宿主传输适配器，**不直接耦合 dsh 或 OpenCode API。** |
| `dsh-plugin-mindmap-prompt` | `packages/dsh` | DeepSeek Harness（Cordis）插槽接入、输入框联动与 NDJSON 实时流式调用。 |
| `opencode-plugin-mindmap-prompt` | `packages/opencode` | OpenCode Desktop（`gui-experimental`）入口、RPC 服务与旁路生成适配。 |

**修改原则**：
- 能在 `core` 或 `editor` 解决的通用逻辑，不要在 `dsh` 和 `opencode` 各复制一份。
- 涉及提示词或解析契约修改时，同步留意 `packages/core/test/core.test.mjs` 中的结构校验（如 `suggestSystemPrompt()` / `createSuggestParser` 的节点 JSON Lines 契约、`polish` 需保留 `{{decide_marker}}` 所在独立行）。
- 测试只覆盖长期有效的核心不变量与宿主集成边界，避免在不同宿主间重复拷贝共享逻辑测试，也不写依赖具体文案或样式选择器的一次性回归测试。
- 两端插件共用根仓库的 `LICENSE`，不要只改其中一份（`npm run verify` 会校验三份许可证完全一致）。

## 日常开发命令

```sh
# 运行全部测试 + 构建 + 仓库卫生检查（提交 PR 前必跑）
npm run check

# 单独运行某个包的测试或开发监听
npm test -w @mindmap-prompt/core
npm run dev -w dsh-plugin-mindmap-prompt
npm run dev -w opencode-plugin-mindmap-prompt

# OpenCode V2 隔离冒烟测试（无需 API key，需提供本地 opencode-v2 路径）
node packages/opencode/scripts/smoke.mjs /path/to/opencode-v2

# 清理所有生成的 dist/、test/.build/ 和 *.tgz
npm run clean
```

## 代码风格

- 遵循根目录 `.editorconfig`：UTF-8、LF 换行、2 空格缩进、无多余尾随空格。
- 保持纯 ESM（`"type": "module"`）与无分号风格，公共函数补充简洁的 JSDoc 类型注释。
- `packages/core` 尽量保持零冗余依赖，所有数据变更函数保持不可变（immutable）。

## 提交 PR 前检查

1. `npm run check` 全部通过；
2. 若改动涉及发布产物结构，执行 `npm pack --dry-run -w dsh-plugin-mindmap-prompt` 和 `npm pack --dry-run -w opencode-plugin-mindmap-prompt` 确认没有泄漏测试文件或临时产物；
3. 更新受影响的文档（根 `README.md` 或对应宿主 README）。
