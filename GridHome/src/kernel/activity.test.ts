import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from './catalog'
import { checkCommit, createWorld, runDay, type RunResult } from './sim'
import { TraceLibrary } from './power'
import type { Action, AgentController, ControllerContext } from './types'

const empty = TraceLibrary.empty()

class Sequence implements AgentController {
  name = 'activity-sequence'
  constructor(private readonly actions: Action[]) {}
  decide(_ctx: ControllerContext): Action {
    return this.actions.shift() ?? { type: 'do', activity: 'other', minutes: 120, intent: 'wait' }
  }
}

async function run(c: ReturnType<typeof demoHouse>, actions: Action[]): Promise<RunResult> {
  return runDay(c, new Sequence(actions), empty)
}

function reasons(result: RunResult): string[] {
  return result.events.filter((e) => e.ok === false).map((e) => String(e.reason))
}

describe('generic do(activity) furniture rules', () => {
  it('refuses laundry when the named washer is empty and there is nothing to wash', async () => {
    const c = demoHouse(201)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    c.stocks = stocksFor(1)
    c.stocks.clothesDirty = 0
    c.stocks.washerLoad = 0
    c.stocks.clothesWet = 0
    const result = await run(c, [{ type: 'do', activity: 'laundry', minutes: 10, objectId: 'washer', intent: 'laundry' }])
    expect(reasons(result)).toContain('The washing machine is empty.')
    expect(result.activity.some((a) => a.activity === 'laundry')).toBe(false)
  })

  it('allows laundry when there are dirty clothes to load', async () => {
    const c = demoHouse(202)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    c.stocks = stocksFor(1)
    c.stocks.clothesDirty = 1
    const result = await run(c, [{ type: 'do', activity: 'laundry', minutes: 10, objectId: 'washer', intent: 'laundry' }])
    expect(reasons(result)).not.toContain('The washing machine is empty.')
    expect(result.activity.some((a) => a.activity === 'laundry')).toBe(true)
  })

  it('refuses an empty dishwasher but allows washing up at the sink', async () => {
    const c = demoHouse(203)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    c.stocks = stocksFor(1)
    c.stocks.dishesDirty = 0
    c.stocks.dishwasherLoad = 0
    const rejected = await run(c, [
      { type: 'do', activity: 'kitchen_cleanup', minutes: 10, objectId: 'dishwasher', intent: 'clean' },
    ])
    expect(reasons(rejected)).toContain('The dishwasher is empty.')
    const accepted = await run(c, [
      { type: 'do', activity: 'kitchen_cleanup', minutes: 10, objectId: 'sink', intent: 'clean' },
    ])
    expect(accepted.activity.some((a) => a.activity === 'kitchen_cleanup')).toBe(true)
  })

  it('requires a bed or sofa for sleep and a compatible object for named furniture', async () => {
    const c = demoHouse(204)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    const noBed = await run(c, [{ type: 'do', activity: 'sleep', minutes: 30, intent: 'rest' }])
    expect(reasons(noBed)).toContain('There is no bed or sofa here.')

    const bedroom = demoHouse(205)
    bedroom.people = [bedroom.people[0]!]
    bedroom.positions = { p1: 'bedroom1' }
    const badObject = await run(bedroom, [
      { type: 'do', activity: 'sleep', minutes: 30, objectId: 'tv', intent: 'rest' },
    ])
    expect(reasons(badObject).some((r) => r.includes('You cannot sleep with the tv'))).toBe(true)

    const good = await run(demoHouse(206), [
      { type: 'do', activity: 'sleep', minutes: 30, objectId: 'bed1', intent: 'rest' },
    ])
    expect(good.activity.some((a) => a.activity === 'sleep')).toBe(true)
  })

  it('does not let two people use the same appliance', () => {
    const c = demoHouse(221)
    c.people = c.people.slice(0, 2)
    c.positions = { p1: 'kitchen', p2: 'kitchen' }
    const world = createWorld(c)
    const p1 = world.people[0]!
    const p2 = world.people[1]!
    p2.busyUntil = 100
    const hob = world.objects.find((o) => o.type === 'hob')!
    hob.running = {
      kind: 'constant', traceId: 'test', constantW: 1800, startedAt: 0,
      durationMin: 1440, energyWh: 0, action: 'on', userId: p2.id,
    }
    hob.occupiedBy = p2.id
    const check = checkCommit(world, p1, {
      type: 'do', activity: 'cook', minutes: 20, objectId: 'hob', portions: 1, intent: 'cook',
    })
    expect(check.ok).toBe(false)
    expect(check.reason).toContain('in use by')
  })

  it('keeps the fridge closed until it is explicitly opened', async () => {
    const c = demoHouse(217)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    c.stocks = stocksFor(1)
    const closed = await run(c, [
      { type: 'use', id: 'fridge', action: 'take', intent: 'snack' },
    ])
    expect(reasons(closed)).toContain('The fridge is closed. Open it first.')
    const open = await run(c, [
      { type: 'use', id: 'fridge', action: 'open', intent: 'open' },
      { type: 'use', id: 'fridge', action: 'take', intent: 'snack' },
    ])
    expect(reasons(open)).not.toContain('The fridge is closed. Open it first.')
    expect(open.events.some((e) => e.type === 'snack')).toBe(true)
  })

  it('allows changing the hob level while it is already on', async () => {
    const c = demoHouse(218)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    const result = await run(c, [
      { type: 'use', id: 'hob', action: 'on', params: { level: 'low' }, intent: 'low' },
      { type: 'use', id: 'hob', action: 'on', params: { level: 'high' }, intent: 'high' },
    ])
    expect(reasons(result).some((r) => r.includes('already running'))).toBe(false)
    expect(result.objects?.find((o) => o.type === 'hob')?.state.level).toBe('high')
  })

  it('treats turning on an already-on TV or light as a no-op', async () => {
    const c = demoHouse(219)
    c.people = [c.people[0]!]
    c.positions = { p1: 'living' }
    const result = await run(c, [
      { type: 'use', id: 'tv', action: 'on', intent: 'on' },
      { type: 'use', id: 'tv', action: 'on', intent: 'on again' },
      { type: 'use', id: 'light_living', action: 'on', intent: 'light' },
      { type: 'use', id: 'light_living', action: 'on', intent: 'light again' },
    ])
    expect(reasons(result).some((r) => r.includes('already running'))).toBe(false)
    expect(result.events.filter((e) => e.type === 'device_start' && e.payload.objectId === 'tv')).toHaveLength(1)
    expect(result.events.filter((e) => e.type === 'device_start' && e.payload.objectId === 'light_living')).toHaveLength(1)
  })

  it('places an oven in the generated household', () => {
    expect(demoHouse(220).objects.some((o) => o.type === 'oven')).toBe(true)
  })

  it('keeps personal care in a bathroom or bedroom, not in the kitchen or living room', async () => {
    const living = demoHouse(213)
    living.people = [living.people[0]!]
    living.positions = { p1: 'living' }
    expect(reasons(await run(living, [
      { type: 'do', activity: 'personal_care', minutes: 10, intent: 'wash' },
    ]))).toContain('Personal care belongs in a bathroom or bedroom.')

    const kitchen = demoHouse(214)
    kitchen.people = [kitchen.people[0]!]
    kitchen.positions = { p1: 'kitchen' }
    expect(reasons(await run(kitchen, [
      { type: 'do', activity: 'personal_care', minutes: 10, objectId: 'sink', intent: 'wash' },
    ]))).toContain('Personal care belongs in a bathroom or bedroom.')

    for (const room of ['bathroom', 'bedroom1']) {
      const c = demoHouse(room === 'bathroom' ? 215 : 216)
      c.people = [c.people[0]!]
      c.positions = { p1: room }
      const ok = await run(c, [{ type: 'do', activity: 'personal_care', minutes: 10, intent: 'wash' }])
      expect(ok.activity.some((a) => a.activity === 'personal_care')).toBe(true)
    }
  })

  it('requires a running TV, and accepts a sofa only as the viewer anchor', async () => {
    const c = demoHouse(207)
    c.people = [c.people[0]!]
    c.positions = { p1: 'living' }
    const off = await run(c, [
      { type: 'do', activity: 'watch_tv', minutes: 10, objectId: 'sofa', intent: 'watch' },
    ])
    expect(reasons(off)).toContain('The TV is off.')

    const bad = await run(c, [
      { type: 'do', activity: 'watch_tv', minutes: 10, objectId: 'fridge', intent: 'watch' },
    ])
    expect(reasons(bad).some((r) => r.includes('You cannot watch_tv with the fridge'))).toBe(true)

    const on = await run(c, [
      { type: 'use', id: 'tv', action: 'on', intent: 'turn on' },
      { type: 'do', activity: 'watch_tv', minutes: 10, objectId: 'sofa', intent: 'watch' },
    ])
    expect(on.activity.some((a) => a.activity === 'watch_tv')).toBe(true)
  })

  it('requires a computer to be on when one is named for screen leisure', async () => {
    const c = demoHouse(208)
    c.people = [c.people[0]!]
    c.positions = { p1: 'living' }
    c.objects.push({ id: 'computer', type: 'computer', roomId: 'living', x: 8, y: 1, w: 1, h: 1, state: { on: false } })
    const off = await run(c, [
      { type: 'do', activity: 'screen_leisure', minutes: 10, objectId: 'computer', intent: 'screen' },
    ])
    expect(reasons(off)).toContain('The computer is off.')

    const on = await run(c, [
      { type: 'use', id: 'computer', action: 'on', intent: 'turn on' },
      { type: 'do', activity: 'screen_leisure', minutes: 10, objectId: 'computer', intent: 'screen' },
    ])
    expect(on.activity.some((a) => a.activity === 'screen_leisure')).toBe(true)
  })

  it('walks to the front door before leaving on go_out', async () => {
    const c = demoHouse(212)
    c.people = [c.people[0]!]
    c.positions = { p1: 'bedroom1' }
    const result = await run(c, [
      { type: 'go_out', purpose: 'work', return_at: '17:30', intent: 'work' },
    ])
    const out = result.activity.find((a) => a.activity === 'out')
    expect(out?.roomId).toBe('hall')
    expect(out?.start).toBeGreaterThan(0)
  })

  it('does not let use(front_door, go_out) silently leave the house', async () => {
    const c = demoHouse(211)
    c.people = [c.people[0]!]
    c.positions = { p1: 'hall' }
    const result = await run(c, [
      { type: 'use', id: 'front_door', action: 'go_out', intent: 'leave' },
    ])
    expect(reasons(result).some((r) => r.includes('There is no "go_out" action'))).toBe(true)
    expect(result.activity.some((a) => a.activity === 'out')).toBe(false)
  })

  it('refuses childcare without a child and socialising with nobody there', async () => {
    const alone = demoHouse(209)
    alone.people = [alone.people[0]!]
    alone.positions = { p1: 'living' }
    expect(reasons(await run(alone, [
      { type: 'do', activity: 'childcare', minutes: 10, intent: 'care' },
    ]))).toContain('There is no child at home to look after.')
    expect(reasons(await run(alone, [
      { type: 'do', activity: 'socialise_at_home', minutes: 10, intent: 'talk' },
    ]))).toContain('There is no one here to spend time with.')

    const together = demoHouse(210)
    together.people = together.people.slice(0, 2)
    together.positions = { p1: 'living', p2: 'living' }
    const ok = await run(together, [
      { type: 'do', activity: 'socialise_at_home', minutes: 10, intent: 'talk' },
    ])
    expect(ok.activity.some((a) => a.activity === 'socialise_at_home')).toBe(true)
  })
})
