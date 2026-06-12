# El-Shella 🎲 — Catan Scheduling WhatsApp Bot (v1 Spec)

A WhatsApp bot that helps a friend group ("El-Shella" = the crew) schedule Catan games —
both **in-person** and **online** — by rallying players to a time and, for online games,
handing out a ready-to-join lobby link.

---

## 1. Platform & Infrastructure

- **Channel:** WhatsApp, via **Baileys** (unofficial library driving a real WhatsApp account).
  - A **dedicated WhatsApp number** is added to each friend group as a normal member.
  - Chosen over the official Cloud API because only Baileys can **read/post inside group chats**.
  - ⚠️ Against WhatsApp ToS — low ban risk at friend-group volume, but real.
- **Runtime:** Node.js, single long-lived process.
- **Hosting:** Oracle Cloud **Always-Free** ARM VM ($0), under **systemd** (auto-restart).
  - Baileys **auth state persisted to disk** → no QR re-scan on reboot.
- **Storage:** **SQLite**. Holds active sessions, scheduled games, timezone overrides.
  - All state **keyed by group ID** (multi-group ready).
- **Language:** **French throughout** (UI, commands, 24h time). French + darija + digit input. See §9b.
- **Time parsing:** **chrono-node (`fr` locale)**, plus a darija keyword layer (`lyoum`, `ghodwa`, `m3a <n>`).
- **Timezones:** inferred from each user's **phone country code** (libphonenumber),
  with a **`!catan fuseau <zone>`** override as a safety valve.

---

## 2. Game Types

| Type | Trigger | Behaviour |
|------|---------|-----------|
| **Local** (default) | `!catan <heure> [@lieu]` | In-person. Optional free-text venue. No lobby. |
| **Online** | `!catan enligne <heure>` | Generates a colonist.io private room link + reminds with it. |

**Online lobby creation** — colonist.io has **no public API**. We use the **room-name link trick**:
`https://colonist.io/#<id>` where **`<id>` ≤ 10 chars** (tested ✓), e.g. `els` + short random (`els4k9p`).
First person to click opens the room; everyone joins the same one. No browser automation.

> Edge case (noted, not built in v1): a colonist room seats ~4. If >4 players rally for an
> online game, a second room link may be needed.

---

## 3. Scheduling Modes

Both modes share one engine (session → vote → quorum → lock → confirm/lobby → reminders).

### Rally (default)
- One specific time is proposed: `!catan ce soir 20h`.
- Votes via **✅ / ❌ emoji reactions**; bot keeps a live tally.
- **Locks at quorum.**

### Poll (`sondage`)
- Multiple candidate slots: `!catan sondage mar20h mer21h sam15h`.
- Votes via a **native WhatsApp poll** (multi-answer — tap every slot that works).
- **Locks the moment a slot reaches quorum** (« je confirme dès 4 joueurs ») — first slot
  to 4 wins; if one tap pushes several slots over at once, **most votes**, then **earliest**.
- If **no slot** meets quorum by the deadline, bot reports the best and **does not lock**.
- **Default slots** (bare `!catan sondage`): **today + upcoming weekdays (skip weekends)**
  × **19h00 / 19h30 / 20h00** (your usual 7:00 / 7:30 / 8:00 PM).

---

## 4. Player Count

