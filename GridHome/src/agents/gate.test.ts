import { afterEach, describe, expect, it, vi } from 'vitest'
import { CallGate, DeepSeekClient, MODEL_GATE, gateFor } from './model'

describe('D-90 model call gate and retries', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  it('never lets more calls in flight than the limit, and a 429 lowers the limit', async () => {
    const gate = new CallGate(4, 4, 1)
    let inFlight = 0
    let peak = 0
    await Promise.all(Array.from({ length: 20 }, async () => {
      await gate.acquire()
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 2))
      inFlight -= 1
      gate.release('ok')
    }))
    expect(peak).toBeLessThanOrEqual(4)
    await gate.acquire()
    gate.release('rate_limited', 1)
    expect(gate.limit).toBeLessThan(5)
    expect(gate.rateLimited).toBe(1)
  })

  it('retries a rate-limited call instead of failing it', async () => {
    process.env.GRIDHOME_RETRY_BASE_MS = '5'
    let n = 0
    vi.stubGlobal('fetch', async () => {
      n += 1
      if (n <= 3) return new Response('{"error":"rate"}', { status: 429 })
      return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
    })
    const client = new DeepSeekClient({ apiKey: 'test' })
    const r = await client.chat([{ role: 'user', content: 'hi' }], [])
    expect(r.content).toBe('ok')
    expect(n).toBe(4)
    expect(MODEL_GATE.rateLimited).toBeGreaterThanOrEqual(3)
    delete process.env.GRIDHOME_RETRY_BASE_MS
  })

  it('does not retry a plain client error', async () => {
    process.env.GRIDHOME_RETRY_BASE_MS = '5'
    let n = 0
    vi.stubGlobal('fetch', async () => { n += 1; return new Response('bad', { status: 400 }) })
    const client = new DeepSeekClient({ apiKey: 'test' })
    await expect(client.chat([{ role: 'user', content: 'hi' }], [])).rejects.toThrow(/400/)
    expect(n).toBe(1)
    delete process.env.GRIDHOME_RETRY_BASE_MS
  })
})

describe('per-key gates', () => {
  it('gives each key its own gate and reuses it', () => {
    const a = gateFor('key-a-test')
    const b = gateFor('key-b-test')
    expect(a).not.toBe(b)
    expect(gateFor('key-a-test')).toBe(a)
  })
})

describe('key preflight', () => {
  it('drops keys the provider refuses and keeps the rest', async () => {
    const { usableKeys } = await import('../runs/exp')
    const probe = async (k: string) => {
      if (k === 'bad') throw new Error('model request failed (403) {"error":"This API key can\'t call models"}')
      if (k === 'flaky') throw new Error('timeout')
      return { content: 'OK', reasoning: '', toolCalls: [] }
    }
    expect(await usableKeys(['good', 'bad', 'flaky'], probe)).toEqual(['good', 'flaky'])
  })
})
