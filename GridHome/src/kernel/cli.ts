import fs from 'node:fs'
import path from 'node:path'
import { demoHouse } from './catalog'
import { ScriptPolicy } from './scriptPolicy'
import { TraceLibrary } from './power'
import { runAndWrite, replayRunDir, readManifest } from './package'
import type { HouseConfig } from './types'
import { scratchDir, traceLibraryFile } from '../paths'

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

async function main(): Promise<void> {
  const replay = arg('replay')
  if (replay) {
    const r = await replayRunDir(replay)
    console.log(JSON.stringify(r, null, 2))
    if (!r.matches) process.exitCode = 2
    return
  }
  const seed = Number(arg('seed', '20241124'))
  const date = arg('date', '2024-03-11') as string
  const out = arg('out', scratchDir('script-day')) as string
  const tracePath = arg('traces', traceLibraryFile()) as string
  let config: HouseConfig = demoHouse(seed, date)
  const configPath = arg('config')
  if (configPath) config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as HouseConfig
  const library = fs.existsSync(tracePath) ? TraceLibrary.fromFile(tracePath) : TraceLibrary.empty()
  const result = await runAndWrite(config, new ScriptPolicy(), out, library)
  const manifest = readManifest(out)
  console.log(JSON.stringify({
    runDir: out,
    runId: manifest.runId,
    traceLibrary: library.size ? `${library.size} traces` : 'synthetic fallback',
    powerHash: result.powerHash,
    rejections: result.audit.rejections,
    events: result.events.length,
    activity: result.activity.length,
  }, null, 2))
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
