// Bounded in-memory message store backing Baileys' `getMessage` hook.
// Poll decryption secrets are persisted separately in SQLite (sessions.poll_enc_key),
// so losing this cache on restart never breaks vote decryption.

import type { WAMessage, proto } from 'baileys'

export class MessageStore {
  private map = new Map<string, WAMessage>()

  constructor(private maxEntries = 2000) {}

  remember(messages: WAMessage[]): void {
    for (const m of messages) {
      const id = m?.key?.id
      if (!id) continue
      this.map.set(id, m)
      if (this.map.size > this.maxEntries) {
        const oldest = this.map.keys().next().value
        if (oldest !== undefined) this.map.delete(oldest)
      }
    }
  }

  get(id: string | null | undefined): WAMessage | undefined {
    return id ? this.map.get(id) : undefined
  }

  /** Baileys SocketConfig.getMessage hook. */
  getMessage = async (key: proto.IMessageKey): Promise<proto.IMessage | undefined> =>
    this.get(key.id)?.message ?? undefined
}
