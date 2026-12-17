import fs from 'node:fs'
import path from 'node:path'
import { Rng } from '../kernel/rng'
import type { ConditionId } from '../agents/conditions'
import { UK_BANK_HOLIDAYS_2013, type EventId } from '../agents/events'
import { readSplit } from './splits'
import { dataFile } from '../paths'
import type { SourceId } from './households'

/**
 * Current paper job lists (T1–T12).  Every list is deterministic: households
 * and dates come from seeded shuffles of the frozen split files, so a rerun or
 * a resume produces the same jobs.  Raising a count only appends jobs; finished
 * ones are kept.
 *
 * Seed salts keep the historical labels so that renaming the experiments does
 * not change which households and dates are sampled.
 */

export type ExperimentId =
  | 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7' | 'T8' | 'T9' | 'T10' | 'T11' | 'T12' | 'T13'
  | 'T14' | 'T1N' | 'T7D' | 'T15' | 'T16'

export interface ExpJob {
  id: string
  exp: ExperimentId
  condition: ConditionId | 'OneShot'
  source: SourceId
  houseId: string
  date: string
  seed: number
  /** The Ours job whose household-day this one is paired with. */
  pairOf?: string
  /** T14 reward arm: household-specific window baseline, set by the runner. */
  policyBaselineKwh?: number
  /** T7D: the meter display without the sentence that money is tight. */
  noMoneyLine?: boolean
  /** T16: the notice arrives once and the display is seen only in its room. */
  friction?: boolean
  /** Temperature sensitivity in T5; every other job uses 0.7. */
  temperature?: number
  /** D-101 multi-day runs: number of consecutive days from `date`. */
  days?: number
  /** D-103 external event in the system prompt. */
  event?: EventId
}

/**
 * D-86 first-pass scale, sized to the provider's rate limit (D-90: about 40
 * model calls a minute, so about 17 heavy household-days an hour).  Design
 * scale is in the comments; raising a number only appends household-days.
 */
export const SCALE = {
  T1: { households: 25 },                 // bank holiday + placebo + same weekday a week before and after
  T2: { households: 20 },                 // clock change: a day before and after each 2013 change
  T3: { households: 24 },                 // dull vs bright weekday in the same month
  T4: { households: 39 },                 // stay-at-home on the T9 households that have an Ours day
  // Holiday effect at other temperatures (all T1 households; 0.7 is a second draw of the T1 holiday and
  // placebo days, runs/temperature_sens) and with other wording (first 8 households).
  T5: { households: 25, temperatures: [0.3, 0.7, 1.0], wordingHouseholds: 8 },
  T6: { households: 24 },                 // T3 households and dates with indoor daylight (L1)
  T7: { households: 24 },                 // LCL evening high-price days with an in-home meter display (M1)
  T8: { households: 24 },                 // planned outings; ordinary, ash and stay-at-home days
  T9: { households: 80 },                 // ordinary ATUS days (paper ordinary days)
  T10: { households: 48, eventDays: 2 },   // price display
  T11: { atusDays: 20, refitHouses: 1 },   // energy blindness, with the T9 and T12 days it is paired with
  T12: { houses: 16, daysPerHouse: 4 },    // REFIT comparison days
  T13: { holidayHouseholds: 10 },          // 10 illustrative one-shot holiday days
  T14: { households: 24 },                 // peak-time policy (24 x 4 arms = 96 household-days)
}

export const SEED = 20241124

/**
 * T1N (EX1): the first 15 of 5,000 generated London homes in which no adult works or studies away from
 * home (experiments/magnitude_calib/n1/households.json).
 */
export const AT_HOME_HOUSES = ['n1-2', 'n1-3', 'n1-11', 'n1-12', 'n1-13', 'n1-16', 'n1-17', 'n1-19', 'n1-20', 'n1-25', 'n1-27', 'n1-28', 'n1-36', 'n1-38', 'n1-39']

/** Historical seed salts, kept verbatim so the sampled households do not change. */
const SEED_SALT = { t9: 'E1', t12: 'E2', t10: 'E4', t7: 'X10', t8: 'X12' } as const

function processed(name: string): string {
  return dataFile(name)
}

function testIds(source: 'ATUS' | 'REFIT' | 'CASAS'): string[] {
  const split = readSplit(source)
  if (!split) return []
  return [...split.entries()].filter(([, s]) => s === 'test').map(([id]) => id).sort()
}

