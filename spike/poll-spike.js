// El-Shella poll-vote spike
// -------------------------
// Goal: prove the ONE fragile dependency before building the real bot —
// that Baileys can (a) send a native multi-answer WhatsApp poll into a group,
// and (b) read the votes back DECRYPTED, with each option mapped to its voters.
//
// How it works:
//   1. Connect to WhatsApp (scan the QR with the bot's phone, once).
//   2. In any chat the bot is in, send the text  !polltest
//   3. The bot posts a multi-select poll into that same chat.
//   4. Everyone taps their slots. The bot logs decrypted vote tallies live.
//
// The make-or-break piece is `getMessage` + the in-memory `store`: vote
// decryption needs the ORIGINAL poll message (which carries the secret).
// If tallies print with real names -> the polished design is viable.
// If they don't -> fall back to numbered text-reply voting (spec section 10).

import makeWASocket, {
  useMultiFileAuthState,
  getAggregateVotesInPollMessage,
  decryptPollVote,
  jidNormalizedUser,
  DisconnectReason,
} from 'baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'

// Silence Baileys' very chatty internal logger; our own console.logs are the signal.
const logger = pino({ level: 'silent' })

// id -> full WAMessage. Backs getMessage so the lib can decrypt poll votes.
const store = new Map()
const remember = (messages) => {
  for (const m of messages) if (m?.key?.id) store.set(m.key.id, m)
}

// Pretty-print a phone JID -> just the number.
const who = (jid) => (jid || '').split('@')[0].split(':')[0]

