import {
  Command, ComposerPill, MenuItem, Panel, Plugin, SettingsPage, Style, createKeyed,
} from '@opencode/plugin/gui'
import { Show, createEffect, createRenderEffect, createSignal, onCleanup } from 'solid-js'
import React, { createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { bindReact } from '@mindmap-prompt/editor/react.js'
import { archiveIfSent } from '@mindmap-prompt/editor/archive.js'
import { readTextSelection } from '@mindmap-prompt/editor/clipboard.js'
import { L, getLocale, subscribeLocale } from '@mindmap-prompt/editor/i18n.js'
import { disposePersistence } from '@mindmap-prompt/editor/store.js'
import { Editor } from '@mindmap-prompt/editor/Editor.jsx'
import { SettingsPage as EditorSettingsPage } from '@mindmap-prompt/editor/SettingsPage.jsx'
import { firstPromptFromText } from '@mindmap-prompt/core/conversation.js'
import css from '@mindmap-prompt/editor/styles.css?inline'
import { ID, Mindmap, STANDALONE } from './rpc.js'
import { bindTransport, createPluginReadyGate, generateWithProgress } from './client/api.js'
import { installNewSessionPill } from './client/new-session-pill.js'
import layoutCSS from './client/layout.css?inline'

const TAB = 'workspace'
const titleText = () => L('提示导图', 'Mindmap Prompt')

function ReactView(props) {
  const container = document.createElement('div')
  container.setAttribute('data-mmp-undo-scope', '')
  const root = createRoot(container)
  createRenderEffect(() => {
    container.className = `mmp-desktop ${props.layout} ${props.ctx.appearance.mode() === 'dark' ? 'mmp-dark' : ''}`
    root.render(h(props.component, props.values()))
  })
  onCleanup(() => root.unmount())
  return container
}

function isLocal(session) {
  return session?.server.id === 'sidecar' && !session.pending
}

function modelChoice(composer) {
  const model = composer?.model()
  if (!model) return undefined
  return {
    provider: model.providerID,
    model: model.modelID,
    ...model.variant ? { reasoningEffort: model.variant } : {},
  }
}

/**
 * Read the session's oldest user message through the OpenCode client instead of
 * the active (post-compaction) context, so the first prompt survives compaction.
 */
function createSessionFirstPrompt(getSession, getClient) {
  const [state, setState] = createSignal({ sessionId: '', text: '' })
  let request = 0
  createEffect(() => {
    const sessionId = getSession()?.id ?? ''
    const client = getClient()
    const seq = ++request
    setState({ sessionId, text: '' })
    if (!sessionId || typeof client?.message?.list !== 'function') return
    client.message.list({ sessionID: sessionId, order: 'asc', type: 'user', limit: 1 }).then(
      result => {
        if (seq !== request) return
        const first = result?.data?.find(message => message?.type === 'user')
        setState({ sessionId, text: firstPromptFromText(first?.text) })
      },
      () => {},
    )
  })
  return () => {
    const current = state()
    return current.sessionId === (getSession()?.id ?? '') ? current.text : ''
  }
}

function Workbench(props) {
  const { ctx } = props
  const latest = { session: undefined, composer: undefined, close: undefined }
  const firstPrompt = createSessionFirstPrompt(() => props.session, () => ctx.client)
  const copyText = text => ctx.system.copy(text)
  const getModel = () => ctx.sessions.current()?.key === latest.session?.key ? modelChoice(latest.composer) : undefined
  const onDeliver = async (text, mode) => {
    const { session, composer } = latest
    if (!session) {
      const [directory] = await ctx.desktop?.pick({ directory: true, title: L('选择新会话的工作目录', 'Select working directory for new session') }) ?? []
      if (!directory) return false
      ctx.layout.draft({ server: 'sidecar', directory, prompt: text })
      return true
    }
    if (ctx.sessions.current()?.key !== session.key || !composer?.quotable()) {
      throw new Error(L('当前会话不可写入：请切回原会话或退出终端命令模式', 'Current session is not writable: switch back to the session or exit shell mode'))
    }
    if (mode === 'send') {
      const delivery = composer.delivery()
      if (!delivery) throw new Error(L('当前会话暂时不能发送，请稍后重试', 'Session cannot send right now; please try again shortly'))
      await session.server.client.session.prompt({
        sessionID: session.id,
        text,
        delivery: delivery === 'queue' ? 'queue' : 'steer',
        metadata: { source: ID },
      })
      return true
    }
    composer.setText(text)
    return true
  }
  const afterDeliver = () => {
    if (latest.close) latest.close()
    else latest.composer?.focus()
  }

  const values = () => {
    const session = props.session
    const composer = session ? ctx.screen.current()?.composer : undefined
    latest.session = session
    latest.composer = composer
    latest.close = props.close
    const sessionId = session?.id ?? STANDALONE
    const canSend = composer?.delivery() !== undefined && composer?.quotable() === true
    const historicalFirstPrompt = firstPrompt()
    return {
      key: sessionId,
      sessionId,
      context: session ? {
        draft: composer?.text(),
        title: session.server.data.session.get(sessionId)?.title,
        workspace: session.directory,
        ...historicalFirstPrompt ? { firstPrompt: historicalFirstPrompt } : {},
        ...props.selection ? { selection: props.selection } : {},
      } : { ...props.selection ? { selection: props.selection } : {} },
      embedded: props.layout === 'mmp-panel',
      largeWindow: props.largeWindow,
      onToggleSize: props.onToggleSize,
      standalone: !session,
      ...!session ? {
        fillLabel: L('新建会话草稿', 'New session draft'),
        fillTitle: L('选择工作目录，将提示词填入新的会话草稿', 'Pick a working directory and insert this prompt into a new session draft'),
      } : {},
      canSend,
      sendTitle: L('只发送这段提示词；输入框原有内容和附件保留在草稿中', 'Send only this prompt; existing composer draft and attachments stay intact'),
      copyText,
      getModel,
      onDeliver,
      afterDeliver,
    }
  }
  return <ReactView ctx={ctx} layout={props.layout} component={Editor} values={values} />
}

export default Plugin.define({
  setup(ctx) {
    bindReact(React)
    const pluginReady = createPluginReadyGate()
    bindTransport(async (method, payload, requestSignal, onRoute) => {
      const session = ctx.sessions.current()
      const sessionId = payload.body.sessionId
      const location = isLocal(session) && (!sessionId || sessionId === session.id)
        ? { directory: session.directory }
        : undefined
      const client = ctx.client
      const signal = requestSignal ? AbortSignal.any([ctx.signal, requestSignal]) : ctx.signal
      const callRpc = () => method === 'generate'
        ? generateWithProgress(client, payload, { signal, location }, onRoute)
        : client.rpc(Mindmap)[method](payload, { signal, location })
      await pluginReady.ensure(client, location, signal)
      try {
        return await callRpc()
      } catch (error) {
        if (error?.type !== 'rpc.not_found' && error?.type !== 'rpc.unavailable') throw error
        pluginReady.invalidate(location)
        await pluginReady.ensure(client, location, signal)
        return callRpc()
      }
    })
    ctx.add(Style, `${css}\n${layoutCSS}`)
    const [activeDialog, setActiveDialog] = createSignal(false)
    const [largeWindow, setLargeWindow] = createSignal(true)
    const [locale, setLocaleSignal] = createSignal(getLocale())
    const offLocale = subscribeLocale(() => setLocaleSignal(getLocale()))
    const tTitle = () => {
      locale()
      return titleText()
    }

    const open = () => {
      if (activeDialog()) return
      const selection = readTextSelection()
      const current = ctx.sessions.current()
      const session = isLocal(current) && ctx.screen.current()?.composer.quotable() ? current : undefined
      setActiveDialog(true)
      ctx.dialogs.open(dialog => {
        onCleanup(() => setActiveDialog(false))
        if (session) {
          createKeyed(() => ctx.sessions.current()?.visit ?? null, visit => {
            if (visit !== session.visit) dialog.close()
          }, { otherwise: dialog.close })
        }
        return (
          <ctx.ui.Dialog title={tTitle()} size={largeWindow() ? 'x-large' : 'large'}>
            <Workbench
              ctx={ctx}
              layout="mmp-dialog"
              session={session}
              selection={selection}
              largeWindow={largeWindow()}
              onToggleSize={() => setLargeWindow(value => !value)}
              close={() => {
                dialog.close()
                if (session && ctx.sessions.current()?.key === session.key) ctx.screen.current()?.composer.focus()
              }}
            />
          </ctx.ui.Dialog>
        )
      })
    }

    const newSessionPill = installNewSessionPill({
      onOpen: open,
      label: tTitle(),
      title: tTitle(),
    })
    createEffect(() => {
      const text = tTitle()
      newSessionPill.update(text, text)
    })

    ctx.add(Command, {
      id: 'open',
      title: L('打开提示导图', 'Open Mindmap Prompt'),
      keywords: 'mindmap matrix prompt 导图 矩阵',
      section: 'prompt',
      slash: { name: 'mindmap' },
      editable: true,
      bind: 'mod+shift+m',
      run: open,
    })
    ctx.add(ComposerPill, {
      id: TAB,
      show: ({ session, screen }) => isLocal(session) && screen.composer.quotable()
        ? { label: tTitle(), icon: 'file-tree', title: tTitle(), run: open }
        : undefined,
    })
    ctx.add(Panel, {
      id: TAB,
      region: 'side',
      width: 710,
      list: ({ session, open }) => isLocal(session) && open.includes(TAB)
        ? [{ id: TAB, title: tTitle(), closable: 'compact', fallback: true }]
        : [],
      render: props => (
        <Show when={!activeDialog() && isLocal(props.session)}>
          <Workbench ctx={ctx} layout="mmp-panel" session={props.session} />
        </Show>
      ),
    })
    ctx.add(MenuItem, () => {
      const session = ctx.sessions.current()
      if (!isLocal(session)) return undefined
      const key = `${ctx.id}:${TAB}`
      return {
        menu: 'session.panel',
        id: TAB,
        title: tTitle(),
        icon: 'file-tree',
        opened: ctx.layout.state(key, session) !== 'closed',
        run: () => ctx.layout.open(key, session, { tab: 'select' }),
      }
    })
    ctx.add(SettingsPage, {
      id: TAB,
      title: titleText(),
      icon: 'file-tree',
      render: () => <ReactView ctx={ctx} layout="mmp-settings" component={EditorSettingsPage} values={() => ({})} />,
    })

    createKeyed(() => ctx.servers.get('sidecar')?.data, data => {
      onCleanup(data.on('session.inbox.enqueued', event => {
        const { sessionID, item } = event.data
        if (item.type !== 'user' || item.payload.metadata?.source === ID) return
        archiveIfSent(sessionID, item.payload.text)
      }))
    })

    return () => {
      newSessionPill.dispose()
      offLocale()
      disposePersistence()
    }
  },
})
