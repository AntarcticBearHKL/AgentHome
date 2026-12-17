import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  messages: Record<string, ChatMessage[][]> = {}
  constructor(private readonly queues: Record<string, ChatResponse[]>) {}
  async chat(messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Earlier summary.', reasoning: '', toolCalls: [] }
    const id = key?.split(':')[0] ?? 'unknown'
    ;(this.messages[id] ??= []).push(messages.map((m) => ({ ...m })))
    return this.queues[id]?.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
  /** The user prompt of the n-th wake (0-based) for a person. */
  wake(id: string, n: number): string {
    const wakes = (this.messages[id] ?? []).filter((m) => m.length === 2)
    return String(wakes[n]?.[1]?.content ?? '')
  }
}

const reply = (...calls: ChatResponse['toolCalls']): ChatResponse => ({ content: '', reasoning: '', toolCalls: calls })
const t = (name: string, args: Record<string, unknown>, id: string) => ({ id, name, arguments: JSON.stringify(args) })

function couple(seed: number, rooms: [string, string]) {
  const c = demoHouse(seed)
  c.people = c.people.slice(0, 2)
  c.positions = { p1: rooms[0], p2: rooms[1] }
  c.bedrooms = { p1: 'bedroom1', p2: 'bedroom2' }
  return c
}

describe('D-83 speech memory', () => {
  it('the speaker remembers its own words in the first person, not under its own name', async () => {
    const c = couple(3, ['living', 'living'])
    const p1 = c.people[0]!.name
    const p2 = c.people[1]!.name
    const fake = new Fake({
      p1: [
        reply(t('say', { to: p2, text: 'Time to get up', intent: 'wake' }, 'a'), t('do', { activity: 'read_or_rest', minutes: 10, intent: 'rest' }, 'b')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'c')),
      ],
      p2: [reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'd'))],
    })
    await runDay(c, new LLMController(c, fake), empty)
    const second = fake.wake('p1', 1)
    expect(second).toContain(`You said to ${p2}: "Time to get up"`)
    expect(second).not.toContain(`${p1} said`)
  })

  it('only people who hear it get the words; someone in another room does not', async () => {
    const c = couple(4, ['living', 'bedroom2'])
    const p2 = c.people[1]!.name
    const fake = new Fake({
      p1: [
        reply(t('say', { to: p2, text: 'Dinner is ready', intent: 'call' }, 'a'), t('do', { activity: 'read_or_rest', minutes: 10, intent: 'rest' }, 'b')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'c')),
      ],
      p2: [
        reply(t('do', { activity: 'read_or_rest', minutes: 20, intent: 'rest' }, 'd')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'e')),
      ],
    })
    await runDay(c, new LLMController(c, fake), empty)
    expect(fake.wake('p1', 1)).toContain(`(${p2} did not hear you)`)
    expect(fake.wake('p2', 1)).not.toContain('Dinner is ready')
  })

  it('the hearer gets the words addressed to them', async () => {
    const c = couple(5, ['living', 'living'])
    const p1 = c.people[0]!.name
    const p2 = c.people[1]!.name
    const fake = new Fake({
      p1: [
        reply(t('say', { to: p2, text: 'Tea?', intent: 'ask' }, 'a'), t('do', { activity: 'read_or_rest', minutes: 30, intent: 'rest' }, 'b')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'c')),
      ],
      p2: [
        reply(t('do', { activity: 'read_or_rest', minutes: 30, intent: 'rest' }, 'd')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'e')),
      ],
    })
    await runDay(c, new LLMController(c, fake), empty)
    const text = (fake.messages.p2 ?? []).flat().filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n')
    expect(text).toContain(`${p1} said to you: "Tea?"`)
  })
})

describe('D-84 plan finished', () => {
  it('the wake after a finished plan says what the plan did', async () => {
    const c = couple(6, ['living', 'bedroom2'])
    const fake = new Fake({
      p1: [
        reply(t('plan', {
          intent: 'Fetch a drink',
          steps: [{ tool: 'go_to', room: 'kitchen' }, { tool: 'use', id: 'fridge', action: 'open' }],
        }, 'a')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'b')),
      ],
      p2: [reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'c'))],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'plan_finished')).toBe(true)
    const second = fake.wake('p1', 1)
    expect(second).toContain('You just: finished your plan (Fetch a drink): went to the kitchen')
    expect(second).toContain('opened the fridge')
  })
})

describe('D-92 plan steps', () => {
  it('a plan that walks through a room says who was there', async () => {
    const c = couple(7, ['kitchen', 'bedroom2'])
    const p2 = c.people[1]!.name
    const fake = new Fake({
      p1: [
        reply(t('plan', { intent: 'Look for them', steps: [{ tool: 'go_to', room: 'bedroom2' }, { tool: 'go_to', room: 'kitchen' }] }, 'a')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'b')),
      ],
      p2: [reply(t('do', { activity: 'read_or_rest', minutes: 120, intent: 'read' }, 'c')), reply(t('do', { activity: 'sleep', minutes: 1300, intent: 'sleep' }, 'd'))],
    })
    await runDay(c, new LLMController(c, fake), empty)
    expect(fake.wake('p1', 1)).toContain(`went to the bedroom 2 (${p2} was there)`)
  })

  it('a go_out whose return time became too soon by the time it runs is rejected, not left hanging', async () => {
    const c = couple(8, ['bedroom1', 'bedroom2'])
    // Submitted at 04:00 with return 04:16 (valid then); the walk to the hall takes minutes,
    // so at the go_out step 04:16 is less than 15 minutes away.
    const fake = new Fake({
      p1: [
        reply(t('plan', { intent: 'Pop out', steps: [{ tool: 'go_to', room: 'hall' }, { tool: 'go_out', purpose: 'other', return_at: '04:16' }] }, 'a')),
        reply(t('do', { activity: 'sleep', minutes: 1400, intent: 'sleep' }, 'b')),
      ],
      p2: [reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'c'))],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'liveness_violation')).toBe(false)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.personId === 'p1' && e.payload.reason === 'step_rejected')).toBe(true)
  })
})
