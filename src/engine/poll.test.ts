import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pollResult } from './poll.js'

const OPTIONS = [
  { label: 'ven 12/06 19h00', at: 100 },
  { label: 'ven 12/06 20h00', at: 200 },
  { label: 'lun 15/06 19h00', at: 300 },
]

test('winner = most-voted slot meeting quorum', () => {
  const votes = {
    a: ['ven 12/06 20h00'],
    b: ['ven 12/06 20h00', 'lun 15/06 19h00'],
    c: ['ven 12/06 20h00'],
    d: ['ven 12/06 20h00'],
  }
  const r = pollResult(OPTIONS, votes, 4)
  assert.equal(r.winner?.label, 'ven 12/06 20h00')
  assert.equal(r.winner?.voters.length, 4)
})

test('tie at max votes → earliest slot wins (SPEC §3)', () => {
  const votes = {
    a: ['ven 12/06 20h00', 'lun 15/06 19h00'],
    b: ['ven 12/06 20h00', 'lun 15/06 19h00'],
    c: ['ven 12/06 20h00', 'lun 15/06 19h00'],
    d: ['ven 12/06 20h00', 'lun 15/06 19h00'],
  }
  const r = pollResult(OPTIONS, votes, 4)
  assert.equal(r.winner?.label, 'ven 12/06 20h00') // earlier of the two tied slots
})

test('no slot meets quorum → no winner, best is reported', () => {
  const votes = {
    a: ['ven 12/06 19h00'],
    b: ['ven 12/06 19h00'],
    c: ['lun 15/06 19h00'],
  }
  const r = pollResult(OPTIONS, votes, 4)
  assert.equal(r.winner, null)
  assert.equal(r.best?.label, 'ven 12/06 19h00')
  assert.equal(r.best?.voters.length, 2)
})

test('nobody voted → no winner, no best', () => {
  const r = pollResult(OPTIONS, {}, 4)
  assert.equal(r.winner, null)
  assert.equal(r.best, null)
})

test('votes for unknown option labels are ignored', () => {
  const votes = { a: ['stale label'], b: ['ven 12/06 19h00'] }
  const r = pollResult(OPTIONS, votes, 1)
  assert.equal(r.winner?.label, 'ven 12/06 19h00')
})
