import { describe, expect, it } from 'vitest'
import { CONDITIONS, CONDITION_IDS, changedKeys, flagsFor, monitorText } from './conditions'

describe('P6 condition library', () => {
  it('keeps every condition one change away from Ours', () => {
    const expected: Record<string, string[]> = {
      B0: ['mode'],
      A6: ['hawthorne'],
      I1: ['monitor'], I2: ['monitor'], I3: ['monitor'],
      L1: ['daylight'], M1: ['meter'],
      P1C: ['policy'], P1A: ['policy'], P1P: ['policy'], P1R: ['policy'],
    }
    for (const [id, keys] of Object.entries(expected)) {
      expect(changedKeys(id as keyof typeof CONDITIONS)).toEqual(keys)
    }
  })

  it('has all and only the designed conditions', () => {
    expect(CONDITION_IDS).toHaveLength(12)
    expect(new Set(CONDITION_IDS).size).toBe(12)
    expect(CONDITIONS.Ours.flags.mode).toBe('simulate')
  })

  it('does not mutate the registry when flags are handed out', () => {
    const f = flagsFor('A6')
    f.hawthorne = false
    expect(CONDITIONS.A6.flags.hawthorne).toBe(true)
  })

  it('renders the three display conditions', () => {
    expect(monitorText('high_low')).toContain('HIGH price')
    expect(monitorText('placebo')).toContain('community pool')
    expect(monitorText('very_high')).toContain('VERY HIGH')
  })
})
