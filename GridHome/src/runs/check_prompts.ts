import fs from 'node:fs'
import path from 'node:path'
import { TraceLibrary } from '../kernel/power'
import type { ChatMessage, ModelClient, RecordedCall } from '../agents/model'
import type { ConditionId } from '../agents/conditions'
import { runConditionDay, runOneShotDay } from '../agents/runCondition'
import { experimentsDir, traceLibraryFile } from '../paths'
import { experimentJobs, type ExperimentId, type ExpJob } from './experiments'
import { generateHousehold } from './households'

/**
 * Run stored household-days again with the stored model answers and compare every prompt the present
 * code sends with the stored one.  No model is called.
 *
 *   npx tsx src/runs/check_prompts.ts [--per 5] [--exp T14,T16]     --per: days per experiment, default all
 */

const STORED: Array<[paper: string, exp: ExperimentId, folder: string]> = [
  ['EX1', 'T1', 'exp/T1'], ['EX1, at home', 'T1N', 'magnitude_calib/n1/output/T1'], ['EX2', 'T4', 'exp/T4'],
  ['EX3', 'T5', 'exp/T5'], ['EX4', 'T8', 'exp/T8'], ['EX5', 'T7', 'exp/T7'], ['EX5, display only', 'T7D', 'exp/T7/display_only'],
  ['EX6', 'T10', 'exp/T10'], ['EX7', 'T14', 'exp/T14'], ['EX8', 'T9', 'exp/T9'], ['EX9', 'T11', 'exp/T11'],
  ['EX10', 'T12', 'exp/T12'], ['EX11', 'T13', 'exp/T13'], ['EX12', 'T15', 'EX15-holiday-prompt/output/T1'],
  ['EX13', 'T16', 'friction_F/EX7-F/output/T14'],
]

/** Why the day differs, or '' when every prompt is the same. */
export async function comparePrompts(job: ExpJob, stored: RecordedCall[], library: TraceLibrary): Promise<{ calls: number; problem: string }> {
  const config = generateHousehold(job.source, job.houseId, job.seed, job.date, job.source === 'LONDON' ? 'dev' : 'test')
  config.seed = job.seed
  let calls = 0
  let problem = ''
  const client: ModelClient = {
    name: 'stored answers',
    async chat(messages: ChatMessage[]) {
      const record = stored[calls++]
      if (!record) throw new Error('more calls than stored')
      if (!problem && JSON.stringify(messages) !== JSON.stringify(record.messages)) problem = `prompt of call ${calls} differs`
      if (record.failed) throw new Error(record.error)
      return record.response
    },
  }
  const options = {
    event: job.event, noMoneyLine: job.noMoneyLine, friction: job.friction,
    ...(job.policyBaselineKwh !== undefined ? { policy: { baselineKwh: job.policyBaselineKwh } } : {}),
  }
  try {
    if (job.condition === 'OneShot') await runOneShotDay(config, client, library, options)
    else await runConditionDay(config, job.condition as ConditionId, client, library, options)
  } catch (err) {
    problem ||= String((err as Error)?.message ?? err)
  }
  if (!problem && calls !== stored.length) problem = `${calls} calls instead of ${stored.length}`
  return { calls, problem }
}

async function main(): Promise<void> {
  const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined }
  const per = Number(arg('per') ?? Infinity)
  const only = arg('exp')?.split(',')
  const library = TraceLibrary.fromFile(traceLibraryFile())
  let wrong = 0
  for (const [paper, exp, folder] of STORED) {
    if (only && !only.includes(exp)) continue
    const dir = path.join(experimentsDir(), folder, 'jobs')
    const listed = new Map(experimentJobs(exp).map((j) => [j.id, j]))
    const ids = fs.readdirSync(dir).filter((id) => JSON.parse(fs.readFileSync(path.join(dir, id, 'summary.json'), 'utf8')).valid)
    const step = Math.max(1, Math.floor(ids.length / per))
    const picked = ids.filter((_, i) => i % step === 0).slice(0, per)
    let same = 0
    let calls = 0
    for (const id of picked) {
      const job = listed.get(id)
      const summary = JSON.parse(fs.readFileSync(path.join(dir, id, 'summary.json'), 'utf8')) as ExpJob
      const stored = fs.readFileSync(path.join(dir, id, 'llm.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x) as RecordedCall)
      const r = job
        ? await comparePrompts({ ...job, policyBaselineKwh: summary.policyBaselineKwh }, stored, library)
        : { calls: 0, problem: 'not in the job list' }
      calls += r.calls
      if (r.problem) { wrong++; console.log(`  ${id}: ${r.problem}`) } else same++
    }
    console.log(`${paper.padEnd(18)} ${exp.padEnd(4)} same prompts on ${same}/${picked.length} days, ${calls} calls`)
  }
  if (wrong) process.exitCode = 1
}

if (process.argv[1] && /check_prompts\.ts$/.test(process.argv[1])) {
  main().catch((err) => { console.error(err); process.exitCode = 1 })
}
