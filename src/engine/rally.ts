// Rally voting: ✅/❌ emoji reactions (SPEC §3).

import { CONFIG } from '../config.js'

export type RallyAction = 'in' | 'out' | 'retract'

/**
 * Map a reaction emoji to a rally action. Reaction REMOVAL arrives as a
 * falsy text (Baileys `messages.reaction`), which retracts the vote.
 * Only ✅/❌ count as votes (SPEC §3) — but WhatsApp replaces a user's
 * previous reaction, so ANY other emoji means their ✅/❌ is gone: retract.
 */
export function emojiToRallyAction(text: string | null | undefined): RallyAction {
  if (!text) return 'retract'
  const emoji = text.replace(/️/g, '')
  if (emoji === '✅') return 'in'
  if (emoji === '❌') return 'out'
  return 'retract'
}

export interface RallyTally {
  ins: string[]
  outs: string[]
}

export function rallyTally(rows: ReadonlyArray<{ voter: string; vote: string }>): RallyTally {
  const ins: string[] = []
  const outs: string[] = []
  for (const row of rows) {
    if (row.vote === 'in') ins.push(row.voter)
    else if (row.vote === 'out') outs.push(row.voter)
  }
  return { ins, outs }
}

export function hasQuorum(count: number): boolean {
  return count >= CONFIG.quorum
}
