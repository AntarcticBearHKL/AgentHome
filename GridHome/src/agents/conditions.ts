import type { KernelOptions } from '../kernel/types'
import { priceDisplayLine } from './prices'
import type { PolicySpec } from './policy'

/**
 * Conditions in 04 §1.  Each baseline/ablation changes exactly one thing
 * relative to Ours; the unit test asserts that.
 */
export type ConditionId =
  | 'Ours' | 'B0' | 'A6' | 'I1' | 'I2' | 'I3' | 'L1' | 'M1'
  | 'P1C' | 'P1A' | 'P1P' | 'P1R'

export type ExecutionMode = 'simulate' | 'crest'

export interface ConditionFlags extends KernelOptions {
  mode: ExecutionMode
  hawthorne?: boolean
  monitor?: 'high_low' | 'placebo' | 'very_high'
  /** T14 policy layer; absent on every original condition. */
  policy?: PolicySpec
}

export const CONDITION_IDS: ConditionId[] = [
  'Ours', 'B0', 'A6', 'I1', 'I2', 'I3', 'L1', 'M1',
  'P1C', 'P1A', 'P1P', 'P1R',
]

export const CONDITIONS: Record<ConditionId, { label: string; flags: ConditionFlags }> = {
  Ours: { label: 'Energy-blind embodied household', flags: { mode: 'simulate' } },
  B0: { label: 'CREST statistical model', flags: { mode: 'crest' } },
  A6: { label: 'Hawthorne', flags: { mode: 'simulate', hawthorne: true } },
  I1: { label: 'Price signal', flags: { mode: 'simulate', monitor: 'high_low' } },
  I2: { label: 'Placebo display', flags: { mode: 'simulate', monitor: 'placebo' } },
  I3: { label: 'Stronger price description', flags: { mode: 'simulate', monitor: 'very_high' } },
  // Follow-up experiments X9 and X10.
  L1: { label: 'Indoor daylight (X9)', flags: { mode: 'simulate', daylight: true } },
  M1: { label: 'In-home meter display (X10)', flags: { mode: 'simulate', meter: true } },
  // T14 peak-shaving policy: only the optional `policy` field differs from Ours.
  P1C: { label: 'Peak policy: control notice', flags: { mode: 'simulate', policy: { kind: 'p1-control', explicit: true, normalPence: 11.76, highPence: 11.76 } } },
  P1A: { label: 'Peak policy: grid appeal', flags: { mode: 'simulate', policy: { kind: 'p1-appeal', explicit: true, normalPence: 11.76, highPence: 11.76 } } },
  P1P: { label: 'Peak policy: 3x price', flags: { mode: 'simulate', policy: { kind: 'p1-price', explicit: true, normalPence: 11.76, highPence: 35.28 } } },
  P1R: { label: 'Peak policy: reduction reward', flags: { mode: 'simulate', policy: { kind: 'p1-reward', explicit: true, baselineKwh: 0.8, rewardRate: 2 } } },
}

export function flagsFor(id: ConditionId): ConditionFlags {
  return { ...CONDITIONS[id].flags }
}

/** Keys whose value differs from Ours.  Used by the P6 one-difference test. */
export function changedKeys(id: ConditionId): string[] {
  const base = CONDITIONS.Ours.flags as unknown as Record<string, unknown>
  const cur = CONDITIONS[id].flags as unknown as Record<string, unknown>
  const keys = new Set([...Object.keys(base), ...Object.keys(cur)])
  return [...keys].filter((k) => JSON.stringify(base[k]) !== JSON.stringify(cur[k])).sort()
}

export function monitorText(kind: NonNullable<ConditionFlags['monitor']>, date = '2013-01-01'): string {
  return priceDisplayLine(kind, date)
}
