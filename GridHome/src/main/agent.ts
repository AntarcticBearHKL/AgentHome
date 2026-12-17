import { randomUUID } from 'node:crypto'
import { findPerson } from '../shared/house'
import type {
  AgentEvent,
  AgentRequest,
  ChatUsage,
  Person,
  PublicSettings,
} from '../shared/types'
import { executePersonTool, PERSON_TOOL_SCHEMAS } from './person-tools'
import type { HouseStore } from './house-store'
import type { SettingsStore } from './settings'
import type { OpenCodeCredentialStore } from './opencode-credentials'

type ToolCall = {
  id: string
  type: 'function'
  function: { name: string; arguments: string }
}

type ModelMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string }

type StreamResult = {
  content: string
  reasoning: string
  toolCalls: Array<{ id: string; name: string; arguments: string }>
  usage?: ChatUsage
  firstTokenMs?: number
  totalMs: number
  finishReason: string
}

const MAX_STEPS = 10
const MAX_TOKENS = 4096
const SESSION_ID = randomUUID()

function nowIso(): string {
  return new Date().toISOString()
}

function systemPrompt(
  person: Person,
  simTime: { date: string; minute: number },
): string {
  const normalized = ((Math.trunc(simTime.minute) % 1440) + 1440) % 1440
  const time = `${simTime.date} ${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(
    normalized % 60,
  ).padStart(2, '0')}`
  return [
    `你是 ${person.name}，住在这个房子里。你只能控制自己，不能添加/删除房间、家具或其他人物。`,
    '房间是彩色矩形，没有墙和门。人物用圆形标记表示；你可以处于等待、行走、互动状态。',
    `当前模拟时间：${time}。每 15 分钟是一个思考单位。`,
    '你必须使用工具行动。观察用 look；查看具体家具用 look_at；移动用 walk_to_room 或 walk_to；交互用 interact。',
    'walk_to 和 walk_to_room 都是立即移动，不消耗行走时间，也不需要等待到达。',
    'interact 会先让你立即闪现到设备旁边，再执行动作；不需要先走到同一房间。',
    'interact 可以传 minutes，让电视/灶台/洗衣机/洗碗机等运行指定分钟数；不传则立即完成。',
    '不要编造家具或房间 id。工具返回错误时读取错误并换方案。回答用中文，简短直接。',
  ].join('\n')
}

function mapUsage(raw: any): ChatUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const input = Number(raw.prompt_tokens ?? raw.input_tokens ?? 0)
  const output = Number(raw.completion_tokens ?? raw.output_tokens ?? 0)
  const total = Number(raw.total_tokens ?? input + output)
  const reasoning = Number(raw.completion_tokens_details?.reasoning_tokens ?? 0)
  const cost = Number(raw.opencode?.list_cost ?? raw.cost ?? 0)
  return {
    inputTokens: Number.isFinite(input) ? input : 0,
    outputTokens: Number.isFinite(output) ? output : 0,
    totalTokens: Number.isFinite(total) ? total : 0,
    reasoningTokens: Number.isFinite(reasoning) && reasoning > 0 ? reasoning : undefined,
    cost: Number.isFinite(cost) && cost > 0 ? cost : undefined,
  }
}

