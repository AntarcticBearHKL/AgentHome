import {
  FURNITURE,
  PERSON_COLORS,
  ROOM_COLORS,
  getFurnitureDef,
  isFurnitureType,
} from './catalog'
import type {
  FurnitureAction,
  FurnitureDef,
  HouseEvent,
  HouseObject,
  HouseState,
  Person,
  Room,
  ToolResult,
} from './types'

const MAX_EVENTS = 200

export type HouseMutation =
  | { ok: true; state: HouseState; object?: HouseObject; room?: Room; person?: Person }
  | { ok: false; error: string; code?: string }

const now = (): string => new Date().toISOString()
const newId = (): string => crypto.randomUUID()

function touch(state: HouseState, event: Omit<HouseEvent, 'id' | 'at'>): HouseState {
  const next: HouseEvent = { id: newId(), at: now(), ...event }
  return {
    ...state,
    events: [next, ...state.events].slice(0, MAX_EVENTS),
    updatedAt: next.at,
  }
}

export function createHouse(): HouseState {
  return {
    version: 2,
    rooms: [],
    objects: [],
    people: [],
    events: [],
    updatedAt: now(),
  }
}

export function findObject(state: HouseState, id: string): HouseObject | null {
  return state.objects.find((item) => item.id === id) ?? null
}

export function findRoom(state: HouseState, id: string): Room | null {
  return state.rooms.find((item) => item.id === id) ?? null
}

export function findPerson(state: HouseState, id: string): Person | null {
  return state.people.find((item) => item.id === id) ?? null
}

export function roomAt(state: HouseState, x: number, y: number): Room | null {
  return (
    state.rooms.find(
      (room) => x >= room.x && x < room.x + room.w && y >= room.y && y < room.y + room.h,
    ) ?? null
  )
}

function validInt(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) ? value : fallback
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
}

export function placementError(
  state: HouseState,
  x: number,
  y: number,
  w: number,
  h: number,
  ignoreId?: string,
): string | null {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return '坐标必须是整数'
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) return '尺寸无效'
  for (const item of state.objects) {
    if (item.id === ignoreId) continue
    const overlap =
      x < item.x + item.w &&
      x + w > item.x &&
      y < item.y + item.h &&
      y + h > item.y
    if (overlap) return '与现有家具重叠'
  }
  return null
}

export function roomError(
  state: HouseState,
  x: number,
  y: number,
  w: number,
  h: number,
  ignoreId?: string,
): string | null {
  if (!Number.isInteger(x) || !Number.isInteger(y)) return '坐标必须是整数'
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || h < 2) return '房间至少 2×2'
  for (const item of state.rooms) {
    if (item.id === ignoreId) continue
    const overlap =
      x < item.x + item.w &&
      x + w > item.x &&
      y < item.y + item.h &&
      y + h > item.y
    if (overlap) return '与现有房间重叠'
  }
  return null
}

export function addObject(
  state: HouseState,
  type: string,
  x: unknown,
  y: unknown,
): HouseMutation {
  if (!isFurnitureType(type)) return { ok: false, error: `未知家具类型: ${type}`, code: 'UNKNOWN_TYPE' }
  const def = getFurnitureDef(type)
  if (!def) return { ok: false, error: `未知家具类型: ${type}`, code: 'UNKNOWN_TYPE' }
  const px = validInt(x, Number.NaN)
  const py = validInt(y, Number.NaN)
  const error = placementError(state, px, py, def.w, def.h)
  if (error) return { ok: false, error, code: 'PLACEMENT' }

  const object: HouseObject = {
    id: newId(),
    type: def.type,
    x: px,
    y: py,
    w: def.w,
    h: def.h,
    state: { ...def.initial },
    createdAt: now(),
  }
  const next = touch(
    { ...state, objects: [...state.objects, object] },
    { kind: 'add', targetId: object.id, detail: def.type },
  )
  return { ok: true, state: next, object }
}

export function removeObject(state: HouseState, id: string): HouseMutation {
  const object = findObject(state, id)
  if (!object) return { ok: false, error: `未找到家具: ${id}`, code: 'NOT_FOUND' }
  const next = touch(
    { ...state, objects: state.objects.filter((item) => item.id !== id) },
    { kind: 'remove', targetId: id, detail: object.type },
  )
  return { ok: true, state: next }
}

