import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Store, openDb } from '../db/store.js'
import { Bot, type Messenger } from './session.js'

const G = 'shella@g.us'
const ALICE = '100@lid'
const BOB = '200@lid'
const CAROL = '300@lid'
const DAVE = '400@lid'
const EVE = '500@lid'

class FakeMessenger implements Messenger {
  sent: { jid: string; text: string; mentions?: string[] }[] = []
  edits: { jid: string; editMessageId: string; text: string }[] = []
  polls: { jid: string; title: string; optionLabels: string[] }[] = []
  members: string[] = [ALICE, BOB, CAROL, DAVE, EVE]
  editResult = true
  pollFails = false
  textFails = false
  /** When set, sendText awaits this gate (for re-entrancy tests). */
  sendGate: Promise<void> | null = null
  private n = 0

  async sendText(jid: string, text: string, mentions?: string[]) {
    if (this.sendGate) await this.sendGate
    if (this.textFails) return null
    this.sent.push({ jid, text, mentions })
    return `m${++this.n}`
  }
  async editText(jid: string, editMessageId: string, text: string) {
    this.edits.push({ jid, editMessageId, text })
    return this.editResult
  }
  async sendPoll(jid: string, title: string, optionLabels: string[]) {
    if (this.pollFails) return null
    this.polls.push({ jid, title, optionLabels })
    return { messageId: `poll${++this.n}`, encKey: Buffer.from('secret') }
  }
  async groupMemberJids(_groupJid: string) {
    return this.members
  }
  lastText() {
    return this.sent[this.sent.length - 1]
  }
}

// Friday 2026-06-12, 14:00 in Tunis
const T0 = '2026-06-12T13:00:00Z'

function setup(startIso = T0) {
  let clock = new Date(startIso).getTime()
  const store = new Store(openDb(':memory:'))
  const messenger = new FakeMessenger()
  const errors: unknown[] = []
  const bot = new Bot({
    store,
    messenger,
    defaultTz: 'Africa/Tunis',
    now: () => new Date(clock),
    rng: () => 0.42,
    logger: { info: () => {}, warn: () => {}, error: (obj) => errors.push(obj) },
  })
  return {
    store,
    messenger,
    bot,
    errors,
    setClock: (iso: string) => {
      clock = new Date(iso).getTime()
    },
  }
}

const msg = (text: string, sender = ALICE) => ({ groupJid: G, senderJid: sender, text })
const react = (emoji: string | null, reactor: string, target: string) => ({
  groupJid: G,
  targetMessageId: target,
  reactorJid: reactor,
  emoji,
})

// ── rally creation ───────────────────────────────────────────────────────────

test('rally: creates session, auto-joins creator, schedules deadline+nudge', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h @chez Sami'))

  const s = store.activeSession(G)
  assert.ok(s)
  assert.equal(s.mode, 'rally')
  assert.equal(s.gameType, 'local')
  assert.equal(s.gameAt, new Date('2026-06-12T19:00:00Z').getTime())
  assert.equal(s.venue, 'chez Sami')
  assert.equal(s.messageId, 'm1')
  assert.deepEqual(
    store.votes(s.id).map((v) => [v.voter, v.vote]),
    [[ALICE, 'in']],
  )
  // deadline at 19:00 Tunis (18:00Z), nudge 30min earlier
  const jobs = store.dueJobs(new Date('2026-06-12T18:00:00Z').getTime())
  assert.deepEqual(
    jobs.map((j) => j.type),
    ['nudge', 'deadline'],
  )
  assert.ok(messenger.sent[0]?.text.includes('chez Sami'))
  assert.ok(messenger.sent[0]?.text.includes('✅'))
})

test('local rally without venue defaults to L’Oasis coffee', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  assert.equal(store.activeSession(G)?.venue, "L'Oasis coffee")
  assert.ok(messenger.sent[0]?.text.includes("L'Oasis coffee"))
})