function readCsv(name: string): string[][] {
  return fs.readFileSync(processed(name), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map((l) => l.split(','))
}

function isoDate(v: string): string {
  return /^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v
}

function jobId(condition: string, houseId: string, date: string): string {
  return `${condition}__${houseId}__${date}`
}

function atusHomes(): Array<{ houseId: string; date: string }> {
  const file = processed(path.join('pilot', 'atus_test_households.json'))
  if (!fs.existsSync(file)) return []
  const list = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ houseId: string; date: string }>
  return list.map((h) => ({ houseId: h.houseId, date: isoDate(h.date) }))
}

/** T9 households: a seeded sample of ATUS test respondents (one diary day each). */
export function t9Households(n = SCALE.T9.households): Array<{ houseId: string; date: string }> {
  const homes = atusHomes()
  const allowed = new Set(testIds('ATUS').map((id) => `ATUS-${id}`))
  const pool = homes.filter((h) => allowed.has(h.houseId))
  return new Rng(`${SEED_SALT.t9}:${SEED}`).shuffle(pool).slice(0, n)
}

const SEASONS: Array<[string, number[]]> = [
  ['winter', [12, 1, 2]], ['spring', [3, 4, 5]], ['summer', [6, 7, 8]], ['autumn', [9, 10, 11]],
]

/** T12 house-days: REFIT test houses, one comparison day per season. */
export function t12HouseDays(houses = SCALE.T12.houses, days = SCALE.T12.daysPerHouse): Array<{ houseId: string; date: string }> {
  const rows = readCsv('refit_dates.csv').filter((c) => c[2] === 'comparison')
  const ids = new Rng(`${SEED_SALT.t12}:${SEED}`).shuffle(testIds('REFIT')).slice(0, houses)
  const out: Array<{ houseId: string; date: string }> = []
  for (const id of ids) {
    const dates = rows.filter((c) => c[0] === id).map((c) => c[1]!)
    const rng = new Rng(`${SEED_SALT.t12}:${id}:${SEED}`)
    for (const [, months] of SEASONS.slice(0, days)) {
      const pool = dates.filter((d) => months.includes(Number(d.slice(5, 7))))
      if (pool.length) out.push({ houseId: id, date: pool[rng.int(pool.length)]! })
    }
  }
  return out
}

/** T10: event days from the LCL trial and matched normal days (same weekday, nearest, no event). */
export function t10HouseDays(n = SCALE.T10.households, events = SCALE.T10.eventDays): Array<{ houseId: string; date: string; high: boolean }> {
  const evRows = readCsv('lcl_price_events.csv')
  const eventDates = [...new Set(evRows.map((c) => c[3]!))].sort()
  const isEvent = new Set(eventDates)
  const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
  const out: Array<{ houseId: string; date: string; high: boolean }> = []
  for (let i = 1; i <= n; i++) {
    const rng = new Rng(`${SEED_SALT.t10}:${i}:${SEED}`)
    const chosen = rng.shuffle(eventDates).slice(0, events)
    for (const date of chosen) {
      out.push({ houseId: `t10-${i}`, date, high: true })
      for (let k = 1; k <= 28; k++) {
        const cands = [-7 * k, 7 * k].map((dd) => {
          const d = new Date(`${date}T00:00:00Z`)
          d.setUTCDate(d.getUTCDate() + dd)
          return d.toISOString().slice(0, 10)
        }).filter((d) => d.startsWith('2013') && !isEvent.has(d) && weekday(d) === weekday(date))
        if (cands.length) {
          out.push({ houseId: `t10-${i}`, date: cands[0]!, high: false })
          break
        }
      }
    }
  }
  return out
}

function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** T1: household i gets holiday (i-1) mod 5, with the same weekday one week before and after. */
export function t1HouseDays(n = SCALE.T1.households): Array<{ houseId: string; holiday: string; controls: [string, string] }> {
  const hols = Object.keys(UK_BANK_HOLIDAYS_2013).sort()
  return Array.from({ length: n }, (_, k) => {
    const holiday = hols[k % hols.length]!
    return { houseId: `t1-${k + 1}`, holiday, controls: [shiftDate(holiday, -7), shiftDate(holiday, 7)] as [string, string] }
  })
}

