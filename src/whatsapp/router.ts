// Wires Baileys events into the engine: commands, poll votes, reactions.

import { type WAMessage, type WASocket, normalizeMessageContent } from 'baileys'
import type { Store } from '../db/store.js'
import type { PollOption } from '../engine/poll.js'
import type { Bot, Logger } from '../engine/session.js'
import { isGroupJid, norm, userpart } from './identity.js'
import type { MessageStore } from './messageStore.js'
import type { BaileysMessenger } from './messenger.js'
import { decryptPollSelections } from './polls.js'

export interface RouterDeps {
  bot: Bot
  store: Store
  messages: MessageStore
  messenger: BaileysMessenger
  logger: Logger
}

export function registerHandlers(sock: WASocket, deps: RouterDeps): void {
  const { bot, store, messages, messenger, logger } = deps

  const selfJid = (): string => norm(sock.user?.lid) ?? norm(sock.user?.id) ?? ''

  // Group chats are the real surface; the self-chat ("message yourself") is
  // accepted too as a solo test surface (lock still needs 4 real players).
  const isBotChat = (jid: string | null | undefined): boolean => {
    if (isGroupJid(jid)) return true
    if (!jid) return false
    const self = new Set(
      [norm(sock.user?.id), norm(sock.user?.lid)].filter(Boolean).map((j) => userpart(j)),
    )
    return self.has(userpart(jid))
  }

  sock.ev.on('messages.upsert', async ({ messages: batch, type }) => {
    messages.remember(batch)
    // 'notify' = live messages; 'append' = messages WhatsApp queued while this
    // device was offline (messages-recv.js: node.attrs.offline → 'append').
    // Both carry real user input — votes and commands sent during downtime.
    if (type !== 'notify' && type !== 'append') return
    for (const m of batch) {
      try {
        await handleUpsert(m)
      } catch (err) {
        logger.error({ err, id: m.key?.id }, 'message handling failed')
      }
    }
  })

  async function handleUpsert(m: WAMessage): Promise<void> {
    const groupJid = m.key.remoteJid
    if (!isBotChat(groupJid) || !m.message) return
    // Skip what this process itself sent. The owner's phone also produces
    // fromMe messages — those MUST be processed (the owner is a player).
    if (m.key.id && messenger.sentIds.has(m.key.id)) return

    // Unwrap ephemeral/viewOnce/edited wrappers — groups with disappearing
    // messages deliver everything inside ephemeralMessage.
    const content = normalizeMessageContent(m.message)
    if (!content) return

    const senderJid =
      m.key.participant ?? (m.key.fromMe ? selfJid() : null) ?? m.key.remoteJid ?? ''

    // Poll votes arrive via upsert as pollUpdateMessage (SPEC Appendix A).
    const pollUpdate = content.pollUpdateMessage
    if (pollUpdate) {
      const pollMsgId = pollUpdate.pollCreationMessageKey?.id
      if (!pollMsgId) return
      const session = store.sessionByMessageId(pollMsgId)
      if (!session || !session.pollEncKey || !session.pollOptions) return
      const options: PollOption[] = JSON.parse(session.pollOptions)
      const labels = await decryptPollSelections({
        sock,
        encKey: session.pollEncKey,
        pollMsgId,
        optionLabels: options.map((o) => o.label),
        pollUpdate,
        rawVoter: senderJid,
      })
      if (labels === null) {
        logger.error({ pollMsgId, voter: senderJid }, 'poll vote did not decrypt — vote lost')
        return
      }
      logger.info({ pollMsgId, voter: senderJid, labels }, 'poll vote')
      await bot.handlePollVote({
        messageId: pollMsgId,
        voterJid: senderJid,
        selectedLabels: labels,
      })
      return
    }

    const text = content.conversation ?? content.extendedTextMessage?.text ?? ''
    if (!text) return
    let senderPn: string | null = null
    if (senderJid.endsWith('@lid')) {
      try {
        senderPn = (await sock.signalRepository?.lidMapping?.getPNForLID?.(senderJid)) ?? null
      } catch {
        // tz inference falls back to the default zone
      }
    }
    await bot.handleMessage({ groupJid: groupJid as string, senderJid, senderPn, text })
  }

  // Reactions surface on a dedicated event in v7 (reactionMessage upserts are
  // consumed by the library and never reach user code).
  sock.ev.on('messages.reaction', async (events) => {
    for (const { key, reaction } of events) {
      try {
        if (!isBotChat(key.remoteJid) || !key.id) continue
        const reactorJid =
          reaction.key?.participant ??
          (reaction.key?.fromMe ? selfJid() : null) ??
          reaction.key?.remoteJid ??
          ''
        logger.info({ target: key.id, reactorJid, emoji: reaction.text }, 'reaction')
        await bot.handleReaction({
          groupJid: key.remoteJid as string,
          targetMessageId: key.id,
          reactorJid,
          emoji: reaction.text ?? null,
        })
      } catch (err) {
        logger.error({ err, target: key.id }, 'reaction handling failed')
      }
    }
  })
}
