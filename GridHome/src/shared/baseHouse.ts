import type { FurnitureType, HouseState } from './types'
import { addObject, addPerson, addRoom, createHouse } from './house'
import { ROOM_COLORS } from './catalog'

type LayoutItem = { type: FurnitureType; x: number; y: number }
type RoomSpec = { name: string; x: number; y: number; w: number; h: number; color: string }
type PersonSpec = { name: string; x: number; y: number; color: string }

const item = (type: FurnitureType, x: number, y: number): LayoutItem => ({ type, x, y })

const ROOMS: readonly RoomSpec[] = [
  { name: '卧室 1', x: 0, y: 0, w: 6, h: 6, color: ROOM_COLORS[0]!.value },
  { name: '卧室 2', x: 7, y: 0, w: 6, h: 6, color: ROOM_COLORS[0]!.value },
  { name: '卧室 3', x: 14, y: 0, w: 6, h: 6, color: ROOM_COLORS[0]!.value },
  { name: '卧室 4', x: 21, y: 0, w: 6, h: 6, color: ROOM_COLORS[0]!.value },
  { name: '走廊', x: 0, y: 6, w: 28, h: 2, color: ROOM_COLORS[5]!.value },
  { name: '客厅', x: 0, y: 8, w: 13, h: 9, color: ROOM_COLORS[1]!.value },
  { name: '厨房', x: 14, y: 8, w: 7, h: 9, color: ROOM_COLORS[2]!.value },
  { name: '浴室', x: 21, y: 8, w: 7, h: 9, color: ROOM_COLORS[3]!.value },
]

function furnitureLayout(): LayoutItem[] {
  const layout: LayoutItem[] = []
  for (const base of [0, 7, 14, 21]) {
    layout.push(item('bed', base + 1, 1))
    layout.push(item('chair', base + 4, 3))
    layout.push(item('lamp', base + 1, 4))
  }

  layout.push(item('tv', 2, 9))
  layout.push(item('sofa', 2, 11))
  layout.push(item('table', 6, 11))
  layout.push(item('chair', 6, 9))
  layout.push(item('chair', 8, 12))
  layout.push(item('lamp', 1, 16))
  layout.push(item('plant', 12, 16))

  layout.push(item('fridge', 15, 9))
  layout.push(item('stove', 17, 9))
  layout.push(item('sink', 19, 9))
  layout.push(item('dishwasher', 19, 11))
  layout.push(item('washer', 17, 11))
  layout.push(item('lamp', 20, 16))

  layout.push(item('bath', 22, 10))
  layout.push(item('toilet', 25, 10))
  layout.push(item('sink', 25, 12))
  layout.push(item('lamp', 22, 16))

  return layout
}

const PEOPLE: readonly PersonSpec[] = [
  { name: 'M1', x: 3, y: 4, color: '#b96f3d' },
  { name: 'M2', x: 10, y: 4, color: '#6f8a5c' },
  { name: 'M3', x: 4, y: 14, color: '#7b91a8' },
  { name: 'M4', x: 16, y: 13, color: '#a0806a' },
]

export const BASE_FURNITURE: readonly LayoutItem[] = furnitureLayout()
export const BASE_ROOMS = ROOMS
export const BASE_PEOPLE = PEOPLE

export function createBaseHouse(): HouseState {
  let state = createHouse()
  for (const room of ROOMS) {
    const result = addRoom(state, room)
    if (result.ok) state = result.state
  }
  for (const entry of BASE_FURNITURE) {
    const result = addObject(state, entry.type, entry.x, entry.y)
    if (result.ok) state = result.state
  }
  for (const person of PEOPLE) {
    const result = addPerson(state, person)
    if (result.ok) state = result.state
  }
  return state
}