test('online rally gets no default venue (the game happens on colonist.io)', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan enligne ce soir 20h'))
  assert.equal(store.activeSession(G)?.venue, null)
})

test('rally: unparseable time → badTime, no session', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan euh bientôt'))
  assert.equal(store.activeSession(G), undefined)
  assert.ok(messenger.sent[0]?.text.includes("J'ai pas compris"))
})

test('rally: past explicit time → pastTime, no session', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan hier 20h'))
  assert.equal(store.activeSession(G), undefined)
  assert.ok(messenger.sent[0]?.text.includes('passée'))
})

// ── reactions & locking ──────────────────────────────────────────────────────

test('rally: ✅ to quorum locks the game, reschedules jobs', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)

  await bot.handleReaction(react('✅', BOB, 'm1'))
  await bot.handleReaction(react('✅', CAROL, 'm1'))
  assert.equal(store.getSession(s.id)?.status, 'open')
  assert.equal(messenger.edits.length, 2) // live tally edits

  await bot.handleReaction(react('✅', DAVE, 'm1'))
  const locked = store.getSession(s.id)
  assert.equal(locked?.status, 'locked')
  const lockMsg = messenger.lastText()
  assert.ok(lockMsg?.text.includes('confirmé'))
  assert.deepEqual(lockMsg?.mentions, [ALICE, BOB, CAROL, DAVE])
  // deadline & nudge cancelled; only pregame remains (game − 10min)
  const due = store.dueJobs(new Date('2026-06-12T19:00:00Z').getTime())
  assert.deepEqual(
    due.map((j) => [j.type, j.fireAt]),
    [['pregame', new Date('2026-06-12T18:50:00Z').getTime()]],
  )
})

test('rally: ❌ and retraction update the tally', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)

  await bot.handleReaction(react('❌', BOB, 'm1'))
  assert.deepEqual(
    store.votes(s.id).map((v) => [v.voter, v.vote]),
    [
      [ALICE, 'in'],
      [BOB, 'out'],
    ],
  )
  await bot.handleReaction(react(null, BOB, 'm1')) // reaction removed
  assert.deepEqual(
    store.votes(s.id).map((v) => v.voter),
    [ALICE],
  )
})

test('rally: irrelevant emojis and unknown messages are ignored', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const before = messenger.edits.length
  await bot.handleReaction(react('😂', BOB, 'm1'))
  await bot.handleReaction(react('✅', BOB, 'unrelated-msg'))
  const s = store.activeSession(G)
  assert.ok(s)
  assert.equal(store.votes(s.id).length, 1)
  assert.equal(messenger.edits.length, before)
})

test('rally: tally edit failure falls back to a fresh tally message', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  messenger.editResult = false
  await bot.handleReaction(react('✅', BOB, 'm1'))
  const s = store.activeSession(G)
  assert.ok(s)
  assert.ok(s.tallyMessageId, 'a new tally message id is stored')
  assert.ok(messenger.lastText()?.text.includes('2/4'))
})

test('changing ✅ to another emoji retracts the vote (WhatsApp replaces reactions)', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)
  await bot.handleReaction(react('✅', BOB, 'm1'))
  await bot.handleReaction(react('👍', BOB, 'm1'))
  assert.deepEqual(
    store.votes(s.id).map((v) => v.voter),
    [ALICE],
  )
})

test('announcement and tally mention players, not raw ids', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  assert.deepEqual(messenger.sent[0]?.mentions, [ALICE])
  assert.ok(messenger.sent[0]?.text.includes('@100'))
})

// ── scheduler jobs ───────────────────────────────────────────────────────────

test('deadline without quorum closes the rally', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)
  await bot.handleReaction(react('✅', BOB, 'm1'))

  setClock('2026-06-12T18:00:01Z') // past the 19:00-Tunis deadline
  await bot.tick()
  assert.equal(store.getSession(s.id)?.status, 'closed')
  assert.ok(messenger.lastText()?.text.includes('Pas assez de joueurs'))
  assert.ok(messenger.lastText()?.text.includes('2/4'))
})

