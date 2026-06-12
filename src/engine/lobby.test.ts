import assert from 'node:assert/strict'
import { test } from 'node:test'
import { lobbyUrl, newLobbyId } from './lobby.js'

test('lobby id: els prefix + 4 random chars, ≤ 10 chars total (SPEC §2)', () => {
  let i = 0
  const rng = () => [0.0, 0.5, 0.99, 0.25][i++ % 4] as number
  const id = newLobbyId(rng)
  assert.ok(id.startsWith('els'))
  assert.equal(id.length, 7)
  assert.ok(id.length <= 10)
  assert.match(id, /^els[a-z0-9]{4}$/)
})

test('lobby url points at the room', () => {
  assert.equal(lobbyUrl('els4k9p'), 'https://colonist.io/#els4k9p')
})
