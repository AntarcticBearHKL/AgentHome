import type { HouseConfig, KernelOptions } from '../kernel/types'
import { runDay, type RunResult } from '../kernel/sim'
import { TraceLibrary } from '../kernel/power'
import { ScriptPolicy } from '../kernel/scriptPolicy'
import { LLMController } from './controller'
import { flagsFor, monitorText, type ConditionId } from './conditions'
import type { ModelClient } from './model'
import type { EventId } from './events'
import type { PolicySpec } from './policy'
import { cloudByHour } from './perception'
import { OneShotController } from './oneshot'

export interface ConditionRun {
  condition: ConditionId | 'OneShot'
  result?: RunResult
  /** Multi-day runs (D-101): each LLM person's summary of this day for tomorrow. */
  yesterday?: Record<string, string>
}

export interface MultiDayOptions {
  /** Summaries of the previous day by person id (02 §6.6). */
  yesterday?: Record<string, string>
  /** Make tomorrow's summaries after the day ends. */
  summarise?: boolean
  /** D-103 external event (X1–X8). */
  event?: EventId
  /** T14: per-job override of the condition's policy spec (reward baseline). */
  policy?: Partial<PolicySpec>
  /** EX5 display-only arm and EX13, see LLMControllerOptions. */
  noMoneyLine?: boolean
  friction?: boolean
}

/**
 * Run one household-day under a P6 condition.  Simulated conditions share the
 * exact Ours code path; only the declared flag differs.  B0 is the Python
 * CREST model (the scripted run here is only a shape placeholder).
 */
export async function runConditionDay(
  config: HouseConfig,
  condition: ConditionId,
  client: ModelClient | null,
  library = TraceLibrary.empty(),
  multi: MultiDayOptions = {},
): Promise<ConditionRun> {
  const flags = flagsFor(condition)
  const policy = flags.policy ? { ...flags.policy, ...multi.policy } : undefined
  // X9: the kernel needs the day's cloud cover; other conditions keep their config unchanged.
  if (flags.daylight) config = { ...config, cloudByHour: cloudByHour(config.date) }
  if (flags.mode === 'crest') {
    const result = await runDay(config, new ScriptPolicy(), library, flags as KernelOptions)
    return { condition, result }
  }
  const controller = new LLMController(config, client ?? new MissingModel(), {
    hawthorne: flags.hawthorne,
    monitor: flags.monitor,
    monitorDate: config.date,
    yesterday: multi.yesterday,
    event: multi.event,
    daylight: flags.daylight,
    meter: Boolean(policy) || flags.meter,
    policy,
    noMoneyLine: multi.noMoneyLine,
    friction: multi.friction,
    maxCalls: 8,
  })
  const kernelFlags = policy ? { ...flags, meter: true } : flags
  const result = await runDay(config, controller, library, kernelFlags as KernelOptions)
  if (multi.summarise && !result.paused) return { condition, result, yesterday: await controller.yesterdaySummaries() }
  return { condition, result }
}

/** T13: one whole-day household schedule, then execution only. */
export async function runOneShotDay(
  config: HouseConfig,
  client: ModelClient | null,
  library = TraceLibrary.empty(),
  multi: MultiDayOptions = {},
): Promise<ConditionRun> {
  if (!client) throw new Error('T13 needs a model client.')
  const controller = new OneShotController(config, client, { event: multi.event })
  const result = await runDay(config, controller, library)
  result.manifest.conditions = 'OneShot'
  return { condition: 'OneShot', result }
}

class MissingModel implements ModelClient {
  name = 'missing'
  async chat(): Promise<never> {
    throw new Error('A model client is required for simulated conditions.')
  }
}

export function conditionMonitor(condition: ConditionId): string | null {
  const flags = flagsFor(condition)
  return flags.monitor ? monitorText(flags.monitor) : null
}
