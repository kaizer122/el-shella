// Minimal IANA-timezone math on top of Intl — no timezone library needed.

export interface WallTime {
  year: number
  month: number // 1-12
  day: number
  hour: number
  minute: number
}

export interface ZonedParts extends WallTime {
  weekday: number // 0 = Sunday … 6 = Saturday
}

/** Offset of `tz` from UTC at `date`, in minutes (UTC+1 → 60). */
export function tzOffsetMinutes(date: Date, tz: string): number {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' })
  const name = fmt.formatToParts(date).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = name.match(/GMT([+-])(\d{2}):(\d{2})/)
  if (!m) return 0 // plain "GMT"
  const sign = m[1] === '-' ? -1 : 1
  return sign * (Number(m[2]) * 60 + Number(m[3]))
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

/** Wall-clock parts of an instant, as seen in `tz`. */
export function zonedParts(date: Date, tz: string): ZonedParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  })
  const parts: Record<string, string> = {}
  for (const p of fmt.formatToParts(date)) parts[p.type] = p.value
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ''),
  }
}

/** The instant at which `tz` shows the given wall-clock time. */
export function wallTimeToInstant(wall: WallTime, tz: string): Date {
  const utcGuess = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute)
  // Two-pass offset correction; exact except inside a DST gap, fine for scheduling.
  let offset = tzOffsetMinutes(new Date(utcGuess), tz)
  let instant = utcGuess - offset * 60_000
  offset = tzOffsetMinutes(new Date(instant), tz)
  instant = utcGuess - offset * 60_000
  return new Date(instant)
}

/** True if `tz` is a valid IANA timezone identifier. */
export function isValidTz(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz })
    return true
  } catch {
    return false
  }
}
