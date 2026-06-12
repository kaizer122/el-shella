// Poll outcome: most votes wins; ties break to the earliest slot (SPEC §3).

export interface PollOption {
  label: string
  /** Slot instant, epoch ms. */
  at: number
}

export interface PollTallyEntry extends PollOption {
  voters: string[]
}

export interface PollOutcome {
  tallies: PollTallyEntry[]
  /** Locked slot, or null when no slot meets quorum. */
  winner: PollTallyEntry | null
  /** Best-scoring slot for the "no quorum" report; null if nobody voted. */
  best: PollTallyEntry | null
}

/**
 * @param votes voter → labels of every option they selected (absolute set;
 *              a poll re-vote replaces the previous selection upstream).
 */
export function pollResult(
  options: ReadonlyArray<PollOption>,
  votes: Readonly<Record<string, ReadonlyArray<string>>>,
  quorum: number,
): PollOutcome {
  const tallies: PollTallyEntry[] = options.map((o) => ({ ...o, voters: [] }))
  const byLabel = new Map(tallies.map((t) => [t.label, t]))
  for (const [voter, labels] of Object.entries(votes)) {
    for (const label of labels) {
      byLabel.get(label)?.voters.push(voter)
    }
  }

  const max = Math.max(0, ...tallies.map((t) => t.voters.length))
  if (max === 0) return { tallies, winner: null, best: null }

  const top = tallies.filter((t) => t.voters.length === max).sort((a, b) => a.at - b.at)
  const best = top[0] ?? null
  return { tallies, winner: max >= quorum ? best : null, best }
}
