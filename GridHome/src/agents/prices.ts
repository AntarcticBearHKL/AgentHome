import fs from 'node:fs'
import { dataFile } from '../paths'

export interface PriceEvent {
  date: string
  start: string
  end: string
}

let cache: PriceEvent[] | null = null

export function priceEvents(): PriceEvent[] {
  if (cache) return cache
  const p = dataFile('lcl_price_events.csv')
  if (!fs.existsSync(p)) return []
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/).filter(Boolean)
  const out: PriceEvent[] = []
  for (const line of lines.slice(1)) {
    const parts = line.split(',')
    if (parts.length < 6) continue
    out.push({ date: parts[3]!, start: parts[1]!, end: parts[2]! })
  }
  cache = out
  return out
}

/** The file holds local clock times and the start of the last half-hour; the display shows when the price ends. */
function highPriceWindow(event: PriceEvent): string {
  const start = event.start.slice(11, 16)
  // UTC only as a calendar, so the result does not depend on the computer's time zone.
  const end = new Date(Date.parse(`${event.end}Z`) + 30 * 60_000).toISOString()
  const nextDay = end.slice(0, 10) > event.start.slice(0, 10)
  return `${start}-${end.slice(11, 16)}${nextDay ? ' (ends next day)' : ''}`
}

/** The next high-price event strictly after the simulated date. */
export function nextPriceEvent(date: string, events = priceEvents()): PriceEvent | undefined {
  return events.find((e) => e.date > date) ?? events[0]
}

/**
 * I1-I3 display text.  Each household-day is simulated on its own, so the day
 * of an event must say so itself (D-87): `Today 17:00-20:00: HIGH price`.  On
 * other days the display names the next event: `Tomorrow ...` for the next
 * day, otherwise its weekday and date.
 */
export function priceDisplayLine(kind: 'high_low' | 'placebo' | 'very_high', date: string): string {
  const today = priceEvents().find((e) => e.date === date)
  const e = today ?? nextPriceEvent(date)
  if (!e) return ''
  const when = highPriceWindow(e)
  const label = today ? 'Today' : e.date === addDays(date, 1) ? 'Tomorrow' : dayLabel(e.date)
  if (kind === 'placebo') return `${label} ${when}: community pool closed for maintenance`
  if (kind === 'very_high') return `${label} ${when}: VERY HIGH (about 5x normal)`
  return `${label} ${when}: HIGH price`
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

function dayLabel(date: string): string {
  const d = new Date(`${date}T00:00:00Z`)
  const wd = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()]
  const mo = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getUTCMonth()]
  return `${wd} ${d.getUTCDate()} ${mo}`
}