export function moveObject(
  state: HouseState,
  id: string,
  x: unknown,
  y: unknown,
): HouseMutation {
  const object = findObject(state, id)
  if (!object) return { ok: false, error: `未找到家具: ${id}`, code: 'NOT_FOUND' }
  const px = validInt(x, Number.NaN)
  const py = validInt(y, Number.NaN)
  const error = placementError(state, px, py, object.w, object.h, id)
  if (error) return { ok: false, error, code: 'PLACEMENT' }
  const moved: HouseObject = { ...object, x: px, y: py }
  const next = touch(
    {
      ...state,
      objects: state.objects.map((item) => (item.id === id ? moved : item)),
    },
    { kind: 'move', targetId: id, detail: `${px},${py}` },
  )
  return { ok: true, state: next, object: moved }
}

function applyAction(
  object: HouseObject,
  action: FurnitureAction,
): { next: HouseObject; label: string } {
  const state = { ...object.state }
  if (action.kind === 'toggle') {
    state[action.key] = !state[action.key]
  } else if (action.kind === 'set') {
    state[action.key] = action.value ?? true
  } else {
    const current = Number(state[action.key] ?? 0)
    const max = action.max ?? 9999
    state[action.key] = Math.min(max, (Number.isFinite(current) ? current : 0) + 1)
  }
  if (action.inc) {
    const current = Number(state[action.inc] ?? 0)
    state[action.inc] = Math.min(9999, (Number.isFinite(current) ? current : 0) + 1)
  }
  return { next: { ...object, state }, label: action.label }
}

function resolveAction(
  def: FurnitureDef,
  object: HouseObject,
  raw: string,
): FurnitureAction | null {
  const normalized = raw.trim().toLowerCase().replace(/[\s-]+/g, '_')
  const exact = def.actions.find((item) => item.id === normalized)
  if (exact) return exact

  const has = (action: string): boolean => def.actions.some((item) => item.id === action)
  const pick = (action: string): FurnitureAction | null =>
    def.actions.find((item) => item.id === action) ?? null

  if (
    ['open', 'close', 'start', 'stop', 'use', 'water', 'fill', 'drain', 'toggle'].includes(
      normalized,
    ) &&
    has(normalized)
  ) {
    return pick(normalized)
  }

  if (['turn_on', 'switch_on', 'power_on', 'enable', 'on'].includes(normalized) && has('on')) {
    return pick('on')
  }
  if (
    ['turn_off', 'switch_off', 'power_off', 'disable', 'off'].includes(normalized) &&
    has('off')
  ) {
    return pick('off')
  }

  if (['toggle', 'switch', 'sleep', 'wake', 'sit', 'stand'].includes(normalized)) {
    if (has('toggle')) return pick('toggle')
    if (has('on') && has('off')) {
      return object.state.on === true ? pick('off') : pick('on')
    }
  }

  return null
}

export function interactObject(
  state: HouseState,
  id: string,
  actionId: string,
): HouseMutation {
  const object = findObject(state, id)
  if (!object) return { ok: false, error: `未找到家具: ${id}`, code: 'NOT_FOUND' }
  const def = getFurnitureDef(object.type)
  if (!def) return { ok: false, error: `未知家具类型: ${object.type}`, code: 'UNKNOWN_TYPE' }
  const action = resolveAction(def, object, actionId)
  if (!action) {
    return {
      ok: false,
      error: `家具 ${def.label} 不支持动作: ${actionId}；可用动作: ${def.actions
        .map((item) => item.id)
        .join(', ')}`,
      code: 'UNKNOWN_ACTION',
    }
  }
  const result = applyAction(object, action)
  const updated: HouseObject = {
    ...result.next,
    remainingMinutes: undefined,
    activeAction: undefined,
    completionAction: undefined,
  }
  const next = touch(
    {
      ...state,
      objects: state.objects.map((item) => (item.id === id ? updated : item)),
    },
    {
      kind: 'interact',
      targetId: id,
      detail: `${object.type}:${action.id}`,
    },
  )
  return { ok: true, state: next, object: updated }
}

function completionFor(action: FurnitureAction): string | undefined {
  if (action.id === 'on') return 'off'
  if (action.id === 'start') return 'stop'
  if (action.id === 'open') return 'close'
  if (action.id === 'fill') return 'drain'
  if (action.kind === 'toggle') return 'toggle'
  return undefined
}

