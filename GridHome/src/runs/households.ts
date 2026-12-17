import fs from 'node:fs'
import path from 'node:path'
import type { HouseConfig, ObjectState, Persona, Room } from '../kernel/types'
import { demoHouse, stocksFor } from '../kernel/catalog'
import { buildGraph } from '../kernel/space'
import { Rng } from '../kernel/rng'
import { applyPersonas } from '../agents/personas'
import { assertDevHousehold, devIds, type HouseholdSource } from './splits'
import { dataFile } from '../paths'

export type SourceId = 'ATUS' | 'REFIT' | 'CASAS' | 'LONDON'

export interface SourceOption {
  source: SourceId
  id: string
  label: string
}

interface AtusHome {
  houseId: string
  date: string
  people: Array<{ id: string; name?: string; age: number; sex: string; role: string; employment: string; usualHours?: number }>
}
interface RefitHome { houseId: string; occupancy: number; dwellingType: string; bedrooms: string; channels: string[] }
interface CasasHome { houseId: string; residents: number; hasAnnotations: boolean }

function file(name: string): string {
  return dataFile('pilot', name)
}

function readJson<T>(name: string): T[] {
  const p = file(name)
  if (!fs.existsSync(p)) throw new Error(`${name} is missing; run export_households.py.`)
  return JSON.parse(fs.readFileSync(p, 'utf8')) as T[]
}

function isoDate(value: string): string {
  if (/^\d{8}$/.test(value)) return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
  return value
}

function nextRoomId(config: HouseConfig): string {
  let i = config.rooms.filter((r) => /bed/i.test(r.id)).length + 1
  while (config.rooms.some((r) => r.id === `bedroom${i}`)) i += 1
  return `bedroom${i}`
}

/** Add bedrooms (and beds/lights) until every needed bedroom exists. */
export function ensureBedrooms(config: HouseConfig, needed: number): HouseConfig {
  const out = JSON.parse(JSON.stringify(config)) as HouseConfig
  let bedrooms = out.rooms.filter((r) => /bed/i.test(r.id))
  while (bedrooms.length < needed) {
    const id = nextRoomId(out)
    const last = bedrooms.at(-1)
    const room: Room = last
      ? { id, name: `bedroom ${bedrooms.length + 1}`, x: last.x + last.w, y: last.y, w: 5, h: 5 }
      : { id, name: `bedroom ${bedrooms.length + 1}`, x: 0, y: 0, w: 5, h: 5 }
    out.rooms.push(room)
    if (last) out.doors.push({ a: last.id, b: id, x: room.x, y: room.y + 2 })
    else out.doors.push({ a: out.rooms[0]!.id, b: id, x: room.x, y: room.y })
    const bed: ObjectState = {
      id: `bed_${id}`, type: 'bed', roomId: id, x: room.x, y: room.y, w: 2, h: 3, state: {},
    }
    const light: ObjectState = {
      id: `light_${id}`, type: 'light', roomId: id, x: room.x + 3, y: room.y, w: 1, h: 1, state: { on: false },
    }
    out.objects.push(bed, light)
    bedrooms = out.rooms.filter((r) => /bed/i.test(r.id))
  }
  out.stocks = stocksFor(out.people.length)
  return out
}

function bedroomNeed(people: Persona[]): number {
  const adults = people.filter((p) => p.age >= 18)
  const children = people.filter((p) => p.age < 18)
  const couple = adults.some((p) => p.role === 'respondent') && adults.some((p) => p.role === 'spouse')
  return Math.max(1, adults.length - (couple ? 1 : 0) + children.length)
}

