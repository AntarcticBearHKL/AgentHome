import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { manifestHashProblem } from './package'
import type { RunManifest } from './types'

describe('hashes stored with a run', () => {
  it('ignores line ends and nothing else', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-hash-'))
    const sha = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
    const manifest = { frozenFiles: { 'a.ts': sha('one\ntwo\n') } } as unknown as RunManifest
    for (const text of ['one\ntwo\n', 'one\r\ntwo\r\n']) {
      fs.writeFileSync(path.join(dir, 'a.ts'), text)
      expect(manifestHashProblem(manifest, dir)).toBeNull()
    }
    fs.writeFileSync(path.join(dir, 'a.ts'), 'one\nthree\n')
    expect(manifestHashProblem(manifest, dir)).toContain('a.ts')
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
