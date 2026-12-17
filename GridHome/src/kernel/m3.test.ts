import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  constructor(private replies: ChatResponse[]) {}
  async chat(_messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Earlier summary.', reasoning: '', toolCalls: [] }
    return this.replies.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
}

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function t(name: string, args: Record<string, unknown>, id = `${name}-x`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

describe('M3 plan is a commitment (D-70)', () => {
  it('drops the calls after plan in the same reply and adds no continuation wake', async () => {
    const c = demoHouse(1)
    c.people = [c.people[0]!]
    c.positions = { p1: 'living' }
    const fake = new Fake([
      reply(
        t('plan', { steps: [{ tool: 'say', to: 'all', text: 'hello' }], intent: 'greet' }, 'a'),
        t('say', { to: 'all', text: 'after', intent: 'extra' }, 'b'),
        t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c'),
      ),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'd')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const dropped = run.events.filter((e) => e.type === 'dropped')
    expect(dropped.map((e) => e.payload.tool).sort()).toEqual(['do', 'say'])
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'continuation')).toBe(false)
    expect(run.events.some((e) => e.type === 'plan_submit')).toBe(true)
    expect(run.events.some((e) => e.type === 'plan_finished')).toBe(true)
  })
})
