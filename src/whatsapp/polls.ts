// Poll-vote decryption — ported from the proven spike (spike/poll-spike.js, SPEC Appendix A).
//
// Baileys' built-in decryption is broken for LID accounts (#2342): the key
// derivation hashes the creator+voter JID *strings* into the key + GCM AAD, so
// the JID form must be byte-exact to whatever WhatsApp used. We brute-force
// every plausible form (LID / PN / bare, creator × voter): GCM's auth tag
// guarantees only the correct combo decrypts (~16 cheap attempts). KEEP THIS —
// it self-corrects across self/group votes and future WhatsApp changes.

import { createHash } from 'node:crypto'
import { type WASocket, decryptPollVote, type proto } from 'baileys'
import { norm, uniq, userpart } from './identity.js'

export interface PollVoteContext {
  sock: WASocket
  /** messageContextInfo.messageSecret of the sent poll (persisted in SQLite). */
  encKey: Uint8Array
  /** Message id of the poll creation message. */
  pollMsgId: string
  /** Option labels, exactly as sent in the poll. */
  optionLabels: string[]
  /** The incoming pollUpdateMessage. */
  pollUpdate: proto.Message.IPollUpdateMessage
  /** Raw voter jid (message key participant/remoteJid). */
  rawVoter: string
}

const sha256 = (s: string): Buffer => createHash('sha256').update(s).digest()

/**
 * Decrypt one poll vote and map it to option labels.
 * Returns the voter's CURRENT absolute selection ([] = deselected everything),
 * or null when no JID-form combo authenticates.
 */
export async function decryptPollSelections(ctx: PollVoteContext): Promise<string[] | null> {
  const { sock, pollUpdate, rawVoter } = ctx
  const vote = pollUpdate.vote
  if (!vote?.encPayload || !vote.encIv) return null

  let voterPnRaw: string | null = null
  try {
    voterPnRaw = (await sock.signalRepository?.lidMapping?.getPNForLID?.(rawVoter)) ?? null
  } catch {
    // no PN mapping known — LID forms may still authenticate
  }

  const ourLid = norm(sock.user?.lid)
  const ourPn = norm(sock.user?.id)
  const voterLid = norm(rawVoter)
  const voterPn = norm(voterPnRaw)

  // creator = us (the bot sends every poll); voter = whoever tapped.
  const creators = uniq([ourLid, ourPn, userpart(ourLid), userpart(ourPn)])
  const voters = uniq([voterLid, voterPn, userpart(voterLid), userpart(voterPn), rawVoter])

  let decrypted: proto.Message.PollVoteMessage | null = null
  for (const creator of creators) {
    for (const voter of voters) {
      try {
        decrypted = decryptPollVote(vote as proto.Message.IPollEncValue, {
          pollCreatorJid: creator,
          pollMsgId: ctx.pollMsgId,
          pollEncKey: ctx.encKey,
          voterJid: voter,
        })
        break // GCM auth passed → this combo is the right one
      } catch {
        // wrong JID form — try the next combo
      }
    }
    if (decrypted) break
  }
  if (!decrypted) return null

  // selectedOptions are SHA256 hashes of the option names.
  const byHash = new Map(ctx.optionLabels.map((label) => [sha256(label).toString('hex'), label]))
  const labels: string[] = []
  for (const hash of decrypted.selectedOptions ?? []) {
    const label = byHash.get(Buffer.from(hash).toString('hex'))
    if (label) labels.push(label)
  }
  return labels
}
