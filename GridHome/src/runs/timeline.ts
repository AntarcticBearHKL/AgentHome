import type { ActivityRow } from '../kernel/types'

export interface TimelineMerge {
  rows: ActivityRow[]
  walkingMinutes: number
  walkingByPerson: Record<string, number>
}

/**
 * H2/D-74: for 16-class indicators, walking minutes join the same person's
 * next activity.  Walking time itself remains a diagnostic.
 */
export function mergeWalking(rows: ActivityRow[]): TimelineMerge {
  const walkingByPerson: Record<string, number> = {}
  const out: ActivityRow[] = []
  const byPerson = new Map<string, ActivityRow[]>()
  for (const row of rows) {
    const list = byPerson.get(row.personId) ?? []
    list.push({ ...row })
    byPerson.set(row.personId, list)
  }
  for (const [personId, list] of byPerson) {
    list.sort((a, b) => a.start - b.start)
    const merged: ActivityRow[] = []
    let pending: ActivityRow | undefined
    for (const row of list) {
      if (row.activity === 'walking') {
        walkingByPerson[personId] = (walkingByPerson[personId] ?? 0) + (row.end - row.start)
        pending = pending
          ? { ...pending, end: row.end }
          : { ...row }
        continue
      }
      if (pending) {
        merged.push({ ...row, start: pending.start })
        pending = undefined
      } else {
        merged.push({ ...row })
      }
    }
    if (pending) {
      // A trailing walk has no next activity; keep it as walking so the gap
      // stays explicit instead of being hidden in an activity.
      merged.push(pending)
    }
    out.push(...merged)
  }
  out.sort((a, b) => a.start - b.start || a.personId.localeCompare(b.personId))
  return { rows: out, walkingMinutes: Object.values(walkingByPerson).reduce((a, b) => a + b, 0), walkingByPerson }
}

export function activityMinutes(rows: ActivityRow[], personId: string): Record<string, number> {
  const merged = mergeWalking(rows).rows.filter((r) => r.personId === personId && r.activity !== 'walking')
  const out: Record<string, number> = {}
  for (const row of merged) out[row.activity] = (out[row.activity] ?? 0) + (row.end - row.start)
  return out
}
