import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { replayPower } from './package'
import { indoorLux, lightBand, outdoorLux, solarElevation, ukOffsetHours } from './daylight'
import type { Action, AgentController, ControllerContext, KernelOptions, MeterReading } from './types'

const empty = TraceLibrary.empty()
const wait = (minutes: number): Action => ({ type: 'do', activity: 'sleep', minutes, intent: 'wait' })

/** p1 cleans its room at 04:00 (dark), switching the light on first when asked to. */
class Cleaner implements AgentController {
  name = 'x9-script'
  private n = 0
  readonly meters: Array<MeterReading | undefined> = []
  constructor(private readonly lightFirst: boolean) {}
  decide(ctx: ControllerContext): Action[] {
    this.meters.push(ctx.meter)
    if (ctx.personId !== 'p1') return [wait(120)]
    const me = ctx.world.people.find((p) => p.id === 'p1')!
    const light = ctx.world.objects.find((o) => o.roomId === me.roomId && o.type === 'light')!
    const steps: Action[] = this.lightFirst
      ? [{ type: 'use', id: light.id, action: 'on', intent: 'see' }, { type: 'do', activity: 'cleaning', minutes: 20, intent: 'tidy' }]
      : [{ type: 'do', activity: 'cleaning', minutes: 20, intent: 'tidy' }]
    return [steps[this.n++] ?? wait(600)]
  }
}

async function run(options: KernelOptions, lightFirst = false) {
  const config = { ...demoHouse(5, '2013-01-18'), cloudByHour: Array.from({ length: 24 }, () => 100) }
  const script = new Cleaner(lightFirst)
  const r = await runDay(config, script, empty, options)
  return {
    reasons: r.events.filter((e) => e.ok === false).map((e) => String(e.reason)),
    replays: replayPower(r.events, config).hash === r.powerHash,
    meters: script.meters,
    r,
  }
}

describe('X9 indoor daylight model (kernel/daylight.ts)', () => {
  it('puts the sun where it is in London', () => {
    expect(solarElevation('2013-06-21', 13 * 60)).toBeGreaterThan(60)
    expect(solarElevation('2013-06-21', 13 * 60)).toBeLessThan(64)
    expect(solarElevation('2013-12-21', 12 * 60)).toBeGreaterThan(13)
    expect(solarElevation('2013-12-21', 12 * 60)).toBeLessThan(17)
    expect(outdoorLux('2013-12-21', 2 * 60, 0)).toBe(0)
    expect(ukOffsetHours('2013-03-30')).toBe(0)
    expect(ukOffsetHours('2013-03-31')).toBe(1)
    expect(ukOffsetHours('2013-10-26')).toBe(1)
    expect(ukOffsetHours('2013-10-27')).toBe(0)
  })
  it('makes a dull winter day dark indoors and a bright one light', () => {
    expect(lightBand(indoorLux('2013-01-18', 10 * 60, 'kitchen', 100))).toBe('dark')
    expect(lightBand(indoorLux('2013-01-18', 12 * 60, 'living', 0))).toBe('bright')
    expect(indoorLux('2013-07-09', 12 * 60, 'living', 100)).toBeLessThan(indoorLux('2013-07-09', 12 * 60, 'living', 0))
  })
})

describe('X9 sight activities need light (option daylight)', () => {
  it('refuses cleaning in a dark room with the light off', async () => {
    const r = await run({ daylight: true })
    expect(r.reasons.some((x) => x.startsWith('It is too dark in the'))).toBe(true)
  })
  it('allows it once the light is on, and the load file replays', async () => {
    const r = await run({ daylight: true }, true)
    expect(r.reasons.filter((x) => x.startsWith('It is too dark'))).toEqual([])
    expect(r.replays).toBe(true)
  })
  it('changes nothing without the option', async () => {
    const r = await run({})
    expect(r.reasons.filter((x) => x.startsWith('It is too dark'))).toEqual([])
  })
})

describe('X10 meter readings (option meter)', () => {
  it('are absent without the option', async () => {
    const r = await run({})
    expect(r.meters.every((m) => m === undefined)).toBe(true)
  })
  it('match the end-of-day accounting', async () => {
    const r = await run({ meter: true }, true)
    const readings = r.meters.filter((m): m is MeterReading => m !== undefined)
    expect(readings.length).toBeGreaterThan(0)
    const last = readings[readings.length - 1]!
    const k = last.whByHalfHour.length
    const minutes = r.r.totalPower.filter((row) => row.minute < 30 * (k - 1))
    const whFull = minutes.reduce((a, row) => a + row.w / 60, 0)
    const whShown = last.whByHalfHour.slice(0, k - 1).reduce((a, v) => a + v, 0)
    expect(Math.abs(whShown - whFull)).toBeLessThan(1 * k)
  })
  it('leave the power file identical to a run without them', async () => {
    const a = await run({}, true)
    const b = await run({ meter: true }, true)
    expect(b.r.powerHash).toBe(a.r.powerHash)
  })
})