- **Minimum to lock:** **4 players.**
- **Maximum:** none (after 4, everyone's welcome; extra boards sorted by the group).

---

## 5. Lifecycle & Timing

**Rally:**
- **Deadline = game time − 1 hour** (auto-close if < 4 by then).
- **Stalled-rally nudge:** fires **30 min before the deadline** (tags people) if still < 4.
- **Auto-close:** at the deadline → declares the game dead if < 4.
- **Pre-game reminder:** **10 min before game time** → pings locked-in players (+ lobby link if online).
- **Short-notice fallback:** if game time is **< 75 min away** at creation, the deadline collapses
  to ~5 min out and the stalled-nudge is skipped.

**Poll:**
- **Locks at quorum** (like a rally); the locked slot then follows the normal pre-game
  reminder flow.
- **Deadline = 1 hour before the earliest candidate slot:** if no slot reached quorum by
  then, reports the best slot and closes. (Also a race guard: a quorum recorded but never
  evaluated — downtime — still locks here, on the best slot **still in the future**; a poll
  whose every slot passed while the bot was down closes quietly, no zombie announcement.)

---

## 6. Reschedule Flow

- **Trigger:** during an active session, a message from a **member who hasn't joined yet**
  that contains a **concrete parseable time** (strict detection — chrono-node time or `m3a <n>`;
  bare `time` / `wa9t` with no number is **ignored** to avoid false alarms).
- Bot **offers** a reschedule + instructions; **requires an explicit command**:
  `!catan changer <heure>` (no auto-reschedule).
- **Anyone** in the group can run it.
- On reschedule: **all votes reset**, the new time is proposed, and previously-in players
  are **re-pinged to re-confirm**.
- If a session is **rescheduled 3+ times**, the bot suggests switching to a **poll**.

---

## 7. Concurrency

- A **new** rally/poll **replaces** the active in-progress session — bot **announces** the
  replacement so no one is silently wiped mid-vote.
- A **locked/scheduled** game is **not** affected — you can have a confirmed game *and*
  start a fresh rally.

---

## 8. Scope

- **Multi-group:** all state keyed by group ID; each group's sessions are independent.
- **Settings:** **hardcoded global defaults** in v1 (quorum 4, times 7/7:30/8, skip weekends).
- **Pure scheduler:** **no history/stats** in v1 (SQLite incidentally holds the data for later).
- **Permissions:** open — anyone in the group can start / cancel / reschedule.

---

## 9. Command Surface (v1)

```
!catan <heure> [@lieu]           → partie locale (par défaut)        rally, in-person
!catan enligne <heure>           → partie en ligne + lien colonist.io  rally, online
!catan sondage [créneaux...]     → sondage multi-créneaux (local)     poll
!catan enligne sondage [...]     → sondage multi-créneaux (en ligne)  poll, online
!catan changer <heure>           → reprogrammer (réinitialise les votes)
!catan annuler                   → annuler la session active
!catan fuseau <zone>             → définir ton fuseau horaire
!catan aide                      → afficher les commandes
```

---

## 9b. Localization (French) — applies throughout

- **All user-facing copy is French.** Tone is informal **"tu"** (it's your friends).
- **Time display: French 24h** — `samedi 20h00`, `ce soir à 20h30`, French day/month names
  (via `Intl` / date-fns `fr`). Never AM/PM.
- **Input parsing — French + darija + digits:**
  - French natural language via **chrono-node `fr`** locale (`ce soir`, `demain 21h`, `samedi`, `ce week-end`).
  - Bare digit times: `20h`, `20h30`, `8h`.
  - **Darija keyword layer** (starter set — refine with the native speaker during build):
    `lyoum` (today), `ghodwa` (tomorrow), `lila` / `had lila` (tonight), `m3a <n>` (at N o'clock).
  - Reschedule-hint detection stays **strict** (a concrete time is still required; bare
    `wa9t` / `temps` ignored).
- **All strings centralized** in one module (`src/strings.fr.ts`) — i18n-ready so the native
  speaker can proofread/edit copy in one place, and a second language is just a new file.
- **Command keywords are French** (§9); trigger stays `!catan`. Bot's drafted French copy
  needs a native-speaker proofread pass.

---

## 10. Top Technical Risks (de-risk first, in order)

1. **Baileys native-poll vote decryption — ✅ SOLVED (spiked).** Votes are readable; native
   polls confirmed viable. Recipe in Appendix A. No text-reply fallback needed.
2. **colonist.io `#roomname` link** still working + ≤10-char id — *already tested ✓*.
3. **Baileys ToS / ban risk** on the dedicated number — low at this volume, but monitor.

---

## Appendix A — Poll-vote decryption (solved via spike)

Built and validated in `spike/` on **Baileys 7.0.0-rc13**. Native WhatsApp polls
(multi-answer) send fine and votes are now read correctly. Key findings:

- **Votes arrive via `messages.upsert`** as `m.message.pollUpdateMessage` — *not* via
  `messages.update` (the docs/older examples are stale for v7).
- **You must keep the sent poll message** (its `messageContextInfo.messageSecret` is the
  decryption key) and provide a `getMessage` hook.
- **The library's own auto-decrypt is broken for LID accounts** (bug
  [#2342](https://github.com/WhiskeySockets/Baileys/issues/2342)). The exported
  `decryptPollVote(vote, { pollCreatorJid, pollMsgId, pollEncKey, voterJid })` works, **but**
  it hashes the creator+voter JID *strings* straight into the key + GCM AAD
  (`process-message.js:147-156`), so the JID form must be byte-exact to what WhatsApp used.
- **The winning form is not what the issue says.** #2342 claims creator=LID, voter=PN; the
  spike found the self-vote decrypts with **creator=LID *and* voter=LID** (`@lid` both). The
  correct form may differ per context (self vs. group, 1:1 vs. group).
- **Production approach: brute-force the JID forms.** For each vote, try every plausible
  form (LID / PN / bare, for both creator and voter) and call `decryptPollVote` — GCM's auth
  tag guarantees only the correct combo succeeds (~16 cheap HMAC/AES attempts). This is
  self-correcting across LID/PN/self/group variations and future WhatsApp changes. Then feed
  the decrypted vote into `getAggregateVotesInPollMessage` for the tally. Reference
  implementation: `spike/poll-spike.js`.

---

## 11. Deferred to v2+

- Per-group configurable settings.
- History / attendance / win leaderboard.
- Browser-automation lobby (to preset game options).
- Multiple rooms for > 4 online players.
- Per-person timezone display across zones.

---

## 12. Implementation Stack (build choices)

| Concern | Choice | Notes |
|---|---|---|
| Language | **TypeScript** | Run via `tsx` (no separate build artifact). |
| Runtime | **Node.js 22 LTS** | NOT Bun — Baileys is unreliable on Bun (reconnect loops, ban-detection risk). |
| WhatsApp | **Baileys 7.0.0-rc13** | In-group via a dedicated number; see Appendix A for poll decryption. |
| Database | **better-sqlite3 + raw SQL** | Synchronous, minimal deps, thin typed wrapper; ~4 tables. |
| Scheduler | **DB-persisted jobs + tick loop** | `jobs(fire_at, type, session_id)`; `setInterval` ~30s scans due jobs. Restart-proof. |
| Deployment | **systemd service** | Auto-restart + boot-start; logs to journald. Repo ships the `.service` unit. |
| Testing | **Unit tests on the pure engine** | `node:test` under `tsx`. Tally/quorum, winner+tiebreak, deadline & short-notice math, reschedule reset, time parsing. Baileys verified manually. |
| Time parsing | **chrono-node (`fr` locale)** | + darija keyword layer; 24h display via `Intl`/date-fns `fr`. |
| Localization | **French throughout** | All copy in `src/strings.fr.ts` (i18n-ready, informal "tu"). See §9b. |

**Assumed minor defaults** (flag to change): modular `src/` layout (`whatsapp/`, `commands/`,
`engine/`, `scheduler/`, `db/`); config via a typed constants file + Node `--env-file` for the
few env values; **Biome** for lint/format (single fast tool); pino logging; proper reconnect
with backoff (no naive retry loop).
