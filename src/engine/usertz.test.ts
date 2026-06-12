import assert from 'node:assert/strict'
import { test } from 'node:test'
import { tzFromPhoneJid } from './usertz.js'

test('Tunisian number → Africa/Tunis', () => {
  assert.equal(tzFromPhoneJid('21698123456@s.whatsapp.net'), 'Africa/Tunis')
})

test('French number → Europe/Paris (not an overseas territory)', () => {
  assert.equal(tzFromPhoneJid('33612345678@s.whatsapp.net'), 'Europe/Paris')
})

test('German number → Europe/Berlin', () => {
  assert.equal(tzFromPhoneJid('4915123456789@s.whatsapp.net'), 'Europe/Berlin')
})

test('LID jids and garbage yield null', () => {
  assert.equal(tzFromPhoneJid('123456789012345@lid'), null)
  assert.equal(tzFromPhoneJid('123@s.whatsapp.net'), null)
  assert.equal(tzFromPhoneJid(null), null)
})