test('nudge tags exactly the members who have not voted', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  await bot.handleReaction(react('✅', BOB, 'm1'))

  setClock('2026-06-12T17:30:01Z') // nudge time (deadline − 30min)
  await bot.tick()
  const nudge = messenger.lastText()
  assert.ok(nudge?.text.includes('manque 2'))
  assert.deepEqual(nudge?.mentions, [CAROL, DAVE, EVE])
  // session must still be open
  assert.equal(store.activeSession(G)?.id, store.sessionByMessageId('m1')?.id)
})

test('pregame reminder pings locked-in players with the lobby link when online', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan enligne ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)
  assert.match(s.lobbyId ?? '', /^els[a-z0-9]{4}$/)

  for (const friend of [BOB, CAROL, DAVE]) {
    await bot.handleReaction(react('✅', friend, 'm1'))
  }
  assert.equal(store.getSession(s.id)?.status, 'locked')
  assert.ok(messenger.lastText()?.text.includes(`colonist.io/#${s.lobbyId}`))

  setClock('2026-06-12T18:50:01Z')
  await bot.tick()
  const reminder = messenger.lastText()
  assert.ok(reminder?.text.includes('10 minutes'))
  assert.ok(reminder?.text.includes(`colonist.io/#${s.lobbyId}`))
  assert.deepEqual(reminder?.mentions, [ALICE, BOB, CAROL, DAVE])
})

test('nudge matches voters to members across jid device suffixes', async () => {
  const { bot, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  await bot.handleReaction(react('✅', '200:1@lid', 'm1')) // Bob, device-suffixed form
  setClock('2026-06-12T17:30:01Z')
  await bot.tick()
  assert.deepEqual(messenger.lastText()?.mentions, [CAROL, DAVE, EVE])
})

test('tick is re-entrancy guarded — overlapping ticks never double-fire jobs', async () => {
  // Two groups, each with a nudge due. A slow send in tick #1 must not let
  // tick #2 re-pick the second group's nudge (nudges have no status change
  // to act as an accidental idempotency guard).
  const { bot, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  await bot.handleMessage({ groupJid: 'autre@g.us', senderJid: ALICE, text: '!catan ce soir 20h' })
  let release!: () => void
  messenger.sendGate = new Promise<void>((r) => {
    release = r
  })
  setClock('2026-06-12T17:30:01Z') // both nudges due
  const first = bot.tick() // hangs inside the first gated sendText
  const second = bot.tick() // must no-op while the first is in flight
  release()
  messenger.sendGate = null
  await Promise.all([first, second])
  assert.equal(messenger.sent.filter((m) => m.text.includes('manque')).length, 2)
})

test('jobs for games already long past are dropped silently after downtime', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const sentBefore = messenger.sent.length
  setClock('2026-06-12T20:00:00Z') // 21:00 Tunis — an hour AFTER game time
  await bot.tick()
  assert.equal(store.sessionByMessageId('m1')?.status, 'closed')
  assert.equal(messenger.sent.length, sentBefore) // no zombie announcements
})

test('short-notice rally: deadline now+5min, no nudge', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan 15h')) // 60 min away
  const s = store.activeSession(G)
  assert.ok(s)
  const due = store.dueJobs(new Date('2026-06-12T13:05:00Z').getTime())
  assert.deepEqual(
    due.map((j) => j.type),
    ['deadline'],
  )
})

// ── concurrency (SPEC §7) ────────────────────────────────────────────────────

