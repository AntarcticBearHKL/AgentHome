import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { appRoot, dataFile, experimentsDir, fixture, traceLibraryFile } from './paths'

describe('paths', () => {
  it('finds the simulator folder and everything a run needs inside it', () => {
    const root = appRoot()
    expect(fs.existsSync(path.join(root, 'package.json'))).toBe(true)
    for (const f of [traceLibraryFile(), dataFile('maps', 'name_pool.csv'), dataFile('splits', 'atus_split.csv'),
      dataFile('lcl_price_events.csv'), dataFile('openmeteo', 'london_2013.json'), dataFile('work_start_distribution.csv'),
      fixture('x1b', 'jobs')]) {
      expect(fs.existsSync(f), f).toBe(true)
      expect(path.relative(root, f).startsWith('..'), f).toBe(false)
    }
    expect(experimentsDir()).toBe(path.resolve(root, '..', 'experiments'))
  })
  it('works from a parent folder, whatever that folder is called', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-'))
    for (const d of ['data/maps', 'src/kernel']) fs.mkdirSync(path.join(dir, 'GridHome', d), { recursive: true })
    expect(appRoot(dir)).toBe(path.join(dir, 'GridHome'))
    expect(appRoot(path.join(dir, 'GridHome', 'src', 'kernel'))).toBe(path.join(dir, 'GridHome'))
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
