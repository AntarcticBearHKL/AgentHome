import type {
  Action, ActivityRow, AgentController, Audit, HouseConfig, KernelOptions, LoggedEvent,
  MeterReading, ObjectState, PersonState, PowerRow, RunManifest, TotalPowerRow, Trace,
} from './types'
import { EventQueue, PRIORITY } from './clock'
import { dayMinuteToClock, parseReturnAt } from './clockTime'
import { isCommitment } from './commitment'
import { FURNITURE, withDryer } from './catalog'
import { hashPowerRows, fridgeCurve, standbyW, TraceLibrary } from './power'
import { buildGraph, pathMinutes, roomById, roomOfPoint } from './space'
import { binDescription, type StockKey } from './stocks'
import { hashString, orderKey, Rng } from './rng'
import { clockMinuteOf, indoorLux, lightBand, SIGHT_ACTIVITIES } from './daylight'

export const KERNEL_VERSION = '0.5.1-activity-furniture'

export class LivenessError extends Error {
  constructor(readonly personId: string, readonly minute: number, message: string) {
    super(message)
    this.name = 'LivenessError'
  }
}

export function normalizeName(value: string): string {
  return value.toLowerCase().replace(/[\s_-]+/g, '')
}

function allRoomNames(world: KernelWorld): string {
  return world.config.rooms.map((r) => r.name).join(', ')
}

export function resolveRoom(world: KernelWorld, input: string): { ok: boolean; id?: string; message?: string } {
  const key = normalizeName(input)
  const room = world.config.rooms.find((r) => normalizeName(r.id) === key || normalizeName(r.name) === key)
  if (room) return { ok: true, id: room.id }
  return {
    ok: false,
    message: `There is no room called "${input}". Rooms: ${allRoomNames(world)}.`,
  }
}

