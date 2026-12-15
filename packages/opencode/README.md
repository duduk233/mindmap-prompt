# opencode-plugin-mindmap-prompt

OpenCode Desktop（`gui-experimental`）插件：在对话旁用思维导图与矩阵表把模糊需求拆成具体提示词，直接填回或发送到当前会话。

> 完整的产品定位、核心工作流与自定义提示词说明请参见仓库根目录 [`README.md`](../../README.md)。

## 本地安装

需要 **OpenCode Desktop 2.4.3+** 与 **Node.js 22.19+**。

```sh
cd /path/to/mindmap-prompt
npm ci
npm run build -w opencode-plugin-mindmap-prompt
```

将 `packages/opencode` 的**绝对路径**加入 `~/.config/opencode/opencode.json(c)` 的 `plugins` 数组：

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/path/to/mindmap-prompt/packages/opencode"]
}
```

在 Desktop 的 **设置 → 扩展 → 插件** 确认加载成功。

## 宿主入口与特性

- **打开方式**：在已创建的本地会话中点击输入框上方的 **提示导图**、运行 `/mindmap`、按 `⌘⇧M`（Windows/Linux 为 `Ctrl+Shift+M`），或从会话侧栏 **+** 菜单以侧栏面板打开；新建会话草稿的输入框上方同样显示 **提示导图** 入口。
- **独立工作台**：首次发送前的原生草稿暂不提供输入框读写 API，在新建会话草稿页点击 **提示导图**（或通过命令面板、快捷键）会打开独立工作台，完成后点击 **新建会话草稿** 并选择工作目录即可。
- **发送行为**：**直接发送**只提交生成的提示词，保留输入框原有草稿与附件；如需连同附件一起发送，请先点 **填入输入框** 再手动发送。打开弹窗时会自动读取当前选中的文本作为初始主题（若未选中，可在空画布点 **从输入框选词** 划选）；会话联动仅针对本地 sidecar 服务。
- **旁路生成**：复用 OpenCode 模型连接，不调用会话工具、不写进聊天记录。OpenCode 整段返回导图展开、矩阵生成、追问对话（`chat`）与润色建议；导图与矩阵生成完成后会在 AI 对话抽屉附带简短的「生成依据」。
- **存储位置**：模板、历史、会话背景、设置与自定义提示词（`prompts/*.md`）默认保存在 `$XDG_DATA_HOME/opencode/mindmap-prompt`（默认 `~/.local/share/opencode/mindmap-prompt`）；未发送的编辑草稿保存在 `localStorage`（保留最近 50 个会话）。

## 可选插件参数

在 `opencode.json(c)` 的 `plugins` 数组中使用对象形式 `{ "package": "/绝对路径", "options": { ... } }`，支持：
- `dataDir`：绝对路径，覆盖默认数据目录；
- `timeoutMs`：单次调用超时毫秒数（`5000–600000`，默认 `120000`）；
- `provider`、`model`（成对填写）与可选 `reasoningEffort`（OpenCode 模型变体 ID）。

## 开发与验证

```sh
npm run dev -w opencode-plugin-mindmap-prompt
npm test -w opencode-plugin-mindmap-prompt
npm run build -w opencode-plugin-mindmap-prompt
node packages/opencode/scripts/smoke.mjs /path/to/opencode-v2
```

## License

[MIT](./LICENSE)
