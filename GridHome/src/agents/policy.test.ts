import { describe, expect, it } from 'vitest'
import { policyDisplayLine, policyNotice, windowKwh } from './policy'
import type { MeterReading } from '../kernel/types'

const reading = (wh: number): MeterReading => ({
  nowW: 1200,
  whByHalfHour: Array.from({ length: 48 }, (_, k) => (k >= 26 && k < 32 ? wh : 0)),
})

describe('T14 policy display', () => {
  it('shows a 3x peak rate in the window', () => {
    const line = policyDisplayLine({ kind: 'p1-price', normalPence: 11.76, highPence: 35.28 }, '2013-02-27', 13 * 60, reading(100))
    expect(line).toContain('price now HIGH')
    expect(line).toContain('3 times')
  })

  it('shows reward progress in window units', () => {
    const line = policyDisplayLine({ kind: 'p1-reward', baselineKwh: 0.8, rewardRate: 2 }, '2013-02-27', 13 * 60, reading(100))
    expect(line).toContain('Reward')
    expect(line).toContain('0.60 units')
  })

  it('keeps the appeal wording and the neutral control distinct', () => {
    expect(policyNotice({ kind: 'p1-appeal' })).toContain('national grid')
    expect(policyNotice({ kind: 'p1-control' })).toContain('community pool')
  })

  it('sums only the policy window', () => {
    expect(windowKwh(reading(100), { kind: 'p1-price' })).toBeCloseTo(0.6)
  })
})
