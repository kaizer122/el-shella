// Poll slot handling: compact user tokens ("mar20h") and default slot generation (SPEC §3).

import { CONFIG } from '../config.js'
import { wallTimeToInstant, zonedParts } from './tz.js'

export interface SlotOpts {
  now: Date
  tz: string
}

// Full names first so the alternation never stops at a prefix.
const DAY_TOKEN =
  /^(lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche|lun|mar|mer|jeu|ven|sam|dim)?(\d{1,2})h(\d{2})?$/i

const DAY_INDEX: Record<string, number> = {
  dim: 0,
  lun: 1,
  mar: 2,
  mer: 3,
  jeu: 4,
  ven: 5,
  sam: 6,
}

const DAY_MS = 86_400_000

const shiftWallDay = (
  wall: { year: number; month: number; day: number },
  days: number,
): { year: number; month: number; day: number } => {
  const d = new Date(Date.UTC(wall.year, wall.month - 1, wall.day) + days * DAY_MS)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/** Calendar weekday (0=Sunday) of a wall date — timezone-independent. */
const wallWeekday = (wall: { year: number; month: number; day: number }): number =>
  new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).getUTCDay()

/**
 * Parse one compact slot token — "mar20h", "mercredi21h30", "20h30" — into the
 * next occurrence of that wall-clock time. Hours are read literally (24h):
 * "mar8h" is 08:00, not 20:00; poll authors write explicit times.
 */
export function parseSlotToken(token: string, opts: SlotOpts): Date | null {
  const m = token.match(DAY_TOKEN)
  if (!m) return null
  const dayName = m[1]?.toLowerCase().slice(0, 3)
  const hour = Number(m[2])
  const minute = m[3] ? Number(m[3]) : 0
  if (hour > 23 || minute > 59) return null

  const today = zonedParts(opts.now, opts.tz)
  if (dayName !== undefined) {
    const target = DAY_INDEX[dayName]
    if (target === undefined) return null
    const ahead = (target - today.weekday + 7) % 7
    let at = wallTimeToInstant({ ...shiftWallDay(today, ahead), hour, minute }, opts.tz)
    if (at.getTime() <= opts.now.getTime()) {
      at = wallTimeToInstant({ ...shiftWallDay(today, ahead + 7), hour, minute }, opts.tz)
    }
    return at
  }

  let at = wallTimeToInstant({ ...today, hour, minute }, opts.tz)
  if (at.getTime() <= opts.now.getTime()) {
    at = wallTimeToInstant({ ...shiftWallDay(today, 1), hour, minute }, opts.tz)
  }
  return at
}

/**
 * Default poll slots (bare "!catan sondage"): today + upcoming weekdays
 * (weekends skipped) × 19h00/19h30/20h00, in the group's timezone.
 * A slot only counts while its voting deadline (slot − 1h) is still ahead,
 * and a day only counts toward the 4 offered days if it contributes a slot.
 */
export function defaultSlots(opts: SlotOpts): Date[] {
  const slots: Date[] = []
  let day = zonedParts(opts.now, opts.tz)
  let daysUsed = 0
  // Hard stop far beyond any realistic gap, just in case.
  for (let i = 0; i < 30 && daysUsed < CONFIG.defaultSlotDays; i++) {
    const weekday = wallWeekday(day)
    if (weekday >= 1 && weekday <= 5) {
      const viable = CONFIG.defaultSlotTimes
        .map((t) => wallTimeToInstant({ ...day, hour: t.hour, minute: t.minute }, opts.tz))
        .filter((at) => at.getTime() - CONFIG.deadlineBeforeGameMs > opts.now.getTime())
      if (viable.length > 0) {
        slots.push(...viable)
        daysUsed++
      }
    }
    day = { ...shiftWallDay(day, 1), hour: 0, minute: 0, weekday: 0 }
  }
  return slots.slice(0, CONFIG.maxPollOptions)
}
