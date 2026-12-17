import { describe, expect, it } from 'vitest'
import {
  addObject,
  addPerson,
  addRoom,
  cellNextToObject,
  clearHouse,
  createHouse,
  advanceWorld,
  findPerson,
  interactObject,
  moveObject,
  movePerson,
  peopleForStep,
  runFurniture,
  stepPeople,
  tickFurniture,
  updatePerson,
  updateRoom,
  walkPerson,
} from './house'
import { BASE_FURNITURE, BASE_PEOPLE, BASE_ROOMS, createBaseHouse } from './baseHouse'

describe('infinite house', () => {
  it('adds rooms, furniture and people and rejects overlaps', () => {
    let state = createHouse()
    const room = addRoom(state, { name: '卧室', x: -4, y: -2, w: 6, h: 5 })
    expect(room.ok).toBe(true)
    if (!room.ok) return
    state = room.state

    const overlapRoom = addRoom(state, { x: -3, y: -1, w: 4, h: 4 })
    expect(overlapRoom.ok).toBe(false)

    const bed = addObject(state, 'bed', -3, -1)
    expect(bed.ok).toBe(true)
    if (!bed.ok) return
    state = bed.state

    const overlapBed = addObject(state, 'chair', -3, -1)
    expect(overlapBed.ok).toBe(false)

    const person = addPerson(state, { name: 'M1', x: 0, y: 0 })
    expect(person.ok).toBe(true)
    if (!person.ok) return
    state = person.state
    expect(state.rooms).toHaveLength(1)
    expect(state.objects).toHaveLength(1)
    expect(state.people).toHaveLength(1)

    const moved = moveObject(state, bed.object!.id, 2, 3)
    expect(moved.ok).toBe(true)
    if (moved.ok) expect(moved.object?.x).toBe(2)

    const walked = movePerson(state, person.person!.id, -6, 8)
    expect(walked.ok).toBe(true)
    if (walked.ok) expect(walked.person?.y).toBe(8)
  })

  it('walks a person instantly and resets walking to waiting', () => {
    let state = createHouse()
    const person = addPerson(state, { name: 'Walker', x: 0, y: 0 })
    expect(person.ok).toBe(true)
    if (!person.ok) return
    state = person.state
    expect(state.people[0]?.activity).toBe('waiting')

    const walking = walkPerson(state, person.person!.id, 3, 0)
    expect(walking.ok).toBe(true)
    if (!walking.ok) return
    state = walking.state
    expect(state.people[0]?.x).toBe(3)
    expect(state.people[0]?.targetX).toBeUndefined()
    expect(state.people[0]?.activity).toBe('walking')

    const settled = stepPeople(state)
    expect(settled.ok).toBe(true)
    if (!settled.ok) return
    expect(settled.state.people[0]?.activity).toBe('waiting')
  })

  it('runs an appliance for a duration and completes on ticks', () => {
    let state = createHouse()
    const lamp = addObject(state, 'lamp', 2, 2)
    expect(lamp.ok).toBe(true)
    if (!lamp.ok) return
    state = lamp.state

    const running = runFurniture(state, lamp.object!.id, 'on', 30)
    expect(running.ok).toBe(true)
    if (!running.ok) return
    state = running.state
    expect(state.objects[0]?.state.on).toBe(true)
    expect(state.objects[0]?.remainingMinutes).toBe(30)

    const first = tickFurniture(state, 15)
    expect(first.ok).toBe(true)
    if (!first.ok) return
    state = first.state
    expect(state.objects[0]?.remainingMinutes).toBe(15)

    const second = tickFurniture(state, 15)
    expect(second.ok).toBe(true)
    if (!second.ok) return
    state = second.state
    expect(state.objects[0]?.remainingMinutes).toBeUndefined()
    expect(state.objects[0]?.state.on).toBe(false)
  })

  it('advances the world and returns walking people to waiting', () => {
    let state = createHouse()
    const person = addPerson(state, { name: 'Walker', x: 0, y: 0 })
    expect(person.ok).toBe(true)
    if (!person.ok) return
    state = person.state
    const target = walkPerson(state, person.person!.id, 9, 0)
    expect(target.ok).toBe(true)
    if (!target.ok) return
    const advanced = advanceWorld(target.state, 15)
    expect(advanced.ok).toBe(true)
    if (!advanced.ok) return
    expect(advanced.state.people[0]?.x).toBe(9)
    expect(advanced.state.people[0]?.activity).toBe('waiting')
  })

  it('suspends a person and excludes them from the next step', () => {
    let state = createHouse()
    const first = addPerson(state, { name: 'M1', x: 0, y: 0 })
    expect(first.ok).toBe(true)
    if (!first.ok) return
    state = first.state
    const second = addPerson(state, { name: 'M2', x: 1, y: 0 })
    expect(second.ok).toBe(true)
    if (!second.ok) return
    state = second.state

    const suspended = updatePerson(state, first.person!.id, { suspended: true })
    expect(suspended.ok).toBe(true)
    if (!suspended.ok) return
    expect(findPerson(suspended.state, first.person!.id)?.suspended).toBe(true)
    expect(peopleForStep(suspended.state).map((person) => person.name)).toEqual(['M2'])

    const resumed = updatePerson(suspended.state, first.person!.id, {
      suspended: false,
    })
    expect(resumed.ok).toBe(true)
    if (!resumed.ok) return
    expect(peopleForStep(resumed.state)).toHaveLength(2)
  })

  it('finds a free cell next to a device', () => {
    let state = createHouse()
    const sofa = addObject(state, 'sofa', 2, 2)
    expect(sofa.ok).toBe(true)
    if (!sofa.ok) return
    state = sofa.state
    const cell = cellNextToObject(state, sofa.object!)
    expect(cell).not.toBeNull()
    if (!cell) return
    const inside =
      cell.x >= 2 && cell.x < 5 && cell.y >= 2 && cell.y < 4
    expect(inside).toBe(false)
    const dx = cell.x < 2 ? 2 - cell.x : cell.x > 4 ? cell.x - 4 : 0
    const dy = cell.y < 2 ? 2 - cell.y : cell.y > 3 ? cell.y - 3 : 0
    expect(Math.max(dx, dy)).toBe(1)
  })

  it('interacts with furniture state', () => {
    let state = createHouse()
    const sofa = addObject(state, 'sofa', 2, 2)
    expect(sofa.ok).toBe(true)
    if (!sofa.ok) return
    state = sofa.state
    const toggled = interactObject(state, sofa.object!.id, 'toggle')
    expect(toggled.ok).toBe(true)
    if (!toggled.ok) return
    expect(toggled.object?.state.occupied).toBe(true)
    expect(toggled.state.events[0]?.kind).toBe('interact')
  })

  it('updates rooms and clears everything', () => {
    let state = createHouse()
    const room = addRoom(state, { x: 0, y: 0, w: 4, h: 4 })
    expect(room.ok).toBe(true)
    if (!room.ok) return
    state = room.state
    const renamed = updateRoom(state, room.room!.id, { name: '书房', color: '#e3d9e9' })
    expect(renamed.ok).toBe(true)
    if (!renamed.ok) return
    expect(renamed.room?.name).toBe('书房')
    expect(renamed.room?.color).toBe('#e3d9e9')

    const cleared = clearHouse(renamed.state)
    expect(cleared.ok).toBe(true)
    if (cleared.ok) {
      expect(cleared.state.rooms).toHaveLength(0)
      expect(cleared.state.objects).toHaveLength(0)
      expect(cleared.state.people).toHaveLength(0)
    }
  })

  it('builds the full base share house', () => {
    const state = createBaseHouse()
    expect(state.rooms).toHaveLength(BASE_ROOMS.length)
    expect(state.objects).toHaveLength(BASE_FURNITURE.length)
    expect(state.people).toHaveLength(BASE_PEOPLE.length)
    expect(state.people.map((item) => item.name)).toEqual(['M1', 'M2', 'M3', 'M4'])
    expect(state.rooms.map((item) => item.name)).toContain('客厅')
  })
})
