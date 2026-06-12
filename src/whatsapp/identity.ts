// JID helpers. The account uses LID privacy ids (HANDOVER), so the same human
// can surface as 123@lid or 216…@s.whatsapp.net depending on context.

import { jidNormalizedUser } from 'baileys'

export const norm = (jid: string | null | undefined): string | null => {
  if (!jid) return null
  try {
    return jidNormalizedUser(jid)
  } catch {
    return jid
  }
}

export const userpart = (jid: string | null | undefined): string =>
  (jid ?? '').split('@')[0]?.split(':')[0] ?? ''

export const uniq = <T>(items: (T | null | undefined)[]): T[] => [
  ...new Set(items.filter((x): x is T => Boolean(x))),
]

export const isGroupJid = (jid: string | null | undefined): boolean =>
  Boolean(jid?.endsWith('@g.us'))
