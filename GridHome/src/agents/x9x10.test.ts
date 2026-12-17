import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { findBanned } from './audit'
import { METER_PROMPT_LINES, highWindow, meterDisplayLine, spentPounds, withMeterLines } from './meter'
import { systemPrompt } from './prompt'
import { perceptionText } from './perception'
import type { WorldView } from '../kernel/types'

const EVENTS = [{ date: '2013-01-19', start: '2013-01-19T17:00:00', end: '2013-01-19T22:30:00' }]
const reading = { nowW: 2400, whByHalfHour: Array.from({ length: 26 }, () => 100) }

describe('X10 in-home display (agents/meter.ts)', () => {
  it('reads the LCL window, including its last half-hour', () => {
    expect(highWindow('2013-01-19', EVENTS)).toEqual({ start: 17 * 60, end: 23 * 60 })
    expect(highWindow('2013-01-20', EVENTS)).toBeNull()
  })
  it('says what the price is now and later today', () => {
    expect(meterDisplayLine('2013-01-19', 10 * 60, reading, EVENTS)).toContain('price now NORMAL; HIGH price today 17:00-23:00')
    expect(meterDisplayLine('2013-01-19', 14 * 60, reading, EVENTS)).toContain('price now HIGH (about 6 times the normal rate) until 23:00')
    expect(meterDisplayLine('2013-01-19', 19 * 60 + 30, reading, EVENTS)).toContain('the HIGH price period today was 17:00-23:00')
    expect(meterDisplayLine('2013-01-20', 10 * 60, reading, EVENTS)).toContain('price NORMAL all day today')
    expect(meterDisplayLine('2013-01-20', 10 * 60, reading, EVENTS)).toContain('drawing 2.40 kW')
  })
  it('charges the high rate only inside the window', () => {
    // 26 half-hours of 100 Wh from 04:00 reach 17:00: all at the normal rate.
    expect(spentPounds(reading, '2013-01-19', EVENTS)).toBeCloseTo(26 * 0.1 * 0.1176, 6)
    const later = { nowW: 0, whByHalfHour: Array.from({ length: 28 }, () => 100) }
    expect(spentPounds(later, '2013-01-19', EVENTS)).toBeCloseTo((26 * 0.1176 + 2 * 0.672) * 0.1, 6)
  })
  it('passes the audit: the display line under its exception, the prompt lines strictly', () => {
    for (const m of [10 * 60, 14 * 60, 20 * 60]) {
      expect(findBanned(`On the kitchen display: ${meterDisplayLine('2013-01-19', m, reading, EVENTS)}`, true)).toEqual([])
    }
    for (const line of METER_PROMPT_LINES) expect(findBanned(line)).toEqual([])
  })
  it('leaves the Ours system prompt unchanged', () => {
    const config = demoHouse(5, '2013-01-19')
    const person = config.people[0]!
    const ours = systemPrompt(config, person)
    const m1 = withMeterLines(ours)
    for (const line of METER_PROMPT_LINES) expect(m1).toContain(line)
    expect(m1.replace(METER_PROMPT_LINES.map((l) => `\n${l}`).join(''), '')).toBe(ours)
  })
})

describe('X9 daylight perception', () => {
  it('describes a dark room only when the option is on', () => {
    const config = demoHouse(5, '2013-01-18')
    const world: WorldView = {
      minute: 0, date: '2013-01-18', rooms: config.rooms, doors: config.doors, objects: config.objects, stocks: config.stocks,
      people: config.people.map((p) => ({ ...p, roomId: 'kitchen', x: 0, y: 0, awake: true, away: false, hunger: 3, tiredness: 3 })),
    }
    const id = config.people[0]!.id
    expect(perceptionText(world, id, { daylight: true })).toContain('it is too dark to see well')
    expect(perceptionText(world, id)).not.toContain('too dark to see well')
    expect(findBanned(perceptionText(world, id, { daylight: true }))).toEqual([])
  })
})
