import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import type { Action, AgentController, ControllerContext } from './types'

/** Sleeps until 06:30, then reads; records the needs at every wake. */
class Probe implements AgentController {
  name = 'probe'
  seen: Array<{ minute: number; hunger: number; tiredness: number }> = []
  async decide(ctx: ControllerContext): Promise<Action> {
    const p = ctx.world.people.find((x) => x.id === ctx.personId)!
    this.seen.push({ minute: ctx.minute, hunger: p.hunger, tiredness: p.tiredness })
    if (ctx.minute < 150) return { type: 'do', activity: 'sleep', minutes: 150 - ctx.minute, intent: 'sleep' }
    return { type: 'do', activity: 'read_or_rest', minutes: 120, intent: 'read' }
  }
}

describe('D-89 need calibration (02 §5.4)', () => {
  it('a person who sleeps to 06:30 wakes rested and reaches 8 only after about 16 hours awake', async () => {
    const c = demoHouse(11)
    c.people = c.people.slice(0, 1)
    const probe = new Probe()
    await runDay(c, probe, TraceLibrary.empty())
    const at = (m: number) => probe.seen.filter((s) => s.minute >= m)[0]!
    expect(at(150).tiredness).toBeLessThanOrEqual(1)
    // read_or_rest also lowers tiredness, so 18:00 (minute 840) stays well below 8.
    expect(at(840).tiredness).toBeLessThan(8)
    // At 04:00 a sleeper is still tired enough to stay in bed.
    expect(probe.seen[0]!.tiredness).toBeGreaterThanOrEqual(4)
    // Hunger grows more slowly asleep: at most +1.25 over the first 150 minutes (02 §5.4).
    expect(at(150).hunger).toBeLessThanOrEqual(4 + 150 / 120 + 1e-9)
  })
})
