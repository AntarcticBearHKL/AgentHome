import fs from 'node:fs'
import path from 'node:path'
import { appRoot } from '../paths'

export type HouseholdSource = 'ATUS' | 'REFIT' | 'CASAS' | 'LCL' | 'LONDON'

const FILES: Record<Exclude<HouseholdSource, 'LONDON'>, string> = {
  ATUS: 'data/splits/atus_split.csv',
  REFIT: 'data/splits/refit_split.csv',
  CASAS: 'data/splits/casas_split.csv',
  LCL: 'data/splits/lcl_split.csv',
}

/** Repository root, independent of the current working directory. */
function normaliseId(source: HouseholdSource, houseId: string): string {
  let id = houseId.trim()
  if (source === 'ATUS') id = id.replace(/^ATUS-/, '')
  if (source === 'REFIT') {
    const m = /(\d+)/.exec(id)
    if (m) id = `REFIT${m[1]!.padStart(2, '0')}`
  }
  return id
}

export function readSplit(source: HouseholdSource, root = appRoot()): Map<string, string> | null {
  if (source === 'LONDON') return null
  const file = path.join(root, FILES[source])
  if (!fs.existsSync(file)) return null
  const out = new Map<string, string>()
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).slice(1)) {
    const [id, split] = line.split(',')
    if (id && split) out.set(id.trim(), split.trim())
  }
  return out
}

export class TestSplitError extends Error {}

/**
 * R1: no entry point may simulate a household from the 70% test split before
 * the experiment is frozen.  An unknown household is refused as well.
 */
export function assertDevHousehold(source: HouseholdSource, houseId: string, root = appRoot()): void {
  if (source === 'LONDON') return
  const split = readSplit(source, root)
  if (!split) throw new TestSplitError(`No split file for ${source}; refusing to simulate ${houseId}.`)
  const id = normaliseId(source, houseId)
  const value = split.get(id)
  if (value !== 'dev') {
    throw new TestSplitError(`${id} is in the ${value ?? 'unknown'} split; only development households may be simulated before freeze.`)
  }
}

export function devIds(source: HouseholdSource, root = appRoot()): string[] {
  const split = readSplit(source, root)
  if (!split) return []
  return [...split.entries()].filter(([, s]) => s === 'dev').map(([id]) => id).sort()
}
