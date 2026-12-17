import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { replayPower } from './package'
import type { Action, AgentController, ControllerContext } from './types'

const empty = TraceLibrary.empty()
const wait = (minutes: number): Action => ({ type: 'do', activity: 'other', minutes, intent: 'wait' })
const use = (id: string, action: string, params: Record<string, unknown> = {}): Action => ({ type: 'use', id, action, params, intent: action })

/** p1 takes the scripted actions one decision at a time; everyone else sleeps. */
class Script implements AgentController {
  name = 'q14-script'
  private n = 0
  constructor(private readonly steps: Action[]) {}
  decide(ctx: ControllerContext): Action[] {
    if (ctx.personId !== 'p1') return [wait(120)]
    return [this.steps[this.n++] ?? wait(600)]
  }
}

const WASH = [use('dishwasher', 'load', { n: 4 }), use('dishwasher', 'start', { program: 'standard' }), wait(200)]

async function run(steps: Action[]) {
  const config = demoHouse(5)
  config.stocks = { ...config.stocks, dishesDirty: 12 }
  const r = await runDay(config, new Script(steps), empty)
  return {
    reasons: r.events.filter((e) => e.ok === false).map((e) => String(e.reason)),
    starts: r.events.filter((e) => e.type === 'device_start' && e.payload?.objectId === 'dishwasher').length,
    replays: replayPower(r.events, config).hash === r.powerHash,
  }
}

describe('Q14 washed contents (02 §4.2: dirty dishes -> in the machine -> clean dishes)', () => {
  it('refuses loading while the dishwasher runs', async () => {
    const r = await run([use('dishwasher', 'load', { n: 4 }), use('dishwasher', 'start', { program: 'standard' }), use('dishwasher', 'load', { n: 2 })])
    expect(r.reasons).toContain('The dishwasher is running.')
  })
  it('refuses washing a clean load again', async () => {
    const r = await run([...WASH, use('dishwasher', 'start', { program: 'standard' })])
    expect(r.reasons).toContain('The dishes inside are already clean.')
    expect(r.starts).toBe(1)
  })
  it('refuses adding dirty dishes to a clean load', async () => {
    const r = await run([...WASH, use('dishwasher', 'load', { n: 2 })])
    expect(r.reasons).toContain('There are clean dishes inside. Unload them first.')
  })
  it('after unloading, a new load washes again and the load file replays', async () => {
    const r = await run([...WASH, use('dishwasher', 'unload'), use('dishwasher', 'load', { n: 2 }), use('dishwasher', 'start', { program: 'standard' }), wait(200)])
    expect(r.reasons).toEqual([])
    expect(r.starts).toBe(2)
    expect(r.replays).toBe(true)
  })
})
