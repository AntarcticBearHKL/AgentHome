import fs from 'node:fs'
import path from 'node:path'
import { TraceLibrary } from '../kernel/power'
import { replayRunDir, writeRunPackage } from '../kernel/package'
import type { HouseConfig, StockState } from '../kernel/types'
import type { RunResult } from '../kernel/sim'
import { gateFor, DeepSeekClient, RecordingClient, TokenCapClient, sumUsage, writeRecordedCalls, type ModelClient, type RecordedCall } from '../agents/model'
import { runConditionDay, runOneShotDay } from '../agents/runCondition'
import type { ConditionId } from '../agents/conditions'
import { generateHousehold } from './households'
import { experimentJobs, type ExperimentId, type ExpJob } from './experiments'
import { BudgetStopError, withTimeout } from './reliability'
import { fetchUsage } from './usage'
import { headCommit, treeIsClean } from './git'
import { frozenHashes, promptAndToolHashes } from './frozen'
import { appRoot, experimentsDir, traceLibraryFile } from '../paths'

/**
 * Experiment runner (04 §2, D-86).  Household-days run in parallel (D-85);
 * inside a household-day the kernel stays sequential and deterministic.
 *
 *   npx tsx src/runs/exp.ts --exp T1,T2 --concurrency 32
 */

function arg(name: string, fallback?: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 ? process.argv[i + 1] : fallback
}

/** Provider replies that mean the key's quota is used up rather than a passing rate limit. */
export function isQuotaError(message: string): boolean {
  return /\((402|429)\)|quota|insufficient|exceeded|usage limit|limit reached|billing/i.test(message)
}

function tokensOf(records: RecordedCall[]): number {
  return records.reduce((a, r) => a + (r.response.usage?.inputTokens ?? 0) + (r.response.usage?.outputTokens ?? 0), 0)
}

function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

function jsonl(rows: unknown[]): string {
  return rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '')
}

/** What one day of a multi-day run hands to the next (D-101). */
export interface DayCarry {
  stocks?: StockState
  laundry?: HouseConfig['objects']
  yesterday?: Record<string, string>
}

