/** Serializable shapes for the research UI (IPC-safe, no Node imports). */
export interface ResearchRoom {
  id: string
  name: string
  x: number
  y: number
  w: number
  h: number
}

export interface ResearchObject {
  id: string
  type: string
  roomId: string
  x: number
  y: number
  w: number
  h: number
  state: Record<string, unknown>
}

export interface ResearchPerson {
  id: string
  name: string
  age: number
  sex: string
  role: string
  employment: string
  roomId: string
  x: number
  y: number
  awake: boolean
  away: boolean
  hunger: number
  tiredness: number
  activity?: string
  activityUntil?: number
  busyUntil?: number
}

export interface ResearchConfig {
  houseId: string
  date: string
  timezone: string
  seed: number
  rooms: ResearchRoom[]
  doors: Array<{ a: string; b: string; x: number; y: number }>
  objects: ResearchObject[]
  people: Array<Record<string, unknown>>
  stocks: Record<string, number>
}

export interface ResearchEvent {
  t: number
  type: string
  personId?: string
  objectId?: string
  action?: string
  intent?: string
  ok?: boolean
  reason?: string
  payload: Record<string, unknown>
}

export interface ResearchActivity {
  personId: string
  activity: string
  start: number
  end: number
  roomId: string
  objectId?: string
}

export interface ResearchPowerRow {
  minute: number
  deviceId: string
  deviceClass: string
  w: number
}

export interface ResearchTotalPowerRow {
  minute: number
  w: number
}

export interface ResearchLlmCall {
  key: string
  at: string
  model: string
  temperature: number
  messages: Array<Record<string, unknown>>
  response: {
    content: string
    reasoning: string
    toolCalls: Array<{ id: string; name: string; arguments: string }>
    usage?: Record<string, unknown>
  }
  durationMs: number
}

export interface ResearchRun {
  manifest: {
    runId: string
    kernelVersion: string
    houseId: string
    date: string
    seed: number
    powerHash: string
    conditions: string
    agentKinds?: Record<string, 'llm' | 'rule'>
  }
  config: ResearchConfig
  events: ResearchEvent[]
  activity: ResearchActivity[]
  power: ResearchPowerRow[]
  totalPower: ResearchTotalPowerRow[]
  audit: { bannedHits: number; rejections: number; calls: number; interventions: number; uncommitted: number }
  validity?: { valid: boolean; reasons: string[] }
  llm?: ResearchLlmCall[]
}

export interface ResearchEval {
  generated: string
  formal_results: boolean
  fr_daily: { d: number; noise: number; fr: number; boot: number }
  activity_jsd_sleep: number
  c2st_auc: number
  e8: {
    t1: { mae: number; n_train: number; n_test: number }
    t2: { exact_match: number; per_appliance: Record<string, number>; n_train: number; n_test: number }
    t3: Record<string, number>
    usability_t1: number
  }
  conditions: Array<{ id: string; a: number; b: number; cell: string }>
  intervention: { direction_agreement: number; magnitude_ratio: number; tost: Record<string, unknown> }
  hawthorne: Record<string, number>
  llm_bias: Record<string, number>
}

export interface ResearchBatch {
  id: string
  total: number
  done: string[]
  failed: Array<{ id: string; error: string }>
  pending: string[]
}




/** View 3: one experiment's progress, read from <results>/<EXP>. */
export interface ExperimentStatus {
  id: string
  total: number
  conditions: Array<{
    id: string
    total: number
    done: number
    valid: number
    failed: number
    tokens: number
    rejectionRate: number | null
  }>
  cells: Array<{ id: string; condition: string; houseId: string; date: string; state: 'done' | 'invalid' | 'failed' | 'pending'; dir: string }>
}

/** View 4: <results>/RESULTS.json from eval/exp_eval.py. */
export type ExperimentResults = Record<string, any>
