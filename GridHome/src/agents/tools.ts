import type { Action, PlanStep } from '../kernel/types'
import { clockMinutes } from '../kernel/clockTime'
import { ACTIVITY_ENUM } from './prompt'

const RETURN_AT_DESCRIPTION = 'Clock time you will be back, e.g. "18:30".'

export interface ToolDef {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

const intent = {
  type: 'string',
  description: 'A short English sentence saying why you are doing this.',
}

const params = (props: Record<string, unknown>, required: string[]): Record<string, unknown> => ({
  type: 'object',
  properties: { intent, ...props },
  required: ['intent', ...required],
  additionalProperties: false,
})

const PLAN_DESCRIPTION = 'Do several things in a row (1 to 6 steps) without stopping to decide in between. Each step starts when the previous one ends; walking to another room happens automatically. If something needs your attention, you will be woken before the plan is finished.'

const step = (tool: string, properties: Record<string, unknown>, required: string[] = []) => ({
  type: 'object',
  properties: { tool: { const: tool }, ...properties },
  required: ['tool', ...required],
  additionalProperties: false,
})

export const TOOL_DEFS: ToolDef[] = [
  {
    type: 'function',
    function: {
      name: 'look',
      description: 'Look around the room you are in. Returns your current perception.',
      parameters: params({}, []),
    },
  },
  {
    type: 'function',
    function: {
      name: 'look_at',
      description: 'Look closely at one object in the room.',
      parameters: params({ id: { type: 'string', description: 'Object id.' } }, ['id']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'go_to',
      description: 'Walk to another room. Walking takes one minute per room crossed.',
      parameters: params({ room: { type: 'string', description: 'Room id.' } }, ['room']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'use',
      description: 'Use an object. You automatically walk to its room first if needed.',
      parameters: params({
        id: { type: 'string', description: 'Object id.' },
        action: { type: 'string', description: 'Action id on that object, e.g. boil, load, start, on, off.' },
        params: { type: 'object', description: 'Optional action parameters.', additionalProperties: true },
      }, ['id', 'action']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'do',
      description: 'Commit to an activity for a number of minutes, or until a clock minute.',
      parameters: params({
        activity: { type: 'string', enum: ACTIVITY_ENUM, description: 'One of the closed activity list.' },
        minutes: { type: 'integer', minimum: 1, maximum: 720, description: 'How long to do it.' },
        until: { type: 'integer', minimum: 1, description: 'Do it until this many minutes from now.' },
        object_id: { type: 'string', description: 'Optional object used for the activity.' },
        portions: { type: 'integer', minimum: 1, description: 'For cooking: how many portions to make.' },
      }, ['activity']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'plan',
      description: PLAN_DESCRIPTION,
      parameters: params({
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: 6,
          items: {
            oneOf: [
              step('go_to', { room: { type: 'string' } }, ['room']),
              step('use', {
                id: { type: 'string' }, action: { type: 'string' },
                params: { type: 'object', additionalProperties: true },
              }, ['id', 'action']),
              step('do', {
                activity: { type: 'string', enum: ACTIVITY_ENUM },
                minutes: { type: 'integer', minimum: 1 },
                until: { type: 'integer', minimum: 1 },
                object_id: { type: 'string' },
                portions: { type: 'integer', minimum: 1 },
                room: { type: 'string' },
              }, ['activity']),
              step('say', {
                to: { type: 'string' }, text: { type: 'string' }, shout: { type: 'boolean' },
              }, ['to', 'text']),
              step('write_board', { text: { type: 'string' } }, ['text']),
              step('go_out', {
                purpose: { type: 'string', enum: ['work', 'school', 'shopping', 'social', 'other'] },
                return_at: {
                  type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
                  description: RETURN_AT_DESCRIPTION,
                },
              }, ['purpose', 'return_at']),
            ],
          },
        },
      }, ['steps']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'say',
      description: 'Say something to a person in the same room, or shout to the whole house.',
      parameters: params({
        to: { type: 'string', description: 'Person name, id, or "all".' },
        text: { type: 'string', description: 'What you say.' },
        shout: { type: 'boolean', description: 'Shout so the whole house can hear.' },
      }, ['to', 'text']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_board',
      description: 'Write a note on the kitchen notice board.',
      parameters: params({ text: { type: 'string', description: 'The note.' } }, ['text']),
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_board',
      description: 'Read the kitchen notice board.',
      parameters: params({}, []),
    },
  },
  {
    type: 'function',
    function: {
      name: 'go_out',
      description: 'Leave the house for at least 15 minutes. You are not called while out.',
      parameters: params({
        purpose: { type: 'string', enum: ['work', 'school', 'shopping', 'social', 'other'] },
        return_at: {
          type: 'string', pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
          description: RETURN_AT_DESCRIPTION,
        },
      }, ['purpose', 'return_at']),
    },
  },
]

export const TOOL_NAMES = new Set(TOOL_DEFS.map((t) => t.function.name))

/**
 * D-91: `look` is not offered to the agents.  Every wake already starts with the
 * full perception, and tool results describe each change, so a bare `look`
 * only repeated the prompt (about a quarter of all calls in X1″b).  The kernel
 * still accepts it.
 */
export function toolsFor(): ToolDef[] {
  return TOOL_DEFS.filter((t) => t.function.name !== 'look')
}

function str(args: Record<string, unknown>, key: string, fallback = ''): string {
  const v = args[key]
  return typeof v === 'string' ? v : fallback
}

function num(args: Record<string, unknown>, key: string): number | undefined {
  const v = args[key]
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined
}

export function toAction(name: string, args: Record<string, unknown>): Action {
  const intentText = str(args, 'intent')
  if (!intentText.trim()) throw new Error('Every tool call needs a non-empty intent.')
  switch (name) {
    case 'look':
      return { type: 'look', intent: intentText }
    case 'look_at':
      return { type: 'look_at', id: str(args, 'id'), intent: intentText }
    case 'go_to':
      return { type: 'go_to', room: str(args, 'room'), intent: intentText }
    case 'use':
      return {
        type: 'use', id: str(args, 'id'), action: str(args, 'action'),
        params: (args.params && typeof args.params === 'object' && !Array.isArray(args.params))
          ? args.params as Record<string, unknown> : {},
        intent: intentText,
      }
    case 'do': {
      const until = num(args, 'until')
      return {
        type: 'do', activity: str(args, 'activity'),
        minutes: until ? undefined : (num(args, 'minutes') ?? 15),
        until, objectId: str(args, 'object_id') || undefined,
        portions: num(args, 'portions'), room: str(args, 'room') || undefined,
        intent: intentText,
      }
    }
    case 'plan': {
      if (!Array.isArray(args.steps)) throw new Error('plan needs a steps array.')
      const steps: PlanStep[] = args.steps.map((raw, i) => {
        if (!raw || typeof raw !== 'object') throw new Error(`plan step ${i + 1} is not an object.`)
        const s = raw as Record<string, unknown>
        const tool = str(s, 'tool')
        const p = (s.params && typeof s.params === 'object' && !Array.isArray(s.params))
          ? s.params as Record<string, unknown> : {}
        const missing = (key: string) => {
          throw new Error(`plan step ${i + 1}: ${tool} needs a non-empty ${key}.`)
        }
        switch (tool) {
          case 'go_to': {
            const room = str(s, 'room')
            if (!room) missing('room')
            return { tool, room }
          }
          case 'use': {
            const id = str(s, 'id')
            const action = str(s, 'action')
            if (!id) missing('id')
            if (!action) missing('action')
            return { tool, id, action, params: p }
          }
          case 'do': {
            const activity = str(s, 'activity')
            if (!activity || !ACTIVITY_ENUM.includes(activity)) missing('activity')
            return {
              tool, activity, minutes: s.minutes as number | undefined,
              until: s.until as number | undefined, objectId: s.object_id as string | undefined,
              portions: s.portions as number | undefined, room: s.room as string | undefined,
            }
          }
          case 'say': {
            const to = str(s, 'to')
            const text = str(s, 'text')
            if (!to) missing('to')
            if (!text) missing('text')
            return { tool, to, text, shout: s.shout === true }
          }
          case 'write_board': {
            const text = str(s, 'text')
            if (!text) missing('text')
            return { tool, text }
          }
          case 'go_out': {
            const returnAt = s.return_at
            if (typeof returnAt !== 'string' || clockMinutes(returnAt) === null) {
              throw new Error('return_at must be a clock time like "18:30".')
            }
            return { tool, purpose: s.purpose as string, return_at: returnAt }
          }
          default: throw new Error(`Unknown plan step: ${tool}`)
        }
      })
      return { type: 'plan', steps, intent: intentText }
    }
    case 'say':
      return {
        type: 'say', to: str(args, 'to'), text: str(args, 'text'),
        shout: args.shout === true, intent: intentText,
      }
    case 'write_board':
      return { type: 'use', id: 'board', action: 'write', params: { text: str(args, 'text') }, intent: intentText }
    case 'read_board':
      return { type: 'use', id: 'board', action: 'read', intent: intentText }
    case 'go_out': {
      const returnAt = args.return_at
      if (typeof returnAt !== 'string' || clockMinutes(returnAt) === null) {
        throw new Error('return_at must be a clock time like "18:30".')
      }
      return {
        type: 'go_out', purpose: str(args, 'purpose', 'other'),
        return_at: returnAt, intent: intentText,
      }
    }
    default:
      throw new Error(`Unknown tool: ${name}`)
  }
}
