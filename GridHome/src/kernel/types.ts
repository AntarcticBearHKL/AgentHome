/**
 * Deterministic kernel types (02 §1–§4, §10–§11).
 *
 * Nothing in this folder may import Electron, a model SDK, or src/agents.
 */

export type DeviceClass =
  | 'fridge'
  | 'freezer'
  | 'washer'
  | 'washer_dryer'
  | 'dishwasher'
  | 'kettle'
  | 'microwave'
  | 'toaster'
  | 'tv'
  | 'computer'
  | 'hob'
  | 'oven'
  | 'lighting'
  | 'hair_dryer'
  | 'iron'
  | 'heater'
  | 'other'

export interface Point {
  x: number
  y: number
}

export interface Room {
  id: string
  name: string
  x: number
  y: number
  w: number
  h: number
}

/** A door is a one-cell opening on the shared edge of two rooms. */
export interface Door {
  a: string
  b: string
  x: number
  y: number
}

export interface Persona {
  id: string
  name: string
  age: number
  sex: 'male' | 'female'
  role: 'respondent' | 'spouse' | 'child' | 'other'
  employment: 'full_time' | 'part_time' | 'unemployed' | 'retired' | 'student' | 'not_working'
  usualHours?: number
  workplace?: 'home' | 'away' | 'mixed'
  commuteMinutes?: number
  schedule?: string
  /** D-21: only people aged 12+ are LLM agents; younger children are rules. */
  kind?: 'llm' | 'rule'
  ruleKind?: 'school_child' | 'toddler'
}

export interface PersonState extends Persona {
  roomId: string
  x: number
  y: number
  awake: boolean
  away: boolean
  hunger: number
  tiredness: number
  activity?: string
  activityUntil?: number
  /** Seat, bed or table held until the current activity ends or the person moves. */
  furnitureId?: string
  suspended?: boolean
  /** Minute at which a travel or use action completes. */
  busyUntil?: number
  needsMinute?: number
  /** D-18: a need has already announced that it rose to 8. */
  needHigh?: boolean
  lastArrivalResult?: string
  lastArrivalAction?: Action
  /** D-21: rule children record meals they could not eat. */
  missedMeals?: string[]
  /** K6/D-80: cooking in progress, with the planned start and duration. */
  pendingCook?: {
    deviceId: string
    portions: number
    start: number
    duration: number
    truncated?: boolean
  }
  /** D-70: the remaining short-horizon plan. */
  plan?: {
    steps: PlanStep[]
    /** D-84: the agent's own words for the plan, echoed when it finishes. */
    intent?: string
    /** D-92: who was in the room when a go_to step arrived, by step index. */
    seen?: Record<number, string[]>
    index: number
    startedAt: number
    awakeMinutes: number
    interrupted?: string
    remaining: string[]
  }
  /** D-71: when the person left home and why. */
  outSince?: number
  outPurpose?: string
  /** D-71: number of board notes already seen. */
  boardSeen?: number
  /** D-72/D-70: completed timed steps since the last wake. */
  completedSteps?: Array<{ activity: string; room: string; start: number; end: number; objectId?: string }>
  /** D-70: an injection from an interrupting wake. */
  planInterrupted?: { reason: string; remaining: string[]; done?: string }
  /** D-83: speech this person said or heard since the last wake, oldest first. */
  speech?: string[]
  /** D-76: the rule child has eaten dinner today. */
  dinnerEaten?: boolean
  /** D-81: the last minute this person was woken by someone speaking. */
  lastSayWakeMinute?: number
  /** D-81: the last minute a wake was delivered to this person. */
  lastWakeMinute?: number
  /** D-82 guard: delivered wakes in the current minute, at most three. */
  wakeMinute?: number
  wakeCount?: number
  /** D-72: memory for this activity starts at its actual start. */
  memoryOnCompletion?: boolean
}

export interface StockState {
  dishesClean: number
  dishesDirty: number
  clothesClean: number
  clothesDirty: number
  ingredients: number
  ready: number
  meals: number
  dishwasherLoad: number
  washerLoad: number
  clothesWet?: number
}

export type PowerKind = 'trace' | 'constant' | 'fridge' | 'none'

export interface RunPower {
  kind: PowerKind
  traceId?: string
  powerW?: number[]
  constantW?: number
  startedAt: number
  durationMin: number
  energyWh: number
  action: string
  userId?: string
}

export interface ObjectState {
  id: string
  type: string
  roomId: string
  x: number
  y: number
  w: number
  h: number
  state: Record<string, unknown>
  running?: RunPower
  occupiedBy?: string
}

export interface HouseConfig {
  houseId: string
  date: string
  timezone: string
  seed: number
  startMinute: number
  country?: 'US' | 'UK'
  rooms: Room[]
  doors: Door[]
  objects: ObjectState[]
  people: Persona[]
  stocks: StockState
  /** Optional initial positions; otherwise the first room is used. */
  positions?: Record<string, string>
  /** D-56: each person's bedroom (couples share a room). */
  bedrooms?: Record<string, string>
  /** X9: cloud cover (%) for each local clock hour 0-23 of the date; set only with `daylight`. */
  cloudByHour?: number[]
}

