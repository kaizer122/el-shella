// SQLite persistence: better-sqlite3 + raw SQL (SPEC §12).
// All state is keyed by group JID — multi-group ready (SPEC §8).

import Database from 'better-sqlite3'

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  group_jid        TEXT NOT NULL,
  mode             TEXT NOT NULL CHECK (mode IN ('rally','poll')),
  game_type        TEXT NOT NULL CHECK (game_type IN ('local','online')),
  status           TEXT NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open','locked','closed','cancelled')),
  game_at          INTEGER,
  venue            TEXT,
  lobby_id         TEXT,
  message_id       TEXT,
  tally_message_id TEXT,
  poll_enc_key     BLOB,
  poll_options     TEXT,
  creator_jid      TEXT NOT NULL,
  reschedule_count INTEGER NOT NULL DEFAULT 0,
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_group_status ON sessions (group_jid, status);
CREATE INDEX IF NOT EXISTS idx_sessions_message ON sessions (message_id);

CREATE TABLE IF NOT EXISTS votes (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  voter_jid  TEXT NOT NULL,
  vote       TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (session_id, voter_jid)
);

CREATE TABLE IF NOT EXISTS jobs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  type       TEXT NOT NULL CHECK (type IN ('deadline','nudge','pregame')),
  fire_at    INTEGER NOT NULL,
  done       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_jobs_due ON jobs (done, fire_at);

