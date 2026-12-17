import { describe, expect, it } from 'vitest'
import { checkHousehold, generateHousehold, listSources } from './households'

describe('U1 development household generation', () => {
  it('generates and checks one household from every source', () => {
    const cases = [
      ['ATUS', 'ATUS-20240101240107'],
      ['REFIT', 'REFIT04'],
      ['CASAS', 'hh104'],
      ['LONDON', 'synthetic-1'],
    ] as const
    for (const [source, id] of cases) {
      const config = generateHousehold(source, id, 20241124)
      expect(config.people.length).toBeGreaterThan(0)
      expect(checkHousehold(config), `${source}: ${checkHousehold(config).join('; ')}`).toEqual([])
      for (const p of config.people) expect(config.bedrooms?.[p.id]).toBeTruthy()
    }
  })

  it('refuses test-split REFIT households in the backend', () => {
    expect(() => generateHousehold('REFIT', 'REFIT01')).toThrow(/test split/)
    expect(() => generateHousehold('ATUS', 'ATUS-20240101240005')).toThrow(/test split/)
  })

  it('lists only development sources', () => {
    const options = listSources()
    expect(options.some((o) => o.source === 'REFIT' && o.id === 'REFIT07')).toBe(true)
    expect(options.some((o) => o.id === 'REFIT01')).toBe(false)
  })
})
