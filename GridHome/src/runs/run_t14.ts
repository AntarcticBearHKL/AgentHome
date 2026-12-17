import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { experimentJobs, type ExpJob } from './experiments'
import { appRoot } from '../paths'
import { keysForLabels } from './withKeys'

/**
 * T14 (EX7) and T16 (EX13), 96 household-days each:
 *   1. the 24 control arms (also the reward baseline),
 *   2. the 72 treatment arms with the household baselines,
 *   3. package validation and retries,
 *   4. T14 only: policy_eval.py, which writes T14/POLICY.json and T14/POLICY.md.
 *
 *   npx tsx src/runs/run_t14.ts [--exp T16] --labels <key labels> --concurrency 4
 */

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

function run(cmd: string, args: string[], cwd: string, env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, stdio: 'inherit', env })
    child.on('error', reject)
    child.on('exit', (code) => resolve(code ?? 1))
  })
}

function windowKwh(dir: string): number {
  const file = path.join(dir, 'power_total.jsonl')
  if (!fs.existsSync(file)) return 0
  let wh = 0
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    const r = JSON.parse(line) as { minute: number; w: number }
    if (r.minute >= 780 && r.minute < 960) wh += r.w
  }
  return wh / 60 / 1000
}

function badPackages(out: string, exp: string, jobs: ExpJob[]): Array<{ id: string; reason: string }> {
  const bad: Array<{ id: string; reason: string }> = []
  for (const job of jobs) {
    const dir = path.join(out, exp, 'jobs', job.id)
    const sf = path.join(dir, 'summary.json')
    if (!fs.existsSync(sf)) {
      bad.push({ id: job.id, reason: 'no summary.json' })
      continue
    }
    const s = JSON.parse(fs.readFileSync(sf, 'utf8')) as {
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
  const env = { ...process.env, GRIDHOME_API_KEYS: keysForLabels(labels).join(',') }
  const tsx = path.join(gridhome, 'node_modules', 'tsx', 'dist', 'cli.mjs')
  const exp = arg('exp', 'T14') === 'T16' ? 'T16' : 'T14'
  const jobs = experimentJobs(exp)
  const control = jobs.filter((j) => j.condition === 'P1C')
  const treatment = jobs.filter((j) => j.condition !== 'P1C')
  console.log(`[t14] ${jobs.length} household-days: ${control.length} control + ${treatment.length} treatment`)

  const base = (extra: string[]) => [
    tsx, 'src/runs/exp.ts', '--exp', exp, '--out', out,
    '--concurrency', String(concurrency), '--guard', '100', '--timeout-min', '60', ...extra,
  ]
  const runStep = async (name: string, selected: ExpJob[], extra: string[]) => {
    let toRun = selected
    for (let attempt = 0; ; attempt++) {
      const args = base(attempt === 0 ? extra : [...extra, '--ids', toRun.map((j) => j.id).join(',')])
      console.log(`[t14] >>> ${name}${attempt ? ` retry ${attempt}/2` : ''}: ${toRun.length} jobs`)
      await run(process.execPath, args, gridhome, env)
      const bad = badPackages(out, exp, selected)
      if (!bad.length) {
        console.log(`[t14] <<< ${name} OK`)
        return
      }
      if (attempt >= 2) {
        for (const b of bad) console.error(`  ${b.id}: ${b.reason}`)
        throw new Error(`${name} did not pass validation`)
      }
      const ids = [...new Set(bad.map((b) => b.id))]
      console.log(`[t14] ${name}: ${ids.length} bad package(s); fresh retry`)
      for (const id of ids) fs.rmSync(path.join(out, exp, 'jobs', id), { recursive: true, force: true })
      toRun = selected.filter((j) => ids.includes(j.id))
    }
  }

  await runStep('control', control, ['--only', 'P1C'])

  const baselines: Record<string, number> = {}
  for (const job of control) baselines[job.houseId] = windowKwh(path.join(out, exp, 'jobs', job.id))
  const baselineFile = path.join(out, exp, 'baselines.json')
  fs.mkdirSync(path.dirname(baselineFile), { recursive: true })
  fs.writeFileSync(baselineFile, JSON.stringify(baselines, null, 2) + '\n', 'utf8')
  console.log('[t14] baselines', baselines)

  await runStep('treatment', treatment, ['--only', 'P1A,P1P,P1R', '--baselines', baselineFile])

  if (exp !== 'T14') return
  const python = path.join(root, 'analysis', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const pipeline = path.join(root, 'analysis')
  console.log('[t14] >>> policy_eval')
  const code = await run(python, ['-m', 'eval.policy_eval'], pipeline, {
    ...process.env, GRIDHOME_EXP_DIR: out, PYTHONPATH: '.',
  })
  if (code !== 0) throw new Error(`policy_eval failed (${code})`)
  console.log(`[t14] <<< policy_eval OK; see ${path.join(out, 'T14', 'POLICY.md')}`)
}

if (process.argv[1] && /run_t14\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
