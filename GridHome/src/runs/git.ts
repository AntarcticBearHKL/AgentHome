import { spawnSync } from 'node:child_process'

export function headCommit(root: string): string {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  return (r.stdout ?? '').trim()
}

/**
 * A real model run needs a clean simulator folder, so the commit stored with
 * every household-day identifies the code and data that produced it.  Only
 * `root` is checked: results, papers and other folders next to it do not matter.
 */
export function treeIsClean(root: string): boolean {
  const r = spawnSync('git', ['status', '--porcelain', '--', '.'], { cwd: root, encoding: 'utf8' })
  return !(r.stdout ?? '').trim()
}