test('new session replaces the open one with an announcement; locked games are safe', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const first = store.activeSession(G)
  assert.ok(first)
  // lock it
  for (const friend of [BOB, CAROL, DAVE]) {
    await bot.handleReaction(react('✅', friend, 'm1'))
  }
  assert.equal(store.getSession(first.id)?.status, 'locked')

  // a locked game is NOT replaced by a new rally
  await bot.handleMessage(msg('!catan demain 19h', BOB))
  assert.equal(store.getSession(first.id)?.status, 'locked')
  const second = store.activeSession(G)
  assert.ok(second)
  assert.notEqual(second.id, first.id)

  // a new rally DOES replace the open one, with an announcement
  await bot.handleMessage(msg('!catan demain 20h', CAROL))
  assert.equal(store.getSession(second.id)?.status, 'cancelled')
  assert.ok(messenger.sent.some((m) => m.text.includes('remplace')))
  const third = store.activeSession(G)
  assert.ok(third)
  assert.equal(third.gameAt, new Date('2026-06-13T19:00:00Z').getTime())
  // replaced session's jobs are gone; only the new session's remain (+ pregame of locked)
  const far = new Date('2026-06-14T00:00:00Z').getTime()
  for (const j of store.dueJobs(far)) {
    assert.notEqual(j.sessionId, second.id)
  }
})

// ── poll lifecycle ───────────────────────────────────────────────────────────

test('poll: explicit slots → native poll + deadline 1h before earliest', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  assert.equal(s.mode, 'poll')
  assert.equal(s.messageId, 'poll1')
  assert.deepEqual(s.pollEncKey, Buffer.from('secret'))
  assert.deepEqual(messenger.polls[0]?.optionLabels, ['mar 16/06 20h00', 'mer 17/06 21h00'])
  // deadline = Tuesday 19:00 Tunis = 18:00Z
  const due = store.dueJobs(new Date('2026-06-16T18:00:00Z').getTime())
  assert.deepEqual(
    due.map((j) => j.type),
    ['deadline'],
  )
})

test('poll: a single slot is rejected with a rally hint (WhatsApp needs ≥2 options)', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage 20h'))
  assert.equal(store.activeSession(G), undefined)
  assert.equal(messenger.polls.length, 0)
  assert.ok(messenger.lastText()?.text.includes('!catan 20h'))
})

test('poll: send failure is announced, not silent', async () => {
  const { bot, store, messenger } = setup()
  messenger.pollFails = true
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  assert.equal(store.activeSession(G), undefined)
  assert.ok(messenger.lastText()?.text.includes('pas pu'))
})

test('poll: bad slot token → error, no poll', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h xyz'))
  assert.equal(store.activeSession(G), undefined)
  assert.ok(messenger.lastText()?.text.includes('xyz'))
})

test('poll: default slots are offered when none given', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage'))
  assert.equal(messenger.polls[0]?.optionLabels.length, 12)
  assert.equal(messenger.polls[0]?.optionLabels[0], 'ven 12/06 19h00')
})

test('poll: the vote that reaches quorum locks immediately ("dès 4 joueurs")', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan enligne sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)

  for (const voter of [ALICE, BOB, CAROL]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00'],
    })
  }
  assert.equal(store.getSession(s.id)?.status, 'open', '3 votes is below quorum')

  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: DAVE,
    selectedLabels: ['mar 16/06 20h00'],
  })
  const locked = store.getSession(s.id)
  assert.equal(locked?.status, 'locked')
  assert.equal(locked?.gameAt, new Date('2026-06-16T19:00:00Z').getTime())
  const winnerMsg = messenger.lastText()
  assert.ok(winnerMsg?.text.includes('mar 16/06 20h00'))
  assert.ok(winnerMsg?.text.includes('colonist.io/#'))
  assert.deepEqual(winnerMsg?.mentions, [ALICE, BOB, CAROL, DAVE])
  // deadline cancelled, only the pregame reminder remains
  const due = store.dueJobs(new Date('2026-06-16T18:50:00Z').getTime())
  assert.deepEqual(
    due.map((j) => j.type),
    ['pregame'],
  )
})

