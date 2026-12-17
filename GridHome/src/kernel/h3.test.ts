import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from './catalog'
import { runDay } from './sim'
import { TraceLibrary } from './power'
import { LLMController } from '../agents/controller'
import { TokenCapClient } from '../agents/model'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'

class BigUsage implements ModelClient {
  name = 'big'
  calls = 0
  async chat(): Promise<ChatResponse> {
    this.calls += 1
    return {
      content: '', reasoning: '',
      toolCalls: [{ id: `l${this.calls}`, name: 'look', arguments: JSON.stringify({ intent: 'look' }) }],
      usage: { inputTokens: 200_000, outputTokens: 100_000, totalTokens: 300_000 },
    }
  }
}

describe('H3 token cap', () => {
  it('stops the household-day at the seventh 300k call', async () => {
    const c = demoHouse(1)
    c.people = [c.people[0]!]
    c.stocks = stocksFor(1)
    const inner = new BigUsage()
    const capped = new TokenCapClient(inner, 2_000_000)
    const run = await runDay(c, new LLMController(c, capped), TraceLibrary.empty())
    expect(inner.calls).toBe(7)
    expect(run.tokenCap).toBe(true)
    expect(run.paused).toBe(true)
    expect(run.events.some((e) => e.type === 'token_cap')).toBe(true)
  })
})
