import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from '../kernel/catalog'
import { createWorld } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { applyPersonas } from './personas'
import { houseDescription, perceptionText } from './perception'
import { systemPrompt } from './prompt'
import { assertNoBanned } from './audit'

const empty = TraceLibrary.empty()

function view(world: ReturnType<typeof createWorld>) {
  return {
    minute: world.minute, date: world.config.date, people: world.people,
    rooms: world.config.rooms, doors: world.config.doors,
    objects: world.objects, stocks: world.stocks, bedrooms: world.config.bedrooms,
  }
}

describe('W3 information at wake-up', () => {
  it('puts the whole-home description in the system prompt verbatim', () => {
    const c = applyPersonas(demoHouse(1), 2024)
    const world = createWorld(c, empty)
    const person = c.people[0]!
    const prompt = systemPrompt(c, person)
    expect(prompt).toContain('Your home:')
    expect(prompt).toContain(houseDescription(view(world), person.id))
    expect(() => assertNoBanned(prompt)).not.toThrow()
  })

  it('summarises what can be done in the current room', () => {
    const c = demoHouse(4)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    const world = createWorld(c, empty)
    const text = perceptionText(view(world), 'p1')
    expect(text).toContain('Now possible here:')
    expect(text).toContain('- cook:')
    expect(text).toContain('- eat:')
    expect(text).toContain('- laundry:')
  })

  it('shows who is out, with school for a rule child, and removes it at home', () => {
    const c = demoHouse(2)
    const world = createWorld(c, empty)
    const p2 = world.people.find((p) => p.id === 'p2')!
    p2.away = true
    p2.outSince = 196
    p2.outPurpose = 'work'
    const p3 = world.people.find((p) => p.id === 'p3')!
    p3.away = true
    p3.outSince = 240
    p3.outPurpose = 'school'
    const text = perceptionText(view(world), 'p1')
    expect(text).toContain('Out of the house: Sam (since 07:16), Mia (at school since 08:00).')
    p2.away = false
    p3.away = false
    expect(perceptionText(view(world), 'p1')).not.toContain('Out of the house:')
  })

  it('shows the board in the kitchen and marks only unseen notes as new', () => {
    const c = demoHouse(3)
    c.people = [c.people[0]!]
    c.positions = { p1: 'kitchen' }
    c.stocks = stocksFor(1)
    const world = createWorld(c, empty)
    const board = world.objects.find((o) => o.type === 'board')!
    board.state.notes = ['buy milk', 'call Sam']
    const first = perceptionText(view(world), 'p1')
    expect(first).toContain('buy milk (new)')
    expect(first).toContain('call Sam (new)')
    const second = perceptionText(view(world), 'p1')
    expect(second).toContain('buy milk')
    expect(second).not.toContain('(new)')
    expect(() => assertNoBanned(first)).not.toThrow()
  })
})
