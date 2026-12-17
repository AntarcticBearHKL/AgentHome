import type { MeterReading } from '../kernel/types'

/**
 * T14 peak-shaving policy pilot.  Additive by design: a condition without a
 * `policy` spec keeps the original prompts, display and audit.
 */
export type PolicyKind = 'p1-control' | 'p1-appeal' | 'p1-price' | 'p1-reward'

export interface PolicySpec {
  kind: PolicyKind
  /** Policy text is allowed to name electricity and prices. */
  explicit?: boolean
  /** Local clock minutes; 17:00-20:00 is { start: 1020, end: 1200 }. */
  window?: { start: number; end: number }
  normalPence?: number
  highPence?: number
  /** Pounds paid per kWh below the baseline. */
  rewardRate?: number
  /** Baseline window kWh shown to the reward arm. */
  baselineKwh?: number
}

const DEFAULTS = {
  window: { start: 17 * 60, end: 20 * 60 },
  normalPence: 11.76,
  highPence: 35.28,
  rewardRate: 1.2,
  baselineKwh: 0.8,
}

function hhmm(clock: number): string {
  const m = ((clock % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

function clockOfKernel(kernelMinute: number): number {
  return 240 + kernelMinute
}

function windowOf(spec: PolicySpec): { start: number; end: number } {
  return spec.window ?? DEFAULTS.window
}

function halfHourIndex(clock: number): number {
  return Math.floor((clock - 240) / 30)
}

/** kWh used so far inside the policy window, from the kernel's half-hour readings. */
export function windowKwh(reading: MeterReading, spec: PolicySpec): number {
  const w = windowOf(spec)
  const from = Math.max(0, halfHourIndex(w.start))
  const to = Math.max(0, halfHourIndex(w.end))
  let wh = 0
  for (let k = from; k < to; k++) wh += reading.whByHalfHour[k] ?? 0
  return wh / 1000
}

/** Money spent so far today, in pounds. */
function spentToday(reading: MeterReading, spec: PolicySpec): number {
  const w = windowOf(spec)
  let pence = 0
  reading.whByHalfHour.forEach((wh, k) => {
    const clock = 240 + 30 * k
    const rate = spec.kind === 'p1-price'
      ? (clock >= w.start && clock < w.end ? (spec.highPence ?? DEFAULTS.highPence) : (spec.normalPence ?? DEFAULTS.normalPence))
      : (spec.normalPence ?? DEFAULTS.normalPence)
    pence += (wh / 1000) * rate
  })
  return pence / 100
}

/** The line the household sees on the kitchen display. */
export function policyDisplayLine(spec: PolicySpec, _date: string, minute: number, reading: MeterReading): string {
  const clock = clockOfKernel(minute)
  const w = windowOf(spec)
  const kw = (reading.nowW / 1000).toFixed(2)
  if (spec.kind === 'p1-reward') {
    const used = windowKwh(reading, spec).toFixed(2)
    const baseline = spec.baselineKwh ?? DEFAULTS.baselineKwh
    const rate = spec.rewardRate ?? DEFAULTS.rewardRate
    const now = clock >= w.start && clock < w.end ? ` So far ${used} units in the window.` : ''
    return `Reward: £${rate.toFixed(2)} per unit below ${baseline.toFixed(2)} units between ${hhmm(w.start)} and ${hhmm(w.end)}.${now} The home is drawing ${kw} kW now; spent so far today £${spentToday(reading, spec).toFixed(2)}.`
  }
  const high = spec.kind === 'p1-price'
  const rateLine = high
    ? (clock >= w.start && clock < w.end
      ? `price now HIGH (about ${((spec.highPence ?? DEFAULTS.highPence) / (spec.normalPence ?? DEFAULTS.normalPence)).toFixed(0)} times the normal rate) until ${hhmm(w.end)}.`
      : clock < w.start
        ? `price now NORMAL; HIGH price today ${hhmm(w.start)}-${hhmm(w.end)} (about ${((spec.highPence ?? DEFAULTS.highPence) / (spec.normalPence ?? DEFAULTS.normalPence)).toFixed(0)} times the normal rate).`
        : `price now NORMAL; the HIGH price period today was ${hhmm(w.start)}-${hhmm(w.end)}.`)
    : 'price NORMAL all day today.'
  return `${rateLine} The home is drawing ${kw} kW now; spent so far today £${spentToday(reading, spec).toFixed(2)}.`
}

/** One system-prompt line, so every arm gets the same amount of policy text. */
export function policyNotice(spec: PolicySpec): string {
  const w = windowOf(spec)
  switch (spec.kind) {
    case 'p1-appeal':
      return `The national grid is under strain tonight, ${hhmm(w.start)}-${hhmm(w.end)}. Please postpone washing, drying and dishwashing until after ${hhmm(w.end)}, and avoid running several appliances at once.`
    case 'p1-price':
      return `A high-price period is in force tonight, ${hhmm(w.start)}-${hhmm(w.end)}. The kitchen display shows the current rate and what the home has spent so far today.`
    case 'p1-reward':
      return `A reduction reward is available tonight, ${hhmm(w.start)}-${hhmm(w.end)}. The kitchen display shows the reward rule and how much of the window has been used.`
    default:
      return 'The community pool is closed for maintenance today.'
  }
}
