import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from './catalog'
import {
  checkLiveness, createWorld, LivenessError, runDay, runWorld, type RunResult,
} from './sim'
import { TraceLibrary } from './power'
import { Rng } from './rng'
import type { Action, AgentController } from './types'
import { LLMController } from '../agents/controller'
import { TOOL_NAMES } from '../agents/tools'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  calls: ChatMessage[][] = []
  constructor(private replies: ChatResponse[]) {}
  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    this.calls.push(messages.map((m) => ({ ...m })))
    const r = this.replies.shift()
    if (!r) return { content: '', reasoning: '', toolCalls: [] }
    return r
  }
}

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}

function t(name: string, args: Record<string, unknown>, id = `${name}-${Math.random()}`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}

function onePerson(seed = 1) {
  const c = demoHouse(seed)
  c.people = [c.people[0]!]
  c.positions = { p1: 'hall' }
  c.bedrooms = { p1: 'bedroom1' }
  c.stocks = stocksFor(1)
  return c
}

function assertTimeline(run: RunResult): void {
  const ids = [...new Set(run.activity.map((a) => a.personId))]
  expect(ids.length).toBeGreaterThan(0)
  for (const id of ids) {
    const rows = run.activity.filter((a) => a.personId === id).sort((a, b) => a.start - b.start)
    expect(rows[0]?.start).toBe(0)
    expect(rows.at(-1)?.end).toBe(1440)
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i]!.start).toBe(rows[i - 1]!.end)
      expect(rows[i]!.end).toBeGreaterThanOrEqual(rows[i]!.start)
    }
  }
}

describe('K1 only real walking ends the wake', () => {
  it('a rejected go_to keeps the wake and the next call is executed', async () => {
    const c = onePerson(11)
    const fake = new Fake([
      reply(
        t('go_to', { room: 'no_such_room', intent: 'go to bed' }, 'a'),
        t('go_to', { room: 'Bedroom_1', intent: 'go to bed' }, 'b'),
      ),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const rejected = run.events.find((e) => e.type === 'action' && e.ok === false)
    expect(String(rejected?.reason)).toContain('There is no room called "no_such_room"')
    expect(String(rejected?.reason)).toContain('Rooms: hall, living room, kitchen, bathroom, bedroom 1, bedroom 2.')
    expect(run.events.some((e) => e.type === 'travel_done' && e.payload.roomId === 'bedroom1')).toBe(true)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'arrived')).toBe(true)
    expect(run.audit.uncommitted).toBe(0)
  })

  it('a go_to the current room arrives and keeps the wake', async () => {
    const c = onePerson(12)
    c.positions = { p1: 'bedroom1' }
    const fake = new Fake([
      reply(
        t('go_to', { room: 'bedroom 1', intent: 'stay here' }, 'a'),
        t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b'),
      ),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'travel_done')).toBe(false)
    expect(run.events.filter((e) => e.type === 'wake')).toHaveLength(1)
    expect(run.events.some((e) => e.type === 'wake_yielded')).toBe(false)
  })

  it('an occupied bathroom rejects go_to and the wake continues', async () => {
    const c = demoHouse(13)
    c.people = c.people.slice(0, 2)
    c.positions = { p1: 'bathroom', p2: 'bedroom1' }
    const world = createWorld(c, empty)
    const p1 = world.people.find((p) => p.id === 'p1')!
    p1.roomId = 'bathroom'
    p1.activity = 'personal_care'
    p1.activityUntil = 10
    world.queue.remove((e) => e.payload.personId === 'p1' && e.type === 'wake')
    world.queue.push(10, 3, 'action_done', { personId: 'p1', activity: 'personal_care', reason: 'action_finished' })
    const fake = new Fake([
      reply(
        t('go_to', { room: 'bathroom', intent: 'wash' }, 'a'),
        t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b'),
      ),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c')),
    ])
    const run = await runWorld(world, new LLMController(c, fake))
    expect(run.events.some((e) => e.ok === false && String(e.reason).includes('The bathroom is occupied'))).toBe(true)
    expect(run.activity.some((a) => a.personId === 'p2' && a.activity === 'sleep')).toBe(true)
  })
})

