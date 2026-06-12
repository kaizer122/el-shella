// Session orchestrator: commands → session lifecycle → messages & scheduled jobs.
// All WhatsApp IO goes through the injected Messenger so this whole layer is
// unit-testable; the Baileys adapter implements Messenger in src/whatsapp/.

import { parseCommand } from '../commands/parse.js'
import { CONFIG } from '../config.js'
import type { JobRow, SessionRow, Store } from '../db/store.js'
import { STR, sessionDesc } from '../strings.fr.js'
import { formatClock, formatDeadline, formatGameTime, slotLabel } from './format.js'
import { lobbyUrl, newLobbyId } from './lobby.js'
import { type PollOption, type PollOutcome, type PollTallyEntry, pollResult } from './poll.js'
import { emojiToRallyAction, hasQuorum, rallyTally } from './rally.js'
import { defaultSlots, parseSlotToken } from './slots.js'
import { detectConcreteTime, parseTimeExpression } from './time.js'
import { pollDeadline, rallyTimings } from './timing.js'
import { isValidTz } from './tz.js'
import { tzFromPhoneJid } from './usertz.js'

export interface Messenger {
  /** Send a text message; returns the sent message id (or null on failure). */
  sendText(jid: string, text: string, mentions?: string[]): Promise<string | null>
  /** Edit a previously sent bot message; false when the edit fails (e.g. window expired). */
  editText(jid: string, editMessageId: string, text: string, mentions?: string[]): Promise<boolean>
  /** Send a native multi-answer poll; returns its id and messageSecret. */
  sendPoll(
    jid: string,
    title: string,
    optionLabels: string[],
  ): Promise<{ messageId: string; encKey: Buffer } | null>
  /** JIDs of the group's members, the bot itself excluded. */
  groupMemberJids(groupJid: string): Promise<string[]>
}

export interface Logger {
  info(obj: unknown, msg?: string): void
  warn(obj: unknown, msg?: string): void
  error(obj: unknown, msg?: string): void
}

const NOOP_LOGGER: Logger = { info: () => {}, warn: () => {}, error: () => {} }

export interface BotDeps {
  store: Store
  messenger: Messenger
  /** Display timezone for the group + parsing fallback (SPEC §1). */
  defaultTz: string
  now?: () => Date
  rng?: () => number
  logger?: Logger
}

export interface IncomingMessage {
  groupJid: string
  senderJid: string
  /** Phone-number JID of the sender when known (LID groups), for tz inference. */
  senderPn?: string | null
  text: string
}

export interface IncomingReaction {
  groupJid: string
  targetMessageId: string
  reactorJid: string
  /** Falsy text = reaction removed. */
  emoji: string | null
}

export interface IncomingPollVote {
  messageId: string
  voterJid: string
  /** Option labels currently selected by this voter (absolute set). */
  selectedLabels: string[]
}

const userpart = (jid: string): string => jid.split('@')[0]?.split(':')[0] ?? jid
const mentionTag = (jid: string): string => `@${userpart(jid)}`

/** Jobs for games this far in the past are dropped quietly (restart catch-up). */
const STALE_GAME_GRACE_MS = 15 * 60_000

export class Bot {
  private store: Store
  private messenger: Messenger
  private defaultTz: string
  private clock: () => Date
  private rng: () => number
  private log: Logger
  /** sessionId → senders already offered a reschedule (in-memory; resets on restart). */
  private rescheduleOffers = new Map<number, Set<string>>()

  constructor(deps: BotDeps) {
    this.store = deps.store
    this.messenger = deps.messenger
    this.defaultTz = deps.defaultTz
    this.clock = deps.now ?? (() => new Date())
    this.rng = deps.rng ?? Math.random
    this.log = deps.logger ?? NOOP_LOGGER
  }

  private now(): Date {
    return this.clock()
  }

