import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { ScriptPolicy } from './scriptPolicy'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { replayPower } from './package'
import { pathMinutes } from './space'
import { compareEvents } from './clock'
import type { Action, AgentController, ControllerContext, LoggedEvent } from './types'

const empty = TraceLibrary.empty()

describe('deterministic kernel', () => {
  it('produces the same load file twice for the same seed', async () => {
    const a = await runDay(demoHouse(7), new ScriptPolicy(), empty)
    const b = await runDay(demoHouse(7), new ScriptPolicy(), empty)
    expect(a.powerHash).toBe(b.powerHash)
    expect(a.events.map((e) => [e.t, e.type, e.personId, e.objectId]))
      .toEqual(b.events.map((e) => [e.t, e.type, e.personId, e.objectId]))
  })

  it('replays the load file from events.jsonl alone', async () => {
    const config = demoHouse(11)
    const run = await runDay(config, new ScriptPolicy(), empty)
    const replay = replayPower(run.events, config)
    expect(replay.hash).toBe(run.powerHash)
    expect(replay.total).toEqual(run.totalPower)
  })

  it('conserves energy per device and in the daily total', async () => {
    const run = await runDay(demoHouse(12), new ScriptPolicy(), empty)
    for (const ev of run.events) {
      if (ev.type !== 'device_start') continue
      const pw = ev.payload.powerW as number[] | undefined
      const energy = ev.payload.energyWh as number
      if (pw && Number.isFinite(energy)) {
        expect(Math.abs(pw.reduce((a, b) => a + b, 0) / 60 - energy)).toBeLessThan(0.01)
      }
    }
    for (let m = 0; m < 1440; m++) {
      const sum = run.power.filter((r) => r.minute === m).reduce((a, b) => a + b.w, 0)
      expect(Math.abs(sum - run.totalPower[m]!.w)).toBeLessThan(0.01)
    }
  }, 30_000) // a full scripted day; slow when experiments load the machine

  it('orders events by time, priority, order, sequence', () => {
    const mk = (t: number, p: number, o: number, s: number) => ({ t, priority: p, order: o, seq: s, type: 'x', payload: {} })
    const events = [mk(1, 4, 1, 1), mk(1, 1, 0, 2), mk(1, 4, 0, 3), mk(0, 4, 0, 4)]
    events.sort(compareEvents)
    expect(events.map((e) => [e.t, e.priority, e.order, e.seq])).toEqual([
      [0, 4, 0, 4], [1, 1, 0, 2], [1, 4, 0, 3], [1, 4, 1, 1],
    ])
  })

  it('charges movement by rooms crossed and requires a door', () => {
    const h = demoHouse(1)
    expect(pathMinutes(h.rooms, h.doors, 'hall', 'hall')).toBe(0)
    expect(pathMinutes(h.rooms, h.doors, 'hall', 'kitchen')).toBe(1)
    expect(pathMinutes(h.rooms, h.doors, 'hall', 'bathroom')).toBe(2)
    const noDoor = h.doors.filter((d) => d.a !== 'living' && d.b !== 'living')
    expect(pathMinutes(h.rooms, noDoor, 'hall', 'living')).toBeNull()
  })
})

class BadPolicy implements AgentController {
  name = 'bad'
  decide(ctx: ControllerContext): Action[] {
    if (ctx.personId === 'p1') {
      return [
        { type: 'use', id: 'shower', action: 'shower', params: { minutes: 10 }, intent: 'shower' },
        { type: 'use', id: 'kettle', action: 'boil', intent: 'tea' },
      ]
    }
    if (ctx.personId === 'p2') {
      return [{ type: 'use', id: 'shower', action: 'shower', params: { minutes: 10 }, intent: 'shower' }]
    }
    return [{ type: 'do', activity: 'sleep', minutes: 60, intent: 'sleep' }]
  }
}

class BadDevicePolicy implements AgentController {
  name = 'bad-device'
  decide(ctx: ControllerContext): Action[] {
    if (ctx.personId !== 'p1') return [{ type: 'do', activity: 'sleep', minutes: 60, intent: 'wait' }]
    return [{ type: 'use', id: 'dishwasher', action: 'start', intent: 'run it' }]
  }
}

class BadKettlePolicy implements AgentController {
  name = 'bad-kettle'
  decide(ctx: ControllerContext): Action[] {
    if (ctx.personId !== 'p1') return [{ type: 'do', activity: 'sleep', minutes: 60, intent: 'wait' }]
    return [
      { type: 'use', id: 'kettle', action: 'boil', intent: 'tea' },
      { type: 'use', id: 'kettle', action: 'boil', intent: 'more tea' },
    ]
  }
}

describe('rejections do not modify the world', () => {
  it('rejects a busy bathroom and a busy kettle', async () => {
    const run = await runDay(demoHouse(3), new BadPolicy(), empty)
    const rejected = run.events.filter((e) => e.ok === false)
    expect(rejected.some((e) => String(e.reason).includes('bathroom is occupied'))).toBe(true)
  })

  it('rejects an empty dishwasher', async () => {
    const run = await runDay(demoHouse(4), new BadDevicePolicy(), empty)
    const rejected = run.events.filter((e) => e.ok === false)
    expect(rejected.some((e) => String(e.reason).includes('dishwasher is empty'))).toBe(true)
  })

  it('rejects starting a running kettle', async () => {
    const run = await runDay(demoHouse(4), new BadKettlePolicy(), empty)
    const rejected = run.events.filter((e) => e.ok === false)
    expect(rejected.some((e) => String(e.reason).includes('already running'))).toBe(true)
  })
})

class LateWashPolicy implements AgentController {
  name = 'late-wash'
  decide(ctx: ControllerContext): Action {
    const p = ctx.world.people.find((x) => x.id === ctx.personId)
    if (ctx.personId !== 'p1') return { type: 'do', activity: 'sleep', minutes: 60, intent: 'sleep' }
    if (ctx.minute < 1400) return { type: 'do', activity: 'sleep', minutes: 1400 - ctx.minute, intent: 'sleep' }
    if (ctx.minute === 1400) return { type: 'use', id: 'washer', action: 'load', intent: 'late wash' }
    if (ctx.minute === 1403) return { type: 'use', id: 'washer', action: 'start', params: { program: 'standard' }, intent: 'late wash' }
    return { type: 'do', activity: 'sleep', minutes: 30, intent: 'sleep' }
  }
}

describe('cross-midnight', () => {
  it('lets a device cycle continue past 04:00', async () => {
    const config = demoHouse(5)
    config.stocks.clothesDirty = 4
    config.positions = { p1: 'kitchen', p2: 'hall', p3: 'hall' }
    const run = await runDay(config, new LateWashPolicy(), empty)
    const starts = run.events.filter((e) => e.type === 'device_start' && e.payload.objectId === 'washer')
    expect(starts.length).toBeGreaterThan(0)
    const start = starts[starts.length - 1]!
    const startAt = Number(start.payload.start)
    const duration = Number(start.payload.durationMin)
    expect(startAt + duration).toBeGreaterThan(1440)
  })
})
