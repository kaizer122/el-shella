# El-Shella — Build Handover

**For the agent picking this up:** the design phase is **complete and validated**. Your job is
to build v1. Read this top-to-bottom, then read `SPEC.md` (the source of truth). Don't re-litigate
decisions — they were made deliberately with the user over a long interview. Build, verify, and
keep the user in the loop at the de-risk checkpoints below.

---

## What you're building

A WhatsApp bot that helps a Tunisian friend group ("El-Shella") schedule Catan games — in-person
("local", default) and online (`enligne`, posts a colonist.io lobby link). Two modes: **rally**
(propose one time, ✅/❌ react) and **sondage** (multi-slot native poll, tap to vote). It rallies
players to a quorum of 4, locks the game, and fires reminders. **All UI is in French.**

Full details: **`SPEC.md`**. Key sections — §3 modes, §5 timing, §6 reschedule, §9 commands,
§9b localization, §12 tech stack, **Appendix A (poll decryption — read this carefully)**.

---

## Current state of the repo

- **`SPEC.md`** — complete spec. Source of truth.
- **`spike/`** — a **working, proven** throwaway spike that sends a native WhatsApp poll and
  **reads back decrypted votes**. `spike/poll-spike.js` is your reference implementation for the
  single hardest part of this project. It runs; it works. Do not lose it.
- **Memory** (loaded each session): `el-shella-project`, `baileys-poll-vote-decrypt`.
- No real bot code yet. You start the scaffold fresh, **outside `spike/`**.

---

## Hard-won context (the stuff that will bite you if you skip it)

1. **Poll-vote decryption is solved but fragile — reuse the spike's exact approach.**
   - Votes arrive on **`messages.upsert`** as `m.message.pollUpdateMessage` (NOT `messages.update`).
   - You must **keep every sent poll message** (its `messageContextInfo.messageSecret` is the
     decryption key) and provide a `getMessage` hook.
   - Baileys' built-in poll decryption is **broken for LID accounts** (bug #2342). The exported
     `decryptPollVote(...)` hashes the creator+voter JID **strings** into the key + GCM AAD, so the
     JID form must be byte-exact. The winning form is **not** what the GitHub issue says.
   - **Solution (proven): brute-force the JID forms** — for each vote, try every plausible form
     (LID / PN / bare, for both creator and voter); GCM's auth tag means only the correct combo
     decrypts. ~16 cheap attempts. **Keep this brute-force in production** — it self-corrects
     across self/group and future WhatsApp changes. See `spike/poll-spike.js` + SPEC Appendix A.

2. **Reactions (the rally vote mechanism) are NOT yet tested.** This is the one unproven piece.
   **Spike it before building the rally engine on top of it** — same discipline that saved polls.
   Confirm ✅/❌ reactions on a bot-sent message are received and attributable to a user.

3. **De-risk before you build.** The single most valuable thing we did was spike the poll
   decryption *before* building — it nearly killed the native-poll UX, and we found a fix in 20
   minutes instead of after writing the whole engine. Apply this to any uncertain dependency.

4. **French + native-speaker proofread.** You'll draft French copy in `src/strings.fr.ts`, but the
   user is the native speaker. The **darija** vocabulary (`lyoum`, `ghodwa`, `m3a <n>`, …) is a
   *starter set* — flag it for the user to correct. Don't guess darija confidently.

5. **colonist.io lobby:** room link is `https://colonist.io/#<id>` with **`<id>` ≤ 10 chars**
   (user-tested). No API; first clicker opens the room.

6. **Runtime is Node 22, NOT Bun.** Baileys is unreliable on Bun (the user wanted Bun; we tested
   and rejected it). Don't switch runtimes.

---

## Environment & constraints (need the user for these)

- **Testing requires the user's phone.** There's no separate bot number — Baileys links to the
  user's **own** WhatsApp as a companion device (QR scan). So every live test (connection,
  reactions, polls, a real rally) needs the user to scan a QR and/or tap in a WhatsApp chat.
  You cannot complete live testing autonomously.
- **Account uses LID** (privacy IDs), which is exactly why poll decryption was hard — keep that
  in mind for anything identity-related.
- **Deploy target:** Oracle Cloud Always-Free ARM VM, run under **systemd**. Ship a `.service`
  unit + short deploy notes; the user deploys.
- **ToS/ban risk:** unofficial library on a personal-ish account. Keep volume low; don't add
  aggressive retry loops (a naive reconnect loop already caused a 405 ban-ish lockout once).

---

## Locked tech stack (SPEC §12)

TypeScript · **Node 22 LTS** (run via `tsx`) · Baileys 7.0.0-rc13 · **better-sqlite3 + raw SQL** ·
**DB-persisted jobs + ~30s tick loop** scheduler (restart-proof) · **systemd** · **`node:test`**
unit tests on the pure engine · chrono-node `fr` + darija layer · Biome lint/format · pino logs ·
reconnect **with backoff** (no naive loops).

---

## Build plan (in order; pause where noted)

1. **Skeleton + infra** — `package.json`, `tsconfig`, Biome, `src/` modular layout
   (`whatsapp/`, `commands/`, `engine/`, `scheduler/`, `db/`, `strings.fr.ts`), systemd unit,
   `--env-file` config.
2. **DB layer** — SQLite schema + typed wrapper. Tables (keyed by group ID): `sessions`
   (rally/poll, time, type local|online, status), `participants`/`votes`, `scheduled_games`,
   `jobs` (fire_at, type, session_id), `user_tz`.
3. **WhatsApp connection** — Baileys with **backoff reconnect**, auth persistence, message store +
   `getMessage`, and the **poll-decrypt module ported from the spike**.
   → **PAUSE: have the user do a live connection check.**
4. **Reaction read-test** — small spike to confirm ✅/❌ reads cleanly and is attributable.
   → **PAUSE: confirm with the user before building the rally engine.**
5. **Command parser** — French `!catan` grammar (§9): `enligne`, `sondage`, `changer`,
   `annuler`, `fuseau`, `aide`; local = default; chrono-node `fr` + darija + digit time parsing.
6. **Rally engine** end-to-end — propose → react → tally → quorum (4, no max) → lock →
   venue/lobby → scheduler-driven reminders (deadline = game−1h, stalled-nudge −30min from
   deadline, pre-game −10min, short-notice <75min collapse).
7. **Poll engine** — native poll send, brute-force vote decrypt, winner (most votes; tie-break =
   earliest slot meeting quorum), defaults (today + weekdays skip weekends × 19h00/19h30/20h00).
8. **Reschedule** (strict concrete-time detection from non-joiners → offer → `changer` → reset
   votes → 3×→suggest sondage) + **concurrency** (new replaces in-progress; scheduled games safe).
9. **Engine unit tests** alongside (tally, quorum, winner+tiebreak, deadline & short-notice math,
   reschedule reset, time parsing).

**Defaults that are hardcoded in v1** (not per-group yet): quorum 4, times 19h/19h30/20h, skip
weekends. State is multi-group (keyed by group ID); settings are global constants for now.

---

## What "done for v1" looks like

A French-speaking bot, live in the group, where someone types `!catan ce soir 20h`, friends react
✅, it locks at 4, and fires the reminder 10 min before — and `!catan enligne sondage` posts a
tappable poll whose votes the bot reads correctly. Deployed on the Oracle VM under systemd.

Deferred to v2+ (don't build now): per-group settings, stats/leaderboard, browser-automation
lobby, multi-room for >4 online, per-person timezone display. (SPEC §11.)