  private resolveTz(senderJid: string, senderPn?: string | null): string {
    return (
      this.store.getUserTz(senderJid) ?? tzFromPhoneJid(senderPn ?? senderJid) ?? this.defaultTz
    )
  }

  // ── entry points ─────────────────────────────────────────────────────────

  async handleMessage(msg: IncomingMessage): Promise<void> {
    const cmd = parseCommand(msg.text)
    if (!cmd) {
      await this.maybeOfferReschedule(msg)
      return
    }
    switch (cmd.kind) {
      case 'help':
        await this.messenger.sendText(msg.groupJid, STR.help())
        return
      case 'tz':
        await this.setTz(msg, cmd.zone)
        return
      case 'cancel':
        await this.cancel(msg)
        return
      case 'reschedule':
        await this.reschedule(msg, cmd.timeText)
        return
      case 'rally':
        await this.createRally(msg, cmd.online, cmd.timeText, cmd.venue)
        return
      case 'poll':
        await this.createPoll(msg, cmd.online, cmd.slotTokens)
        return
    }
  }

  async handleReaction(r: IncomingReaction): Promise<void> {
    // Any-message lookup: the announcement, a fallback tally message, or a
    // reschedule ping are all valid vote targets.
    const session = this.store.sessionByAnyMessageId(r.targetMessageId)
    if (!session || session.mode !== 'rally') return
    if (session.status !== 'open' && session.status !== 'locked') return
    const action = emojiToRallyAction(r.emoji)

    if (action === 'retract') {
      const removed = this.store.deleteVote(session.id, r.reactorJid)
      if (!removed) return // e.g. 😂 from someone who never voted — nothing changed
    } else {
      this.store.setVote(session.id, r.reactorJid, action, this.now().getTime())
    }

    if (session.status !== 'open') return // late joiners on a locked game: recorded, silently
    const { ins } = rallyTally(this.store.votes(session.id))
    if (hasQuorum(ins.length)) {
      await this.lockRally(session, ins)
    } else {
      await this.updateTally(session, ins)
    }
  }

  async handlePollVote(v: IncomingPollVote): Promise<void> {
    const session = this.store.sessionByMessageId(v.messageId)
    if (!session || session.mode !== 'poll') return
    // 'locked' still records silently: latecomers tapping the winning slot
    // are welcome (SPEC §4) and must get the pregame ping.
    if (session.status !== 'open' && session.status !== 'locked') return
    if (v.selectedLabels.length === 0) {
      // A retraction only lowers counts — nothing to evaluate.
      this.store.deleteVote(session.id, v.voterJid)
      return
    }
    this.store.setVote(
      session.id,
      v.voterJid,
      JSON.stringify(v.selectedLabels),
      this.now().getTime(),
    )
    if (session.status !== 'open') return
    // SPEC §3: the poll locks the moment a slot reaches quorum — the
    // announcement promises it ("je confirme … dès 4 joueurs").
    const outcome = this.pollOutcome(session)
    if (outcome.winner) await this.lockPoll(session, outcome.winner)
  }

  /** Catch-up sweep: lock any open poll whose quorum arrived while this
   *  process was down (the vote rows exist but were never evaluated). */
  async recheckOpenPolls(): Promise<void> {
    const now = this.now().getTime()
    for (const session of this.store.openPollSessions()) {
      const outcome = this.pollOutcome(session)
      // A quorum on a slot already in the past is the deadline job's call
      // (stale-game handling) — never lock a game nobody can attend.
      if (outcome.winner && outcome.winner.at > now) {
        await this.lockPoll(session, outcome.winner)
      }
    }
  }

  private ticking = false

