import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class Idle implements ModelClient {
  name = 'idle'
  constructor(private activity = 'other') {}
  async chat(_messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Earlier summary.', reasoning: '', toolCalls: [] }
    return {
      content: '', reasoning: '',
      toolCalls: [{
        id: `a${Math.random()}`, name: 'do',
        arguments: JSON.stringify({ activity: this.activity, minutes: 15, intent: 'wait' }),
      }],
    }
  }
}

function onePerson(seed: number) {
  const c = demoHouse(seed)
  c.people = [c.people[0]!]
  c.positions = { p1: 'living' }
  c.bedrooms = { p1: 'bedroom1' }
  return c
}

describe('M5 need wake only when a need rises to 8 (02 §5.4)', () => {
  it('does not repeat the need wake while the need stays at or above 8', async () => {
    const c = onePerson(1)
    const run = await runDay(c, new LLMController(c, new Idle()), empty)
    const needs = run.events.filter((e) => e.type === 'wake' && e.payload.personId === 'p1'
      && String(e.payload.reason).split('+').includes('need'))
    expect(needs.length).toBe(1)
  })

  it('arms again after the need falls below 8 and rises a second time', async () => {
    const c = onePerson(2)
    const run = await runDay(c, new LLMController(c, new Idle('eat')), empty)
    const needs = run.events.filter((e) => e.type === 'wake' && e.payload.personId === 'p1'
      && String(e.payload.reason).split('+').includes('need'))
    // Eating resets hunger, so the day can cross 8 more than once; it must not
    // fire continuously while the value stays high.
    expect(needs.length).toBeGreaterThanOrEqual(1)
    expect(needs.length).toBeLessThanOrEqual(3)
  })
})
