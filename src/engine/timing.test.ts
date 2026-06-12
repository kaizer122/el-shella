import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pollDeadline, rallyTimings } from './timing.js'

const NOW = new Date('2026-06-12T13:00:00Z')
const min = (n: number) => n * 60_000
const at = (offsetMin: number) => new Date(NOW.getTime() + min(offsetMin))

test('normal rally: deadline −1h, nudge −30min from deadline, pregame −10min', () => {
  const game = at(6 * 60) // 19:00Z, six hours out
  const t = rallyTimings(game, NOW)
  assert.equal(t.deadlineAt.getTime(), game.getTime() - min(60))
  assert.equal(t.nudgeAt?.getTime(), game.getTime() - min(90))
  assert.equal(t.pregameAt.getTime(), game.getTime() - min(10))
})

test('short notice (<75min): deadline collapses to now+5min, nudge skipped', () => {
  const game = at(60)
  const t = rallyTimings(game, NOW)
  assert.equal(t.deadlineAt.getTime(), NOW.getTime() + min(5))
  assert.equal(t.nudgeAt, null)
  assert.equal(t.pregameAt.getTime(), game.getTime() - min(10))
})

test('exactly 75min out is NOT short notice, but a past nudge is dropped', () => {
  const game = at(75)
  const t = rallyTimings(game, NOW)
  assert.equal(t.deadlineAt.getTime(), game.getTime() - min(60)) // now+15min
  assert.equal(t.nudgeAt, null) // deadline−30min would be in the past
  assert.equal(t.pregameAt.getTime(), game.getTime() - min(10))
})

test('poll deadline: 1h before the earliest slot', () => {
  const earliest = at(8 * 60)
  assert.equal(pollDeadline(earliest, NOW).getTime(), earliest.getTime() - min(60))
})

test('poll deadline already past collapses to now+5min', () => {
  const earliest = at(30)
  assert.equal(pollDeadline(earliest, NOW).getTime(), NOW.getTime() + min(5))
})