export function checkHousehold(config: HouseConfig): string[] {
  const errors: string[] = []
  const roomIds = new Set(config.rooms.map((r) => r.id))
  for (const door of config.doors) {
    if (!roomIds.has(door.a) || !roomIds.has(door.b)) errors.push(`door to missing room: ${door.a}/${door.b}`)
  }
  for (const obj of config.objects) {
    if (!roomIds.has(obj.roomId)) errors.push(`object ${obj.id} is outside every room`)
  }
  const beds = config.objects.filter((o) => o.type === 'bed').reduce((a, o) => a + 2, 0)
  if (beds < config.people.length) errors.push(`beds ${beds} < people ${config.people.length}`)
  const need = bedroomNeed(config.people)
  const bedrooms = config.rooms.filter((r) => /bed/i.test(r.id))
  if (bedrooms.length < need) errors.push(`bedrooms ${bedrooms.length} < needed ${need}`)
  for (const p of config.people) {
    const room = config.bedrooms?.[p.id]
    if (!room || !roomIds.has(room)) errors.push(`${p.name} has no bedroom`)
  }
  if (!config.objects.some((o) => o.type === 'fridge')) errors.push('no fridge')
  if (!config.objects.some((o) => o.type === 'hob')) errors.push('no hob')
  if (!config.objects.some((o) => o.type === 'bathroom' || o.roomId === 'bathroom')) errors.push('no bathroom')
  const graph = buildGraph(config.rooms, config.doors)
  const start = config.rooms[0]?.id
  if (start) {
    const seen = new Set([start])
    const stack = [start]
    while (stack.length) {
      const cur = stack.pop()!
      for (const next of graph.get(cur) ?? []) {
        if (!seen.has(next)) { seen.add(next); stack.push(next) }
      }
    }
    for (const r of config.rooms) if (!seen.has(r.id)) errors.push(`room ${r.id} is not connected`)
  }
  return errors
}

function addChannels(config: HouseConfig, channels: string[]): void {
  const wanted = channels.map((c) => c.toLowerCase())
  const has = (type: string) => config.objects.some((o) => o.type === type)
  // Place each added appliance in the first free 1×1 cell of its room (row by
  // row), so furniture never overlaps.  Positions only affect drawing.
  const free = (roomId: string): { x: number; y: number } => {
    const room = config.rooms.find((r) => r.id === roomId)!
    const taken = (x: number, y: number) => config.objects.some((o) =>
      o.type !== 'light' && x < o.x + o.w && x + 1 > o.x && y < o.y + o.h && y + 1 > o.y)
    for (let y = room.y; y < room.y + room.h; y++) {
      for (let x = room.x; x < room.x + room.w; x++) if (!taken(x, y)) return { x, y }
    }
    return { x: room.x, y: room.y }
  }
  const add = (type: string, id: string, roomId: string, _x: number, _y: number, state: Record<string, unknown> = {}) => {
    if (has(type)) return
    const at = free(roomId)
    config.objects.push({ id, type, roomId, x: at.x, y: at.y, w: 1, h: 1, state })
  }
  const kitchen = config.rooms.find((r) => /kitchen/i.test(r.id)) ?? config.rooms[0]!
  const living = config.rooms.find((r) => /living/i.test(r.id)) ?? config.rooms[0]!
  if (wanted.some((c) => c.includes('dishwasher'))) add('dishwasher', 'dishwasher', kitchen.id, kitchen.x + 1, kitchen.y + 2, { running: false })
  if (wanted.some((c) => c.includes('washing machine'))) add('washer', 'washer', kitchen.id, kitchen.x + 2, kitchen.y + 2, { running: false })
  if (wanted.some((c) => c.includes('washer dryer'))) {
    add('washer', 'washer', kitchen.id, kitchen.x + 2, kitchen.y + 2, { running: false })
    add('dryer', 'dryer', kitchen.id, kitchen.x + 3, kitchen.y + 2, {})
  }
  if (wanted.some((c) => c.includes('tumble dryer'))) add('dryer', 'dryer', kitchen.id, kitchen.x + 3, kitchen.y + 2, {})
  if (wanted.some((c) => c.includes('television'))) add('tv', 'tv', living.id, living.x + 2, living.y + 1, { on: false })
  if (wanted.some((c) => c.includes('computer'))) add('computer', 'computer', living.id, living.x + 3, living.y + 1, { on: false })
  if (wanted.some((c) => c.includes('kettle'))) add('kettle', 'kettle', kitchen.id, kitchen.x + 2, kitchen.y + 1, { on: false })
  if (wanted.some((c) => c.includes('microwave'))) add('microwave', 'microwave', kitchen.id, kitchen.x + 3, kitchen.y + 1, {})
  if (wanted.some((c) => c.includes('toaster'))) add('toaster', 'toaster', kitchen.id, kitchen.x + 1, kitchen.y + 1, {})
}

