import { Rpc } from '@opencode/plugin/rpc'
import { GENERATION_ACTIONS, WORKSPACE_ACTIONS } from '@mindmap-prompt/core/actions.js'

export const ID = 'opencode-plugin-mindmap-prompt'
export const STANDALONE = 'standalone'
export const GENERATION_STARTED = 'generationStarted'

function request(actions) {
  return {
    type: 'object',
    required: ['action', 'body'],
    additionalProperties: false,
    properties: { action: { enum: [...actions] }, body: { type: 'object' } },
  }
}

const failed = { failed: { type: 'object', additionalProperties: false } }

export const Mindmap = Rpc.define({
  id: ID,
  methods: {
    workspace: {
      input: request(WORKSPACE_ACTIONS),
      output: {
        type: 'object',
        required: ['value'],
        properties: { value: {} },
        additionalProperties: false,
      },
      errors: failed,
    },
    generate: {
      input: request(GENERATION_ACTIONS),
      output: {
        type: 'object',
        required: ['events'],
        properties: { events: { type: 'array', items: { type: 'object' } } },
        additionalProperties: false,
      },
      errors: failed,
    },
  },
  events: {
    [GENERATION_STARTED]: {
      schema: {
        type: 'object',
        required: ['requestId', 'route'],
        additionalProperties: false,
        properties: {
          requestId: { type: 'string', minLength: 1, maxLength: 64 },
          route: {
            type: 'object',
            required: ['provider', 'model', 'source'],
            additionalProperties: false,
            properties: {
              provider: { type: 'string' },
              model: { type: 'string' },
              reasoningEffort: { type: 'string' },
              source: { type: 'string' },
            },
          },
        },
      },
    },
  },
})
