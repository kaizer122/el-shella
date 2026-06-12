// Timezone inference from a phone-number JID (SPEC §1) — used as a fallback
// when the user has not set an explicit `!catan fuseau` override.

import { getCountry } from 'countries-and-timezones'
import { parsePhoneNumberFromString } from 'libphonenumber-js'

// Countries spanning several zones (or with overseas territories listed first):
// pick the zone the group's diaspora actually lives in.
const PREFERRED: Record<string, string> = {
  TN: 'Africa/Tunis',
  FR: 'Europe/Paris',
  DE: 'Europe/Berlin',
  IT: 'Europe/Rome',
  ES: 'Europe/Madrid',
  GB: 'Europe/London',
  NL: 'Europe/Amsterdam',
  BE: 'Europe/Brussels',
  CH: 'Europe/Zurich',
  MA: 'Africa/Casablanca',
  DZ: 'Africa/Algiers',
  EG: 'Africa/Cairo',
  AE: 'Asia/Dubai',
  QA: 'Asia/Qatar',
  SA: 'Asia/Riyadh',
  US: 'America/New_York',
  CA: 'America/Toronto',
}

/** "21698123456@s.whatsapp.net" → "Africa/Tunis"; LID jids and junk → null. */
export function tzFromPhoneJid(jid: string | null | undefined): string | null {
  if (!jid || !jid.endsWith('@s.whatsapp.net')) return null
  const digits = jid.split('@')[0]?.split(':')[0] ?? ''
  if (!/^\d{6,15}$/.test(digits)) return null
  const phone = parsePhoneNumberFromString(`+${digits}`)
  if (!phone?.country) return null
  return PREFERRED[phone.country] ?? getCountry(phone.country)?.timezones[0] ?? null
}
