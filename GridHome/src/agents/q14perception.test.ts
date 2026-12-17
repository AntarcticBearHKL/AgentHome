import { describe, expect, it } from 'vitest'
import { describeObject } from './perception'

describe('Q14 perception of a finished wash', () => {
  it('says a finished load is clean instead of "loaded"', async () => {
    const obj = { id: 'dishwasher', type: 'dishwasher', roomId: 'kitchen', state: { running: false, washed: true } } as any
    const stocks = { dishwasherLoad: 4, washerLoad: 0 } as any
    expect(describeObject(obj, stocks)).toContain('clean dishes inside')
    expect(describeObject({ ...obj, state: { running: false } }, stocks)).toContain('(loaded)')
    expect(describeObject({ ...obj, type: 'washer', id: 'washer' }, { dishwasherLoad: 0, washerLoad: 2 } as any)).toContain('washed clothes inside')
  })
})
