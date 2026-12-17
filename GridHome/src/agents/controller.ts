import type { Action, AgentController, ControllerContext, HouseConfig } from '../kernel/types'
import { parseReturnAt } from '../kernel/clockTime'
import { isCommitment } from '../kernel/commitment'
import { assertNoBanned, BannedWordError, findBanned } from './audit'
import { lookAtText, perceptionText, displayNames } from './perception'
import { systemPrompt, userPrompt } from './prompt'
import type { EventId } from './events'
import { clock, MemoryStore } from './memory'
import { compressionMessages, yesterdayMessages } from './memory_prompt'
import { TOOL_DEFS, toolsFor, toAction } from './tools'
import type { ChatMessage, ModelClient } from './model'
import { monitorText } from './conditions'
import { meterDisplayLine, withMeterLines } from './meter'
import { policyDisplayLine, policyNotice, type PolicySpec } from './policy'
import { frictionLines } from './friction'

export interface LLMControllerOptions {
  hawthorne?: boolean
  maxCalls?: number
  monitor?: 'high_low' | 'placebo' | 'very_high'
  monitorDate?: string
  /** T14: external policy notice and rate/reward display. */
  policy?: PolicySpec
  /** 02 §6.6: yesterday summaries by person id (multi-day runs, D-101). */
  yesterday?: Record<string, string>
  /** D-103: external event line for the system prompt (X1–X8). */
  event?: EventId
  /** X9: light from computed indoor daylight. */
  daylight?: boolean
  /** X10: in-home meter display and its system-prompt lines. */
  meter?: boolean
  /** EX5, display-only arm: leave out the sentence that money is tight. */
  noMoneyLine?: boolean
  /** EX13: the notice arrives once, the display is seen only in its room, and attention differs between homes. */
  friction?: boolean
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const v = JSON.parse(raw)
    return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {}
  } catch {
    return {}
  }
}

/**
 * LLM agent runtime (02 §5–§9).  It runs the tool loop inside one wake-up and
 * returns only the final commitment action to the kernel, so the kernel's
 * event clock and power accounting stay authoritative.
 */
export class LLMController implements AgentController {
  name = 'llm'
  readonly memories = new Map<string, MemoryStore>()
  private callIndex = 0
  private readonly noticeSent = new Set<string>()

  constructor(
    private readonly config: HouseConfig,
    private readonly client: ModelClient,
    private readonly options: LLMControllerOptions = {},
  ) {}

  private memory(personId: string): MemoryStore {
    let m = this.memories.get(personId)
    if (!m) {
      m = new MemoryStore()
      const y = this.options.yesterday?.[personId]
      if (y) m.setYesterday(y)
      this.memories.set(personId, m)
    }
    return m
  }

