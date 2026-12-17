import type {
  AgentEvent,
  AgentStepView,
  AgentTurn,
  PersonChat,
} from '../shared/types'

function emptyChat(): PersonChat {
  return { turns: [], streaming: false }
}

function ensureStep(turn: AgentTurn, index: number): AgentTurn {
  const steps = [...turn.steps]
  while (steps.length <= index) {
    steps.push({ index: steps.length, reasoning: '', content: '', tools: [] })
  }
  return { ...turn, steps }
}

function updateStep(
  turn: AgentTurn,
  index: number,
  update: (step: AgentStepView) => AgentStepView,
): AgentTurn {
  const withStep = ensureStep(turn, index)
  return {
    ...withStep,
    steps: withStep.steps.map((step) => (step.index === index ? update(step) : step)),
  }
}

function applyEvent(chat: PersonChat, event: AgentEvent): PersonChat {
  const updateTurn = (update: (turn: AgentTurn) => AgentTurn): PersonChat => ({
    ...chat,
    turns: chat.turns.map((turn) => (turn.id === event.turnId ? update(turn) : turn)),
  })

  if (event.type === 'turn_start') {
    return { ...chat, streaming: true }
  }

  if (event.type === 'step_start') {
    return updateTurn((turn) => ensureStep(turn, event.step))
  }

  if (event.type === 'reasoning_delta') {
    return updateTurn((turn) =>
      updateStep(turn, event.step, (step) => ({
        ...step,
        reasoning: step.reasoning + event.text,
      })),
    )
  }

  if (event.type === 'content_delta') {
    return updateTurn((turn) =>
      updateStep(turn, event.step, (step) => ({
        ...step,
        content: step.content + event.text,
      })),
    )
  }

  if (event.type === 'tool_call') {
    return updateTurn((turn) =>
      updateStep(turn, event.step, (step) => {
        if (step.tools.some((tool) => tool.callId === event.callId)) return step
        return {
          ...step,
          tools: [
            ...step.tools,
            {
              callId: event.callId,
              name: event.name,
              args: event.args,
              pending: true,
            },
          ],
        }
      }),
    )
  }

  if (event.type === 'tool_result') {
    return updateTurn((turn) =>
      updateStep(turn, event.step, (step) => ({
        ...step,
        tools: step.tools.map((tool) =>
          tool.callId === event.callId
            ? {
                ...tool,
                result: event.result,
                ok: event.ok,
                durationMs: event.durationMs,
                pending: false,
              }
            : tool,
        ),
      })),
    )
  }

  if (event.type === 'message_end') {
    return {
      streaming: false,
      turns: chat.turns.map((turn) =>
        turn.id === event.turnId
          ? {
              ...turn,
              answer: event.answer,
              usage: event.usage,
              timing: event.timing,
              streaming: false,
            }
          : turn,
      ),
    }
  }

  if (event.type === 'error') {
    return {
      streaming: false,
      turns: chat.turns.map((turn) =>
        turn.id === event.turnId
          ? { ...turn, error: event.message, streaming: false }
          : turn,
      ),
    }
  }

  return chat
}

export class PersonChatStore {
  private readonly chats = new Map<string, PersonChat>()
  private readonly listeners = new Set<(personId: string, chat: PersonChat) => void>()

  get(personId: string): PersonChat {
    return structuredClone(this.chats.get(personId) ?? emptyChat())
  }

  subscribe(listener: (personId: string, chat: PersonChat) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  begin(personId: string, turnId: string, prompt: string): void {
    const chat = this.chats.get(personId) ?? emptyChat()
    const turn: AgentTurn = {
      id: turnId,
      user: prompt,
      steps: [],
      answer: '',
      streaming: true,
    }
    this.chats.set(personId, {
      ...chat,
      turns: [...chat.turns, turn],
      streaming: true,
    })
    this.emit(personId)
  }

  apply(personId: string, event: AgentEvent): void {
    const chat = this.chats.get(personId) ?? emptyChat()
    this.chats.set(personId, applyEvent(chat, event))
    this.emit(personId)
  }

  finish(personId: string): void {
    const chat = this.chats.get(personId)
    if (!chat) return
    this.chats.set(personId, { ...chat, streaming: false })
    this.emit(personId)
  }

  history(personId: string): Array<{ role: 'user' | 'assistant'; content: string }> {
    const chat = this.chats.get(personId) ?? emptyChat()
    return chat.turns.flatMap((turn) => {
      const items: Array<{ role: 'user' | 'assistant'; content: string }> = [
        { role: 'user', content: turn.user },
      ]
      if (turn.answer.trim()) items.push({ role: 'assistant', content: turn.answer })
      return items
    })
  }

  private emit(personId: string): void {
    const chat = this.get(personId)
    for (const listener of this.listeners) listener(personId, chat)
  }
}