/** D-56: numbered display names for furniture that repeats in one room. */
export function objectDisplayNames(world: KernelWorld): Map<string, string> {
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

export function objectDisplayName(world: KernelWorld, obj: ObjectState): string {
  return objectDisplayNames(world).get(obj.id) ?? (FURNITURE[obj.type]?.label ?? obj.type).toLowerCase()
}

export function resolveObject(
  world: KernelWorld, person: PersonState, input: string,
): { ok: boolean; id?: string; message?: string } {
  const key = normalizeName(input)
  const names = objectDisplayNames(world)
  const match = (obj: ObjectState) =>
    normalizeName(obj.id) === key || normalizeName(names.get(obj.id) ?? '') === key
  const here = world.objects.filter((o) => o.roomId === person.roomId && match(o))
  if (here.length === 1) return { ok: true, id: here[0]!.id }
  if (here.length > 1) {
    return {
      ok: false,
      message: `There are several matches for "${input}": ${here.map((o) => `${names.get(o.id)} (${roomById(world.config.rooms, o.roomId)?.name ?? o.roomId})`).join(', ')}.`,
    }
  }
  const all = world.objects.filter(match)
  if (all.length === 1) return { ok: true, id: all[0]!.id }
  if (all.length > 1) {
    return {
      ok: false,
      message: `There are several matches for "${input}": ${all.map((o) => `${names.get(o.id)} (${roomById(world.config.rooms, o.roomId)?.name ?? o.roomId})`).join(', ')}.`,
    }
  }
  return { ok: false, message: `There is no object called "${input}" here.` }
}


interface PowerRun {
  id: string
  objectId: string
  deviceClass: string
  kind: 'trace' | 'constant' | 'fridge'
  startedAt: number
  durationMin: number
  powerW?: number[]
  constantW?: number
  traceId?: string
  energyWh: number
  action: string
  userId?: string
}

export interface RunResult {
  manifest: RunManifest
  events: LoggedEvent[]
  activity: ActivityRow[]
  power: PowerRow[]
  totalPower: TotalPowerRow[]
  audit: Audit
  powerHash: string
  paused?: boolean
  tokenCap?: boolean
  people?: import('./types').PersonState[]
  objects?: import('./types').ObjectState[]
  stocks?: import('./types').StockState
}

export interface KernelWorld {
  config: HouseConfig
  minute: number
  people: PersonState[]
  objects: ObjectState[]
  stocks: HouseConfig['stocks']
  queue: EventQueue
  events: LoggedEvent[]
  activity: ActivityRow[]
  audit: Audit
  library: TraceLibrary
  powerRuns: PowerRun[]
  runId: string
  paused?: boolean
  options: KernelOptions
}

export function cloneConfig(config: HouseConfig): HouseConfig {
  return JSON.parse(JSON.stringify(config)) as HouseConfig
}

function personName(world: KernelWorld, id: string): string {
  return world.people.find((p) => p.id === id)?.name ?? id
}

function objectName(obj: ObjectState): string {
  return FURNITURE[obj.type]?.label ?? obj.type
}

function reject(world: KernelWorld, personId: string, action: Action, reason: string): void {
  world.audit.rejections += 1
  world.events.push({
    t: world.minute, priority: 0, order: 0, seq: world.events.length, type: 'action',
    personId, objectId: 'id' in action ? action.id : undefined, action: action.type,
    intent: action.intent, ok: false, reason,
    payload: { action, reason },
  })
}

function log(
  world: KernelWorld, type: string, payload: Record<string, unknown>,
  extra: Partial<LoggedEvent> = {},
): void {
  world.events.push({
    t: world.minute, priority: 0, order: 0, seq: world.events.length, type,
    payload, ...extra,
  })
}

function actionSummary(action: Action): string {
  if (action.type === 'use') return `use(${action.id}, ${action.action})`
  if (action.type === 'go_to') return `go_to(${action.room})`
  if (action.type === 'do') return `do(${action.activity})`
  if (action.type === 'go_out') return 'go_out'
  if (action.type === 'say') return 'say'
  if (action.type === 'look') return 'look'
  if (action.type === 'look_at') return `look_at(${action.id})`
  return 'action'
}

function describeAction(world: KernelWorld, person: PersonState, action: Action): string {
  if (action.type === 'use') {
    const resolved = resolveObject(world, person, action.id)
    const obj = world.objects.find((o) => o.id === (resolved.id ?? action.id))
    return `You ${action.action} the ${obj ? objectName(obj).toLowerCase() : action.id}.`
  }
  if (action.type === 'go_to') {
    const resolved = resolveRoom(world, action.room)
    return `You walk to the ${roomById(world.config.rooms, resolved.id ?? action.room)?.name ?? action.room}.`
  }
  if (action.type === 'do') return `You start ${action.activity}.`
  if (action.type === 'say') return `You speak to ${action.to === 'all' ? 'everyone' : action.to}.`
  if (action.type === 'go_out') return `You leave the house.`
  return 'OK.'
}

/** Build a run from a config.  Pure: no wall clock, no Math.random. */
export function createWorld(config: HouseConfig, library = TraceLibrary.empty(), options: KernelOptions = {}): KernelWorld {
  const cfg = cloneConfig(withDryer(config))
  const people: PersonState[] = cfg.people.map((p) => {
    const roomId = cfg.positions?.[p.id] ?? cfg.rooms[0]?.id ?? 'hall'
    const room = roomById(cfg.rooms, roomId)
    const kind: 'llm' | 'rule' = p.age >= 12 ? 'llm' : 'rule'
    const ruleKind = kind === 'rule' ? (p.age <= 4 ? 'toddler' : 'school_child') : undefined
    return {
      ...p, kind, ruleKind, roomId, x: room ? room.x + 0.5 : 0, y: room ? room.y + 0.5 : 0,
      // 02 §5.4 with D-89: seeded initial needs at 04:00, hunger 3 ± 1, tiredness 5 ± 1 (mid-sleep).
      awake: false, away: false,
      hunger: 3 + new Rng(`needs:h:${cfg.seed}:${p.id}`).int(3) - 1,
      tiredness: 5 + new Rng(`needs:t:${cfg.seed}:${p.id}`).int(3) - 1,
      missedMeals: [],
    }
  })
  const world: KernelWorld = {
    config: cfg,
    minute: 0,
    people,
    objects: cfg.objects,
    stocks: cfg.stocks,
    queue: new EventQueue(),
    events: [],
    activity: [],
    audit: { bannedHits: 0, rejections: 0, calls: 0, interventions: 0, uncommitted: 0 },
    library,
    powerRuns: [],
    runId: hashString(`${cfg.houseId}:${cfg.date}:${cfg.seed}`).slice(0, 12),
    options,
  }
  // Fridge/freezer are always-on; a fresh 24 h curve is chosen per day.
  for (const obj of world.objects) {
    if ((obj.type === 'dryer' || obj.type === 'washer') && obj.running) {
      const prev = obj.running
      const remaining = prev.powerW?.slice(Math.max(0, 1440 - prev.startedAt)) ?? []
      if (remaining.length) {
        const actor = people.find(p => p.id === prev.userId) ?? people[0]!
        const trace = { traceId:prev.traceId ?? `carry:${obj.id}`, deviceClass:FURNITURE[obj.type]?.power?.deviceClass ?? obj.type,
          durationMin:remaining.length, powerW:remaining, energyWh:remaining.reduce((a,b)=>a+b,0)/60, source:'previous day' }
        beginPowerRun(world,actor,obj,'start','trace',{trace,durationMin:remaining.length})
      } else {
        delete obj.running
        obj.state.running = false
        obj.state[obj.type === 'dryer' ? 'dried' : 'washed'] = true
      }
    }
    if (obj.type === 'fridge' || obj.type === 'freezer') {
      const curve = fridgeCurve(`${cfg.seed}:${obj.id}:0`, obj.type)
      const run: PowerRun = {
        id: `fridge-${obj.id}-0`, objectId: obj.id, deviceClass: obj.type,
        kind: 'fridge', startedAt: 0, durationMin: 1440, powerW: curve,
        traceId: `fridge:${obj.id}:0`, energyWh: curve.reduce((a, b) => a + b, 0) / 60,
        action: 'always_on',
      }
      world.powerRuns.push(run)
      obj.running = {
        kind: 'fridge', traceId: run.traceId, powerW: curve, startedAt: 0,
        durationMin: 1440, energyWh: run.energyWh, action: 'always_on',
      }
      log(world, 'device_start', { objectId: obj.id, traceId: run.traceId, kind: 'fridge', powerW: curve, start: 0, durationMin: 1440 })
    }
  }
  // K4: the simulated day always runs to 1440 and ends with day_end.
  world.queue.push(1440, PRIORITY.user, 'day_end', {}, orderKey(cfg.seed, 1440, 'day_end', world.queue.size))
  // K5: rule children have a fixed day and never call the model.
  for (const p of world.people) {
    if (p.kind === 'rule') scheduleRuleDay(world, p)
  }
  // Wake every LLM agent at 04:00, in a seed-dependent order among equal priorities.
  for (const p of world.people) {
    if (p.kind === 'llm') enqueueWake(world, p.id, 0, 'day_start', PRIORITY.wake)
  }
  return world
}

function scheduleRuleDay(world: KernelWorld, person: PersonState): void {
  const push = (t: number, step: string) => {
    world.queue.push(t, PRIORITY.timer, 'rule_step', { personId: person.id, step }, orderKey(world.config.seed, t, person.id, world.queue.size))
  }
  person.activity = 'sleep'
  person.activityUntil = 180
  person.busyUntil = 180
  person.awake = false
  pushSegment(world, person, 'sleep', 0)
  push(180, 'wake')
  push(210, 'breakfast')
  if (person.ruleKind === 'school_child') {
    push(240, 'school')
    push(480, 'school_lunch')
    push(690, 'home')
    for (const t of [780, 810, 840, 870, 900, 930, 960, 990]) push(t, 'dinner_try')
    push(780, 'evening_screen')
    push(870, 'evening_social')
    push(960, 'evening_screen2')
    push(1020, 'sleep')
  } else {
    push(240, 'play')
    push(480, 'lunch')
    push(750, 'nap')
    push(840, 'wake_up')
    for (const t of [780, 810, 840, 870, 900]) push(t, 'dinner_try')
    push(930, 'sleep')
  }
}

function lastOpenSegment(world: KernelWorld, personId: string): ActivityRow | undefined {
  for (let i = world.activity.length - 1; i >= 0; i--) {
    const row = world.activity[i]!
    if (row.personId === personId && row.end >= 1440) return row
  }
  return undefined
}

/** K4: activity rows always form a gap-free partition of 0..1439. */
export function pushSegment(
  world: KernelWorld, person: PersonState, activity: string, start = world.minute,
  objectId?: string,
): void {
  if (activity === 'walking' || activity === 'out') person.furnitureId = undefined
  const open = lastOpenSegment(world, person.id)
  if (open) {
    if (open.start === start) {
      open.activity = activity
      open.objectId = objectId
      open.roomId = person.roomId
      person.activity = activity
      return
    }
    open.end = start
  }
  // A segment stopped at this same minute (e.g. by a wake) is continued by the
  // new activity instead of creating an overlapping row.
  const rows = world.activity.filter((a) => a.personId === person.id)
  const last = rows.at(-1)
  if (last && last.start === start && last.end >= start) {
    last.activity = activity
    last.end = 1440
    last.roomId = person.roomId
    last.objectId = objectId
    person.activity = activity
    return
  }
  world.activity.push({
    personId: person.id, activity, start, end: 1440, roomId: person.roomId, objectId,
  })
  person.activity = activity
}

function closeTimeline(world: KernelWorld): void {
  for (const row of world.activity) {
    if (row.end > 1440) row.end = 1440
  }
}


function hasPendingWake(world: KernelWorld, personId: string, t: number): boolean {
  return world.queue.snapshot().some((e) =>
    e.type === 'wake' && e.t === t && e.payload.personId === personId)
}

/**
 * D-81: enqueuing never changes the person's plan or activity.  A wake only
 * interrupts when it is popped.  Someone already awake, or already due to wake
 * in this minute, is not woken again by speech; the words go to memory.
 */
export function enqueueWake(
  world: KernelWorld, personId: string, t: number, reason: string,
  priority: number = PRIORITY.wake,
): void {
  const person = world.people.find((p) => p.id === personId)
  if (reason.startsWith('say:') && person) {
    if (person.lastSayWakeMinute === t || person.lastWakeMinute === t) return
    if (person.awake || hasPendingWake(world, personId, t)) return
    person.lastSayWakeMinute = t
  }
  world.queue.push(t, priority, 'wake', { personId, reason }, orderKey(world.config.seed, t, personId, world.queue.size))
}

function centerOf(world: KernelWorld, roomId: string): { x: number; y: number } {
  const room = roomById(world.config.rooms, roomId)
  return room ? { x: room.x + room.w / 2, y: room.y + room.h / 2 } : { x: 0, y: 0 }
}

function startTrace(
  world: KernelWorld, person: PersonState, obj: ObjectState, action: string,
  durationHint?: number,
): Trace {
  const def = FURNITURE[obj.type]
  const actionDef = def?.actions.find((a) => a.id === action)
  const cls = actionDef?.power?.deviceClass ?? def?.power?.deviceClass ?? (obj.type === 'washer' ? 'washer' : 'other')
  const trace = world.library.pick(cls, `${world.config.seed}:${obj.id}:${action}:${world.minute}:${world.powerRuns.length}`, durationHint)
  return trace
}

function beginPowerRun(
  world: KernelWorld, person: PersonState, obj: ObjectState, action: string,
  kind: 'trace' | 'constant' | 'fridge', opts: {
    trace?: Trace
    constantW?: number
    durationMin: number
  },
): PowerRun {
  const cls = opts.trace?.deviceClass ?? (FURNITURE[obj.type]?.power?.deviceClass ?? obj.type)
  let powerW = opts.trace?.powerW ?? (kind === 'constant' ? Array.from({ length: opts.durationMin }, () => opts.constantW ?? 0) : [])
  const durationMin = opts.durationMin
  const energyWh = powerW.reduce((a, b) => a + b, 0) / 60
  const run: PowerRun = {
    id: `run-${world.powerRuns.length}`,
    objectId: obj.id,
    deviceClass: cls,
    kind,
    startedAt: world.minute,
    durationMin,
    powerW,
    constantW: opts.constantW,
    traceId: opts.trace?.traceId ?? `synthetic:${cls}:${durationMin}`,
    energyWh,
    action,
    userId: person.id,
  }
  world.powerRuns.push(run)
  obj.running = {
    kind, traceId: run.traceId, powerW, constantW: opts.constantW,
    startedAt: run.startedAt, durationMin: run.durationMin,
    energyWh, action, userId: person.id,
  }
  log(world, 'device_start', {
    objectId: obj.id, traceId: run.traceId, deviceClass: cls, kind,
    start: run.startedAt, durationMin: run.durationMin, energyWh,
    action, personId: person.id, powerW: run.powerW, constantW: run.constantW,
  })
  if (kind !== 'fridge' && durationMin > 0) {
    world.queue.push(
      world.minute + durationMin, PRIORITY.deviceDone, 'device_done',
      { objectId: obj.id, runId: run.id },
      orderKey(world.config.seed, world.minute + durationMin, obj.id, world.queue.size),
    )
  }
  return run
}

function updateRunningConstant(world: KernelWorld, obj: ObjectState, watts: number): void {
  const running = obj.running
  if (!running) return
  const elapsed = Math.max(0, world.minute - running.startedAt)
  const duration = Math.max(elapsed + 1, running.durationMin)
  const powerW = [...(running.powerW ?? []).slice(0, elapsed), ...Array(duration - elapsed).fill(watts)]
  running.constantW = watts
  running.powerW = powerW
  running.energyWh = powerW.reduce((a, b) => a + b, 0) / 60
  const run = [...world.powerRuns].reverse().find((r) => r.objectId === obj.id && r.startedAt === running.startedAt)
  if (run) {
    run.constantW = watts
    run.powerW = powerW
    run.energyWh = running.energyWh
  }
}

function stopPowerRun(world: KernelWorld, obj: ObjectState, action: string): void {
  const running = obj.running
  if (!running) return
  const run = [...world.powerRuns].reverse().find((r) => r.objectId === obj.id && r.startedAt === running.startedAt)
  if (run) {
    const used = Math.max(0, world.minute - run.startedAt)
    run.durationMin = Math.max(1, Math.min(run.durationMin, used))
    run.powerW = run.powerW?.slice(0, run.durationMin)
    run.energyWh = (run.powerW ?? []).reduce((a, b) => a + b, 0) / 60
  }
  log(world, 'device_stop', { objectId: obj.id, action, at: world.minute, traceId: running.traceId })
  delete obj.running
  obj.state.running = false
  obj.state.on = false
  world.queue.remove((e) => e.type === 'device_done' && e.payload.objectId === obj.id)
  if (obj.type === 'tv') {
    interruptViewers(world, obj)
  }
  interruptCooks(world, obj)
}

function interruptCooks(world: KernelWorld, obj: ObjectState): void {
  for (const person of world.people) {
    if (person.pendingCook?.deviceId !== obj.id || (person.activityUntil ?? 0) <= world.minute) continue
    cancelPlan(world, person, 'appliance_off')
    stopCurrentActivity(world, person)
    pushSegment(world, person, 'awake')
    person.lastArrivalResult = 'The appliance you were cooking on switched off.'
    if (!hasPendingWake(world, person.id, world.minute)) enqueueWake(world, person.id, world.minute, 'appliance_off')
  }
}

function interruptViewers(world: KernelWorld, tv: ObjectState): void {
  for (const viewer of world.people) {
    if (viewer.activity !== 'watch_tv' || viewer.activityUntil === undefined || viewer.activityUntil <= world.minute) continue
    if (lastOpenSegment(world, viewer.id)?.objectId !== tv.id) continue
    cancelPlan(world, viewer, 'tv_off')
    stopCurrentActivity(world, viewer)
    viewer.lastArrivalResult = 'The TV you were watching switched off.'
    pushSegment(world, viewer, 'awake')
    if (!hasPendingWake(world, viewer.id, world.minute)) enqueueWake(world, viewer.id, world.minute, 'tv_off')
  }
}

/** A seat can locate the viewer; the activity itself is bound to one TV. */
function viewingTv(world: KernelWorld, person: PersonState, room: string, objectId?: string): ObjectState | undefined {
  if (objectId) {
    const resolved = resolveObject(world, person, objectId)
    const anchor = world.objects.find((obj) => obj.id === resolved.id)
    if (!anchor || anchor.roomId !== room) return undefined
    if (anchor.type === 'tv') return anchor
    // A seat can locate the viewer; any other object is not a TV anchor.
    if (!SEATED_FURNITURE.has(anchor.type)) return undefined
  }
  const tvs = world.objects.filter((obj) => obj.roomId === room && obj.type === 'tv')
  return tvs.find((tv) => tv.running) ?? tvs[0]
}

function sameRoom(world: KernelWorld, person: PersonState, obj: ObjectState): boolean {
  return person.roomId === obj.roomId
}

const SEATED_FURNITURE = new Set(['bed','chair','table','sofa'])
const EXCLUSIVE_ACTIVITY_TYPES = new Set(['hob','oven','microwave','toaster','sink','dishwasher','washer','dryer','computer'])

function furnitureFull(world: KernelWorld, person: PersonState, obj: ObjectState): boolean {
  if (!SEATED_FURNITURE.has(obj.type)) return false
  return world.people.filter(p => p.id !== person.id && p.furnitureId === obj.id && p.roomId === obj.roomId
    && !p.away).length >= FURNITURE[obj.type]!.capacity
}

/** Release any non-seat appliance occupancy held by this person. */
function releaseOccupied(world: KernelWorld, person: PersonState, keep?: string): void {
  for (const obj of world.objects) {
    if (obj.occupiedBy === person.id && obj.id !== keep) delete obj.occupiedBy
  }
}

/** A non-seat appliance may be used by one person at a time. */
function objectBusy(world: KernelWorld, person: PersonState, obj: ObjectState): PersonState | undefined {
  if (!obj.occupiedBy || obj.occupiedBy === person.id) return undefined
  const other = world.people.find((p) => p.id === obj.occupiedBy)
  if (!other || other.away || (other.busyUntil !== undefined && other.busyUntil <= world.minute)) {
    delete obj.occupiedBy
    return undefined
  }
  return other
}

function bathroomBusy(world: KernelWorld, person: PersonState): PersonState | undefined {
  return world.people.find((p) =>
    p.id !== person.id && p.roomId === 'bathroom' &&
    (p.activity === 'personal_care' || p.activity === 'shower') &&
    p.activityUntil !== undefined && p.activityUntil > world.minute,
  )
}

/** Personal care is a bathroom/bedroom activity; a kitchen sink is not a bathroom. */
function personalCareRoom(world: KernelWorld, roomId: string): boolean {
  return world.objects.some((o) => o.roomId === roomId
    && (o.type === 'toilet' || o.type === 'shower' || o.type === 'bed'))
}

/**
 * Furniture that a generic `do(activity)` may name.  This is the second entry
 * point beside `use`: without these checks a person could write "watch TV"
 * while the TV is off, or "laundry" while the washer is empty and idle.
 *
 * `undefined` means "any furniture is a harmless anchor"; `[]` means the
 * activity must not name one.  A rule only lists furniture that exists in the
 * catalogue; activities without modelled equipment stay anchor-free.
 */
const ACTIVITY_OBJECT_TYPES: Record<string, string[] | undefined> = {
  sleep: ['bed', 'sofa'],
  personal_care: ['shower', 'sink', 'toilet'],
  eat: ['table', 'chair', 'sofa', 'bed'],
  cook: ['hob', 'oven', 'microwave', 'toaster'],
  kitchen_cleanup: ['sink', 'dishwasher'],
  laundry: ['washer', 'dryer', 'drying_rack', 'table'],
  watch_tv: ['tv', 'sofa', 'chair', 'bed', 'table'],
  screen_leisure: ['computer', 'table', 'sofa', 'chair', 'bed'],
  work_or_study_at_home: ['computer', 'table', 'chair'],
  read_or_rest: ['sofa', 'chair', 'bed', 'table'],
  socialise_at_home: ['sofa', 'chair', 'table', 'bed'],
  childcare: ['bed', 'sofa', 'chair', 'table'],
  cleaning: ['sink', 'table', 'chair', 'sofa', 'bed'],
  exercise_or_hobby: ['table', 'chair', 'sofa'],
  other: undefined,
  out: [],
}

/** Activities that cannot be done without a suitable object in the room. */
const ACTIVITY_REQUIRED_OBJECT_TYPES: Record<string, string[]> = {
  sleep: ['bed', 'sofa'],
  cook: ['hob', 'oven', 'microwave', 'toaster'],
  kitchen_cleanup: ['sink', 'dishwasher'],
  laundry: ['washer', 'dryer', 'drying_rack', 'table'],
  watch_tv: ['tv'],
}

/** Reasons that name the missing furniture rather than a generic refusal. */
function activityObjectReason(activity: string): string {
  if (activity === 'sleep') return 'There is no bed or sofa here.'
  if (activity === 'cook') return 'No hob, oven, microwave or toaster is on.'
  if (activity === 'kitchen_cleanup') return 'There is no sink or dishwasher here.'
  if (activity === 'laundry') return 'There is no washing machine, dryer or drying rack here.'
  if (activity === 'watch_tv') return 'There is no TV here.'
  return `There is nothing here for ${activity}.`
}

/** The state part of an activity/furniture rule. */
function activityObjectProblem(
  world: KernelWorld,
  person: PersonState,
  activity: string,
  obj: ObjectState,
): string | undefined {
  const running = Boolean(obj.running)
  if (activity === 'watch_tv') {
    if (!running) return 'The TV is off.'
    return undefined
  }
  if (activity === 'cook') {
    if (!running) {
      return `The ${objectName(obj).toLowerCase()} is off.`
    }
    return undefined
  }
  if (activity === 'laundry') {
    const stocks = world.stocks
    if (obj.type === 'washer') {
      if (!running && (stocks.washerLoad ?? 0) <= 0 && (stocks.clothesDirty ?? 0) <= 0) {
        return 'The washing machine is empty.'
      }
    } else if (obj.type === 'dryer') {
      if (!running && Number(obj.state.load ?? 0) <= 0 && (stocks.clothesWet ?? 0) <= 0) {
        return 'There are no wet clothes.'
      }
    } else if (obj.type === 'drying_rack') {
      if ((stocks.clothesWet ?? 0) <= 0) return 'There are no wet clothes.'
    } else if (obj.type === 'table') {
      // Folding clean clothes is a legitimate laundry task.
      if ((stocks.clothesClean ?? 0) <= 0 && (stocks.clothesWet ?? 0) <= 0) {
        return 'There is no laundry to fold.'
      }
    }
    return undefined
  }
  if (activity === 'kitchen_cleanup' && obj.type === 'dishwasher') {
    if (!running && (world.stocks.dishwasherLoad ?? 0) <= 0 && (world.stocks.dishesDirty ?? 0) <= 0) {
      return 'The dishwasher is empty.'
    }
    return undefined
  }
  if ((activity === 'screen_leisure' || activity === 'work_or_study_at_home')
    && obj.type === 'computer' && !running) {
    return 'The computer is off.'
  }
  if (activity === 'personal_care' && (obj.type === 'shower' || obj.type === 'toilet')) {
    const other = bathroomBusy(world, person)
    if (other) return `The bathroom is occupied (${other.name}).`
  }
  return undefined
}

/** Person-shaped prerequisites that are not furniture. */
function activityPersonProblem(
  world: KernelWorld,
  person: PersonState,
  activity: string,
  targetRoom: string,
): string | undefined {
  if (activity === 'childcare') {
    const child = world.people.find((p) => p.id !== person.id && p.age < 18 && !p.away)
    return child ? undefined : 'There is no child at home to look after.'
  }
  if (activity === 'socialise_at_home') {
    const other = world.people.find((p) =>
      p.id !== person.id && !p.away && p.activity !== 'sleep' && p.roomId === targetRoom)
    return other ? undefined : 'There is no one here to spend time with.'
  }
  if (activity === 'personal_care') {
    if (!personalCareRoom(world, targetRoom)) {
      return 'Personal care belongs in a bathroom or bedroom.'
    }
    if (targetRoom === 'bathroom') {
      const other = bathroomBusy(world, person)
      if (other) return `The bathroom is occupied (${other.name}). The door is closed.`
    }
  }
  return undefined
}

interface ActivityObjectChoice {
  ok: boolean
  obj?: ObjectState
  reason?: string
}

/**
 * Resolve the one object a `do(activity)` refers to.  It is used by both
 * `checkCommit` (no mutation) and `applyAction` (after moving), so a plan can
 * never pass validation and then run against a different object.
 */
function chooseActivityObject(
  world: KernelWorld,
  person: PersonState,
  activity: string,
  targetRoom: string,
  explicitId: string | undefined,
): ActivityObjectChoice {
  const allowed = ACTIVITY_OBJECT_TYPES[activity]

  if (explicitId) {
    const ref = resolveObject(world, person, explicitId)
    if (!ref.ok || !ref.id) return { ok: false, reason: ref.message ?? `There is no object called "${explicitId}".` }
    const obj = world.objects.find((o) => o.id === ref.id)
    if (!obj) return { ok: false, reason: `There is no object called "${explicitId}".` }
    if (obj.roomId !== targetRoom) return { ok: false, reason: 'The specified object is not in that room.' }
    if (allowed !== undefined && !allowed.includes(obj.type)) {
      return { ok: false, reason: `You cannot ${activity} with the ${objectName(obj).toLowerCase()}.` }
    }
    if (furnitureFull(world, person, obj)) return { ok: false, reason: 'All places are occupied.' }
    if (activity !== 'watch_tv') {
      const other = objectBusy(world, person, obj)
      if (other) return { ok: false, reason: `The ${objectName(obj).toLowerCase()} is in use by ${other.name}.` }
    }
    if (activity === 'watch_tv') {
      const tv = viewingTv(world, person, targetRoom, obj.id)
      if (!tv) return { ok: false, reason: 'There is no TV here.' }
      const problem = activityObjectProblem(world, person, activity, tv)
      if (problem) return { ok: false, reason: problem }
      return { ok: true, obj: tv }
    }
    const problem = activityObjectProblem(world, person, activity, obj)
    if (problem) return { ok: false, reason: problem }
    return { ok: true, obj }
  }

  const required = ACTIVITY_REQUIRED_OBJECT_TYPES[activity]
  if (!required) return { ok: true }
  // At 12+ dirty dishes the dishwasher is the intended device; below that the
  // sink is.  This keeps the audit and the executor on the same object.
  const order = activity === 'kitchen_cleanup'
    ? (world.stocks.dishesDirty >= 12 ? ['dishwasher', 'sink'] : ['sink', 'dishwasher'])
    : required
  const candidates = world.objects
    .filter((o) => o.roomId === targetRoom && required.includes(o.type))
    .sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type) || a.id.localeCompare(b.id))
  for (const obj of candidates) {
    if (furnitureFull(world, person, obj)) continue
    if (activity !== 'watch_tv' && objectBusy(world, person, obj)) continue
    if (activity === 'watch_tv') {
      if (!obj.running) continue
      return { ok: true, obj }
    }
    if (activityObjectProblem(world, person, activity, obj)) continue
    return { ok: true, obj }
  }
  return { ok: false, reason: activityObjectReason(activity) }
}

