import { describe, expect, it } from 'vitest'
import { demoHouse, stocksFor } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { LLMController } from './controller'
import { RecordingClient, ReplayClient, sumUsage } from './model'
import type { ChatMessage, ChatResponse, ModelClient } from './model'

class FailOnce implements ModelClient {
  name = 'fail-once'
  calls = 0
  async chat(): Promise<ChatResponse> {
    this.calls += 1
    if (this.calls === 1) throw new Error('HTTP 500 (recorded failure)')
    return {
      content: '', reasoning: '',
      toolCalls: [{ id: 'a', name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 1440, intent: 'rest' }) }],
      allowanceUsd: 0.01, listCostUsd: 0.02,
    }
  }
}

describe('O3 failed model calls', () => {
  it('records the failure, reproduces it on replay and keeps the hash', async () => {
    const c = demoHouse(1)
    c.people = [c.people[0]!]
    c.stocks = stocksFor(1)
    const recording = new RecordingClient(new FailOnce(), 'fake', 0.7)
    const first = await runDay(c, new LLMController(c, recording), TraceLibrary.empty())
    expect(recording.records).toHaveLength(2)
    expect(recording.records[0]!.failed).toBe(true)
    expect(String(recording.records[0]!.error)).toContain('recorded failure')
    const usage = sumUsage(recording.records)
    expect(usage.allowanceUsd).toBeCloseTo(0.01)
    expect(usage.listCostUsd).toBeCloseTo(0.02)

    const replay = await runDay(c, new LLMController(c, new ReplayClient(recording.records)), TraceLibrary.empty())
    expect(replay.powerHash).toBe(first.powerHash)
  })
})
