import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { LLMController } from './controller'
import type { ChatResponse, ModelClient } from './model'

class Once implements ModelClient {
  name = 'once'
  async chat(): Promise<ChatResponse> {
    return { content: '', reasoning: '', toolCalls: [{ id: 'a', name: 'do', arguments: JSON.stringify({ activity: 'read_or_rest', minutes: 30, intent: 'rest' }) }] }
  }
}

function ctx(c: ReturnType<typeof demoHouse>, perception: string, speech: string[]) {
  const world = {
    minute: 0, date: c.date,
    people: c.people.map((p) => ({ ...p, roomId: 'living', x: 0, y: 0, awake: true, away: false, hunger: 3, tiredness: 3 })),
    rooms: c.rooms, doors: c.doors, objects: c.objects, stocks: c.stocks,
  }
  const audit = { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 }
  return { world, personId: 'p1', minute: 0, perception, audit, speech, api: { execute: async () => ({ ok: true, message: 'ok' }), recordDropped: () => {} } } as any
}

describe('D-98 agents\' own words in A6 and I1-I3', () => {
  const said = ['04:00 Sam said to you: "We should save electricity, the price is high tonight."']

  it('Ours still blocks a prompt that carries energy words from speech', async () => {
    const c = demoHouse(71)
    await expect(new LLMController(c, new Once()).decide(ctx(c, 'You are in the living room.', said))).rejects.toThrow(/audit blocked/)
  })

  it('A6 lets the agents\' own speech through', async () => {
    const c = demoHouse(72)
    const action = await new LLMController(c, new Once(), { hawthorne: true }).decide(ctx(c, 'You are in the living room.', said))
    expect(action.type).toBe('do')
  })

  it('A6 lets the agent\'s own plan intent echoed in You just through', async () => {
    const c = demoHouse(74)
    const x = ctx(c, 'You are in the living room.', [])
    x.arrival = 'finished your plan (Use less during the high price tariff): went to the kitchen.'
    const action = await new LLMController(c, new Once(), { monitor: 'high_low' }).decide(x)
    expect(action.type).toBe('do')
  })

  it('Ours still blocks that echoed intent', async () => {
    const c = demoHouse(75)
    const x = ctx(c, 'You are in the living room.', [])
    x.arrival = 'finished your plan (Use less during the high price tariff): went to the kitchen.'
    await expect(new LLMController(c, new Once()).decide(x)).rejects.toThrow(/audit blocked/)
  })

  it('A6 still blocks energy words that come from the environment', async () => {
    const c = demoHouse(73)
    await expect(new LLMController(c, new Once(), { hawthorne: true }).decide(ctx(c, 'You are in the living room. The power is off.', [])))
      .rejects.toThrow(/audit blocked/)
  })
})

describe('D-98 display text inside a look_at result', () => {
  it('a look_at of the kitchen display in I1 is not blocked by the price on it', async () => {
    const c = demoHouse(76)
    const monitor = c.objects.find((o) => o.type === 'monitor')!
    let n = 0
    const client = {
      name: 'look',
      chat: async () => {
        n += 1
        return n === 1
          ? { content: '', reasoning: '', toolCalls: [{ id: 'a', name: 'look_at', arguments: JSON.stringify({ id: monitor.id, intent: 'read it' }) }] }
          : { content: '', reasoning: '', toolCalls: [{ id: 'b', name: 'do', arguments: JSON.stringify({ activity: 'read_or_rest', minutes: 30, intent: 'rest' }) }] }
      },
    }
    const x = ctx(c, 'You are in the kitchen.', [])
    x.world.people = x.world.people.map((p: any) => ({ ...p, roomId: monitor.roomId }))
    x.api.resolveObject = () => ({ ok: true, id: monitor.id })
    const action = await new LLMController(c, client as any, { monitor: 'high_low', monitorDate: '2013-04-06' }).decide(x)
    expect(action.type).toBe('do')
  })
})

describe('D-98 board notes that quote the display', () => {
  // T10 I3__t10-1__2013-04-06: the note "Solved the display: it's the electricity price ..." was split
  // at "display:" and checked as display text, so the agent's own note stopped the day.
  const note = "Sat 10:35 — Solved the display: it's the electricity price signal, not a machine left running."

  it('I3 lets a board note that contains "display:" through', async () => {
    const c = demoHouse(77)
    const controller = new LLMController(c, new Once(), { monitor: 'very_high', monitorDate: '2013-04-06' })
    const action = await controller.decide(ctx(c, `You are in the kitchen.
On the notice board: ${note} (new)`, []))
    expect(action.type).toBe('do')
  })

  it('Ours still blocks the same note', async () => {
    const c = demoHouse(78)
    const controller = new LLMController(c, new Once())
    await expect(controller.decide(ctx(c, `You are in the kitchen.
On the notice board: ${note} (new)`, []))).rejects.toThrow(/audit blocked/)
  })
})