export function runFurniture(
  state: HouseState,
  id: string,
  actionId: string,
  minutes: unknown,
): HouseMutation {
  const object = findObject(state, id)
  if (!object) return { ok: false, error: `未找到家具: ${id}`, code: 'NOT_FOUND' }
  const def = getFurnitureDef(object.type)
  if (!def) return { ok: false, error: `未知家具类型: ${object.type}`, code: 'UNKNOWN_TYPE' }
  const action = resolveAction(def, object, actionId)
  if (!action) {
    return {
      ok: false,
      error: `家具 ${def.label} 不支持动作: ${actionId}`,
      code: 'UNKNOWN_ACTION',
    }
  }
  const rawMinutes = Number(minutes ?? 0)
  const duration =
    Number.isFinite(rawMinutes) && rawMinutes > 0
      ? Math.min(1440, Math.max(1, Math.round(rawMinutes)))
      : 0
  const result = applyAction(object, action)
  const updated: HouseObject = {
    ...result.next,
    remainingMinutes: duration > 0 ? duration : undefined,
    activeAction: duration > 0 ? action.id : undefined,
    completionAction: duration > 0 ? completionFor(action) : undefined,
  }
  const next = touch(
    {
      ...state,
      objects: state.objects.map((item) => (item.id === id ? updated : item)),
    },
    {
      kind: 'run_furniture',
      targetId: id,
      detail: `${object.type}:${action.id}:${duration}`,
    },
  )
  return { ok: true, state: next, object: updated }
}

export function tickFurniture(state: HouseState, minutes: number): HouseMutation {
  if (!Number.isFinite(minutes) || minutes <= 0) return { ok: true, state }
  let changed = false
  const objects = state.objects.map((object) => {
    if (object.remainingMinutes === undefined) return object
    const remaining = object.remainingMinutes - minutes
    changed = true
    if (remaining > 0) return { ...object, remainingMinutes: remaining }

    let next: HouseObject = {
      ...object,
      remainingMinutes: undefined,
      activeAction: undefined,
      completionAction: undefined,
    }
    const def = getFurnitureDef(object.type)
    const completion = def?.actions.find((action) => action.id === object.completionAction)
    if (completion) next = applyAction(next, completion).next
    return next
  })
  if (!changed) return { ok: true, state }
  const next = touch(
    { ...state, objects },
    { kind: 'tick_appliances', detail: String(minutes) },
  )
  return { ok: true, state: next }
}

export function advanceWorld(state: HouseState, minutes: number): HouseMutation {
  const span = Number.isFinite(minutes) && minutes > 0 ? Math.trunc(minutes) : 15
  let next = state
  const settled = stepPeople(next)
  if (settled.ok) next = settled.state
  const tick = tickFurniture(next, span)
  if (tick.ok) next = tick.state
  return { ok: true, state: next }
}

export function addRoom(
  state: HouseState,
  input: {
    name?: string
    x: unknown
    y: unknown
    w: unknown
    h: unknown
    color?: string
  },
): HouseMutation {
  const x = validInt(input.x, Number.NaN)
  const y = validInt(input.y, Number.NaN)
  const w = validInt(input.w, Number.NaN)
  const h = validInt(input.h, Number.NaN)
  const error = roomError(state, x, y, w, h)
  if (error) return { ok: false, error, code: 'PLACEMENT' }

  const room: Room = {
    id: newId(),
    name:
      typeof input.name === 'string' && input.name.trim() !== ''
        ? input.name.trim()
        : `房间 ${state.rooms.length + 1}`,
    x,
    y,
    w,
    h,
    color: isColor(input.color)
      ? input.color
      : ROOM_COLORS[state.rooms.length % ROOM_COLORS.length]!.value,
    createdAt: now(),
  }
  const next = touch(
    { ...state, rooms: [...state.rooms, room] },
    { kind: 'add_room', targetId: room.id, detail: room.name },
  )
  return { ok: true, state: next, room }
}

export function removeRoom(state: HouseState, id: string): HouseMutation {
  const room = findRoom(state, id)
  if (!room) return { ok: false, error: `未找到房间: ${id}`, code: 'NOT_FOUND' }
  const next = touch(
    { ...state, rooms: state.rooms.filter((item) => item.id !== id) },
    { kind: 'remove_room', targetId: id, detail: room.name },
  )
  return { ok: true, state: next }
}

export function updateRoom(
  state: HouseState,
  id: string,
  patch: { name?: string; color?: string },
): HouseMutation {
  const room = findRoom(state, id)
  if (!room) return { ok: false, error: `未找到房间: ${id}`, code: 'NOT_FOUND' }
  const updated: Room = {
    ...room,
    name:
      typeof patch.name === 'string' && patch.name.trim() !== ''
        ? patch.name.trim()
        : room.name,
    color: isColor(patch.color) ? patch.color : room.color,
  }
  const next = touch(
    {
      ...state,
      rooms: state.rooms.map((item) => (item.id === id ? updated : item)),
    },
    { kind: 'update_room', targetId: id, detail: updated.name },
  )
  return { ok: true, state: next, room: updated }
}