function parseToolArguments(raw: string): Record<string, unknown> {
  const text = raw.trim()
  if (text === '') return {}
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

async function streamModel(
  messages: ModelMessage[],
  settings: PublicSettings,
  apiKey: string,
  tools: typeof PERSON_TOOL_SCHEMAS,
  signal: AbortSignal,
  onEvent: (event: AgentEvent) => void,
  turnId: string,
  step: number,
): Promise<StreamResult> {
  const started = Date.now()
  const body = {
    model: settings.model,
    messages,
    tools,
    tool_choice: 'auto',
    stream: true,
    stream_options: { include_usage: true },
    temperature: 0.4,
    max_tokens: MAX_TOKENS,
    reasoning_effort: settings.reasoningEffort,
  }

  const response = await fetch(`${settings.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
      'x-opencode-session': SESSION_ID,
      'user-agent': 'GridHome/0.1',
    },
    body: JSON.stringify(body),
    signal,
  })

  if (!response.ok) {
    const text = await response.text().catch(() => '')
    throw new Error(`模型请求失败 (${response.status}) ${text.slice(0, 800)}`)
  }
  if (!response.body) throw new Error('模型没有返回流')

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let content = ''
  let reasoning = ''
  let usage: ChatUsage | undefined
  let finishReason = ''
  let firstTokenAt: number | null = null
  const toolAcc = new Map<number, { id: string; name: string; arguments: string }>()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const frames = buffer.split(/\r?\n\r?\n/)
      buffer = frames.pop() ?? ''

      for (const frame of frames) {
        const data = frame
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('\n')
        if (!data || data === '[DONE]') continue

        let json: any
        try {
          json = JSON.parse(data)
        } catch {
          continue
        }

        if (json.usage) usage = mapUsage(json.usage)

        const choice = json.choices?.[0]
        if (!choice) continue
        const delta = choice.delta ?? {}

        const think = delta.reasoning_content ?? delta.reasoning
        if (typeof think === 'string' && think.length > 0) {
          reasoning += think
          if (firstTokenAt === null) firstTokenAt = Date.now()
          onEvent({ type: 'reasoning_delta', turnId, step, text: think })
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          content += delta.content
          if (firstTokenAt === null) firstTokenAt = Date.now()
          onEvent({ type: 'content_delta', turnId, step, text: delta.content })
        }

        if (Array.isArray(delta.tool_calls)) {
          for (const raw of delta.tool_calls) {
            const index = Number(raw?.index ?? 0)
            const slot = toolAcc.get(index) ?? { id: '', name: '', arguments: '' }
            if (typeof raw?.id === 'string' && raw.id) slot.id = raw.id
            if (typeof raw?.function?.name === 'string' && raw.function.name) {
              slot.name = raw.function.name
            }
            if (typeof raw?.function?.arguments === 'string') {
              slot.arguments += raw.function.arguments
            }
            toolAcc.set(index, slot)
          }
        }

        if (typeof choice.finish_reason === 'string') finishReason = choice.finish_reason
      }
    }
  } finally {
    reader.releaseLock()
  }

  const toolCalls = [...toolAcc.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, value]) => ({
      id: value.id || `call_${randomUUID()}`,
      name: value.name,
      arguments: value.arguments,
    }))
    .filter((item) => item.name !== '')

  const totalMs = Date.now() - started
  return {
    content,
    reasoning,
    toolCalls,
    usage,
    firstTokenMs: firstTokenAt === null ? undefined : firstTokenAt - started,
    totalMs,
    finishReason,
  }
}

export async function runAgent(
  request: AgentRequest,
  store: HouseStore,
  settingsStore: SettingsStore,
  credentials: OpenCodeCredentialStore,
  signal: AbortSignal,
  onEvent: (event: AgentEvent) => void,
): Promise<void> {
  const { turnId, prompt } = request
  onEvent({ type: 'turn_start', turnId, at: nowIso() })

  const person = findPerson(store.get(), request.personId)
  if (!person) {
    onEvent({ type: 'error', turnId, message: '未找到人物' })
    return
  }

  const settings = settingsStore.publicSettings()
  const key = credentials.getActiveKey() ?? settingsStore.get().apiKey
  if (!key) {
    onEvent({ type: 'error', turnId, message: '未找到 OpenCode Go 凭据' })
    return
  }

  const history: ModelMessage[] = (request.history ?? [])
    .filter((item) => item.content.trim() !== '')
    .slice(-10)
    .map((item) =>
      item.role === 'user'
        ? { role: 'user', content: item.content.slice(0, 4000) }
        : { role: 'assistant', content: item.content.slice(0, 4000) },
    )

  const messages: ModelMessage[] = [
    { role: 'system', content: systemPrompt(person, request.simTime) },
    ...history,
    { role: 'user', content: prompt },
  ]

  const started = Date.now()
  let lastUsage: ChatUsage | undefined
  let firstTokenMs: number | undefined

  try {
    for (let step = 0; step < MAX_STEPS; step += 1) {
      if (signal.aborted) throw new Error('已取消')
      onEvent({ type: 'step_start', turnId, step })

      const result = await streamModel(
        messages,
        settings,
        key,
        PERSON_TOOL_SCHEMAS,
        signal,
        onEvent,
        turnId,
        step,
      )
      lastUsage = result.usage ?? lastUsage
      if (firstTokenMs === undefined) firstTokenMs = result.firstTokenMs

      if (result.toolCalls.length === 0) {
        onEvent({ type: 'step_end', turnId, step, usage: result.usage })
        const totalMs = Date.now() - started
        onEvent({
          type: 'message_end',
          turnId,
          answer: result.content.trim(),
          usage: lastUsage,
          timing: {
            firstTokenMs,
            totalMs,
            tps:
              lastUsage && totalMs > 0
                ? lastUsage.outputTokens / (totalMs / 1000)
                : undefined,
          },
        })
        return
      }

      messages.push({
        role: 'assistant',
        content: result.content.trim() === '' ? null : result.content,
        tool_calls: result.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: { name: call.name, arguments: call.arguments },
        })),
      })

      for (const call of result.toolCalls) {
        if (signal.aborted) throw new Error('已取消')
        const args = parseToolArguments(call.arguments)
        onEvent({
          type: 'tool_call',
          turnId,
          step,
          callId: call.id,
          name: call.name,
          args,
        })
        const toolStarted = Date.now()
        const toolResult = executePersonTool(
          call.name,
          args,
          store,
          person.id,
          request.simTime,
        )
        const durationMs = Date.now() - toolStarted
        onEvent({
          type: 'tool_result',
          turnId,
          step,
          callId: call.id,
          name: call.name,
          ok: toolResult.ok,
          result: toolResult,
          durationMs,
        })
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: JSON.stringify(toolResult),
        })
      }

      onEvent({ type: 'step_end', turnId, step, usage: result.usage })
    }

    onEvent({
      type: 'error',
      turnId,
      message: `达到最大步数 (${MAX_STEPS})`,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    onEvent({
      type: 'error',
      turnId,
      message: message === 'This operation was aborted' ? '已取消' : message,
    })
  }
}
