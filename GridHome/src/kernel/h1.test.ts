import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

const empty = TraceLibrary.empty()

class SleepFake implements ModelClient {
  name = 'sleep'
  messages: ChatMessage[][] = []
  async chat(messages: ChatMessage[], _tools?: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) {
      return { content: 'Earlier the person rested.', reasoning: '', toolCalls: [] }
    }
    this.messages.push(messages.map((m) => ({ ...m })))
    return {
      content: '', reasoning: '',
      toolCalls: [{ id: `s${this.messages.length}`, name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 30, intent: 'rest' }) }],
    }
  }
}

function home(seed: number) {
  const c = demoHouse(seed)
  c.people = [c.people[0]!, c.people[2]!]
  c.positions = { p1: 'bedroom1', p3: 'bedroom2' }
  c.stocks = stocksFor(2)
  return c
}

function childMessages(fake: SleepFake, from: number): string {
  return fake.messages
    .map((ms, i) => ({ i, text: ms.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n') }))
    .filter((x) => x.text.includes(childName()))
    .map((x) => x.text).join('\n')
}

function childName(): string {
  return ''
}

describe('H1 rule child dinner and bedtime', () => {
  it('eats dinner for 20 minutes at 17:00 when meals exist', async () => {
    const c = home(1)
    c.stocks.meals = 4
    const fake = new SleepFake()
    const run = await runDay(c, new LLMController(c, fake), empty)
    const dinner = run.activity.find((a) => a.personId === 'p3' && a.activity === 'eat' && a.start === 780)!
    expect(dinner.end).toBe(800)
    expect(run.stocks?.meals).toBe(2)
    expect(run.events.some((e) => e.type === 'child_dinner_eaten')).toBe(true)
  })

  it('never eats dinner without meals, sleeps at 21:00 and records child_missed_dinner', async () => {
    const c = home(2)
    c.stocks.meals = 0
    const fake = new SleepFake()
    const run = await runDay(c, new LLMController(c, fake), empty)
    expect(run.activity.some((a) => a.personId === 'p3' && a.activity === 'eat' && a.start >= 780)).toBe(false)
    const late = run.activity.filter((a) => a.personId === 'p3' && a.start >= 1020)
    expect(late.every((a) => a.activity === 'sleep')).toBe(true)
    expect(run.events.some((e) => e.type === 'child_missed_dinner')).toBe(true)
  })

  it('shows the missed dinner to an adult from 17:30 until the child sleeps', async () => {
    const c = home(3)
    c.stocks.meals = 0
    const fake = new SleepFake()
    await runDay(c, new LLMController(c, fake), empty)
    const texts = fake.messages.map((ms) => ms.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n'))
    expect(texts.some((t) => t.includes('Mia has not had dinner yet.'))).toBe(true)
  })

  it('does not show the line when dinner was eaten', async () => {
    const c = home(4)
    c.stocks.meals = 3
    const fake = new SleepFake()
    await runDay(c, new LLMController(c, fake), empty)
    const texts = fake.messages.map((ms) => ms.filter((m) => m.role === 'user').map((m) => String(m.content)).join('\n'))
    expect(texts.some((t) => t.includes('Mia has not had dinner yet.'))).toBe(false)
  })
})
