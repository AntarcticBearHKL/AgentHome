import type { MeterReading } from '../kernel/types'
import { priceEvents, type PriceEvent } from './prices'

/**
 * X10 in-home display.  The same rates as the LCL
 * dynamic time-of-use trial in 2013: Normal 11.76 p and High 67.20 p per
 * kWh.  The display line starts with "On the kitchen display:", so the
 * existing display exception of the energy-blind audit applies to it.
 */
export const RATE_PENCE = { normal: 11.76, high: 67.2 }

interface Window { start: number; end: number }

function clockOf(iso: string): number {
  return Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16))
}

function hhmm(clock: number): string {
  const m = ((clock % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** Today's high-price window in local clock minutes (end is after the last half-hour). */
export function highWindow(date: string, events: PriceEvent[] = priceEvents()): Window | null {
  const e = events.find((x) => x.date === date)
  if (!e) return null
  const start = clockOf(e.start)
  let end = clockOf(e.end) + 30
  if (end <= start) end += 1440
  return { start, end }
}

function clockOfKernel(kernelMinute: number): number {
  return 240 + kernelMinute
}

function rateAt(clock: number, w: Window | null): number {
  if (w && clock >= w.start && clock < w.end) return RATE_PENCE.high
  return RATE_PENCE.normal
}

/** Money spent so far today, in pounds, from the kernel's half-hour readings. */
export function spentPounds(reading: MeterReading, date: string, events?: PriceEvent[]): number {
  const w = highWindow(date, events)
  let pence = 0
  reading.whByHalfHour.forEach((wh, k) => {
    pence += (wh / 1000) * rateAt(clockOfKernel(30 * k), w)
  })
  return pence / 100
}

export function meterDisplayLine(date: string, kernelMinute: number, reading: MeterReading, events?: PriceEvent[]): string {
  const w = highWindow(date, events)
  const clock = clockOfKernel(kernelMinute)
  let price: string
  if (!w) price = 'price NORMAL all day today.'
  else if (clock < w.start) price = `price now NORMAL; HIGH price today ${hhmm(w.start)}-${hhmm(w.end)} (about 6 times the normal rate).`
  else if (clock < w.end) price = `price now HIGH (about 6 times the normal rate) until ${hhmm(w.end)}.`
  else price = `price now NORMAL; the HIGH price period today was ${hhmm(w.start)}-${hhmm(w.end)}.`
  const kw = (reading.nowW / 1000).toFixed(2)
  const spent = spentPounds(reading, date, events).toFixed(2)
  return `${price} The home is drawing ${kw} kW now; spent so far today £${spent}.`
}

/** X10: the system prompt with the meter lines appended (prompt.ts itself is unchanged). */
export function withMeterLines(system: string, moneyLine = true): string {
  return [system, ...METER_PROMPT_LINES.filter((line) => moneyLine || line !== MONEY_LINE)].join('\n')
}

/** Left out in the display-only arm of EX5. */
export const MONEY_LINE = 'Money is tight this month, so the household tries to keep its running costs down.'

/** System-prompt lines for X10 (environment text, strictly audited). */
export const METER_PROMPT_LINES = [
  'The kitchen has a smart meter display that shows the current rate, how much the home is drawing right now and what has been spent so far today.',
  'Running household appliances adds to what the home is drawing; cooking appliances, the kettle and the washing, drying and dish-washing machines add the most.',
  MONEY_LINE,
]
