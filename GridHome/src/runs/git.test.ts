import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { headCommit, treeIsClean } from './git'

describe('real-run git guard (FIX-GOAL-5)', () => {
  it('reports a dirty tree, then clean after a commit, looking only at the given folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridhome-git-'))
    const git = (...args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
    expect(git('init').status).toBe(0)
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
    expect(treeIsClean(dir)).toBe(false)
    git('add', 'a.txt')
    git('-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-m', 'one')
    expect(treeIsClean(dir)).toBe(true)
    expect(headCommit(dir)).toMatch(/^[0-9a-f]{40}$/)
    // Files outside the simulator folder do not count.
    fs.mkdirSync(path.join(dir, 'GridHome'))
    fs.mkdirSync(path.join(dir, 'experiments'))
    fs.writeFileSync(path.join(dir, 'experiments', 'REPORT.md'), 'report\n')
    expect(treeIsClean(path.join(dir, 'GridHome'))).toBe(true)
    fs.writeFileSync(path.join(dir, 'GridHome', 'b.txt'), 'dirty\n')
    expect(treeIsClean(path.join(dir, 'GridHome'))).toBe(false)
    fs.rmSync(dir, { recursive: true, force: true })
  }, 30_000) // six git processes; under a full parallel test run they can take over 5 s
})