export function addPerson(
  state: HouseState,
  input: { name?: string; x: unknown; y: unknown; color?: string },
): HouseMutation {
  const x = validInt(input.x, Number.NaN)
  const y = validInt(input.y, Number.NaN)
  if (!Number.isInteger(x) || !Number.isInteger(y)) {
    return { ok: false, error: '坐标必须是整数', code: 'PLACEMENT' }
  }
  const person: Person = {
    id: newId(),
    name:
      typeof input.name === 'string' && input.name.trim() !== ''
        ? input.name.trim()
        : `M${state.people.length + 1}`,
    x,
    y,
    activity: 'waiting',
    suspended: false,
    color: isColor(input.color)
      ? input.color
      : PERSON_COLORS[state.people.length % PERSON_COLORS.length]!,
    createdAt: now(),
  }
  const next = touch(
    { ...state, people: [...state.people, person] },
    { kind: 'add_person', targetId: person.id, detail: person.name },
  )
  return { ok: true, state: next, person }
}

export function removePerson(state: HouseState, id: string): HouseMutation {
  const person = findPerson(state, id)
  if (!person) return { ok: false, error: `未找到人物: ${id}`, code: 'NOT_FOUND' }
  const next = touch(
    { ...state, people: state.people.filter((item) => item.id !== id) },
    { kind: 'remove_person', targetId: id, detail: person.name },
  )
  return { ok: true, state: next }
}

export function updatePerson(
  state: HouseState,
  id: string,
  patch: { name?: string; color?: string; suspended?: boolean },
): HouseMutation {
  const person = findPerson(state, id)
  if (!person) return { ok: false, error: `未找到人物: ${id}`, code: 'NOT_FOUND' }
  const suspended =
    typeof patch.suspended === 'boolean' ? patch.suspended : person.suspended
  const updated: Person = {
    ...person,
    name:
      typeof patch.name === 'string' && patch.name.trim() !== ''
        ? patch.name.trim()
        : person.name,
    color: isColor(patch.color) ? patch.color : person.color,
    suspended: Boolean(suspended),
    activity: patch.suspended === true ? 'waiting' : person.activity,
    targetX: patch.suspended === true ? undefined : person.targetX,
    targetY: patch.suspended === true ? undefined : person.targetY,
  }
  const next = touch(
    {
      ...state,
      people: state.people.map((item) => (item.id === id ? updated : item)),
    },
    { kind: 'update_person', targetId: id, detail: updated.name },
  )
  return { ok: true, state: next, person: updated }
}

export function settlePerson(state: HouseState, id: string): HouseMutation {
  const person = findPerson(state, id)
  if (!person) return { ok: false, error: `未找到人物: ${id}`, code: 'NOT_FOUND' }
  if ((person.activity ?? 'waiting') === 'waiting') return { ok: true, state }
  const waiting: Person = { ...person, activity: 'waiting' }
  const next = touch(
    {
      ...state,
      people: state.people.map((item) => (item.id === id ? waiting : item)),
    },
    { kind: 'update_person', targetId: id, detail: 'waiting' },
  )
  return { ok: true, state: next, person: waiting }
}

export function movePerson(
  state: HouseState,
  id: string,
  x: unknown,
  y: unknown,
): HouseMutation {
  const person = findPerson(state, id)
  if (!person) return { ok: false, error: `未找到人物: ${id}`, code: 'NOT_FOUND' }
  const px = validInt(x, Number.NaN)
  const py = validInt(y, Number.NaN)
  if (!Number.isInteger(px) || !Number.isInteger(py)) {
    return { ok: false, error: '坐标必须是整数', code: 'PLACEMENT' }
  }
  const moved: Person = {
    ...person,
    x: px,
    y: py,
    targetX: undefined,
    targetY: undefined,
    activity: 'waiting',
  }
  const next = touch(
    {
      ...state,
      people: state.people.map((item) => (item.id === id ? moved : item)),
    },
    { kind: 'move_person', targetId: id, detail: `${px},${py}` },
  )
  return { ok: true, state: next, person: moved }
}

export function walkPerson(
  state: HouseState,
  id: string,
  x: unknown,
  y: unknown,
): HouseMutation {
  const person = findPerson(state, id)
  if (!person) return { ok: false, error: `未找到人物: ${id}`, code: 'NOT_FOUND' }
  const px = validInt(x, Number.NaN)
  const py = validInt(y, Number.NaN)
  if (!Number.isInteger(px) || !Number.isInteger(py)) {
    return { ok: false, error: '坐标必须是整数', code: 'PLACEMENT' }
  }
  const walking: Person = {
    ...person,
    x: px,
    y: py,
    targetX: undefined,
    targetY: undefined,
    activity: 'walking',
  }
  const next = touch(
    {
      ...state,
      people: state.people.map((item) => (item.id === id ? walking : item)),
    },
    { kind: 'walk_person', targetId: id, detail: `${px},${py}` },
  )
  return { ok: true, state: next, person: walking }
}

