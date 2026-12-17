import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import type { ChatMessage, ChatResponse, ModelClient } from './model'
import { OneShotController } from './oneshot'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  calls = 0
  constructor(private readonly plan: Record<string, unknown>) {}
  async chat(_messages: ChatMessage[]): Promise<ChatResponse> {
    this.calls += 1
    return { content: JSON.stringify(this.plan), reasoning: '', toolCalls: [] }
  }
}

describe('T13 one-shot schedule', () => {
  it('writes one schedule, skips a rejected item and executes the next', async () => {
    const c = demoHouse(71)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    const fake = new Fake({
      p1: [
        { time: '04:00', tool: 'go_to', args: { room: 'nowhere' }, intent: 'go nowhere' },
        { time: '04:00', tool: 'use', args: { id: 'hob', action: 'on', params: { level: 'medium' } }, intent: 'heat the hob' },
        { time: '04:00', tool: 'do', args: { activity: 'cook', minutes: 20 }, intent: 'cook' },
        { time: '04:20', tool: 'do', args: { activity: 'sleep', minutes: 300 }, intent: 'rest' },
        { time: '04:25', tool: 'do', args: { activity: 'sleep', minutes: 300 }, intent: 'rest' },
      ],
    })
    const run = await runDay(c, new OneShotController(c, fake), empty)
    expect(fake.calls).toBe(1)
    expect(run.events.some((e) => e.type === 'dropped' && e.payload.tool === 'go_to')).toBe(true)
    expect(run.events.some((e) => e.type === 'device_start' && e.payload.objectId === 'hob')).toBe(true)
    expect(run.activity.some((a) => a.activity === 'cook')).toBe(true)
  })
})