  /** Scheduler pulse: run everything that is due (SPEC §12). */
  async tick(): Promise<void> {
    // Re-entrancy guard: a tick stalled in a slow send must not let the next
    // interval re-pick (and double-fire) the jobs it has not completed yet.
    if (this.ticking) return
    this.ticking = true
    try {
      const due = this.store.dueJobs(this.now().getTime())
      for (const job of due) {
        // Complete first: a failing reminder must not retry-spam the group.
        this.store.completeJob(job.id)
        try {
          await this.runJob(job)
        } catch (err) {
          this.log.error({ err, job }, 'job failed')
        }
      }
    } finally {
      this.ticking = false
    }
  }

  // ── rally ────────────────────────────────────────────────────────────────

  private async createRally(
    msg: IncomingMessage,
    online: boolean,
    timeText: string,
    venue: string | null,
  ): Promise<void> {
    const now = this.now()
    const tz = this.resolveTz(msg.senderJid, msg.senderPn)
    const parsed = timeText === '' ? null : parseTimeExpression(timeText, { now, tz })
    if (!parsed) {
      await this.messenger.sendText(msg.groupJid, STR.badTime())
      return
    }
    if (parsed.date.getTime() <= now.getTime()) {
      await this.messenger.sendText(msg.groupJid, STR.pastTime())
      return
    }

    await this.replaceActive(msg.groupJid)

    // Local games have a house venue; online games happen on colonist.io.
    const effectiveVenue = online ? venue : (venue ?? CONFIG.defaultVenue)
    const session = this.store.createSession({
      groupJid: msg.groupJid,
      mode: 'rally',
      gameType: online ? 'online' : 'local',
      gameAt: parsed.date.getTime(),
      venue: effectiveVenue,
      creatorJid: msg.senderJid,
      createdAt: now.getTime(),
    })
    if (online) this.store.updateSession(session.id, { lobbyId: newLobbyId(this.rng) })
    // The proposer is in by definition.
    this.store.setVote(session.id, msg.senderJid, 'in', now.getTime())

    const timings = rallyTimings(parsed.date, now)
    this.store.addJob(session.id, 'deadline', timings.deadlineAt.getTime())
    if (timings.nudgeAt) this.store.addJob(session.id, 'nudge', timings.nudgeAt.getTime())

    const text = this.rallyText(parsed.date, effectiveVenue, online, [msg.senderJid])
    const messageId = await this.messenger.sendText(msg.groupJid, text, [msg.senderJid])
    if (messageId) this.store.updateSession(session.id, { messageId })
  }

  private rallyText(gameAt: Date, venue: string | null, online: boolean, ins: string[]): string {
    const created = STR.rallyCreated(
      formatGameTime(gameAt, this.defaultTz, this.now()),
      venue,
      online,
    )
    return `${created}\n\n${STR.rallyTally(ins.length, ins.map(mentionTag))}`
  }

  /** Live tally (SPEC §3): edit the announcement; if the edit window has
   *  closed, send a fresh tally message and keep editing that one. */
  private async updateTally(session: SessionRow, ins: string[]): Promise<void> {
    const fresh = this.store.getSession(session.id)
    if (!fresh) return
    const editTarget = fresh.tallyMessageId ?? fresh.messageId
    const text = fresh.tallyMessageId
      ? STR.rallyTally(ins.length, ins.map(mentionTag))
      : this.rallyText(new Date(fresh.gameAt ?? 0), fresh.venue, fresh.gameType === 'online', ins)
    if (editTarget && (await this.messenger.editText(fresh.groupJid, editTarget, text, ins))) {
      return
    }
    const sentId = await this.messenger.sendText(
      fresh.groupJid,
      STR.rallyTally(ins.length, ins.map(mentionTag)),
      ins,
    )
    if (sentId) this.store.updateSession(session.id, { tallyMessageId: sentId })
  }

