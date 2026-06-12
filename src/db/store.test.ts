import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Store, openDb } from './store.js'

const NOW = 1_780_000_000_000

const makeStore = () => new Store(openDb(':memory:'))

const baseSession = {
  groupJid: 'group1@g.us',
  mode: 'rally' as const,
  gameType: 'local' as const,
  gameAt: NOW + 3_600_000,
  venue: null,
  creatorJid: 'alice@lid',
  createdAt: NOW,
}

test('create / fetch / active session round-trip', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  assert.ok(s.id > 0)
  assert.equal(s.status, 'open')
  assert.equal(store.activeSession('group1@g.us')?.id, s.id)
  assert.equal(store.activeSession('group2@g.us'), undefined)
})

test('updateSession patches fields and status transitions end activity', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.updateSession(s.id, { status: 'closed' })
  assert.equal(store.activeSession('group1@g.us'), undefined)
  store.updateSession(s.id, { messageId: 'MSG1', tallyMessageId: 'MSG2', gameAt: NOW + 7_200_000 })
  const got = store.getSession(s.id)
  assert.equal(got?.messageId, 'MSG1')
  assert.equal(got?.tallyMessageId, 'MSG2')
  assert.equal(got?.gameAt, NOW + 7_200_000)
  assert.equal(got?.status, 'closed')
})

test('sessionByMessageId finds the rally/poll message owner', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.updateSession(s.id, { messageId: 'POLL-7' })
  assert.equal(store.sessionByMessageId('POLL-7')?.id, s.id)
  assert.equal(store.sessionByMessageId('nope'), undefined)
})

test('sessionByAnyMessageId also matches the tally message (fallback vote target)', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.updateSession(s.id, { messageId: 'MAIN', tallyMessageId: 'TALLY' })
  assert.equal(store.sessionByAnyMessageId('MAIN')?.id, s.id)
  assert.equal(store.sessionByAnyMessageId('TALLY')?.id, s.id)
  assert.equal(store.sessionByAnyMessageId('nope'), undefined)
})

test('deleteVote reports whether anything was removed', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.setVote(s.id, 'alice@lid', 'in', NOW)
  assert.equal(store.deleteVote(s.id, 'alice@lid'), true)
  assert.equal(store.deleteVote(s.id, 'alice@lid'), false)
  assert.equal(store.deleteVote(s.id, 'ghost@lid'), false)
})

test('updateSession can flip the mode (locked poll rescheduled into a rally)', () => {
  const store = makeStore()
  const s = store.createSession({ ...baseSession, mode: 'poll' })
  store.updateSession(s.id, { mode: 'rally' })
  assert.equal(store.getSession(s.id)?.mode, 'rally')
})

test('votes upsert per voter, clear resets all', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.setVote(s.id, 'alice@lid', 'in', NOW)
  store.setVote(s.id, 'bob@lid', 'out', NOW)
  store.setVote(s.id, 'bob@lid', 'in', NOW + 1) // change of heart → single row
  assert.deepEqual(
    store.votes(s.id).map((v) => [v.voter, v.vote]),
    [
      ['alice@lid', 'in'],
      ['bob@lid', 'in'],
    ],
  )
  store.deleteVote(s.id, 'alice@lid')
  assert.equal(store.votes(s.id).length, 1)
  store.clearVotes(s.id)
  assert.equal(store.votes(s.id).length, 0)
})

test('openPollSessions lists open polls across groups, nothing else', () => {
  const store = makeStore()
  const poll1 = store.createSession({ ...baseSession, mode: 'poll', gameAt: null })
  const poll2 = store.createSession({
    ...baseSession,
    groupJid: 'group2@g.us',
    mode: 'poll',
    gameAt: null,
  })
  store.createSession({ ...baseSession, groupJid: 'group3@g.us' }) // open rally
  const lockedPoll = store.createSession({
    ...baseSession,
    groupJid: 'group4@g.us',
    mode: 'poll',
    gameAt: null,
  })
  store.updateSession(lockedPoll.id, { status: 'locked' })

  assert.deepEqual(
    store.openPollSessions().map((s) => s.id),
    [poll1.id, poll2.id],
  )
})

test('jobs: due selection, completion, cancellation', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.addJob(s.id, 'nudge', NOW - 1000)
  store.addJob(s.id, 'deadline', NOW - 500)
  store.addJob(s.id, 'pregame', NOW + 60_000)

  const due = store.dueJobs(NOW)
  assert.deepEqual(
    due.map((j) => j.type),
    ['nudge', 'deadline'],
  )

  const first = due[0]
  assert.ok(first)
  store.completeJob(first.id)
  assert.deepEqual(
    store.dueJobs(NOW).map((j) => j.type),
    ['deadline'],
  )

  store.cancelJobs(s.id)
  assert.equal(store.dueJobs(NOW + 120_000).length, 0)
})

test('cancelJobs can target specific types', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.addJob(s.id, 'deadline', NOW + 1000)
  store.addJob(s.id, 'nudge', NOW + 1000)
  store.cancelJobs(s.id, ['nudge'])
  assert.deepEqual(
    store.dueJobs(NOW + 2000).map((j) => j.type),
    ['deadline'],
  )
})

test('upcoming locked session per group', () => {
  const store = makeStore()
  const s = store.createSession(baseSession)
  store.updateSession(s.id, { status: 'locked' })
  assert.equal(store.upcomingLockedSession('group1@g.us', NOW)?.id, s.id)
  // a past locked game is not "upcoming"
  assert.equal(store.upcomingLockedSession('group1@g.us', NOW + 4_000_000), undefined)
  assert.equal(store.upcomingLockedSession('group2@g.us', NOW), undefined)
})

test('user timezone get/set/overwrite', () => {
  const store = makeStore()
  assert.equal(store.getUserTz('alice@lid'), undefined)
  store.setUserTz('alice@lid', 'Africa/Tunis')
  store.setUserTz('alice@lid', 'Europe/Paris')
  assert.equal(store.getUserTz('alice@lid'), 'Europe/Paris')
})

test('poll fields persist (enc key bytes + options JSON)', () => {
  const store = makeStore()
  const s = store.createSession({ ...baseSession, mode: 'poll', gameAt: null })
  const key = Buffer.from([1, 2, 3, 250])
  const options = JSON.stringify([{ label: 'ven 12/06 19h00', at: NOW }])
  store.updateSession(s.id, { pollEncKey: key, pollOptions: options })
  const got = store.getSession(s.id)
  assert.deepEqual(got?.pollEncKey, key)
  assert.equal(got?.pollOptions, options)
})