function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export async function runJob(
  job: ExpJob, dir: string, library: TraceLibrary, commit: string,
  makeClient: () => ModelClient = () => new DeepSeekClient({
    timeoutMs: job.exp === 'T13' ? 600_000 : 120_000,
    temperature: job.temperature ?? 0.7,
    maxTokens: job.exp === 'T13' ? 32_768 : undefined,
  }),
  carry?: DayCarry & { summarise?: boolean },
): Promise<Record<string, unknown>> {
  const split = job.source === 'LONDON' ? 'dev' : 'test'
  const config: HouseConfig = generateHousehold(job.source, job.houseId, job.seed, job.date, split)
  config.seed = job.seed
  if (carry?.stocks) config.stocks = { ...carry.stocks }
  for (const saved of carry?.laundry ?? []) {
    const obj = config.objects.find(o => o.id === saved.id && o.type === saved.type)
    if (obj) {
      obj.state = { ...saved.state }
      obj.running = saved.running
    }
  }
  const started = Date.now()
  const inner = makeClient()
  const modelName = inner instanceof DeepSeekClient ? inner.modelName : inner.name
  const recording = new RecordingClient(inner, modelName, job.temperature ?? 0.7)
  const tokenCap = Number(process.env.GRIDHOME_TOKEN_CAP ?? 2_000_000)
  const capped = new TokenCapClient(recording, tokenCap)
  const run = job.exp === 'T13'
    ? await runOneShotDay(config, capped, library, { event: job.event })
    : await runConditionDay(config, job.condition as ConditionId, capped, library,
      {
        ...(carry ? { yesterday: carry.yesterday, summarise: carry.summarise } : {}),
        event: job.event,
        ...(job.noMoneyLine ? { noMoneyLine: true } : {}),
        ...(job.friction ? { friction: true } : {}),
        ...(job.policyBaselineKwh !== undefined ? { policy: { baselineKwh: job.policyBaselineKwh } } : {}),
      })
  const hashes = promptAndToolHashes()
  const stamp = (result: RunResult) => {
    result.manifest.controller = {
      model: modelName, temperature: job.temperature ?? 0.7, maxCalls: 8,
      promptHash: hashes.promptHash, toolsHash: hashes.toolsHash,
    }
    result.manifest.commit = commit
    result.manifest.frozenFiles = frozenHashes()
    const usage = sumUsage(recording.records)
    result.audit.allowanceUsd = usage.allowanceUsd
    result.audit.listCostUsd = usage.listCostUsd
  }
  const failedCalls = recording.records.filter((r) => r.failed).length
  let valid = true
  const reasons: string[] = []
  let replay = true
  if (run.result) {
    stamp(run.result)
    writeRunPackage(dir, run.result, config)
    const r = await replayRunDir(dir)
    replay = r.matches
    const v = JSON.parse(fs.readFileSync(path.join(dir, 'validity.json'), 'utf8'))
    valid = v.valid
    reasons.push(...(v.reasons ?? []))
  }
  writeRecordedCalls(path.join(dir, 'llm.jsonl'), recording.records)
  const calls = recording.records.length
  if (calls > 0 && failedCalls / calls > 0.10) { valid = false; reasons.push(`model call failures ${failedCalls}/${calls} > 10% (04 §4.8)`) }
  const usage = sumUsage(recording.records)
  const summary = {
    ...job, commit, valid, reasons, replay,
    people: config.people.map((p) => ({ id: p.id, age: p.age, sex: p.sex, role: p.role, employment: p.employment, kind: p.kind })),
    calls, failedCalls, tokens: tokensOf(recording.records),
    allowanceUsd: usage.allowanceUsd, listCostUsd: usage.listCostUsd,
    seconds: Math.round((Date.now() - started) / 1000),
  }
  if (carry?.summarise) writeJson(path.join(dir, 'carry.json'), {
    stocks: run.result?.stocks, yesterday: run.yesterday ?? {},
    laundry: run.result?.objects?.filter(o => o.type === 'washer' || o.type === 'dryer'),
  })
  writeJson(path.join(dir, 'summary.json'), summary)
  return summary
}

/**
 * D-101 consecutive days (02 §2 "数字孪生实验连续 7 天"): day k+1 starts from
 * day k's stocks and each agent's yesterday summary (02 §6.6).  Each day is its
 * own run package under day1..dayN, so every day replays on its own; a resumed
 * job continues after the last finished day.
 */
export async function runMultiDayJob(
  job: ExpJob, dir: string, library: TraceLibrary, commit: string,
  makeClient?: () => ModelClient,
): Promise<Record<string, unknown>> {
  const days = job.days ?? 1
  let carry: DayCarry = {}
  const summaries: Array<Record<string, unknown>> = []
  for (let k = 0; k < days; k++) {
    const sub = path.join(dir, `day${k + 1}`)
    const dayJob: ExpJob = { ...job, id: `${job.id}__d${k + 1}`, date: addDays(job.date, k), days: undefined }
    let s: Record<string, unknown>
    if (fs.existsSync(path.join(sub, 'summary.json')) && fs.existsSync(path.join(sub, 'carry.json'))) {
      s = JSON.parse(fs.readFileSync(path.join(sub, 'summary.json'), 'utf8'))
    } else {
      fs.rmSync(sub, { recursive: true, force: true })
      s = await runJob(dayJob, sub, library, commit, makeClient, { ...carry, summarise: true })
    }
    summaries.push(s)
    carry = JSON.parse(fs.readFileSync(path.join(sub, 'carry.json'), 'utf8')) as DayCarry
  }
  const num = (k: string) => summaries.reduce((a, s) => a + Number(s[k] ?? 0), 0)
  const summary = {
    ...job, commit, days,
    valid: summaries.every((s) => s.valid), validDays: summaries.filter((s) => s.valid).length,
    reasons: summaries.flatMap((s, i) => ((s.reasons as string[]) ?? []).map((r) => `day${i + 1}: ${r}`)),
    replay: summaries.every((s) => s.replay !== false),
    people: summaries[0]?.people,
    calls: num('calls'), failedCalls: num('failedCalls'), tokens: num('tokens'),
    allowanceUsd: num('allowanceUsd'), listCostUsd: num('listCostUsd'), seconds: num('seconds'),
  }
  writeJson(path.join(dir, 'summary.json'), summary)
  return summary
}

