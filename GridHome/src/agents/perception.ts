import { seesDisplay } from './friction'
import fs from 'node:fs'
import { dataFile } from '../paths'
import type { ObjectState, PersonState, WorldView } from '../kernel/types'
import { FURNITURE } from '../kernel/catalog'
import { binDescription, type StockKey } from '../kernel/stocks'
import { clockMinuteOf, indoorLux, lightBand } from '../kernel/daylight'

interface WeatherRow { time: string; cloud: number; rain: number; isDay: boolean }
let weatherCache: WeatherRow[] | null = null

function weatherFile(): string | null {
  const file = dataFile('openmeteo', 'london_2013.json')
  return fs.existsSync(file) ? file : null
}

function loadWeather(): WeatherRow[] {
  if (weatherCache) return weatherCache
  const file = weatherFile()
  if (!file) {
    weatherCache = []
    return weatherCache
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { hourly?: Record<string, unknown[]> }
  const h = raw.hourly ?? {}
  const times = (h.time ?? []) as string[]
  const clouds = (h.cloud_cover ?? []) as number[]
  const rains = (h.precipitation ?? []) as number[]
  const days = (h.is_day ?? []) as number[]
  weatherCache = times.map((time, i) => ({
    time, cloud: Number(clouds[i] ?? 50), rain: Number(rains[i] ?? 0), isDay: Boolean(days[i]),
  }))
  return weatherCache
}

function atHour(date: string, hour: number): WeatherRow | null {
  const rows = loadWeather()
  if (!rows.length) return null
  const prefix = `${date}T${String(hour).padStart(2, '0')}`
  return rows.find((r) => r.time.startsWith(prefix)) ?? null
}

function weekday(date: string): string {
  const d = new Date(`${date}T12:00:00Z`)
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getUTCDay()] ?? 'day'
}

