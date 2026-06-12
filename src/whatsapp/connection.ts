// WhatsApp connection with exponential-backoff reconnect.
// NEVER loop naively: an aggressive reconnect already caused a 405 ban-ish
// lockout once (HANDOVER). Fatal codes stop the process; systemd's restart
// policy (with its own delay) is the only retry beyond that.

import makeWASocket, {
  DisconnectReason,
  type WASocket,
  type proto,
  useMultiFileAuthState,
} from 'baileys'
import pino from 'pino'
import qrcode from 'qrcode-terminal'
import type { Logger } from '../engine/session.js'

export interface ConnectionOpts {
  authDir: string
  logger: Logger
  getMessage: (key: proto.IMessageKey) => Promise<proto.IMessage | undefined>
  /** Called for every (re)created socket — re-register event handlers here. */
  onSocket: (sock: WASocket) => void
  /** Called every time the connection reaches 'open'. */
  onOpen?: () => void
}

// Codes after which reconnecting is harmful or pointless.
// NOTE: 500 (badSession) is deliberately NOT here — rc13 uses 500 as the
// DEFAULT code for any unknown stream error, so treating it as fatal would
// kill the bot on transient hiccups with misleading "re-scan" advice.
const FATAL: Record<number, string> = {
  [DisconnectReason.loggedOut]: 'logged out — delete the auth dir and re-scan the QR',
  [DisconnectReason.connectionReplaced]: 'another session took over — not fighting it',
  [DisconnectReason.forbidden]: '403 forbidden — possible ban, NOT retrying',
  405: '405 — WhatsApp refused the connection (rate/ban protection), NOT retrying',
}

const BASE_DELAY_MS = 2_000
const MAX_DELAY_MS = 60_000

export async function startConnection(opts: ConnectionOpts): Promise<void> {
  let attempts = 0

  const connect = async (): Promise<void> => {
    const { state, saveCreds } = await useMultiFileAuthState(opts.authDir)
    const sock = makeWASocket({
      auth: state,
      // Baileys' internal logging is extremely chatty; our own logs are the signal.
      logger: pino({ level: process.env.BAILEYS_LOG_LEVEL || 'silent' }),
      getMessage: opts.getMessage,
    })

    sock.ev.on('creds.update', saveCreds)

    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update
      if (qr) {
        opts.logger.info({}, 'scan the QR below with WhatsApp > Linked devices')
        qrcode.generate(qr, { small: true })
      }
      if (connection === 'open') {
        attempts = 0
        opts.logger.info({ user: sock.user?.id }, 'connected to WhatsApp')
        opts.onOpen?.()
      }
      if (connection === 'close') {
        const code = (lastDisconnect?.error as any)?.output?.statusCode as number | undefined
        const fatal = code !== undefined ? FATAL[code] : undefined
        if (fatal) {
          opts.logger.error({ code }, `connection closed: ${fatal}`)
          process.exit(1)
        }
        attempts++
        const delay =
          code === DisconnectReason.restartRequired
            ? 0 // normal right after pairing
            : Math.min(BASE_DELAY_MS * 2 ** Math.min(attempts - 1, 5), MAX_DELAY_MS) +
              Math.floor(Math.random() * 1_000)
        opts.logger.warn({ code, attempts, delay }, 'connection closed — reconnecting')
        setTimeout(() => {
          connect().catch((err) => {
            opts.logger.error({ err }, 'reconnect failed fatally')
            process.exit(1)
          })
        }, delay)
      }
    })

    opts.onSocket(sock)
  }

  await connect()
}
