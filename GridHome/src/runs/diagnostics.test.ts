import { describe, expect, it } from 'vitest'
import type { ActivityRow } from '../kernel/types'
import { fixture } from '../paths'
import { diagnose } from './diagnostics'
import { mergeWalking } from './timeline'

function row(personId: string, activity: string, start: number, end: number, roomId: string): ActivityRow {
  return { personId, activity, start, end, roomId }
}

describe('H2/H4 timeline and diagnostics', () => {
  it('merges walking into the next activity and reports it separately', () => {
    const rows = [
      row('p1', 'read_or_rest', 0, 10, 'living'),
      row('p1', 'walking', 10, 12, 'living'),
      row('p1', 'cook', 12, 42, 'kitchen'),
    ]
    const merged = mergeWalking(rows)
    expect(merged.rows.find((r) => r.activity === 'cook')!.end).toBe(42)
    expect(merged.rows.find((r) => r.activity === 'cook')!.start).toBe(10)
    expect(merged.walkingMinutes).toBe(2)
  })

  it('counts two back-and-forth walks in hall→living→hall→living', () => {
    const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'diag-'))
    const fs = require('node:fs')
    const rows = [
      row('p1', 'walking', 0, 2, 'hall'),
      row('p1', 'walking', 2, 4, 'living'),
      row('p1', 'walking', 4, 6, 'hall'),
      row('p1', 'walking', 6, 8, 'living'),
      row('p1', 'sleep', 8, 1440, 'living'),
    ]
    fs.writeFileSync(`${dir}/activity.jsonl`, rows.map((r) => JSON.stringify(r)).join('\n') + '\n')
    fs.writeFileSync(`${dir}/events.jsonl`, '')
    fs.writeFileSync(`${dir}/llm.jsonl`, '')
    fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify({ agentKinds: { p1: 'llm' } }))
    const d = diagnose(dir)
    expect(d.perPerson.p1!.backAndForth).toBe(2)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('reports wake storm, outings, kWh and the evening at-home curve', () => {
    const dir = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'diag2-'))
    const fs = require('node:fs')
    const rows = [
      row('p1', 'sleep', 0, 100, 'bedroom1'),
      row('p1', 'socialise_at_home', 100, 1440, 'living'),
      row('p2', 'sleep', 0, 780, 'bedroom2'),
      row('p2', 'out', 780, 840, 'hall'),
      row('p2', 'sleep', 840, 1440, 'bedroom2'),
    ]
    const events = [
      ...[0, 1, 2, 3].map((i) => ({
        t: 10, priority: 4, order: i, seq: i, type: 'wake', payload: { personId: 'p1', reason: `say:${i}` },
      })),
      {
        t: 780, priority: 4, order: 0, seq: 9, type: 'action',
        payload: { personId: 'p2', action: { type: 'go_out', purpose: 'work', return_at: '18:00' } },
      },
      { t: 1440, priority: 0, order: 0, seq: 99, type: 'day_end', payload: {} },
    ]
    fs.writeFileSync(`${dir}/activity.jsonl`, rows.map((r: unknown) => JSON.stringify(r)).join('\n') + '\n')
    fs.writeFileSync(`${dir}/events.jsonl`, events.map((r: unknown) => JSON.stringify(r)).join('\n') + '\n')
    fs.writeFileSync(`${dir}/llm.jsonl`, '')
    fs.writeFileSync(`${dir}/power_total.jsonl`, Array.from({ length: 60 }, (_, m) =>
      JSON.stringify({ minute: m, w: 60 })).join('\n') + '\n')
    fs.writeFileSync(`${dir}/manifest.json`, JSON.stringify({ agentKinds: { p1: 'llm', p2: 'llm' } }))
    const d = diagnose(dir)
    expect(d.perPerson.p1!.maxWakesPerMinute).toBe(4)
    expect(d.outings.count).toBe(1)
    expect(d.outings.durations).toEqual([60])
    expect(d.outings.entries[0]).toMatchObject({ personId: 'p2', start: 780, end: 840, returnAt: '18:00' })
    expect(d.dayKwh).toBeCloseTo(0.06, 5)
    expect(d.eveningAtHome).toHaveLength(30)
    expect(d.eveningAtHome[0]).toEqual({ minute: 780, atHome: 1 })
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('reproduces the H4 baseline numbers from the X1 run packages', () => {
    const runs = fixture()
    const child = diagnose(require('node:path').join(runs, 'x1', 'jobs', 'x1-child'))
    expect(child.perPerson['20240101241692_2']!.walkingSegments).toBe(207)
    const adult = diagnose(require('node:path').join(runs, 'x1', 'jobs', 'x1-adult'))
    expect(adult.compressions).toBe(115)
  })

  it('finds the ten-wake minute in the X1-prime adult run', () => {
    const dir = fixture('x1b', 'jobs', 'x1-adult')
    const d = diagnose(dir)
    expect(Math.max(...Object.values(d.perPerson).map((p) => p.maxWakesPerMinute))).toBe(10)
  })
})