function startActivity(
  world: KernelWorld, person: PersonState, activity: string, minutes: number,
  objectId?: string,
): void {
  // K3/D-20: any awake activity is capped at 120 minutes.  Sleep and being
  // out are not capped.  The cap is a kernel rule, not a prompt hint.
  const uncapped = activity === 'sleep' || activity === 'out'
  let capped = Math.max(1, minutes)
  let reason = 'action_finished'
  if (!uncapped && capped > 120) {
    capped = 120
    reason = 'cap'
  }
  const end = world.minute + capped
  // A new activity replaces the current one: its pending end event must not fire
  // later, and a replaced cook never produces meals (D-80).
  world.queue.remove((e) => e.payload.personId === person.id && e.type === 'action_done')
  releaseOccupied(world, person, objectId)
  if (person.activity === 'cook' && activity !== 'cook') person.pendingCook = undefined
  person.activity = activity
  person.activityUntil = end
  person.awake = false
  person.busyUntil = end
  pushSegment(world, person, activity, world.minute, objectId)
  log(world, 'activity_start', { personId: person.id, activity, start: world.minute, end, objectId, capped: capped < minutes })
  world.queue.push(end, PRIORITY.timer, 'action_done', { personId: person.id, activity, reason }, orderKey(world.config.seed, end, person.id, world.queue.size))
}

function occupy(world: KernelWorld, person: PersonState, obj: ObjectState, minutes: number, activity = 'personal_care'): void {
  obj.occupiedBy = person.id
  startActivity(world, person, activity, Math.max(1, minutes), obj.id)
}

function addStock(world: KernelWorld, key: StockKey, n: number): void {
  world.stocks[key] += n
}

function takeStock(world: KernelWorld, key: StockKey, n: number): void {
  world.stocks[key] = Math.max(0, world.stocks[key] - n)
}

function cookingDevice(
  world: KernelWorld, person: PersonState, objectId?: string,
): { ok: boolean; obj?: ObjectState; reason?: string } {
  const cookingTypes = new Set(['hob', 'oven', 'microwave', 'toaster'])
  if (objectId) {
    const resolved = resolveObject(world, person, objectId)
    if (!resolved.ok || !resolved.id) return { ok: false, reason: resolved.message }
    const obj = world.objects.find((o) => o.id === resolved.id)
    if (!obj || !cookingTypes.has(obj.type)) {
      return { ok: false, reason: `The ${obj ? objectName(obj) : objectId} is not something you cook on.` }
    }
    if (!sameRoom(world, person, obj)) return { ok: false, reason: 'The cooking appliance is in another room.' }
    if (!obj.running) return { ok: false, reason: `The ${objectName(obj).toLowerCase()} is off.` }
    return { ok: true, obj }
  }
  const obj = world.objects.find((o) => o.roomId === person.roomId && cookingTypes.has(o.type) && o.running)
  if (!obj) return { ok: false, reason: 'No hob, oven, microwave or toaster is on.' }
  return { ok: true, obj }
}

function finishCook(world: KernelWorld, person: PersonState): void {
  const pending = person.pendingCook
  person.pendingCook = undefined
  if (!pending || pending.truncated) return
  // D-82: a cook_done may only happen at start + planned minutes.
  if (world.minute !== pending.start + pending.duration) {
    throw new Error(
      `cook_done at ${world.minute} but cook started at ${pending.start} for ${pending.duration} minutes`,
    )
  }
  const portions = Math.max(0, Math.min(pending.portions, world.stocks.ingredients))
  if (portions <= 0) return
  world.stocks.ingredients -= portions
  world.stocks.meals += portions
  log(world, 'cook_done', {
    personId: person.id, deviceId: pending.deviceId, portions,
    start: pending.start, duration: pending.duration,
  })
}

export function serveMeal(
  world: KernelWorld, person: PersonState, meal: string,
): boolean {
  if (world.stocks.meals <= 0 || world.stocks.dishesClean < 2) {
    const missed = person.missedMeals ?? []
    if (!missed.includes(meal)) missed.push(meal)
    person.missedMeals = missed
    return false
  }
  world.stocks.meals -= 1
  world.stocks.dishesClean -= 2
  world.stocks.dishesDirty += 2
  person.hunger = 1
  person.missedMeals = (person.missedMeals ?? []).filter((m) => m !== meal)
  log(world, 'meal', { personId: person.id, meal })
  return true
}

function ruleStep(world: KernelWorld, person: PersonState, step: string): void {
  const stepMinute = world.minute
  const go = (activity: string) => pushSegment(world, person, activity, stepMinute)
  switch (step) {
    case 'wake':
      person.awake = true
      person.activity = 'personal_care'
      person.activityUntil = stepMinute + 30
      person.busyUntil = stepMinute + 30
      go('personal_care')
      break
    case 'breakfast':
      person.awake = true
      serveMeal(world, person, 'breakfast')
      go(person.missedMeals?.includes('breakfast') ? 'other' : 'eat')
      break
    case 'school':
      if (isWeekday(world.config.date)) {
        person.away = true
        person.awake = false
        person.activity = 'out'
        person.activityUntil = 690
        person.busyUntil = 690
        person.outSince = stepMinute
        person.outPurpose = 'school'
        go('out')
      } else {
        go('socialise_at_home')
      }
      break
    case 'school_lunch':
      // D-75: lunch at school sets hunger to 1 and uses no household stock.
      person.hunger = 1
      log(world, 'school_lunch', { personId: person.id })
      break
    case 'home':
      person.away = false
      person.awake = true
      person.activity = undefined
      person.busyUntil = undefined
      person.outSince = undefined
      person.outPurpose = undefined
      go('socialise_at_home')
      break
    case 'play':
      go('socialise_at_home')
      break
    case 'evening_screen':
    case 'evening_screen2':
      if (person.activity !== 'eat') go('screen_leisure')
      break
    case 'evening_social':
      if (person.activity !== 'eat') go('socialise_at_home')
      break
    case 'dinner_try': {
      if (person.dinnerEaten) break
      if (world.stocks.meals > 0) {
        if (serveMeal(world, person, 'dinner')) {
          person.dinnerEaten = true
          go('eat')
          world.queue.push(stepMinute + 20, PRIORITY.timer, 'rule_step', {
            personId: person.id, step: 'dinner_done',
          }, orderKey(world.config.seed, stepMinute + 20, person.id, world.queue.size))
        }
      } else {
        serveMeal(world, person, 'dinner')
      }
      break
    }
    case 'dinner_done':
      if (person.ruleKind === 'school_child') go('socialise_at_home')
      else go('socialise_at_home')
      break
    case 'lunch':
      person.awake = true
      serveMeal(world, person, 'lunch')
      go(person.missedMeals?.includes('lunch') ? 'other' : 'eat')
      break
    case 'nap':
      person.awake = false
      person.activity = 'sleep'
      person.activityUntil = 840
      person.busyUntil = 840
      go('sleep')
      break
    case 'wake_up':
      person.awake = true
      person.activity = undefined
      person.busyUntil = undefined
      go('socialise_at_home')
      break
    case 'care':
      go('personal_care')
      break
    case 'sleep':
      if (person.dinnerEaten) {
        log(world, 'child_dinner_eaten', { personId: person.id })
      } else if (person.missedMeals?.includes('dinner')) {
        log(world, 'child_missed_dinner', { personId: person.id })
      }
      person.awake = false
      person.activity = 'sleep'
      person.activityUntil = 1440
      person.busyUntil = undefined
      go('sleep')
      world.queue.push(1440, PRIORITY.timer, 'rule_step', { personId: person.id, step: 'end_sleep' }, orderKey(world.config.seed, 1440, person.id, world.queue.size))
      break
  }
}

function isWeekday(date: string): boolean {
  const d = new Date(`${date}T12:00:00Z`)
  return d.getUTCDay() >= 1 && d.getUTCDay() <= 5
}

