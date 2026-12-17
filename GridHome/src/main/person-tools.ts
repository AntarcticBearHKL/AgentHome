import {
  cellNextToObject,
  findObject,
  findPerson,
  findRoom,
  movePerson,
  roomAt,
  runFurniture,
  walkPerson,
} from '../shared/house'
import { getFurnitureDef } from '../shared/catalog'
import type {
  AgentToolInfo,
  HouseObject,
  HouseState,
  ToolResult,
} from '../shared/types'
import type { HouseStore } from './house-store'

export interface PersonToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
  run(
    args: Record<string, unknown>,
    store: HouseStore,
    personId: string,
    simTime: { date: string; minute: number },
  ): ToolResult
}

const objectId = { type: 'string', description: '对象 id' } as const
const int = (description: string) => ({ type: 'integer', description })

function ok(data: Record<string, unknown>): ToolResult {
  return { ok: true, ...data }
}

function fail(error: string, code?: string): ToolResult {
  return { ok: false, error, code }
}

function timeText(date: string, minute: number): string {
  const normalized = ((Math.trunc(minute) % 1440) + 1440) % 1440
  return `${date} ${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(
    normalized % 60,
  ).padStart(2, '0')}`
}

function roomOf(state: HouseState, object: HouseObject) {
  return roomAt(state, object.x, object.y)
}

function furnitureView(object: HouseObject) {
  const def = getFurnitureDef(object.type)
  return {
    id: object.id,
    type: object.type,
    label: def?.label ?? object.type,
    x: object.x,
    y: object.y,
    w: object.w,
    h: object.h,
    state: object.state,
    remainingMinutes: object.remainingMinutes,
    activeAction: object.activeAction,
    actions: def?.actions.map((action) => ({
      id: action.id,
      label: action.label,
      minutes: '可选，传入分钟数表示运行指定时长',
    })),
  }
}

