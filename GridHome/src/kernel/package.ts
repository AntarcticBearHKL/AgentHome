import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  HouseConfig, LoggedEvent, PowerRow, RunManifest, TotalPowerRow, ObjectState,
} from './types'
import { hashPowerRows, standbyW } from './power'
import { FURNITURE, withDryer } from './catalog'
import { runDay, type RunResult } from './sim'
import { validityOf } from './validity'

export function sha256File(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

/** Git may check a text file out with other line ends than it had when the run was made. */
function sameButLineEnds(file: string, hash: string): boolean {
  const lf = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  return [lf, lf.replace(/\n/g, '\r\n')].some((text) => createHash('sha256').update(text, 'utf8').digest('hex') === hash)
}

export function manifestHashProblem(manifest: RunManifest, root = process.cwd()): string | null {
  const checks: Array<[string, string]> = []
  if (manifest.controller) {
    checks.push(['src/agents/prompt.ts', manifest.controller.promptHash])
    checks.push(['src/agents/tools.ts', manifest.controller.toolsHash])
  }
  for (const [rel, hash] of Object.entries(manifest.frozenFiles ?? {})) checks.push([rel, hash])
  for (const [rel, hash] of checks) {
    const file = path.isAbsolute(rel) ? rel : path.join(root, rel)
    if (!fs.existsSync(file)) continue
    if (sha256File(file) !== hash && !sameButLineEnds(file, hash)) return `Hash mismatch: ${rel}`
  }
  return null
}

function jsonl(rows: unknown[]): string {
  return rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '')
}

export function writeRunPackage(outDir: string, result: RunResult, config: HouseConfig): void {
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'manifest.json'), JSON.stringify(result.manifest, null, 2) + '\n', 'utf8')
  fs.writeFileSync(path.join(outDir, 'config.json'), JSON.stringify(withDryer(config), null, 2) + '\n', 'utf8')
  fs.writeFileSync(path.join(outDir, 'events.jsonl'), jsonl(result.events), 'utf8')
  fs.writeFileSync(path.join(outDir, 'activity.jsonl'), jsonl(result.activity), 'utf8')
  fs.writeFileSync(path.join(outDir, 'power.jsonl'), jsonl(result.power), 'utf8')
  fs.writeFileSync(path.join(outDir, 'power_total.jsonl'), jsonl(result.totalPower), 'utf8')
  fs.writeFileSync(path.join(outDir, 'audit.json'), JSON.stringify(result.audit, null, 2) + '\n', 'utf8')
  fs.writeFileSync(path.join(outDir, 'power.hash'), result.powerHash + '\n', 'utf8')
  const validity = validityOf(result)
  fs.writeFileSync(path.join(outDir, 'validity.json'), JSON.stringify(validity, null, 2) + '\n', 'utf8')
}

export function readEvents(dir: string): LoggedEvent[] {
  const file = path.join(dir, 'events.jsonl')
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line) as LoggedEvent)
}

export function readConfig(dir: string): HouseConfig {
  return JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')) as HouseConfig
}

export function readManifest(dir: string): RunManifest {
  return JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as RunManifest
}

interface ReplayRun {
  objectId: string
  deviceClass: string
  kind: 'trace' | 'constant' | 'fridge'
  startedAt: number
  durationMin: number
  powerW: number[]
  constantW?: number
}

/**
 * Rebuild the load file from events.jsonl alone (plus the frozen config for
 * the object list).  This is the G0 replay check: no controller, no LLM.
 */
export function replayPower(events: LoggedEvent[], config: HouseConfig): { total: TotalPowerRow[]; rows: PowerRow[]; hash: string } {
  const runs: ReplayRun[] = []
  const runsById = new Map<string, ReplayRun>()
  for (const ev of events) {
    if (ev.type === 'device_start') {
      const p = ev.payload
      const run: ReplayRun = {
        objectId: String(p.objectId),
        deviceClass: String(p.deviceClass ?? 'other'),
        kind: (p.kind as ReplayRun['kind']) ?? 'constant',
        startedAt: Number(p.start ?? ev.t),
        durationMin: Number(p.durationMin ?? 1),
        powerW: Array.isArray(p.powerW) ? (p.powerW as number[]) : [],
        constantW: typeof p.constantW === 'number' ? p.constantW : undefined,
      }
      runs.push(run)
      runsById.set(`${run.objectId}@${run.startedAt}`, run)
    } else if (ev.type === 'device_stop') {
      const id = String(ev.payload.objectId)
      const at = Number(ev.payload.at ?? ev.t)
      const run = [...runs].reverse().find((r) => r.objectId === id && r.startedAt <= at)
      if (run) run.durationMin = Math.max(1, Math.min(run.durationMin, at - run.startedAt))
    }
  }
  const objects = config.objects
  const total: TotalPowerRow[] = []
  const rows: PowerRow[] = []
  const horizon = events.find(e => e.type === 'run_paused')?.t ?? 1440
  for (let m = 0; m < horizon; m++) {
    let sum = 0
    for (const obj of objects) {
      const active = runs.filter((r) => r.objectId === obj.id && r.startedAt <= m && m < r.startedAt + r.durationMin)
      const run = active[active.length - 1]
      let w = 0
      if (run) w = run.kind === 'constant' ? (run.constantW ?? 0) : (run.powerW[m - run.startedAt] ?? 0)
      else w = standbyW(obj.type)
      w = Math.round(w * 1000) / 1000
      sum += w
      rows.push({ minute: m, deviceId: obj.id, deviceClass: run?.deviceClass ?? obj.type, w })
    }
    total.push({ minute: m, w: Math.round(sum * 1000) / 1000 })
  }
  return { total, rows, hash: hashPowerRows(total) }
}

export async function replayRunDir(dir: string, config?: HouseConfig): Promise<{ hash: string; expected: string; matches: boolean; error?: string }> {
  const manifest = readManifest(dir)
  const problem = manifestHashProblem(manifest)
  if (problem) return { hash: '', expected: fs.readFileSync(path.join(dir, 'power.hash'), 'utf8').trim(), matches: false, error: problem }
  const events = readEvents(dir)
  const cfg = config ?? readConfig(dir)
  const replay = replayPower(events, cfg)
  const expected = fs.readFileSync(path.join(dir, 'power.hash'), 'utf8').trim()
  return { hash: replay.hash, expected, matches: replay.hash === expected }
}

export function deviceClassOf(obj: ObjectState): string {
  return FURNITURE[obj.type]?.power?.deviceClass ?? obj.type
}

export async function runAndWrite(config: HouseConfig, controller: Parameters<typeof runDay>[1], outDir: string, library?: Parameters<typeof runDay>[2]): Promise<RunResult> {
  const result = await runDay(config, controller, library)
  writeRunPackage(outDir, result, config)
  return result
}