function applyUse(world: KernelWorld, person: PersonState, obj: ObjectState, action: string, params: Record<string, unknown>): { ok: boolean; reason?: string; continue: boolean } {
  const before = { ...world.stocks }
  const previous = { ...obj.state }
  const running = !!obj.running
  const result = useObject(world, person, obj, action, params)
  log(world, 'use_result', { personId:person.id, roomId:person.roomId, objectId:obj.id, action, params,
    ok: result.ok, reason: result.reason, runningBefore: running, stateBefore: previous, stocksBefore: before, stocksAfter: { ...world.stocks } })
  return result
}

function useObject(world: KernelWorld, person: PersonState, obj: ObjectState, action: string, params: Record<string, unknown>): { ok: boolean; reason?: string; continue: boolean } {
  const def = FURNITURE[obj.type]
  const actionDef = def?.actions.find((a) => a.id === action)
  if (!def || !actionDef) return { ok: false, reason: `There is no "${action}" action on the ${objectName(obj)}.`, continue: false }
  if (!sameRoom(world, person, obj)) {
    return { ok: false, reason: `You are not in the ${roomById(world.config.rooms, obj.roomId)?.name ?? obj.roomId}.`, continue: false }
  }
  const running = !!obj.running
  const startish = ['boil', 'toast', 'run', 'start'].includes(action)
  if (furnitureFull(world, person, obj)) return {ok:false,reason:'All places are occupied.',continue:false}
  if (obj.roomId === 'bathroom' && obj.type !== 'light') {
    const other = bathroomBusy(world, person)
    if (other) return { ok: false, reason: `The bathroom is occupied (${other.name}). The door is closed.`, continue: false }
  }
  if (obj.type !== 'tv' && obj.type !== 'light') {
    const owner = objectBusy(world, person, obj)
    if (owner) return { ok: false, reason: `The ${objectName(obj).toLowerCase()} is in use by ${owner.name}.`, continue: false }
  }
  // Turning on an already-on TV/light/computer is a harmless no-op.  A hob
  // that is already on can change level without switching off and interrupting
  // the current cook.
  if (action === 'on' && (obj.type === 'tv' || obj.type === 'light' || obj.type === 'computer')
      && (obj.state.on || running)) {
    return { ok: true, continue: true }
  }
  if (action === 'on' && obj.type === 'hob' && running) {
    if (obj.running?.userId && obj.running.userId !== person.id) {
      const owner = world.people.find((p) => p.id === obj.running?.userId)
      return { ok: false, reason: `The ${objectName(obj).toLowerCase()} is in use by ${owner?.name ?? 'someone else'}.`, continue: false }
    }
    const level = String(params.level ?? 'medium')
    const watts = level === 'low' ? 900 : level === 'high' ? 2400 : 1800
    obj.state.on = true
    obj.state.level = level
    updateRunningConstant(world, obj, watts)
    return { ok: true, continue: true }
  }
  if (action === 'on' && obj.type === 'oven' && running) {
    return { ok: false, reason: 'The oven is already on. Turn it off before changing the timer.', continue: false }
  }
  if (startish && running) {
    return { ok: false, reason: `The ${objectName(obj)} is already running.`, continue: false }
  }
  const num = (key: string, fallback: number) => {
    const v = params[key]
    return typeof v === 'number' && Number.isFinite(v) ? v : fallback
  }
  for (const key of ['minutes', 'n']) {
    if (key in params && (!Number.isSafeInteger(params[key]) || Number(params[key]) < 1)) {
      return { ok: false, reason: `Use a positive whole number for ${key}.`, continue: false }
    }
  }
  if (obj.type === 'microwave' && num('minutes', 5) > 15) return { ok: false, reason: 'The microwave timer goes up to 15 minutes.', continue: false }
  switch (`${obj.type}.${action}`) {
    case 'fridge.open':
      obj.state.open = true
      return { ok: true, continue: true }
    case 'fridge.close':
      obj.state.open = false
      return { ok: true, continue: true }
    case 'fridge.take': {
      if (!obj.state.open) return { ok: false, reason: 'The fridge is closed. Open it first.', continue: false }
      if (world.stocks.ready <= 0) return { ok: false, reason: 'There is no ready food in the fridge.', continue: false }
      takeStock(world, 'ready', 1)
      person.hunger = Math.max(1, person.hunger - 3)
      log(world, 'snack', { personId: person.id, hunger: person.hunger })
      return { ok: true, continue: true }
    }
    case 'fridge.put':
      if (!obj.state.open) return { ok: false, reason: 'The fridge is closed. Open it first.', continue: false }
      addStock(world, 'ingredients', 1)
      return { ok: true, continue: true }
    case 'kettle.boil': {
      const trace = startTrace(world, person, obj, 'boil')
      beginPowerRun(world, person, obj, 'boil', 'trace', { trace, durationMin: trace.durationMin })
      obj.state.on = true
      return { ok: true, continue: true }
    }
    case 'hob.on': {
      const level = String(params.level ?? 'medium')
      const watts = level === 'low' ? 900 : level === 'high' ? 2400 : 1800
      obj.state.on = true
      obj.state.level = level
      beginPowerRun(world, person, obj, 'on', 'constant', { constantW: watts, durationMin: 1440 - world.minute })
      return { ok: true, continue: true }
    }
    case 'hob.off':
      stopPowerRun(world, obj, 'off')
      obj.state.level = 'off'
      return { ok: true, continue: true }
    case 'oven.on': {
      const minutes = num('minutes', 45)
      obj.state.on = true
      beginPowerRun(world, person, obj, 'on', 'constant', { constantW: 2200, durationMin: minutes })
      return { ok: true, continue: true }
    }
    case 'oven.off':
      stopPowerRun(world, obj, 'off')
      return { ok: true, continue: true }
    case 'microwave.run': {
      const minutes = num('minutes', 5)
      const trace = startTrace(world, person, obj, 'run', minutes)
      beginPowerRun(world, person, obj, 'run', 'trace', { trace, durationMin: minutes })
      return { ok: true, continue: true }
    }
    case 'toaster.toast': {
      const trace = startTrace(world, person, obj, 'toast')
      beginPowerRun(world, person, obj, 'toast', 'trace', { trace, durationMin: trace.durationMin })
      return { ok: true, continue: true }
    }
    case 'sink.wash_dishes': {
      const n = Math.max(1, num('n', 1))
      if (world.stocks.dishesDirty < n) return { ok: false, reason: 'There are not enough dirty dishes.', continue: false }
      takeStock(world, 'dishesDirty', n)
      addStock(world, 'dishesClean', n)
      occupy(world, person, obj, n, 'kitchen_cleanup')
      return { ok: true, continue: false }
    }
    case 'dishwasher.load': {
      const n = Math.max(1, num('n', 1))
      // 02 §4.2: no loading while running.  Q14: a finished load is clean and must be unloaded first.
      if (obj.running) return { ok: false, reason: 'The dishwasher is running.', continue: false }
      if (obj.state.washed) return { ok: false, reason: 'There are clean dishes inside. Unload them first.', continue: false }
      if (world.stocks.dishesDirty < n) return { ok: false, reason: 'There are not enough dirty dishes.', continue: false }
      if (world.stocks.dishwasherLoad + n > 24) return { ok: false, reason: 'The dishwasher is full.', continue: false }
      takeStock(world, 'dishesDirty', n)
      addStock(world, 'dishwasherLoad', n)
      occupy(world, person, obj, 2, 'kitchen_cleanup')
      return { ok: true, continue: false }
    }
    case 'dishwasher.start': {
      if (world.stocks.dishwasherLoad <= 0) return { ok: false, reason: 'The dishwasher is empty.', continue: false }
      if (obj.running) return { ok: false, reason: 'The dishwasher is already running.', continue: false }
      // Q14: dirty dishes -> in the machine -> clean dishes; a clean load is not washed again.
      if (obj.state.washed) return { ok: false, reason: 'The dishes inside are already clean.', continue: false }
      const trace = startTrace(world, person, obj, 'start')
      beginPowerRun(world, person, obj, 'start', 'trace', { trace, durationMin: trace.durationMin })
      obj.state.running = true
      return { ok: true, continue: true }
    }
    case 'dishwasher.stop':
      stopPowerRun(world, obj, 'stop')
      return { ok: true, continue: true }
    case 'dishwasher.unload': {
      if (world.stocks.dishwasherLoad <= 0) return { ok: false, reason: 'The dishwasher is empty.', continue: false }
      if (obj.running) return { ok: false, reason: 'The dishwasher is still running.', continue: false }
      if (!obj.state.washed) return { ok: false, reason: 'The dishes have not been washed.', continue: false }
      addStock(world, 'dishesClean', world.stocks.dishwasherLoad)
      world.stocks.dishwasherLoad = 0
      obj.state.washed = false
      occupy(world, person, obj, 2, 'kitchen_cleanup')
      return { ok: true, continue: false }
    }
    case 'washer.load': {
      if (obj.running) return { ok: false, reason: 'The washing machine is running.', continue: false }
      if (obj.state.washed) return { ok: false, reason: 'There are washed clothes inside. Unload them first.', continue: false }
      if (world.stocks.clothesDirty <= 0) return { ok: false, reason: 'There are no dirty clothes.', continue: false }
      const n = Math.min(4 - world.stocks.washerLoad, world.stocks.clothesDirty)
      if (n <= 0) return { ok: false, reason: 'The washing machine is full.', continue: false }
      takeStock(world, 'clothesDirty', n)
      addStock(world, 'washerLoad', n)
      occupy(world, person, obj, 3, 'laundry')
      return { ok: true, continue: false }
    }
    case 'washer.start': {
      if (world.stocks.washerLoad <= 0) return { ok: false, reason: 'The washing machine is empty.', continue: false }
      if (obj.running) return { ok: false, reason: 'The washing machine is already running.', continue: false }
      if (obj.state.washed) return { ok: false, reason: 'The clothes inside are already washed.', continue: false }
      const trace = startTrace(world, person, obj, 'start')
      beginPowerRun(world, person, obj, 'start', 'trace', { trace, durationMin: trace.durationMin })
      obj.state.running = true
      return { ok: true, continue: true }
    }
    case 'washer.stop':
      stopPowerRun(world, obj, 'stop')
      return { ok: true, continue: true }
    case 'washer.unload': {
      if (world.stocks.washerLoad <= 0) return { ok: false, reason: 'The washing machine is empty.', continue: false }
      if (obj.running) return { ok: false, reason: 'The washing machine is still running.', continue: false }
      if (!obj.state.washed) return { ok: false, reason: 'The clothes have not been washed.', continue: false }
      world.stocks.clothesWet = (world.stocks.clothesWet ?? 0) + world.stocks.washerLoad
      world.stocks.washerLoad = 0
      obj.state.washed = false
      occupy(world, person, obj, 3, 'laundry')
      return { ok: true, continue: false }
    }
    case 'dryer.load': {
      if (obj.running || Number(obj.state.load ?? 0) > 0) return { ok: false, reason: 'The dryer is not empty.', continue: false }
      const wet = Math.min(4, world.stocks.clothesWet ?? 0)
      if (wet <= 0) return { ok: false, reason: 'There are no wet clothes.', continue: false }
      obj.state.load = wet
      world.stocks.clothesWet = (world.stocks.clothesWet ?? 0) - wet
      obj.state.dried = false
      occupy(world, person, obj, 3, 'laundry')
      return { ok: true, continue: false }
    }
    case 'dryer.start': {
      if (!Number(obj.state.load) || obj.state.dried || obj.running) return { ok: false, reason: 'Load wet clothes before starting the dryer.', continue: false }
      const trace = startTrace(world, person, obj, 'start')
      beginPowerRun(world, person, obj, 'start', 'trace', { trace, durationMin: trace.durationMin })
      obj.state.running = true
      return { ok: true, continue: true }
    }
    case 'dryer.unload':
      if (!obj.state.dried || obj.running || !Number(obj.state.load)) return { ok: false, reason: 'There are no finished dry clothes to unload.', continue: false }
      addStock(world, 'clothesClean', Number(obj.state.load))
      obj.state.load = 0
      obj.state.dried = false
      occupy(world, person, obj, 3, 'laundry')
      return { ok: true, continue: false }
    case 'tv.on':
    case 'computer.on':
    case 'light.on': {
      const watts = obj.type === 'tv' ? 90 : obj.type === 'computer' ? 60 : 10
      obj.state.on = true
      beginPowerRun(world, person, obj, 'on', 'constant', { constantW: watts, durationMin: 1440 - world.minute })
      return { ok: true, continue: true }
    }
    case 'tv.off':
    case 'computer.off':
    case 'light.off':
      stopPowerRun(world, obj, 'off')
      return { ok: true, continue: true }
    case 'shower.shower': {
      const minutes = Math.max(1, num('minutes', 10))
      occupy(world, person, obj, minutes, 'personal_care')
      return { ok: true, continue: false }
    }
    case 'hair_dryer.dry': {
      const minutes = Math.max(1, num('minutes', 5))
      beginPowerRun(world, person, obj, 'dry', 'constant', { constantW: 1200, durationMin: minutes })
      occupy(world, person, obj, minutes, 'personal_care')
      return { ok: true, continue: false }
    }
    case 'bed.sleep_in':
    case 'sofa.sit':
    case 'chair.sit':
    case 'table.use':
      person.furnitureId = obj.id
      return { ok: true, continue: true }
    case 'toilet.use':
      occupy(world, person, obj, 3, 'personal_care')
      return { ok: true, continue: false }
    case 'board.write': {
      const notes = Array.isArray(obj.state.notes) ? obj.state.notes as string[] : []
      const text = String(params.text ?? '')
      if (text.trim()) notes.push(text)
      obj.state.notes = notes.slice(-20)
      person.boardSeen = (obj.state.notes as string[]).length
      return { ok: true, continue: true }
    }
    case 'board.read':
      person.boardSeen = Array.isArray(obj.state.notes) ? (obj.state.notes as string[]).length : 0
      return { ok: true, continue: true }
    case 'monitor.look_at':
      return { ok: true, continue: true }
    default:
      return { ok: false, reason: `The ${objectName(obj)} cannot "${action}".`, continue: false }
  }
}

