import fs from 'node:fs'
import path from 'node:path'
import { sha256File } from '../kernel/package'
import { appRoot } from '../paths'

export const FROZEN_FILES = [
  'data/maps/atus_map.csv',
  'data/maps/casas_map.csv',
  'data/maps/cycle_params.csv',
  'data/maps/perception_bins.csv',
  'data/maps/daylight_bins.csv',
  'data/maps/appliance_map.csv',
  'data/maps/split_params.csv',
  'data/maps/name_pool.csv',
  'data/maps/g1_activity_devices.csv',
  'data/splits/atus_split.csv',
  'data/splits/refit_split.csv',
  'data/splits/lcl_split.csv',
  'data/traces/trace_library.json',
  'data/traces/trace_library.manifest.json',
  'data/work_start_distribution.csv',
]

/** Hashes of the input files, keyed by their path inside the simulator folder. */
export function frozenHashes(): Record<string, string> {
  const root = appRoot()
  const out: Record<string, string> = {}
  for (const rel of FROZEN_FILES) {
    const file = path.join(root, rel)
    if (fs.existsSync(file)) out[rel] = sha256File(file)
  }
  return out
}

export function promptAndToolHashes(): { promptHash: string; toolsHash: string } {
  const root = path.join(appRoot(), 'src', 'agents')
  return {
    promptHash: sha256File(path.join(root, 'prompt.ts')),
    toolsHash: sha256File(path.join(root, 'tools.ts')),
  }
}