  async decide(ctx: ControllerContext): Promise<Action> {
    const world = ctx.world
    const person = world.people.find((p) => p.id === ctx.personId)
    if (!person) return { type: 'do', activity: 'other', minutes: 15, intent: 'wait' }
    const meterText = this.options.policy && ctx.meter
      ? policyDisplayLine(this.options.policy, world.date, world.minute, ctx.meter)
      : this.options.meter && ctx.meter ? meterDisplayLine(world.date, world.minute, ctx.meter) : undefined
    const perceptionOptions = {
      monitor: this.options.monitor,
      monitorText: meterText ?? (this.options.monitor ? monitorText(this.options.monitor, this.options.monitorDate ?? world.date) : undefined),
      daylight: this.options.daylight,
      displayInRoomOnly: this.options.friction,
    }
    if (this.options.monitor || meterText) {
      const monitor = world.objects.find((o) => o.type === 'monitor')
      if (monitor) monitor.state.display = perceptionOptions.monitorText
    }
    const perception = ctx.perception || perceptionText(world, person.id, perceptionOptions)
    const memory = this.memory(person.id)
    memory.finalizeAt(world.minute)
    // D-83: speech said or heard since the last wake, from the kernel.
    for (const line of ctx.speech ?? []) memory.addSpeech(line)
    for (const step of ctx.completedSteps ?? []) {
      memory.addCompleted(step, this.roomName(world.rooms, step.room), this.memoryObject(world, step.objectId, step.activity))
    }
    await this.compressMemory(memory, person.id, world.minute, ctx.audit)
    const base = systemPrompt(this.config, person, this.options.hawthorne, this.config.seed, this.options.event)
    const friction = this.options.friction ? frictionLines(this.config.houseId, person.age) : []
    const notice = this.options.policy ? policyNotice(this.options.policy) : ''
    const own = this.options.policy
      ? (this.options.friction ? base : [base, notice].join('\n'))
      : this.options.meter ? withMeterLines(base, !this.options.noMoneyLine) : base
    const system = [own, ...friction].join('\n')
    let textMessage = ''
    if (this.options.friction && notice && person.age >= 18 && !this.noticeSent.has(person.id)) {
      this.noticeSent.add(person.id)
      textMessage = `You just received a text message: "${notice}"`
      memory.addSpeech(`${clock(world.minute)} Text message received: "${notice}"`)
    }
    const auditSystem = this.options.hawthorne
      ? system.replace('This research is about household electricity use.', '')
      : system
    const now = [
      ctx.arrival ? `You just: ${ctx.arrival}` : '',
      ctx.interrupted ?? '',
      textMessage,
      perception,
    ].filter(Boolean).join('\n')
    const prompt = userPrompt(memory.prompt(world.date, world.minute), now)
    // D-98: in A6 and I1-I3 the agents' own words (memory: speech, notes,
    // summaries) are counted, not blocked; the environment's text stays strict.
    this.checkInput(this.agentWordsAllowed ? `${auditSystem}\n${now}` : `${auditSystem}\n${prompt}`)
    const messages: ChatMessage[] = [
      { role: 'system', content: system },
      { role: 'user', content: prompt },
    ]
    const maxCalls = this.options.maxCalls ?? 8
    const tools = toolsFor()
    let toolCalls = 0
    while (toolCalls < maxCalls) {
      const key = `${person.id}:${world.minute}:${this.callIndex++}`
      const response = await this.client.chat(messages, tools, key)
      if (response.toolCalls.length === 0) {
        ctx.audit.uncommitted += 1
        return { type: 'do', activity: 'other', minutes: 15, intent: 'no tool call returned' }
      }
      messages.push({
        role: 'assistant', content: response.content || null,
        tool_calls: response.toolCalls.map((t) => ({
          id: t.id, type: 'function' as const,
          function: { name: t.name, arguments: t.arguments },
        })),
      })
      for (let i = 0; i < response.toolCalls.length && toolCalls < maxCalls; i++) {
        const toolCall = response.toolCalls[i] as { id: string; name: string; arguments: string }
        toolCalls += 1
        ctx.audit.calls += 1
        const args = parseArgs(toolCall.arguments)
        let action: Action
        try {
          action = toAction(toolCall.name, args)
          if (action.type === 'do' && action.until !== undefined) {
            action = { ...action, until: world.minute + action.until }
          }
        } catch (err) {
          const text = `✗ ${toolCall.name}\n  ${(err as Error).message}`
          this.checkInput(text)
          messages.push({ role: 'tool', tool_call_id: toolCall.id, content: text })
          continue
        }
        // `do`, `plan` and `go_out` are commitments; calls after them are dropped.
        if (isCommitment(action)) {
          const pre = await ctx.api?.check?.(action)
          if (pre && !pre.ok) {
            const reason = pre.reason ?? 'The action is not possible.'
            ctx.api?.reject?.(action, reason)
            const text = `✗ ${toolCall.name}\n  ${reason}`
            this.checkInput(text)
            messages.push({ role: 'tool', tool_call_id: toolCall.id, content: text })
            continue
          }
          for (const rest of response.toolCalls.slice(i + 1)) {
            ctx.api?.recordDropped(rest.name, parseArgs(rest.arguments), 'after commitment')
          }
          if (action.type === 'plan') {
            return action
          }
          if (action.type === 'do') {
            const minutes = action.until !== undefined
              ? Math.max(1, action.until - world.minute)
              : (action.minutes ?? 15)
            const targetRoom = this.doRoom(world, action) || person.roomId
            if (targetRoom === person.roomId) {
              memory.addCommitment({
                minute: world.minute, activity: action.activity,
                room: this.roomName(world.rooms, person.roomId),
                objectId: this.memoryObject(world, action.objectId, action.activity),
                minutes,
              })
            }
            return action
          }
          const back = parseReturnAt(world.minute, action.return_at)
          memory.addCommitment({
            minute: world.minute, activity: 'out',
            room: this.roomName(world.rooms, person.roomId),
            minutes: back.ok ? back.minute - world.minute : 15,
          })
          return action
        }
        let text = ''
        if (toolCall.name === 'look') {
          text = perceptionText(world, person.id, perceptionOptions)
        } else if (toolCall.name === 'look_at') {
          const resolved = ctx.api?.resolveObject?.(String(args.id ?? ''))
          if (resolved && !resolved.ok) text = `✗ look_at\n  ${resolved.message}`
          else text = lookAtText(world, resolved?.id ?? String(args.id ?? ''))
        } else if (toolCall.name === 'read_board') {
          const board = world.objects.find((o) => o.type === 'board')
          const notes = Array.isArray(board?.state.notes) ? board?.state.notes as string[] : []
          text = notes.length ? notes.join('\n') : 'The notice board is empty.'
        } else if (ctx.api) {
          const r = await ctx.api.execute(action)
          text = r.ok ? `✓ ${toolCall.name}\n  ${r.message}` : `✗ ${toolCall.name}\n  ${r.message}`
          if (toolCall.name === 'say') {
            // D-83: the kernel recorded who heard it; the speaker's own line goes in now.
            for (const line of person.speech ?? []) memory.addSpeech(line)
            person.speech = []
          }
          if (toolCall.name === 'write_board') {
            const note = String(args.text ?? '')
            for (const p of world.people) this.memory(p.id).addBoardNote(note)
          }
          if (r.endsWake) {
            const why = r.walking ? 'walking' : 'busy'
            for (const rest of response.toolCalls.slice(i + 1)) {
              ctx.api?.recordDropped(rest.name, parseArgs(rest.arguments), `after ${why}`)
            }
            return { type: 'yield', intent: `${why} ends the wake` }
          }
        } else {
          text = 'The environment is not available.'
        }
        const boardText = toolCall.name === 'read_board'
          || (toolCall.name === 'look_at' && /board/i.test(String(args.id ?? '')))
        if (!(this.agentWordsAllowed && boardText)) this.checkInput(text)
        messages.push({ role: 'tool', tool_call_id: toolCall.id, content: text })
      }
    }
    ctx.audit.uncommitted += 1
    return { type: 'do', activity: 'other', minutes: 15, intent: 'no commitment within the call budget' }
  }

