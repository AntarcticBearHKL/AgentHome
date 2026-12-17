import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { PAPER_EXPS, plan } from './reproduce'

describe('reproduce plan', () => {
  it('runs the T9 ordinary days for T4, then the paper experiments, then every analysis and the figures', () => {
    const { out, steps } = plan(['--out', '/tmp/r1'], '/repo')
    expect(out).toBe(path.resolve('/tmp/r1'))
    expect(steps.map((s) => s.name)).toEqual([
      'run T9 ordinary days (first 39 households)', 'run T12 ordinary days for T11', 'run T10 and T11', `run ${PAPER_EXPS.join(', ')}`,
      'analyse T1-T5 and robustness', 'CREST holiday baseline (T1)', 'exploratory analyses', 'analyse follow-ups T6, T7',
      'analyse fictitious event T8', 'describe T13 one-shot vs ReAct', 'paper numbers (wakes, calls, validity)',
      'analyse T10 and T11 (late series)', 'paper figures',
    ])
    expect(steps[0]!.args).toEqual(expect.arrayContaining(['--exp', 'T9', '--only', 'Ours', '--max-homes', '39', '--out', path.resolve('/tmp/r1')]))
    expect(steps[1]!.args).toEqual(expect.arrayContaining(['--exp', 'T12', '--only', 'Ours', '--max-homes', '4']))
    expect(steps[4]!.env).toEqual({ GRIDHOME_EXP_DIR: path.resolve('/tmp/r1'), PYTHONPATH: '.' })
  })
  it('leaves out the experiments that are not in the paper', () => {
    for (const exp of ['T2', 'T3', 'T6']) expect(PAPER_EXPS).not.toContain(exp)
  })
  it('honours skips, a custom experiment list and the late series', () => {
    expect(plan(['--skip-run', '--skip-figs', '--skip-late', '--exps', 'T1'], '/repo').steps.map((s) => s.name))
      .toEqual(['analyse T1-T5 and robustness', 'CREST holiday baseline (T1)', 'exploratory analyses', 'paper numbers (wakes, calls, validity)'])
    const e = plan(['--skip-late', '--skip-eval', '--skip-figs'], '/repo').steps.map((s) => s.name)
    expect(e).not.toContain('run T10 and T11')
    expect(e).toContain('run T9 ordinary days (first 39 households)')
    expect(plan(['--allow-dirty'], '/repo').steps[0]!.args).toContain('--allow-dirty')
  })
})
