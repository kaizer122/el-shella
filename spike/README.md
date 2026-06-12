# Poll-vote spike

Proves the one fragile dependency for El-Shella: **can Baileys send a multi-answer
WhatsApp poll and read the votes back decrypted?** Everything else in the spec is
low-risk; this is the gate.

## Run it

> Needs a phone for the bot's WhatsApp account (use a spare number / second device —
> not your main account, given the ToS/ban caveat). Node 18+.

```bash
cd spike
npm install
npm start
```

1. A QR code prints in the terminal → open WhatsApp on the bot phone →
   **Linked Devices → Link a Device** → scan it. (Auth is saved to `./auth/`,
   so you only scan once.)
2. Add that bot account to a **test group** with a friend or two (or just message
   the bot from your own phone).
3. In that chat, send: `!polltest`
4. The bot posts a poll. Everyone taps one or more options.
5. Watch the terminal — you should see a **live tally with real voter numbers**:

```
🗳️  Live tally:
   Tonight 7:00      1  [212345…]
   Tonight 7:30      2  [212345…, 219876…]
   Tonight 8:00      0  [—]
   Tomorrow 8:00     1  [219876…]
```

## How to read the result

- **Names/numbers show up correctly** → 🟢 the native-poll approach works. Build the
  real bot with native polls (spec §3).
- **`⚠️ original poll isn't in store` / empty or garbled tallies** → 🔴 decryption is
  flaky in this version. Fall back to numbered text-reply voting (spec §10) — the rest
  of the design is unchanged.

## Notes

- `./auth/` holds the session. Delete it to force a fresh QR / log out.
- This is throwaway code — it lives in `spike/` and won't be part of the real bot.
