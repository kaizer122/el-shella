import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tzOffsetMinutes, wallTimeToInstant, zonedParts } from './tz.js'

test('tzOffsetMinutes: Africa/Tunis is UTC+1 year-round (no DST)', () => {
  assert.equal(tzOffsetMinutes(new Date('2026-06-12T13:00:00Z'), 'Africa/Tunis'), 60)
  assert.equal(tzOffsetMinutes(new Date('2026-01-12T13:00:00Z'), 'Africa/Tunis'), 60)
})

test('tzOffsetMinutes: Europe/Paris observes DST', () => {
  assert.equal(tzOffsetMinutes(new Date('2026-06-12T13:00:00Z'), 'Europe/Paris'), 120)
  assert.equal(tzOffsetMinutes(new Date('2026-01-12T13:00:00Z'), 'Europe/Paris'), 60)
})

test('zonedParts: converts an instant to wall-clock parts in the zone', () => {
  const p = zonedParts(new Date('2026-06-12T19:30:00Z'), 'Africa/Tunis')
  // 2026-06-12 is a Friday; 19:30Z = 20:30 in Tunis (UTC+1)
  assert.deepEqual(p, { year: 2026, month: 6, day: 12, hour: 20, minute: 30, weekday: 5 })
})

test('zonedParts: handles day rollover across midnight', () => {
  const p = zonedParts(new Date('2026-06-12T23:30:00Z'), 'Africa/Tunis')
  assert.deepEqual(p, { year: 2026, month: 6, day: 13, hour: 0, minute: 30, weekday: 6 })
})

test('wallTimeToInstant: maps wall-clock time in zone back to an instant', () => {
  const d = wallTimeToInstant(
    { year: 2026, month: 6, day: 12, hour: 20, minute: 0 },
    'Africa/Tunis',
  )
  assert.equal(d.toISOString(), '2026-06-12T19:00:00.000Z')
})

test('wallTimeToInstant: correct across DST (Paris summer = UTC+2)', () => {
  const d = wallTimeToInstant(
    { year: 2026, month: 6, day: 12, hour: 20, minute: 0 },
    'Europe/Paris',
  )
  assert.equal(d.toISOString(), '2026-06-12T18:00:00.000Z')
})

test('wallTimeToInstant and zonedParts round-trip', () => {
  const wall = { year: 2026, month: 11, day: 3, hour: 19, minute: 30 }
  const instant = wallTimeToInstant(wall, 'Africa/Tunis')
  const back = zonedParts(instant, 'Africa/Tunis')
  assert.equal(back.year, wall.year)
  assert.equal(back.month, wall.month)
  assert.equal(back.day, wall.day)
  assert.equal(back.hour, wall.hour)
  assert.equal(back.minute, wall.minute)
})