  private async lockRally(session: SessionRow, ins: string[]): Promise<void> {
    const fresh = this.store.getSession(session.id)
    if (!fresh || fresh.gameAt === null) return
    this.store.cancelJobs(fresh.id, ['deadline', 'nudge'])
    this.store.updateSession(fresh.id, { status: 'locked' })
    this.store.addJob(fresh.id, 'pregame', fresh.gameAt - CONFIG.pregameBeforeMs)
    await this.messenger.sendText(
      fresh.groupJid,
      STR.rallyLocked(
        formatGameTime(new Date(fresh.gameAt), this.defaultTz, this.now()),
        fresh.venue,
        ins.map(mentionTag),
        fresh.gameType === 'online' && fresh.lobbyId ? lobbyUrl(fresh.lobbyId) : null,
      ),
      ins,
    )
  }

  // ── poll ─────────────────────────────────────────────────────────────────

  private async createPoll(
    msg: IncomingMessage,
    online: boolean,
    slotTokens: string[],
  ): Promise<void> {
    const now = this.now()
    const tz = this.resolveTz(msg.senderJid, msg.senderPn)

    let slots: Date[]
    if (slotTokens.length === 0) {
      slots = defaultSlots({ now, tz: this.defaultTz })
    } else {
      slots = []
      for (const token of slotTokens) {
        const at = parseSlotToken(token, { now, tz })
        if (!at) {
          await this.messenger.sendText(msg.groupJid, STR.badSlot(token))
          return
        }
        slots.push(at)
      }
    }
    // chronological + dedupe
    slots = [...new Map(slots.map((d) => [d.getTime(), d])).values()].sort(
      (a, b) => a.getTime() - b.getTime(),
    )
    if (slots.length === 0) {
      await this.messenger.sendText(msg.groupJid, STR.badTime())
      return
    }
    if (slots.length === 1) {
      // WhatsApp polls need 2–12 options; a single time is just a rally.
      const onlySlot = slots[0]
      const example = slotTokens[0] ?? (onlySlot ? formatClock(onlySlot, this.defaultTz) : '20h')
      await this.messenger.sendText(msg.groupJid, STR.singleSlotPoll(example))
      return
    }
    if (slots.length > CONFIG.maxPollOptions) {
      await this.messenger.sendText(msg.groupJid, STR.tooManySlots(CONFIG.maxPollOptions))
      return
    }

    await this.replaceActive(msg.groupJid)

    const options: PollOption[] = slots.map((d) => ({
      label: slotLabel(d, this.defaultTz),
      at: d.getTime(),
    }))
    const session = this.store.createSession({
      groupJid: msg.groupJid,
      mode: 'poll',
      gameType: online ? 'online' : 'local',
      gameAt: null,
      venue: null,
      creatorJid: msg.senderJid,
      createdAt: now.getTime(),
    })
    if (online) this.store.updateSession(session.id, { lobbyId: newLobbyId(this.rng) })

    const sent = await this.messenger.sendPoll(
      msg.groupJid,
      STR.pollTitle,
      options.map((o) => o.label),
    )
    if (!sent) {
      this.log.error({ groupJid: msg.groupJid }, 'poll send failed')
      this.store.updateSession(session.id, { status: 'cancelled' })
      // The previous session was already replaced — never leave the group
      // silently sessionless (SPEC §7).
      await this.messenger.sendText(msg.groupJid, STR.pollSendFailed())
      return
    }
    this.store.updateSession(session.id, {
      messageId: sent.messageId,
      pollEncKey: sent.encKey,
      pollOptions: JSON.stringify(options),
    })

    const firstSlot = slots[0]
    if (!firstSlot) return
    const deadline = pollDeadline(firstSlot, now)
    this.store.addJob(session.id, 'deadline', deadline.getTime())
    await this.messenger.sendText(
      msg.groupJid,
      STR.pollCreated(formatDeadline(deadline, this.defaultTz, now), online),
    )
  }

  // ── scheduled jobs ───────────────────────────────────────────────────────