  /** D-98: conditions that put electricity or prices in front of the agents. */
  private get agentWordsAllowed(): boolean {
    return Boolean(this.options.hawthorne || this.options.monitor || this.options.meter || this.options.policy)
  }

  private checkInput(text: string): void {
    // Policy pilots are explicit about electricity by design; the rest of the
    // suite keeps the energy-blind audit.
    if (this.options.policy?.explicit) return
    const displayLines: string[] = []
    const strict: string[] = []
    for (const raw of text.split(/\r?\n/)) {
      // D-98: a board note is the agents' own words, even when it quotes the display
      // ("Solved the display: it's the ... price"); check this before the display split.
      if (this.agentWordsAllowed && /^\s*(On the notice board:|Notice board:)/i.test(raw)) continue
      // The display text may follow other words on the same line, e.g. the
      // look_at result "display in the kitchen; display: ... HIGH price." (D-98).
      const at = raw.search(/(On the kitchen display:|display:)/i)
      const line = at > 0 ? raw.slice(at) : raw
      if (at > 0) strict.push(raw.slice(0, at))
      if (/^\s*(On the kitchen display:|display:)/i.test(line)) displayLines.push(line)
      else if (this.agentWordsAllowed && /^\s*(On the notice board:|Notice board:)/i.test(line)) continue
      // D-98: the finished-plan line echoes the agent's own intent; that part is theirs.
      else if (this.agentWordsAllowed && /^\s*You just: finished your plan \(/.test(line)) {
        strict.push(line.replace(/^(\s*You just: finished your plan )\(.*\):/, '$1:'))
      } else strict.push(line)
    }
    assertNoBanned(strict.join('\n'))
    for (const line of displayLines) {
      const hits = findBanned(line, true)
      if (hits.length) throw new BannedWordError(hits)
    }
  }

  private roomName(rooms: HouseConfig['rooms'], roomId: string): string {
    return rooms.find((r) => r.id === roomId)?.name ?? roomId
  }

  private memoryObject(world: ControllerContext['world'], objectId: string | undefined, activity: string): string | undefined {
    if (!objectId) return undefined
    if (activity === 'eat' || activity === 'cook') return undefined
    return displayNames(world).get(objectId)
  }

  private doRoom(world: ControllerContext['world'], action: Extract<Action, { type: 'do' }>): string {
    if (action.room) {
      const room = world.rooms.find((r) => r.name.toLowerCase() === action.room!.toLowerCase()
        || r.id.toLowerCase() === action.room!.toLowerCase())
      if (room) return room.id
    }
    if (action.objectId) {
      const resolved = world.objects.find((o) => o.id === action.objectId)
      if (resolved) return resolved.roomId
    }
    return ''
  }

  /** 02 §6.6 / D-101: at 04:00 each agent's day becomes one paragraph for the next day. */
  async yesterdaySummaries(): Promise<Record<string, string>> {
    const out: Record<string, string> = {}
    for (const person of this.config.people) {
      if (person.kind === 'rule') continue
      const text = this.memory(person.id).dayText()
      const messages = yesterdayMessages(text) as ChatMessage[]
      if (!this.agentWordsAllowed) this.checkInput(messages.map((m) => m.content).join('\n'))
      const response = await this.client.chat(messages, [], `yesterday:${person.id}`)
      const summary = response.content.trim()
      if (!this.agentWordsAllowed) this.checkInput(summary)
      if (!summary) throw new Error('Yesterday summary returned no text.')
      out[person.id] = summary
    }
    return out
  }

  /** D-58: one compression call when the log grows beyond 12 entries. */
  private async compressMemory(memory: MemoryStore, personId: string, minute: number, audit: ControllerContext['audit']): Promise<void> {
    const batch = memory.compressionBatch()
    if (!batch.length) return
    const lines = batch.map((e) => memory.entryText(e))
    const messages = compressionMessages(memory, lines) as ChatMessage[]
    if (!this.agentWordsAllowed) this.checkInput(messages.map((m) => m.content).join('\n'))
    const key = `compress:${personId}:${minute}:${this.callIndex++}`
    audit.calls += 1
    const response = await this.client.chat(messages, [], key)
    const text = response.content.trim()
    if (!this.agentWordsAllowed) this.checkInput(text)
    if (!text) throw new Error('Memory compression returned no text.')
    memory.applyCompression(batch, text)
  }
}

export async function runWithAudit<T>(fn: () => Promise<T>): Promise<{ result?: T; error?: string }> {
  try {
    return { result: await fn() }
  } catch (err) {
    if (err instanceof BannedWordError) return { error: err.message }
    throw err
  }
}
