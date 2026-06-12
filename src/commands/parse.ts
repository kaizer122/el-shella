// !catan command grammar (SPEC §9). Pure text → structure; time resolution
// happens later, where "now" and the author's timezone are known.

export type Command =
  | { kind: 'help' }
  | { kind: 'cancel' }
  | { kind: 'tz'; zone: string | null }
  | { kind: 'rally'; online: boolean; timeText: string; venue: string | null }
  | { kind: 'poll'; online: boolean; slotTokens: string[] }
  | { kind: 'reschedule'; timeText: string }

const TRIGGER = /^!catan(?:\s+|$)/i

export function parseCommand(text: string): Command | null {
  const trimmed = text.trim()
  if (!TRIGGER.test(trimmed)) return null
  let rest = trimmed.replace(TRIGGER, '').trim()
  if (rest === '') return { kind: 'help' }

  // Leading mode flags, any order: enligne / "en ligne" / sondage
  let online = false
  let poll = false
  for (;;) {
    const m = rest.match(/^(enligne|en\s+ligne|sondage)\b/i)
    if (!m) break
    const flag = m[1]?.toLowerCase().replace(/\s+/g, '')
    if (flag === 'enligne') online = true
    else poll = true
    rest = rest.slice(m[0].length).trim()
  }
  // Allow "sondage enligne" (flag after sondage) too
  if (poll && /^enligne\b/i.test(rest)) {
    online = true
    rest = rest.replace(/^enligne\b/i, '').trim()
  }

  if (poll) {
    return { kind: 'poll', online, slotTokens: rest === '' ? [] : rest.split(/\s+/) }
  }

  const firstWord = rest.split(/\s+/)[0]?.toLowerCase() ?? ''
  if (!online) {
    switch (firstWord) {
      case 'aide':
        return { kind: 'help' }
      case 'annuler':
        return { kind: 'cancel' }
      case 'fuseau': {
        const zone = rest.split(/\s+/)[1] ?? null
        return { kind: 'tz', zone }
      }
      case 'changer':
        return { kind: 'reschedule', timeText: rest.split(/\s+/).slice(1).join(' ') }
    }
  }

  // Rally: <heure> [@lieu] — venue is free text after the first " @".
  const atIdx = rest.indexOf(' @')
  const timeText = (atIdx === -1 ? rest : rest.slice(0, atIdx)).trim()
  const venue = atIdx === -1 ? null : rest.slice(atIdx + 2).trim() || null
  return { kind: 'rally', online, timeText, venue }
}
