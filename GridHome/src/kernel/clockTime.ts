/**
 * D-79: `go_out.return_at` is a clock time on the simulated day that starts at
 * 04:00 and ends at 04:00 the next morning.  Both a single `go_out` and a
 * `plan` step go through this parser.
 */
export function clockMinutes(text: string): number | null {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) return null
  const [h, m] = text.split(':').map(Number)
  return (h! * 60 + m!) % 1440
}

export function dayMinuteToClock(minute: number): string {
  const total = (4 * 60 + minute) % 1440
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`
}

export type ReturnAtResult = { ok: true; minute: number } | { ok: false; reason: string }

export function parseReturnAt(now: number, text: string): ReturnAtResult {
  const clock = clockMinutes(text)
  if (clock === null) {
    return { ok: false, reason: `"${text}" is not a clock time like "18:30".` }
  }
  let minute = (clock - 4 * 60 + 1440) % 1440
  if (minute <= now) minute += 1440
  const earliest = now + 15
  if (earliest > 1440) {
    return { ok: false, reason: `It is ${dayMinuteToClock(now)}. There is no time to go out before 04:00.` }
  }
  if (minute < earliest || minute > 1440) {
    return {
      ok: false,
      reason: `It is ${dayMinuteToClock(now)}. You can come back between ${dayMinuteToClock(earliest)} and 04:00.`,
    }
  }
  return { ok: true, minute }
}
