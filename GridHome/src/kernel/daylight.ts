/**
 * X9 indoor daylight.  Pure and deterministic: solar
 * elevation from the date and clock time in London, clear-sky global
 * irradiance after Kasten and Czeplak (1980), reduced by cloud cover, turned
 * into indoor illuminance through a fixed daylight factor per room type.
 * Used only when the kernel option `daylight` is set.
 */

const LAT = 51.4938
const LON = -0.1630
const RAD = Math.PI / 180

/** Daylight factor (indoor / outdoor illuminance) by room type. */
export const DAYLIGHT_FACTOR: Record<string, number> = {
  living: 0.02, bedroom: 0.02, kitchen: 0.015, bathroom: 0.01, hall: 0.005,
}

/** Below this indoor illuminance (lux) a task cannot be seen well (Hunt 1979). */
export const DARK_LUX = 100
/** Below this it is dim but usable. */
export const DIM_LUX = 300

export type LightBand = 'dark' | 'dim' | 'bright'

function dayOfYear(date: string): number {
  const d = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)))
  return Math.round((d - Date.UTC(Number(date.slice(0, 4)), 0, 1)) / 86_400_000) + 1
}

function lastSunday(year: number, month: number): number {
  const last = new Date(Date.UTC(year, month + 1, 0))
  return last.getUTCDate() - last.getUTCDay()
}

/** UK local-time offset from UTC in hours (BST from the last Sunday of March to the last Sunday of October). */
export function ukOffsetHours(date: string): number {
  const y = Number(date.slice(0, 4))
  const m = Number(date.slice(5, 7)) - 1
  const d = Number(date.slice(8, 10))
  const start = lastSunday(y, 2)
  const end = lastSunday(y, 9)
  if (m < 2 || m > 9) return 0
  if (m > 2 && m < 9) return 1
  if (m === 2) return d >= start ? 1 : 0
  return d < end ? 1 : 0
}

/** Solar elevation in degrees at a local clock time (minutes after midnight). */
export function solarElevation(date: string, clockMinute: number): number {
  const n = dayOfYear(date)
  const decl = 23.44 * Math.sin(RAD * (360 / 365) * (284 + n))
  const b = RAD * (360 / 364) * (n - 81)
  const eot = 9.87 * Math.sin(2 * b) - 7.53 * Math.cos(b) - 1.5 * Math.sin(b)
  const utcHours = clockMinute / 60 - ukOffsetHours(date)
  const solarTime = utcHours + LON / 15 + eot / 60
  const h = RAD * 15 * (solarTime - 12)
  const s = Math.sin(RAD * LAT) * Math.sin(RAD * decl) + Math.cos(RAD * LAT) * Math.cos(RAD * decl) * Math.cos(h)
  return Math.asin(Math.max(-1, Math.min(1, s))) / RAD
}

/** Outdoor illuminance in lux; cloud is cover in percent. */
export function outdoorLux(date: string, clockMinute: number, cloud: number): number {
  const el = solarElevation(date, clockMinute)
  if (el <= 0) return 0
  const clear = Math.max(0, 910 * Math.sin(RAD * el) - 30)
  const c = Math.max(0, Math.min(1, cloud / 100))
  return 120 * clear * (1 - 0.75 * Math.pow(c, 3.4))
}

export function roomType(roomId: string): string {
  const id = roomId.toLowerCase()
  if (id.startsWith('bed')) return 'bedroom'
  if (id.startsWith('living') || id.startsWith('lounge')) return 'living'
  if (id.startsWith('kitchen')) return 'kitchen'
  if (id.startsWith('bath') || id.startsWith('toilet') || id.startsWith('wc')) return 'bathroom'
  if (id.startsWith('hall') || id.startsWith('landing') || id.startsWith('stair')) return 'hall'
  return 'living'
}

/** Indoor daylight illuminance (lux, rounded to whole lux so replay is exact). */
export function indoorLux(date: string, clockMinute: number, roomId: string, cloud: number): number {
  const df = DAYLIGHT_FACTOR[roomType(roomId)] ?? 0.015
  return Math.round(outdoorLux(date, clockMinute, cloud) * df)
}

export function lightBand(lux: number): LightBand {
  if (lux < DARK_LUX) return 'dark'
  if (lux < DIM_LUX) return 'dim'
  return 'bright'
}

/** Kernel minutes start at 04:00; convert to the local clock minute of the day. */
export function clockMinuteOf(kernelMinute: number): number {
  return (4 * 60 + kernelMinute) % 1440
}

/** Activities that need to see what one is doing. */
export const SIGHT_ACTIVITIES = new Set([
  'cook', 'eat', 'kitchen_cleanup', 'laundry', 'cleaning', 'exercise_or_hobby',
  'work_or_study_at_home', 'childcare', 'personal_care',
])
