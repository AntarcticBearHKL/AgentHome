import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { systemPrompt } from './prompt'
import { priceEvents, priceDisplayLine, nextPriceEvent } from './prices'
import { toolsFor } from './tools'

describe('F3 conditions', () => {
  it('A6 adds exactly one line to the system prompt', () => {
    const c = demoHouse(36)
    const base = systemPrompt(c, c.people[0]!).split('\n')
    const a6 = systemPrompt(c, c.people[0]!, true).split('\n')
    expect(a6.length).toBe(base.length + 1)
    expect(a6.at(-1)).toContain('This research is about household electricity use.')
  })

  it('D-91: perception is in every prompt, so `look` is not offered', () => {
    expect(toolsFor().some((t) => t.function.name === 'look')).toBe(false)
    expect(toolsFor().some((t) => t.function.name === 'look_at')).toBe(true)
  })

  it('I1-I3 use the real LCL event times', () => {
    const e = nextPriceEvent('2012-12-31')!
    const d = new Date(e.start)
    const hh = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`
    const i1 = priceDisplayLine('high_low', '2012-12-31')
    const i2 = priceDisplayLine('placebo', '2012-12-31')
    const i3 = priceDisplayLine('very_high', '2012-12-31')
    expect(i1).toContain(hh)
    expect(i2).toContain(hh)
    expect(i3).toContain(hh)
    expect(i1).toContain('HIGH price')
    expect(i3).toContain('VERY HIGH')
    expect(i2).toContain('community pool')
  })

  it('D-87: on an event day the display says Today; the day before says Tomorrow', () => {
    const e = priceEvents()[0]!
    expect(priceDisplayLine('high_low', e.date)).toMatch(/^Today \d\d:\d\d-\d\d:\d\d: HIGH price$/)
    const before = new Date(`${e.date}T00:00:00Z`)
    before.setUTCDate(before.getUTCDate() - 1)
    expect(priceDisplayLine('very_high', before.toISOString().slice(0, 10))).toMatch(/^Tomorrow /)
  })
})
