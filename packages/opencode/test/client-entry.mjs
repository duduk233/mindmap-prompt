import * as React from 'react'
import { bindReact } from '@mindmap-prompt/editor/react.js'
import { bindTransport, createPluginReadyGate, generateWithProgress } from '../src/client/api.js'

bindReact(React)
bindTransport()

export { bindTransport, createPluginReadyGate, generateWithProgress }
export { generate } from '@mindmap-prompt/editor/api.js'
export { Editor } from '@mindmap-prompt/editor/Editor.jsx'
export { SettingsPage } from '@mindmap-prompt/editor/SettingsPage.jsx'
