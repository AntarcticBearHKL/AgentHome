import { describe, expect, it } from 'vitest'
import { validateExperiment } from './experiment'

describe('F4 experiment split guard', () => {
  it('rejects the test split before freeze', () => {
    const r = validateExperiment({ path: 'A', split: 'test', households: 20, frozen: false })
    expect(r.ok).toBe(false)
    expect(r.error).toContain('frozen')
  })
  it('accepts the test split after freeze and dev before freeze', () => {
    expect(validateExperiment({ path: 'both', split: 'test', households: 20, frozen: true }).ok).toBe(true)
    expect(validateExperiment({ path: 'B', split: 'dev', households: 20, frozen: false }).ok).toBe(true)
  })
})