function advanceNeeds(world: KernelWorld, t: number): void {
  for (const person of world.people) {
    const last = person.needsMinute ?? 0
    const delta = Math.max(0, t - last)
    if (delta === 0) {
      person.needsMinute = t
      continue
    }
    const sleeping = person.activity === 'sleep' && !person.away
    if (sleeping) {
      // D-89: sleep takes off 1 per 30 minutes (a night clears a full day's tiredness).
      person.tiredness = Math.max(0, person.tiredness - delta / 30)
    } else {
      // D-89: +1 per 120 awake minutes, so 8 arrives after about 16 hours awake;
      // quiet rest (A11) takes off 1 per 90 minutes (02 §5.4).
      const rest = person.activity === 'read_or_rest' && !person.away ? delta / 90 : 0
      person.tiredness = Math.max(0, Math.min(10, person.tiredness + delta / 120 - rest))
    }
    // 02 §5.4: hunger +1 per 45 awake minutes, +1 per 120 minutes asleep.
    person.hunger = Math.min(10, person.hunger + delta / (sleeping ? 120 : 45))
    person.needsMinute = t
    // 02 §5.4: wake when a need *rises to* 8, not on every event while it
    // stays at or above 8.  The flag re-arms after the need falls below 8.
    const over = person.hunger >= 8 || person.tiredness >= 8
    if (over && !person.needHigh) {
      person.needHigh = true
      if (person.kind === 'llm' && !person.awake && !person.away) {
        enqueueWake(world, person.id, t, 'need', PRIORITY.perception)
      }
    } else if (!over) {
      person.needHigh = false
    }
  }
}

async function wakePerson(
  world: KernelWorld, personId: string, controller: AgentController, reason: string,
): Promise<void> {
  const person = world.people.find((p) => p.id === personId)
  if (!person || person.away || person.suspended) return
  if (person.kind === 'rule') return
  if (person.activity === 'sleep') return
  // D-81: the wake interrupts now, at delivery, not when it was queued.
  if (person.plan) cancelPlan(world, person, reason)
  if (person.activity === 'walking') {
    const open = [...world.activity].reverse().find((a) => a.personId === person.id && a.end >= 1440)
    if (open) open.end = Math.max(open.start, world.minute)
    person.activity = undefined
    person.activityUntil = undefined
    person.busyUntil = undefined
    world.queue.remove((e) => e.payload.personId === person.id
      && (e.type === 'travel_done' || e.type === 'action_done'))
  } else if (person.activity) {
    stopCurrentActivity(world, person)
  } else if (person.busyUntil && person.busyUntil > world.minute) {
    person.busyUntil = undefined
    world.queue.remove((e) => e.payload.personId === person.id && e.type === 'travel_done')
  }
  if (person.wakeMinute === world.minute) person.wakeCount = (person.wakeCount ?? 0) + 1
  else {
    person.wakeMinute = world.minute
    person.wakeCount = 1
  }
  person.lastWakeMinute = world.minute
  person.awake = true
  const arrival = person.lastArrivalResult
  person.lastArrivalResult = undefined
  person.lastArrivalAction = undefined
  const interrupted = person.planInterrupted
  person.planInterrupted = undefined
  const completedSteps = person.completedSteps
  person.completedSteps = []
  const speech = person.speech ?? []
  person.speech = []
  let interruptionText: string | undefined
  if (interrupted) {
    const remaining = interrupted.remaining.length ? interrupted.remaining.join(', ') : 'none'
    const doneText = interrupted.done ? `\nDone so far: ${interrupted.done}.` : ''
    interruptionText = interrupted.reason === 'step_rejected'
      ? `${arrival ?? 'The step was rejected.'}${doneText}\nSteps not done: ${remaining}`
      : `Your plan was interrupted.${doneText}\nSteps not done: ${remaining}`
  }
  const ctx = {
    world: {
      minute: world.minute, date: world.config.date, people: world.people,
      rooms: world.config.rooms, doors: world.config.doors,
      objects: world.objects, stocks: world.stocks, bedrooms: world.config.bedrooms,
    },
    personId, minute: world.minute, perception: '', arrival,
    interrupted: interruptionText,
    completedSteps,
    speech,
    ...(world.options.meter ? { meter: meterReading(world) } : {}),
    audit: world.audit,
    api: {
      execute: async (action: Action) => {
        const r = await applyAction(world, person, action)
        if (!r.ok) reject(world, person.id, action, r.reason ?? 'The action is not possible.')
        const walking = r.walking === true
        // A `use` that keeps the person busy (washing up, loading a machine) ends
        // the wake like walking does; the next wake comes when it is done.
        const busy = !walking && r.ok && person.busyUntil !== undefined && person.busyUntil > world.minute
        return {
          ok: r.ok,
          message: r.ok
            ? (r.heard === false ? `${describeAction(world, person, action)} Nobody heard you.` : describeAction(world, person, action))
            : (r.reason ?? 'The action is not possible.'),
          walking,
          // K1: walking ends the wake; so does a timed `use` that occupies the person.
          endsWake: walking || busy,
        }
      },
      check: async (action: Action) => checkCommit(world, person, action),
      reject: (action: Action, reason: string) => reject(world, person.id, action, reason),
      recordDropped: (tool: string, args: Record<string, unknown>, intent?: string) => {
        log(world, 'dropped', { personId, tool, args, intent })
      },
      resolveObject: (input: string) => resolveObject(world, person, input),
      resolveRoom: (input: string) => resolveRoom(world, input),
      recordInvalid: (reason: string) => {
        log(world, 'invalid_run', { personId, reason })
      },
    },
  }
  log(world, 'wake', { personId, reason })
  let decision: Action | Action[]
  try {
    decision = await controller.decide(ctx)
  } catch (err) {
    const e = err as Error
    if (e?.name === 'BannedWordError') {
      world.paused = true
      world.audit.bannedHits += 1
      log(world, 'audit_hit', { personId, reason: String(e.message ?? e) })
      return
    }
    if (e?.name === 'TokenCapError') {
      world.paused = true
      world.audit.tokenCap = true
      log(world, 'token_cap', { personId, reason: String(e.message ?? e) })
      return
    }
    world.audit.uncommitted += 1
    log(world, 'model_error', { personId, reason: String(e?.message ?? e) })
    await applyAction(world, person, { type: 'do', activity: 'other', minutes: 15, intent: 'model call failed' })
    return
  }
  if (!Array.isArray(decision) && decision.type === 'yield') {
    log(world, 'wake_yielded', { personId, intent: decision.intent })
    return
  }
  const actions = Array.isArray(decision) ? decision : [decision]
  let last: Action | undefined
  let failed = false
  for (const action of actions.slice(0, 8)) {
    const result = await applyAction(world, person, action)
    last = action
    if (!result.ok) {
      reject(world, personId, action, result.reason ?? 'The action is not possible.')
      failed = true
      break
    }
    if (isCommitment(action)) break
    if (person.busyUntil && person.busyUntil > world.minute) break
  }
  // D-97: a commitment the kernel rejects must not leave the person with nothing
  // scheduled.  They wait one minute and are woken with the reason; the action
  // itself is not changed or retried for them.
  if (failed && last && isCommitment(last) && !person.away
    && (!person.busyUntil || person.busyUntil <= world.minute) && (!person.activityUntil || person.activityUntil <= world.minute)) {
    const reason = world.events.at(-1)?.payload?.reason
    person.lastArrivalResult = `✗ ${actionSummary(last)}: ${String(reason ?? 'not possible')}`
    await applyAction(world, person, { type: 'do', activity: 'other', minutes: 1, intent: 'after a rejected action' })
  }
  if (last && !failed && !isCommitment(last)) {
    // 02 §6.4: no commitment within the call budget -> auto do(other, 15).
    if (actions.length >= 8) {
      world.audit.uncommitted += 1
      await applyAction(world, person, { type: 'do', activity: 'other', minutes: 15, intent: 'no commitment' })
    } else if (!person.busyUntil || person.busyUntil <= world.minute) {
      enqueueWake(world, person.id, world.minute, 'continuation', PRIORITY.wake)
    }
  }
}

const ACTIVITY_CODES = new Set([
  'sleep', 'personal_care', 'eat', 'cook', 'kitchen_cleanup', 'laundry',
  'cleaning', 'exercise_or_hobby', 'watch_tv', 'screen_leisure', 'read_or_rest',
  'socialise_at_home', 'childcare', 'work_or_study_at_home', 'out', 'other',
])

function planStepSummary(step: import('./types').PlanStep): string {
  if (step.tool === 'go_to') return `go_to(${step.room})`
  if (step.tool === 'use') return `use(${step.id}, ${step.action})`
  if (step.tool === 'do') return `do(${step.activity})`
  if (step.tool === 'say') return 'say'
  if (step.tool === 'write_board') return 'write_board'
  return 'go_out'
}

/** D-83: at most 20 pending lines per person between wakes. */
function pushSpeech(person: PersonState, line: string): void {
  person.speech = person.speech ?? []
  person.speech.push(line)
  if (person.speech.length > 20) person.speech = person.speech.slice(-20)
}

function planStepPhrase(world: KernelWorld, step: import('./types').PlanStep): string {
  if (step.tool === 'go_to') {
    const room = resolveRoom(world, step.room)
    return `went to the ${roomById(world.config.rooms, room.id ?? step.room)?.name ?? step.room}`
  }
  if (step.tool === 'use') {
    const obj = world.objects.find((o) => o.id === step.id)
    const name = obj ? objectName(obj).toLowerCase() : step.id
    const past: Record<string, string> = {
      on: 'turned on', off: 'turned off', open: 'opened', close: 'closed', start: 'started',
      stop: 'stopped', sit: 'sat on', lie: 'lay on', write: 'wrote on', read: 'read',
    }
    return past[step.action] ? `${past[step.action]} the ${name}` : `used the ${name} (${step.action})`
  }
  if (step.tool === 'do') return `${step.activity}`
  if (step.tool === 'say') return `spoke to ${step.to === 'all' ? 'everyone' : step.to}`
  if (step.tool === 'write_board') return 'wrote on the notice board'
  return 'went out'
}

/** D-92: a plan step that fails when it runs cancels the plan and wakes the person. */
function rejectStep(world: KernelWorld, person: PersonState, step: import('./types').PlanStep, reason: string): void {
  cancelPlan(world, person, 'step_rejected', `✗ ${planStepSummary(step)}\n  ${reason}`)
  enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
}

/** D-92: note who is in the room a plan's go_to step just reached. */
function noteSeen(world: KernelWorld, person: PersonState, index: number): void {
  if (!person.plan) return
  const here = world.people.filter((p) => p.id !== person.id && !p.away && p.roomId === person.roomId).map((p) => p.name)
  person.plan.seen = { ...(person.plan.seen ?? {}), [index]: here }
}

/** D-84: one line for the wake after a plan has run to the end. */
function planStepsDone(world: KernelWorld, plan: NonNullable<PersonState['plan']>, upTo: number): string {
  return plan.steps.slice(0, upTo).map((step, i) => {
    const phrase = planStepPhrase(world, step)
    const seen = step.tool === 'go_to' ? plan.seen?.[i] : undefined
    if (!seen) return phrase
    return seen.length ? `${phrase} (${seen.join(' and ')} ${seen.length === 1 ? 'was' : 'were'} there)` : `${phrase} (no one there)`
  }).join(', ')
}

function planFinishedText(world: KernelWorld, person: PersonState, plan: NonNullable<PersonState['plan']>): string {
  const what = plan.intent ? ` (${plan.intent})` : ''
  return `finished your plan${what}: ${planStepsDone(world, plan, plan.steps.length)}.`
}

export function planRemaining(person: PersonState): string[] {
  if (!person.plan) return []
  return person.plan.steps.slice(person.plan.index).map(planStepSummary)
}

