import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  messages: ChatMessage[][] = []
  private queues: Record<string, ChatResponse[]>
  constructor(queues: Record<string, ChatResponse[]>) {
    this.queues = queues
  }
  async chat(messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Earlier summary.', reasoning: '', toolCalls: [] }
    const id = key?.split(':')[0] ?? 'unknown'
    this.messages.push(messages.map((m) => ({ ...m })))
    return this.queues[id]?.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
}

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function t(name: string, args: Record<string, unknown>, id = `${name}-x`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

function couple(seed: number) {
  const c = demoHouse(seed)
  c.people = c.people.slice(0, 2)
  c.positions = { p1: 'living', p2: 'living' }
  c.bedrooms = { p1: 'bedroom1', p2: 'bedroom2' }
  c.stocks = stocksFor(2)
  return c
}

function cookPlan(id: string) {
  return reply(t('plan', {
    steps: [
      { tool: 'use', id: 'hob', action: 'on', params: { level: 'medium' } },
      { tool: 'do', activity: 'cook', minutes: 20, object_id: 'hob' },
    ], intent: 'cook',
  }, id))
}

describe('M4 meals only after the full cook (D-80)', () => {
  it('finishes a 20-minute cook at minute 20 and uses the ingredients', async () => {
    const c = couple(1)
    c.people = [c.people[0]!]
    c.stocks = stocksFor(1)
    const before = c.stocks
    const fake = new Fake({
      p1: [cookPlan('a'), reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'sleep' }, 'b'))],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    const start = run.events.find((e) => e.type === 'activity_start' && e.payload.activity === 'cook')!
    const done = run.events.filter((e) => e.type === 'cook_done')
    expect(done).toHaveLength(1)
    expect(done[0]!.t).toBe(start.t + 20)
    expect(run.stocks?.ingredients).toBe(before.ingredients - 1)
    expect(run.stocks?.meals).toBe(before.meals + 1)
  })

  it('does not produce a meal when the cook is interrupted at minute 5', async () => {
    const c = couple(2)
    const p1 = c.people[0]!.name
    const before = c.stocks
    const fake = new Fake({
      p1: [cookPlan('a'), reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'b'))],
      p2: [
        reply(t('do', { activity: 'sleep', minutes: 5, intent: 'sleep' }, 'c')),
        reply(t('say', { to: p1, text: 'dinner?', shout: true, intent: 'talk' }, 'd')),
        reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'e')),
      ],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'cook_done')).toBe(false)
    expect(run.stocks?.ingredients).toBe(before.ingredients)
    expect(run.stocks?.meals).toBe(before.meals)
  })

  it('refuses cooking without ingredients', async () => {
    const c = couple(3)
    c.people = [c.people[0]!]
    c.stocks = stocksFor(1)
    c.stocks.ingredients = 0
    const hob = c.objects.find((o) => o.id === 'hob')!
    hob.running = { kind: 'constant', constantW: 1800, startedAt: 0, durationMin: 1440, energyWh: 0, action: 'on' }
    hob.state.on = true
    const fake = new Fake({
      p1: [
        reply(t('do', { activity: 'cook', minutes: 20, object_id: 'hob', intent: 'cook' }, 'a')),
        reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'sleep' }, 'b')),
      ],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    const text = fake.messages.flat().map((m) => String(m.content)).join('\n')
    expect(text).toContain('There are not enough ingredients.')
    expect(run.events.some((e) => e.type === 'activity_start' && e.payload.activity === 'cook')).toBe(false)
  })
})
