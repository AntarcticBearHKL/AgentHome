import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { LLMController } from './controller'
import { findBanned } from './audit'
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

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function t(name: string, args: Record<string, unknown>, id = `${name}-x`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

function onePerson() {
  const c = demoHouse(21)
  c.people = [c.people[0]!]
  c.positions = { p1: 'hall' }
  return c
}

describe('F2 energy-blind audit', () => {
  it('allows exactly the Hawthorne sentence and nothing else', async () => {
    const c = onePerson()
    const fake = new Fake([reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'a'))])
    const run = await runDay(c, new LLMController(c, fake, { hawthorne: true }), TraceLibrary.empty())
    expect(run.paused).toBeFalsy()
    expect(run.audit.bannedHits).toBe(0)
  })

  it('blocks an extra research word in the Hawthorne system prompt', async () => {
    const c = onePerson()
    c.people[0]!.name = 'Research'
    const fake = new Fake([reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'a'))])
    const run = await runDay(c, new LLMController(c, fake, { hawthorne: true }), TraceLibrary.empty())
    expect(run.paused).toBe(true)
    expect(run.events.at(-1)?.type).toBe('run_paused')
    expect(run.totalPower.length).toBe(run.events.at(-1)?.t)
    expect(run.events.some(e => e.type==='liveness_violation')).toBe(false)
    expect(run.audit.bannedHits).toBe(1)
  })

  it('blocks per-word power in a look_at result', async () => {
    const c = onePerson()
    const monitor = c.objects.find((o) => o.type === 'monitor')!
    monitor.state.display = 'power: 120 W'
    const fake = new Fake([
      reply(t('look_at', { id: monitor.id, intent: 'read the display' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), TraceLibrary.empty())
    expect(run.paused).toBe(true)
    expect(run.audit.bannedHits).toBe(1)
  })

  it('only allows price and tariff on a display line', () => {
    expect(findBanned('The price is high')).toHaveLength(1)
    expect(findBanned('Tomorrow 16:00-19:00: HIGH price', true)).toHaveLength(0)
    expect(findBanned('display: HIGH price', true)).toHaveLength(0)
    expect(findBanned('display: HIGH energy', true)).toHaveLength(1)
  })

  it('does not block TV, study, hob or computer', () => {
    expect(findBanned('Put the hob on, the TV is in the study with the computer.')).toEqual([])
  })

  it('blocks the next prompt when someone says an energy word', async () => {
    const c = demoHouse(22)
    const fake = new Fake([
      reply(
        t('say', { to: 'Sam', text: 'The energy is off', intent: 'tell Sam' }, 'a'),
        t('do', { activity: 'sleep', minutes: 60, intent: 'rest' }, 'b'),
      ),
    ])
    const controller = new LLMController(c, fake)
    const world = {
      minute: 0, date: c.date,
      people: c.people.map((p) => ({ ...p, roomId: 'hall', x: 0, y: 0, awake: true, away: false, hunger: 3, tiredness: 6 })),
      rooms: c.rooms, doors: c.doors, objects: c.objects, stocks: c.stocks,
    }
    const audit = { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 }
    const api = {
      execute: async () => ({ ok: true, message: 'Sam heard you.' }),
      recordDropped: () => {},
    }
    await controller.decide({ world, personId: 'p1', minute: 0, perception: 'You are in the hall.', audit, api })
    // D-83: the kernel hands the hearer what was said to them at their next wake.
    const speech = [`04:00 ${c.people[0]!.name} said to you: "The energy is off"`]
    await expect(controller.decide({ world, personId: 'p2', minute: 0, perception: 'You are in the hall.', audit, api, speech }))
      .rejects.toThrow(/audit blocked/)
  })
})