/** T2: Wednesdays around the 2013 UK clock changes (31 Mar, 27 Oct), avoiding holiday weeks. */
export const T2_DATES = { spring: ['2013-03-20', '2013-04-17'], autumn: ['2013-10-23', '2013-11-06'] }

interface DayWeather { date: string; cloud: number; rain: number }

function londonDaytimeWeather(): DayWeather[] {
  const file = dataFile('openmeteo', 'london_2013.json')
  const h = (JSON.parse(fs.readFileSync(file, 'utf8')) as { hourly: Record<string, unknown[]> }).hourly
  const by = new Map<string, { cloud: number; rain: number; n: number }>()
  ;(h.time as string[]).forEach((t, i) => {
    const hour = Number(t.slice(11, 13))
    if (hour < 8 || hour >= 16) return
    const d = t.slice(0, 10)
    const cur = by.get(d) ?? { cloud: 0, rain: 0, n: 0 }
    cur.cloud += Number((h.cloud_cover as number[])[i] ?? 0)
    cur.rain += Number((h.precipitation as number[])[i] ?? 0)
    cur.n += 1
    by.set(d, cur)
  })
  return [...by.entries()].sort().map(([date, v]) => ({ date, cloud: v.cloud / v.n, rain: v.rain }))
}

/** T3: per month, the dullest wet weekday and the brightest dry weekday (Mon–Fri, not a bank holiday). */
export function t3Pairs(): Array<{ month: number; dull: string; bright: string }> {
  const days = londonDaytimeWeather().filter((d) => {
    const wd = new Date(`${d.date}T00:00:00Z`).getUTCDay()
    return wd >= 1 && wd <= 5 && !UK_BANK_HOLIDAYS_2013[d.date] && d.date.slice(5) !== '12-25' && d.date.slice(5) !== '12-26' && d.date.slice(5) !== '01-01'
  })
  const out: Array<{ month: number; dull: string; bright: string }> = []
  for (let m = 1; m <= 12; m++) {
    const inMonth = days.filter((d) => Number(d.date.slice(5, 7)) === m)
    const wet = inMonth.filter((d) => d.rain >= 0.5)
    const dry = inMonth.filter((d) => d.rain === 0)
    if (!wet.length || !dry.length) continue
    const dull = [...wet].sort((a, b) => b.cloud - a.cloud || a.date.localeCompare(b.date))[0]!
    const bright = [...dry].sort((a, b) => a.cloud - b.cloud || a.date.localeCompare(b.date))[0]!
    out.push({ month: m, dull: dull.date, bright: bright.date })
  }
  return out
}

/**
 * T7: LCL high-price events that start at 17:00 and last 3 or 6 hours, one per
 * household from a seeded shuffle, each with the nearest same-weekday 2013 day
 * that has no event (as in T10).
 */
export function t7HouseDays(n = SCALE.T7.households): Array<{ houseId: string; event: string; normal: string }> {
  const rows = readCsv('lcl_price_events.csv')
  const isEvent = new Set(rows.map((c) => c[3]!))
  const evening = [...new Set(rows.filter((c) => c[1]!.slice(11, 16) === '17:00' && c[1]!.slice(0, 10) === c[3] && Number(c[5]) <= 6).map((c) => c[3]!))].sort()
  const picked = new Rng(`${SEED_SALT.t7}:${SEED}`).shuffle(evening).slice(0, n)
  const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay()
  return picked.map((date, k) => {
    let normal = ''
    for (let w = 1; w <= 28 && !normal; w++) {
      normal = [-7 * w, 7 * w].map((dd) => shiftDate(date, dd))
        .find((d) => d.startsWith('2013') && !isEvent.has(d) && weekday(d) === weekday(date) && !UK_BANK_HOLIDAYS_2013[d] && d !== '2013-03-31' && d !== '2013-10-27') ?? ''
    }
    return { houseId: `t7-${k + 1}`, event: date, normal }
  })
}

/**
 * T8: ATUS test households on a weekday diary day with at least one employed
 * member aged 16 or over (seeded shuffle of the test pool, first 24 that qualify).
 */