function atusPersona(row: AtusHome['people'][number]): Persona {
  return {
    id: row.id, name: row.name ?? 'Member', age: row.age,
    sex: row.sex === 'male' ? 'male' : 'female',
    role: row.role === 'spouse' ? 'spouse' : row.role === 'child' ? 'child' : row.role === 'other' ? 'other' : 'respondent',
    employment: row.employment as Persona['employment'],
    usualHours: row.usualHours,
    workplace: 'away',
  }
}

function buildBase(seed: number, date: string, country: 'US' | 'UK'): HouseConfig {
  const config = demoHouse(seed, date)
  config.country = country
  config.houseId = 'TEMPLATE'
  config.people = []
  return config
}

/** D-86: ONS 2021 London household composition (counts from ons_london_household_composition.csv). */
const LONDON_TYPES: Array<{ w: number; adults: number; retired?: boolean; kids?: [number, number]; adultChild?: boolean; students?: boolean }> = [
  { w: 313049, adults: 1, retired: true },
  { w: 688934, adults: 1 },
  { w: 148209, adults: 2, retired: true },
  { w: 485878, adults: 2 },
  { w: 642585, adults: 2, kids: [1, 3] },
  { w: 198121, adults: 2, adultChild: true },
  { w: 267852, adults: 1, kids: [1, 2] },
  { w: 186085, adults: 1, adultChild: true },
  { w: 57533, adults: 3 },
  { w: 160669, adults: 3, kids: [1, 1] },
  { w: 274975, adults: 3, students: true },
]

function londonPeople(rng: Rng): Persona[] {
  const total = LONDON_TYPES.reduce((a, t) => a + t.w, 0)
  let pick = rng.int(total)
  const type = LONDON_TYPES.find((t) => (pick -= t.w) < 0) ?? LONDON_TYPES[1]!
  const people: Persona[] = []
  const add = (p: Omit<Persona, 'id' | 'name'>) => people.push({ id: `p${people.length + 1}`, name: `Member${people.length + 1}`, ...p })
  for (let i = 0; i < type.adults; i++) {
    const sex = rng.int(2) === 0 ? 'female' : 'male'
    if (type.retired) {
      add({ age: 66 + rng.int(20), sex, role: i === 0 ? 'respondent' : 'spouse', employment: 'retired', usualHours: 0, workplace: 'home' })
    } else if (type.students) {
      add({ age: 19 + rng.int(8), sex, role: i === 0 ? 'respondent' : 'other', employment: rng.int(2) === 0 ? 'student' : 'full_time', usualHours: 35, workplace: 'away' })
    } else {
      const working = rng.int(10) < 8
      add({
        age: 25 + rng.int(36), sex, role: i === 0 ? 'respondent' : i === 1 ? 'spouse' : 'other',
        employment: working ? (rng.int(5) === 0 ? 'part_time' : 'full_time') : 'not_working',
        usualHours: working ? 30 + rng.int(15) : 0, workplace: working ? 'away' : 'home',
      })
    }
  }
  if (type.adultChild) {
    add({ age: 18 + rng.int(12), sex: rng.int(2) === 0 ? 'female' : 'male', role: 'child', employment: 'full_time', usualHours: 37, workplace: 'away' })
  }
  if (type.kids) {
    const n = type.kids[0] + rng.int(type.kids[1] - type.kids[0] + 1)
    for (let i = 0; i < n; i++) {
      add({ age: 2 + rng.int(15), sex: rng.int(2) === 0 ? 'female' : 'male', role: 'child', employment: 'student', usualHours: 0, workplace: 'home' })
    }
  }
  return people.slice(0, 5)
}

function homes<T extends { houseId: string }>(devName: string, testName: string, split: 'dev' | 'test'): T[] {
  if (split === 'dev') return readJson<T>(devName)
  return readJson<T>(testName)
}

