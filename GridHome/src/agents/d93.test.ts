import { describe, expect, it } from 'vitest'
import { demoHouse } from '../kernel/catalog'
import { perceptionText } from './perception'

function worldWith(level: string, mealsOnHob = 0) {
  const c = demoHouse(3)
  const hob = c.objects.find((o) => o.type === 'hob')!
  hob.state = { ...hob.state, on: level !== 'off', level }
  return {
    minute: 300, date: c.date,
    people: c.people.map((p) => ({ ...p, roomId: 'kitchen', x: 0, y: 0, awake: true, away: false, hunger: 3, tiredness: 3 })),
    rooms: c.rooms, doors: c.doors, objects: c.objects, stocks: { ...c.stocks, meals: mealsOnHob },
  } as any
}

describe('D-93 appliance state is stated plainly', () => {
  it('a hob that is on says on', () => {
    expect(perceptionText(worldWith('medium'), 'p1')).toContain('hob (on, medium heat)')
    expect(perceptionText(worldWith('medium', 2), 'p1')).toMatch(/hob \(on, medium heat; .* on it\)/)
  })
  it('a hob that is off says off', () => {
    expect(perceptionText(worldWith('off'), 'p1')).toContain('hob (off)')
  })
})
