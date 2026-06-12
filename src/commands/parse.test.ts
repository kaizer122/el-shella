import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseCommand } from './parse.js'

test('ignores non-command messages', () => {
  assert.equal(parseCommand('on joue ce soir ?'), null)
  assert.equal(parseCommand('catan 20h'), null)
  assert.equal(parseCommand('!catanesque'), null)
})

test('trigger is case-insensitive', () => {
  assert.deepEqual(parseCommand('!Catan aide'), { kind: 'help' })
})

test('bare !catan shows help', () => {
  assert.deepEqual(parseCommand('!catan'), { kind: 'help' })
})

test('local rally with venue', () => {
  assert.deepEqual(parseCommand('!catan ce soir 20h @chez Sami'), {
    kind: 'rally',
    online: false,
    timeText: 'ce soir 20h',
    venue: 'chez Sami',
  })
})

test('local rally without venue', () => {
  assert.deepEqual(parseCommand('!catan demain 19h30'), {
    kind: 'rally',
    online: false,
    timeText: 'demain 19h30',
    venue: null,
  })
})

test('online rally', () => {
  assert.deepEqual(parseCommand('!catan enligne m3a 8'), {
    kind: 'rally',
    online: true,
    timeText: 'm3a 8',
    venue: null,
  })
  // "en ligne" written as two words also works
  assert.deepEqual(parseCommand('!catan en ligne 20h'), {
    kind: 'rally',
    online: true,
    timeText: '20h',
    venue: null,
  })
})

test('poll with explicit slots', () => {
  assert.deepEqual(parseCommand('!catan sondage mar20h mer21h sam15h'), {
    kind: 'poll',
    online: false,
    slotTokens: ['mar20h', 'mer21h', 'sam15h'],
  })
})

test('poll with default slots', () => {
  assert.deepEqual(parseCommand('!catan sondage'), { kind: 'poll', online: false, slotTokens: [] })
})

test('online poll, flags in either order', () => {
  assert.deepEqual(parseCommand('!catan enligne sondage'), {
    kind: 'poll',
    online: true,
    slotTokens: [],
  })
  assert.deepEqual(parseCommand('!catan sondage enligne mar20h'), {
    kind: 'poll',
    online: true,
    slotTokens: ['mar20h'],
  })
})

test('reschedule', () => {
  assert.deepEqual(parseCommand('!catan changer 21h'), { kind: 'reschedule', timeText: '21h' })
  assert.deepEqual(parseCommand('!catan changer'), { kind: 'reschedule', timeText: '' })
})

test('cancel / timezone / help', () => {
  assert.deepEqual(parseCommand('!catan annuler'), { kind: 'cancel' })
  assert.deepEqual(parseCommand('!catan fuseau Africa/Tunis'), {
    kind: 'tz',
    zone: 'Africa/Tunis',
  })
  assert.deepEqual(parseCommand('!catan fuseau'), { kind: 'tz', zone: null })
  assert.deepEqual(parseCommand('!catan aide'), { kind: 'help' })
})

test('tolerates extra whitespace', () => {
  assert.deepEqual(parseCommand('  !catan   sondage   mar20h  '), {
    kind: 'poll',
    online: false,
    slotTokens: ['mar20h'],
  })
})