function isCellInside(cell: { x: number; y: number }, object: HouseObject): boolean {
  return (
    cell.x >= object.x &&
    cell.x < object.x + object.w &&
    cell.y >= object.y &&
    cell.y < object.y + object.h
  )
}

/**
 * Finds a free cell next to an object, preferring cells inside the object's room.
 * Used by person interactions so the person appears beside the device.
 */
export function cellNextToObject(
  state: HouseState,
  object: HouseObject,
  personId?: string,
): { x: number; y: number } | null {
  const room = roomAt(state, object.x, object.y)
  const candidates: Array<{ x: number; y: number }> = []

  for (let radius = 1; radius <= 3; radius += 1) {
    const left = object.x - radius
    const right = object.x + object.w + radius - 1
    const top = object.y - radius
    const bottom = object.y + object.h + radius - 1
    for (let x = left; x <= right; x += 1) {
      candidates.push({ x, y: top })
      candidates.push({ x, y: bottom })
    }
    for (let y = top + 1; y < bottom; y += 1) {
      candidates.push({ x: left, y })
      candidates.push({ x: right, y })
    }
  }

  const free = candidates.filter(
    (cell) =>
      !state.objects.some((item) => isCellInside(cell, item)) &&
      !state.people.some(
        (person) => person.id !== personId && person.x === cell.x && person.y === cell.y,
      ),
  )
  const inRoom = room
    ? free.filter((cell) => roomAt(state, cell.x, cell.y)?.id === room.id)
    : []
  return inRoom[0] ?? free[0] ?? null
}

/** Snaps any legacy walk target into place and returns everyone to waiting. */
export function stepPeople(state: HouseState): HouseMutation {
  let settled = 0
  let changed = false
  const people = state.people.map((person) => {
    const activity = person.activity ?? 'waiting'
    const hasTarget = person.targetX !== undefined || person.targetY !== undefined
    if (!hasTarget && activity === 'waiting') return person
    changed = true
    settled += 1
    return {
      ...person,
      x: person.targetX ?? person.x,
      y: person.targetY ?? person.y,
      targetX: undefined,
      targetY: undefined,
      activity: 'waiting' as const,
    }
  })
  if (!changed) return { ok: true, state }
  const next = touch(
    { ...state, people },
    { kind: 'step_people', detail: String(settled) },
  )
  return { ok: true, state: next }
}

export function clearHouse(state: HouseState): HouseMutation {
  if (state.rooms.length === 0 && state.objects.length === 0 && state.people.length === 0) {
    return { ok: true, state }
  }
  const next = touch(
    { ...state, rooms: [], objects: [], people: [] },
    {
      kind: 'clear',
      detail: `${state.rooms.length}/${state.objects.length}/${state.people.length}`,
    },
  )
  return { ok: true, state: next }
}

export function houseSummary(state: HouseState) {
  return {
    rooms: state.rooms.map((item) => ({
      id: item.id,
      name: item.name,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      color: item.color,
    })),
    objects: state.objects.map((item) => ({
      id: item.id,
      type: item.type,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      state: item.state,
      remainingMinutes: item.remainingMinutes,
      activeAction: item.activeAction,
    })),
    people: state.people.map((item) => ({
      id: item.id,
      name: item.name,
      x: item.x,
      y: item.y,
      targetX: item.targetX,
      targetY: item.targetY,
      activity: item.activity ?? 'waiting',
      suspended: Boolean(item.suspended),
      color: item.color,
    })),
  }
}

/** People that should run an agent turn during the next manual step. */
export function peopleForStep(state: HouseState): Person[] {
  return state.people.filter((person) => !person.suspended)
}

export function catalogSummary() {
  return {
    furniture: FURNITURE.map((def) => ({
      type: def.type,
      label: def.label,
      w: def.w,
      h: def.h,
      actions: def.actions.map((action) => ({ id: action.id, label: action.label })),
    })),
    roomColors: ROOM_COLORS,
    personColors: PERSON_COLORS,
  }
}

export function toToolResult(mutation: HouseMutation): ToolResult {
  if (!mutation.ok) return { ok: false, error: mutation.error, code: mutation.code }
  return { ok: true }
}
