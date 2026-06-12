import assert from 'node:assert/strict'
import { test } from 'node:test'
import { detectConcreteTime, normalizeDarija, parseTimeExpression } from './time.js'

const TZ = 'Africa/Tunis'
// Friday 2026-06-12, 14:00 in Tunis (13:00Z)
const NOW = new Date('2026-06-12T13:00:00Z')
const opts = { now: NOW, tz: TZ }

const iso = (d: Date | null | undefined) => d?.toISOString()

// ── normalizeDarija ──────────────────────────────────────────────────────────

test('darija: lyoum / ghodwa / lila map to French', () => {
  assert.equal(normalizeDarija('lyoum 20h'), "aujourd'hui 20h")
  assert.equal(normalizeDarija('ghodwa 19h30'), 'demain 19h30')
  assert.equal(normalizeDarija('had lila'), 'ce soir')
  assert.equal(normalizeDarija('lila'), 'ce soir')
})

test('darija: m3a <n> means evening for small hours', () => {
  assert.equal(normalizeDarija('m3a 8'), 'à 20h')
  assert.equal(normalizeDarija('m3a 7'), 'à 19h')
  assert.equal(normalizeDarija('ghodwa m3a 9'), 'demain à 21h')
  assert.equal(normalizeDarija('m3a 15'), 'à 15h')
})

test('darija: m3a <n> w nos adds the half hour', () => {
  assert.equal(normalizeDarija('m3a 8 w nos'), 'à 20h30')
})

test('darija: m3a 12 means midnight, not noon', () => {
  // ⚠️ judgment call pending native-speaker review
  assert.equal(normalizeDarija('m3a 12'), 'à 0h')
})

// ── parseTimeExpression ──────────────────────────────────────────────────────

test('parses explicit French datetime', () => {
  assert.equal(iso(parseTimeExpression('ce soir 20h', opts)?.date), '2026-06-12T19:00:00.000Z')
  assert.equal(iso(parseTimeExpression('demain 19h30', opts)?.date), '2026-06-13T18:30:00.000Z')
})

test('parses bare digit times as the next occurrence', () => {
  assert.equal(iso(parseTimeExpression('20h30', opts)?.date), '2026-06-12T19:30:00.000Z')
})

test('ambiguous small hour prefers the next occurrence (evening today over morning tomorrow)', () => {
  // at 14:00, "8h" → today 20:00, not tomorrow 08:00
  assert.equal(iso(parseTimeExpression('8h', opts)?.date), '2026-06-12T19:00:00.000Z')
})

test('honors explicit French meridiem suffixes', () => {
  // "du matin" pins 8h to the morning — no evening shift
  assert.equal(
    iso(parseTimeExpression('demain 8h du matin', opts)?.date),
    '2026-06-13T07:00:00.000Z',
  )
  assert.equal(iso(parseTimeExpression('9h du soir', opts)?.date), '2026-06-12T20:00:00.000Z')
})

test('parses weekday names', () => {
  // samedi = tomorrow, 2026-06-13; 15:00 Tunis = 14:00Z
  assert.equal(iso(parseTimeExpression('samedi 15h', opts)?.date), '2026-06-13T14:00:00.000Z')
})

test('explicit day is never shifted by the evening heuristic', () => {
  // "demain 8h" must stay TOMORROW (8:00 or 20:00), never today 20:00
  assert.equal(iso(parseTimeExpression('demain 8h', opts)?.date), '2026-06-13T07:00:00.000Z')
  // "samedi 8h" must stay Saturday
  assert.equal(iso(parseTimeExpression('samedi 8h', opts)?.date), '2026-06-13T07:00:00.000Z')
  // "demain 9h du soir" must stay tomorrow evening, not slide back to tonight
  assert.equal(
    iso(parseTimeExpression('demain 9h du soir', opts)?.date),
    '2026-06-13T20:00:00.000Z',
  )
})

test('DST-correct across transitions for DST timezones', () => {
  // Friday 2026-03-27, Paris is CET (+1); Sunday 2026-03-29 is CEST (+2).
  // "dimanche 20h" must be 20:00 Paris WALL time on Sunday = 18:00Z.
  const r = parseTimeExpression('dimanche 20h', {
    now: new Date('2026-03-27T13:00:00Z'),
    tz: 'Europe/Paris',
  })
  assert.equal(iso(r?.date), '2026-03-29T18:00:00.000Z')
})

test('parses darija expressions end-to-end', () => {
  assert.equal(iso(parseTimeExpression('lyoum 20h', opts)?.date), '2026-06-12T19:00:00.000Z')
  assert.equal(iso(parseTimeExpression('ghodwa m3a 8', opts)?.date), '2026-06-13T19:00:00.000Z')
  assert.equal(iso(parseTimeExpression('m3a 7', opts)?.date), '2026-06-12T18:00:00.000Z')
})

test('rejects expressions without a concrete clock time', () => {
  assert.equal(parseTimeExpression('samedi', opts), null)
  assert.equal(parseTimeExpression('ce week-end', opts), null)
  assert.equal(parseTimeExpression('on joue quand ?', opts), null)
})

test('respects the author timezone', () => {
  // 20:00 in Paris (UTC+2 in June) = 18:00Z
  const paris = parseTimeExpression('ce soir 20h', { now: NOW, tz: 'Europe/Paris' })
  assert.equal(iso(paris?.date), '2026-06-12T18:00:00.000Z')
})

// ── detectConcreteTime (strict reschedule-hint detection, SPEC §6) ───────────

test('detects a concrete future time in casual chat', () => {
  assert.equal(iso(detectConcreteTime('plutôt 21h pour moi', opts)), '2026-06-12T20:00:00.000Z')
  assert.equal(iso(detectConcreteTime('m3a 9 ?', opts)), '2026-06-12T20:00:00.000Z')
})

test('ignores vague time talk (bare "wa9t"/"temps" without a number)', () => {
  assert.equal(detectConcreteTime('wa9t ?', opts), null)
  assert.equal(detectConcreteTime("on n'a pas le temps", opts), null)
  assert.equal(detectConcreteTime('plus tard ce soir', opts), null)
})

test('ignores past times', () => {
  assert.equal(detectConcreteTime('8h du matin c’était trop tôt', opts), null)
})

test('ignores relative durations ("dans 5 min" is not a proposal)', () => {
  assert.equal(detectConcreteTime("j'arrive dans 5 min", opts), null)
  assert.equal(detectConcreteTime('on se voit dans 2 heures', opts), null)
  // …but an explicit clock time still detects
  assert.equal(iso(detectConcreteTime('plutôt 21h ?', opts)), '2026-06-12T20:00:00.000Z')
})
