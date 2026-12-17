import { createHash } from 'node:crypto'
import fs from 'node:fs'
import type { DeviceClass, ObjectState, TotalPowerRow, Trace } from './types'
import { Rng } from './rng'

export interface TraceIndexItem {
  trace_id: string
  source: string
  house: string
  device_class: string
  appliance_label: string
  duration_min: number
  energy_wh: number
  mean_w: number
  power_w: number[]
}

export class TraceLibraryError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TraceLibraryError'
  }
}

export class TraceLibrary {
  readonly byClass = new Map<string, Trace[]>()
  readonly hash: string
  readonly fullHash: string
  readonly count: number

  constructor(private readonly traces: Trace[], hash = 'none', fullHash = 'none') {
    this.hash = hash
    this.fullHash = fullHash
    this.count = traces.length
    for (const t of traces) {
      const list = this.byClass.get(t.deviceClass) ?? []
      list.push(t)
      this.byClass.set(t.deviceClass, list)
    }
    for (const list of this.byClass.values()) list.sort((a, b) => a.traceId.localeCompare(b.traceId))
  }

  static empty(): TraceLibrary {
    return new TraceLibrary([], 'empty', 'empty')
  }

  static fromFile(path: string): TraceLibrary {
    const raw = fs.readFileSync(path, 'utf8')
    const hash = createHash('sha256').update(raw).digest('hex')
    const data = JSON.parse(raw) as TraceIndexItem[]
    // D-66: the JSON cache must be the lossless view of the full parquet
    // library.  A stale or truncated cache is a startup error, not a fallback.
    const manifestPath = path.replace(/\.json$/i, '.manifest.json')
    let fullHash = 'none'
    if (fs.existsSync(manifestPath)) {
      const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
        count?: number; cache_sha256?: string; full_sha256?: string
      }
      if (typeof manifest.count === 'number' && manifest.count !== data.length) {
        throw new TraceLibraryError(`Trace cache has ${data.length} traces but the full library has ${manifest.count}.`)
      }
      if (manifest.cache_sha256 && manifest.cache_sha256 !== hash) {
        throw new TraceLibraryError('Trace cache hash does not match the full library manifest.')
      }
      fullHash = manifest.full_sha256 ?? 'none'
    }
    const traces: Trace[] = data.map((d) => ({
      traceId: d.trace_id,
      deviceClass: d.device_class,
      durationMin: d.duration_min,
      energyWh: d.energy_wh,
      powerW: d.power_w,
      source: d.source,
    }))
    return new TraceLibrary(traces, hash, fullHash)
  }

  get size(): number {
    return this.traces.length
  }

  forClass(deviceClass: string): Trace[] {
    return this.byClass.get(deviceClass) ?? []
  }

  pick(deviceClass: string, seed: string, durationHint?: number): Trace {
    const pool = this.forClass(deviceClass)
    if (!pool.length) return syntheticTrace(deviceClass, durationHint)
    let candidates = pool
    if (durationHint && durationHint > 0) {
      const close = pool.filter((t) => Math.abs(t.durationMin - durationHint) <= Math.max(15, durationHint * 0.5))
      if (close.length) candidates = close
    }
    const rng = new Rng(seed)
    return candidates[rng.int(candidates.length)] as Trace
  }
}

const SYNTHETIC: Record<string, { minutes: number; watts: number }> = {
  kettle: { minutes: 3, watts: 2000 },
  toaster: { minutes: 3, watts: 900 },
  microwave: { minutes: 5, watts: 1000 },
  washer: { minutes: 75, watts: 500 },
  washer_dryer: { minutes: 120, watts: 800 },
  dishwasher: { minutes: 90, watts: 700 },
  tv: { minutes: 60, watts: 90 },
  computer: { minutes: 60, watts: 60 },
  fridge: { minutes: 60, watts: 70 },
  freezer: { minutes: 60, watts: 70 },
  hob: { minutes: 30, watts: 1800 },
  oven: { minutes: 45, watts: 2200 },
  lighting: { minutes: 60, watts: 10 },
  hair_dryer: { minutes: 10, watts: 1200 },
  iron: { minutes: 20, watts: 1000 },
  heater: { minutes: 60, watts: 1500 },
  other: { minutes: 30, watts: 100 },
}

export function syntheticTrace(deviceClass: string, durationHint?: number): Trace {
  const spec = SYNTHETIC[deviceClass] ?? SYNTHETIC.other!
  const minutes = durationHint && durationHint > 0 ? Math.round(durationHint) : spec.minutes
  const powerW = Array.from({ length: minutes }, () => spec.watts)
  return {
    traceId: `synthetic:${deviceClass}:${minutes}`,
    deviceClass,
    durationMin: minutes,
    energyWh: (spec.watts * minutes) / 60,
    powerW,
    source: 'synthetic',
  }
}

const STANDBY: Record<string, number> = {
  tv: 6, computer: 3, microwave: 2, washer: 1.2, dishwasher: 1.2,
  dryer: 1, kettle: 0.5, toaster: 0.3, hob: 0.5, oven: 0.5,
  lighting: 0, fridge: 0, freezer: 0, hair_dryer: 0, iron: 0, heater: 0,
}

export function standbyW(deviceClass: string): number {
  return STANDBY[deviceClass] ?? 0
}

/** A deterministic 24 h fridge curve with compressor duty cycle. */
export function fridgeCurve(seed: string, deviceClass = 'fridge'): number[] {
  const rng = new Rng(seed)
  const out: number[] = []
  let on = false
  let remaining = 0
  for (let m = 0; m < 1440; m++) {
    if (!on && remaining <= 0) {
      on = true
      remaining = 12 + rng.int(18) // 12–29 min compressor run
    }
    if (on) {
      out.push(deviceClass === 'freezer' ? 85 : 70)
      remaining -= 1
      if (remaining <= 0) {
        on = false
        remaining = 18 + rng.int(25) // 18–42 min off
      }
    } else {
      out.push(0)
      remaining -= 1
    }
  }
  return out
}

export function fridgeEnergyWh(powerW: number[]): number {
  return powerW.reduce((a, b) => a + b, 0) / 60
}

export function objectPowerAt(
  object: ObjectState,
  minute: number,
  library: TraceLibrary,
): number {
  const running = object.running
  if (!running) {
    const defClass = object.type === 'fridge' ? 'fridge' : object.type === 'freezer' ? 'freezer' : ''
    return defClass ? standbyW(defClass) : 0
  }
  const rel = minute - running.startedAt
  if (rel < 0 || rel >= running.durationMin) return running.constantW ? standbyW(object.type) : 0
  if (running.kind === 'trace') {
    const w = running.powerW?.[rel]
    return typeof w === 'number' ? w : 0
  }
  if (running.kind === 'constant') return running.constantW ?? 0
  if (running.kind === 'fridge') {
    const w = running.powerW?.[rel]
    return typeof w === 'number' ? w : 0
  }
  return 0
}

export function totalPowerAt(world: { objects: ObjectState[] }, minute: number, library: TraceLibrary): number {
  let total = 0
  for (const obj of world.objects) total += objectPowerAt(obj, minute, library)
  return Math.round(total * 1000) / 1000
}

export function hashPowerRows(rows: TotalPowerRow[]): string {
  const h = createHash('sha256')
  for (const row of rows) h.update(`${row.minute},${row.w}\n`)
  return h.digest('hex')
}