  private async runJob(job: JobRow): Promise<void> {
    const session = this.store.getSession(job.sessionId)
    if (!session) return
    // Downtime guard: never send zombie announcements ("c'est dans 10
    // minutes !") for games whose time is already well past.
    if (session.gameAt !== null && session.gameAt < this.now().getTime() - STALE_GAME_GRACE_MS) {
      if (session.status === 'open') {
        this.store.cancelJobs(session.id)
        this.store.updateSession(session.id, { status: 'closed' })
      }
      return
    }
    switch (job.type) {
      case 'deadline':
        if (session.status !== 'open') return
        if (session.mode === 'rally') await this.rallyDeadline(session)
        else await this.pollDeadlineJob(session)
        return
      case 'nudge':
        await this.nudge(session)
        return
      case 'pregame':
        await this.pregame(session)
        return
    }
  }

  private async rallyDeadline(session: SessionRow): Promise<void> {
    const { ins } = rallyTally(this.store.votes(session.id))
    if (hasQuorum(ins.length)) {
      // Race guard: quorum reached right at the deadline still locks the game.
      await this.lockRally(session, ins)
      return
    }
    this.store.cancelJobs(session.id)
    this.store.updateSession(session.id, { status: 'closed' })
    await this.messenger.sendText(
      session.groupJid,
      STR.rallyDead(
        formatGameTime(new Date(session.gameAt ?? 0), this.defaultTz, this.now()),
        ins.length,
      ),
    )
  }

  private async pollDeadlineJob(session: SessionRow): Promise<void> {
    const now = this.now().getTime()
    const options: PollOption[] = JSON.parse(session.pollOptions ?? '[]')
    // Downtime catch-up can run this job long after fire_at. Only slots
    // people can still attend are eligible — runJob's stale-game guard never
    // covers open polls (their gameAt is null), so the check lives here.
    const live = options.filter((o) => o.at > now)
    if (live.length === 0) {
      // Every slot passed while the bot was down: close without zombie
      // announcements (same spirit as runJob's stale-game guard).
      this.store.cancelJobs(session.id)
      this.store.updateSession(session.id, { status: 'closed' })
      return
    }
    const outcome = this.pollOutcome(session, live)

    if (outcome.winner) {
      // Race guard: a quorum whose vote was recorded but never evaluated
      // (downtime, older build) still locks at the deadline.
      await this.lockPoll(session, outcome.winner)
      return
    }

    this.store.cancelJobs(session.id)
    this.store.updateSession(session.id, { status: 'closed' })
    await this.messenger.sendText(
      session.groupJid,
      STR.pollNoQuorum(outcome.best?.label ?? null, outcome.best?.voters.length ?? 0),
    )
  }

  private pollOutcome(session: SessionRow, options?: PollOption[]): PollOutcome {
    const opts: PollOption[] = options ?? JSON.parse(session.pollOptions ?? '[]')
    const votes: Record<string, string[]> = {}
    for (const row of this.store.votes(session.id)) {
      try {
        votes[row.voter] = JSON.parse(row.vote)
      } catch {
        // ignore malformed vote rows
      }
    }
    return pollResult(opts, votes, CONFIG.quorum)
  }

  private async lockPoll(session: SessionRow, winner: PollTallyEntry): Promise<void> {
    // Re-read before committing: a vote replay, a concurrent sweep or a
    // deadline tick may have locked/closed this session while another lock
    // path was suspended in a send (same pattern as lockRally).
    const fresh = this.store.getSession(session.id)
    if (!fresh || fresh.status !== 'open') return
    this.store.cancelJobs(fresh.id)
    this.store.updateSession(fresh.id, { status: 'locked', gameAt: winner.at })
    this.store.addJob(fresh.id, 'pregame', winner.at - CONFIG.pregameBeforeMs)
    const sent = await this.messenger.sendText(
      fresh.groupJid,
      STR.pollWinner(
        winner.label,
        winner.voters.length,
        winner.voters.map(mentionTag),
        fresh.gameType === 'online' && fresh.lobbyId ? lobbyUrl(fresh.lobbyId) : null,
      ),
      winner.voters,
    )
    // The lock is committed either way (complete-first, no retry-spam); the
    // pregame ping stays as the announcement of last resort.
    if (!sent) this.log.error({ sessionId: fresh.id }, 'poll winner announcement failed to send')
  }

