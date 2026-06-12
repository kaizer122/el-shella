// Time-expression parsing: French (chrono-node `fr`) + darija starter layer + digit times.
// All parsing is done in the author's timezone (SPEC §1, §9b).

import { fr as chronoFr } from 'chrono-node'
import { tzOffsetMinutes, wallTimeToInstant, zonedParts } from './tz.js'

export interface ParseOpts {
  now: Date
  tz: string
  /** Roll implied dates forward to the future (default true). */
  forwardDate?: boolean
}

export interface ParsedTime {
  date: Date
  matchedText: string
}

/**
 * Darija → French rewriting, applied before chrono parses.
 * ⚠️ Starter set (HANDOVER §4) — vocabulary to be refined with the native speaker.
 * `m3a <n>` is read as an EVENING time for n ≤ 11 (Catan games happen at night);
 * `m3a 8` → "à 20h". Explicit 24h values (`m3a 15`) pass through unchanged.
 */
export function normalizeDarija(text: string): string {
  return text
    .replace(/\bm3a\s+(\d{1,2})h?(?:\s*(?:w|ou|o)\s*nos\b)?/gi, (m, n: string) => {
      const raw = Number(n)
      // 1-11 → evening; 12 → midnight (⚠️ native-speaker call), 13+ literal.
      const hour = raw >= 1 && raw <= 11 ? raw + 12 : raw === 12 ? 0 : raw
      const half = /nos\s*$/i.test(m.trim())
      return `à ${hour}h${half ? '30' : ''}`
    })
    .replace(/\blyoum\b/gi, "aujourd'hui")
    .replace(/\bghodwa\b/gi, 'demain')
    .replace(/\b(?:had\s+)?lila\b/gi, 'ce soir')
}

const DAY_MS = 86_400_000

/** Shift a wall-clock date by whole days in pure calendar space. */
const shiftWallDay = (
  wall: { year: number; month: number; day: number },
  days: number,
): { year: number; month: number; day: number } => {
  const d = new Date(Date.UTC(wall.year, wall.month - 1, wall.day) + days * DAY_MS)
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }
}

/**
 * Parse a time expression into an instant. Returns null unless the text contains
 * a concrete clock time (a certain hour) — "samedi" alone is not schedulable.
 *
 * Ambiguity rule: a bare small hour with no meridiem ("8h") resolves to its
 * NEXT occurrence — at 14:00, "8h" means tonight 20:00, not tomorrow morning.
 * The returned date may be in the past for explicitly-past expressions;
 * callers decide how to reject those.
 */
export function parseTimeExpression(text: string, opts: ParseOpts): ParsedTime | null {
  const normalized = normalizeDarija(text)
  const chronoOpts = { forwardDate: opts.forwardDate ?? true }
  const offset = tzOffsetMinutes(opts.now, opts.tz)
  let result = chronoFr.parse(normalized, { instant: opts.now, timezone: offset }, chronoOpts)[0]
  if (!result || !result.start.isCertain('hour')) return null

  // The offset was sampled at `now`; if the parsed date sits on the other side
  // of a DST transition the wall time is off by the DST delta — re-parse with
  // the offset that actually applies at the target.
  const targetOffset = tzOffsetMinutes(result.start.date(), opts.tz)
  if (targetOffset !== offset) {
    const reparsed = chronoFr.parse(
      normalized,
      { instant: opts.now, timezone: targetOffset },
      chronoOpts,
    )[0]
    if (reparsed?.start.isCertain('hour')) result = reparsed
  }

  let date = result.start.date()

  // chrono fr does not consume "du matin"/"du soir" suffixes — read them ourselves.
  const after = normalized.slice(result.index + result.text.length)
  const amSuffix = /^\s*(?:du|le)\s+mat(?:in)?\b/i.test(after)
  const pmSuffix = /^\s*(?:du\s+soir|de\s+l['’]\s*ap)/i.test(after)

  // An explicitly-named day ("demain", "samedi") must never be shifted to a
  // neighbouring day by the ambiguity handling below.
  const dayKnown = result.start.isCertain('day') || result.start.isCertain('weekday')
  const dayOffsets = dayKnown ? [0] : [-1, 0]

  const hour = result.start.get('hour') ?? 0
  if (pmSuffix && hour >= 1 && hour <= 11) {
    // chrono read the bare hour as AM and may already have rolled the date forward;
    // after shifting to PM, prefer the earliest occurrence that is still future.
    const wall = zonedParts(date, opts.tz)
    const sameDay = wallTimeToInstant({ ...wall, hour: wall.hour + 12 }, opts.tz)
    const prevDay = wallTimeToInstant(
      { ...shiftWallDay(wall, -1), hour: wall.hour + 12, minute: wall.minute },
      opts.tz,
    )
    date = !dayKnown && prevDay.getTime() > opts.now.getTime() ? prevDay : sameDay
  }

  // Evening preference for meridiem-ambiguous small hours.
  const ambiguous = !result.start.isCertain('meridiem') && !amSuffix && !pmSuffix
  if (ambiguous && hour >= 1 && hour <= 11) {
    const wall = zonedParts(date, opts.tz)
    const candidates: Date[] = []
    for (const dayOffset of dayOffsets) {
      const day = shiftWallDay(wall, dayOffset)
      for (const h of [hour, hour + 12]) {
        if (h > 23) continue
        candidates.push(wallTimeToInstant({ ...day, hour: h, minute: wall.minute }, opts.tz))
      }
    }
    const future = candidates.filter((c) => c.getTime() > opts.now.getTime())
    if (future.length > 0) {
      date = future.reduce((a, b) => (a.getTime() <= b.getTime() ? a : b))
    }
  }

  return { date, matchedText: result.text }
}

/**
 * Strict concrete-time detection for the reschedule hint (SPEC §6):
 * only fires on a certain clock time that lies in the future.
 * Vague time talk ("wa9t ?", "le temps", "plus tard") never triggers.
 */
export function detectConcreteTime(text: string, opts: ParseOpts): Date | null {
  // No forwardDate here: "8h du matin c'était trop tôt" must resolve to TODAY's
  // (past) 8h and be dropped, instead of rolling forward to tomorrow.
  const parsed = parseTimeExpression(text, { ...opts, forwardDate: false })
  if (!parsed) return null
  // Relative durations ("dans 5 min", "dans 2 heures") are arrival chatter,
  // not schedule proposals.
  if (/^dans\b/i.test(parsed.matchedText.trim())) return null
  return parsed.date.getTime() > opts.now.getTime() ? parsed.date : null
}
