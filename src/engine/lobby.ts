// colonist.io room-name link trick (SPEC §2): https://colonist.io/#<id>, id ≤ 10 chars.

import { CONFIG } from '../config.js'

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** "els" + 4 random [a-z0-9] chars → 7 chars, comfortably under the 10-char cap. */
export function newLobbyId(rng: () => number = Math.random): string {
  let suffix = ''
  for (let i = 0; i < 4; i++) {
    suffix += ALPHABET[Math.min(ALPHABET.length - 1, Math.floor(rng() * ALPHABET.length))]
  }
  return `${CONFIG.lobbyPrefix}${suffix}`
}

export const lobbyUrl = (id: string): string => `https://colonist.io/#${id}`