test('poll: one vote pushing two slots to quorum locks the earliest of the tie', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)

  for (const voter of [ALICE, BOB, CAROL]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00', 'mer 17/06 21h00'],
    })
  }
  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: DAVE,
    selectedLabels: ['mar 16/06 20h00', 'mer 17/06 21h00'],
  })
  const locked = store.getSession(s.id)
  assert.equal(locked?.status, 'locked')
  assert.equal(locked?.gameAt, new Date('2026-06-16T19:00:00Z').getTime())
})

test('poll: deadline still locks a quorum that was never evaluated (race guard)', async () => {
  // Votes written without going through handlePollVote — e.g. recorded by an
  // older build, or a crash between setVote and the lock.
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    store.setVote(s.id, voter, JSON.stringify(['mar 16/06 20h00']), Date.now())
  }

  setClock('2026-06-16T18:00:01Z')
  await bot.tick()
  assert.equal(store.getSession(s.id)?.status, 'locked')
  assert.ok(messenger.lastText()?.text.includes('mar 16/06 20h00'))
})

test('recheckOpenPolls: locks an open poll already sitting at quorum (restart catch-up)', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    store.setVote(s.id, voter, JSON.stringify(['mar 16/06 20h00']), Date.now())
  }

  await bot.recheckOpenPolls()
  const locked = store.getSession(s.id)
  assert.equal(locked?.status, 'locked')
  assert.equal(locked?.gameAt, new Date('2026-06-16T19:00:00Z').getTime())
  assert.deepEqual(messenger.lastText()?.mentions, [ALICE, BOB, CAROL, DAVE])
  const due = store.dueJobs(new Date('2026-06-16T18:50:00Z').getTime())
  assert.deepEqual(
    due.map((j) => j.type),
    ['pregame'],
  )
})

test('poll: a vote landing during the boot sweep cannot double-announce a second poll', async () => {
  const { bot, store, messenger } = setup()
  const G2 = 'shella2@g.us'
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  await bot.handleMessage({ groupJid: G2, senderJid: ALICE, text: '!catan sondage mar20h mer21h' })
  const a = store.activeSession(G)
  const b = store.activeSession(G2)
  assert.ok(a && b)
  // A already at quorum (unevaluated rows, as after an upgrade); B one short.
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    store.setVote(a.id, voter, JSON.stringify(['mar 16/06 20h00']), Date.now())
  }
  for (const voter of [ALICE, BOB, CAROL]) {
    store.setVote(b.id, voter, JSON.stringify(['mar 16/06 20h00']), Date.now())
  }

  let release = () => {}
  messenger.sendGate = new Promise<void>((r) => {
    release = r
  })
  const sweep = bot.recheckOpenPolls() // locks A, parks on A's announcement
  const vote = bot.handlePollVote({
    // B's 4th vote lands while the sweep is suspended — B locks itself
    messageId: b.messageId as string,
    voterJid: DAVE,
    selectedLabels: ['mar 16/06 20h00'],
  })
  messenger.sendGate = null
  release()
  await Promise.all([sweep, vote])

  // the resumed sweep still holds B's stale 'open' row — it must not re-lock
  const winners = messenger.sent.filter((m) => m.jid === G2 && m.text.includes('🏆'))
  assert.equal(winners.length, 1, 'exactly one confirmation for the second poll')
})

test('poll: boot tick after every slot passed closes the stale poll silently', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    store.setVote(s.id, voter, JSON.stringify(['mar 16/06 20h00']), Date.now())
  }
  const sentBefore = messenger.sent.length

  setClock('2026-06-18T12:00:00Z') // downtime swallowed the deadline AND both slots
  await bot.tick()
  assert.equal(store.getSession(s.id)?.status, 'closed')
  assert.equal(messenger.sent.length, sentBefore, 'no announcement for a game already past')
})

