import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dbPath = path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db')
if (!fs.existsSync(dbPath)) {
  console.error('opencode database not found')
  process.exit(1)
}

const db = new DatabaseSync(dbPath, { readOnly: true })
const row = db
  .prepare(
    "SELECT value FROM credential WHERE integration_id = 'opencode-go' AND active = 1 LIMIT 1",
  )
  .get()
db.close()

if (!row?.value) {
  console.error('no active opencode-go credential')
  process.exit(1)
}

let parsed
try {
  parsed = JSON.parse(String(row.value))
} catch {
  console.error('credential is not JSON')
  process.exit(1)
}

const apiKey = typeof parsed.key === 'string' ? parsed.key : ''
if (!apiKey) {
  console.error('credential has no key')
  process.exit(1)
}

const base = process.env.GRIDHOME_USER_DATA || process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
const dir = process.env.GRIDHOME_USER_DATA || path.join(base, 'GridHome')
fs.mkdirSync(dir, { recursive: true })

const settings = {
  baseUrl: 'https://opencode.ai/inference/go/openai/v1',
  model: 'deepseek-v4.1-flash',
  reasoningEffort: 'low',
  apiKey,
}

const target = path.join(dir, 'settings.json')
fs.writeFileSync(target, JSON.stringify(settings, null, 2), 'utf8')
console.log(`settings written: ${target}`)
console.log(`key present: ${apiKey.length} chars`)