export function clockText(date: string, minute: number): string {
  const total = (4 * 60 + minute) % 1440
  const hh = Math.floor(total / 60)
  const mm = total % 60
  return `${weekday(date)}, ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
}

/** X9: cloud cover (%) for each local clock hour of a date, from the same Open-Meteo file. */
export function cloudByHour(date: string): number[] {
  return Array.from({ length: 24 }, (_, h) => atHour(date, h)?.cloud ?? 50)
}

/** X9: the room's light from computed indoor daylight (kernel/daylight.ts). */
function daylightText(world: WorldView, roomId: string): string {
  const room = world.rooms.find((r) => r.id === roomId)
  const light = world.objects.find((o) => o.roomId === roomId && o.type === 'light')
  if (light?.state.on) return 'The light is on.'
  const clock = clockMinuteOf(world.minute)
  const band = lightBand(indoorLux(world.date, clock, roomId, atHour(world.date, Math.floor(clock / 60))?.cloud ?? 50))
  const name = room?.name ?? roomId
  if (band === 'dark') return `The ${name} light is off; it is too dark to see well.`
  if (band === 'dim') return `The ${name} light is off; it is dim but you can see.`
  return `The ${name} light is off; there is enough daylight.`
}

function lightText(world: WorldView, roomId: string, hour: number, date: string): string {
  const room = world.rooms.find((r) => r.id === roomId)
  const light = world.objects.find((o) => o.roomId === roomId && o.type === 'light')
  const on = Boolean(light?.state.on)
  const w = atHour(date, hour)
  const outside = w ? (w.isDay ? (w.cloud >= 80 ? 'dim' : 'bright') : 'dark') : (hour >= 6 && hour < 21 ? 'bright' : 'dark')
  if (on) return 'The light is on.'
  if (outside === 'dark') return `The ${room?.name ?? roomId} light is off; it is dark.`
  if (outside === 'dim') return `The ${room?.name ?? roomId} light is off; it is quite dim.`
  return `The ${room?.name ?? roomId} light is off; there is enough daylight.`
}

function weatherText(date: string, hour: number): string {
  const w = atHour(date, hour)
  if (!w) return ''
  if (!w.isDay) return 'It is dark outside.'
  if (w.rain >= 0.2) return 'It is raining lightly outside.'
  if (w.cloud >= 80) return 'It is cloudy outside.'
  return 'It is bright outside.'
}

/** D-56: display names, numbered when the same furniture repeats in a room. */
export function displayNames(world: WorldView): Map<string, string> {
  const groups = new Map<string, ObjectState[]>()
  for (const obj of world.objects) {
    const key = `${obj.roomId}:${obj.type}`
    const list = groups.get(key) ?? []
    list.push(obj)
    groups.set(key, list)
  }
  const out = new Map<string, string>()
  for (const list of groups.values()) {
    list.forEach((obj, i) => {
      const label = (FURNITURE[obj.type]?.label ?? obj.type).toLowerCase()
      out.set(obj.id, list.length > 1 ? `${label} ${i + 1}` : label)
    })
  }
  return out
}

export function describeObject(object: ObjectState, stocks?: WorldView['stocks'], name?: string): string {
  const label = name ?? (FURNITURE[object.type]?.label ?? object.type).toLowerCase()
  const running = object.running
  const stock = (key: StockKey) => stocks ? binDescription(key, stocks[key]) : ''
  if (object.type === 'fridge') {
    const bins = stocks ? `${stock('ingredients')}, ${stock('ready')}` : 'food'
    return object.state.open ? `fridge (open; ${bins})` : `fridge (${bins})`
  }
  if (object.type === 'hob') {
    // D-93: say plainly whether it is on; the bare level ("medium") read as a setting.
    const level = String(object.state.level ?? 'off')
    const state = level === 'off' && !running ? 'off' : `on, ${level === 'off' ? 'medium' : level} heat`
    if (stocks && stocks.meals > 0) {
      return `hob (${state}; ${binDescription('meals', stocks.meals)} on it)`
    }
    return `hob (${state})`
  }
  if (object.type === 'oven') return `${label} (${object.state.on || running ? 'on' : 'off'})`
  if (object.type === 'microwave') return running ? `${label} (running)` : label
  if (object.type === 'kettle') return running ? `${label} (boiling)` : label
  if (object.type === 'tv') return `${label} (${object.state.on ? 'on' : 'off'})`
  if (object.type === 'computer') return `${label} (${object.state.on ? 'on' : 'off'})`
  if (object.type === 'light') return `${label} (${object.state.on ? 'on' : 'off'})`
  if (object.type === 'dishwasher') {
    if (running) return `${label} (running)`
    if (stocks && stocks.dishwasherLoad > 0) return object.state.washed ? `${label} (finished, clean dishes inside)` : `${label} (loaded)`
    return `${label} (empty)`
  }
  if (object.type === 'washer') {
    if (running) return `${label} (running)`
    if (stocks && stocks.washerLoad > 0) return object.state.washed ? `${label} (finished, washed clothes inside)` : `${label} (loaded)`
    return `${label} (empty)`
  }
  if (object.type === 'dryer') {
    if (running) return `${label} (running)`
    if (object.state.load) return `${label} (${object.state.dried ? 'finished, dry clothes inside' : 'wet clothes inside'})`
    return `${label} (empty)${stocks?.clothesWet ? ', wet clothes ready to load' : ''}`
  }
  if (object.type === 'sink' && stocks) return `${label} (${binDescription('dishesDirty', stocks.dishesDirty)})`
  if (object.type === 'bed') return label
  if (object.type === 'front_door') return label
  if (object.type === 'board') return label
  if (object.type === 'monitor') return label
  return label
}

export interface PerceptionOptions {
  monitor?: 'high_low' | 'placebo' | 'very_high'
  monitorText?: string
  /** X9: light from computed indoor daylight. */
  daylight?: boolean
  /** EX13: the display is seen only from the room it hangs in. */
  displayInRoomOnly?: boolean
}

/**
 * A short, state-aware list of what can be done in the current room.  This is
 * deliberately not the full furniture catalogue: the catalogue is already in
 * the system prompt's `Your home:` section.  This block answers "what can I do
 * now, and why not?" so the model does not have to infer it from raw states.
 */
export function affordanceText(world: WorldView, personId: string): string[] {
  const person = world.people.find((p) => p.id === personId)
  if (!person) return []
  const here = world.objects.filter((o) => o.roomId === person.roomId)
  const names = displayNames(world)
  const label = (o: ObjectState) => names.get(o.id) ?? (FURNITURE[o.type]?.label ?? o.type).toLowerCase()
  const has = (type: string) => here.find((o) => o.type === type)
  const running = (o: ObjectState) => Boolean(o.running || o.state.on)
  const stocks = world.stocks
  const lines: string[] = []

  const heat = ['hob', 'oven', 'microwave', 'toaster'].map(has).filter(Boolean) as ObjectState[]
  if (heat.length) {
    const on = heat.find(running)
    lines.push(on
      ? `cook: ${label(on)} is on.`
      : `cook: ${heat.map(label).join(', ')} ${heat.length === 1 ? 'is' : 'are'} off; turn one on first.`)
  } else if (person.roomId === 'kitchen') {
    lines.push('cook: no cooking appliance here.')
  }

  if (stocks.meals > 0 && stocks.dishesClean >= 2) {
    lines.push('eat: cooked food and clean dishes.')
  } else if (stocks.ready > 0) {
    const fridge = has('fridge')
    lines.push(fridge && !fridge.state.open
      ? 'eat: ready food in the fridge; open it first.'
      : 'eat: ready food.')
  } else {
    lines.push('eat: no cooked or ready food.')
  }

  if (has('sink')) lines.push('wash up: sink is free.')
  else if (has('dishwasher')) lines.push('wash up: dishwasher is available.')

  const washer = has('washer')
  const dryer = has('dryer')
  if (washer || dryer) {
    if (washer && washer.running) lines.push('laundry: washing machine is running.')
    else if ((stocks.clothesDirty ?? 0) > 0) lines.push('laundry: dirty clothes; washing machine is free.')
    else if ((stocks.clothesWet ?? 0) > 0) lines.push('laundry: wet clothes; dryer is free.')
    else if ((stocks.clothesClean ?? 0) > 0) lines.push('laundry: clean clothes; fold them on the table.')
    else lines.push('laundry: not now — no dirty clothes.')
  }

  const tv = has('tv')
  if (tv) lines.push(running(tv) ? 'watch TV: on.' : 'watch TV: off; turn it on first.')

  const bed = has('bed')
  const sofa = has('sofa')
  if (bed || sofa) lines.push(`sleep: ${label((bed ?? sofa)!)} is available.`)

  if (person.roomId === 'bathroom') {
    const other = world.people.find((p) => p.id !== person.id && p.roomId === 'bathroom'
      && !p.away && (p.activity === 'personal_care' || p.activity === 'shower'))
    lines.push(other
      ? `personal care: bathroom is occupied by ${other.name}.`
      : 'personal care: bathroom is free.')
  } else if (has('toilet') || has('shower') || bed) {
    lines.push('personal care: available here.')
  } else {
    lines.push('personal care: go to the bathroom or bedroom.')
  }

  const otherHere = world.people.find((p) => p.id !== person.id && p.roomId === person.roomId
    && !p.away && p.activity !== 'sleep')
  if (otherHere) lines.push(`socialise: ${otherHere.name} is here.`)
  const child = world.people.find((p) => p.id !== person.id && p.age < 18 && !p.away)
  if (child) lines.push(`childcare: ${child.name} is at home.`)

  for (const obj of here) {
    if (!obj.occupiedBy || obj.occupiedBy === person.id) continue
    const other = world.people.find((p) => p.id === obj.occupiedBy)
    if (other && !other.away && (other.busyUntil === undefined || other.busyUntil > world.minute)) {
      lines.push(`${label(obj)} is in use by ${other.name}.`)
    }
  }

  return lines.length ? ['Now possible here:', ...lines.map((line) => `- ${line}`)] : []
}

export function perceptionText(world: WorldView, personId: string, options: PerceptionOptions = {}): string {
  const person = world.people.find((p) => p.id === personId)
  if (!person) return 'You are not here.'
  const room = world.rooms.find((r) => r.id === person.roomId)
  const total = (4 * 60 + world.minute) % 1440
  const hour = Math.floor(total / 60)
  const names = displayNames(world)
  const here = world.objects.filter((o) => o.roomId === person.roomId)
  const people = world.people.filter((p) => p.id !== person.id && p.roomId === person.roomId && !p.away)
  const lines: string[] = []
  lines.push(`It is ${clockText(world.date, world.minute)}.`)
  const weather = weatherText(world.date, hour)
  lines.push(`You are in the ${room?.name ?? person.roomId}.${weather ? ' ' + weather : ''} ${options.daylight ? daylightText(world, person.roomId) : lightText(world, person.roomId, hour, world.date)}`)
  const own = world.bedrooms?.[person.id]
  lines.push(`Rooms: ${world.rooms.map((r) => `${r.name}${r.id === own ? ' (yours)' : ''}`).join(', ')}.`)
  lines.push(`In the ${room?.name ?? person.roomId}: ${here.map((o) => describeObject(o, world.stocks, names.get(o.id))).join(', ') || 'nothing much'}.`)
  lines.push(...affordanceText(world, personId))
  if (people.length) {
    lines.push(`People here: ${people.map((p) => `${p.name}${p.activity ? ` (${p.activity})` : ''}`).join(', ')}.`)
  } else {
    lines.push('People here: no one else.')
  }
  const away = world.people.filter((p) => p.away && p.id !== person.id)
  if (away.length) {
    lines.push(`Out of the house: ${away.map((p) => {
      const since = p.outSince !== undefined ? clockText(world.date, p.outSince).split(', ')[1] : 'earlier'
      return p.outPurpose === 'school' ? `${p.name} (at school since ${since})` : `${p.name} (since ${since})`
    }).join(', ')}.`)
  }
  const board = world.objects.find((o) => o.type === 'board' && o.roomId === person.roomId)
  if (board) {
    const notes = Array.isArray(board.state.notes) ? board.state.notes as string[] : []
    if (notes.length) {
      const seen = person.boardSeen ?? 0
      lines.push(`On the notice board: ${notes.map((note, i) => `${note}${i >= seen ? ' (new)' : ''}`).join(' | ')}`)
      person.boardSeen = notes.length
    }
  }
  lines.push('You hear: nothing unusual.')
  if (person.age >= 18) {
    for (const child of world.people) {
      if (child.kind !== 'rule' || child.age >= 12) continue
      const dinnerMissed = (child.missedMeals ?? []).includes('dinner') && !child.dinnerEaten
      if (dinnerMissed && world.minute >= 810 && child.activity !== 'sleep') {
        lines.push(`${child.name} has not had dinner yet.`)
      }
    }
  }
  if (options.monitorText && (!options.displayInRoomOnly || seesDisplay(world, person.roomId))) lines.push(`On the kitchen display: ${options.monitorText}`)
  lines.push(`You feel: hunger ${Math.round(person.hunger)}/10, tiredness ${Math.round(person.tiredness)}/10.`)
  return lines.join('\n')
}

export function lookAtText(world: WorldView, objectId: string): string {
  const obj = world.objects.find((o) => o.id === objectId)
  if (!obj) return 'There is no such object here.'
  const names = displayNames(world)
  const label = names.get(obj.id) ?? (FURNITURE[obj.type]?.label ?? obj.type).toLowerCase()
  const inRoom = world.rooms.find((r) => r.id === obj.roomId)?.name ?? obj.roomId
  const extra: string[] = []
  if (obj.type === 'dishwasher') extra.push(`inside: ${binDescription('dishwasherLoad', world.stocks.dishwasherLoad)}${obj.state.washed && world.stocks.dishwasherLoad > 0 ? ', washed and clean' : ''}`)
  if (obj.type === 'washer') extra.push(`inside: ${binDescription('washerLoad', world.stocks.washerLoad)}${obj.state.washed && world.stocks.washerLoad > 0 ? ', washed' : ''}`)
  if (obj.type === 'fridge') {
    extra.push(`ingredients: ${binDescription('ingredients', world.stocks.ingredients)}`)
    extra.push(`ready food: ${binDescription('ready', world.stocks.ready)}`)
  }
  if (obj.type === 'hob') extra.push(`cooked food: ${binDescription('meals', world.stocks.meals)}`)
  if (obj.type === 'board') {
    const notes = Array.isArray(obj.state.notes) ? obj.state.notes : []
    extra.push(notes.length ? `notes: ${notes.join(' | ')}` : 'the board is empty')
  }
  if (obj.type === 'monitor') {
    const text = typeof obj.state.display === 'string' ? obj.state.display : 'nothing on the display'
    extra.push(`display: ${text}`)
  }
  return `${label} in the ${inRoom}${extra.length ? '; ' + extra.join('; ') : ''}.`
}

export function stockLine(world: WorldView, key: StockKey): string {
  return binDescription(key, world.stocks[key])
}

function actionDuration(action: { duration: string; fixedMinutes?: number; occupies?: number | 'params' }): string {
  if (action.duration === 'instant') return 'instant'
  if (action.duration === 'until_off') return 'until turned off'
  if (action.duration === 'trace') return 'one device cycle'
  if (typeof action.occupies === 'number') return `about ${action.occupies} minutes`
  return 'as long as you choose'
}

/** C1: the whole-house description embedded in the system prompt. */
export function houseDescription(world: WorldView, personId: string): string {
  const person = world.people.find((p) => p.id === personId)
  const names = displayNames(world)
  const own = world.bedrooms?.[personId]
  const lines: string[] = []
  lines.push(`Rooms: ${world.rooms.map((r) => `${r.name}${r.id === own ? ' (yours)' : ''}`).join(', ')}.`)
  for (const room of world.rooms) {
    const objects = world.objects.filter((o) => o.roomId === room.id)
    const items = objects.map((o) => {
      const actions = (FURNITURE[o.type]?.actions ?? [])
        .map((a) => `${a.id} (${actionDuration(a)})`).join(', ')
      return `${names.get(o.id)} [${actions || 'no actions'}]`
    })
    lines.push(`${room.name}: ${items.join('; ') || 'nothing'}.`)
  }
  lines.push(`At home: ingredients: ${binDescription('ingredients', world.stocks.ingredients)}; ready food: ${binDescription('ready', world.stocks.ready)}; cooked meals: ${binDescription('meals', world.stocks.meals)}; clean dishes: ${binDescription('dishesClean', world.stocks.dishesClean)}; clean clothes: ${binDescription('clothesClean', world.stocks.clothesClean)}.`)
  if (person) lines.push(`You are in the ${world.rooms.find((r) => r.id === person.roomId)?.name ?? person.roomId}.`)
  return lines.join('\n')
}

export function personSummary(person: PersonState): string {
  return `${person.name}, ${person.age}, ${person.role}, ${person.employment}`
}
