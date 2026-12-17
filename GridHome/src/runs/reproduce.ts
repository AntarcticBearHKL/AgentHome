import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { headCommit } from './git'
import { appRoot } from '../paths'
import { keysForLabels } from './withKeys'

/**
 * One command for the whole study: run every experiment in the paper, then every
 * analysis, then the paper figures, and write a summary.
 *
 *   npx tsx src/runs/reproduce.ts --out ../experiments/repro1 --labels first,second
 *
 * Options
 *   --out DIR            results folder (default ../experiments/exp). A new folder gives a
 *                        clean reproduction; an existing one resumes (finished days are kept).
 *   --labels A,B         OpenCode account labels whose keys are used (default: the active key
 *                        or GRIDHOME_API_KEYS). Keys go only into the child environment.
 *   --exps LIST          experiment ids (default: the paper set below).
 *   --skip-late          leave out T10 and T11 and the T12 days T11 needs.
 *   --concurrency N      workers per key (default 12)
 *   --guard P            stop using a key at P % of its weekly or monthly quota (default 100)
 *   --timeout-min M      per household-day (default 180)
 *   --figs DIR           where the paper figures go (default <out>/figs)
 *   --skip-run / --skip-eval / --skip-figs   leave out a stage
 *   --allow-dirty        run although the working tree has uncommitted changes
 *   --dry-run            print the plan without running anything
 */

/** New experiment names. */
export const EXPERIMENT_NAMES: Record<string, string> = {
  T1: 'bank holiday',
  T2: 'clock change',
  T3: 'overcast day',
  T4: 'stay-at-home',
  T5: 'robustness',
  T6: 'overcast + light',
  T7: 'price display',
  T8: 'fictitious event',
  T9: 'ordinary days',
  T10: 'price display (original)',
  T11: 'energy blindness',
  T12: 'REFIT ordinary days (support for T11)',
  T13: 'one-shot household schedule vs ReAct (10 illustrative days)',
}

/** T2, T3 and T6 are not in the paper; run them with --exps. */
export const PAPER_EXPS = ['T1', 'T4', 'T5', 'T7', 'T8', 'T13']

export interface Step { name: string; cmd: string; args: string[]; cwd: string; env?: Record<string, string> }

function arg(argv: string[], name: string, fallback?: string): string | undefined {
  const i = argv.indexOf(`--${name}`)
  return i >= 0 ? argv[i + 1] : fallback
}