  private async nudge(session: SessionRow): Promise<void> {
    if (session.status !== 'open' || session.mode !== 'rally' || session.gameAt === null) return
    const votes = this.store.votes(session.id)
    const { ins } = rallyTally(votes)
    if (hasQuorum(ins.length)) return
    // Compare on userparts: the same human can surface with/without a device
    // suffix or in different jid forms between reactions and group metadata.
    const responded = new Set(votes.map((v) => userpart(v.voter)))
    const members = await this.messenger.groupMemberJids(session.groupJid)
    const silent = members.filter((m) => !responded.has(userpart(m)))
    const deadline = new Date(session.gameAt - CONFIG.deadlineBeforeGameMs)
    await this.messenger.sendText(
      session.groupJid,
      STR.rallyNudge(
        formatGameTime(new Date(session.gameAt), this.defaultTz, this.now()),
        CONFIG.quorum - ins.length,
        silent.map(mentionTag),
        formatClock(deadline, this.defaultTz),
      ),
      silent,
    )
  }

  private async pregame(session: SessionRow): Promise<void> {
    if (session.status !== 'locked' || session.gameAt === null) return
    const { ins } = rallyTally(this.store.votes(session.id))
    const players = session.mode === 'poll' ? (this.pollWinnerVoters(session) ?? ins) : ins
    await this.messenger.sendText(
      session.groupJid,
      STR.pregame(
        formatGameTime(new Date(session.gameAt), this.defaultTz, this.now()),
        session.venue,
        players.map(mentionTag),
        session.gameType === 'online' && session.lobbyId ? lobbyUrl(session.lobbyId) : null,
      ),
      players,
    )
  }

  /** Voters of the locked poll slot (poll votes are JSON label arrays, not in/out). */
  private pollWinnerVoters(session: SessionRow): string[] | null {
    if (session.gameAt === null) return null
    const options: PollOption[] = JSON.parse(session.pollOptions ?? '[]')
    const winning = options.find((o) => o.at === session.gameAt)
    if (!winning) return null
    const voters: string[] = []
    for (const row of this.store.votes(session.id)) {
      try {
        if ((JSON.parse(row.vote) as string[]).includes(winning.label)) voters.push(row.voter)
      } catch {
        // ignore malformed vote rows
      }
    }
    return voters
  }

  // ── reschedule / cancel / tz (SPEC §6, §9) ───────────────────────────────

  private async reschedule(msg: IncomingMessage, timeText: string): Promise<void> {
    const now = this.now()
    const session =
      this.store.activeSession(msg.groupJid) ??
      this.store.upcomingLockedSession(msg.groupJid, now.getTime())
    if (!session) {
      await this.messenger.sendText(msg.groupJid, STR.changerNoSession())
      return
    }
    // An OPEN poll has its slots inside the vote — changer makes no sense.
    // A LOCKED poll is just a confirmed game: reschedule it like a rally.
    if (session.mode === 'poll' && session.status === 'open') {
      await this.messenger.sendText(msg.groupJid, STR.changerOnPoll())
      return
    }

    const tz = this.resolveTz(msg.senderJid, msg.senderPn)
    const parsed = timeText === '' ? null : parseTimeExpression(timeText, { now, tz })
    if (!parsed) {
      await this.messenger.sendText(msg.groupJid, STR.badTime())
      return
    }
    if (parsed.date.getTime() <= now.getTime()) {
      await this.messenger.sendText(msg.groupJid, STR.pastTime())
      return
    }

    const previousIns =
      session.mode === 'poll'
        ? (this.pollWinnerVoters(session) ?? [])
        : rallyTally(this.store.votes(session.id)).ins
    this.store.clearVotes(session.id)
    this.store.cancelJobs(session.id)
    const count = session.rescheduleCount + 1
    this.store.updateSession(session.id, {
      status: 'open',
      mode: 'rally', // re-confirmation happens via ✅ reactions from here on
      gameAt: parsed.date.getTime(),
      rescheduleCount: count,
      tallyMessageId: null,
    })
    const timings = rallyTimings(parsed.date, now)
    this.store.addJob(session.id, 'deadline', timings.deadlineAt.getTime())
    if (timings.nudgeAt) this.store.addJob(session.id, 'nudge', timings.nudgeAt.getTime())

    // The reschedule ping becomes the vote target: reacting ✅ to the message
    // that tagged you must count (SPEC §6 re-confirm).
    const pingId = await this.messenger.sendText(
      msg.groupJid,
      STR.rescheduled(
        formatGameTime(parsed.date, this.defaultTz, now),
        previousIns.map(mentionTag),
      ),
      previousIns,
    )
    if (pingId) this.store.updateSession(session.id, { messageId: pingId })
    if (count >= CONFIG.suggestPollAfterReschedules) {
      await this.messenger.sendText(msg.groupJid, STR.suggestPoll())
    }
  }

