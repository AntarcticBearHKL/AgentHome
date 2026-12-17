import type {
  Action, AgentController, ControllerContext, HouseConfig, WorldView,
} from '../kernel/types'
import { FURNITURE } from '../kernel/catalog'
import { clockMinutes } from '../kernel/clockTime'
import { isCommitment } from '../kernel/commitment'
import { assertNoBanned } from './audit'
import { eventLines, type EventId } from './events'
import { houseDescription, perceptionText } from './perception'
import { systemPrompt } from './prompt'
import type { ChatMessage, ModelClient } from './model'
import { TOOL_DEFS, toAction } from './tools'

/** T13: a whole-day household schedule is written once, then executed without a model. */
const SCHEDULE_TOOLS = ['look_at', 'go_to', 'use', 'do', 'say', 'write_board', 'read_board', 'go_out']

const SCHEDULE_SCHEMA = `Return only one JSON object keyed by every resident ID (IDS). Each value is a chronological nonempty array of
{"time": "HH:MM", "tool": "look_at|go_to|use|do|say|write_board|read_board|go_out", "args": {}, "intent": "..."}.
The day starts at 04:00 and ends at the next 04:00. Times use the same clock. Every item needs a short intent.
For do, give minutes. For timed objects include their use steps. Include sleep when appropriate. No later revisions are possible.`

interface ScheduleItem {
  minute: number
  tool: string
  args: Record<string, unknown>
  intent: string
}

function scheduleToolText(): string {
  return TOOL_DEFS.filter((t) => SCHEDULE_TOOLS.includes(t.function.name)).map((t) => {
    const p = t.function.parameters as {
      properties?: Record<string, { type?: string; description?: string; enum?: unknown[] }>
      required?: string[]
    }
    const props = Object.entries(p.properties ?? {}).filter(([k]) => k !== 'intent')
    const args = props.map(([k, v]) => {
      const req = (p.required ?? []).includes(k) ? '' : ' (optional)'
      const values = v.enum ? ` One of: ${v.enum.join(', ')}.` : ''
      return `    ${k}${req}: ${v.type ?? 'value'}. ${v.description ?? ''}${values}`.trimEnd()
    })
    return [`- ${t.function.name}: ${t.function.description}`, ...args].join('\n')
  }).join('\n')
}

function scheduleClock(text: string): number | null {
  const clock = clockMinutes(text)
  if (clock === null) return null
  return (clock - 4 * 60 + 1440) % 1440
}

