export type FurnitureType =
  | 'bed'
  | 'sofa'
  | 'table'
  | 'chair'
  | 'fridge'
  | 'stove'
  | 'sink'
  | 'dishwasher'
  | 'washer'
  | 'tv'
  | 'lamp'
  | 'plant'
  | 'bath'
  | 'toilet'

export type ActionKind = 'toggle' | 'set' | 'increment'

export interface FurnitureAction {
  id: string
  label: string
  kind: ActionKind
  key: string
  value?: boolean | number | string
  max?: number
  inc?: string
}

export interface FurnitureDef {
  type: FurnitureType
  label: string
  w: number
  h: number
  color: string
  ink: string
  icon: string
  actions: FurnitureAction[]
  initial: Record<string, unknown>
}

export interface HouseObject {
  id: string
  type: FurnitureType
  x: number
  y: number
  w: number
  h: number
  state: Record<string, unknown>
  remainingMinutes?: number
  activeAction?: string
  completionAction?: string
  createdAt: string
}

export interface Room {
  id: string
  name: string
  x: number
  y: number
  w: number
  h: number
  color: string
  createdAt: string
}

export type PersonActivity = 'waiting' | 'walking' | 'interacting'

export interface Person {
  id: string
  name: string
  x: number
  y: number
  targetX?: number
  targetY?: number
  activity?: PersonActivity
  suspended?: boolean
  color: string
  createdAt: string
}

export type HouseEventKind =
  | 'add_room'
  | 'remove_room'
  | 'update_room'
  | 'add'
  | 'remove'
  | 'move'
  | 'interact'
  | 'add_person'
  | 'remove_person'
  | 'move_person'
  | 'walk_person'
  | 'step_people'
  | 'run_furniture'
  | 'tick_appliances'
  | 'update_person'
  | 'clear'

export interface HouseEvent {
  id: string
  at: string
  kind: HouseEventKind
  targetId?: string
  detail?: string
}

export interface HouseState {
  version: 2
  rooms: Room[]
  objects: HouseObject[]
  people: Person[]
  events: HouseEvent[]
  updatedAt: string
}

export type Selection =
  | { kind: 'room'; id: string }
  | { kind: 'furniture'; id: string }
  | { kind: 'person'; id: string }
  | null

export type Tool = 'room' | 'person' | FurnitureType | null

export type ToolResult =
  | ({ ok: true } & Record<string, unknown>)
  | { ok: false; error: string; code?: string }

export type ChatRole = 'user' | 'assistant'

export interface ChatUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  reasoningTokens?: number
  cost?: number
}

export interface ToolView {
  callId: string
  name: string
  args: unknown
  result?: unknown
  ok?: boolean
  durationMs?: number
  pending: boolean
}

export interface AgentStepView {
  index: number
  reasoning: string
  content: string
  tools: ToolView[]
}

export interface AgentTurn {
  id: string
  user: string
  steps: AgentStepView[]
  answer: string
  usage?: ChatUsage
  timing?: {
    firstTokenMs?: number
    totalMs?: number
    tps?: number
  }
  error?: string
  streaming: boolean
}

export interface PersonChat {
  turns: AgentTurn[]
  streaming: boolean
}

export interface SimTime {
  date: string
  minute: number
}

export interface AgentToolParameter {
  name: string
  type: string
  description: string
  required: boolean
  values?: string[]
}

export interface AgentToolInfo {
  name: string
  description: string
  parameters: AgentToolParameter[]
}

export type AgentEvent =
  | { type: 'turn_start'; turnId: string; at: string }
  | { type: 'step_start'; turnId: string; step: number }
  | { type: 'reasoning_delta'; turnId: string; step: number; text: string }
  | { type: 'content_delta'; turnId: string; step: number; text: string }
  | {
      type: 'tool_call'
      turnId: string
      step: number
      callId: string
      name: string
      args: unknown
    }
  | {
      type: 'tool_result'
      turnId: string
      step: number
      callId: string
      name: string
      ok: boolean
      result: unknown
      durationMs: number
    }
  | { type: 'step_end'; turnId: string; step: number; usage?: ChatUsage }
  | {
      type: 'message_end'
      turnId: string
      answer: string
      usage?: ChatUsage
      timing?: { firstTokenMs?: number; totalMs?: number; tps?: number }
    }
  | { type: 'error'; turnId: string; message: string }

export interface AgentRequest {
  turnId: string
  personId: string
  prompt: string
  simTime: SimTime
  history?: Array<{ role: ChatRole; content: string }>
}

export type ReasoningEffort = 'low' | 'high' | 'max'

export interface PublicSettings {
  baseUrl: string
  model: string
  reasoningEffort: ReasoningEffort
  hasKey: boolean
  source: 'opencode' | 'settings' | 'none'
}

export interface SettingsPatch {
  baseUrl?: string
  model?: string
  reasoningEffort?: ReasoningEffort
  apiKey?: string
}

export interface GridApi {
  getHouse(): Promise<HouseState>
  onHouse(callback: (state: HouseState) => void): () => void
  invoke(name: string, args: Record<string, unknown>): Promise<ToolResult>
  agentSend(request: AgentRequest): Promise<{ ok: boolean; error?: string }>
  agentCancel(): Promise<void>
  agentTools(): Promise<AgentToolInfo[]>
  personChatGet(personId: string): Promise<PersonChat>
  onPersonChat(
    callback: (personId: string, chat: PersonChat) => void,
  ): () => void
  openPerson(personId: string): Promise<{ ok: boolean }>
  simGet(): Promise<SimTime>
  simSet(time: SimTime): Promise<{ ok: boolean }>
  settingsGet(): Promise<PublicSettings>
  settingsSave(patch: SettingsPatch): Promise<PublicSettings>
  appInfo(): Promise<{ version: string; platform: string }>
  researchStart(seed?: number, date?: string): Promise<import('./research').ResearchRun>
  researchStartLlm(seed?: number, date?: string): Promise<import('./research').ResearchRun>
  researchStartConfig(config: Record<string, unknown>, llm?: boolean): Promise<import('./research').ResearchRun>
  householdSources(): Promise<Array<{ source: string; id: string; label: string }>>
  generateHousehold(source: string, id: string, seed?: number): Promise<Record<string, unknown>>
  researchLoad(dir?: string): Promise<import('./research').ResearchRun>
  researchLast(): Promise<import('./research').ResearchRun | null>
  researchEval(): Promise<import('./research').ResearchEval | null>
  researchBatch(): Promise<import('./research').ResearchBatch | null>
  researchExperiments(): Promise<import('./research').ExperimentStatus[]>
  researchResults(): Promise<import('./research').ExperimentResults | null>
  validateExperiment(req: { path: 'A' | 'B' | 'both'; split: 'dev' | 'test'; households: number; frozen: boolean }): Promise<{ ok: boolean; error?: string }>
  openResearchPerson(personId: string): Promise<{ ok: boolean }>
}
