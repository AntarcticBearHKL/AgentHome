import { describe, expect, it } from 'vitest'
import { demoHouse } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import type { ChatResponse, ModelClient } from '../agents/model'

class Fake implements ModelClient {
  name = 'fake'
  constructor(private readonly q: ChatResponse[]) {}
  async chat(_m: unknown, _t: unknown, key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Summary.', reasoning: '', toolCalls: [] }
    return this.q.shift() ?? { content: '', reasoning: '', toolCalls: [{ id: 'z', name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 1400, intent: 'sleep' }) }] }
  }
}
const t = (name: string, args: Record<string, unknown>, id: string) => ({ id, name, arguments: JSON.stringify(args) })
const reply = (...calls: ChatResponse['toolCalls']): ChatResponse => ({ content: '', reasoning: '', toolCalls: calls })

describe('a timed use ends the wake (x3-REFIT04-summer regression)', () => {
  it('washing one dish then cooking in the same reply never ends the cook early', async () => {
    const c = demoHouse(41)
    c.people = c.people.slice(0, 1)
    c.positions = { p1: 'kitchen' }
    c.stocks.dishesDirty = 3
    const fake = new Fake([
      reply(
        t('use', { id: 'sink', action: 'wash_dishes', params: { n: 1 }, intent: 'wash' }, 'a'),
        t('use', { id: 'hob', action: 'on', params: { level: 'medium' }, intent: 'hob' }, 'b'),
        t('do', { activity: 'cook', minutes: 10, object_id: 'hob', intent: 'cook' }, 'c'),
      ),
      reply(
        t('use', { id: 'hob', action: 'on', params: { level: 'medium' }, intent: 'hob' }, 'd'),
        t('do', { activity: 'cook', minutes: 10, object_id: 'hob', intent: 'cook' }, 'e'),
      ),
    ])
    const run = await runDay(c, new LLMController(c, fake), TraceLibrary.empty())
    const dropped = run.events.filter((e) => e.type === 'dropped')
    expect(dropped.some((e) => String(e.payload.intent).includes('busy'))).toBe(true)
    const done = run.events.filter((e) => e.type === 'cook_done')
    expect(done.length).toBeGreaterThan(0)
    for (const e of done) expect(e.t).toBe(Number(e.payload.start) + Number(e.payload.duration))
  })
})