const printTally = (tally) => {
  console.log('\n🗳️  DECRYPTED TALLY:')
  for (const opt of tally) {
    const voters = opt.voters.map(who).join(', ') || '—'
    console.log(`   ${String(opt.name).padEnd(16)} ${opt.voters.length}  [${voters}]`)
  }
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth')

  const sock = makeWASocket({
    auth: state,
    logger,
    // THE critical hook: hand back the original message so votes can be decrypted.
    getMessage: async (key) => store.get(key.id)?.message || undefined,
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', (u) => {
    const { connection, lastDisconnect, qr } = u
    if (qr) {
      console.log('\n📱 Scan this QR with the bot phone (WhatsApp > Linked Devices):\n')
      qrcode.generate(qr, { small: true })
    }
    if (connection === 'open') {
      console.log('\n✅ Connected. In any chat the bot is in, send:  !polltest\n')
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode
      const loggedOut = code === DisconnectReason.loggedOut
      console.log(`🔌 connection closed (code ${code}). ${loggedOut ? 'Logged out — delete ./auth and re-scan.' : 'reconnecting…'}`)
      if (!loggedOut) start()
    }
  })

  // DIAGNOSTIC: log the shape of every incoming message so we can SEE what a
  // poll vote actually looks like in Baileys 7.0.0-rc13.
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    remember(messages)
    for (const m of messages) {
      const kinds = Object.keys(m.message || {}).filter((k) => k !== 'messageContextInfo')
      console.log(`↘️  upsert[${type}] from=${who(m.key.participant || m.key.remoteJid)} fromMe=${!!m.key.fromMe} kinds=[${kinds.join(',')}]`)

      // (A) A poll VOTE arriving via upsert (the v7 path) — decrypt it manually.
      if (m.message?.pollUpdateMessage) {
        const pollKey = m.message.pollUpdateMessage.pollCreationMessageKey
        console.log(`   ✅ pollUpdateMessage RECEIVED via upsert — votes for poll id=${pollKey?.id}`)
        const poll = store.get(pollKey?.id)
        if (!poll) {
          console.log('   ⚠️  but the original poll is not in store')
        } else {
          // The key-derivation hashes the creator+voter JID STRINGS directly
          // (process-message.js:147-156). GCM auth only passes for the EXACT
          // form WhatsApp used — so brute-force every plausible form. Only the
          // correct one decrypts; the rest throw on the auth tag.
          const pollEncKey = poll.message?.messageContextInfo?.messageSecret
          const lidMapping = sock.signalRepository?.lidMapping
          const rawVoter = m.key.participant || m.key.remoteJid

          const norm = (j) => (j ? jidNormalizedUser(j) : null)
          const bare = (j) => (j ? String(j).split('@')[0].split(':')[0] : null)

          let voterPnRaw = null
          try { voterPnRaw = await lidMapping?.getPNForLID?.(rawVoter) } catch {}

          const ourLid = norm(sock.user?.lid)
          const ourPn = norm(sock.user?.id)
          const voterLid = norm(rawVoter)
          const voterPn = norm(voterPnRaw)

          const uniq = (a) => [...new Set(a.filter(Boolean))]
          // creator = us (poll sender); voter = whoever voted.
          const creators = uniq([ourLid, ourPn, bare(ourLid), bare(ourPn)])
          const voters = uniq([voterLid, voterPn, bare(voterLid), bare(voterPn), norm(rawVoter), rawVoter])

          console.log(`   🔎 brute-forcing ${creators.length}×${voters.length} JID-form combos (hasSecret=${!!pollEncKey})…`)
          let winner = null
          for (const c of creators) {
            for (const v of voters) {
              try {
                const vote = decryptPollVote(m.message.pollUpdateMessage.vote, {
                  pollCreatorJid: c,
                  pollMsgId: pollKey.id,
                  pollEncKey,
                  voterJid: v,
                })
                // GCM auth passed → this combo is correct.
                winner = { c, v, vote }
                break
              } catch {}
            }
            if (winner) break
          }

          if (!winner) {
            console.log('   ❌ NO combo authenticated — decryptPollVote is genuinely broken on rc13')
          } else {
            console.log(`   ✅✅ WINNER  creator="${winner.c}"  voter="${winner.v}"  options=${winner.vote?.selectedOptions?.length ?? 0}`)
            const tally = getAggregateVotesInPollMessage(
              {
                message: poll.message,
                pollUpdates: [
                  { pollUpdateMessageKey: m.key, vote: winner.vote, senderTimestampMs: Number(m.messageTimestamp) * 1000 },
                ],
              },
              ourPn,
            )
            printTally(tally)
          }
        }
      }

      // (B) The trigger.
      const text = m.message?.conversation || m.message?.extendedTextMessage?.text || ''
      if (text.trim() !== '!polltest') continue
      const jid = m.key.remoteJid
      const sent = await sock.sendMessage(jid, {
        poll: {
          name: '🎲 Catan — when works? (pick ALL that fit)',
          values: ['Tonight 7:00', 'Tonight 7:30', 'Tonight 8:00', 'Tomorrow 8:00'],
          selectableCount: 4, // >1 => multiple answers allowed
        },
      })
      if (sent?.key?.id) store.set(sent.key.id, sent) // keep the secret for decryption
      console.log(`📤 Poll sent to ${who(jid)} (msg ${sent.key.id}). Now tap some options…`)
    }
  })

  // (C) The other possible path: the library decrypts and emits here.
  sock.ev.on('messages.update', async (updates) => {
    for (const { key, update } of updates) {
      console.log(`↗️  update id=${key.id} keys=[${Object.keys(update || {}).join(',')}]`)
      if (!update?.pollUpdates) continue
      console.log('   ✅ pollUpdates RECEIVED via messages.update')
      const poll = store.get(key.id)
      if (!poll) {
        console.log('   ⚠️  original poll not in store')
        continue
      }
      try {
        const tally = getAggregateVotesInPollMessage(
          { message: poll.message, pollUpdates: update.pollUpdates },
          sock.user?.id,
        )
        printTally(tally)
      } catch (e) {
        console.log('   ⚠️  aggregate-from-update failed:', e?.message)
      }
    }
  })
}

start().catch((e) => {
  console.error('fatal:', e)
  process.exit(1)
})
