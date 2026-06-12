// Lifecycle timing math (SPEC §5). Pure — all instants computed from (gameAt, now).

import { CONFIG } from '../config.js'

export interface RallyTimings {
  /** Voting closes; auto-close fires if quorum not met. */
  deadlineAt: Date
  /** Stalled-rally nudge; null when skipped (short notice or already past). */
  nudgeAt: Date | null
  /** Pre-game reminder to locked-in players. */
  pregameAt: Date
}

export function rallyTimings(gameAt: Date, now: Date): RallyTimings {
  const game = gameAt.getTime()
  const shortNotice = game - now.getTime() < CONFIG.shortNoticeMs

  const deadline = shortNotice
    ? now.getTime() + CONFIG.shortNoticeDeadlineMs
    : game - CONFIG.deadlineBeforeGameMs

  let nudgeAt: Date | null = null
  if (!shortNotice) {
    const nudge = deadline - CONFIG.nudgeBeforeDeadlineMs
    if (nudge > now.getTime()) nudgeAt = new Date(nudge)
  }

  return {
    deadlineAt: new Date(deadline),
    nudgeAt,
    pregameAt: new Date(game - CONFIG.pregameBeforeMs),
  }
}

/** Poll voting closes 1h before the earliest candidate slot, collapsing to now+5min if late. */
export function pollDeadline(earliestSlot: Date, now: Date): Date {
  const deadline = earliestSlot.getTime() - CONFIG.deadlineBeforeGameMs
  if (deadline <= now.getTime()) return new Date(now.getTime() + CONFIG.shortNoticeDeadlineMs)
  return new Date(deadline)
}