describe('K2 liveness invariant', () => {
  it('throws LivenessError when a person has no future event', () => {
    const c = onePerson(21)
    const world = createWorld(c, empty)
    world.queue.remove((e) => e.payload.personId === 'p1')
    expect(() => checkLiveness(world)).toThrow(LivenessError)
  })

  it('random invalid tool calls never suspend a person (200 seeds)', async () => {
    class RandomModel implements ModelClient {
      name = 'random'
      private rng: Rng
      constructor(seed: number) { this.rng = new Rng(seed) }
      async chat(): Promise<ChatResponse> {
        const spoken: ChatResponse['toolCalls'] = this.rng.int(2) === 0
          ? [t('say', { to: 'all', text: 'hello', intent: 'greet' }, `say-${this.rng.int(100000)}`)]
          : []
        if (this.rng.int(4) === 0) {
          const n = 1 + this.rng.int(3)
          const steps: Array<Record<string, unknown>> = []
          for (let i = 0; i < n; i++) {
            const kind = this.rng.int(3)
            if (kind === 0) steps.push({ tool: 'go_to', room: this.rng.pick(['kitchen', 'bedroom 1', 'nowhere']) })
            else if (kind === 1) steps.push({ tool: 'do', activity: this.rng.pick(['read_or_rest', 'watch_tv', 'other', 'sleep']), minutes: 1 + this.rng.int(60) })
            else steps.push({ tool: 'use', id: this.rng.pick(['kettle', 'hob', 'missing']), action: this.rng.pick(['boil', 'on', 'off']) })
          }
          return reply(...spoken, t('plan', { steps, intent: 'random plan' }, `plan-${this.rng.int(1000)}`))
        }
        const n = 1 + this.rng.int(3)
        const calls: ChatResponse['toolCalls'] = [...spoken]
        for (let i = 0; i < n; i++) {
          const name = this.rng.pick([...TOOL_NAMES])!
          const act = this.rng.pick(['sleep', 'personal_care', 'eat', 'cook', 'watch_tv', 'other', 'out'])!
          const mins = this.rng.int(300) + 1
          const room = this.rng.pick(['bedroom 1', 'bedroom1', 'no_such_room', 'kitchen', 'bathroom', 'Bedroom_2'])!
          const obj = this.rng.pick(['hob', 'kettle', 'missing', 'chair 1', 'chair1'])!
          const args = name === 'go_to' ? { room, intent: 'move' }
            : name === 'use' ? { id: obj, action: this.rng.pick(['on', 'off', 'start', 'load'])!, intent: 'use it' }
              : name === 'do' ? { activity: act, minutes: mins, intent: 'do something' }
                : name === 'go_out' ? { purpose: 'other', return_at: '04:00', intent: 'go out' }
                  : name === 'say' ? { to: 'all', text: 'hello', intent: 'greet' }
                    : name === 'look_at' ? { id: obj, intent: 'inspect' }
                      : name === 'write_board' ? { text: 'note', intent: 'write' }
                        : { intent: 'check' }
          calls.push(t(name, args, `${name}-${i}`))
        }
        return reply(...calls)
      }
    }
    for (let seed = 1; seed <= 200; seed++) {
      const c = demoHouse(seed)
      c.people = c.people.slice(0, 2)
      c.people.push({ ...c.people[0]!, id: 'p3', name: 'Robin', age: 14, role: 'child' })
      c.positions = { p1: 'hall', p2: 'kitchen', p3: 'bedroom1' }
      const run = await runDay(c, new LLMController(c, new RandomModel(seed), { maxCalls: 8 }), empty)
      expect(run.audit.livenessViolations ?? 0).toBe(0)
      expect(run.paused).toBeFalsy()
      expect(run.events.at(-1)?.type).toBe('day_end')
      assertTimeline(run)
      const wakeCounts = new Map<string, Map<number, number>>()
      for (const e of run.events) {
        if (e.type !== 'wake' || typeof e.payload.personId !== 'string') continue
        const perPerson = wakeCounts.get(String(e.payload.personId)) ?? new Map<number, number>()
        perPerson.set(e.t, (perPerson.get(e.t) ?? 0) + 1)
        wakeCounts.set(String(e.payload.personId), perPerson)
      }
      for (const [personId, perMinute] of wakeCounts) {
        const bad = [...perMinute.entries()].filter(([, count]) => count > 3)
        const detail = bad.map(([minute, count]) => {
          const at = run.events.filter((e) => e.type === 'wake'
            && e.payload.personId === personId && e.t === minute)
            .map((e) => String(e.payload.reason)).join(',')
          return `${minute}:${count}(${at})`
        }).join('; ')
        expect(bad.length, `${personId} wake storm at seed ${seed}: ${detail}`).toBe(0)
      }
      for (const done of run.events.filter((e) => e.type === 'cook_done')) {
        expect(done.t, `cook_done at seed ${seed}`).toBe(
          Number(done.payload.start) + Number(done.payload.duration),
        )
      }
    }
  }, 300_000)
})

