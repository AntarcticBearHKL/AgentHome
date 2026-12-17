import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'

/**
 * Start the experiment runner with keys taken from the local OpenCode
 * credential store by account label.  The keys go only into the child
 * process environment (GRIDHOME_API_KEYS); they are never printed, written
 * to a file or placed on a command line.
 *
 *   npx tsx src/runs/withKeys.ts --labels first,second -- --exp T1 --guard 100
 */

export function keysForLabels(labels: string[], dbFile = path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db')): string[] {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const rows = db.prepare("SELECT label, value FROM credential WHERE integration_id = 'opencode-go'").all() as Array<{ label: string; value: string }>
    return labels.map((label) => {
      const row = rows.find((r) => r.label === label)
      if (!row) throw new Error(`No stored credential with label ${label}.`)
      const key = String((JSON.parse(row.value) as { key?: unknown }).key ?? '').trim()
      if (!key) throw new Error(`Stored credential ${label} has no key.`)
      return key
    })
  } finally {
    db.close()
  }
}

if (process.argv[1] && /withKeys\.ts$/.test(process.argv[1])) {
  const i = process.argv.indexOf('--labels')
  const sep = process.argv.indexOf('--')
  const labels = (process.argv[i + 1] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const rest = sep >= 0 ? process.argv.slice(sep + 1) : []
  const keys = keysForLabels(labels)
  console.log(`[withKeys] ${labels.length} keys loaded (${labels.join(', ')})`)
  const child = spawn(process.execPath, [...process.execArgv, path.join(__dirname, 'exp.ts'), ...rest], {
    stdio: 'inherit',
    env: { ...process.env, GRIDHOME_API_KEYS: keys.join(',') },
  })
  child.on('exit', (code) => { process.exitCode = code ?? 1 })
}
