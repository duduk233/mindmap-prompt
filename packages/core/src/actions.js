/**
 * Single browser-safe source of truth for workspace and generation RPC actions.
 */

export const WORKSPACE_ACTIONS = Object.freeze([
  'models',
  'settings',
  'save-settings',
  'session-model',
  'save-session-model',
  'session-context',
  'save-session-context',
  'session-background',
  'save-session-background',
  'templates',
  'save-template',
  'delete-template',
  'prompts',
  'save-prompt',
  'reset-prompt',
  'history',
  'save-history',
  'delete-history',
])

export const GENERATION_ACTIONS = Object.freeze([
  'suggest',
  'matrix',
  'compose',
  'chat',
])
