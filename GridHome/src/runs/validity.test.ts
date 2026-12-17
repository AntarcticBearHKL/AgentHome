import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { fixture } from '../paths'
import { validityOfDir } from './validity'

const runs = fixture()

describe('V1 household-day validity', () => {
  it('marks the F8 three-person run invalid with reasons', () => {
    const report = validityOfDir(path.join(runs, 'f8-three'))
    expect(report.valid).toBe(false)
    expect(report.reasons.length).toBeGreaterThan(0)
    expect(report.reasons.join(' ')).toContain('day_end')
  })

  it('marks the G0 scripted day valid and reports rates', () => {
    const report = validityOfDir(path.join(runs, 'p2-g0'))
    expect(report.valid).toBe(true)
    expect(report.metrics.wakes).toBeGreaterThan(0)
    expect(report.metrics.uncommittedRate).toBe(0)
  })
})