function parseSchedule(text: string, ids: string[]): Map<string, ScheduleItem[]> | null {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()
  let raw: unknown
  try {
    raw = JSON.parse(cleaned)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  if (Object.keys(obj).sort().join('|') !== [...ids].sort().join('|')) return null
  const out = new Map<string, ScheduleItem[]>()
  for (const id of ids) {
    const value = obj[id]
    if (!Array.isArray(value) || value.length === 0) return null
    const items: ScheduleItem[] = []
    for (const entry of value) {
      if (!entry || typeof entry !== 'object') return null
      const e = entry as Record<string, unknown>
      const minute = scheduleClock(String(e.time ?? ''))
      if (minute === null) return null
      const tool = String(e.tool ?? '')
      if (!SCHEDULE_TOOLS.includes(tool)) return null
      const intent = String(e.intent ?? '')
      if (!intent.trim()) return null
      const args = e.args && typeof e.args === 'object' && !Array.isArray(e.args)
        ? e.args as Record<string, unknown> : {}
      items.push({ minute, tool, args, intent })
    }
    items.sort((a, b) => a.minute - b.minute)
    out.set(id, items)
  }
  return out
}

/** One joint plan per household; each member then executes their own list without another model call. */
export class OneShotController implements AgentController {
  name = 'oneshot'
  private readonly plans = new Map<string, ScheduleItem[]>()
  private readonly index = new Map<string, number>()
  private readonly last = new Map<string, string>()
  private readonly ids: string[]
  private generated = false
  private failed = false
  private generating: Promise<void> | null = null

  constructor(
    private readonly config: HouseConfig,
    private readonly client: ModelClient,
    private readonly options: { event?: EventId } = {},
  ) {
    this.ids = config.people.filter((p) => p.age >= 12).map((p) => p.id)
  }

  private messages(ctx: ControllerContext): ChatMessage[] {
    const people = this.config.people.filter((p) => p.age >= 12)
    const residents = people.map((p) => [
      p.id,
      ...systemPrompt(this.config, p).split('\n').slice(0, 2),
      perceptionText(ctx.world, p.id),
    ].join('\n'))
    const objects = this.config.objects.map((o) => {
      const actions = FURNITURE[o.type]?.actions ?? []
      return `${o.id} in ${o.roomId}: ${actions.map((a) => a.id + (a.params ? `(${Object.keys(a.params).join(',')})` : '')).join(', ')}`
    })
    const system = [
      'Plan an ordinary day jointly for the people who live in this home.',
      ...eventLines(this.options.event, this.config.date),
      'Write the entire household schedule once, from 04:00 to the next 04:00. Include the specific household objects they use, their actions, and their ordinary activities, outings, and sleep. Coordinate shared resources. No later revisions are possible.',
    ].join('\n')
    const user = [
      residents.join('\n\n'),
      houseDescription(ctx.world, people[0]!.id),
      objects.join('\n'),
      scheduleToolText(),
      SCHEDULE_SCHEMA.replace('IDS', people.map((p) => p.id).join(', ')),
    ].join('\n\n')
    assertNoBanned(system + '\n' + user)
    return [{ role: 'system', content: system }, { role: 'user', content: user }]
  }

  private async generate(ctx: ControllerContext): Promise<void> {
    if (this.generated || this.failed) return
    if (this.generating) return this.generating
    this.generating = (async () => {
      if (!this.ids.length) {
        this.failed = true
        return
      }
      const messages = this.messages(ctx)
      for (let attempt = 0; attempt < 3; attempt++) {
        const key = `t13:${this.config.seed}:${this.config.date}:${attempt}`
        const response = await this.client.chat(messages, [], key)
        const plan = parseSchedule(response.content, this.ids)
        if (plan) {
          for (const [id, items] of plan) {
            this.plans.set(id, items)
            this.index.set(id, 0)
            this.last.set(id, 'other')
          }
          this.generated = true
          return
        }
        messages.push({ role: 'assistant', content: response.content })
        messages.push({
          role: 'user',
          content: `That was not a valid schedule. Return only the JSON object keyed by every resident ID (${this.ids.join(', ')}).`,
        })
      }
      this.failed = true
      ctx.api?.recordInvalid?.('T13 schedule invalid after 3 attempts')
    })()
    try {
      await this.generating
    } finally {
      this.generating = null
    }
  }

  async decide(ctx: ControllerContext): Promise<Action> {
    const person = ctx.world.people.find((p) => p.id === ctx.personId)
    if (!person) return { type: 'do', activity: 'other', minutes: 15, intent: 'wait' }
    if (!this.generated && !this.failed) await this.generate(ctx)
    if (person.age < 12 || this.failed) {
      return { type: 'do', activity: 'other', minutes: Math.max(1, 1440 - ctx.minute), intent: this.failed ? 'invalid schedule' : 'rule child' }
    }
    const plan = this.plans.get(person.id) ?? []
    let guard = 0
    while (guard++ < 40) {
      const i = this.index.get(person.id) ?? 0
      const item = plan[i]
      if (!item) return this.continuation(ctx, person.id, Math.max(1, 1440 - ctx.minute), 'schedule finished')
      if (item.minute > ctx.minute) {
        return this.continuation(ctx, person.id, Math.max(1, item.minute - ctx.minute), 'until the next schedule item')
      }
      this.index.set(person.id, i + 1)
      let action: Action
      try {
        action = toAction(item.tool, { ...item.args, intent: item.intent })
      } catch (err) {
        ctx.api?.recordDropped(item.tool, item.args, `schedule item rejected: ${(err as Error).message}`)
        continue
      }
      if (isCommitment(action)) {
        const pre = await ctx.api?.check?.(action)
        if (pre && !pre.ok) {
          ctx.api?.recordDropped(item.tool, item.args, `schedule item rejected: ${pre.reason ?? 'not possible'}`)
          continue
        }
        this.last.set(person.id, action.type === 'do' ? action.activity ?? 'other' : 'out')
        return action
      }
      const result = await ctx.api?.execute?.(action)
      if (result && !result.ok) {
        ctx.api?.recordDropped(item.tool, item.args, `schedule item rejected: ${result.message}`)
        continue
      }
      if (result?.endsWake) return { type: 'yield', intent: 'walking to the next schedule item' }
    }
    return this.continuation(ctx, person.id, 15, 'schedule guard')
  }

  private async continuation(ctx: ControllerContext, personId: string, minutes: number, intent: string): Promise<Action> {
    const last = this.last.get(personId) ?? 'other'
    const keep: Action = { type: 'do', activity: last === 'cook' ? 'other' : last, minutes, intent }
    const pre = await ctx.api?.check?.(keep)
    if (pre && !pre.ok) return { type: 'do', activity: 'other', minutes, intent }
    return keep
  }
}
