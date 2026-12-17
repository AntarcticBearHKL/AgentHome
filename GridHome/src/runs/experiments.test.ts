import { describe, expect, it } from 'vitest'
import { experimentJobs, t10HouseDays, t12HouseDays, SCALE } from './experiments'
import { readSplit } from './splits'

describe('D-86 experiment job lists', () => {
  it('are deterministic and sized as declared', () => {
    expect(t12HouseDays()).toEqual(t12HouseDays())
    expect(t12HouseDays().length).toBeGreaterThan(0)
    expect(t12HouseDays().length).toBeLessThanOrEqual(SCALE.T12.houses * SCALE.T12.daysPerHouse)
  })

  it('T12 only uses test-split homes', () => {
    const refit = readSplit('REFIT')!
    for (const h of t12HouseDays()) expect(refit.get(h.houseId)).toBe('test')
  })

  it('T13 is a 10-day illustrative comparison against T1', () => {
    const jobs = experimentJobs('T13')
    expect(jobs).toHaveLength(10)
    expect(jobs.every((j) => j.condition === 'OneShot' && j.event === 'holiday')).toBe(true)
    expect(jobs.every((j) => j.pairOf?.startsWith('T1/'))).toBe(true)
  })

  it('T10 pairs every event day with a normal day on the same weekday', () => {
    const days = t10HouseDays()
    const wd = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
    for (let i = 0; i < days.length; i += 2) {
      expect(days[i]!.high).toBe(true)
      expect(days[i + 1]!.high).toBe(false)
      expect(wd(days[i]!.date)).toBe(wd(days[i + 1]!.date))
      expect(days[i]!.houseId).toBe(days[i + 1]!.houseId)
    }
  })
})
