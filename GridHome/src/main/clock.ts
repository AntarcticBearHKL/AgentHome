import type { SimTime } from '../shared/types'

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

function today(): string {
  const now = new Date()
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}

export class ClockStore {
  private value: SimTime = { date: today(), minute: 8 * 60 }

  get(): SimTime {
    return { ...this.value }
  }

  set(time: SimTime): void {
    if (
      typeof time?.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(time.date) &&
      Number.isFinite(time.minute)
    ) {
      this.value = {
        date: time.date,
        minute: Math.min(1439, Math.max(0, Math.trunc(time.minute))),
      }
    }
  }
}
