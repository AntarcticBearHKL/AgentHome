import { describe, expect, it } from 'vitest'
import { assertNoBanned, findBanned, countEnergyMentions } from './audit'
import { perceptionText, clockText } from './perception'
import { systemPrompt } from './prompt'
import { toAction } from './tools'
import { MemoryStore } from './memory'
import { LLMController } from './controller'
import type { ChatMessage, ChatResponse, ModelClient } from './model'
import { demoHouse } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import type { Action, ControllerContext, WorldView } from '../kernel/types'

class FakeClient implements ModelClient {
  name = 'fake'
  calls: ChatMessage[][] = []
  constructor(private readonly replies: ChatResponse[]) {}
  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    this.calls.push(messages.map((m) => ({ ...m })))
    const reply = this.replies.shift()
    if (!reply) throw new Error('no more fake replies')
    return reply
  }
}

function replyTool(name: string, args: Record<string, unknown>): ChatResponse {
  return {
    content: '', reasoning: '',
    toolCalls: [{ id: `t${Math.random()}`, name, arguments: JSON.stringify(args) }],
  }
}

describe('energy-blind audit', () => {
  it('matches whole words only and lets everyday device words through', () => {
    expect(findBanned('The TV is on in the study.')).toEqual([])
    expect(findBanned('Put the hob on.')).toEqual([])
    expect(findBanned('The electricity bill is high.')).toHaveLength(2)
    expect(findBanned('She is powerful.')).toEqual([])
    expect(() => assertNoBanned('The kettle is on.')).not.toThrow()
    expect(() => assertNoBanned('The kettle uses energy.')).toThrow()
    expect(countEnergyMentions('energy and power')).toBe(2)
  })
})

describe('perception and prompt', () => {
  it('renders English perception with needs and no banned words', () => {
    const config = demoHouse(1)
    const world: WorldView = {
      minute: 300, date: config.date, people: config.people.map((p) => ({
        ...p, roomId: p.id === 'p1' ? 'kitchen' : 'hall', x: 0, y: 0,
        awake: true, away: false, hunger: 6, tiredness: 4,
      })), rooms: config.rooms, doors: config.doors, objects: config.objects, stocks: config.stocks,
    }
    const text = perceptionText(world, 'p1')
    expect(text).toContain('You are in the kitchen')
    expect(text).toContain('You feel: hunger 6/10')
    expect(text).toContain('In the kitchen:')
    expect(findBanned(text)).toEqual([])
    expect(clockText('2024-03-11', 300)).toContain('09:00')
  })

  it('keeps the system prompt free of banned words for the main condition', () => {
    const config = demoHouse(1)
    const text = systemPrompt(config, config.people[0]!)
    expect(findBanned(text)).toEqual([])
    expect(text).toContain('end with `do`, `plan` or `go_out`')
    expect(systemPrompt(config, config.people[0]!, true)).toContain('research')
  })
})

describe('tool schema', () => {
  it('requires a non-empty intent on every tool', () => {
    expect(() => toAction('do', { activity: 'sleep' })).toThrow(/intent/)
    expect(toAction('do', { activity: 'sleep', minutes: 20, intent: 'rest' })).toMatchObject({
      type: 'do', activity: 'sleep', minutes: 20,
    })
    expect(toAction('go_out', { purpose: 'shopping', return_at: '18:30', intent: 'buy food' }))
      .toMatchObject({ type: 'go_out', purpose: 'shopping', return_at: '18:30' })
  })

  it('rejects malformed plan steps before they reach the kernel', () => {
    expect(() => toAction('plan', {
      steps: [{ tool: 'do', minutes: 20 }], intent: 'plan',
    })).toThrow(/plan step 1: do needs a non-empty activity/)
    expect(() => toAction('plan', {
      steps: [{ tool: 'use', id: 'hob' }], intent: 'plan',
    })).toThrow(/plan step 1: use needs a non-empty action/)
    expect(() => toAction('plan', {
      steps: [{ tool: 'go_to' }], intent: 'plan',
    })).toThrow(/plan step 1: go_to needs a non-empty room/)
    expect(() => toAction('plan', {
      steps: [{ tool: 'do', activity: 'not_an_activity' }], intent: 'plan',
    })).toThrow(/plan step 1: do needs a non-empty activity/)
  })
})

describe('memory', () => {
  it('keeps entries until the controller compresses the oldest ones', () => {
    const m = new MemoryStore()
    for (let i = 0; i < 20; i++) m.addCommitment({ minute: i * 10, activity: 'read_or_rest', room: 'living', minutes: 10 })
    m.finalizeAt(200)
    const batch = m.compressionBatch()
    expect(batch).toHaveLength(8)
    m.applyCompression(batch, 'Earlier the person rested in the living room.')
    expect(m.compressionBatch()).toHaveLength(0)
    const text = m.prompt('2024-03-11', 200)
    expect(text).toContain('Earlier the person rested')
    expect(text).toContain('Today so far:')
  })
})

describe('LLM tool loop', () => {
  it('executes look, then returns the final do commitment', async () => {
    const config = demoHouse(2)
    config.people = [config.people[0]!]
    const fake = new FakeClient([
      replyTool('look', { intent: 'see the room' }),
      replyTool('do', { activity: 'sleep', minutes: 1440, intent: 'sleep for the day' }),
    ])
    const controller = new LLMController(config, fake)
    const run = await runDay(config, controller, TraceLibrary.empty())
    expect(fake.calls.length).toBe(2)
    expect(run.activity[0]).toMatchObject({ personId: 'p1', activity: 'sleep' })
    expect(run.events.some((e) => e.type === 'wake')).toBe(true)
  })

  it('pauses on a banned word in the model input', async () => {
    const config = demoHouse(2)
    const fake = new FakeClient([])
    const controller = new LLMController(config, fake)
    const world: WorldView = {
      minute: 0, date: config.date,
      people: config.people.map((p) => ({
        ...p, roomId: 'hall', x: 0, y: 0, awake: true, away: false, hunger: 3, tiredness: 6,
      })),
      rooms: config.rooms, doors: config.doors, objects: config.objects, stocks: config.stocks,
    }
    const ctx: ControllerContext = {
      world, personId: 'p1', minute: 0, perception: 'The electricity is on.',
      audit: { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 },
    }
    await expect(controller.decide(ctx)).rejects.toThrow(/audit blocked/)
    expect(fake.calls.length).toBe(0)
  })
})
