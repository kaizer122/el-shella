import assert from 'node:assert/strict'
import { test } from 'node:test'
import { formatClock, formatDeadline, formatGameTime, slotLabel } from './format.js'

const TZ = 'Africa/Tunis'
// Friday 2026-06-12, 14:00 in Tunis
const NOW = new Date('2026-06-12T13:00:00Z')

test('formatGameTime: same day, evening → "ce soir à 20h00"', () => {
  const game = new Date('2026-06-12T19:00:00Z') // 20:00 Tunis
  assert.equal(formatGameTime(game, TZ, NOW), 'ce soir à 20h00')
})

test('formatGameTime: same day, afternoon → "aujourd\'hui à 15h30"', () => {
  const game = new Date('2026-06-12T14:30:00Z') // 15:30 Tunis
  assert.equal(formatGameTime(game, TZ, NOW), "aujourd'hui à 15h30")
})

test('formatGameTime: next day → "demain à 19h30"', () => {
  const game = new Date('2026-06-13T18:30:00Z') // Sat 19:30 Tunis
  assert.equal(formatGameTime(game, TZ, NOW), 'demain à 19h30')
})

test('formatGameTime: within the week → weekday name', () => {
  const game = new Date('2026-06-16T19:00:00Z') // Tuesday 20:00 Tunis
  assert.equal(formatGameTime(game, TZ, NOW), 'mardi à 20h00')
})

test('formatGameTime: beyond 6 days → full date', () => {
  const game = new Date('2026-06-27T19:00:00Z') // Sat 27 June, 20:00 Tunis
  assert.equal(formatGameTime(game, TZ, NOW), 'samedi 27 juin à 20h00')
})

test('slotLabel: compact explicit label for poll options', () => {
  assert.equal(slotLabel(new Date('2026-06-12T18:00:00Z'), TZ), 'ven 12/06 19h00')
  assert.equal(slotLabel(new Date('2026-06-15T18:30:00Z'), TZ), 'lun 15/06 19h30')
})

test('formatClock: bare 24h time', () => {
  assert.equal(formatClock(new Date('2026-06-12T18:00:00Z'), TZ), '19h00')
  assert.equal(formatClock(new Date('2026-06-12T08:05:00Z'), TZ), '9h05')
})

test('formatDeadline: same-day → clock only (never "avant aujourd\'hui")', () => {
  assert.equal(formatDeadline(new Date('2026-06-12T17:00:00Z'), TZ, NOW), '18h00')
  assert.equal(formatDeadline(new Date('2026-06-13T17:00:00Z'), TZ, NOW), 'demain à 18h00')
})
