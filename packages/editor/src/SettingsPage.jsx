/**
 * Combined plugin settings page shared by all host adapters (dsh & OpenCode).
 */
import { h } from './react.js'
import { SettingsCard } from './SettingsCard.jsx'
import { TemplateSettings } from './TemplateSettings.jsx'
import { PromptSettings } from './PromptSettings.jsx'

/** @param {{ view?: 'page' | 'summary' }} props */
export function SettingsPage({ view = 'page' }) {
  if (view === 'summary') return <SettingsCard view="summary" />
  return (
    <div className="mmp-options">
      <SettingsCard view="page" />
      <TemplateSettings />
      <PromptSettings />
    </div>
  )
}
