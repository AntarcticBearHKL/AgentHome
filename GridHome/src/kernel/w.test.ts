import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import type { Action, AgentController } from './types'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  calls: ChatMessage[][] = []
  constructor(private replies: ChatResponse[]) {}
  async chat(messages: ChatMessage[]): Promise<ChatResponse> {
    this.calls.push(messages.map((m) => ({ ...m })))
    return this.replies.shift() ?? { content: '', reasoning: '', toolCalls: [] }
  }
}

function reply(...calls: ChatResponse['toolCalls']): ChatResponse {
  return { content: '', reasoning: '', toolCalls: calls }
}
function t(name: string, args: Record<string, unknown>, id = `${name}-x`): ChatResponse['toolCalls'][number] {
  return { id, name, arguments: JSON.stringify(args) }
}
function onePerson(seed = 1, where = 'hall') {
  const c = demoHouse(seed)
  c.people = [c.people[0]!]
  c.positions = { p1: where }
  c.bedrooms = { p1: 'bedroom1' }
  c.stocks = stocksFor(1)
  return c
}
function userText(fake: Fake): string {
  return fake.calls.flat().filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n')
}

describe('W1 short plan', () => {
  it.each(['plan', 'direct'])('X1-19: watches for 75 minutes from 18:24, then refuses to watch a switched-off TV (%s)', async (mode) => {
    const c = onePerson(19, 'living')
    const watch = { activity: 'watch_tv', until: 75, object_id: 'tv' }
    const on = { id: 'tv', action: 'on', intent: 'turn on the TV' }
    const off = { id: 'tv', action: 'off', intent: 'turn off the TV' }
    const fake = new Fake([
      reply(t('do', { activity: 'sleep', minutes: 864, intent: 'rest' })),
      ...(mode === 'plan' ? [reply(t('plan', { steps: [
        { tool: 'use', ...on }, { tool: 'do', ...watch }, { tool: 'use', ...off },
      ], intent: 'watch a programme' }))] : [
        reply(t('use', on), t('do', { ...watch, intent: 'watch a programme' })),
        reply(t('use', off)),
      ]),
      reply(t('do', { activity: 'watch_tv', minutes: 90, object_id: 'tv', intent: 'keep watching' })),
      reply(t('do', { activity: 'sleep', minutes: 600, intent: 'rest' })),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.activity.filter((a) => a.activity === 'watch_tv')).toEqual([
      { personId: 'p1', activity: 'watch_tv', start: 864, end: 939, roomId: 'living', objectId: 'tv' },
    ])
    const tv = run.power.filter((p) => p.deviceId === 'tv')
    expect(tv.filter((p) => p.w === 90).map((p) => p.minute)).toEqual(Array.from({ length: 75 }, (_, i) => 864 + i))
    expect(tv[939]?.w).toBe(6)
    expect(run.events.some((e) => e.t === 939 && e.ok === false && e.reason === 'The TV is off.')).toBe(true)
  })

  it('stops a viewer and cancels the rest of their plan when another person turns off the shared TV', async () => {
    const c = demoHouse(19)
    c.people = c.people.slice(0, 2)
    c.positions = { p1: 'living', p2: 'living' }
    const run = await runDay(c, {
      name: 'shared TV',
      async decide(ctx): Promise<Action> {
        if (ctx.personId === 'p1' && ctx.minute === 0) return {
          type: 'plan', intent: 'watch together', steps: [
            { tool: 'use', id: 'tv', action: 'on' },
            { tool: 'do', activity: 'watch_tv', minutes: 90 },
            { tool: 'say', to: 'all', text: 'The programme has ended.' },
          ],
        }
        if (ctx.personId === 'p2' && ctx.minute === 0) return { type: 'do', activity: 'other', minutes: 20, intent: 'wait' }
        if (ctx.personId === 'p2' && ctx.minute === 20) {
          await ctx.api?.execute({ type: 'use', id: 'tv', action: 'off', intent: 'switch off' })
        }
        if (ctx.personId === 'p1' && ctx.minute === 20) expect(ctx.arrival).toContain('switched off')
        return { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
      },
    }, empty)
    expect(run.activity.filter((a) => a.activity === 'watch_tv')).toEqual([
      { personId: 'p1', activity: 'watch_tv', start: 0, end: 20, roomId: 'living', objectId: 'tv' },
    ])
    expect(run.events.some((e) => e.t === 20 && e.type === 'plan_cancelled' && e.payload.reason === 'tv_off')).toBe(true)
    expect(run.events.some((e) => e.t === 20 && e.type === 'wake' && e.payload.reason === 'tv_off')).toBe(true)
    expect(run.events.some((e) => e.type === 'plan_step_start' && e.payload.index === 3)).toBe(false)
  })

  it('executes go_to, use and do without an arrival wake and records the cook', async () => {
    const c = onePerson(1, 'bedroom1')
    const fake = new Fake([
      reply(t('plan', {
        steps: [
          { tool: 'go_to', room: 'kitchen' },
          { tool: 'use', id: 'hob', action: 'on', params: { level: 'medium' } },
          { tool: 'do', activity: 'cook', minutes: 30, object_id: 'hob' },
        ], intent: 'cook dinner',
      }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, room: 'bedroom 1', intent: 'go to bed' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.filter((e) => e.type === 'wake' && e.payload.reason === 'arrived')).toHaveLength(0)
    expect(run.events.filter((e) => e.type === 'wake')).toHaveLength(2)
    expect(run.activity.some((a) => a.activity === 'cook')).toBe(true)
    expect(userText(fake)).toContain('cook')
    expect(run.events.filter((e) => e.type === 'plan_step_start').length).toBe(3)
  })

  it('cancels later steps on step_rejected and reports the refusal and remaining steps', async () => {
    const c = onePerson(2)
    const fake = new Fake([
      reply(t('plan', {
        steps: [
          { tool: 'go_to', room: 'kitchen' },
          { tool: 'use', id: 'dishwasher', action: 'start' },
          { tool: 'do', activity: 'cook', minutes: 30, object_id: 'hob' },
        ], intent: 'clean and cook',
      }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'step_rejected')).toBe(true)
    expect(userText(fake)).toContain('Steps not done: do(cook)')
    expect(userText(fake)).toContain('The dishwasher is empty.')
    expect(run.activity.some((a) => a.activity === 'cook')).toBe(false)
  })

  it('interrupts a plan when someone says the person name', async () => {
    const c = demoHouse(3)
    c.people = c.people.slice(0, 2)
    c.positions = { p1: 'living', p2: 'living' }
    c.stocks = stocksFor(2)
    let p2turn = 0
    class Two implements AgentController {
      name = 'two'
      constructor(private fake: Fake) {}
      async decide(ctx: { personId: string; minute: number }): Promise<Action> {
        if (ctx.personId === 'p2') {
          p2turn += 1
          if (p2turn === 1) return { type: 'do', activity: 'sleep', minutes: 20, intent: 'rest' }
          return { type: 'say', to: 'Priya', text: 'hello', intent: 'greet' }
        }
        return this.fake.calls.length === 0
          ? { type: 'plan', steps: [{ tool: 'do', activity: 'exercise_or_hobby', minutes: 120 }], intent: 'exercise' }
          : { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
      }
    }
    // p1 uses the direct controller above; p2 needs a commitment after say.
    const controller: AgentController = {
      name: 'mix',
      decide: async (ctx) => {
        if (ctx.personId === 'p2') {
          p2turn += 1
          if (p2turn === 1) return { type: 'do', activity: 'sleep', minutes: 20, intent: 'rest' }
          if (p2turn === 2) {
            await ctx.api?.execute({ type: 'say', to: 'Priya', text: 'hello', intent: 'greet' })
            return { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
          }
          return { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
        }
        const p1 = (controller as unknown as { turns?: number })
        p1.turns = (p1.turns ?? 0) + 1
        return p1.turns === 1
          ? { type: 'plan', steps: [{ tool: 'do', activity: 'exercise_or_hobby', minutes: 120 }], intent: 'exercise' }
          : { type: 'do', activity: 'sleep', minutes: 1440, intent: 'rest' }
      },
    }
    const run = await runDay(c, controller, empty)
    expect(run.events.some((e) => e.type === 'wake' && String(e.payload.reason).startsWith('say:'))).toBe(true)
    expect(run.events.some((e) => e.type === 'plan_cancelled')).toBe(true)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'plan_finished')).toBe(false)
  })

  it('rejects 7 steps and go_out before the end without ending the wake', async () => {
    const c = onePerson(4)
    const fake = new Fake([
      reply(t('plan', { steps: Array.from({ length: 7 }, () => ({ tool: 'do', activity: 'other', minutes: 1 })), intent: 'bad' }, 'a')),
      reply(t('plan', { steps: [{ tool: 'go_out', purpose: 'shopping', return_at: '18:00' }, { tool: 'do', activity: 'other', minutes: 1 }], intent: 'bad' }, 'b')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.audit.calls).toBe(3)
    expect(run.events.some((e) => e.type === 'plan_submit')).toBe(false)
  })

  it('caps the awake part of a plan at 120 minutes', async () => {
    const c = onePerson(5)
    const fake = new Fake([
      reply(t('plan', { steps: [{ tool: 'do', activity: 'exercise_or_hobby', minutes: 300 }], intent: 'exercise' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    const row = run.activity.find((a) => a.activity === 'exercise_or_hobby')!
    expect(row.end - row.start).toBe(120)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'cap')).toBe(true)
  })

  it('does not cap a final do(sleep)', async () => {
    const c = onePerson(6, 'bedroom1')
    const fake = new Fake([
      reply(t('plan', { steps: [{ tool: 'do', activity: 'sleep', minutes: 480 }], intent: 'rest' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.activity.find((a) => a.activity === 'sleep')!.end).toBe(480)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'cap')).toBe(false)
  })

  it('drops the calls after plan in the same reply', async () => {
    const c = onePerson(7)
    const fake = new Fake([
      reply(
        t('plan', { steps: [{ tool: 'do', activity: 'read_or_rest', minutes: 15 }], intent: 'read' }, 'a'),
        t('look', { intent: 'extra' }, 'b'),
      ),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'c')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'dropped' && e.payload.tool === 'look')).toBe(true)
  })

})

describe('W2 cross-room do', () => {
  it('walks first, starts the activity without an arrival wake and remembers from arrival', async () => {
    const c = onePerson(11, 'bedroom1')
    const fake = new Fake([
      reply(t('do', { activity: 'read_or_rest', minutes: 40, room: 'living room', intent: 'read' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.filter((e) => e.type === 'wake' && e.payload.reason === 'arrived')).toHaveLength(0)
    const row = run.activity.find((a) => a.activity === 'read_or_rest')!
    expect(row.start).toBe(3)
    expect(userText(fake)).toContain('04:03–04:43 read_or_rest (living room)')
  })

  it('does the same for do(cook, object_id=hob)', async () => {
    const c = onePerson(12, 'bedroom1')
    const hob = c.objects.find((o) => o.id === 'hob')!
    hob.running = { kind: 'constant', constantW: 1800, startedAt: 0, durationMin: 1440, energyWh: 0, action: 'on' }
    hob.state.on = true
    const fake = new Fake([
      reply(t('do', { activity: 'cook', minutes: 30, object_id: 'hob', intent: 'cook' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.filter((e) => e.type === 'wake' && e.payload.reason === 'arrived')).toHaveLength(0)
    expect(run.activity.find((a) => a.activity === 'cook')!.start).toBe(1)
  })

  it('keeps a standalone go_to waking on arrival', async () => {
    const c = onePerson(13, 'hall')
    const fake = new Fake([
      reply(t('go_to', { room: 'kitchen', intent: 'walk' }, 'a')),
      reply(t('do', { activity: 'sleep', minutes: 1440, intent: 'rest' }, 'b')),
    ])
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.events.some((e) => e.type === 'wake' && e.payload.reason === 'arrived')).toBe(true)
  })
})
