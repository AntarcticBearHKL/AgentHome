import { describe, expect, it } from 'vitest'
import { validityOf } from './validity'
import type { ActivityRow, Audit, LoggedEvent } from './types'

const audit = { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 } as Audit
const wake = (t: number): LoggedEvent => ({ t, priority: 0, order: 0, seq: t, type: 'wake', payload: { personId: 'p1', reason: 'x' } })
const row = (activity: string, start: number, end: number): ActivityRow => ({ personId: 'p1', activity, start, end, roomId: 'living' } as ActivityRow)
const end: LoggedEvent = { t: 1440, priority: 0, order: 0, seq: 9999, type: 'day_end', payload: {} }

describe('awake gap between wakes counts only awake minutes at home', () => {
  it('an outing between two wakes is not awake time', () => {
    const activity = [row('sleep', 0, 100), row('other', 100, 110), row('out', 110, 800), row('eat', 800, 1440)]
    const events = [wake(100), wake(800), wake(900), wake(1000), wake(1100), wake(1200), wake(1300), wake(1400), end]
    const v = validityOf({ events, activity, audit })
    expect(v.reasons.filter((r) => r.includes('without a wake-up'))).toEqual([])
  })

  it('a long awake stretch with no wake is still invalid', () => {
    const activity = [row('sleep', 0, 100), row('read_or_rest', 100, 1440)]
    const events = [wake(100), wake(400), end]
    const v = validityOf({ events, activity, audit })
    expect(v.reasons.join(' ')).toContain('awake for 300 minutes without a wake-up')
  })
})

describe('04 §4.8 model call failures', () => {
  it('more than 10% failed model calls makes the household-day invalid', () => {
    const activity = [row('sleep', 0, 100), row('read_or_rest', 100, 1440)]
    const events: LoggedEvent[] = []
    for (let t = 100; t < 1440; t += 100) events.push(wake(t))
    events.push({ t: 300, priority: 0, order: 0, seq: 5000, type: 'model_error', payload: { personId: 'p1', reason: '429' } })
    events.push({ t: 400, priority: 0, order: 0, seq: 5001, type: 'model_error', payload: { personId: 'p1', reason: '429' } })
    events.push(end)
    const v = validityOf({ events, activity, audit })
    expect(v.reasons.join(' ')).toContain('model call failures: 2 of 14 wakes')
  })
})