test('poll: downtime past the earliest slot locks a later slot that still has quorum', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    store.setVote(s.id, voter, JSON.stringify(['mar 16/06 20h00', 'mer 17/06 21h00']), Date.now())
  }

  setClock('2026-06-17T08:00:00Z') // mardi passed during downtime, mercredi still ahead
  await bot.tick()
  const after = store.getSession(s.id)
  assert.equal(after?.status, 'locked')
  assert.equal(after?.gameAt, new Date('2026-06-17T20:00:00Z').getTime())
  assert.ok(messenger.lastText()?.text.includes('mer 17/06 21h00'))
})

test('poll: latecomers piling onto a losing slot after lock never re-lock or message', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00'],
    })
  }
  const sentAfterLock = messenger.sent.length
  // five more humans tap mercredi — 5 > 4, but the decision is made
  for (const late of [EVE, '600@lid', '700@lid', '800@lid', '900@lid']) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: late,
      selectedLabels: ['mer 17/06 21h00'],
    })
  }
  const after = store.getSession(s.id)
  assert.equal(after?.status, 'locked')
  assert.equal(after?.gameAt, new Date('2026-06-16T19:00:00Z').getTime(), 'mardi stays locked')
  assert.equal(messenger.sent.length, sentAfterLock, 'no second announcement')
})

test('poll: full retraction deletes the vote silently; a re-vote still locks exactly once', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00'],
    })
  }
  await bot.handlePollVote({ messageId: 'poll1', voterJid: CAROL, selectedLabels: [] })
  assert.equal(store.votes(s.id).length, 2)
  assert.equal(store.getSession(s.id)?.status, 'open')
  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: CAROL,
    selectedLabels: ['mar 16/06 20h00'],
  })
  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: DAVE,
    selectedLabels: ['mar 16/06 20h00'],
  })
  assert.equal(store.getSession(s.id)?.status, 'locked')
  assert.equal(messenger.sent.filter((m) => m.text.includes('🏆')).length, 1)
})

test('poll: a failed winner announcement is logged; the lock itself stands', async () => {
  const { bot, store, messenger, errors } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  messenger.textFails = true
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00'],
    })
  }
  assert.equal(store.getSession(s.id)?.status, 'locked', 'state is the source of truth')
  assert.equal(errors.length, 1)
})

test('recheckOpenPolls: a quorum on an already-past slot is left to the deadline job', async () => {
  const { bot, store, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    store.setVote(s.id, voter, JSON.stringify(['mar 16/06 20h00']), Date.now())
  }

  setClock('2026-06-18T12:00:00Z') // both slots in the past
  await bot.recheckOpenPolls()
  assert.equal(store.getSession(s.id)?.status, 'open', 'no zombie lock for a past game')
})

test('poll: re-vote replaces the previous selection; no quorum → best reported, closed', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.activeSession(G)
  assert.ok(s)

  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: BOB,
    selectedLabels: ['mar 16/06 20h00'],
  })
  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: BOB,
    selectedLabels: ['mer 17/06 21h00'],
  })
  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: CAROL,
    selectedLabels: ['mer 17/06 21h00'],
  })

  setClock('2026-06-16T18:00:01Z')
  await bot.tick()
  assert.equal(store.getSession(s.id)?.status, 'closed')
  const report = messenger.lastText()
  assert.ok(report?.text.includes('mer 17/06 21h00'))
  assert.ok(report?.text.includes('2'))
})

// ── reschedule (SPEC §6) ─────────────────────────────────────────────────────

