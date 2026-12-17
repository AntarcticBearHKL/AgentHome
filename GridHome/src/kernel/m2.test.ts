import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { createWorld, enqueueWake, runDay, runWorld } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'
import type { AgentController } from './types'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  messages: Record<string, ChatMessage[][]> = {}
  private queues: Record<string, ChatResponse[]>
  constructor(queues: Record<string, ChatResponse[]>) {
    this.queues = queues
  }
  async chat(messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Earlier summary.', reasoning: '', toolCalls: [] }
    const id = key?.split(':')[0] ?? 'unknown'
    ;(this.messages[id] ??= []).push(messages.map((m) => ({ ...m })))
    return this.queues[id]?.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
  textOf(id: string): string {
    return (this.messages[id] ?? []).flat().filter((m) => m.role === 'user')
      .map((m) => String(m.content)).join('\n')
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
  return c
}

describe('M2 interruption at delivery and same-minute merge (D-81)', () => {
  it('a cook is woken once by three sentences in the same minute and remembers all three', async () => {
    const c = couple(1)
    const p1 = c.people[0]!.name
    const p2 = c.people[1]!.name
    const fake = new Fake({
      p1: [
        reply(t('plan', {
          steps: [
            { tool: 'use', id: 'hob', action: 'on', params: { level: 'medium' } },
            { tool: 'do', activity: 'cook', minutes: 20, object_id: 'hob' },
          ], intent: 'cook',
        }, 'a')),
        reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'b')),
      ],
      p2: [
        reply(t('do', { activity: 'sleep', minutes: 5, intent: 'sleep' }, 'c')),
        reply(
          t('say', { to: p1, text: 'one', shout: true, intent: 'talk' }, 'd'),
          t('say', { to: p1, text: 'two', shout: true, intent: 'talk' }, 'e'),
          t('say', { to: p1, text: 'three', shout: true, intent: 'talk' }, 'f'),
        ),
        reply(t('do', { activity: 'sleep', minutes: 1435, intent: 'sleep' }, 'g')),
      ],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    const wakes = run.events.filter((e) => e.type === 'wake' && e.payload.personId === 'p1' && e.t === 5)
    expect(wakes).toHaveLength(1)
    expect(String(wakes[0]!.payload.reason)).toContain('say:')
    const text = fake.textOf('p1')
    expect(text).toContain('one')
    expect(text).toContain('two')
    expect(text).toContain('three')
    expect(p2.length).toBeGreaterThan(0)
  })

  it('two people who say something in the same minute are each woken at most once', async () => {
    const c = couple(2)
    const p1 = c.people[0]!.name
    const p2 = c.people[1]!.name
    const fake = new Fake({
      p1: [
        reply(t('say', { to: p2, text: 'hello', intent: 'greet' }, 'a')),
        reply(t('do', { activity: 'sleep', minutes: 15, intent: 'rest' }, 'b')),
      ],
      p2: [
        reply(t('say', { to: p1, text: 'hi', intent: 'greet' }, 'c')),
        reply(t('do', { activity: 'sleep', minutes: 15, intent: 'rest' }, 'd')),
      ],
    })
    const run = await runDay(c, new LLMController(c, fake), empty)
    for (const id of ['p1', 'p2']) {
      const byMinute = new Map<number, number>()
      for (const e of run.events) {
        if (e.type !== 'wake' || e.payload.personId !== id) continue
        byMinute.set(e.t, (byMinute.get(e.t) ?? 0) + 1)
      }
      expect(Math.max(...byMinute.values())).toBe(1)
    }
    expect(run.events.some((e) => e.type === 'wake' && e.t > 0)).toBe(true)
  })

  it('enqueuing a later wake leaves the current plan and activity untouched', () => {
    const world = createWorld(couple(3), empty)
    const person = world.people.find((p) => p.id === 'p1')!
    person.plan = {
      steps: [{ tool: 'do', activity: 'read_or_rest', minutes: 30 }],
      index: 0, startedAt: 0, awakeMinutes: 0, remaining: [],
    }
    person.activity = 'read_or_rest'
    person.activityUntil = 30
    person.busyUntil = 30
    enqueueWake(world, 'p1', 10, 'say:Sam')
    expect(person.plan).toBeDefined()
    expect(person.activity).toBe('read_or_rest')
    expect(person.busyUntil).toBe(30)
  })

  it('merges two wakes for the same person in one minute into one event', async () => {
    const world = createWorld(couple(4), empty)
    world.queue.remove(() => true)
    enqueueWake(world, 'p1', 5, 'say:Sam')
    enqueueWake(world, 'p1', 5, 'need')
    const controller: AgentController = {
      name: 'sleep',
      decide: async () => ({ type: 'do', activity: 'sleep', minutes: 1440, intent: 'sleep' }),
    }
    const run = await runWorld(world, controller)
    const wakes = run.events.filter((e) => e.type === 'wake' && e.payload.personId === 'p1' && e.t === 5)
    expect(wakes).toHaveLength(1)
    expect(String(wakes[0]!.payload.reason)).toBe('say:Sam+need')
  })
})