describe('K3 120-minute cap', () => {
  class Seq implements AgentController {
    name = 'seq'
    constructor(private actions: Action[]) {}
    decide(): Action {
      return this.actions.shift() ?? { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
    }
  }

  it('caps an awake activity at 120 minutes with a cap wake', async () => {
    const c = onePerson(31)
    const run = await runDay(c, new Seq([
      { type: 'do', activity: 'exercise_or_hobby', minutes: 300, intent: 'exercise' },
      { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' },
    ]), empty)
    const row = run.activity.find((a) => a.activity === 'exercise_or_hobby')!
    expect(row.end - row.start).toBe(120)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'cap')).toBe(true)
  })

  it('does not cap sleep', async () => {
    const c = onePerson(32)
    c.positions = { p1: 'bedroom1' }
    const run = await runDay(c, new Seq([
      { type: 'do', activity: 'sleep', minutes: 480, intent: 'rest' },
      { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' },
    ]), empty)
    const row = run.activity.find((a) => a.activity === 'sleep')!
    expect(row.end - row.start).toBe(480)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'cap')).toBe(false)
  })
})

describe('K4 full day', () => {
  it('always produces 1440 power rows, a complete timeline and day_end', async () => {
    const c = onePerson(41)
    c.positions = { p1: 'bedroom1' }
    const run = await runDay(c, new LLMController(c, new Fake([
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'a')),
    ])), empty)
    expect(run.totalPower).toHaveLength(1440)
    expect(run.totalPower[0]?.minute).toBe(0)
    expect(run.totalPower[1439]?.minute).toBe(1439)
    expect(run.events.at(-1)?.type).toBe('day_end')
    assertTimeline(run)
  })
})

describe('K5 rule children', () => {
  it('uses no model calls for a 9-year-old and reports a missed dinner', async () => {
    const c = demoHouse(51)
    const fake = new Fake(Array.from({ length: 30 }, () =>
      reply(t('do', { activity: 'sleep', minutes: 120, intent: 'rest' }))))
    const run = await runDay(c, new LLMController(c, fake), empty)
    const calls = fake.calls.map((messages) => String(messages.find((m) => m.role === 'user')?.content ?? '')).join('\n')
    expect(run.events.some((e) => e.type === 'wake' && e.payload.personId === 'p3')).toBe(false)
    expect(run.activity.some((a) => a.personId === 'p3' && a.activity === 'sleep')).toBe(true)
    expect(run.manifest.agentKinds?.p3).toBe('rule')
    expect(calls).toContain('Mia has not had dinner yet.')
  })

  it('refuses to leave a toddler alone', async () => {
    const c = demoHouse(52)
    c.people = [c.people[0]!, { ...c.people[2]!, age: 3 }]
    c.positions = { p1: 'bedroom1', p3: 'bedroom2' }
    const fake = new Fake([
      reply(
        t('go_out', { purpose: 'shopping', return_at: '05:00', intent: 'shop' }, 'a'),
        t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b'),
      ),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => String(e.reason).includes('Someone needs to stay with Mia.'))).toBe(true)
    expect(run.activity.some((a) => a.personId === 'p1' && a.activity === 'sleep')).toBe(true)
  })
})

describe('K6 food stock', () => {
  it('rejects cooking when the hob is off', async () => {
    const c = onePerson(61)
    c.positions = { p1: 'bedroom1' }
    const fake = new Fake([
      reply(t('do', { activity: 'cook', minutes: 30, object_id: 'hob', intent: 'cook' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const text = fake.calls.flat().map((m) => String(m.content ?? '')).join('\n')
    expect(text).toContain('The hob is off.')
    expect(run.activity.some((a) => a.activity === 'cook')).toBe(false)
  })

  it('turns 3 portions of ingredients into 3 meals', async () => {
    const c = onePerson(62)
    c.positions = { p1: 'kitchen' }
    const fake = new Fake([
      reply(
        t('use', { id: 'hob', action: 'on', params: { level: 'medium' }, intent: 'heat' }, 'a'),
        t('do', { activity: 'cook', minutes: 30, object_id: 'hob', portions: 3, intent: 'cook' }, 'b'),
      ),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.stocks?.ingredients).toBe(4 - 3)
    expect(run.stocks?.meals).toBe(3)
  })

  it('rejects a meal with no cooked food and lets ready food reduce hunger', async () => {
    const c = onePerson(63)
    c.positions = { p1: 'kitchen' }
    const fake = new Fake([
      reply(t('do', { activity: 'eat', minutes: 20, intent: 'eat' }, 'a')),
      reply(
        t('use', { id: 'fridge', action: 'open', intent: 'open the fridge' }, 'b1'),
        t('use', { id: 'fridge', action: 'take', intent: 'snack' }, 'b2'),
        t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c'),
      ),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const text = fake.calls.flat().map((m) => String(m.content ?? '')).join('\n')
    expect(text).toContain('There is no cooked food ready.')
    expect(run.stocks?.ready).toBe(3 - 1)
    const snack = run.events.find((e) => e.type === 'snack')!
    expect(snack.payload.hunger).toBe(1)
  })

})
