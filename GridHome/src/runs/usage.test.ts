import { describe, expect, it } from 'vitest'
import { budgetDecision, checkBudget, fetchUsage, parseUsage } from './usage'

function fakeResponse(body: unknown) {
  return async () => ({
    ok: true, status: 200, json: async () => body,
  }) as unknown as Response
}

describe('O2 budget guard', () => {
  it('stops at 91% weekly', async () => {
    const report = parseUsage({ weekly: { status: 'ok', percent: 91 }, monthly: { percent: 10 }, rolling: { status: 'ok' } })
    expect(budgetDecision(report).action).toBe('stop')
  })

  it('waits when the rolling window is rate-limited', async () => {
    const report = parseUsage({
      rolling: { status: 'rate-limited', percent: 100, resetsAt: '2030-01-01T00:00:00Z' },
      weekly: { percent: 10 }, monthly: { percent: 10 },
    })
    const decision = budgetDecision(report, Date.parse('2029-12-31T23:59:00Z'))
    expect(decision.action).toBe('wait')
    if (decision.action === 'wait') expect(decision.until).toBe(Date.parse('2030-01-01T00:00:00Z'))
  })

  it('reads the usage endpoint and sleeps until resetsAt', async () => {
    let slept = 0
    const decision = await checkBudget('secret', fakeResponse({
      rolling: { status: 'rate-limited', resetsAt: '2030-01-01T00:05:00Z' },
      weekly: { percent: 20 }, monthly: { percent: 20 },
    }), async (ms) => { slept = ms }, () => Date.parse('2030-01-01T00:00:00Z'))
    expect(decision.action).toBe('wait')
    expect(slept).toBe(5 * 60_000)
  })

  it('parses the API shape without leaking a key', async () => {
    const report = await fetchUsage('secret', fakeResponse({ usage: { weekly: { percent: 50 }, monthly: { percent: 40 }, rolling: { status: 'ok' } } }))
    expect(report.weekly.percent).toBe(50)
    expect(JSON.stringify(report)).not.toContain('secret')
  })
})
