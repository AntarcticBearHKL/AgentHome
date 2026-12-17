import fs from 'node:fs'
import path from 'node:path'
import type { HouseConfig, Persona } from '../kernel/types'
import { Rng } from '../kernel/rng'
import { dataFile } from '../paths'

export type Country = 'US' | 'UK'

interface PoolRow { country: string; sex: string; name: string }

let poolCache: PoolRow[] | null = null

export function namePool(): PoolRow[] {
  if (poolCache) return poolCache
  const file = dataFile('maps', 'name_pool.csv')
  if (!fs.existsSync(file)) throw new Error('name_pool.csv is missing; run make_name_pool.py.')
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  poolCache = lines.slice(1).map((line) => {
    const [country, sex, name] = line.split(',')
    return { country: country!, sex: sex!, name: name! }
  })
  return poolCache
}

interface WorkStart { minute: number; probability: number }
let workCache: WorkStart[] | null = null

export function workStarts(): WorkStart[] {
  if (workCache) return workCache
  const file = dataFile('work_start_distribution.csv')
  if (!fs.existsSync(file)) throw new Error('work_start_distribution.csv is missing; run make_work_start.py.')
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  workCache = lines.slice(1).map((line) => {
    const [minute, , probability] = line.split(',')
    return { minute: Number(minute), probability: Number(probability) }
  })
  return workCache
}

/** D-59: deterministic names from the frozen pool, unique within the home. */
export function assignNames(config: HouseConfig, seed = config.seed): HouseConfig {
  const country: Country = config.country ?? 'US'
  const pool = namePool()
  const rng = new Rng(`names:${seed}:${config.houseId}`)
  const used = new Set<string>()
  const people = config.people.map((person) => {
    const candidates = pool.filter((p) => p.country === country && p.sex === person.sex && !used.has(p.name))
    if (!candidates.length) throw new Error(`Name pool exhausted for ${country}/${person.sex}.`)
    const pick = candidates[rng.int(candidates.length)]!.name
    used.add(pick)
    return { ...person, name: pick }
  })
  return { ...config, people }
}

export function schoolStartLine(age: number): string | null {
  return age >= 12 && age <= 17 ? 'School starts at 08:45 on weekdays.' : null
}

export function workStartLine(minute: number): string {
  const total = (4 * 60 + minute) % 1440
  const hh = String(Math.floor(total / 60)).padStart(2, '0')
  const mm = String(total % 60).padStart(2, '0')
  return `Your work usually starts at ${hh}:${mm}.`
}

export function sampleWorkStart(seed: number | string): number {
  const rows = workStarts()
  const rng = new Rng(`work:${seed}`)
  const total = rows.reduce((a, r) => a + r.probability, 0)
  let x = rng.next() * total
  for (const row of rows) {
    x -= row.probability
    if (x <= 0) return row.minute
  }
  return rows.at(-1)?.minute ?? 0
}

export function workStartFor(config: HouseConfig, person: Persona, seed = config.seed): number {
  return sampleWorkStart(`${seed}:${config.houseId}:${person.id}`)
}

/** D-59: relation words are always from the current person's point of view. */
export function relationOf(person: Persona, other: Persona): string {
  const child = (o: Persona) => o.age < 18
  if (other.role === 'spouse' && person.role === 'respondent') return 'your partner'
  if (person.role === 'spouse' && other.role === 'respondent') return 'your partner'
  if (child(other)) {
    if (child(person)) return other.sex === 'male' ? 'your brother' : 'your sister'
    return other.sex === 'male' ? 'your son' : 'your daughter'
  }
  if (child(person)) {
    if (other.age - person.age >= 18) return other.sex === 'male' ? 'your father' : 'your mother'
    return other.sex === 'male' ? 'your brother' : 'your sister'
  }
  if (other.age - person.age >= 25 && other.age >= 60) {
    return other.sex === 'male' ? 'your grandfather' : 'your grandmother'
  }
  if (person.age - other.age >= 25 && person.age >= 60) {
    return other.sex === 'male' ? 'your grandson' : 'your granddaughter'
  }
  return 'your housemate'
}

function listHousehold(config: HouseConfig, person: Persona): string {
  const others = config.people.filter((p) => p.id !== person.id)
  if (!others.length) return 'You live alone.'
  const parts = others.map((o) => `${o.name} (${o.age}, ${relationOf(person, o)})`)
  const text = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
  return `You live with ${text}.`
}

/** Assign a bedroom to every person; a couple shares one room. */
export function assignBedrooms(config: HouseConfig): HouseConfig {
  const rooms = config.rooms.filter((r) => /bed/i.test(r.id) || /bedroom/i.test(r.name)).map((r) => r.id)
  const fallback = config.rooms[0]?.id ?? 'hall'
  const bedrooms: Record<string, string> = {}
  const adults = config.people.filter((p) => p.age >= 18)
  const children = config.people.filter((p) => p.age < 18)
  let index = 0
  const nextRoom = () => rooms[Math.min(index++, Math.max(0, rooms.length - 1))] ?? fallback
  const couple = adults.length >= 2
    && adults.some((p) => p.role === 'respondent')
    && adults.some((p) => p.role === 'spouse')
    ? [adults.find((p) => p.role === 'respondent')!, adults.find((p) => p.role === 'spouse')!]
    : []
  for (const p of adults) {
    if (couple.includes(p)) {
      const room = bedrooms[couple[0]!.id] ?? nextRoom()
      bedrooms[p.id] = room
    } else {
      bedrooms[p.id] = nextRoom()
    }
  }
  for (const p of children) bedrooms[p.id] = nextRoom()
  return { ...config, bedrooms }
}

/**
 * One call applies the D-59 persona rules: names, bedroom assignment and (in
 * the prompt) the work/school start.  The work start is derived from the
 * aggregate distribution, never from the person's own diary.
 */
export function applyPersonas(config: HouseConfig, seed = config.seed): HouseConfig {
  const named = assignNames(config, seed)
  const withRooms = assignBedrooms(named)
  const positions: Record<string, string> = { ...(withRooms.positions ?? {}) }
  for (const p of withRooms.people) positions[p.id] = withRooms.bedrooms?.[p.id] ?? positions[p.id] ?? withRooms.rooms[0]?.id ?? 'hall'
  return { ...withRooms, positions }
}
