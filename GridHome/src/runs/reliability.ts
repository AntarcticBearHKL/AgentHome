export class JobTimeoutError extends Error {
  constructor(readonly jobId: string, readonly ms: number) {
    super(`household-day ${jobId} exceeded its ${ms} ms watchdog`)
    this.name = 'JobTimeoutError'
  }
}

export class BudgetStopError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BudgetStopError'
  }
}

export function withTimeout<T>(promise: Promise<T>, ms: number, jobId = 'job'): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new JobTimeoutError(jobId, ms)), ms)
  })
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}
