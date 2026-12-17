import type { ActivityRow, Audit, LoggedEvent, PersonState } from './types'

export interface ValidityMetrics {
  wakes: number
  uncommitted: number
  uncommittedRate: number
  actions: number
  rejections: number
  rejectionRate: number
  dropped: number
  wakesByPerson: Record<string, number>
  calls: number
  devices: string[]
  cooks: number
  firstAwake: Record<string, number | null>
  outPeriods: Record<string, Array<[number, number]>>
}

export interface ValidityReport {
  valid: boolean
  reasons: string[]
  metrics: ValidityMetrics
}

export interface ValidityInput {
  events: LoggedEvent[]
  activity: ActivityRow[]
  audit: Audit
  people?: PersonState[]
  tokenCap?: boolean
}

function activityAt(rows: ActivityRow[], minute: number): ActivityRow | undefined {
  return rows.find((r) => r.start <= minute && minute < r.end)
}

/**
 * V1/D-68: mechanism validity.  Descriptive rates are reported but are not
 * part of the validity decision.
 */
export function validityOf(input: ValidityInput): ValidityReport {
  const { events, activity, audit } = input
  const reasons: string[] = []
  const last = events.at(-1)
  if (!last || last.type !== 'day_end' || last.t < 1440) {
    reasons.push(`event log does not end with day_end at 1440 (last ${last?.type ?? 'none'} at ${last?.t ?? -1})`)
  }
  const ids = [...new Set([
    ...activity.map((a) => a.personId),
    ...(input.people ?? []).map((p) => p.id),
    ...events.filter((e) => typeof e.payload.personId === 'string').map((e) => String(e.payload.personId)),
  ])]
  for (const id of ids) {
    const rows = activity.filter((a) => a.personId === id).sort((a, b) => a.start - b.start)
    if (!rows.length) {
      reasons.push(`${id} has no activity timeline`)
      continue
    }
    if (rows[0]!.start !== 0) reasons.push(`${id} timeline starts at ${rows[0]!.start}, not 0`)
    for (let i = 1; i < rows.length; i++) {
      if (rows[i]!.start !== rows[i - 1]!.end) {
        reasons.push(`${id} timeline gap or overlap at ${rows[i - 1]!.end}–${rows[i]!.start}`)
      }
    }
    if (rows.at(-1)!.end !== 1440) reasons.push(`${id} timeline ends at ${rows.at(-1)!.end}, not 1440`)
  }
  if (events.some((e) => e.type === 'liveness_violation')) reasons.push('liveness_violation recorded')
  // A controller output that is still invalid after its retries makes the
  // household-day invalid, even though a fallback keeps the timeline alive.
  for (const event of events.filter((e) => e.type === 'invalid_run')) {
    reasons.push(`invalid_run: ${String(event.payload.reason ?? 'controller output invalid')}`)
  }
  if (input.tokenCap || audit.tokenCap) reasons.push('token_cap reached (D-77)')
  if (audit.bannedHits > 0) reasons.push(`audit hits: ${audit.bannedHits}`)
  // 04 §4.8: exclude a household-day when more than 10% of its model calls fail
  // (after the client's retries).  Each failure is a model_error event.
  const modelErrors = events.filter((e) => e.type === 'model_error').length
  const wakeCount = events.filter((e) => e.type === 'wake').length
  if (wakeCount > 0 && modelErrors / wakeCount > 0.10) {
    reasons.push(`model call failures: ${modelErrors} of ${wakeCount} wakes (04 §4.8)`)
  }

  const wakes = events.filter((e) => e.type === 'wake')
  const actions = events.filter((e) => e.type === 'action')
  // D-82: more than three delivered wakes for one person in one minute.
  const wakeByMinute = new Map<string, Map<number, number>>()
  for (const wake of wakes) {
    const id = typeof wake.payload.personId === 'string' ? wake.payload.personId : ''
    if (!id) continue
    const perMinute = wakeByMinute.get(id) ?? new Map<number, number>()
    perMinute.set(wake.t, (perMinute.get(wake.t) ?? 0) + 1)
    wakeByMinute.set(id, perMinute)
  }
  for (const [id, perMinute] of wakeByMinute) {
    for (const [minute, count] of perMinute) {
      if (count > 3) reasons.push(`wake_storm: ${id} was woken ${count} times in minute ${minute}`)
    }
  }
  const uncommitted = audit.uncommitted
  const wakesByPerson: Record<string, number> = {}
  const firstAwake: Record<string, number | null> = {}
  const outPeriods: Record<string, Array<[number, number]>> = {}
  for (const id of ids) {
    const rows = activity.filter((a) => a.personId === id)
    const myWakes = wakes.filter((e) => e.payload.personId === id)
    wakesByPerson[id] = myWakes.length
    firstAwake[id] = rows.find((r) => r.activity !== 'sleep' && r.activity !== 'out')?.start ?? null
    outPeriods[id] = rows.filter((r) => r.activity === 'out').map((r) => [r.start, r.end])
    let previous: number | null = null
    for (const wake of myWakes) {
      const row = activityAt(rows, wake.t)
      if (!row || row.activity === 'sleep' || row.activity === 'out') {
        previous = null
        continue
      }
      // Only minutes spent awake at home count; sleep and outings in between do not.
      const awakeGap = previous === null ? 0 : rows.reduce((a, r) => {
        if (r.activity === 'sleep' || r.activity === 'out') return a
        return a + Math.max(0, Math.min(r.end, wake.t) - Math.max(r.start, previous!))
      }, 0)
      if (previous !== null && awakeGap > 120) {
        reasons.push(`${id} awake for ${awakeGap} minutes without a wake-up`)
      }
      previous = wake.t
    }
  }
  const devices = [...new Set(events.filter((e) => e.type === 'device_start').map((e) => String(e.payload.objectId)))]
  const cooks = events.filter((e) => e.type === 'activity_start' && e.payload.activity === 'cook').length
  const metrics: ValidityMetrics = {
    wakes: wakes.length,
    uncommitted,
    uncommittedRate: wakes.length ? uncommitted / wakes.length : 0,
    actions: actions.length,
    rejections: audit.rejections,
    rejectionRate: actions.length ? audit.rejections / actions.length : 0,
    dropped: events.filter((e) => e.type === 'dropped').length,
    wakesByPerson,
    calls: audit.calls,
    devices,
    cooks,
    firstAwake,
    outPeriods,
  }
  return { valid: reasons.length === 0, reasons, metrics }
}
