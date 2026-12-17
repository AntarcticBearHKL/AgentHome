import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assertDevHousehold, devIds, readSplit, TestSplitError } from './splits'

describe('R1 development-split guard', () => {
  it('refuses REFIT01 (test) and accepts REFIT04 (dev)', () => {
    expect(() => assertDevHousehold('REFIT', 'REFIT01')).toThrow(TestSplitError)
    expect(() => assertDevHousehold('REFIT', 'REFIT04')).not.toThrow()
    expect(() => assertDevHousehold('REFIT', 'refit 4')).not.toThrow()
  })

  it('refuses an unknown household rather than guessing', () => {
    expect(() => assertDevHousehold('REFIT', 'REFIT99')).toThrow(/unknown split/)
  })

  it('includes the four development REFIT homes', () => {
    expect(devIds('REFIT')).toEqual(['REFIT04', 'REFIT07', 'REFIT08', 'REFIT21'])
  })

  it('refuses ATUS test cases and accepts dev cases', () => {
    expect(() => assertDevHousehold('ATUS', 'ATUS-20240101240005')).toThrow(TestSplitError)
    expect(() => assertDevHousehold('ATUS', 'ATUS-20240101240107')).not.toThrow()
  })

  it('does not create a run directory when the guard fails', () => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'gridhome-r1-'))
    const target = path.join(out, 'REFIT01')
    expect(() => {
      assertDevHousehold('REFIT', 'REFIT01')
      fs.mkdirSync(target, { recursive: true })
    }).toThrow()
    expect(fs.existsSync(target)).toBe(false)
    fs.rmSync(out, { recursive: true, force: true })
  })

  it('reads the frozen split files', () => {
    expect(readSplit('REFIT')?.get('REFIT07')).toBe('dev')
    expect(readSplit('CASAS')?.get('mv001')).toBeUndefined()
  })

})
