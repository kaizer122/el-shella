// El-Shella 🎲 — composition root.

import pino from 'pino'
import { CONFIG, ENV } from './config.js'
import { Store, openDb } from './db/store.js'
import { Bot } from './engine/session.js'
import { startConnection } from './whatsapp/connection.js'
import { MessageStore } from './whatsapp/messageStore.js'
import { BaileysMessenger } from './whatsapp/messenger.js'
import { registerHandlers } from './whatsapp/router.js'

import type { WASocket } from 'baileys'

async function main(): Promise<void> {
  const logger = pino({ level: ENV.logLevel })
  logger.info({ tz: ENV.defaultTz, db: ENV.dbPath }, 'el-shella starting')

  const db = openDb(ENV.dbPath)
  const store = new Store(db)
  const messages = new MessageStore()

  let sock: WASocket | null = null
  const messenger = new BaileysMessenger(
    () => {
      if (!sock) throw new Error('socket not connected yet')
      return sock
    },
    messages,
    logger,
  )
  const bot = new Bot({ store, messenger, defaultTz: ENV.defaultTz, logger })

  await startConnection({
    authDir: ENV.authDir,
    logger,
    getMessage: messages.getMessage,
    onSocket: (s) => {
      sock = s
      registerHandlers(s, { bot, store, messages, messenger, logger })
    },
  })

  // DB-persisted jobs + tick loop: restart-proof scheduling (SPEC §12).
  const tick = () => {
    bot.tick().catch((err) => logger.error({ err }, 'tick failed'))
  }
  const interval = setInterval(tick, CONFIG.tickMs)
  tick() // catch up immediately after (re)start

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'shutting down')
    clearInterval(interval)
    try {
      sock?.end(undefined)
      db.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  console.error('fatal:', err)
  process.exit(1)
})
