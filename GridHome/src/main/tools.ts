import {
  addObject,
  addPerson,
  addRoom,
  advanceWorld,
  catalogSummary,
  clearHouse,
  findObject,
  findPerson,
  findRoom,
  houseSummary,
  interactObject,
  moveObject,
  movePerson,
  removeObject,
  removePerson,
  removeRoom,
  stepPeople,
  updatePerson,
  updateRoom,
  walkPerson,
} from '../shared/house'
import { FURNITURE } from '../shared/catalog'
import type { ToolResult } from '../shared/types'
import type { HouseStore } from './house-store'

export interface ToolDef {
  name: string
  description: string
  parameters: Record<string, unknown>
  run(args: Record<string, unknown>, store: HouseStore): ToolResult
}

const objectId = { type: 'string', description: '对象 id' } as const
const furnitureType = {
  type: 'string',
  enum: FURNITURE.map((item) => item.type),
} as const
const int = (description: string) => ({ type: 'integer', description })

function ok(data: Record<string, unknown>): ToolResult {
  return { ok: true, ...data }
}

function fail(error: string, code?: string): ToolResult {
  return { ok: false, error, code }
}

export const TOOLS: ToolDef[] = [
  {
    name: 'get_house',
    description: '读取无限网格上的全部房间、家具和人物。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run(_args, store) {
      return ok({ house: houseSummary(store.get()) })
    },
  },
  {
    name: 'list_catalog',
    description: '列出家具类型、尺寸、动作，以及房间/人物可用颜色。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run() {
      return ok(catalogSummary())
    },
  },
  {
    name: 'get_object',
    description: '按 id 读取一件家具。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const id = String(args.id ?? '')
      const object = findObject(store.get(), id)
      return object ? ok({ object }) : fail(`未找到家具: ${id}`, 'NOT_FOUND')
    },
  },
  {
    name: 'get_room',
    description: '按 id 读取一个房间。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const id = String(args.id ?? '')
      const room = findRoom(store.get(), id)
      return room ? ok({ room }) : fail(`未找到房间: ${id}`, 'NOT_FOUND')
    },
  },
  {
    name: 'get_person',
    description: '按 id 读取一个人物。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const id = String(args.id ?? '')
      const person = findPerson(store.get(), id)
      return person ? ok({ person }) : fail(`未找到人物: ${id}`, 'NOT_FOUND')
    },
  },
  {
    name: 'add_room',
    description:
      '在无限网格上添加一个矩形房间。坐标可为负；房间之间不能重叠；宽度和高度至少为 2 格。没有墙和门。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '房间名，可省略' },
        x: int('左上角列坐标'),
        y: int('左上角行坐标'),
        w: int('宽度（格）'),
        h: int('高度（格）'),
        color: { type: 'string', description: '十六进制颜色，可省略' },
      },
      required: ['x', 'y', 'w', 'h'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        addRoom(state, {
          name: typeof args.name === 'string' ? args.name : undefined,
          x: args.x,
          y: args.y,
          w: args.w,
          h: args.h,
          color: typeof args.color === 'string' ? args.color : undefined,
        }),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ room: result.room })
    },
  },
  {
    name: 'remove_room',
    description: '按 id 删除一个房间；房间里的家具和人物保留。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) => removeRoom(state, String(args.id ?? '')))
      if (!result.ok) return fail(result.error, result.code)
      return ok({ removed: String(args.id ?? '') })
    },
  },
  {
    name: 'update_room',
    description: '修改房间名称或颜色。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        name: { type: 'string', description: '新的房间名' },
        color: { type: 'string', description: '新的十六进制颜色' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        updateRoom(state, String(args.id ?? ''), {
          name: typeof args.name === 'string' ? args.name : undefined,
          color: typeof args.color === 'string' ? args.color : undefined,
        }),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ room: result.room })
    },
  },
  {
    name: 'add_furniture',
    description:
      '在任意网格坐标添加一件家具；坐标可为负。家具之间不能重叠。',
    parameters: {
      type: 'object',
      properties: {
        type: furnitureType,
        x: int('左上角列坐标'),
        y: int('左上角行坐标'),
      },
      required: ['type', 'x', 'y'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        addObject(state, String(args.type ?? ''), args.x, args.y),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ object: result.object })
    },
  },
  {
    name: 'remove_furniture',
    description: '按 id 删除一件家具。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) => removeObject(state, String(args.id ?? '')))
      if (!result.ok) return fail(result.error, result.code)
      return ok({ removed: String(args.id ?? '') })
    },
  },
  {
    name: 'move_furniture',
    description: '把家具移动到新的左上角坐标；坐标可为负，不能与其他家具重叠。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        x: int('新的左上角列坐标'),
        y: int('新的左上角行坐标'),
      },
      required: ['id', 'x', 'y'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        moveObject(state, String(args.id ?? ''), args.x, args.y),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ object: result.object })
    },
  },
  {
    name: 'interact_furniture',
    description: '对家具执行一个交互动作，动作 id 来自 list_catalog 或 get_house。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        action: { type: 'string', description: '动作 id' },
      },
      required: ['id', 'action'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        interactObject(state, String(args.id ?? ''), String(args.action ?? '')),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ object: result.object })
    },
  },
  {
    name: 'add_person',
    description: '在任意网格坐标添加一个人物；坐标可为负。',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', description: '人物名，可省略' },
        x: int('列坐标'),
        y: int('行坐标'),
        color: { type: 'string', description: '十六进制颜色，可省略' },
      },
      required: ['x', 'y'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        addPerson(state, {
          name: typeof args.name === 'string' ? args.name : undefined,
          x: args.x,
          y: args.y,
          color: typeof args.color === 'string' ? args.color : undefined,
        }),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ person: result.person })
    },
  },
  {
    name: 'update_person',
    description: '修改人物名称、颜色或挂起状态。挂起后该人物不再参与每步自动思考。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        name: { type: 'string', description: '新的人物名' },
        color: { type: 'string', description: '新的十六进制颜色' },
        suspended: { type: 'boolean', description: 'true 挂起，false 恢复' },
      },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        updatePerson(state, String(args.id ?? ''), {
          name: typeof args.name === 'string' ? args.name : undefined,
          color: typeof args.color === 'string' ? args.color : undefined,
          suspended:
            typeof args.suspended === 'boolean' ? args.suspended : undefined,
        }),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ person: result.person })
    },
  },
  {
    name: 'move_person',
    description: '把人物移动到新的网格坐标。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        x: int('新的列坐标'),
        y: int('新的行坐标'),
      },
      required: ['id', 'x', 'y'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        movePerson(state, String(args.id ?? ''), args.x, args.y),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ person: result.person })
    },
  },
  {
    name: 'walk_person',
    description:
      '立即把人物移动到目标格，不消耗行走时间；随后时间推进不会产生额外移动。',
    parameters: {
      type: 'object',
      properties: {
        id: objectId,
        x: int('目标列坐标'),
        y: int('目标行坐标'),
      },
      required: ['id', 'x', 'y'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) =>
        walkPerson(state, String(args.id ?? ''), args.x, args.y),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ person: result.person })
    },
  },
  {
    name: 'step_people',
    description: '结算人物状态：把行走/互动状态复位为等待，并立即处理遗留目标。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run(_args, store) {
      const result = store.mutate((state) => stepPeople(state))
      if (!result.ok) return fail(result.error, result.code)
      return ok({ stepped: true })
    },
  },
  {
    name: 'advance_world',
    description:
      '推进模拟时间：人物向目标移动若干格，所有运行中的家电倒计时并完成。',
    parameters: {
      type: 'object',
      properties: {
        minutes: { type: 'integer', description: '推进的分钟数，默认 15' },
      },
      additionalProperties: false,
    },
    run(args, store) {
      const minutes = Number(args.minutes ?? 15)
      const result = store.mutate((state) =>
        advanceWorld(state, Number.isFinite(minutes) ? minutes : 15),
      )
      if (!result.ok) return fail(result.error, result.code)
      return ok({ advanced: minutes })
    },
  },
  {
    name: 'remove_person',
    description: '按 id 删除一个人物。',
    parameters: {
      type: 'object',
      properties: { id: objectId },
      required: ['id'],
      additionalProperties: false,
    },
    run(args, store) {
      const result = store.mutate((state) => removePerson(state, String(args.id ?? '')))
      if (!result.ok) return fail(result.error, result.code)
      return ok({ removed: String(args.id ?? '') })
    },
  },
  {
    name: 'clear_house',
    description: '清空所有房间、家具和人物。',
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    run(_args, store) {
      const result = store.mutate((state) => clearHouse(state))
      if (!result.ok) return fail(result.error, result.code)
      return ok({ cleared: true })
    },
  },
  {
    name: 'get_events',
    description: '读取最近的家庭操作事件。',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'integer', description: '最多返回多少条，默认 20' },
      },
      additionalProperties: false,
    },
    run(args, store) {
      const raw = Number(args.limit ?? 20)
      const limit = Number.isFinite(raw) ? Math.max(1, Math.min(100, Math.trunc(raw))) : 20
      return ok({ events: store.get().events.slice(0, limit) })
    },
  },
]

export const TOOL_BY_NAME = new Map(TOOLS.map((tool) => [tool.name, tool]))

export const TOOL_SCHEMAS = TOOLS.map((tool) => ({
  type: 'function' as const,
  function: {
    name: tool.name,
    description: tool.description,
    parameters: tool.parameters,
  },
}))

export function executeTool(
  name: string,
  args: Record<string, unknown>,
  store: HouseStore,
): ToolResult {
  const tool = TOOL_BY_NAME.get(name)
  if (!tool) return fail(`未知工具: ${name}`, 'UNKNOWN_TOOL')
  try {
    return tool.run(args, store)
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error), 'TOOL_ERROR')
  }
}
