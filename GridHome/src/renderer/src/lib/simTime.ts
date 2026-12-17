export function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatMinute(minute: number): string {
  const normalized = ((Math.trunc(minute) % 1440) + 1440) % 1440
  return `${pad2(Math.floor(normalized / 60))}:${pad2(normalized % 60)}`
}

export function parseMinute(value: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!match) return null
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null
  return hour * 60 + minute
}

export function shortDate(date: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date.slice(5) : date
}

export function advanceSim(
  date: string,
  minute: number,
  delta: number,
): { date: string; minute: number } {
  const base = new Date(`${date}T00:00:00Z`)
  if (Number.isNaN(base.getTime())) return { date, minute }
  base.setUTCMinutes(base.getUTCMinutes() + minute + delta)
  return {
    date: base.toISOString().slice(0, 10),
    minute: base.getUTCHours() * 60 + base.getUTCMinutes(),
  }
}

export function todayDate(): string {
  const now = new Date()
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`
}
