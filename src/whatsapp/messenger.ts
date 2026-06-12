// Baileys implementation of the engine's Messenger port.

import type { WASocket } from 'baileys'
import type { Logger, Messenger } from '../engine/session.js'
import { norm, userpart } from './identity.js'
import type { MessageStore } from './messageStore.js'

// WhatsApp rejects edits after ~15 minutes — but Baileys gives NO error signal
// for a too-late edit (it just silently never applies). Stop editing slightly
// before the window closes so the engine falls back to a fresh message.
const EDIT_WINDOW_MS = 14 * 60_000

export class BaileysMessenger implements Messenger {
  /** Ids of messages this process sent — used to skip our own upserts. */
  readonly sentIds = new Set<string>()
  /** Sent-at timestamps for the edit-window check. */
  private sentAt = new Map<string, number>()

  constructor(
    private getSock: () => WASocket,
    private messages: MessageStore,
    private log: Logger,
  ) {}

  private trackSent(id: string | null | undefined): void {
    if (!id) return
    this.sentIds.add(id)
    this.sentAt.set(id, Date.now())
    if (this.sentIds.size > 2000) {
      const oldest = this.sentIds.values().next().value
      if (oldest !== undefined) {
        this.sentIds.delete(oldest)
        this.sentAt.delete(oldest)
      }
    }
  }

  async sendText(jid: string, text: string, mentions?: string[]): Promise<string | null> {
    try {
      const sent = await this.getSock().sendMessage(jid, { text, mentions })
      if (sent) this.messages.remember([sent])
      this.trackSent(sent?.key?.id)
      return sent?.key?.id ?? null
    } catch (err) {
      this.log.error({ err, jid }, 'sendText failed')
      return null
    }
  }

  async editText(
    jid: string,
    editMessageId: string,
    text: string,
    mentions?: string[],
  ): Promise<boolean> {
    // A too-late edit fails SILENTLY on the Baileys side, so the window has to
    // be enforced here. Unknown id (e.g. sent before a restart) → don't trust it.
    const sentAt = this.sentAt.get(editMessageId)
    if (sentAt === undefined || Date.now() - sentAt > EDIT_WINDOW_MS) return false
    try {
      const sent = await this.getSock().sendMessage(jid, {
        text,
        mentions,
        edit: { remoteJid: jid, id: editMessageId, fromMe: true },
      })
      // Track the edit's own protocol message so the router skips its upsert;
      // the EDIT WINDOW still anchors on the original message id.
      if (sent?.key?.id) {
        this.sentIds.add(sent.key.id)
      }
      return true
    } catch (err) {
      this.log.warn({ err, jid, editMessageId }, 'editText failed')
      return false
    }
  }

  async sendPoll(
    jid: string,
    title: string,
    optionLabels: string[],
  ): Promise<{ messageId: string; encKey: Buffer } | null> {
    try {
      const sent = await this.getSock().sendMessage(jid, {
        poll: {
          name: title,
          values: optionLabels,
          selectableCount: optionLabels.length, // multi-answer: tap every slot that fits
        },
      })
      const messageId = sent?.key?.id
      const secret = sent?.message?.messageContextInfo?.messageSecret
      if (!sent || !messageId || !secret) {
        this.log.error({ jid, hasSecret: Boolean(secret) }, 'poll sent without id or secret')
        return null
      }
      this.messages.remember([sent])
      this.trackSent(messageId)
      return { messageId, encKey: Buffer.from(secret) }
    } catch (err) {
      this.log.error({ err, jid }, 'sendPoll failed')
      return null
    }
  }

  async groupMemberJids(groupJid: string): Promise<string[]> {
    try {
      const sock = this.getSock()
      const meta = await sock.groupMetadata(groupJid)
      const selfParts = new Set(
        [norm(sock.user?.id), norm(sock.user?.lid)].filter(Boolean).map((j) => userpart(j)),
      )
      return meta.participants.map((p) => p.id).filter((id) => !selfParts.has(userpart(id)))
    } catch (err) {
      this.log.error({ err, groupJid }, 'groupMetadata failed')
      return []
    }
  }
}
