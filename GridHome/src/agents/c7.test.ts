import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from '../kernel/catalog'
import { TraceLibrary } from '../kernel/power'
import { validityOf } from '../kernel/validity'
import { CONDITION_IDS } from './conditions'
import { toolsFor } from './tools'
import { houseDescription } from './perception'
import { systemPrompt } from './prompt'
import { createWorld } from '../kernel/sim'
import { runConditionDay } from './runCondition'
import type { ChatMessage, ChatResponse, ModelClient } from './model'

const empty = TraceLibrary.empty()

class Fake implements ModelClient {
  name = 'fake'
  calls = 0
  async chat(messages: ChatMessage[], _tools: unknown, key?: string): Promise<ChatResponse> {
    this.calls += 1
    if (key?.startsWith('compress:')) return { content: 'Earlier the person rested.', reasoning: '', toolCalls: [] }
    return {
      content: '', reasoning: '',
      toolCalls: [{ id: 'a', name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 120, intent: 'rest' }) }],
    }
  }
}

function config() {
  const c = demoHouse(20241124)
  c.stocks = stocksFor(c.people.length)
  return c
}

describe('C7 condition consistency', () => {
  it('offers plan in every agent condition and keeps the home section identical', () => {
    for (const condition of CONDITION_IDS) {
      if (condition === 'B0') continue
      expect(toolsFor().some((t) => t.function.name === 'plan'), condition).toBe(true)
    }
    const c = config()
    const world = createWorld(c)
    const view = {
      minute: 0, date: c.date, people: world.people, rooms: c.rooms, doors: c.doors,
      objects: c.objects, stocks: c.stocks, bedrooms: c.bedrooms,
    }
    expect(systemPrompt(c, c.people[0]!)).toContain(houseDescription(view, c.people[0]!.id))
  })

  it('all 12 conditions satisfy D-68 or produce their defined output', async () => {
    expect(CONDITION_IDS).toHaveLength(12)
    for (const condition of CONDITION_IDS) {
      const fake = new Fake()
      const run = await runConditionDay(config(), condition, fake, empty)
      expect(run.result, condition).toBeDefined()
      const validity = validityOf(run.result!)
      expect(validity.valid, `${condition}: ${validity.reasons.join('; ')}`).toBe(true)
    }
  }, 120_000)
})
