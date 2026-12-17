import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { demoHouse } from '../kernel/catalog'
import { runDay } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { writeRunPackage, readManifest, replayRunDir, sha256File } from '../kernel/package'
import { LLMController } from './controller'
import type { ChatResponse, ModelClient } from './model'

class Fake implements ModelClient {
  name = 'fake'
  async chat(): Promise<ChatResponse> {
    return { content: '', reasoning: '', toolCalls: [{ id: 'a', name: 'do', arguments: JSON.stringify({ activity: 'sleep', minutes: 1440, intent: 'rest' }) }] }
  }
}

describe('F6 manifest and replay', () => {
  it('replays from the manifest without override parameters', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gridhome-f6-'))
    const c = demoHouse(61)
    c.people = [c.people[0]!]
    const result = await runDay(c, new LLMController(c, new Fake()), TraceLibrary.empty())
    result.manifest.controller = {
      model: 'fake', temperature: 0.7, maxCalls: 8,
      promptHash: sha256File(path.resolve(process.cwd(), 'src/agents/prompt.ts')),
      toolsHash: sha256File(path.resolve(process.cwd(), 'src/agents/tools.ts')),
    }
    writeRunPackage(dir, result, c)
    const replay = await replayRunDir(dir)
    expect(replay.matches).toBe(true)
    expect(replay.error).toBeUndefined()
    // Corrupt the prompt hash in the manifest: replay must refuse.
    const manifest = readManifest(dir)
    manifest.controller!.promptHash = '2'.repeat(64)
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest))
    const bad = await replayRunDir(dir)
    expect(bad.matches).toBe(false)
    expect(bad.error).toMatch(/Hash mismatch/)
    fs.rmSync(dir, { recursive: true, force: true })
  })
})