function planStepAction(step: import('./types').PlanStep, intent: string, minute: number): Action {
  if (step.tool === 'go_to') return { type: 'go_to', room: step.room, intent }
  if (step.tool === 'use') return { type: 'use', id: step.id, action: step.action, params: step.params ?? {}, intent }
  if (step.tool === 'do') {
    return {
      type: 'do', activity: step.activity, minutes: step.minutes,
      until: step.until === undefined ? undefined : minute + step.until,
      objectId: step.objectId, portions: step.portions, room: step.room, intent,
    }
  }
  if (step.tool === 'say') return { type: 'say', to: step.to, text: step.text, shout: step.shout, intent }
  if (step.tool === 'write_board') return { type: 'use', id: 'board', action: 'write', params: { text: step.text }, intent }
  return { type: 'go_out', purpose: step.purpose, return_at: step.return_at, intent }
}

function checkPlan(world: KernelWorld, person: PersonState, action: Extract<Action, { type: 'plan' }>): { ok: boolean; reason?: string } {
  if (action.steps.length < 1 || action.steps.length > 6) {
    return { ok: false, reason: 'A plan needs between 1 and 6 steps.' }
  }
  for (let i = 0; i < action.steps.length; i++) {
    const step = action.steps[i]!
    const last = i === action.steps.length - 1
    if (step.tool === 'go_out') {
      if (!last) return { ok: false, reason: 'go_out can only be the last step of a plan.' }
      const back = parseReturnAt(world.minute, step.return_at)
      if (!back.ok) return { ok: false, reason: back.reason }
    }
    if (step.tool === 'do') {
      if (!ACTIVITY_CODES.has(step.activity)) return { ok: false, reason: `There is no activity called "${step.activity}".` }
      if (step.until !== undefined && (!Number.isSafeInteger(step.until) || step.until < 1)) {
        return { ok: false, reason: 'Use a positive whole number of minutes for until.' }
      }
      if (step.activity === 'sleep' && !last) return { ok: false, reason: 'do(sleep) can only be the last step of a plan.' }
    }
    if (step.tool === 'go_to') {
      const room = resolveRoom(world, step.room)
      if (!room.ok) return { ok: false, reason: room.message }
    }
    if (step.tool === 'use') {
      const obj = resolveObject(world, person, step.id)
      if (!obj.ok) return { ok: false, reason: obj.message }
    }
  }
  return { ok: true }
}

/** D-70: cancel the rest of a plan and, if needed, stop the current walking. */
function cancelPlan(world: KernelWorld, person: PersonState, reason: string, rejected?: string): void {
  if (!person.plan) return
  const remaining = planRemaining(person)
  const doneUpTo = Math.max(0, person.plan.index - (reason === 'step_rejected' ? 1 : 0))
  const done = doneUpTo > 0 ? planStepsDone(world, person.plan, doneUpTo) : ''
  person.planInterrupted = { reason, remaining, done }
  if (rejected) person.lastArrivalResult = rejected
  delete person.plan
  log(world, 'plan_cancelled', { personId: person.id, reason, remaining })
  if (person.busyUntil && person.busyUntil > world.minute) {
    person.busyUntil = undefined
    world.queue.remove((e) => e.payload.personId === person.id
      && (e.type === 'travel_done' || e.type === 'plan_resume'))
  }
}

function stopCurrentActivity(world: KernelWorld, person: PersonState): void {
  person.furnitureId = undefined
  releaseOccupied(world, person)
  if (!person.activity || person.activity === 'walking') return
  const rows = world.activity.filter((a) => a.personId === person.id)
  const open = rows.at(-1)
  if (open && open.end >= 1440) open.end = Math.max(open.start, world.minute)
  person.completedSteps = person.completedSteps ?? []
  // D-80: an interrupted cook never turns ingredients into meals.
  person.pendingCook = undefined
  person.completedSteps.push({
    activity: person.activity, room: person.roomId,
    start: open?.start ?? world.minute, end: world.minute,
  })
  world.queue.remove((e) => e.payload.personId === person.id && e.type === 'action_done')
  person.activity = undefined
  person.activityUntil = undefined
  person.busyUntil = undefined
  person.awake = true
}

/** D-70: execute plan steps in order; walking does not wake the person. */
async function advancePlan(world: KernelWorld, person: PersonState): Promise<void> {
  const plan = person.plan
  if (!plan) return
  let guard = 0
  while (person.plan && guard++ < 20) {
    // D-70/D-97: the 120-minute cap counts all time since the plan started,
    // including timed `use` steps (unloading, washing up), not only do and walking.
    plan.awakeMinutes = Math.max(plan.awakeMinutes, world.minute - plan.startedAt)
    if (plan.index >= plan.steps.length) {
      delete person.plan
      log(world, 'plan_finished', { personId: person.id })
      // D-84: the next wake says what the finished plan did.
      person.lastArrivalResult = planFinishedText(world, person, plan)
      if (!person.busyUntil || person.busyUntil <= world.minute) {
        enqueueWake(world, person.id, world.minute, 'plan_finished', PRIORITY.timer)
      }
      return
    }
    const step = plan.steps[plan.index]!
    const action = planStepAction(step, 'plan step', world.minute)
    if (step.tool === 'do') {
      const targetRoom = step.room ? resolveRoom(world, step.room) : step.objectId ? (() => {
        const found = resolveObject(world, person, step.objectId!)
        if (!found.ok) return found
        const obj = world.objects.find((o) => o.id === found.id)!
        return { ok: true, id: obj.roomId }
      })() : { ok: true, id: person.roomId }
      if (!targetRoom.ok || !targetRoom.id) {
        cancelPlan(world, person, 'step_rejected', `✗ do(${step.activity})\n  ${targetRoom.message ?? 'not possible'}`)
        enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
        return
      }
      if (targetRoom.id !== person.roomId) {
        const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, targetRoom.id)
        if (t === null) {
          cancelPlan(world, person, 'step_rejected', `✗ do(${step.activity})\n  There is no way to that room.`)
          enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
          return
        }
        if (t > 0) {
          plan.index += 1
          plan.awakeMinutes += t
          if (plan.awakeMinutes >= 120) {
            cancelPlan(world, person, 'cap')
            person.busyUntil = undefined
            enqueueWake(world, person.id, world.minute, 'cap', PRIORITY.timer)
            return
          }
          person.busyUntil = world.minute + t
          pushSegment(world, person, 'walking')
          log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
          // D-97: a do step reached by walking gets only what is left of the plan's
          // 120 minutes, like a do step in the same room.
          const stepDo = action as Extract<Action, { type: 'do' }>
          const wanted = stepDo.until !== undefined ? stepDo.until - (world.minute + t) : (stepDo.minutes ?? 15)
          const left = Math.max(1, 120 - plan.awakeMinutes)
          const minutesThen = step.activity === 'sleep' ? wanted : Math.min(wanted, left)
          if (step.activity !== 'sleep') {
            if (wanted > left) { plan.awakeMinutes = 120; plan.remaining = ['cap'] } else plan.awakeMinutes += minutesThen
          }
          world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
            personId: person.id, roomId: targetRoom.id, then: { ...stepDo, minutes: Math.max(1, minutesThen), until: undefined }, planStep: true,
          }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
          return
        }
      }
      const pre = await checkCommit(world, person, action)
      if (!pre.ok) {
        cancelPlan(world, person, 'step_rejected', `✗ do(${step.activity})\n  ${pre.reason}`)
        enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
        return
      }
      const doAction = action as Extract<Action, { type: 'do' }>
      let minutes = doAction.minutes ?? 15
      if (doAction.until !== undefined) minutes = Math.max(1, doAction.until - world.minute)
      if (step.activity === 'sleep') {
        plan.index += 1
        log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
        const slept = await applyAction(world, person, doAction)
        if (!slept.ok) { rejectStep(world, person, step, slept.reason ?? 'not possible'); return }
        return
      }
      const remaining = Math.max(1, 120 - plan.awakeMinutes)
      const capped = Math.min(minutes, remaining)
      if (minutes > remaining) plan.awakeMinutes = 120
      else plan.awakeMinutes += capped
      plan.index += 1
      log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
      const did = await applyAction(world, person, { ...doAction, minutes: capped, until: undefined })
      if (!did.ok) { rejectStep(world, person, step, did.reason ?? 'not possible'); return }
      // D-80: a plan-truncated cook is interrupted, not finished.
      if (minutes > remaining && person.pendingCook) person.pendingCook.truncated = true
      if (minutes > remaining) plan.remaining = ['cap']
      return
    }
    if (step.tool === 'go_to') {
      const room = resolveRoom(world, step.room)
      if (!room.ok || !room.id) {
        cancelPlan(world, person, 'step_rejected', `✗ go_to(${step.room})\n  ${room.message}`)
        enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
        return
      }
      const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, room.id)
      if (t === null) {
        cancelPlan(world, person, 'step_rejected', `✗ go_to(${step.room})\n  There is no way to that room.`)
        enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
        return
      }
      if (t > 0) {
        plan.index += 1
        plan.awakeMinutes += t
        person.busyUntil = world.minute + t
        pushSegment(world, person, 'walking')
        log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
        world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
          personId: person.id, roomId: room.id, planWalk: true,
        }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
        return
      }
      const c = centerOf(world, room.id)
      person.roomId = room.id; person.x = c.x; person.y = c.y
      plan.index += 1
      noteSeen(world, person, plan.index - 1)
      log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
      log(world, 'plan_step_end', { personId: person.id, step: planStepSummary(step), index: plan.index })
      continue
    }
    if (step.tool === 'use') {
      const found = resolveObject(world, person, step.id)
      if (!found.ok || !found.id) {
        cancelPlan(world, person, 'step_rejected', `✗ use(${step.id}, ${step.action})\n  ${found.message}`)
        enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
        return
      }
      const obj = world.objects.find((o) => o.id === found.id)!
      if (obj.roomId !== person.roomId) {
        const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, obj.roomId)
        if (t === null) {
          cancelPlan(world, person, 'step_rejected', `✗ use(${step.id}, ${step.action})\n  There is no way to that room.`)
          enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
          return
        }
        if (t > 0) {
          plan.index += 1
          plan.awakeMinutes += t
          person.busyUntil = world.minute + t
          pushSegment(world, person, 'walking')
          log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
          world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
            personId: person.id, roomId: obj.roomId, then: { ...action, id: obj.id }, planStep: true,
          }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
          return
        }
      }
      plan.index += 1
      log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
      const result = applyUse(world, person, obj, step.action, step.params ?? {})
      if (!result.ok) {
        cancelPlan(world, person, 'step_rejected', `✗ use(${step.id}, ${step.action})\n  ${result.reason}`)
        enqueueWake(world, person.id, world.minute, 'step_rejected', PRIORITY.timer)
        return
      }
      log(world, 'plan_step_end', { personId: person.id, step: planStepSummary(step), index: plan.index })
      if (person.busyUntil && person.busyUntil > world.minute) return
      continue
    }
    if (step.tool === 'say' || step.tool === 'write_board') {
      plan.index += 1
      log(world, 'plan_step_start', { personId: person.id, step: planStepSummary(step), index: plan.index })
      const said = await applyAction(world, person, action)
      if (!said.ok) { rejectStep(world, person, step, said.reason ?? 'not possible'); return }
      log(world, 'plan_step_end', { personId: person.id, step: planStepSummary(step), index: plan.index })
      continue
    }
    // go_out must be last (checked at submission).  Its return time is checked
    // again now: minutes may have passed since the plan was submitted (D-92).
    plan.index += 1
    const left = await applyAction(world, person, action)
    if (!left.ok) { rejectStep(world, person, step, left.reason ?? 'not possible'); return }
    delete person.plan
    log(world, 'plan_finished', { personId: person.id })
    return
  }
  if (person.plan) {
    cancelPlan(world, person, 'plan_guard')
    enqueueWake(world, person.id, world.minute, 'plan_guard', PRIORITY.timer)
  }
}

/** X9: the refusal when a room is too dark to see in and its light is off. */
function darkReason(world: KernelWorld, roomId: string): string | null {
  const light = world.objects.find((o) => o.roomId === roomId && o.type === 'light')
  if (!light || light.state.on) return null
  const clock = clockMinuteOf(world.minute)
  const cloud = world.config.cloudByHour?.[Math.floor(clock / 60)] ?? 50
  if (lightBand(indoorLux(world.config.date, clock, roomId, cloud)) !== 'dark') return null
  const name = roomById(world.config.rooms, roomId)?.name ?? roomId
  return `It is too dark in the ${name} to see what you are doing; the light there is off.`
}

/** X10: whole-home draw now and energy so far by half-hour, by the end-of-day accounting rule. */
export function meterReading(world: KernelWorld): MeterReading {
  const at = (m: number): number => {
    let total = 0
    for (const obj of world.objects) {
      const runs = world.powerRuns.filter((r) => r.objectId === obj.id && r.startedAt <= m && m < r.startedAt + r.durationMin)
      const run = runs[runs.length - 1]
      const w = run ? (run.kind === 'constant' ? (run.constantW ?? 0) : (run.powerW?.[m - run.startedAt] ?? 0)) : standbyW(obj.type)
      total += Math.round(w * 1000) / 1000
    }
    return total
  }
  const whByHalfHour: number[] = []
  for (let m = 0; m < world.minute; m++) {
    const k = Math.floor(m / 30)
    whByHalfHour[k] = (whByHalfHour[k] ?? 0) + at(m) / 60
  }
  return { nowW: Math.round(at(world.minute)), whByHalfHour: whByHalfHour.map((v) => Math.round(v * 10) / 10) }
}

