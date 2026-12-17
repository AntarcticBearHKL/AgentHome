import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { TraceLibrary, TraceLibraryError } from './power'

describe('D1 full trace library cache check', () => {
  it('refuses a cache whose count does not match the full library manifest', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridhome-d1-'))
    const cache = path.join(dir, 'trace_library.json')
    fs.writeFileSync(cache, JSON.stringify([{ trace_id: 'a' }]))
    fs.writeFileSync(path.join(dir, 'trace_library.manifest.json'), JSON.stringify({
      count: 2, cache_sha256: 'bad', full_sha256: 'full',
    }))
    expect(() => TraceLibrary.fromFile(cache)).toThrow(TraceLibraryError)
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('records the full library hash next to the cache hash', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridhome-d1b-'))
    const cache = path.join(dir, 'trace_library.json')
    const raw = JSON.stringify([{ trace_id: 'a' }])
    fs.writeFileSync(cache, raw)
    const sha = require('node:crypto').createHash('sha256').update(raw).digest('hex')
    fs.writeFileSync(path.join(dir, 'trace_library.manifest.json'), JSON.stringify({
      count: 1, cache_sha256: sha, full_sha256: 'full-library-hash',
    }))
    const library = TraceLibrary.fromFile(cache)
    expect(library.hash).toBe(sha)
    expect(library.fullHash).toBe('full-library-hash')
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
