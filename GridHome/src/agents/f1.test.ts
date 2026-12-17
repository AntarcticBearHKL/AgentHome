import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { LLMController } from './controller'
import type { ChatMessage, ChatResponse, ModelClient } from './model'

class Fake implements ModelClient {
  name = 'fake'
  calls: ChatMessage[][] = []
  constructor(private replies: ChatResponse[]) {}
  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    this.calls.push(messages.map((m) => ({ ...m })))
    const r = this.replies.shift()
    if (!r) throw new Error('no more replies')
    return r
  }
}

function tool(name: string, args: Record<string, unknown>, id = `${name}-${Math.random()}`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

function reply(...calls: Array<ChatResponse['toolCalls'][number]>): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function onePerson() {
  const config = demoHouse(9)
  config.people = [config.people[0]!]
  config.positions = { p1: 'bedroom1' }
  return config
}

describe('F1 tool loop and D-54', () => {
  it('ends the wake when use targets another room, drops later calls, and reports arrival', async () => {
    const fake = new Fake([
      reply(
        tool('look', { intent: 'see' }, 'a'),
        tool('use', { id: 'kettle', action: 'boil', intent: 'tea' }, 'b'),
        tool('look_at', { id: 'kettle', intent: 'check' }, 'c'),
      ),
      reply(tool('do', { activity: 'sleep', minutes: 1440, room: 'bedroom 1', intent: 'rest' }, 'd')),
    ])
    const run = await runDay(onePerson(), new LLMController(onePerson(), fake), TraceLibrary.empty())
    expect(run.audit.uncommitted).toBe(0)
    expect(run.events.some((e) => e.type === 'dropped' && e.payload.tool === 'look_at')).toBe(true)
    const start = run.events.find((e) => e.type === 'device_start' && e.payload.objectId === 'kettle')
    expect(start?.t).toBe(1)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'arrived')).toBe(true)
    expect(fake.calls[1]?.some((m) => m.role === 'user' && String(m.content).includes('use(kettle'))).toBe(true)
  })

  it('counts individual tool calls in one reply and stops after eight', async () => {
    const fake = new Fake([
      reply(...Array.from({ length: 8 }, (_, i) => tool('look', { intent: `look ${i}` }, `l${i}`))),
      reply(tool('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'x')),
    ])
    const run = await runDay(onePerson(), new LLMController(onePerson(), fake), TraceLibrary.empty())
    expect(run.audit.calls).toBe(9)
    expect(run.audit.uncommitted).toBe(1)
    expect(run.activity.some((a) => a.activity === 'other')).toBe(true)
  })

  it('counts rejected tool calls', async () => {
    const fake = new Fake([
      reply(
        tool('use', { id: 'dishwasher', action: 'start', intent: 'run' }, 'a'),
        tool('do', { activity: 'other', minutes: 15, intent: 'wait' }, 'b'),
      ),
      reply(tool('do', { activity: 'sleep', minutes: 1440, room: 'bedroom 1', intent: 'rest' }, 'c')),
    ])
    const run = await runDay(onePerson(), new LLMController(onePerson(), fake), TraceLibrary.empty())
    expect(run.audit.rejections).toBe(1)
    expect(run.events.some((e) => e.ok === false && String(e.reason).includes('dishwasher is empty'))).toBe(true)
  })
})