/** Validate a commitment without changing the world (02 §6.5: no patching). */
export function checkCommit(
  world: KernelWorld, person: PersonState, action: Action,
): { ok: boolean; reason?: string } {
  if (action.type === 'plan') return checkPlan(world, person, action)
  if (action.type === 'do') {
    if (!ACTIVITY_CODES.has(action.activity)) {
      return { ok: false, reason: `There is no activity called "${action.activity}".` }
    }
    for (const value of [action.minutes, action.until, action.portions]) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 1)) return { ok: false, reason: 'Duration and portions must be positive whole numbers.' }
    }
    if (action.room && action.objectId) {
      const room = resolveRoom(world, action.room)
      const object = resolveObject(world, person, action.objectId)
      if (!object.ok || !room.ok || world.objects.find(o => o.id === object.id)?.roomId !== room.id) {
        return { ok: false, reason: 'The specified object is not in that room.' }
      }
    }
    if (action.activity === 'out') return { ok:false, reason:'Use go_out with a purpose and a return time to leave home.' }
    let minutes = action.minutes ?? 15
    if (action.until !== undefined) minutes = Math.max(1, action.until - world.minute)
    let targetRoom = person.roomId
    if (action.room) {
      const room = resolveRoom(world, action.room)
      if (!room.ok || !room.id) return { ok: false, reason: room.message }
      targetRoom = room.id
    } else if (action.objectId) {
      const found = resolveObject(world, person, action.objectId)
      if (!found.ok || !found.id) return { ok: false, reason: found.message }
      targetRoom = world.objects.find((o) => o.id === found.id)!.roomId
    }
    const objectChoice = chooseActivityObject(
      world, person, action.activity, targetRoom, action.objectId,
    )
    if (!objectChoice.ok) return { ok: false, reason: objectChoice.reason ?? activityObjectReason(action.activity) }
    const personProblem = activityPersonProblem(world, person, action.activity, targetRoom)
    if (personProblem) return { ok: false, reason: personProblem }
    if (world.options.daylight && SIGHT_ACTIVITIES.has(action.activity)) {
      const dark = darkReason(world, targetRoom)
      if (dark) return { ok: false, reason: dark }
    }
    if (action.activity === 'eat') {
      if (minutes >= 15) {
        if (world.stocks.meals <= 0) return { ok: false, reason: 'There is no cooked food ready.' }
        if (world.stocks.dishesClean < 2) return { ok: false, reason: 'There are no clean dishes.' }
      } else if (world.stocks.ready <= 0) {
        return { ok: false, reason: 'There is no ready food in the fridge.' }
      }
    }
    if (action.activity === 'cook') {
      const portions = action.portions ?? world.people.filter((p) => !p.away).length
      if (world.stocks.ingredients < portions) {
        return { ok: false, reason: 'There are not enough ingredients.' }
      }
    }
    return { ok: true }
  }
  if (action.type === 'go_out') {
    const back = parseReturnAt(world.minute, action.return_at)
    if (!back.ok) return { ok: false, reason: back.reason }
    const door = world.objects.find((o) => o.type === 'front_door')
    if (!door) return { ok: false, reason: 'There is no front door in this house.' }
    if (pathMinutes(world.config.rooms, world.config.doors, person.roomId, door.roomId) === null) {
      return { ok: false, reason: 'There is no way to the front door.' }
    }
    const toddler = world.people.find((p) => p.ruleKind === 'toddler' && !p.away)
    const otherAdult = world.people.find((p) => p.id !== person.id && p.age >= 18 && !p.away)
    if (toddler && person.age >= 18 && !otherAdult) {
      return { ok: false, reason: `Someone needs to stay with ${toddler.name}.` }
    }
    return { ok: true }
  }
  return { ok: true }
}

async function applyAction(
  world: KernelWorld, person: PersonState, action: Action,
): Promise<{ ok: boolean; reason?: string; walking?: boolean; heard?: boolean }> {
  if (action.type === 'yield') return { ok: true }
  log(world, 'action', { action }, {
    personId: person.id, objectId: 'id' in action ? action.id : undefined,
    action: action.type, intent: action.intent, ok: true,
  })
  if (action.type === 'look' || action.type === 'look_at') return { ok: true }
  if (action.type === 'plan') {
    log(world, 'plan_submit', { personId: person.id, steps: action.steps.map(planStepSummary), intent: action.intent })
    person.plan = {
      steps: action.steps, intent: action.intent, index: 0, startedAt: world.minute, awakeMinutes: 0, remaining: [],
    }
    await advancePlan(world, person)
    return { ok: true }
  }
  if (action.type === 'say') {
    const hears = (p: PersonState): boolean => p.id !== person.id && !p.away
      && p.activity !== 'sleep' && !p.suspended && (action.shout === true || p.roomId === person.roomId)
    const at = dayMinuteToClock(world.minute)
    const text = String(action.text ?? '')
    if (action.to === 'all') {
      const hearers = world.people.filter(hears)
      for (const target of hearers) {
        enqueueWake(world, target.id, world.minute, `say:${person.name}`, PRIORITY.wake)
        pushSpeech(target, `${at} ${person.name} said to everyone: "${text}"`)
      }
      pushSpeech(person, `${at} You said to everyone: "${text}"${hearers.length ? '' : ' (nobody heard you)'}`)
      return { ok: true, heard: hearers.length > 0 }
    }
    const targetKey = normalizeName(action.to)
    const target = world.people.find((p) => normalizeName(p.name) === targetKey || normalizeName(p.id) === targetKey)
    const targetName = target?.name ?? action.to
    const heard = target !== undefined && hears(target)
    if (target && heard) {
      enqueueWake(world, target.id, world.minute, `say:${person.name}`, PRIORITY.wake)
      pushSpeech(target, `${at} ${person.name} said to you: "${text}"`)
    }
    // D-83: others in the room overhear what is said to someone else.
    for (const other of world.people.filter(hears)) {
      if (other.id === target?.id) continue
      pushSpeech(other, `${at} ${person.name} said to ${targetName}: "${text}"`)
    }
    pushSpeech(person, `${at} You said to ${targetName}: "${text}"${heard ? '' : ` (${targetName} did not hear you)`}`)
    return { ok: true, heard }
  }
  if (action.type === 'go_to') {
    const resolved = resolveRoom(world, action.room)
    if (!resolved.ok || !resolved.id) return { ok: false, reason: resolved.message }
    const roomId = resolved.id
    if (roomId === 'bathroom') {
      const other = bathroomBusy(world, person)
      if (other) return { ok: false, reason: `The bathroom is occupied (${other.name}). The door is closed.` }
    }
    const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, roomId)
    if (t === null) return { ok: false, reason: 'There is no way to that room.' }
    if (t === 0) {
      const c = centerOf(world, roomId)
      person.roomId = roomId; person.x = c.x; person.y = c.y
      return { ok: true, walking: false }
    }
    person.busyUntil = world.minute + t
    pushSegment(world, person, 'walking')
    world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
      personId: person.id, roomId,
    }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
    return { ok: true, walking: true }
  }
  if (action.type === 'use') {
    const resolved = resolveObject(world, person, action.id)
    if (!resolved.ok || !resolved.id) return { ok: false, reason: resolved.message }
    const obj = world.objects.find((o) => o.id === resolved.id)
    if (!obj) return { ok: false, reason: `There is no object "${action.id}".` }
    if (!sameRoom(world, person, obj)) {
      const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, obj.roomId)
      if (t === null) return { ok: false, reason: 'There is no way to that room.' }
      if (t === 0) {
        const c = centerOf(world, obj.roomId)
        person.roomId = obj.roomId; person.x = c.x; person.y = c.y
        const immediate = applyUse(world, person, obj, action.action, action.params ?? {})
        if (!immediate.ok) return { ok: false, reason: immediate.reason }
        return { ok: true, walking: false }
      }
      person.busyUntil = world.minute + t
      pushSegment(world, person, 'walking')
      world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
        personId: person.id, roomId: obj.roomId, then: { ...action, id: obj.id },
      }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
      return { ok: true, walking: true }
    }
    const result = applyUse(world, person, obj, action.action, action.params ?? {})
    if (!result.ok) return { ok: false, reason: result.reason }
    return { ok: true, walking: false }
  }
  if (action.type === 'do') {
    const pre = checkCommit(world, person, action)
    if (!pre.ok) return { ok: false, reason: pre.reason }
    let targetRoom = person.roomId
    if (action.room) {
      const room = resolveRoom(world, action.room)
      if (!room.ok || !room.id) return { ok: false, reason: room.message }
      targetRoom = room.id
    } else if (action.objectId) {
      const found = resolveObject(world, person, action.objectId)
      if (!found.ok || !found.id) return { ok: false, reason: found.message }
      targetRoom = world.objects.find((o) => o.id === found.id)!.roomId
    }
    if (targetRoom !== person.roomId) {
      const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, targetRoom)
      if (t === null) return { ok: false, reason: 'There is no way to that room.' }
      if (t > 0) {
        person.busyUntil = world.minute + t
        pushSegment(world, person, 'walking')
        // D-97: the walk counts toward the 120 awake minutes before the next wake,
        // so the activity after it gets at most 120 minus the walking time.
        const wanted = action.until !== undefined ? action.until - (world.minute + t) : (action.minutes ?? 15)
        const awakeCap = action.activity === 'sleep' || action.activity === 'out' ? wanted : Math.min(wanted, 120 - t)
        const then = { ...action, minutes: Math.max(1, awakeCap), until: undefined }
        world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
          personId: person.id, roomId: targetRoom, then, crossDo: true,
        }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
        return { ok: true, walking: false }
      }
      const c = centerOf(world, targetRoom)
      person.roomId = targetRoom; person.x = c.x; person.y = c.y
    }
    let minutes = action.minutes ?? 15
    if (action.until !== undefined) minutes = Math.max(1, action.until - world.minute)
    const awakeMinutes = action.activity === 'sleep' || action.activity === 'out'
      ? minutes
      : Math.min(minutes, 120)

    // Validate and bind the activity's furniture before changing stocks.
    const objectChoice = chooseActivityObject(
      world, person, action.activity, targetRoom, action.objectId,
    )
    if (!objectChoice.ok) return { ok: false, reason: objectChoice.reason ?? activityObjectReason(action.activity) }
    const chosen = objectChoice.obj
    if (action.activity === 'cook' && !chosen) return { ok: false, reason: activityObjectReason('cook') }

    if (action.activity === 'eat') {
      if (minutes >= 15) {
        world.stocks.meals -= 1
        takeStock(world, 'dishesClean', 2)
        addStock(world, 'dishesDirty', 2)
        person.hunger = 1
      } else {
        takeStock(world, 'ready', 1)
        person.hunger = Math.max(1, person.hunger - 3)
      }
    }
    if (action.activity === 'personal_care' && world.stocks.clothesClean > 0) {
      takeStock(world, 'clothesClean', 1)
      addStock(world, 'clothesDirty', 1)
    }
    // D-57/K6: cooking still needs the device chosen above.
    if (action.activity === 'cook' && chosen) {
      const portions = action.portions ?? world.people.filter((p) => !p.away).length
      person.pendingCook = {
        deviceId: chosen.id,
        portions: Math.max(0, portions),
        start: world.minute,
        duration: awakeMinutes,
        truncated: awakeMinutes < minutes,
      }
    }
    person.memoryOnCompletion = person.memoryOnCompletion || !!person.plan || targetRoom !== person.roomId
    const requested = action.objectId ? resolveObject(world, person, action.objectId) : undefined
    const requestedObj = requested?.ok && requested.id
      ? world.objects.find((o) => o.id === requested.id)
      : undefined
    const seat = requestedObj && SEATED_FURNITURE.has(requestedObj.type)
      ? requestedObj
      : chosen && SEATED_FURNITURE.has(chosen.type) ? chosen : undefined
    // A read/rest/watching activity on an already occupied chair keeps that
    // seat; getting up for laundry/cleaning releases it.
    const keepSeat = new Set([
      'sleep', 'eat', 'read_or_rest', 'socialise_at_home', 'childcare',
      'watch_tv', 'screen_leisure', 'work_or_study_at_home',
    ])
    if (seat) person.furnitureId = seat.id
    else if (!keepSeat.has(action.activity)) person.furnitureId = undefined
    startActivity(world, person, action.activity, minutes, chosen?.id ?? action.objectId)
    if (chosen && EXCLUSIVE_ACTIVITY_TYPES.has(chosen.type)) chosen.occupiedBy = person.id
    return { ok: true, walking: false }
  }
  if (action.type === 'go_out') {
    const pre = checkCommit(world, person, action)
    if (!pre.ok) return { ok: false, reason: pre.reason }
    const door = world.objects.find((o) => o.type === 'front_door')
    if (!door) return { ok: false, reason: 'There is no front door in this house.' }
    if (person.roomId !== door.roomId) {
      const t = pathMinutes(world.config.rooms, world.config.doors, person.roomId, door.roomId)
      if (t === null) return { ok: false, reason: 'There is no way to the front door.' }
      if (t > 0) {
        person.busyUntil = world.minute + t
        pushSegment(world, person, 'walking')
        world.queue.push(world.minute + t, PRIORITY.timer, 'travel_done', {
          personId: person.id, roomId: door.roomId, then: { ...action },
        }, orderKey(world.config.seed, world.minute + t, person.id, world.queue.size))
        return { ok: true, walking: false }
      }
      const c = centerOf(world, door.roomId)
      person.roomId = door.roomId; person.x = c.x; person.y = c.y
    }
    const back = parseReturnAt(world.minute, action.return_at)
    if (!back.ok) return { ok: false, reason: back.reason }
    releaseOccupied(world, person)
    person.furnitureId = undefined
    person.away = true
    person.awake = false
    person.activity = 'out'
    person.activityUntil = back.minute
    person.busyUntil = undefined
    person.outSince = world.minute
    person.outPurpose = action.purpose
    pushSegment(world, person, 'out')
    world.queue.push(back.minute, PRIORITY.returnHome, 'return_home', {
      personId: person.id, purpose: action.purpose,
    }, orderKey(world.config.seed, back.minute, person.id, world.queue.size))
    return { ok: true, walking: false }
  }
  return { ok: false, reason: 'Unknown action.' }
}

