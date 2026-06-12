// French, 24h display of game times (SPEC §9b). Never AM/PM.

import { wallTimeToInstant, zonedParts } from './tz.js'

const hm = (h: number, m: number) => `${h}h${String(m).padStart(2, '0')}`
const two = (n: number) => String(n).padStart(2, '0')

/** "20h00" — bare wall-clock time in `tz`. */
export function formatClock(date: Date, tz: string): string {
  const p = zonedParts(date, tz)
  return hm(p.hour, p.minute)
}

const dayStart = (date: Date, tz: string): number => {
  const p = zonedParts(date, tz)
  return wallTimeToInstant({ ...p, hour: 0, minute: 0 }, tz).getTime()
}

/** "ce soir à 20h00" / "demain à 19h30" / "mardi à 20h00" / "samedi 27 juin à 20h00". */
export function formatGameTime(game: Date, tz: string, now: Date): string {
  const clock = formatClock(game, tz)
  const dayDiff = Math.round((dayStart(game, tz) - dayStart(now, tz)) / 86_400_000)
  if (dayDiff === 0) {
    return zonedParts(game, tz).hour >= 17 ? `ce soir à ${clock}` : `aujourd'hui à ${clock}`
  }
  if (dayDiff === 1) return `demain à ${clock}`
  if (dayDiff < 7) {
    const weekday = new Intl.DateTimeFormat('fr-FR', { timeZone: tz, weekday: 'long' }).format(game)
    return `${weekday} à ${clock}`
  }
  const full = new Intl.DateTimeFormat('fr-FR', {
    timeZone: tz,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(game)
  return `${full} à ${clock}`
}

/**
 * Deadline display for "Votez avant …": clock-only when the deadline is today
 * ("avant aujourd'hui à 18h00" is broken French), full form otherwise.
 */
export function formatDeadline(deadline: Date, tz: string, now: Date): string {
  const sameDay = dayStart(deadline, tz) === dayStart(now, tz)
  return sameDay ? formatClock(deadline, tz) : formatGameTime(deadline, tz, now)
}

/**
 * "ven 12/06 19h00" — explicit, unambiguous poll-option label.
 * Also the stable key votes are matched against, so it must be unique per slot.
 */
export function slotLabel(date: Date, tz: string): string {
  const p = zonedParts(date, tz)
  const wd = new Intl.DateTimeFormat('fr-FR', { timeZone: tz, weekday: 'short' })
    .format(date)
    .replace('.', '')
  return `${wd} ${two(p.day)}/${two(p.month)} ${hm(p.hour, p.minute)}`
}