export function generateHousehold(source: SourceId, id: string, seed = 20241124, dateOverride?: string, split: 'dev' | 'test' = 'dev'): HouseConfig {
  if (source !== 'LONDON' && split === 'dev') assertDevHousehold(source as HouseholdSource, id)
  let config: HouseConfig
  if (source === 'ATUS') {
    const home = homes<AtusHome>('atus_dev_households.json', 'atus_test_households.json', split).find((h) => h.houseId === id)
    if (!home) throw new Error(`unknown ATUS ${split} household ${id}`)
    config = buildBase(seed, dateOverride ?? isoDate(home.date), 'US')
    config.people = home.people.map(atusPersona)
    config.houseId = home.houseId
  } else if (source === 'REFIT') {
    const home = homes<RefitHome>('refit_dev_households.json', 'refit_test_households.json', split).find((h) => h.houseId === id)
    if (!home) throw new Error(`unknown REFIT ${split} household ${id}`)
    config = buildBase(seed, dateOverride ?? '2024-03-11', 'UK')
    const rng = new Rng(`refit-ages:${id}:${seed}`)
    const adults = Math.min(2, Math.max(1, home.occupancy))
    const children = Math.max(0, home.occupancy - adults)
    config.people = Array.from({ length: home.occupancy }, (_, i) => {
      const child = i >= adults
      return {
        id: `p${i + 1}`, name: `Member${i + 1}`,
        age: child ? 5 + rng.int(12) : 30 + rng.int(31),
        sex: rng.int(2) === 0 ? 'female' : 'male',
        role: i === 0 ? 'respondent' : i === 1 ? 'spouse' : 'child',
        employment: child ? 'student' : 'full_time',
        usualHours: child ? 0 : 37,
        workplace: child ? 'home' : 'away',
      } as Persona
    })
    config.houseId = home.houseId
    addChannels(config, home.channels)
  } else if (source === 'CASAS') {
    const home = homes<CasasHome>('casas_dev_households.json', 'casas_test_households.json', split).find((h) => h.houseId === id)
    if (!home) throw new Error(`unknown CASAS ${split} household ${id}`)
    config = buildBase(seed, dateOverride ?? '2024-03-11', 'US')
    const rng = new Rng(`casas-person:${id}:${seed}`)
    config.people = Array.from({ length: Math.max(1, home.residents) }, (_, i) => ({
      id: `p${i + 1}`, name: `Member${i + 1}`,
      age: rng.int(4) === 0 ? 35 + rng.int(25) : 68 + rng.int(18),
      sex: rng.int(2) === 0 ? 'female' : 'male',
      role: i === 0 ? 'respondent' : 'spouse',
      employment: 'retired', usualHours: 0, workplace: 'home',
    } as Persona))
    config.houseId = home.houseId
  } else {
    // D-86: London households follow the ONS 2021 composition table.
    const rng = new Rng(`london:${id}:${seed}`)
    config = buildBase(seed, dateOverride ?? '2024-03-11', 'UK')
    config.people = londonPeople(rng)
    config.houseId = `LONDON-${id}`
  }
  const withRooms = ensureBedrooms(config, bedroomNeed(config.people))
  const named = applyPersonas(withRooms, seed)
  const errors = checkHousehold(named)
  if (errors.length) throw new Error(`generated household is invalid: ${errors.join('; ')}`)
  return named
}

export function listSources(limitPerSource = 40): SourceOption[] {
  const out: SourceOption[] = []
  const atus = readJson<AtusHome>('atus_dev_households.json')
  const atusDev = new Set(devIds('ATUS'))
  const atusFiltered = atus.filter((h) => atusDev.has(h.houseId.replace(/^ATUS-/, '')))
  for (const h of atusFiltered.slice(0, limitPerSource)) out.push({ source: 'ATUS', id: h.houseId, label: `${h.houseId} · ${h.people.length} people` })
  for (const h of readJson<RefitHome>('refit_dev_households.json')) out.push({ source: 'REFIT', id: h.houseId, label: `${h.houseId} · ${h.occupancy} people` })
  for (const h of readJson<CasasHome>('casas_dev_households.json')) out.push({ source: 'CASAS', id: h.houseId, label: `${h.houseId} · ${h.residents} resident` })
  for (let i = 1; i <= 10; i++) out.push({ source: 'LONDON', id: `synthetic-${i}`, label: `London synthetic ${i}` })
  return out
}
