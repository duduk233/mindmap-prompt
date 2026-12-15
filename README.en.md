<div align="center">

<img src="docs/cover.png" alt="Mindmap Prompt" width="100%" />

# Mindmap Prompt

**Write complex AI prompts as mind maps and matrices**

**English** · [简体中文](README.md)

[Why](#why) · [Key Features](#key-features) · [Quick Start](#quick-start) · [Architecture](#architecture)

</div>

---

**Mindmap Prompt** is an open-source prompt-authoring plugin embedded directly inside AI clients. For complex or subjective tasks, a single 1D chat input quickly turns into an unwieldy wall of prose. Mindmap Prompt upgrades that linear text box into a 2D **mind map and matrix canvas**—break requirements into a clear tree, let AI expand dimensions and concrete options when you are unsure, and assemble a crisp structured prompt before sending it to the model.

## Why

Writing complex, aesthetic, or multi-state requirements in a single chat box pushes you into two bad options: a vague one-liner makes the model regress to generic training defaults (dark mode, purple gradients, glassmorphic cards), while a 300-word paragraph tangles constraints together and clutters your main conversation history with rounds of meta-discussion.

With **Mindmap Prompt**, you lay out style, layout, constraints, and exclusions like an outline, let AI propose concrete candidates for any branch, and keep all exploration out-of-band so your main chat thread stays clean.

| Linear chat input | Authoring with Mindmap Prompt |
|---|---|
| A vague one-liner ("make this dashboard feel cleaner") yields generic AI defaults | Lay out **layout grid / surface / palette / explicit exclusions** as clear branches |
| Dozens of constraints tangled in one paragraph; editing one means re-reading all | **Nodes are text**: drag, reorder, add, or prune branches like XMind |
| Iterating on the prompt pollutes the main conversation history | Expansion, side chat, and diff-based polishing all run out-of-band; **only the final prompt enters the main thread** |

```text
                                ┌─ Layout Grid    ──▶ Swiss international typographic grid
                                ├─ Surface        ──▶ Warm paper #F3F1EC + 1px hairline borders, no shadows
"Make this dashboard cleaner" ──┼─ Color Roles    ──▶ Charcoal text #18181B + single signal orange #EA580C
                                ├─ Exclusions     ──▶ Avoid blue-purple gradients and glassmorphic cards
                                └─ Other Details  ──▶ ✦ Let AI decide (stay consistent with above, no defaults)
```

## Key Features

- **Mind map prompt authoring** — **Nodes are text**, with **two-way XMind copy/paste** (plus Markdown, Markmap, and SimpleMindMap import/export). Seed from selected composer text or a saved template, drag/reorder/multi-select branches, let AI expand dimensions on demand, or mark open branches as **"Let AI decide"**. The **Background** bar can optionally insert the composer draft, the session’s earliest first prompt, and chat context; the first prompt comes from the earliest user message in the whole session (even after compaction) and is written directly into Background text (no placeholder token).
- **Non-destructive AI polish & side chat** — **AI Polish** previews changes in **Proposal / Diff / Original** tabs so nothing overwrites your prompt until you click Accept. A persistent bottom-left **AI Chat** drawer supports multiple threads to ask for rationale or edit map/table items directly.
- **Out-of-band execution & reusable templates** — All AI calls run out-of-band without cluttering the main chat thread. Includes a unified undo/redo stack across views, automatic history archiving, and one-click empty skeleton templates.
- **2D Matrix view** — Switch to a rows × columns matrix for multi-page, multi-role, or multi-state alignment (with two-way copy/paste for **Excel, Numbers, Lark, and Markdown tables**), and export the map, the table, or both. Unaccepted AI cell drafts stay excluded until accepted.
- **Bilingual UI & customizable prompts** — Supports **English** and **Simplified Chinese** (auto-detected from system locale, or switchable in Settings). Built-in shortcut reference (`?`) and live-editable prompt templates (`output`, `polish`, `guide`, `map-rules`, `table-rules`).

## Quick Start

Requirements: **Node.js 22.19+**. Pick your supported host:

| Host | How to open | Host docs |
|---|---|---|
| **OpenCode Desktop** (`2.4.3+`) | **"Mindmap Prompt"** pill above composer (including new-session drafts), `/mindmap`, or `⌘⇧M` | [packages/opencode/README.md](packages/opencode/README.md) |
| **DeepSeek Harness** (`dsh`) | **"Mindmap Prompt"** button at bottom-left of composer (streaming growth + selection seed) | [packages/dsh/README.md](packages/dsh/README.md) |

<details open>
<summary><b>OpenCode Desktop setup</b></summary>

```sh
git clone https://github.com/duduk233/mindmap-prompt.git
cd mindmap-prompt
npm ci
npm run build -w opencode-plugin-mindmap-prompt
```

Add the **absolute path** to `packages/opencode` in `~/.config/opencode/opencode.json(c)`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/path/to/mindmap-prompt/packages/opencode"]
}
```

</details>

<details open>
<summary><b>DeepSeek Harness (dsh) setup</b></summary>

**Option 1: Install from npm (recommended)**

```sh
dsh plugin --profile web add dsh-plugin-mindmap-prompt
dsh --profile web
```

> On Desktop, you can also search or enter `dsh-plugin-mindmap-prompt` in the Plugins page.

**Option 2: Build from source**

```sh
git clone https://github.com/duduk233/mindmap-prompt.git
cd mindmap-prompt
npm ci
npm run build -w dsh-plugin-mindmap-prompt
dsh plugin --profile web add ./packages/dsh
dsh --profile web
```

</details>

## Architecture

Organized as an npm Workspaces monorepo following a **shared core + thin host adapter** pattern so new AI clients can be added easily:

```text
mindmap-prompt/
├── packages/
│   ├── core/       Pure data model, Markdown/matrix renderers, outline/table exchange, AI protocols, i18n, and Node stores/host
│   ├── editor/     Shared React workbench (mind map, matrix table, diff polish, AI chat, settings)
│   ├── dsh/        DeepSeek Harness adapter (NDJSON streaming)
│   └── opencode/   OpenCode Desktop adapter (RPC & out-of-band generation)
└── scripts/        Release hygiene check (verify.mjs) and clean script (clean.mjs)
```

Common development commands:

```sh
npm run check                                   # Run all unit tests, builds, and repo hygiene checks
npm run dev -w dsh-plugin-mindmap-prompt        # Watch build for dsh
npm run dev -w opencode-plugin-mindmap-prompt   # Watch build for OpenCode
npm run clean                                   # Remove dist/, test/.build/, and tarballs
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for module boundaries and contribution guidelines. Released under the [MIT License](LICENSE).
