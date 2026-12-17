import fs from 'node:fs'
import path from 'node:path'

/**
 * Where things are on disk.  The simulator folder holds everything a run
 * needs (`data/`, `fixtures/`, `analysis/`); results go to the sibling folder
 * `experiments/`.  GRIDHOME_HOME and GRIDHOME_EXPERIMENTS override both.
 */
function isHome(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'data', 'maps')) && fs.existsSync(path.join(dir, 'src', 'kernel'))
}

function findUp(start: string): string | null {
  let dir = path.resolve(start)
  for (let i = 0; i < 8; i++) {
    if (isHome(dir)) return dir
    if (isHome(path.join(dir, 'GridHome'))) return path.join(dir, 'GridHome')
    const up = path.dirname(dir)
    if (up === dir) return null
    dir = up
  }
  return null
}

/** The simulator folder (the one with `src/` and `data/`). */
export function appRoot(start = process.cwd()): string {
  const given = process.env['GRIDHOME_HOME']
  if (given) return path.resolve(given)
  const here = typeof __dirname === 'string' ? findUp(__dirname) : null
  return findUp(start) ?? here ?? path.resolve(start)
}

/** A file in the processed input data, e.g. `dataFile('maps', 'name_pool.csv')`. */
export function dataFile(...parts: string[]): string {
  return path.join(appRoot(), 'data', ...parts)
}

/** Stored run packages used by the tests and the demo view. */
export function fixture(...parts: string[]): string {
  return path.join(appRoot(), 'fixtures', ...parts)
}

export function traceLibraryFile(): string {
  return process.env['GRIDHOME_TRACE_LIBRARY'] || dataFile('traces', 'trace_library.json')
}

/** Results folder: `experiments/` next to the simulator folder. */
export function experimentsDir(): string {
  const given = process.env['GRIDHOME_EXPERIMENTS']
  return given ? path.resolve(given) : path.resolve(appRoot(), '..', 'experiments')
}

/** Throwaway output of single demo runs; not under version control. */
export function scratchDir(...parts: string[]): string {
  return path.join(appRoot(), 'out', 'runs', ...parts)
}
