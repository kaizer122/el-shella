import assert from 'node:assert/strict'
import { test } from 'node:test'
import { defaultSlots, parseSlotToken } from './slots.js'

const TZ = 'Africa/Tunis'
// Friday 2026-06-12, 14:00 in Tunis (13:00Z)
const NOW = new Date('2026-06-12T13:00:00Z')
const opts = { now: NOW, tz: TZ }

const iso = (d: Date | null) => d?.toISOString()

// ── parseSlotToken ───────────────────────────────────────────────────────────

test('parses day-prefixed tokens to the next occurrence', () => {
  assert.equal(iso(parseSlotToken('mar20h', opts)), '2026-06-16T19:00:00.000Z')
  assert.equal(iso(parseSlotToken('sam15h', opts)), '2026-06-13T14:00:00.000Z')
  assert.equal(iso(parseSlotToken('mercredi21h30', opts)), '2026-06-17T20:30:00.000Z')
})

test('same-day token stays today while still future', () => {
  assert.equal(iso(parseSlotToken('ven19h', opts)), '2026-06-12T18:00:00.000Z')
})

test('same-day token already past rolls a full week', () => {
  assert.equal(iso(parseSlotToken('ven13h', opts)), '2026-06-19T12:00:00.000Z')
})

test('time-only tokens resolve to the next occurrence', () => {
  assert.equal(iso(parseSlotToken('20h30', opts)), '2026-06-12T19:30:00.000Z')
  // 13:00 already past at 14:00 → tomorrow
  assert.equal(iso(parseSlotToken('13h', opts)), '2026-06-13T12:00:00.000Z')
})

test('rejects malformed tokens', () => {
  assert.equal(parseSlotToken('xyz', opts), null)
  assert.equal(parseSlotToken('25h', opts), null)
  assert.equal(parseSlotToken('mar', opts), null)
  assert.equal(parseSlotToken('20h75', opts), null)
})

// ── defaultSlots (SPEC §3: today + weekdays, skip weekends, ×19h/19h30/20h) ──

test('weekday afternoon: today plus next 3 weekdays, 12 slots', () => {
  const slots = defaultSlots(opts)
  assert.equal(slots.length, 12)
  assert.equal(iso(slots[0] ?? null), '2026-06-12T18:00:00.000Z') // today 19:00
  // skips the weekend: Fri 12, Mon 15, Tue 16, Wed 17
  const days = [...new Set(slots.map((s) => s.toISOString().slice(0, 10)))]
  assert.deepEqual(days, ['2026-06-12', '2026-06-15', '2026-06-16', '2026-06-17'])
})

test('late evening: today slots whose deadline passed are dropped', () => {
  // Friday 18:30 Tunis — 19h00 (deadline 18h00) and 19h30 (deadline 18h30) are gone
  const slots = defaultSlots({ now: new Date('2026-06-12T17:30:00Z'), tz: TZ })
  assert.equal(iso(slots[0] ?? null), '2026-06-12T19:00:00.000Z') // today 20:00 survives
  assert.equal(slots.length, 10) // 1 today + 3×3 next weekdays
})

test('weekend: starts on Monday with 12 slots', () => {
  // Saturday 2026-06-13, 10:00 Tunis
  const slots = defaultSlots({ now: new Date('2026-06-13T09:00:00Z'), tz: TZ })
  assert.equal(slots.length, 12)
  assert.equal(iso(slots[0] ?? null), '2026-06-15T18:00:00.000Z') // Monday 19:00
  const days = [...new Set(slots.map((s) => s.toISOString().slice(0, 10)))]
  assert.deepEqual(days, ['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18'])
})
