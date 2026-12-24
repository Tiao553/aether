import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { ScopeRef } from '../../domain/layers.js';
import type { HookSessionPatch, HookSessionState, HookStatePort } from '../../ports/hook-state.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS hook_events (dedup_key TEXT PRIMARY KEY, session_id TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('claimed','done')), claimed_at INTEGER NOT NULL) STRICT;
CREATE TABLE IF NOT EXISTS hook_sessions (session_id TEXT PRIMARY KEY, lease_owner TEXT, lease_expires_at INTEGER,
  providers_digest TEXT, reinject_pending INTEGER NOT NULL DEFAULT 0, compaction_marker TEXT, pending_note TEXT) STRICT;
CREATE TABLE IF NOT EXISTS hook_injections (session_id TEXT NOT NULL, ref TEXT NOT NULL, digest TEXT NOT NULL,
  PRIMARY KEY (session_id, ref)) STRICT;
`;

const MAX_PENDING_NOTES = 5;

export class SqliteHookStateStore implements HookStatePort {
  private readonly db: DatabaseSync;

  constructor(dbPath: string, busyTimeoutMs: number) {
    mkdirSync(dirname(dbPath), { recursive: true });
    this.db = new DatabaseSync(dbPath, { timeout: busyTimeoutMs, defensive: true });
    try {
      this.db.exec('PRAGMA journal_mode = WAL;');
      this.db.exec('PRAGMA synchronous = NORMAL;');
      this.db.exec(SCHEMA);
    } catch (err: unknown) {
      this.db.close();
      throw err;
    }
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err: unknown) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw err;
    }
  }

  claim(
    key: string,
    sessionId: string,
    nowMs: number,
    windowMs: number | null,
    staleMs: number,
  ): 'claimed' | 'duplicate' {
    return this.tx(() => {
      const row = this.db.prepare('SELECT state, claimed_at FROM hook_events WHERE dedup_key = ?').get(key) as
        | { state: string; claimed_at: number }
        | undefined;
      if (row) {
        const age = nowMs - Number(row.claimed_at);
        const duplicate =
          row.state === 'done' ? windowMs === null || age < windowMs : age < staleMs;
        if (duplicate) return 'duplicate';
      }
      this.db
        .prepare(
          `INSERT INTO hook_events (dedup_key, session_id, state, claimed_at) VALUES (?, ?, 'claimed', ?)
           ON CONFLICT (dedup_key) DO UPDATE SET state = 'claimed', claimed_at = excluded.claimed_at`,
        )
        .run(key, sessionId, nowMs);
      return 'claimed';
    });
  }

  complete(key: string): void {
    this.db.prepare("UPDATE hook_events SET state = 'done' WHERE dedup_key = ?").run(key);
  }

  release(key: string): void {
    this.db.prepare("DELETE FROM hook_events WHERE dedup_key = ? AND state = 'claimed'").run(key);
  }

  prune(beforeMs: number): void {
    this.db.prepare('DELETE FROM hook_events WHERE claimed_at < ?').run(beforeMs);
  }

  private ensureSession(sessionId: string): void {
    this.db.prepare('INSERT OR IGNORE INTO hook_sessions (session_id) VALUES (?)').run(sessionId);
  }

  acquireLease(sessionId: string, owner: string, ttlMs: number, nowMs: number): boolean {
    return this.tx(() => {
      this.ensureSession(sessionId);
      const result = this.db
        .prepare(
          `UPDATE hook_sessions SET lease_owner = ?, lease_expires_at = ?
           WHERE session_id = ? AND (lease_owner IS NULL OR lease_owner = ? OR lease_expires_at <= ?)`,
        )
        .run(owner, nowMs + ttlMs, sessionId, owner, nowMs);
      return Number(result.changes) === 1;
    });
  }

  releaseLease(sessionId: string, owner: string): void {
    this.db
      .prepare(
        'UPDATE hook_sessions SET lease_owner = NULL, lease_expires_at = NULL WHERE session_id = ? AND lease_owner = ?',
      )
      .run(sessionId, owner);
  }

  getSession(sessionId: string): HookSessionState {
    const row = this.db
      .prepare(
        'SELECT providers_digest, reinject_pending, compaction_marker, pending_note FROM hook_sessions WHERE session_id = ?',
      )
      .get(sessionId) as Record<string, string | number | null> | undefined;
    return {
      providersDigest: (row?.['providers_digest'] as string | null | undefined) ?? null,
      reinjectPending: Number(row?.['reinject_pending'] ?? 0) === 1,
      compactionMarker: (row?.['compaction_marker'] as string | null | undefined) ?? null,
      pendingNote: (row?.['pending_note'] as string | null | undefined) ?? null,
    };
  }

  updateSession(sessionId: string, patch: HookSessionPatch): void {
    this.ensureSession(sessionId);
    const set = (column: string, value: string | number | null): void => {
      this.db.prepare(`UPDATE hook_sessions SET ${column} = ? WHERE session_id = ?`).run(value, sessionId);
    };
    if (patch.providersDigest !== undefined) set('providers_digest', patch.providersDigest);
    if (patch.reinjectPending !== undefined) set('reinject_pending', patch.reinjectPending ? 1 : 0);
    if (patch.compactionMarker !== undefined) set('compaction_marker', patch.compactionMarker);
  }

  appendNote(sessionId: string, note: string): void {
    this.tx(() => {
      const current = this.getSession(sessionId).pendingNote;
      const lines = [...(current?.split('\n') ?? []), note.replace(/[\r\n]+/g, ' ')];
      this.ensureSession(sessionId);
      this.db
        .prepare('UPDATE hook_sessions SET pending_note = ? WHERE session_id = ?')
        .run(lines.slice(-MAX_PENDING_NOTES).join('\n'), sessionId);
    });
  }

  consumeNote(sessionId: string, consumed: string): void {
    this.tx(() => {
      const current = this.getSession(sessionId).pendingNote;
      if (current === null) return;
      const gone = new Set(consumed.split('\n'));
      const rest = current.split('\n').filter((line) => !gone.has(line));
      this.db
        .prepare('UPDATE hook_sessions SET pending_note = ? WHERE session_id = ?')
        .run(rest.length > 0 ? rest.join('\n') : null, sessionId);
    });
  }

  getInjected(sessionId: string): ReadonlyMap<string, string> {
    const rows = this.db
      .prepare('SELECT ref, digest FROM hook_injections WHERE session_id = ?')
      .all(sessionId) as unknown as { ref: string; digest: string }[];
    return new Map(rows.map((r) => [r.ref, r.digest]));
  }

  setInjected(
    sessionId: string,
    upserts: readonly (readonly [string, string])[],
    removedRefs: readonly string[],
  ): void {
    this.tx(() => {
      const put = this.db.prepare(
        `INSERT INTO hook_injections (session_id, ref, digest) VALUES (?, ?, ?)
         ON CONFLICT (session_id, ref) DO UPDATE SET digest = excluded.digest`,
      );
      for (const [ref, digest] of upserts) put.run(sessionId, ref, digest);
      const del = this.db.prepare('DELETE FROM hook_injections WHERE session_id = ? AND ref = ?');
      for (const ref of removedRefs) del.run(sessionId, ref);
    });
  }

  clearInjected(sessionId: string): void {
    this.db.prepare('DELETE FROM hook_injections WHERE session_id = ?').run(sessionId);
  }

  latestCheckpointId(scope: ScopeRef): string | null {
    const exists = this.db
      .prepare("SELECT 1 AS n FROM sqlite_master WHERE type = 'table' AND name = 'checkpoints'")
      .get();
    if (!exists) return null;
    const row = this.db
      .prepare(
        `SELECT checkpoint_id FROM checkpoints WHERE workspace_id = ? AND project_id = ? AND role = ?
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get(scope.workspace_id, scope.project_id, scope.role) as { checkpoint_id: string } | undefined;
    return row?.checkpoint_id ?? null;
  }

  close(): void {
    this.db.close();
  }
}
