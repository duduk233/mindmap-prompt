# dsh-plugin-mindmap-prompt

DeepSeek Harness（`dsh`）插件：在输入框旁用思维导图与矩阵表把模糊需求拆成具体提示词，支持实时流式生长与一键填回/发送。

> 完整的产品定位、核心工作流与自定义提示词说明请参见仓库根目录 [`README.md`](../../README.md)。

## 安装与卸载

需要 **Node.js 22.19+** 和已安装的 `dsh`。

### 通过 npm 安装（推荐）

```sh
dsh plugin --profile web add dsh-plugin-mindmap-prompt
dsh --profile web
```

Desktop 版可在应用的插件管理页直接输入 `dsh-plugin-mindmap-prompt` 安装（或填写本地 `./packages/dsh` 目录）。

### 从源码构建安装

```sh
# 在 mindmap-prompt 仓库根目录安装依赖并构建
npm ci
npm run build -w dsh-plugin-mindmap-prompt

# 安装到 dsh Web 并启动
dsh plugin --profile web add ./packages/dsh
dsh --profile web
```

卸载：

```sh
dsh plugin --profile web remove dsh-plugin-mindmap-prompt
```

## 宿主入口与特性

- **打开方式**：点击会话输入框左下角 **「提示导图」** 按钮；可先在输入框内划选关键词再点击自动带入。
- **实时流式**：AI 展开、矩阵生成、追问对话（`chat`）与润色通过 NDJSON 实时流式返回，推理模型会在底部胶囊与 AI 对话抽屉展示可折叠的思考过程。
- **设置同步**：在 **设置 → 提示导图** 或 **插件 → dsh-plugin-mindmap-prompt** 配置默认模型、管理模板库与编辑提示词模板；编辑器右上角可单独覆盖当前会话模型。
- **存储位置**：模板、历史、会话背景、设置与自定义提示词（`prompts/*.md`）默认保存在 `$DSH_HOME/mindmap-prompt/`（未设时为 `~/.dsh/mindmap-prompt/`）；未发送的编辑草稿保存在浏览器 `localStorage`（保留最近 50 个会话）。

## 可选配置文件

可在 profile 的 `cordis.patch.yml`（如 `~/.dsh/profiles/web/cordis.patch.yml`）中预设参数：

```yaml
- id: mindmap-prompt
  config:
    provider: deepseek-official   # 可选，需与 model 成对填写
    model: deepseek-chat          # 可选
    reasoningEffort: low          # 可选
    maxTokens: 8192               # 单次输出上限（256–65536）
    timeoutMs: 120000             # 单次调用超时毫秒数（5000–600000）
    dataDir: /abs/path/to/data    # 可选，必须为绝对路径
```

## 本地开发

```sh
npm run dev -w dsh-plugin-mindmap-prompt
npm test -w dsh-plugin-mindmap-prompt
npm pack -w dsh-plugin-mindmap-prompt
```

## License

[MIT](./LICENSE)
