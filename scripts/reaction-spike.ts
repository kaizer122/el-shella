// Reaction read-test (HANDOVER step 4) — the one unproven Baileys mechanism.
// Proves that ✅/❌ reactions on a bot-sent message are received and attributable.
//
// Run:  npm run spike:reactions
//   1. Scan the QR if asked (same auth dir as the real bot).
//   2. In any chat, send:  !reacttest
//   3. React to the bot's message with ✅, then ❌, then remove the reaction.
//   4. Watch the log lines — each reaction must show WHO reacted and WHAT.
//
// Expected (verified against the rc13 source, lib/Utils/process-message.js):
//   - reactions arrive on the dedicated 'messages.reaction' event
//   - payload: { key: <target message key>, reaction: { text, key: <reactor key> } }
//   - removal arrives with falsy reaction.text
//   - reactionMessage upserts are consumed by the library (never reach user code)

import pino from 'pino'
import { ENV } from '../src/config.js'
import { startConnection } from '../src/whatsapp/connection.js'
import { MessageStore } from '../src/whatsapp/messageStore.js'

const logger = pino({ level: 'info', transport: { target: 'pino-pretty' } })
const messages = new MessageStore()

const who = (jid: string | null | undefined) => (jid ?? '?').split('@')[0]?.split(':')[0]

await startConnection({
  authDir: ENV.authDir,
  logger,
  getMessage: messages.getMessage,
  onSocket: (sock) => {
    console.log('\n📱 Connected. In any chat, send:  !reacttest\n')

    sock.ev.on('messages.upsert', async ({ messages: batch, type }) => {
      messages.remember(batch)
      if (type !== 'notify') return
      for (const m of batch) {
        // If this EVER fires, the "upserts are swallowed" assumption is wrong —
        // report it back so the router can be adjusted.
        if (m.message?.reactionMessage) {
          console.log(
            '⚠️  reactionMessage arrived via upsert (unexpected on rc13):',
            JSON.stringify(m.message.reactionMessage),
          )
          continue
        }
        const text = m.message?.conversation ?? m.message?.extendedTextMessage?.text ?? ''
        if (text.trim() !== '!reacttest') continue
        const sent = await sock.sendMessage(m.key.remoteJid as string, {
          text: '🎲 Test réactions — réagis ✅ ou ❌ à CE message, puis retire ta réaction.',
        })
        if (sent) messages.remember([sent])
        console.log(`📤 test message sent (id ${sent?.key?.id}). React to it now…`)
      }
    })

    sock.ev.on('messages.reaction', (events) => {
      for (const { key, reaction } of events) {
        const reactor =
          reaction.key?.participant ??
          (reaction.key?.fromMe ? sock.user?.lid : null) ??
          reaction.key?.remoteJid
        console.log(
          `\n🎯 REACTION  target=${key.id}  from=${who(reactor as string)}  ` +
            `emoji=${reaction.text || '(removed)'}  fromMe=${reaction.key?.fromMe ?? false}`,
        )
        console.log(`   raw: ${JSON.stringify({ key, reaction })}`)
      }
    })
  },
})