/**
 * One tiny call per key before any job starts: a key the provider refuses
 * (401/403) would otherwise fail every job it takes and drain the queue.
 * Keys are logged by position only.
 */
export async function usableKeys(keys: string[], probe = (key: string) => new DeepSeekClient({ apiKey: key, maxTokens: 8, timeoutMs: 60_000 })
  .chat([{ role: 'user', content: 'Reply with OK.' }], [])): Promise<string[]> {
  const ok: string[] = []
  for (const [i, key] of keys.entries()) {
    try {
      await probe(key)
      ok.push(key)
    } catch (err) {
      const msg = String((err as Error)?.message ?? err)
      if (/\((401|403)\)/.test(msg)) console.log(`[exp] k${i + 1} dropped: ${msg.replace(key, '<key>').slice(0, 160)}`)
      else ok.push(key)
    }
  }
  return ok
}

async function main(): Promise<void> {
  const root = appRoot()
  if (!process.argv.includes('--allow-dirty') && !treeIsClean(root)) {
    throw new Error('Working tree is not clean; commit before a real model run.')
  }
  const exps = (arg('exp', 'T1') ?? 'T1').split(',').map((x) => x.trim().toUpperCase()) as ExperimentId[]
  const concurrency = Number(arg('concurrency', '24'))
  const outRoot = arg('out', path.join(experimentsDir(), 'exp'))!
  const maxTokens = Number(arg('max-tokens', '400000000'))
  const only = arg('only')?.split(',')
  const ids = arg('ids')?.split(',').map((x) => x.trim()).filter(Boolean)
  const baselinesFile = arg('baselines')
  const baselines = baselinesFile
    ? JSON.parse(fs.readFileSync(baselinesFile, 'utf8')) as Record<string, number>
    : undefined
  const maxHomes = Number(arg('max-homes', '0'))
  // Smoke runs may cap a multi-day job (EM is 7 days); 0 keeps the design length.
  const maxDays = Number(arg('max-days', '0'))
  // Several keys (GRIDHOME_API_KEYS, comma-separated) each get their own gate,
  // quota check and set of workers; keys never appear in logs or run files.
  const given = (process.env.GRIDHOME_API_KEYS ?? DeepSeekClient.resolveKey()).split(',').map((k) => k.trim()).filter(Boolean)
  const keys = await usableKeys(given)
  if (!keys.length) throw new Error('No usable model API key found.')
  const gateLog = setInterval(() => console.log(`[gate] ${keys.map((k, i) => `k${i + 1} limit ${gateFor(k).limit} rate-limited ${gateFor(k).rateLimited}`).join(' | ')}`), 60_000)
  gateLog.unref()
  const commit = headCommit(root)
  const library = TraceLibrary.fromFile(traceLibraryFile())

  // D-94: one queue for every requested experiment, in waves.  Wave w holds the
  // w-th block of each experiment's households, so whatever has finished at any
  // moment is a smaller version of the whole study.  At the weekly or monthly
  // guard the runner waits for the reset instead of stopping.
  const guard = Number(arg('guard', '100'))
  const waveSize = Number(arg('wave', '4'))
  const all: Array<{ exp: ExperimentId; job: ExpJob; wave: number }> = []
  for (const exp of exps) {
    const allExp = experimentJobs(exp)
    let jobs = allExp
    if (ids) jobs = jobs.filter((j) => ids.includes(j.id))
    if (only) jobs = jobs.filter((j) => only.includes(j.condition))
    if (baselines && (exp === 'T14' || exp === 'T16')) {
      for (const job of jobs) {
        if (job.condition === 'P1R' && baselines[job.houseId] !== undefined) {
          job.policyBaselineKwh = baselines[job.houseId]
        }
      }
    }
    // Keep only the first N households (in the experiment's own seeded order), e.g. the
    // 39 T9 households whose ordinary days T4 is paired with.
    if (maxHomes > 0) {
      const keep = new Set([...new Set(jobs.map((j) => `${j.houseId}|${j.date}`))].slice(0, maxHomes))
      jobs = jobs.filter((j) => keep.has(`${j.houseId}|${j.date}`))
    }
    const homes = [...new Set(jobs.map((j) => `${j.houseId}|${j.date}`))]
    for (const raw of jobs) {
      const job = maxDays > 0 && (raw.days ?? 1) > maxDays ? { ...raw, days: maxDays } : raw
      const rank = homes.indexOf(`${job.houseId}|${job.date}`)
      all.push({ exp, job, wave: Math.floor(rank / waveSize) })
    }
    // The list is the full experiment design, not just this invocation's ids:
    // retries with --ids must not hide the other jobs from the analyses.
    writeJson(path.join(outRoot, exp, 'jobs.list.json'), allExp)
  }
  const order = (e: ExperimentId) => exps.indexOf(e)
  all.sort((x, y) => x.wave - y.wave || order(x.exp) - order(y.exp))
  const pending = all.filter((x) => !fs.existsSync(path.join(outRoot, x.exp, 'jobs', x.job.id, 'summary.json')))
  console.log(`[exp] ${exps.join(',')}: ${all.length} household-days, ${all.length - pending.length} already done, concurrency ${concurrency}, guard ${guard}%`)

  let spent = 0
  const lastCheck = keys.map(() => 0)
  const lastUsage: Array<{ weekly: number; monthly: number } | undefined> = keys.map(() => undefined)
  const usageLog: string[] = []
  const gateCheck: Array<Promise<void> | null> = keys.map(() => null)
  const waitForQuota = async (ki: number): Promise<void> => {
    for (;;) {
      if (Date.now() - lastCheck[ki]! < 60_000) return
      lastCheck[ki] = Date.now()
      let report
      try {
        report = await fetchUsage(keys[ki]!)
      } catch (err) {
        usageLog.push(`k${ki + 1} usage check failed: ${String((err as Error)?.message ?? err)}`)
        return
      }
      lastUsage[ki] = { weekly: report.weekly.percent, monthly: report.monthly.percent }
      const over = report.weekly.percent >= guard ? report.weekly : report.monthly.percent >= guard ? report.monthly : null
      const limited = report.rolling.status === 'rate-limited' ? report.rolling : null
      const window = over ?? limited
      if (!window) return
      const until = window.resetsAt ? Date.parse(window.resetsAt) + 60_000 : Date.now() + 30 * 60_000
      const line = `${new Date().toISOString()} k${ki + 1} quota ${over ? `${window.percent}% >= ${guard}%` : 'rate-limited'}; waiting until ${new Date(until).toISOString()}`
      usageLog.push(line)
      console.log(`[exp] ${line}`)
      // Sleep in one-minute steps so the run can end once the other keys have finished the queue.
      while (Date.now() < until && !stop && next < pending.length) await new Promise((r) => setTimeout(r, 60_000))
      if (stop || next >= pending.length) return
      lastCheck[ki] = 0
    }
  }
  const beforeJob = async (ki: number): Promise<void> => {
    if (spent > maxTokens) throw new BudgetStopError(`token limit for this invocation reached (${spent})`)
    gateCheck[ki] ??= waitForQuota(ki).finally(() => { gateCheck[ki] = null })
    await gateCheck[ki]
  }

  const failed = new Map<ExperimentId, Array<{ id: string; error: string }>>()
  const writeStatus = () => {
    for (const exp of exps) {
      const mine = all.filter((x) => x.exp === exp)
      const done = mine.filter((x) => fs.existsSync(path.join(outRoot, exp, 'jobs', x.job.id, 'summary.json'))).map((x) => x.job.id)
      const bad = failed.get(exp) ?? []
      writeJson(path.join(outRoot, exp, 'jobs.json'), {
        total: mine.length, done, failed: bad,
        pending: mine.map((x) => x.job.id).filter((id) => !done.includes(id) && !bad.some((f) => f.id === id)),
        usage: lastUsage, usageLog: usageLog.slice(-20), commit,
      })
    }
  }
  writeStatus()
  const timeoutMs = Number(arg('timeout-min', '120')) * 60_000
  let next = 0
  let stop = false
  // A key that runs out of quota in the middle of a household-day: the day is
  // archived (not deleted), put back in the queue for a key with quota left, and
  // the exhausted key waits for its reset.  At most three tries per day.
  const tries = new Map<string, number>()
  const quotaExhausted = async (ki: number): Promise<boolean> => {
    try {
      const r = await fetchUsage(keys[ki]!)
      return r.weekly.percent >= guard || r.monthly.percent >= guard
        || r.weekly.status === 'rate-limited' || r.monthly.status === 'rate-limited'
    } catch {
      return false
    }
  }
  const requeue = (ki: number, item: (typeof pending)[number], why: string): boolean => {
    const n = (tries.get(item.job.id) ?? 0) + 1
    tries.set(item.job.id, n)
    if (n > 3) return false
    const dir = path.join(outRoot, item.exp, 'jobs', item.job.id)
    if (fs.existsSync(dir)) {
      const archive = path.join(outRoot, '_requeued', item.exp, `${item.job.id}__try${n}`)
      fs.mkdirSync(path.dirname(archive), { recursive: true })
      fs.renameSync(dir, archive)
    }
    pending.push(item)
    lastCheck[ki] = 0
    console.log(`[exp] k${ki + 1} quota: ${item.job.id} requeued (${why}, try ${n})`)
    return true
  }
  const worker = async (ki: number): Promise<void> => {
    const makeClient = (job: ExpJob) => () => new DeepSeekClient({
      timeoutMs: job.exp === 'T13' ? 600_000 : 120_000,
      temperature: job.temperature ?? 0.7,
      apiKey: keys[ki],
      maxTokens: job.exp === 'T13' ? 32_768 : undefined,
    })
    while (!stop && next < pending.length) {
      try {
        await beforeJob(ki)
      } catch (err) {
        if (err instanceof BudgetStopError) { stop = true; console.log(`[exp] stop: ${err.message}`); break }
        throw err
      }
      if (stop || next >= pending.length) break
      const item = pending[next++]!
      try {
        const jobDir = path.join(outRoot, item.exp, 'jobs', item.job.id)
        const s = (item.job.days ?? 1) > 1
          ? await withTimeout(runMultiDayJob(item.job, jobDir, library, commit, makeClient(item.job)), timeoutMs * item.job.days!, item.job.id)
          : await withTimeout(runJob(item.job, jobDir, library, commit, makeClient(item.job)), timeoutMs, item.job.id)
        spent += Number(s.tokens ?? 0)
        if (!s.valid && Number(s.failedCalls ?? 0) > 0 && await quotaExhausted(ki) && requeue(ki, item, 'calls failed at quota limit')) { writeStatus(); continue }
        console.log(`[exp] ${item.exp} w${item.wave} k${ki + 1} done ${item.job.id} valid=${s.valid} calls=${s.calls} tokens=${s.tokens} ${s.seconds}s`)
      } catch (err) {
        if (err instanceof BudgetStopError) { stop = true; console.log(`[exp] stop: ${err.message}`); break }
        const msg = String((err as Error)?.message ?? err)
        if ((isQuotaError(msg) || await quotaExhausted(ki)) && requeue(ki, item, msg.slice(0, 80))) { writeStatus(); continue }
        const list = failed.get(item.exp) ?? []
        list.push({ id: item.job.id, error: String((err as Error)?.message ?? err) })
        failed.set(item.exp, list)
        console.log(`[exp] ${item.exp} failed ${item.job.id}: ${String((err as Error)?.message ?? err).slice(0, 200)}`)
      }
      writeStatus()
    }
  }
  await Promise.all(keys.flatMap((_, ki) => Array.from({ length: concurrency }, () => worker(ki))))
  writeStatus()
  console.log(`[exp] finished; failed ${[...failed.values()].reduce((a, l) => a + l.length, 0)}`)
}

if (process.argv[1] && /exp\.ts$/.test(process.argv[1])) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
