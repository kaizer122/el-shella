import assert from 'node:assert/strict'
import { test } from 'node:test'
import { emojiToRallyAction, hasQuorum, rallyTally } from './rally.js'

test('✅ joins, ❌ opts out, removal retracts', () => {
  assert.equal(emojiToRallyAction('✅'), 'in')
  assert.equal(emojiToRallyAction('❌'), 'out')
  assert.equal(emojiToRallyAction('✅️'), 'in') // variation selector stripped
  assert.equal(emojiToRallyAction(''), 'retract')
  assert.equal(emojiToRallyAction(null), 'retract')
  assert.equal(emojiToRallyAction(undefined), 'retract')
})

test('any other emoji retracts: WhatsApp replaces the previous reaction', () => {
  // Changing ✅ → 👍 delivers ONE event with the new emoji; the visible ✅ is
  // gone, so the stored vote must go too.
  assert.equal(emojiToRallyAction('👍'), 'retract')
  assert.equal(emojiToRallyAction('😂'), 'retract')
})

test('rallyTally splits voters by vote', () => {
  const t = rallyTally([
    { voter: 'a@lid', vote: 'in' },
    { voter: 'b@lid', vote: 'in' },
    { voter: 'c@lid', vote: 'out' },
  ])
  assert.deepEqual(t.ins, ['a@lid', 'b@lid'])
  assert.deepEqual(t.outs, ['c@lid'])
})

test('quorum is 4', () => {
  assert.equal(hasQuorum(3), false)
  assert.equal(hasQuorum(4), true)
  assert.equal(hasQuorum(7), true)
})
