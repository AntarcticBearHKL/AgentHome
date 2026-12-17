import fs from 'node:fs'
import path from 'node:path'
import type { ActivityRow, LoggedEvent } from '../kernel/types'
import { readManifest } from '../kernel/package'

interface LlmRecord {
  key: string
  response?: { usage?: { inputTokens?: number; outputTokens?: number } }
}

function readJsonl<T>(file: string): T[] {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as T)
}

function backAndForth(rows: ActivityRow[]): number {
  const walks = rows.filter((r) => r.activity === 'walking').sort((a, b) => a.start - b.start)
  let count = 0
  let i = 0
  while (i < walks.length) {
    let j = i
    while (j + 1 < walks.length && walks[j + 1]!.start === walks[j]!.end) j += 1
    const sequence = walks.slice(i, j + 1).map((r) => r.roomId)
    const after = rows.find((r) => r.start >= walks[j]!.end && r.activity !== 'walking')
    if (after) sequence.push(after.roomId)
    for (let k = 2; k < sequence.length; k++) if (sequence[k] === sequence[k - 2]) count += 1
    i = j + 1
  }
  return count
}

export interface Outing {
  personId: string
  start: number
  end: number
  duration: number
  returnAt?: string
}

export interface RunDiagnostics {
  perPerson: Record<string, {
    wakes: number
    maxWakesPerMinute: number
    calls: number
    walkingMinutes: number
    walkingSegments: number
    awakeMinutes: number
    walkingShare: number
    backAndForth: number
  }>
  plan: { submitted: number; averageSteps: number; interrupted: number; interruptedShare: number; stepRejected: number }
  compressions: number
  outings: { count: number; durations: number[]; entries: Outing[] }
  dayKwh: number
  eveningAtHome: Array<{ minute: number; atHome: number }>
}

export function diagnose(dir: string): RunDiagnostics {
  const events = readJsonl<LoggedEvent>(path.join(dir, 'events.jsonl'))
  const activity = readJsonl<ActivityRow>(path.join(dir, 'activity.jsonl'))
  const records = readJsonl<LlmRecord>(path.join(dir, 'llm.jsonl'))
  const manifest = readManifest(dir)
  const ids = Object.entries(manifest.agentKinds ?? {}).filter(([, kind]) => kind === 'llm').map(([id]) => id)
  const perPerson: RunDiagnostics['perPerson'] = {}
  for (const id of ids) {
    const rows = activity.filter((r) => r.personId === id)
    const walking = rows.filter((r) => r.activity === 'walking').reduce((a, r) => a + (r.end - r.start), 0)
    const awake = rows.filter((r) => r.activity !== 'sleep' && r.activity !== 'out')
      .reduce((a, r) => a + (r.end - r.start), 0)
    const wakeTimes = new Map<number, number>()
    for (const e of events) {
      if (e.type !== 'wake' || e.payload.personId !== id) continue
      wakeTimes.set(e.t, (wakeTimes.get(e.t) ?? 0) + 1)
    }
    perPerson[id] = {
      wakes: events.filter((e) => e.type === 'wake' && e.payload.personId === id).length,
      maxWakesPerMinute: wakeTimes.size ? Math.max(...wakeTimes.values()) : 0,
      calls: records.filter((r) => r.key.startsWith(`${id}:`)).length,
      walkingMinutes: walking,
      walkingSegments: rows.filter((r) => r.activity === 'walking').length,
      awakeMinutes: awake,
      walkingShare: awake ? walking / awake : 0,
      backAndForth: backAndForth(rows),
    }
  }
  const outings: Outing[] = []
  for (const row of activity.filter((r) => r.activity === 'out')) {
    const start = events.find((e) => e.type === 'action'
      && (e.personId ?? e.payload.personId) === row.personId
      && e.t === row.start
      && (e.payload.action as { type?: string } | undefined)?.type === 'go_out')
    const returnAt = (start?.payload.action as { return_at?: string } | undefined)?.return_at
    outings.push({
      personId: row.personId, start: row.start, end: row.end,
      duration: row.end - row.start, returnAt,
    })
  }
  const power = readJsonl<{ minute: number; w: number }>(path.join(dir, 'power_total.jsonl'))
  const dayKwh = power.reduce((a, r) => a + r.w / 60, 0) / 1000
  const allIds = Object.keys(manifest.agentKinds ?? {})
  const eveningAtHome: Array<{ minute: number; atHome: number }> = []
  for (let minute = 780; minute < 1080; minute += 10) {
    const atHome = allIds.filter((id) => {
      const row = activity.find((r) => r.personId === id && r.start <= minute && minute < r.end)
      return !!row && row.activity !== 'out'
    }).length
    eveningAtHome.push({ minute, atHome })
  }
  const submits = events.filter((e) => e.type === 'plan_submit')
  const steps = submits.map((e) => Array.isArray(e.payload.steps) ? e.payload.steps.length : 0)
  const interrupted = events.filter((e) => e.type === 'plan_cancelled').length
  return {
    perPerson,
    plan: {
      submitted: submits.length,
      averageSteps: steps.length ? steps.reduce((a, b) => a + b, 0) / steps.length : 0,
      interrupted,
      interruptedShare: submits.length ? interrupted / submits.length : 0,
      stepRejected: events.filter((e) => e.type === 'plan_cancelled' && e.payload.reason === 'step_rejected').length,
    },
    compressions: records.filter((r) => r.key.startsWith('compress:')).length,
    outings: {
      count: outings.length,
      durations: outings.map((o) => o.duration),
      entries: outings,
    },
    dayKwh: Math.round(dayKwh * 1000) / 1000,
    eveningAtHome,
  }
}
