// Global v1 settings. Hardcoded by design (SPEC §8) — per-group settings are v2.

const MIN = 60_000
const HOUR = 60 * MIN

export const CONFIG = {
  /** Players needed to lock a game (SPEC §4). */
  quorum: 4,
  /** Rally: voting closes this long before game time (SPEC §5). */
  deadlineBeforeGameMs: 1 * HOUR,
  /** Rally: stalled nudge fires this long before the deadline (SPEC §5). */
  nudgeBeforeDeadlineMs: 30 * MIN,
  /** Reminder pinged to locked-in players before game time (SPEC §5). */
  pregameBeforeMs: 10 * MIN,
  /** Game sooner than this at creation → short-notice fallback (SPEC §5). */
  shortNoticeMs: 75 * MIN,
  /** Short-notice fallback: deadline collapses to now + this (SPEC §5). */
  shortNoticeDeadlineMs: 5 * MIN,
  /** Poll default slots: wall-clock times offered per day (SPEC §3). */
  defaultSlotTimes: [
    { hour: 19, minute: 0 },
    { hour: 19, minute: 30 },
    { hour: 20, minute: 0 },
  ],
  /** Poll default slots: how many weekdays to offer (4 days × 3 times = 12 = WhatsApp's poll-option cap). */
  defaultSlotDays: 4,
  /** WhatsApp native polls allow at most 12 options. */
  maxPollOptions: 12,
  /** After this many reschedules, suggest switching to a sondage (SPEC §6). */
  suggestPollAfterReschedules: 3,
  /** Scheduler tick interval (SPEC §12). */
  tickMs: 30_000,
  /** colonist.io room id prefix; total id must stay ≤ 10 chars (SPEC §2). */
  lobbyPrefix: 'els',
  /** Default venue for LOCAL games when no @lieu is given; explicit @lieu overrides. */
  defaultVenue: "L'Oasis coffee",
} as const

export const ENV = {
  defaultTz: process.env.TZ_DEFAULT || 'Africa/Tunis',
  dbPath: process.env.DB_PATH || './el-shella.db',
  authDir: process.env.AUTH_DIR || './auth',
  logLevel: process.env.LOG_LEVEL || 'info',
}
