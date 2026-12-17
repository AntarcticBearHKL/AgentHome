import { describe, expect, it } from 'vitest'
import { createBaseHouse } from '../shared/baseHouse'
import { findObject, findPerson } from '../shared/house'
import type { HouseState } from '../shared/types'
import type { HouseStore } from './house-store'
import { executePersonTool } from './person-tools'

function mockStore(initial: HouseState) {
  let state = initial
  const store = {
    get: () => state,
    mutate: (operation: (current: HouseState) => any) => {
      const result = operation(state)
      if (result.ok) state = result.state
      return result
    },
  } as unknown as HouseStore
  return { store, get: () => state }
}

describe('person tools', () => {
  it('walks instantly and marks the person as walking', () => {
    const harness = mockStore(createBaseHouse())
    const person = harness.get().people.find((item) => item.name === 'M1')!
    const result = executePersonTool(
      'walk_to',
      { x: 10, y: 20 },
      harness.store,
      person.id,
      { date: '2026-01-01', minute: 480 },
    )
    expect(result.ok).toBe(true)
    const moved = findPerson(harness.get(), person.id)!
    expect(moved.x).toBe(10)
    expect(moved.y).toBe(20)
    expect(moved.activity).toBe('walking')
  })

  it('teleports beside a device before interacting', () => {
    const harness = mockStore(createBaseHouse())
    const person = findPerson(harness.get(), harness.get().people[0]!.id)!
    const tv = harness.get().objects.find((item) => item.type === 'tv')!
    expect(movedIntoRoom(person, tv)).toBe(false)

    const result = executePersonTool(
      'interact',
      { id: tv.id, action: 'on' },
      harness.store,
      person.id,
      { date: '2026-01-01', minute: 480 },
    )
    expect(result.ok).toBe(true)
    const moved = findPerson(harness.get(), person.id)!
    const device = findObject(harness.get(), tv.id)!
    expect(moved.activity).toBe('interacting')
    expect(inside(moved, device)).toBe(false)
    const dx = moved.x < device.x ? device.x - moved.x : moved.x > device.x + device.w - 1 ? moved.x - (device.x + device.w - 1) : 0
    const dy = moved.y < device.y ? device.y - moved.y : moved.y > device.y + device.h - 1 ? moved.y - (device.y + device.h - 1) : 0
    expect(Math.max(dx, dy)).toBe(1)
    expect(device.state.on).toBe(true)
  })
})

function inside(
  person: { x: number; y: number },
  object: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    person.x >= object.x &&
    person.x < object.x + object.w &&
    person.y >= object.y &&
    person.y < object.y + object.h
  )
}

function movedIntoRoom(
  person: { x: number; y: number },
  object: { x: number; y: number; w: number; h: number },
): boolean {
  return (
    person.x >= object.x - 1 &&
    person.x <= object.x + object.w &&
    person.y >= object.y - 1 &&
    person.y <= object.y + object.h
  )
}