function python(root: string): string {
  const venv = path.join(root, 'analysis', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  return fs.existsSync(venv) ? venv : 'python'
}

/** The ordered list of steps for the given options (pure; tested). */
export function plan(argv: string[], root = appRoot()): { out: string; figs: string; steps: Step[] } {
  const out = path.resolve(arg(argv, 'out', path.join(root, '..', 'experiments', 'exp'))!)
  const figs = path.resolve(arg(argv, 'figs', path.join(out, 'figs'))!)
  const exps = (arg(argv, 'exps') ?? PAPER_EXPS.join(',')).split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  const withLate = !argv.includes('--skip-late')
  const common = [
    '--out', out,
    '--concurrency', arg(argv, 'concurrency', '12')!,
    '--guard', arg(argv, 'guard', '100')!,
    '--timeout-min', arg(argv, 'timeout-min', '180')!,
    ...(argv.includes('--allow-dirty') ? ['--allow-dirty'] : []),
  ]
  const gridhome = root
  const tsx = [path.join(gridhome, 'node_modules', 'tsx', 'dist', 'cli.mjs')]
  const run = (name: string, extra: string[]): Step => ({ name, cmd: process.execPath, args: [...tsx, 'src/runs/exp.ts', ...extra, ...common], cwd: gridhome })
  const steps: Step[] = []
  if (!argv.includes('--skip-run')) {
    // T9: the ordinary ATUS days of the first 39 households (T4 and T11 are paired with them).
    if (exps.includes('T4') || withLate) steps.push(run('run T9 ordinary days (first 39 households)', ['--exp', 'T9', '--only', 'Ours', '--max-homes', '39']))
    if (withLate) {
      // T11 also uses the four ordinary days of the first T12 house.
      steps.push(run('run T12 ordinary days for T11', ['--exp', 'T12', '--only', 'Ours', '--max-homes', '4']))
      steps.push(run('run T10 and T11', ['--exp', 'T10,T11']))
    }
    steps.push(run(`run ${exps.join(', ')}`, ['--exp', exps.join(',')]))
  }
  const py = python(root)
  const pipeline = path.join(root, 'analysis')
  const env = { GRIDHOME_EXP_DIR: out, PYTHONPATH: '.' }
  const ev = (name: string, mod: string, extra: string[] = []): Step => ({ name, cmd: py, args: ['-m', mod, ...extra], cwd: pipeline, env })
  if (!argv.includes('--skip-eval')) {
    steps.push(ev('analyse T1-T5 and robustness', 'eval.events_eval'))
    if (exps.includes('T1')) steps.push(ev('CREST holiday baseline (T1)', 'eval.crest_holiday'))
    steps.push(ev('exploratory analyses', 'eval.explore_events'))
    if (exps.includes('T6') || exps.includes('T7')) steps.push(ev('analyse follow-ups T6, T7', 'eval.t6t7_eval'))
    if (exps.includes('T8')) steps.push(ev('analyse fictitious event T8', 'eval.t8_eval'))
    if (exps.includes('T13')) steps.push(ev('describe T13 one-shot vs ReAct', 'eval.t13_eval'))
    steps.push(ev('paper numbers (wakes, calls, validity)', 'eval.paper_numbers'))
    if (withLate) steps.push(ev('analyse T10 and T11 (late series)', 'eval.exp_eval'))
  }
  if (!argv.includes('--skip-figs')) steps.push(ev('paper figures', 'eval.paper_figs', [figs]))
  return { out, figs, steps }
}

function summary(out: string, root: string, done: Array<{ step: Step; status: number; seconds: number }>): string {
  const read = (f: string) => {
    try { return JSON.parse(fs.readFileSync(path.join(out, f), 'utf8')) as Record<string, unknown> } catch { return null }
  }

  const lines = [
    '# Reproduction summary', '',
    `- Commit: ${headCommit(root)}`,
    `- Results: ${out}`,
    `- Finished: ${new Date().toISOString()}`, '',
    '| Step | Exit | Minutes |', '|---|---:|---:|',
    ...done.map((d) => `| ${d.step.name} | ${d.status} | ${(d.seconds / 60).toFixed(1)} |`), '',
  ]
  for (const [file, key] of [['EVENTS.json', 'verdicts'], ['T6T7.json', 'verdicts'], ['T8.json', 'verdicts']] as const) {
    const j = read(file)
    if (j?.[key]) lines.push(`## ${file}`, '', '```json', JSON.stringify(j[key], null, 1), '```', '')
  }
  const n = read('PAPER_NUMBERS.json')
  if (n) lines.push('## PAPER_NUMBERS.json', '', '```json', JSON.stringify({ validity: Object.fromEntries(Object.entries(n.validity as Record<string, { days: number; valid: number }>).map(([k, v]) => [k, `${v.valid}/${v.days}`])), wakes: (n.wakes as Record<string, unknown>)?.share_percent, calls: n.calls }, null, 1), '```', '')
  return lines.join('\n')
}

function main(): void {
  const argv = process.argv.slice(2)
  const root = appRoot()
  const { out, figs, steps } = plan(argv, root)
  console.log(`[reproduce] results ${out}; figures ${figs}; ${steps.length} steps`)
  steps.forEach((s, i) => console.log(`  ${i + 1}. ${s.name}`))
  console.log('[reproduce] experiments:')
  for (const [k, v] of Object.entries(EXPERIMENT_NAMES)) console.log(`  ${k.padEnd(4)} ${v}`)
  if (argv.includes('--dry-run')) return
  fs.mkdirSync(out, { recursive: true })
  const labels = arg(argv, 'labels')?.split(',').map((s) => s.trim()).filter(Boolean)
  const keyEnv = labels?.length ? { GRIDHOME_API_KEYS: keysForLabels(labels).join(',') } : {}
  if (labels?.length) console.log(`[reproduce] keys from ${labels.join(', ')}`)
  const done: Array<{ step: Step; status: number; seconds: number }> = []
  for (const step of steps) {
    console.log(`[reproduce] >>> ${step.name}`)
    const t0 = Date.now()
    const r = spawnSync(step.cmd, step.args, { cwd: step.cwd, stdio: 'inherit', env: { ...process.env, ...keyEnv, ...(step.env ?? {}) } })
    const status = r.status ?? 1
    done.push({ step, status, seconds: (Date.now() - t0) / 1000 })
    console.log(`[reproduce] <<< ${step.name}: exit ${status}`)
    if (status !== 0 && step.name.startsWith('run')) {
      console.log('[reproduce] a run step failed; stopping before the analyses')
      break
    }
  }
  const file = path.join(out, 'REPRODUCE.md')
  fs.writeFileSync(file, summary(out, root, done) + '\n', 'utf8')
  console.log(`[reproduce] summary written to ${file}`)
  process.exitCode = done.some((d) => d.status !== 0) ? 1 : 0
}

if (process.argv[1] && /reproduce\.ts$/.test(process.argv[1])) main()
