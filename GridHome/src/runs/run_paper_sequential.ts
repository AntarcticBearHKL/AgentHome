import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { ExperimentId, ExpJob } from './experiments'
import { experimentJobs } from './experiments'
import { appRoot } from '../paths'
import { keysForLabels } from './withKeys'

/**
 * Run the current paper one experiment at a time.  Each experiment uses all
 * supplied keys as a shared queue, then its packages are checked before the
 * next experiment starts.  No 90% guard: a key is used until the provider or
 * the 100% usage check stops it.
 *
 *   npx tsx src/runs/run_paper_sequential.ts --labels <key labels>
 */

interface Step {
  name: string
  exp: ExperimentId
  only?: string
  maxHomes?: number
}

const STEPS: Step[] = [
  { name: 'T9 support', exp: 'T9', only: 'Ours', maxHomes: 39 },
  { name: 'T12 support', exp: 'T12', only: 'Ours', maxHomes: 4 },
  { name: 'T1', exp: 'T1' },
  { name: 'T4', exp: 'T4' },
  { name: 'T5', exp: 'T5' },
  { name: 'T7', exp: 'T7' },
  { name: 'T8', exp: 'T8' },
  { name: 'T10', exp: 'T10' },
  { name: 'T11', exp: 'T11' },
  { name: 'T13', exp: 'T13' },
]

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

function selected(step: Step): ExpJob[] {
  let jobs = experimentJobs(step.exp)
  if (step.only) jobs = jobs.filter((j) => j.condition === step.only)
  if (step.maxHomes) {
    const homes = [...new Set(jobs.map((j) => `${j.houseId}|${j.date}`))].slice(0, step.maxHomes)
    const keep = new Set(homes)
    jobs = jobs.filter((j) => keep.has(`${j.houseId}|${j.date}`))
  }
  return jobs
}

function write(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function run(command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', env })
    child.on('error', reject)
    child.on('exit', (code) => resolve(code ?? 1))
  })
}

interface BadPackage { id: string; reason: string }

function validate(out: string, step: Step, jobs: ExpJob[]): BadPackage[] {
  const bad: BadPackage[] = []
  for (const job of jobs) {
    const dir = path.join(out, step.exp, 'jobs', job.id)
    const summaryFile = path.join(dir, 'summary.json')
    if (!fs.existsSync(summaryFile)) {
      bad.push({ id: job.id, reason: 'no summary.json' })
      continue
    }
    const s = JSON.parse(fs.readFileSync(summaryFile, 'utf8')) as {
      valid?: boolean; replay?: boolean; calls?: number; failedCalls?: number; reasons?: string[]
    }
    if (!s.valid) bad.push({ id: job.id, reason: `invalid (${(s.reasons ?? []).join('; ') || 'no reason'})` })
    if (s.replay !== true) bad.push({ id: job.id, reason: 'replay failed' })
    if ((s.calls ?? 0) > 0 && (s.failedCalls ?? 0) / (s.calls ?? 1) > 0.10) bad.push({ id: job.id, reason: 'failed calls > 10%' })
    if (!fs.existsSync(path.join(dir, 'validity.json'))) bad.push({ id: job.id, reason: 'no validity.json' })
  }
  return bad
}

async function main(): Promise<void> {
  const root = appRoot()
  const gridhome = root
  const out = path.resolve(arg('out', path.join(root, '..', 'experiments', 'exp'))!)
  const concurrency = Number(arg('concurrency', '4'))
  const labels = (arg('labels') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  const keys = keysForLabels(labels)
  const env = { ...process.env, GRIDHOME_API_KEYS: keys.join(',') }
  const tsx = path.join(gridhome, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const progressFile = path.join(out, 'SEQUENTIAL_PROGRESS.json')
  const progress: Array<Record<string, unknown>> = []

  console.log(`[paper-seq] out=${out}; labels=${labels.join(',')}; concurrency=${concurrency}/key`)
  for (const step of STEPS) {
    const jobs = selected(step)
    const started = new Date().toISOString()
    let toRun = jobs
    let attempt = 0
    let code = 0
    let bad: BadPackage[] = []
    for (;;) {
      console.log(`[paper-seq] >>> ${step.name}: ${toRun.length} jobs${attempt ? ` (retry ${attempt})` : ''}`)
      code = await run(process.execPath, [
        tsx, 'src/runs/exp.ts',
        '--exp', step.exp,
        '--ids', toRun.map((j) => j.id).join(','),
        '--out', out,
        '--concurrency', String(concurrency),
        '--guard', '100',
      ], gridhome, env)
      bad = validate(out, step, jobs)
      if (!bad.length) break
      if (attempt >= 2) {
        console.error(`[paper-seq] ${step.name} FAILED exit=${code}; ${bad.length} package problems after retries`)
        for (const b of bad.slice(0, 20)) console.error(`  ${b.id}: ${b.reason}`)
        throw new Error(`${step.name} did not pass validation`)
      }
      const retryIds = [...new Set(bad.map((b) => b.id))]
      console.log(`[paper-seq] ${step.name}: ${retryIds.length} invalid package(s); fresh retry ${attempt + 1}/2`)
      for (const id of retryIds) fs.rmSync(path.join(out, step.exp, 'jobs', id), { recursive: true, force: true })
      toRun = jobs.filter((j) => retryIds.includes(j.id))
      attempt += 1
    }
    const row = {
      step: step.name, exp: step.exp, jobs: jobs.length, exit: code,
      finished: new Date().toISOString(), started, failures: bad, retries: attempt,
    }
    progress.push(row)
    write(progressFile, progress)
    console.log(`[paper-seq] <<< ${step.name} OK (${jobs.length} valid/replay packages, ${attempt} retries)`)
  }

  console.log('[paper-seq] all runs validated; running analyses and figures')
  const code = await run(process.execPath, [
    tsx, 'src/runs/reproduce.ts',
    '--skip-run',
    '--out', out,
    '--labels', labels.join(','),
  ], gridhome, env)
  write(progressFile, [...progress, { step: 'analysis+figures', exit: code, finished: new Date().toISOString() }])
  if (code !== 0) throw new Error('analysis/figures failed')
  console.log('[paper-seq] DONE')
}

if (process.argv[1] && /run_paper_sequential\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