export type PlanStep =
  | { tool: 'go_to'; room: string }
  | { tool: 'use'; id: string; action: string; params?: Record<string, unknown> }
  | { tool: 'do'; activity: string; minutes?: number; until?: number; objectId?: string; portions?: number; room?: string }
  | { tool: 'say'; to: string; text: string; shout?: boolean }
  | { tool: 'write_board'; text: string }
  | { tool: 'go_out'; purpose: string; return_at: string }

export type Action =
  | { type: 'look'; intent: string }
  | { type: 'look_at'; id: string; intent: string }
  | { type: 'go_to'; room: string; intent: string }
  | { type: 'use'; id: string; action: string; params?: Record<string, unknown>; intent: string }
  | { type: 'do'; activity: string; minutes?: number; until?: number; objectId?: string; portions?: number; room?: string; intent: string }
  | { type: 'plan'; steps: PlanStep[]; intent: string }
  | { type: 'say'; to: string; text: string; shout?: boolean; intent: string }
  | { type: 'go_out'; purpose: string; return_at: string; intent: string }
  | { type: 'yield'; intent: string }

export interface Event {
  t: number
  priority: number
  order: number
  seq: number
  type: string
  payload: Record<string, unknown>
}

export interface LoggedEvent extends Event {
  ok?: boolean
  reason?: string
  personId?: string
  objectId?: string
  action?: string
  intent?: string
}

export interface PowerRow {
  minute: number
  deviceId: string
  deviceClass: string
  w: number
}

export interface TotalPowerRow {
  minute: number
  w: number
}

export interface ActivityRow {
  personId: string
  activity: string
  start: number
  end: number
  roomId: string
  objectId?: string
}

export interface Audit {
  bannedHits: number
  rejections: number
  calls: number
  interventions: number
  uncommitted: number
  livenessViolations?: number
  allowanceUsd?: number
  listCostUsd?: number
  tokenCap?: boolean
}

export interface RunManifest {
  runId: string
  kernelVersion: string
  houseId: string
  date: string
  seed: number
  startMinute: number
  configHash: string
  traceLibraryHash: string
  traceLibraryFullHash?: string
  frozenHashes: Record<string, string>
  createdAt: string
  conditions: string
  /** D-21: who is an LLM agent and who is a rule person. */
  agentKinds?: Record<string, 'llm' | 'rule'>
  controller?: {
    model: string
    modelVersion?: string
    temperature: number
    maxCalls: number
    promptHash: string
    toolsHash: string
  }
  frozenFiles?: Record<string, string>
  /** FIX-GOAL-5: git commit of the code that produced this run. */
  commit?: string
}

export interface Trace {
  traceId: string
  deviceClass: DeviceClass | string
  durationMin: number
  energyWh: number
  powerW: number[]
  source: string
}

export interface KernelToolApi {
  execute(action: Action): Promise<{ ok: boolean; message: string; walking?: boolean; endsWake?: boolean }>
  check?(action: Action): Promise<{ ok: boolean; reason?: string }>
  reject?(action: Action, reason: string): void
  recordDropped(tool: string, args: Record<string, unknown>, intent?: string): void
  resolveObject?(input: string): { ok: boolean; id?: string; message?: string }
  resolveRoom?(input: string): { ok: boolean; id?: string; message?: string }
  recordInvalid?(reason: string): void
}

export interface ControllerContext {
  world: WorldView
  personId: string
  minute: number
  perception: string
  arrival?: string
  interrupted?: string
  completedSteps?: Array<{ activity: string; room: string; start: number; end: number; objectId?: string }>
  /** D-83: lines said or heard since the last wake, already in prompt form. */
  speech?: string[]
  /** X10: meter readings for the in-home display; present only with the `meter` option. */
  meter?: MeterReading
  audit: Audit
  api?: KernelToolApi
}

export interface MeterReading {
  /** Whole-home draw now, in W. */
  nowW: number
  /** Energy so far today in each half-hour from 04:00, in Wh. */
  whByHalfHour: number[]
}

export interface WorldView {
  minute: number
  date: string
  people: PersonState[]
  rooms: Room[]
  doors: Door[]
  objects: ObjectState[]
  stocks: StockState
  bedrooms?: Record<string, string>
}

export interface AgentController {
  name: string
  decide(ctx: ControllerContext): Action | Action[] | Promise<Action | Action[]> 
}

export interface KernelOptions {
  /** X9: indoor daylight from sun and cloud; sight activities in a dark room need its light on. */
  daylight?: boolean
  /** X10: the controller context carries the home's meter readings (in-home display). */
  meter?: boolean
}