export const PERSON_TOOLS: PersonToolDef[] = [
  {
    name: 'look',
    description:
      '观察自己：当前位置、所在房间、同房间的人、同房间的家具/家电、所有房间及其坐标。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run(_args, store, personId, simTime) {
      const state = store.get()
      const person = findPerson(state, personId)
      if (!person) return fail(`未找到人物: ${personId}`, 'NOT_FOUND')
      const room = roomAt(state, person.x, person.y)
      const furniture = state.objects
        .filter((object) => roomOf(state, object)?.id === room?.id)
        .map(furnitureView)
      const people = state.people
        .filter(
          (other) =>
            other.id !== person.id &&
            roomAt(state, other.x, other.y)?.id === room?.id,
        )
        .map((other) => ({
          id: other.id,
          name: other.name,
          x: other.x,
          y: other.y,
          targetX: other.targetX,
          targetY: other.targetY,
          activity: other.activity ?? 'waiting',
          suspended: Boolean(other.suspended),
        }))
      return ok({
        time: timeText(simTime.date, simTime.minute),
        self: {
          id: person.id,
          name: person.name,
          x: person.x,
          y: person.y,
          targetX: person.targetX,
          targetY: person.targetY,
          activity: person.activity ?? 'waiting',
          suspended: Boolean(person.suspended),
        },
        room: room
          ? { id: room.id, name: room.name, x: room.x, y: room.y, w: room.w, h: room.h }
          : null,
        rooms: state.rooms.map((item) => ({
          id: item.id,
          name: item.name,
          x: item.x,
          y: item.y,
          w: item.w,
          h: item.h,
        })),
        people,
        furniture,
      })
    },
  },
  {
    name: 'look_at',
    description: '查看指定家具/家电的状态、可用动作和剩余运行时间。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const state = store.get()
      const object = findObject(state, String(args.id ?? ''))
      if (!object) return fail(`未找到家具: ${String(args.id ?? '')}`, 'NOT_FOUND')
      return ok({ furniture: furnitureView(object), room: roomOf(state, object) })
    },
  },
  {
    name: 'walk_to',
    description: '立即移动到目标格，不消耗行走时间。',
    parameters: {
      type: 'object',
      properties: {
        x: int('目标列坐标'),
        y: int('目标行坐标'),
      },
      required: ['x', 'y'],
      additionalProperties: false,
    },
    run(args, store, personId) {
      const result = store.mutate((state) =>
        walkPerson(state, personId, args.x, args.y),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ person: result.person })
    },
  },
  {
    name: 'walk_to_room',
    description: '立即移动到指定房间的中心，不消耗行走时间。',
    parameters: {
      type: 'object',
      properties: {
        roomId: { type: 'string', description: '房间 id' },
      },
      required: ['roomId'],
      additionalProperties: false,
    },
    run(args, store, personId) {
      const state = store.get()
      const room = findRoom(state, String(args.roomId ?? ''))
      if (!room) return fail(`未找到房间: ${String(args.roomId ?? '')}`, 'NOT_FOUND')
      const x = room.x + Math.floor(room.w / 2)
      const y = room.y + Math.floor(room.h / 2)
      const result = store.mutate((current) => walkPerson(current, personId, x, y))
      if (!result.ok) return fail(result.error, result.code)
      return ok({ target: { x, y }, room: { id: room.id, name: room.name } })
    },
  },
  {
    name: 'interact',
    description:
      '与家具/家电交互；会先立即闪现到设备旁边，再执行动作。action 是动作 id；minutes 可选，表示让设备运行指定分钟数。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        action: { type: 'string', description: '动作 id；省略时使用第一个动作' },
        minutes: {
          type: 'integer',
          description: '运行分钟数，可选；不传表示立即完成',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store, personId) {
      const state = store.get()
      const person = findPerson(state, personId)
      if (!person) return fail(`未找到人物: ${personId}`, 'NOT_FOUND')
      const object = findObject(state, String(args.id ?? ''))
      if (!object) return fail(`未找到家具: ${String(args.id ?? '')}`, 'NOT_FOUND')
      const nextTo = cellNextToObject(state, object, personId)
      if (!nextTo) return fail('设备旁边没有空位', 'NO_SPACE')
      const def = getFurnitureDef(object.type)
      const action = typeof args.action === 'string' && args.action !== ''
        ? args.action
        : def?.actions[0]?.id
      if (!action) return fail('该家具没有可执行动作', 'UNKNOWN_ACTION')
      const minutes = args.minutes === undefined ? 0 : args.minutes
      const result = store.mutate((current) => {
        const moved = movePerson(current, personId, nextTo.x, nextTo.y)
        if (!moved.ok) return moved
        const interacting = {
          ...moved.state,
          people: moved.state.people.map((item) =>
            item.id === personId
              ? { ...item, activity: 'interacting' as const }
              : item,
          ),
        }
        const interaction = runFurniture(interacting, object.id, action, minutes)
        if (!interaction.ok) return interaction
        return {
          ...interaction,
          person: interaction.state.people.find((item) => item.id === personId),
        }
      })
      if (!result.ok) return fail(result.error, result.code)
      return ok({ furniture: result.object, person: result.person })
    },
  },
]

export const PERSON_TOOL_BY_NAME = new Map(PERSON_TOOLS.map((tool) => [tool.name, tool]))

export function personToolInfo(): AgentToolInfo[] {
  return PERSON_TOOLS.map((tool) => {
    const schema = tool.parameters as {
      properties?: Record<
        string,
        { type?: string; description?: string; enum?: unknown[] }
      >
      required?: string[]
    }
    const required = new Set(schema.required ?? [])
    return {
      name: tool.name,
      description: tool.description,
      parameters: Object.entries(schema.properties ?? {}).map(([name, parameter]) => ({
        name,
        type: String(parameter.type ?? 'string'),
        description: String(parameter.description ?? ''),
        required: required.has(name),
        values: Array.isArray(parameter.enum)
          ? parameter.enum.map((value) => String(value))
          : undefined,
      })),
    }
  })
}

export const PERSON_TOOL_SCHEMAS = PERSON_TOOLS.map((tool) => ({
  type: 'function' as const,
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}))

export function executePersonTool(
  name: string,
  args: Record<string, unknown>,
  store: HouseStore,
  personId: string,
  simTime: { date: string; minute: number },
): ToolResult {
  const tool = PERSON_TOOL_BY_NAME.get(name)
  if (!tool) return fail(`未知工具: ${name}`, 'UNKNOWN_TOOL')
  try {
    return tool.run(args, store, personId, simTime)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), 'TOOL_ERROR')
  }
}