  private async cancel(msg: IncomingMessage): Promise<void> {
    const session =
      this.store.activeSession(msg.groupJid) ??
      this.store.upcomingLockedSession(msg.groupJid, this.now().getTime())
    if (!session) {
      await this.messenger.sendText(msg.groupJid, STR.nothingToCancel())
      return
    }
    this.store.cancelJobs(session.id)
    this.store.updateSession(session.id, { status: 'cancelled' })
    await this.messenger.sendText(msg.groupJid, STR.cancelled())
  }

  private async setTz(msg: IncomingMessage, zone: string | null): Promise<void> {
    if (!zone || !isValidTz(zone)) {
      await this.messenger.sendText(msg.groupJid, STR.tzInvalid(zone ?? ''))
      return
    }
    this.store.setUserTz(msg.senderJid, zone)
    await this.messenger.sendText(msg.groupJid, STR.tzSet(zone))
  }

  /** A new rally/poll replaces the in-progress session, with an announcement (SPEC §7). */
  private async replaceActive(groupJid: string): Promise<void> {
    const active = this.store.activeSession(groupJid)
    if (!active) return
    this.store.cancelJobs(active.id)
    this.store.updateSession(active.id, { status: 'cancelled' })
    this.rescheduleOffers.delete(active.id)
    const timeStr = active.gameAt
      ? formatGameTime(new Date(active.gameAt), this.defaultTz, this.now())
      : null
    await this.messenger.sendText(groupJid, STR.replaced(sessionDesc(active.mode, timeStr)))
  }

  /** SPEC §6: a non-joiner naming a concrete time gets pointed at !catan changer. */
  private async maybeOfferReschedule(msg: IncomingMessage): Promise<void> {
    const session = this.store.activeSession(msg.groupJid)
    if (!session || session.mode !== 'rally') return
    const { ins } = rallyTally(this.store.votes(session.id))
    if (ins.includes(msg.senderJid)) return

    const offered = this.rescheduleOffers.get(session.id) ?? new Set<string>()
    if (offered.has(msg.senderJid)) return

    const now = this.now()
    const tz = this.resolveTz(msg.senderJid, msg.senderPn)
    const detected = detectConcreteTime(msg.text, { now, tz })
    if (!detected) return

    offered.add(msg.senderJid)
    this.rescheduleOffers.set(session.id, offered)
    // Format in the PROPOSER's tz: the offer's copy-pasteable "!catan changer
    // <heure>" gets re-parsed in their tz, so both must agree.
    await this.messenger.sendText(
      msg.groupJid,
      STR.rescheduleOffer(formatGameTime(detected, tz, now)),
    )
  }
}
