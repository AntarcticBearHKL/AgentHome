import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import { toAction } from '../agents/tools'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'
import { dayMinuteToClock, parseReturnAt } from './clockTime'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  messages: ChatMessage[][] = []
  constructor(private replies: ChatResponse[]) {}
  async chat(messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Earlier summary.', reasoning: '', toolCalls: [] }
    this.messages.push(messages.map((m) => ({ ...m })))
    return this.replies.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
}

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function t(name: string, args: Record<string, unknown>, id = `${name}-x`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

function onePerson(seed = 1) {
  const c = demoHouse(seed)
  c.people = [c.people[0]!]
  c.positions = { p1: 'living' }
  c.bedrooms = { p1: 'bedroom1' }
  return c
}

function cameHome(run: Awaited<ReturnType<typeof runDay>>) {
  return run.events.filter((e) => e.type === 'wake' && e.payload.reason === 'came_home')
}

describe('M1 return_at is a clock time (D-79)', () => {
  it('parses a clock time relative to the 04:00-04:00 day', () => {
    expect(parseReturnAt(196, '17:30')).toEqual({ ok: true, minute: 810 })
    expect(parseReturnAt(1140, '01:30')).toEqual({ ok: true, minute: 1290 })
    expect(parseReturnAt(1140, '04:00')).toEqual({ ok: true, minute: 1440 })
    expect(dayMinuteToClock(196)).toBe('07:16')
    expect(dayMinuteToClock(810)).toBe('17:30')
    expect(dayMinuteToClock(1290)).toBe('01:30')
  })

  it('refuses a past or too-early clock with the facts', () => {
    const nine = parseReturnAt(786, '09:00')
    expect(nine.ok).toBe(false)
    if (!nine.ok) expect(nine.reason).toBe('It is 17:06. You can come back between 17:21 and 04:00.')
    const soon = parseReturnAt(786, '17:10')
    expect(soon.ok).toBe(false)
    if (!soon.ok) expect(soon.reason).toBe('It is 17:06. You can come back between 17:21 and 04:00.')
  })

  it('refuses an integer and never converts minutes from now', () => {
    expect(() => toAction('go_out', { purpose: 'work', return_at: 480, intent: 'work' }))
      .toThrow(/clock time/i)
    expect(() => toAction('plan', {
      steps: [{ tool: 'go_out', purpose: 'work', return_at: 480 }], intent: 'work',
    })).toThrow(/clock time/i)
  })

  it('a single go_out at 07:16 with "17:30" comes home at 17:30', async () => {
    const c = onePerson(1)
    const fake = new Fake([
      reply(t('do', { activity: 'sleep', minutes: 196, intent: 'sleep' }, 'a')),
      reply(t('go_out', { purpose: 'work', return_at: '17:30', intent: 'work' }, 'b')),
      reply(t('do', { activity: 'sleep', minutes: 630, intent: 'sleep' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const home = cameHome(run)
    expect(home).toHaveLength(1)
    expect(home[0]!.t).toBe(810)
    const text = fake.messages.flat().filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n')
    expect(text).toContain('07:16–17:30 out (living room)')
  })

  it('a plan step go_out at 07:16 with "17:30" comes home at 17:30', async () => {
    const c = onePerson(2)
    const fake = new Fake([
      reply(t('do', { activity: 'sleep', minutes: 196, intent: 'sleep' }, 'a')),
      reply(t('plan', {
        steps: [{ tool: 'go_out', purpose: 'work', return_at: '17:30' }], intent: 'work',
      }, 'b')),
      reply(t('do', { activity: 'sleep', minutes: 630, intent: 'sleep' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const home = cameHome(run)
    expect(run.events.some((e) => e.type === 'plan_submit')).toBe(true)
    expect(home).toHaveLength(1)
    expect(home[0]!.t).toBe(810)
  })

  it('at 23:00 "01:30" means 01:30 the next morning', async () => {
    const c = onePerson(3)
    const fake = new Fake([
      reply(t('do', { activity: 'sleep', minutes: 1140, intent: 'sleep' }, 'a')),
      reply(t('go_out', { purpose: 'social', return_at: '01:30', intent: 'social' }, 'b')),
      reply(t('do', { activity: 'sleep', minutes: 150, intent: 'sleep' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const home = cameHome(run)
    expect(home).toHaveLength(1)
    expect(home[0]!.t).toBe(1290)
  })

  it('at 17:06 "09:00" and "17:10" are refused with the facts', async () => {
    const c = onePerson(4)
    const fake = new Fake([
      reply(t('do', { activity: 'sleep', minutes: 786, intent: 'sleep' }, 'a')),
      reply(t('go_out', { purpose: 'shopping', return_at: '09:00', intent: 'shop' }, 'b')),
      reply(t('go_out', { purpose: 'shopping', return_at: '17:10', intent: 'shop' }, 'c')),
      reply(t('do', { activity: 'sleep', minutes: 654, intent: 'sleep' }, 'd')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const text = fake.messages.flat().map((m) => String(m.content)).join('\n')
    expect(text).toContain('It is 17:06. You can come back between 17:21 and 04:00.')
    expect(cameHome(run)).toHaveLength(0)
  })
})
