export interface UsageWindow {
  status: string
  percent: number
  resetsAt?: string
}

export interface UsageReport {
  rolling: UsageWindow
  weekly: UsageWindow
  monthly: UsageWindow
}

export type UsageDecision =
  | { action: 'ok' }
  | { action: 'stop'; reason: string }
  | { action: 'wait'; until: number; reason: string }

const DEFAULT_USAGE_URL = 'https://opencode.ai/inference/go/v1/usage'

function windowOf(raw: unknown): UsageWindow {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const percent = Number(value.percent ?? value.used_percent ?? 0)
  return {
    status: String(value.status ?? 'ok'),
    percent: Number.isFinite(percent) ? percent : 0,
    resetsAt: typeof value.resetsAt === 'string' ? value.resetsAt
      : typeof value.resets_at === 'string' ? value.resets_at : undefined,
  }
}

export function parseUsage(payload: unknown): UsageReport {
  const root = payload && typeof payload === 'object' ? payload as Record<string, unknown> : {}
  const usage = (root.usage && typeof root.usage === 'object' ? root.usage : root) as Record<string, unknown>
  return {
    rolling: windowOf(usage.rolling ?? usage.five_hour ?? usage['5h']),
    weekly: windowOf(usage.weekly ?? usage.week),
    monthly: windowOf(usage.monthly ?? usage.month),
  }
}

export function budgetDecision(report: UsageReport, now = Date.now()): UsageDecision {
  if (report.weekly.percent >= 90) return { action: 'stop', reason: `weekly usage ${report.weekly.percent}%` }
  if (report.monthly.percent >= 90) return { action: 'stop', reason: `monthly usage ${report.monthly.percent}%` }
  if (report.rolling.status === 'rate-limited') {
    const until = report.rolling.resetsAt ? Date.parse(report.rolling.resetsAt) : now + 5 * 60_000
    return { action: 'wait', until: Number.isFinite(until) ? until : now + 5 * 60_000, reason: 'rolling window rate-limited' }
  }
  return { action: 'ok' }
}

export async function fetchUsage(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  url = DEFAULT_USAGE_URL,
): Promise<UsageReport> {
  const response = await fetchImpl(url, {
    headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
    signal: AbortSignal.timeout(30_000),
  })
  if (!response.ok) throw new Error(`usage request failed (${response.status})`)
  return parseUsage(await response.json())
}

export async function checkBudget(
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
): Promise<UsageDecision> {
  const report = await fetchUsage(apiKey, fetchImpl)
  const decision = budgetDecision(report, now())
  if (decision.action === 'wait') {
    const ms = Math.max(0, decision.until - now())
    await sleep(ms)
  }
  return decision
}
