import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { TraceLibrary } from '../kernel/power'
import type { ChatMessage, ChatResponse, ModelClient } from '../agents/model'
import { runJob } from './exp'
import type { ExpJob } from './experiments'

/** Sleeps all day.  Enough to exercise the package output paths. */
class Sleepy implements ModelClient {
  name = 'sleepy'
  async chat(messages: ChatMessage[], tools: unknown[], key?: string): Promise<ChatResponse> {
    if (key?.startsWith('compress:')) return { content: 'Summary.', reasoning: '', toolCalls: [] }
    if (!tools || (tools as unknown[]).length === 0) {
      const text = String(messages.at(-1)?.content ?? '')
      if (text.includes('JSON array')) return { content: '[{"time":"04:00","tool":"do","args":{"activity":"sleep","minutes":1430},"intent":"sleep"}]', reasoning: '', toolCalls: [] }
      return { content: 'ok', reasoning: '', toolCalls: [] }
    }
    return { content: '', reasoning: '', toolCalls: [{ id: 'a', name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 1430, intent: 'sleep' }) }] }
  }
}

const job = (condition: ExpJob['condition']): ExpJob => ({
  id: `${condition}__LONDON-t__2013-01-15`, exp: 'T10', condition, source: 'LONDON',
  houseId: 'test-1', date: '2013-01-15', seed: 20241124,
})

describe('experiment runner writes a usable package for each kind of condition', () => {
  for (const condition of ['Ours', 'A6', 'I1'] as const) {
    it(condition, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), `gridhome-exp-${condition}-`))
      const s = await runJob(job(condition), dir, TraceLibrary.empty(), 'test', () => new Sleepy())
      expect(s.condition).toBe(condition)
      expect(fs.existsSync(path.join(dir, 'summary.json'))).toBe(true)
      expect(fs.existsSync(path.join(dir, 'activity.jsonl'))).toBe(true)
      expect(fs.existsSync(path.join(dir, 'power_total.jsonl'))).toBe(true)
      expect(fs.existsSync(path.join(dir, 'config.json'))).toBe(true)
      expect(s.replay).toBe(true)
      fs.rmSync(dir, { recursive: true, force: true })
    }, 60_000)
  }
})