/** 2024 US federal holidays: not ordinary working days. */
const US_FEDERAL_HOLIDAYS_2024 = new Set(['2024-01-01', '2024-01-15', '2024-02-19', '2024-05-27', '2024-06-19',
  '2024-07-04', '2024-09-02', '2024-10-14', '2024-11-11', '2024-11-28', '2024-12-25'])

export function t8Households(n = SCALE.T8.households): Array<{ houseId: string; date: string }> {
  const file = processed(path.join('pilot', 'atus_test_households.json'))
  if (!fs.existsSync(file)) return []
  const list = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<{ houseId: string; date: string; people: Array<{ age: number; employment?: string }> }>
  const allowed = new Set(testIds('ATUS').map((id) => `ATUS-${id}`))
  const ok = list.filter((h) => {
    const day = new Date(`${isoDate(h.date)}T00:00:00Z`).getUTCDay()
    return allowed.has(h.houseId) && day >= 1 && day <= 5 && !US_FEDERAL_HOLIDAYS_2024.has(isoDate(h.date))
      && h.people.some((p) => p.age >= 16 && (p.employment === 'full_time' || p.employment === 'part_time'))
  })
  return new Rng(`${SEED_SALT.t8}:${SEED}`).shuffle(ok).slice(0, n).map((h) => ({ houseId: h.houseId, date: isoDate(h.date) }))
}

