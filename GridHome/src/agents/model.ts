import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { OpenCodeCredentialStore } from '../main/opencode-credentials'
import type { ToolDef } from './tools'

export type ChatRole = 'system' | 'user' | 'assistant' | 'tool'

export interface ChatMessage {
  role: ChatRole
  content: string | null
  tool_call_id?: string
  tool_calls?: Array<{ id: string; type: 'function'; function: { name: string; arguments: string } }>
}

export interface ChatToolCall {
  id: string
  name: string
  arguments: string
}

export interface ChatResponse {
  content: string
  reasoning: string
  toolCalls: ChatToolCall[]
  usage?: { inputTokens: number; outputTokens: number; totalTokens: number; reasoningTokens?: number }
  allowanceUsd?: number
  listCostUsd?: number
  raw?: unknown
}

export interface ModelClient {
  readonly name: string
  chat(messages: ChatMessage[], tools: ToolDef[], key?: string): Promise<ChatResponse>
}

export interface RecordedCall {
  key: string
  at: string
  model: string
  temperature: number
  messages: ChatMessage[]
  response: ChatResponse
  durationMs: number
  failed?: boolean
  error?: string
}

/**
 * D-90: one gate per process for in-flight model calls, shared by every
 * household-day running in parallel.  It adapts to the provider's rate limit:
 * a 429 cuts the limit and pauses everyone briefly; a run of successes raises
 * it again.  Wall-clock timing only decides when a call is sent; it never
 * enters the simulation.
 */
export class CallGate {
  limit: number
  private inFlight = 0
  private successes = 0
  private pausedUntil = 0
  private readonly waiters: Array<() => void> = []
  rateLimited = 0

  constructor(start = 8, private readonly max = 48, private readonly min = 1) {
    this.limit = start
  }

  async acquire(): Promise<void> {
    for (;;) {
      const wait = this.pausedUntil - Date.now()
      if (wait > 0) {
        await new Promise((r) => setTimeout(r, wait))
        continue
      }
      if (this.inFlight < this.limit) {
        this.inFlight += 1
        return
      }
      await new Promise<void>((r) => this.waiters.push(r))
    }
  }

  release(outcome: 'ok' | 'rate_limited' | 'error', retryAfterMs = 0): void {
    this.inFlight = Math.max(0, this.inFlight - 1)
    if (outcome === 'rate_limited') {
      this.rateLimited += 1
      this.limit = Math.max(this.min, Math.floor(this.limit * 0.7))
      this.successes = 0
      this.pausedUntil = Math.max(this.pausedUntil, Date.now() + Math.max(Number(process.env.GRIDHOME_RETRY_BASE_MS ?? 2_000), retryAfterMs))
    } else if (outcome === 'ok') {
      this.successes += 1
      if (this.successes >= this.limit * 2 && this.limit < this.max) {
        this.limit += 1
        this.successes = 0
      }
    }
    while (this.waiters.length && this.inFlight < this.limit) this.waiters.shift()!()
    if (this.waiters.length && this.inFlight === 0) this.waiters.shift()!()
  }
}

export const MODEL_GATE = new CallGate(Number(process.env.GRIDHOME_MAX_INFLIGHT ?? 8))

// The provider rate-limits each key on its own, so each key gets its own gate.
// The first key seen uses MODEL_GATE, so single-key runs behave as before.
const KEY_GATES = new Map<string, CallGate>()
export function gateFor(apiKey: string): CallGate {
  let gate = KEY_GATES.get(apiKey)
  if (!gate) {
    gate = KEY_GATES.size === 0 ? MODEL_GATE : new CallGate(Number(process.env.GRIDHOME_MAX_INFLIGHT ?? 8))
    KEY_GATES.set(apiKey, gate)
  }
  return gate
}

class RetryableError extends Error {
  constructor(message: string, readonly retryAfterMs: number, readonly rateLimited: boolean) {
    super(message)
  }
}

export class DeepSeekClient implements ModelClient {
  readonly name = 'deepseek'
  private readonly baseUrl: string
  private readonly model: string
  private readonly temperature: number
  private readonly maxTokens: number
  private readonly timeoutMs: number
  private readonly key?: string
  private readonly sessionId = randomUUID()

