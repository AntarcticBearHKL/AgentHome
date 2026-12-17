import { describe, expect, it } from 'vitest'
import path from 'node:path'
import type { ActivityRow, Audit, LoggedEvent } from './types'
import { validityOf } from './validity'
import { fixture } from '../paths'
import { validityOfDir } from '../runs/validity'

const audit: Audit = { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 }

function wake(t: number, personId: string, reason: string): LoggedEvent {
  return { t, priority: 4, order: 0, seq: t, type: 'wake', payload: { personId, reason } }
}

describe('N1 wake storm invalidity (D-82)', () => {
  it('marks a day invalid when one person is woken four times in a minute', () => {
    const events: LoggedEvent[] = [
      wake(10, 'p1', 'say:A'), wake(10, 'p1', 'say:B'), wake(10, 'p1', 'say:C'), wake(10, 'p1', 'need'),
      { t: 1440, priority: 0, order: 0, seq: 99, type: 'day_end', payload: {} },
    ]
    const activity: ActivityRow[] = [
      { personId: 'p1', activity: 'sleep', start: 0, end: 1440, roomId: 'bedroom1' },
    ]
    const report = validityOf({ events, activity, audit })
    expect(report.valid).toBe(false)
    const storm = report.reasons.find((r) => r.includes('wake_storm'))
    expect(storm).toBeTruthy()
    expect(storm).toContain('p1')
    expect(storm).toContain('10')
    expect(storm).toContain('4')
  })

  it('accepts three wakes in one minute', () => {
    const events: LoggedEvent[] = [
      wake(10, 'p1', 'say:A'), wake(10, 'p1', 'say:B'), wake(10, 'p1', 'need'),
      { t: 1440, priority: 0, order: 0, seq: 99, type: 'day_end', payload: {} },
    ]
    const activity: ActivityRow[] = [
      { personId: 'p1', activity: 'sleep', start: 0, end: 1440, roomId: 'bedroom1' },
    ]
    expect(validityOf({ events, activity, audit }).valid).toBe(true)
  })

  it('finds the wake storm in both X1-prime run packages offline', () => {
    const root = fixture('x1b', 'jobs')
    for (const id of ['x1-child', 'x1-adult']) {
      const report = validityOfDir(path.join(root, id))
      expect(report.valid, id).toBe(false)
      expect(report.reasons.join(' '), id).toContain('wake_storm')
    }
  })
})
