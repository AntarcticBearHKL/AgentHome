import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { PublicSettings, ReasoningEffort, SettingsPatch } from '../shared/types'

const DEFAULTS = {
  baseUrl: 'https://opencode.ai/inference/go/openai/v1',
  model: 'deepseek-v4.1-flash',
  reasoningEffort: 'low' as ReasoningEffort,
}

type Stored = {
  baseUrl: string
  model: string
  reasoningEffort: ReasoningEffort
  apiKey?: string
}

function isEffort(value: unknown): value is ReasoningEffort {
  return value === 'low' || value === 'high' || value === 'max'
}

export class SettingsStore {
  private readonly dir: string
  private readonly plain: string
  private readonly encrypted: string
  private data: Stored

  constructor() {
    this.dir = app.getPath('userData')
    fs.mkdirSync(this.dir, { recursive: true })
    this.plain = path.join(this.dir, 'settings.json')
    this.encrypted = path.join(this.dir, 'settings.enc')
    this.data = this.load()
  }

  private load(): Stored {
    try {
      if (fs.existsSync(this.encrypted) && safeStorage.isEncryptionAvailable()) {
        const encoded = fs.readFileSync(this.encrypted, 'utf8').trim()
        const json = safeStorage.decryptString(Buffer.from(encoded, 'base64'))
        return this.normalize(JSON.parse(json) as Partial<Stored>)
      }
    } catch {
      // fall through to plaintext / environment
    }

    try {
      if (fs.existsSync(this.plain)) {
        const parsed = JSON.parse(fs.readFileSync(this.plain, 'utf8')) as Partial<Stored>
        const normalized = this.normalize(parsed)
        this.persist(normalized)
        try {
          fs.unlinkSync(this.plain)
        } catch {
          // ignore
        }
        return normalized
      }
    } catch {
      // fall through to environment
    }

    const fromEnv = process.env.OPENCODE_API_KEY?.trim()
    return this.normalize(fromEnv ? { apiKey: fromEnv } : {})
  }

  private normalize(partial: Partial<Stored>): Stored {
    return {
      baseUrl:
        typeof partial.baseUrl === 'string' && partial.baseUrl.trim() !== ''
          ? partial.baseUrl.trim().replace(/\/+$/, '')
          : DEFAULTS.baseUrl,
      model:
        typeof partial.model === 'string' && partial.model.trim() !== ''
          ? partial.model.trim()
          : DEFAULTS.model,
      reasoningEffort: isEffort(partial.reasoningEffort)
        ? partial.reasoningEffort
        : DEFAULTS.reasoningEffort,
      apiKey:
        typeof partial.apiKey === 'string' && partial.apiKey.trim() !== ''
          ? partial.apiKey.trim()
          : undefined,
    }
  }

  private persist(data: Stored): void {
    const json = JSON.stringify(data)
    if (safeStorage.isEncryptionAvailable()) {
      const encoded = safeStorage.encryptString(json).toString('base64')
      fs.writeFileSync(this.encrypted, encoded, 'utf8')
      return
    }
    fs.writeFileSync(this.plain, json, 'utf8')
  }

  get(): Stored {
    return { ...this.data }
  }

  publicSettings(): PublicSettings {
    return {
      baseUrl: this.data.baseUrl,
      model: this.data.model,
      reasoningEffort: this.data.reasoningEffort,
      hasKey: Boolean(this.data.apiKey),
      source: this.data.apiKey ? 'settings' : 'none',
    }
  }

  update(patch: SettingsPatch): PublicSettings {
    const next: Stored = { ...this.data }
    if (typeof patch.baseUrl === 'string' && patch.baseUrl.trim() !== '') {
      next.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '')
    }
    if (typeof patch.model === 'string' && patch.model.trim() !== '') {
      next.model = patch.model.trim()
    }
    if (isEffort(patch.reasoningEffort)) {
      next.reasoningEffort = patch.reasoningEffort
    }
    if (typeof patch.apiKey === 'string' && patch.apiKey.trim() !== '') {
      next.apiKey = patch.apiKey.trim()
    }
    this.data = next
    this.persist(this.data)
    return this.publicSettings()
  }
}