CREATE TABLE IF NOT EXISTS user_tz (
  user_jid TEXT PRIMARY KEY,
  tz       TEXT NOT NULL
);
`

export function openDb(path: string): Database.Database {
  const db = new Database(path)
  db.pragma('journal_mode = WAL')
  db.pragma('foreign_keys = ON')
  db.exec(SCHEMA)
  return db
}

export type SessionMode = 'rally' | 'poll'
export type GameType = 'local' | 'online'
export type SessionStatus = 'open' | 'locked' | 'closed' | 'cancelled'
export type JobType = 'deadline' | 'nudge' | 'pregame'

export interface SessionRow {
  id: number
  groupJid: string
  mode: SessionMode
  gameType: GameType
  status: SessionStatus
  gameAt: number | null
  venue: string | null
  lobbyId: string | null
  messageId: string | null
  tallyMessageId: string | null
  pollEncKey: Buffer | null
  pollOptions: string | null
  creatorJid: string
  rescheduleCount: number
  createdAt: number
}

export interface VoteRow {
  sessionId: number
  voter: string
  vote: string
  updatedAt: number
}

export interface JobRow {
  id: number
  sessionId: number
  type: JobType
  fireAt: number
}

export interface NewSession {
  groupJid: string
  mode: SessionMode
  gameType: GameType
  gameAt: number | null
  venue: string | null
  creatorJid: string
  createdAt: number
}

interface SessionPatch {
  status?: SessionStatus
  /** A locked poll rescheduled via !catan changer becomes a rally. */
  mode?: SessionMode
  gameAt?: number | null
  venue?: string | null
  lobbyId?: string | null
  messageId?: string | null
  tallyMessageId?: string | null
  pollEncKey?: Buffer | null
  pollOptions?: string | null
  rescheduleCount?: number
}

const PATCH_COLUMNS: Record<keyof SessionPatch, string> = {
  status: 'status',
  mode: 'mode',
  gameAt: 'game_at',
  venue: 'venue',
  lobbyId: 'lobby_id',
  messageId: 'message_id',
  tallyMessageId: 'tally_message_id',
  pollEncKey: 'poll_enc_key',
  pollOptions: 'poll_options',
  rescheduleCount: 'reschedule_count',
}

const toSession = (r: any): SessionRow | undefined =>
  r === undefined
    ? undefined
    : {
        id: r.id,
        groupJid: r.group_jid,
        mode: r.mode,
        gameType: r.game_type,
        status: r.status,
        gameAt: r.game_at,
        venue: r.venue,
        lobbyId: r.lobby_id,
        messageId: r.message_id,
        tallyMessageId: r.tally_message_id,
        pollEncKey: r.poll_enc_key,
        pollOptions: r.poll_options,
        creatorJid: r.creator_jid,
        rescheduleCount: r.reschedule_count,
        createdAt: r.created_at,
      }

export class Store {
  constructor(private db: Database.Database) {}

  // ── sessions ───────────────────────────────────────────────────────────

  createSession(s: NewSession): SessionRow {
    const info = this.db
      .prepare(
        `INSERT INTO sessions (group_jid, mode, game_type, game_at, venue, creator_jid, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(s.groupJid, s.mode, s.gameType, s.gameAt, s.venue, s.creatorJid, s.createdAt)
    const row = this.getSession(Number(info.lastInsertRowid))
    if (!row) throw new Error('session insert failed')
    return row
  }

  getSession(id: number): SessionRow | undefined {
    return toSession(this.db.prepare('SELECT * FROM sessions WHERE id = ?').get(id))
  }

  /** The single in-progress (open) session of a group, if any (SPEC §7). */
  activeSession(groupJid: string): SessionRow | undefined {
    return toSession(
      this.db
        .prepare(`SELECT * FROM sessions WHERE group_jid = ? AND status = 'open'`)
        .get(groupJid),
    )
  }

  /** The next locked (confirmed, not yet played) game of a group. */
  upcomingLockedSession(groupJid: string, now: number): SessionRow | undefined {
    return toSession(
      this.db
        .prepare(
          `SELECT * FROM sessions
           WHERE group_jid = ? AND status = 'locked' AND game_at > ?
           ORDER BY game_at LIMIT 1`,
        )
        .get(groupJid, now),
    )
  }

  /** All open polls, every group — restart catch-up sweep (quorum re-check). */
  openPollSessions(): SessionRow[] {
    return this.db
      .prepare(`SELECT * FROM sessions WHERE status = 'open' AND mode = 'poll' ORDER BY id`)
      .all()
      .map((r) => toSession(r) as SessionRow)
  }

  sessionByMessageId(messageId: string): SessionRow | undefined {
    return toSession(this.db.prepare('SELECT * FROM sessions WHERE message_id = ?').get(messageId))
  }

  /** Resolve a reaction target: main announcement OR the fallback tally message. */
  sessionByAnyMessageId(messageId: string): SessionRow | undefined {
    return toSession(
      this.db
        .prepare('SELECT * FROM sessions WHERE message_id = ? OR tally_message_id = ?')
        .get(messageId, messageId),
    )
  }

  updateSession(id: number, patch: SessionPatch): void {
    const keys = Object.keys(patch) as (keyof SessionPatch)[]
    if (keys.length === 0) return
    const sets = keys.map((k) => `${PATCH_COLUMNS[k]} = ?`).join(', ')
    this.db
      .prepare(`UPDATE sessions SET ${sets} WHERE id = ?`)
      .run(...keys.map((k) => patch[k] ?? null), id)
  }

  // ── votes ──────────────────────────────────────────────────────────────

  setVote(sessionId: number, voter: string, vote: string, now: number): void {
    this.db
      .prepare(
        `INSERT INTO votes (session_id, voter_jid, vote, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT (session_id, voter_jid) DO UPDATE SET vote = excluded.vote, updated_at = excluded.updated_at`,
      )
      .run(sessionId, voter, vote, now)
  }

  /** @returns true if a vote actually existed and was removed. */
  deleteVote(sessionId: number, voter: string): boolean {
    const info = this.db
      .prepare('DELETE FROM votes WHERE session_id = ? AND voter_jid = ?')
      .run(sessionId, voter)
    return info.changes > 0
  }

  clearVotes(sessionId: number): void {
    this.db.prepare('DELETE FROM votes WHERE session_id = ?').run(sessionId)
  }

  votes(sessionId: number): VoteRow[] {
    return this.db
      .prepare('SELECT * FROM votes WHERE session_id = ? ORDER BY updated_at, voter_jid')
      .all(sessionId)
      .map((r: any) => ({
        sessionId: r.session_id,
        voter: r.voter_jid,
        vote: r.vote,
        updatedAt: r.updated_at,
      }))
  }

  // ── jobs (restart-proof scheduler queue, SPEC §12) ─────────────────────

  addJob(sessionId: number, type: JobType, fireAt: number): void {
    this.db
      .prepare('INSERT INTO jobs (session_id, type, fire_at) VALUES (?, ?, ?)')
      .run(sessionId, type, fireAt)
  }

  dueJobs(now: number): JobRow[] {
    return this.db
      .prepare('SELECT * FROM jobs WHERE done = 0 AND fire_at <= ? ORDER BY fire_at, id')
      .all(now)
      .map((r: any) => ({ id: r.id, sessionId: r.session_id, type: r.type, fireAt: r.fire_at }))
  }

  completeJob(id: number): void {
    this.db.prepare('UPDATE jobs SET done = 1 WHERE id = ?').run(id)
  }

  cancelJobs(sessionId: number, types?: JobType[]): void {
    if (types && types.length > 0) {
      const marks = types.map(() => '?').join(', ')
      this.db
        .prepare(`UPDATE jobs SET done = 1 WHERE session_id = ? AND type IN (${marks})`)
        .run(sessionId, ...types)
    } else {
      this.db.prepare('UPDATE jobs SET done = 1 WHERE session_id = ?').run(sessionId)
    }
  }

  // ── user timezones (SPEC §1) ───────────────────────────────────────────

  getUserTz(userJid: string): string | undefined {
    const row = this.db.prepare('SELECT tz FROM user_tz WHERE user_jid = ?').get(userJid) as
      | { tz: string }
      | undefined
    return row?.tz
  }

  setUserTz(userJid: string, tz: string): void {
    this.db
      .prepare(
        `INSERT INTO user_tz (user_jid, tz) VALUES (?, ?)
         ON CONFLICT (user_jid) DO UPDATE SET tz = excluded.tz`,
      )
      .run(userJid, tz)
  }
}
