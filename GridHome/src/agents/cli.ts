import fs from 'node:fs'
import path from 'node:path'
import { demoHouse } from '../kernel/catalog'
import { TraceLibrary } from '../kernel/power'
import { runDay } from '../kernel/sim'
import { readConfig, readManifest, writeRunPackage, sha256File, manifestHashProblem } from '../kernel/package'
import type { HouseConfig } from '../kernel/types'
import { LLMController } from './controller'
import { frozenHashes, promptAndToolHashes } from '../runs/frozen'
import { scratchDir, traceLibraryFile } from '../paths'
import { DeepSeekClient, RecordingClient, ReplayClient, readRecordedCalls, writeRecordedCalls, sumUsage } from './model'

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

function has(name: string): boolean {
  return process.argv.includes(`--${name}`)
}

async function main(): Promise<void> {
  const replay = arg('replay')
  const tracePath = arg('traces', traceLibraryFile()) as string
  const library = fs.existsSync(tracePath) ? TraceLibrary.fromFile(tracePath) : TraceLibrary.empty()

  if (replay) {
    const config = readConfig(replay)
    const manifest = readManifest(replay)
    const problem = manifestHashProblem(manifest)
    if (problem) {
      console.error(problem)
      process.exitCode = 4
      return
    }
    const records = readRecordedCalls(path.join(replay, 'llm.jsonl'))
    const client = new ReplayClient(records)
    const maxCalls = manifest.controller?.maxCalls ?? 8
    const controller = new LLMController(config, client, {
      hawthorne: has('hawthorne'),
      maxCalls,
      monitor: undefined,
    })
    const result = await runDay(config, controller, library)
    const out = arg('out', replay.replace(/[\\/]$/, '') + '-replay') as string
    writeRunPackage(out, result, config)
    const expected = fs.readFileSync(path.join(replay, 'power.hash'), 'utf8').trim()
    console.log(JSON.stringify({
      out, expected, replay: result.powerHash, matches: result.powerHash === expected,
      calls: records.length, paused: result.paused ?? false, maxCalls,
    }, null, 2))
    if (result.powerHash !== expected) process.exitCode = 2
    return
  }

  const key = DeepSeekClient.resolveKey()
  if (!key) {
    console.error('No model API key found in GRIDHOME_API_KEY/OPENCODE_API_KEY/DEEPSEEK_API_KEY or opencode.db.')
    process.exitCode = 2
    return
  }
  const seed = Number(arg('seed', '20241124'))
  const date = arg('date', '2024-03-11') as string
  const out = arg('out', scratchDir('agent-day')) as string
  const maxCalls = Number(arg('max-calls', '8'))
  if (maxCalls !== 8) {
    console.error('The main condition requires exactly 8 tool calls per wake (D-22/D-55).')
    process.exitCode = 2
    return
  }
  let config: HouseConfig = demoHouse(seed, date)
  const configPath = arg('config')
  if (configPath) config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as HouseConfig
  if (has('one')) {
    config.people = config.people.slice(0, 1)
    config.positions = { [config.people[0]!.id]: config.rooms[0]!.id }
  }
  const inner = new DeepSeekClient({
    model: arg('model'),
    temperature: Number(arg('temperature', '0.7')),
    maxTokens: Number(arg('max-tokens', '4096')),
  })
  const recording = new RecordingClient(inner, arg('model', 'deepseek-v4.1-flash'), Number(arg('temperature', '0.7')))
  const controller = new LLMController(config, recording, {
    hawthorne: has('hawthorne'),
    maxCalls: Number(arg('max-calls', '8')),
  })
  const started = Date.now()
  const result = await runDay(config, controller, library)
  result.manifest.controller = {
    model: inner.modelName,
    temperature: inner.temperatureValue,
    maxCalls: 8,
    ...promptAndToolHashes(),
  }
  result.manifest.frozenFiles = frozenHashes()
  const usage = sumUsage(recording.records)
  result.audit.allowanceUsd = usage.allowanceUsd
  result.audit.listCostUsd = usage.listCostUsd
  writeRunPackage(out, result, config)
  writeRecordedCalls(path.join(out, 'llm.jsonl'), recording.records)
  const inputTokens = usage.inputTokens
  const outputTokens = usage.outputTokens
  console.log(JSON.stringify({
    out,
    runId: readManifest(out).runId,
    calls: recording.records.length,
    inputTokens,
    outputTokens,
    paused: result.paused ?? false,
    rejections: result.audit.rejections,
    bannedHits: result.audit.bannedHits,
    powerHash: result.powerHash,
    seconds: Math.round((Date.now() - started) / 1000),
  }, null, 2))
  if (result.paused) process.exitCode = 3
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