test('changer: resets votes, re-pings previous joiners, reschedules jobs', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)
  await bot.handleReaction(react('✅', BOB, 'm1'))

  await bot.handleMessage(msg('!catan changer 21h', CAROL))
  const after = store.getSession(s.id)
  assert.equal(after?.gameAt, new Date('2026-06-12T20:00:00Z').getTime())
  assert.equal(after?.rescheduleCount, 1)
  assert.equal(after?.status, 'open')
  assert.equal(store.votes(s.id).length, 0)
  const ping = messenger.lastText()
  assert.ok(ping?.text.includes('réinitialisés'))
  assert.deepEqual(ping?.mentions, [ALICE, BOB])
  // jobs rescheduled: deadline now at 20:00 Tunis = 19:00Z
  const due = store.dueJobs(new Date('2026-06-12T19:00:00Z').getTime())
  assert.deepEqual(
    due.map((j) => j.type),
    ['nudge', 'deadline'],
  )
})

test('changer: reactions to the reschedule ping count and can re-lock', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h')) // m1
  await bot.handleMessage(msg('!catan changer 21h', BOB)) // m2 = reschedule ping
  const s = store.sessionByMessageId('m2')
  assert.ok(s, 'the reschedule ping is the new vote target')
  for (const friend of [ALICE, BOB, CAROL, DAVE]) {
    await bot.handleReaction(react('✅', friend, 'm2'))
  }
  assert.equal(store.getSession(s.id)?.status, 'locked')
})

test('poll: late votes after lock are recorded for the pregame ping', async () => {
  const { bot, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00'],
    })
  }
  // already locked by Dave's vote; the deadline tick must stay a no-op
  setClock('2026-06-16T18:00:01Z')
  await bot.tick()
  // Eve taps the winning slot AFTER the lock — everyone's welcome (SPEC §4)
  await bot.handlePollVote({
    messageId: 'poll1',
    voterJid: EVE,
    selectedLabels: ['mar 16/06 20h00'],
  })
  setClock('2026-06-16T18:50:01Z')
  await bot.tick()
  assert.deepEqual(messenger.lastText()?.mentions, [ALICE, BOB, CAROL, DAVE, EVE])
})

test('changer: refused while a poll is open, allowed once it locked (becomes a rally)', async () => {
  const { bot, store, messenger, setClock } = setup()
  await bot.handleMessage(msg('!catan sondage mar20h mer21h'))
  const s = store.sessionByMessageId('poll1')
  assert.ok(s)

  await bot.handleMessage(msg('!catan changer mercredi 21h', EVE))
  assert.ok(messenger.lastText()?.text.includes('sondage')) // refused while voting

  for (const voter of [ALICE, BOB, CAROL, DAVE]) {
    await bot.handlePollVote({
      messageId: 'poll1',
      voterJid: voter,
      selectedLabels: ['mar 16/06 20h00'],
    })
  }
  // locked at the 4th vote; the deadline tick is a no-op
  setClock('2026-06-16T18:00:01Z')
  await bot.tick()

  await bot.handleMessage(msg('!catan changer mercredi 21h', EVE))
  const after = store.getSession(s.id)
  assert.equal(after?.status, 'open')
  assert.equal(after?.mode, 'rally') // re-confirmation works via ✅ reactions
  assert.equal(after?.gameAt, new Date('2026-06-17T20:00:00Z').getTime())
  assert.equal(store.votes(s.id).length, 0)
  const newTarget = after?.messageId
  assert.ok(newTarget)
  for (const friend of [ALICE, BOB, CAROL, DAVE]) {
    await bot.handleReaction(react('✅', friend, newTarget))
  }
  assert.equal(store.getSession(s.id)?.status, 'locked')
})

test('reschedule offer formats the time in the proposer timezone', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  await bot.handleMessage(msg('!catan fuseau Europe/Paris', BOB))
  await bot.handleMessage(msg('plutôt 21h ?', BOB))
  const offer = messenger.sent.find((m) => m.text.includes('!catan changer'))
  assert.ok(offer?.text.includes('21h00'), `expected Paris time in: ${offer?.text}`)
})

test('changer: third reschedule suggests a poll', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan 20h'))
  await bot.handleMessage(msg('!catan changer 20h30'))
  await bot.handleMessage(msg('!catan changer 21h'))
  await bot.handleMessage(msg('!catan changer 21h30'))
  assert.ok(messenger.lastText()?.text.includes('sondage'))
})