async function processEvent(world: KernelWorld, controller: AgentController): Promise<void> {
  const ev = world.queue.shift()
  if (!ev) return
  world.minute = ev.t
  if (ev.type === 'day_end') {
    world.minute = 1440
    log(world, 'day_end', {})
    closeTimeline(world)
    return
  }
  advanceNeeds(world, ev.t)
  const personId = typeof ev.payload.personId === 'string' ? ev.payload.personId : undefined
  if (ev.type === 'wake' && personId) {
    const person = world.people.find((p) => p.id === personId)
    // D-81: merge every other wake for this person in the same minute.
    const reasons = [String(ev.payload.reason ?? 'wake')]
    const same = world.queue.snapshot().filter((e) =>
      e.type === 'wake' && e.t === world.minute && e.payload.personId === personId)
    if (same.length) {
      world.queue.remove((e) => e.type === 'wake' && e.t === world.minute && e.payload.personId === personId)
      for (const e of same) reasons.push(String(e.payload.reason ?? 'wake'))
    }
    const merged = [...new Set(reasons)]
      .sort((a, b) => Number(b.startsWith('say:')) - Number(a.startsWith('say:')))
      .join('+')
    // D-82: the fourth wake in one minute waits for the next minute.  The
    // merged reasons are kept, so no wake condition is lost.
    if (person && person.wakeMinute === world.minute && (person.wakeCount ?? 0) >= 3) {
      if (world.minute < 1440) {
        // Keep the timeline continuous while the person waits one minute.
        if (!person.plan && !person.activity && !person.busyUntil && !person.away) {
          startActivity(world, person, 'other', 1)
        }
        world.queue.push(world.minute + 1, ev.priority, 'wake', { personId, reason: merged },
          orderKey(world.config.seed, world.minute + 1, personId, world.queue.size))
        log(world, 'wake_deferred', { personId, from: world.minute, reason: merged })
      }
      return
    }
    await wakePerson(world, personId, controller, merged)
  } else if (ev.type === 'rule_step' && personId) {
    const person = world.people.find((p) => p.id === personId)
    if (person) ruleStep(world, person, String(ev.payload.step))
  } else if (ev.type === 'travel_done' && personId) {
    const person = world.people.find((p) => p.id === personId)
    if (!person) return
    const room = String(ev.payload.roomId)
    const occupant = room === 'bathroom' && bathroomBusy(world, person)
    if (occupant) {
      const message = `The bathroom is occupied (${occupant.name}). The door is closed.`
      if (person.plan) cancelPlan(world, person, 'step_rejected', message)
      person.busyUntil = undefined
      pushSegment(world, person, 'awake')
      person.lastArrivalResult = message
      enqueueWake(world, person.id, world.minute, 'arrival_error')
      return
    }
    const c = centerOf(world, room)
    person.roomId = room; person.x = c.x; person.y = c.y; person.busyUntil = undefined
    log(world, 'travel_done', { personId, roomId: room })
    const then = ev.payload.then as Action | undefined
    const planWalk = ev.payload.planWalk === true
    const planStep = ev.payload.planStep === true
    const crossDo = ev.payload.crossDo === true
    if (planWalk) {
      if (person.plan) {
        noteSeen(world, person, person.plan.index - 1)
        await advancePlan(world, person)
      }
      return
    }
    if (then) {
      const r = await applyAction(world, person, then)
      if (!r.ok) {
        if (person.plan) {
          cancelPlan(world, person, 'step_rejected', `✗ ${actionSummary(then)}\n  ${r.reason ?? 'not possible'}`)
          enqueueWake(world, personId, world.minute, 'step_rejected', PRIORITY.timer)
        } else {
          reject(world, personId, then, r.reason ?? 'The action is not possible.')
          person.lastArrivalResult = `✗ ${actionSummary(then)}: ${r.reason ?? 'not possible'}`
          enqueueWake(world, personId, world.minute, 'arrival_error', PRIORITY.wake)
        }
        return
      }
      if (person.plan) {
        // D-80/D-97: a cook cut short by the plan cap is interrupted, not finished.
        if (person.plan.remaining.includes('cap') && person.pendingCook) person.pendingCook.truncated = true
        log(world, 'plan_step_end', { personId, step: actionSummary(then) })
        if (person.busyUntil && person.busyUntil > world.minute) return
        await advancePlan(world, person)
        return
      }
      if (crossDo) {
        person.memoryOnCompletion = true
        return
      }
      person.lastArrivalResult = `✓ ${actionSummary(then)}`
      person.lastArrivalAction = then
    } else {
      person.lastArrivalResult = `You arrived in the ${world.config.rooms.find((x) => x.id === room)?.name ?? room}.`
    }
    if (!person.activity || person.activity === 'walking') pushSegment(world, person, 'awake')
    enqueueWake(world, personId, world.minute, 'arrived', PRIORITY.wake)
  } else if (ev.type === 'device_done') {
    const obj = world.objects.find((o) => o.id === ev.payload.objectId)
    if (obj) {
      log(world, 'device_done', { objectId: obj.id, action: obj.running?.action })
      // Q14: a completed wash leaves the contents clean.
      if ((obj.type === 'dishwasher' || obj.type === 'washer') && obj.running?.action === 'start') obj.state.washed = true
      if (obj.type === 'dryer' && obj.running?.action === 'start') {
        obj.state.dried = true
      }
      delete obj.running
      obj.state.running = false
      obj.state.on = false
      if (obj.type === 'tv') interruptViewers(world, obj)
      interruptCooks(world, obj)
    }
  } else if (ev.type === 'action_done' && personId) {
    const person = world.people.find((p) => p.id === personId)
    if (person) {
      const doneActivity = person.activity
      person.furnitureId = undefined
      releaseOccupied(world, person)
      const doneRoom = person.roomId
      const openRow = [...world.activity].reverse().find((a) => a.personId === person.id && a.end >= 1440)
      const reason = String(ev.payload.reason ?? 'action_finished')
      if (doneActivity === 'watch_tv' && world.minute < 1440) pushSegment(world, person, 'awake')
      if (doneActivity === 'cook') {
        if (reason !== 'cap' && !person.pendingCook?.truncated) finishCook(world, person)
        else person.pendingCook = undefined
      }
      if ((person.memoryOnCompletion || person.plan) && doneActivity && doneActivity !== 'walking') {
        person.completedSteps = person.completedSteps ?? []
        person.completedSteps.push({
          activity: doneActivity, room: doneRoom,
          start: openRow?.start ?? world.minute, end: world.minute,
          objectId: openRow?.objectId,
        })
      }
      person.memoryOnCompletion = false
      person.activity = undefined
      person.activityUntil = undefined
      person.busyUntil = undefined
      if (person.plan) {
        if (person.plan.remaining.includes('cap')) {
          cancelPlan(world, person, 'cap')
          enqueueWake(world, person.id, world.minute, 'cap', PRIORITY.timer)
        } else {
          await advancePlan(world, person)
        }
        return
      }
      if (world.minute < 1440) {
        enqueueWake(world, person.id, world.minute, reason === 'cap' ? 'cap' : 'action_finished', PRIORITY.timer)
      }
    }
  } else if (ev.type === 'return_home' && personId) {
    const person = world.people.find((p) => p.id === personId)
    if (person) {
      releaseOccupied(world, person)
      person.furnitureId = undefined
      person.away = false; person.awake = false; person.activity = undefined
      person.busyUntil = undefined
      person.outSince = undefined; person.outPurpose = undefined
      if (ev.payload.purpose === 'shopping') {
        world.stocks.ingredients += 7 * world.people.length
        world.stocks.ready += 4 * world.people.length
      }
      enqueueWake(world, person.id, world.minute, 'came_home', PRIORITY.returnHome)
    }
  }
}

function livenessProblem(world: KernelWorld): { personId: string; minute: number } | null {
  const future = world.queue.snapshot()
  for (const person of world.people) {
    if (person.away || person.suspended) continue
    const has = future.some((ev) => ev.payload.personId === person.id)
    if (!has) return { personId: person.id, minute: world.minute }
  }
  return null
}

export function checkLiveness(world: KernelWorld): void {
  const problem = livenessProblem(world)
  if (problem) {
    const person = world.people.find((p) => p.id === problem.personId)
    throw new LivenessError(problem.personId, problem.minute,
      `${person?.name ?? problem.personId} has no future wake-up or timer at minute ${problem.minute}.`)
  }
}

export async function runDay(
  config: HouseConfig, controller: AgentController, library = TraceLibrary.empty(),
  options: KernelOptions = {},
): Promise<RunResult> {
  const world = createWorld(config, library, options)
  return runWorld(world, controller)
}

/** Run an already-created world (used by tests and by runDay). */
export async function runWorld(world: KernelWorld, controller: AgentController): Promise<RunResult> {
  let steps = 0
  while (true) {
    if (world.paused) break
    const next = world.queue.peek()
    if (!next) break
    if (next.t > 1440) break
    if (++steps > 200_000) throw new Error(`event loop did not converge (${world.minute})`)
    await processEvent(world, controller)
    if (world.paused || world.minute >= 1440) break
    try {
      checkLiveness(world)
    } catch (err) {
      if (!(err instanceof LivenessError)) throw err
      world.paused = true
      world.audit.livenessViolations = (world.audit.livenessViolations ?? 0) + 1
      log(world, 'liveness_violation', { personId: err.personId, minute: err.minute, message: err.message })
      break
    }
  }
  if (world.paused) {
    for (const segment of world.activity) segment.end = Math.min(segment.end, world.minute)
    log(world, 'run_paused', {})
  } else {
    world.minute = 1440
    closeTimeline(world)
    if (!world.events.some((e) => e.type === 'day_end')) log(world, 'day_end', {})
  }
  const totalPower: TotalPowerRow[] = []
  const power: PowerRow[] = []
  for (let m = 0; m < world.minute; m++) {
    let total = 0
    for (const obj of world.objects) {
      const runs = world.powerRuns.filter((r) => r.objectId === obj.id && r.startedAt <= m && m < r.startedAt + r.durationMin)
      const run = runs[runs.length - 1]
      let w = 0
      if (run) {
        w = run.kind === 'constant' ? (run.constantW ?? 0) : (run.powerW?.[m - run.startedAt] ?? 0)
      } else {
        w = standbyW(obj.type)
      }
      w = Math.round(w * 1000) / 1000
      total += w
      power.push({ minute: m, deviceId: obj.id, deviceClass: FURNITURE[obj.type]?.power?.deviceClass ?? obj.type, w })
    }
    totalPower.push({ minute: m, w: Math.round(total * 1000) / 1000 })
  }
  const configHash = hashString(JSON.stringify(world.config))
  const agentKinds = Object.fromEntries(world.people.map((p) => [p.id, p.kind ?? 'llm'])) as Record<string, 'llm' | 'rule'>
  const manifest: RunManifest = {
    runId: world.runId,
    kernelVersion: KERNEL_VERSION,
    houseId: world.config.houseId,
    date: world.config.date,
    seed: world.config.seed,
    startMinute: world.config.startMinute,
    configHash,
    traceLibraryHash: world.library.hash,
    traceLibraryFullHash: world.library.fullHash,
    frozenHashes: {
      catalog: hashString(JSON.stringify(FURNITURE)),
      powerModel: hashString(KERNEL_VERSION),
    },
    createdAt: `${world.config.date}T04:00:00Z`,
    conditions: 'Ours',
    agentKinds,
  }
  return {
    manifest, events: world.events, activity: world.activity,
    power, totalPower, audit: world.audit,
    powerHash: hashPowerRows(totalPower),
    paused: world.paused,
    tokenCap: world.audit.tokenCap === true,
    people: world.people,
    objects: world.objects,
    stocks: world.stocks,
  }
}

export function stockDescription(world: KernelWorld, key: StockKey): string {
  return binDescription(key, world.stocks[key])
}

export { roomOfPoint, buildGraph }