export function experimentJobs(exp: ExperimentId): ExpJob[] {
  const mk = (condition: ConditionId, source: SourceId, h: { houseId: string; date: string }, pairOf?: string): ExpJob =>
    ({ id: jobId(condition, h.houseId, h.date), exp, condition, source, houseId: h.houseId, date: h.date, seed: SEED, pairOf })
  if (exp === 'T9') {
    return t9Households().map((h) => mk('Ours', 'ATUS', h))
  }
  if (exp === 'T12') {
    return t12HouseDays().map((h) => mk('Ours', 'REFIT', h))
  }
  if (exp === 'T10') {
    const days = t10HouseDays()
    return (['I1', 'I2', 'I3'] as ConditionId[]).flatMap((c) => days.map((h) => mk(c, 'LONDON', h)))
  }
  if (exp === 'T11') {
    const atus = t9Households().slice(0, SCALE.T11.atusDays).map((h) => ({ ...h, source: 'ATUS' as SourceId }))
    const refitIds = [...new Set(t12HouseDays().map((h) => h.houseId))].slice(0, SCALE.T11.refitHouses)
    const refit = t12HouseDays().filter((h) => refitIds.includes(h.houseId)).map((h) => ({ ...h, source: 'REFIT' as SourceId }))
    return [...atus, ...refit].map((h) =>
      mk('A6', h.source, h, `${h.source === 'ATUS' ? 'T9' : 'T12'}/${jobId('Ours', h.houseId, h.date)}`))
  }
  if (exp === 'T1' || exp === 'T1N') {
    const homes = exp === 'T1' ? t1HouseDays() : t1HouseDays(AT_HOME_HOUSES.length).map((h, k) => ({ ...h, houseId: AT_HOME_HOUSES[k]! }))
    return homes.flatMap((h) => [
      { ...mk('Ours', 'LONDON', { houseId: h.houseId, date: h.holiday }), id: `${jobId('Ours', h.houseId, h.holiday)}__hol`, event: 'holiday' as EventId },
      mk('Ours', 'LONDON', { houseId: h.houseId, date: h.holiday }),
      ...h.controls.map((d) => mk('Ours', 'LONDON', { houseId: h.houseId, date: d })),
    ])
  }
  if (exp === 'T2') {
    const dates = [...T2_DATES.spring, ...T2_DATES.autumn]
    return Array.from({ length: SCALE.T2.households }, (_, k) => `t2-${k + 1}`)
      .flatMap((houseId) => dates.map((date) => mk('Ours', 'LONDON', { houseId, date })))
  }
  if (exp === 'T3') {
    const pairs = t3Pairs()
    return Array.from({ length: SCALE.T3.households }, (_, k) => {
      const p = pairs[k % pairs.length]!
      const houseId = `t3-${k + 1}`
      return [mk('Ours', 'LONDON', { houseId, date: p.dull }), mk('Ours', 'LONDON', { houseId, date: p.bright })]
    }).flat()
  }
  if (exp === 'T4') {
    return t9Households().slice(0, SCALE.T4.households).map((h) => ({
      ...mk('Ours', 'ATUS', h, `T9/${jobId('Ours', h.houseId, h.date)}`),
      id: `${jobId('Ours', h.houseId, h.date)}__home`, event: 'stayhome' as EventId,
    }))
  }
  if (exp === 'T5') {
    const homes = t1HouseDays().slice(0, SCALE.T5.households)
    return homes.flatMap((h, k) => {
      const base = { houseId: h.houseId, date: h.holiday }
      const pair = `T1/${jobId('Ours', h.houseId, h.holiday)}__hol`
      const byTemp = SCALE.T5.temperatures.flatMap((t) => {
        const tag = `t${String(t).replace('.', '')}`
        return [
          { ...mk('Ours', 'LONDON', base, pair), id: `${jobId('Ours', h.houseId, h.holiday)}__hol__${tag}`, event: 'holiday' as EventId, temperature: t },
          { ...mk('Ours', 'LONDON', base, pair), id: `${jobId('Ours', h.houseId, h.holiday)}__${tag}`, temperature: t },
        ]
      })
      if (k >= SCALE.T5.wordingHouseholds) return byTemp
      return [...byTemp, { ...mk('Ours', 'LONDON', base, pair), id: `${jobId('Ours', h.houseId, h.holiday)}__holalt`, event: 'holiday_alt' as EventId }]
    })
  }
  if (exp === 'T6') {
    const pairs = t3Pairs()
    return Array.from({ length: SCALE.T6.households }, (_, k) => {
      const p = pairs[k % pairs.length]!
      const houseId = `t3-${k + 1}`
      return [p.dull, p.bright].map((date) => mk('L1', 'LONDON', { houseId, date }, `T3/${jobId('Ours', houseId, date)}`))
    }).flat()
  }
  if (exp === 'T8') {
    return t8Households().flatMap((h) => ([['outing', 'plan'], ['outing_ash', 'planash'], ['outing_stayhome', 'planhome']] as const).map(([event, tag]) => ({
      ...mk('Ours', 'ATUS', h), id: `${jobId('Ours', h.houseId, h.date)}__${tag}`, event: event as EventId,
    })))
  }
  if (exp === 'T7') {
    return t7HouseDays().flatMap((h) => [
      mk('M1', 'LONDON', { houseId: h.houseId, date: h.event }),
      mk('M1', 'LONDON', { houseId: h.houseId, date: h.normal }),
      mk('Ours', 'LONDON', { houseId: h.houseId, date: h.event }),
    ])
  }
  if (exp === 'T7D') {
    // EX5 without the money sentence: the event day and the ordinary day of every T7 home.
    return t7HouseDays().flatMap((h) => [h.event, h.normal].map((date) => ({
      ...mk('M1', 'LONDON', { houseId: h.houseId, date }), id: jobId('M2', h.houseId, date), noMoneyLine: true,
    })))
  }
  if (exp === 'T15') {
    // EX12: the T1 holidays with a shorter event sentence.
    return t1HouseDays().flatMap((h) => (['holiday_public_only', 'holiday_name_only'] as const).map((event) => ({
      ...mk('Ours', 'LONDON', { houseId: h.houseId, date: h.holiday }), id: `${jobId('Ours', h.houseId, h.holiday)}__${event}`, event: event as EventId,
    })))
  }
  if (exp === 'T16') {
    // EX13: the T14 days with a weaker exposure to the notice.
    return experimentJobs('T14').map((j) => ({ ...j, exp: 'T16' as const, id: j.id.replace(`${j.condition}__`, `${j.condition}F__`), friction: true }))
  }
  if (exp === 'T14') {
    const days = t7HouseDays(SCALE.T14.households).map((h) => ({ houseId: h.houseId, date: h.normal }))
    return (['P1C', 'P1A', 'P1P', 'P1R'] as ConditionId[]).flatMap((c) => days.map((h) => mk(c, 'LONDON', h)))
  }
  if (exp === 'T13') {
    return experimentJobs('T1')
      .filter((j) => j.event === 'holiday')
      .slice(0, SCALE.T13.holidayHouseholds)
      .map((j) => ({
        ...j,
        exp: 'T13' as const,
        id: j.id.replace(/^Ours__/, 'OneShot__'),
        condition: 'OneShot' as const,
        pairOf: `T1/${j.id}`,
      }))
  }
  return []
}