test('changer: works on a locked game (unlocks and resets)', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  for (const friend of [BOB, CAROL, DAVE]) {
    await bot.handleReaction(react('✅', friend, 'm1'))
  }
  const s = store.sessionByMessageId('m1')
  assert.ok(s)
  assert.equal(s.status, 'locked')

  await bot.handleMessage(msg('!catan changer 21h', BOB))
  assert.equal(store.getSession(s.id)?.status, 'open')
  assert.equal(store.votes(s.id).length, 0)
})

test('changer: no session and no time are handled', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan changer 21h'))
  assert.ok(messenger.lastText()?.text.includes('Aucune session'))
  await bot.handleMessage(msg('!catan 20h'))
  await bot.handleMessage(msg('!catan changer'))
  assert.ok(messenger.lastText()?.text.includes("J'ai pas compris"))
})

test('reschedule hint: non-joiner mentioning a concrete time gets the offer, once', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const count = () => messenger.sent.filter((m) => m.text.includes('!catan changer')).length

  await bot.handleMessage(msg('moi je peux plutôt à 21h', BOB))
  assert.equal(count(), 1)
  await bot.handleMessage(msg('ou alors 21h30 ?', BOB)) // same sender → no second offer
  assert.equal(count(), 1)
  await bot.handleMessage(msg('wa9t ?', CAROL)) // vague → no offer
  assert.equal(count(), 1)
  await bot.handleMessage(msg('21h ça me va', ALICE)) // already in → no offer
  assert.equal(count(), 1)
})

// ── annuler / fuseau / aide ──────────────────────────────────────────────────

test('annuler cancels the active session and its jobs', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  const s = store.activeSession(G)
  assert.ok(s)
  await bot.handleMessage(msg('!catan annuler', BOB))
  assert.equal(store.getSession(s.id)?.status, 'cancelled')
  assert.equal(store.dueJobs(new Date('2026-06-13T00:00:00Z').getTime()).length, 0)
  assert.ok(messenger.lastText()?.text.includes('annulée'))

  await bot.handleMessage(msg('!catan annuler'))
  assert.ok(messenger.lastText()?.text.includes('Rien à annuler'))
})

test('annuler also cancels an upcoming locked game when nothing is open', async () => {
  const { bot, store } = setup()
  await bot.handleMessage(msg('!catan ce soir 20h'))
  for (const friend of [BOB, CAROL, DAVE]) {
    await bot.handleReaction(react('✅', friend, 'm1'))
  }
  const s = store.sessionByMessageId('m1')
  assert.ok(s)
  await bot.handleMessage(msg('!catan annuler', EVE))
  assert.equal(store.getSession(s.id)?.status, 'cancelled')
})

test('fuseau: stores a valid zone and uses it for parsing; rejects junk', async () => {
  const { bot, store, messenger } = setup()
  await bot.handleMessage(msg('!catan fuseau Europe/Paris', BOB))
  assert.equal(store.getUserTz(BOB), 'Europe/Paris')
  assert.ok(messenger.lastText()?.text.includes('Europe/Paris'))

  await bot.handleMessage(msg('!catan fuseau Mars/Olympus', BOB))
  assert.equal(store.getUserTz(BOB), 'Europe/Paris')
  assert.ok(messenger.lastText()?.text.includes('inconnu'))

  // 20h for Bob is now Paris time → 18:00Z in June
  await bot.handleMessage(msg('!catan ce soir 20h', BOB))
  assert.equal(store.activeSession(G)?.gameAt, new Date('2026-06-12T18:00:00Z').getTime())
})

test('aide prints the command list', async () => {
  const { bot, messenger } = setup()
  await bot.handleMessage(msg('!catan aide'))
  assert.ok(messenger.lastText()?.text.includes('!catan sondage'))
})
