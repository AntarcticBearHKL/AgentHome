import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const CACHE_MS = 15_000

function databasePath(): string {
  return path.join(os.homedir(), '.local', 'share', 'opencode', 'opencode.db')
}

/**
 * Reads the currently active OpenCode Go credential from the local OpenCode
 * database. The key is kept in memory only; it is never written to the app's
 * settings, renderer, logs or run bundles.
 */
export class OpenCodeCredentialStore {
  private cached: { key: string; at: number } | null = null

  getActiveKey(): string | null {
    if (this.cached && Date.now() - this.cached.at < CACHE_MS) return this.cached.key

    const file = databasePath()
    if (!fs.existsSync(file)) return this.cached?.key ?? null

    let db: DatabaseSync | null = null
    try {
      db = new DatabaseSync(file, { readOnly: true })
      const row = db
        .prepare(
          "SELECT value FROM credential WHERE integration_id = 'opencode-go' AND active = 1 LIMIT 1",
        )
        .get() as { value?: unknown } | undefined
      const value = typeof row?.value === 'string' ? row.value : ''
      if (value === '') return this.cached?.key ?? null
      const parsed = JSON.parse(value) as { key?: unknown }
      const key = typeof parsed.key === 'string' ? parsed.key.trim() : ''
      if (key === '') return this.cached?.key ?? null
      this.cached = { key, at: Date.now() }
      return key
    } catch {
      return this.cached?.key ?? null
    } finally {
      try {
        db?.close()
      } catch {
        // ignore
      }
    }
  }

  invalidate(): void {
    this.cached = null
  }
}