  constructor(opts: {
    baseUrl?: string
    model?: string
    temperature?: number
    maxTokens?: number
    apiKey?: string
    timeoutMs?: number
  } = {}) {
    this.baseUrl = (opts.baseUrl ?? process.env.GRIDHOME_BASE_URL ?? 'https://opencode.ai/inference/go/openai/v1').replace(/\/$/, '')
    this.model = opts.model ?? process.env.GRIDHOME_MODEL ?? 'deepseek-v4.1-flash'
    this.temperature = opts.temperature ?? 0.7
    this.maxTokens = opts.maxTokens ?? 4096
    this.timeoutMs = opts.timeoutMs ?? 90_000
    this.key = opts.apiKey
  }

  static resolveKey(): string {
    for (const name of ['GRIDHOME_API_KEY', 'OPENCODE_API_KEY', 'DEEPSEEK_API_KEY']) {
      const value = process.env[name]
      if (value && value.trim()) return value.trim()
    }
    try {
      return new OpenCodeCredentialStore().getActiveKey() ?? ''
    } catch {
      return ''
    }
  }

  get modelName(): string {
    return this.model
  }

  get temperatureValue(): number {
    return this.temperature
  }

  async chat(messages: ChatMessage[], tools: ToolDef[], _callKey?: string): Promise<ChatResponse> {
    const apiKey = this.key ?? DeepSeekClient.resolveKey()
    if (!apiKey) throw new Error('No model API key is available.')
    let lastError: unknown
    // D-90: rate limits, server errors and network failures are retried
    // patiently (up to about ten minutes in total); other client errors fail
    // at once.  Every attempt takes one gate slot and gives it back once.
    const gate = gateFor(apiKey)
    for (let attempt = 0; attempt < 14; attempt++) {
      await gate.acquire()
      let result: ChatResponse
      try {
        result = await this.once(apiKey, messages, tools)
      } catch (err) {
        lastError = err
        const rateLimited = err instanceof RetryableError && err.rateLimited
        const retryAfterMs = err instanceof RetryableError ? err.retryAfterMs : 0
        gate.release(rateLimited ? 'rate_limited' : 'error', retryAfterMs)
        const retryable = err instanceof RetryableError
          || (err instanceof Error && /timeout|aborted|fetch failed|ECONNRESET|ETIMEDOUT|socket|terminated/i.test(`${err.name} ${err.message} ${String((err as any).cause ?? '')}`))
        if (!retryable) throw err
        const unit = Number(process.env.GRIDHOME_RETRY_BASE_MS ?? 2_000)
        const base = Math.min(60_000, unit * 2 ** Math.min(attempt, 5))
        await new Promise((resolve) => setTimeout(resolve, Math.max(retryAfterMs, base) + Math.floor(Math.random() * Math.min(1_000, unit))))
        continue
      }
      gate.release('ok')
      return result
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError))
  }

  private async once(apiKey: string, messages: ChatMessage[], tools: ToolDef[]): Promise<ChatResponse> {
    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${apiKey}`,
        'x-opencode-session': this.sessionId,
        'user-agent': 'GridHome/0.3',
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        tools,
        tool_choice: 'auto',
        temperature: this.temperature,
        max_tokens: this.maxTokens,
        stream: false,
      }),
      signal: AbortSignal.timeout(this.timeoutMs),
    })
    if (!response.ok) {
      const text = await response.text().catch(() => '')
      const header = Number(response.headers.get('retry-after') ?? '')
      const retryAfterMs = Number.isFinite(header) && header > 0 ? header * 1000 : 0
      if (response.status === 429) {
        throw new RetryableError(`model request failed (429) ${text.slice(0, 300)}`, retryAfterMs, true)
      }
      if (response.status >= 500 || response.status === 408) {
        throw new RetryableError(`model request failed (${response.status}) ${text.slice(0, 300)}`, retryAfterMs, false)
      }
      throw new Error(`model request failed (${response.status}) ${text.slice(0, 500)}`)
    }
    const raw = await response.json() as any
    const msg = raw?.choices?.[0]?.message ?? {}
    const toolCalls: ChatToolCall[] = Array.isArray(msg.tool_calls)
      ? msg.tool_calls.map((t: any) => ({
          id: String(t.id ?? ''),
          name: String(t.function?.name ?? ''),
          arguments: String(t.function?.arguments ?? '{}'),
        }))
      : []
    const usageRaw = raw?.usage ?? {}
    const usage = {
      inputTokens: Number(usageRaw.prompt_tokens ?? 0),
      outputTokens: Number(usageRaw.completion_tokens ?? 0),
      totalTokens: Number(usageRaw.total_tokens ?? 0),
      reasoningTokens: Number(usageRaw.completion_tokens_details?.reasoning_tokens ?? 0) || undefined,
    }
    const allowance = Number(usageRaw?.opencode?.allowance ?? raw?.opencode?.allowance ?? usageRaw?.allowance ?? 0)
    const listCost = Number(usageRaw?.opencode?.list_cost ?? raw?.opencode?.list_cost ?? usageRaw?.list_cost ?? 0)
    return {
      content: typeof msg.content === 'string' ? msg.content : '',
      reasoning: typeof msg.reasoning_content === 'string' ? msg.reasoning_content : '',
      toolCalls, usage,
      allowanceUsd: Number.isFinite(allowance) ? allowance : 0,
      listCostUsd: Number.isFinite(listCost) ? listCost : 0,
      raw,
    }
  }
}

export class ReplayClient implements ModelClient {
  readonly name = 'replay'
  private readonly calls: RecordedCall[]
  private cursor = 0

  constructor(calls: RecordedCall[]) {
    this.calls = calls
  }

  async chat(_messages: ChatMessage[], _tools: ToolDef[], key?: string): Promise<ChatResponse> {
    if (key) {
      const hit = this.calls.find((c) => c.key === key)
      if (hit) {
        if (hit.failed) throw new Error(hit.error ?? 'recorded model failure')
        return hit.response
      }
    }
    const next = this.calls[this.cursor++]
    if (!next) throw new Error('Replay has no more recorded model calls.')
    if (next.failed) throw new Error(next.error ?? 'recorded model failure')
    return next.response
  }
}

export class RecordingClient implements ModelClient {
  readonly name: string
  readonly records: RecordedCall[] = []
  constructor(private readonly inner: ModelClient, private readonly model = 'unknown', private readonly temperature = 0.7) {
    this.name = inner.name
  }

  async chat(messages: ChatMessage[], tools: ToolDef[], key?: string): Promise<ChatResponse> {
    const started = Date.now()
    try {
      const response = await this.inner.chat(messages, tools, key)
      this.records.push({
        key: key ?? `call-${this.records.length}`, at: new Date().toISOString(),
        model: this.model, temperature: this.temperature,
        messages: messages.slice(), response, durationMs: Date.now() - started,
      })
      return response
    } catch (err) {
      this.records.push({
        key: key ?? `call-${this.records.length}`, at: new Date().toISOString(),
        model: this.model, temperature: this.temperature,
        messages: messages.slice(),
        response: { content: '', reasoning: '', toolCalls: [] },
        durationMs: Date.now() - started,
        failed: true,
        error: String((err as Error)?.message ?? err),
      })
      throw err
    }
  }
}

export class TokenCapError extends Error {
  constructor(readonly totalTokens: number, readonly cap: number) {
    super(`household-day token cap reached (${totalTokens}/${cap})`)
    this.name = 'TokenCapError'
  }
}

/** D-77: stop a household-day as soon as its accumulated tokens reach the cap. */
export class TokenCapClient implements ModelClient {
  readonly name: string
  total = 0
  constructor(private readonly inner: ModelClient, private readonly cap = 2_000_000) {
    this.name = inner.name
  }

  async chat(messages: ChatMessage[], tools: ToolDef[], key?: string): Promise<ChatResponse> {
    const response = await this.inner.chat(messages, tools, key)
    this.total += (response.usage?.inputTokens ?? 0) + (response.usage?.outputTokens ?? 0)
    if (this.total >= this.cap) throw new TokenCapError(this.total, this.cap)
    return response
  }
}

export function sumUsage(records: RecordedCall[]): { allowanceUsd: number; listCostUsd: number; inputTokens: number; outputTokens: number } {  let allowanceUsd = 0
  let listCostUsd = 0
  let inputTokens = 0
  let outputTokens = 0
  for (const record of records) {
    allowanceUsd += record.response.allowanceUsd ?? 0
    listCostUsd += record.response.listCostUsd ?? 0
    inputTokens += record.response.usage?.inputTokens ?? 0
    outputTokens += record.response.usage?.outputTokens ?? 0
  }
  return { allowanceUsd, listCostUsd, inputTokens, outputTokens }
}

export function readRecordedCalls(file: string): RecordedCall[] {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l) as RecordedCall)
}

export function writeRecordedCalls(file: string, records: RecordedCall[]): void {
  fs.writeFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + (records.length ? '\n' : ''), 'utf8')
}
