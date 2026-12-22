import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  isScopeEqual,
  type AdmissionMode,
  type AdmittedContextItem,
  type ContextLayer,
  type WindowState,
} from '../../domain/layers.js';
import {
  ScopeViolationError,
  type CommitAdmissionInput,
  type CommitAdmissionResult,
  type SqlitePragmaSnapshot,
  type SqliteStorePort,
  type StoredSession,
} from '../../ports/sqlite-store.js';
import { INIT_SCHEMA_SQL } from './schema.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asString(row: Record<string, unknown>, key: string): string {
  const val = row[key];
  if (typeof val !== 'string') {
    throw new Error(`Coluna SQLite inválida (esperado string): ${key}`);
  }
  return val;
}

function asNumber(row: Record<string, unknown>, key: string): number {
  const val = row[key];
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'bigint') return Number(val);
  throw new Error(`Coluna SQLite inválida (esperado number): ${key}`);
}

function asLayer(value: string): ContextLayer {
  if (value === 'L0' || value === 'L1' || value === 'L2' || value === 'L3') {
    return value;
  }
  throw new Error(`Valor inválido para layer no SQLite: ${value}`);
}

function asWindowState(value: string): WindowState {
  if (
    value === 'FLOW_NORMAL' ||
    value === 'MICRO_PRESSURE' ||
    value === 'COMPACTION' ||
    value === 'CRITICAL'
  ) {
    return value;
  }
  throw new Error(`Valor inválido para window_state no SQLite: ${value}`);
}

function asAdmissionMode(value: string): AdmissionMode {
  if (value === 'full' || value === 'micro_folded_handle' || value === 'summary_ref') {
    return value;
  }
  throw new Error(`Valor inválido para mode no SQLite: ${value}`);
}

function parseSessionRow(raw: unknown): StoredSession {
  if (!isRecord(raw)) {
    throw new Error('Linha de sessão inválida retornada pelo SQLite.');
  }
  return {
    session_id: asString(raw, 'session_id'),
    scope: {
      workspace_id: asString(raw, 'workspace_id'),
      project_id: asString(raw, 'project_id'),
      role: asString(raw, 'role'),
    },
    revision: asNumber(raw, 'revision'),
    window_state: asWindowState(asString(raw, 'window_state')),
    prefix_digest: asString(raw, 'prefix_digest'),
    created_at: asString(raw, 'created_at'),
    updated_at: asString(raw, 'updated_at'),
  };
}

function parseContextItemRow(raw: unknown): AdmittedContextItem {
  if (!isRecord(raw)) {
    throw new Error('Linha de context_item inválida retornada pelo SQLite.');
  }
  const contentJson = asString(raw, 'content_json');
  const content = JSON.parse(contentJson) as unknown;
  return {
    item_id: asString(raw, 'item_id'),
    layer: asLayer(asString(raw, 'layer')),
    position: asNumber(raw, 'position'),
    ref: asString(raw, 'ref'),
    producer: asString(raw, 'producer'),
    origin: asString(raw, 'origin'),
    source_revision: asString(raw, 'source_revision'),
    digest: asString(raw, 'digest'),
    untrusted_data: asNumber(raw, 'untrusted_data') === 1,
    tokens: asNumber(raw, 'tokens'),
    mode: asAdmissionMode(asString(raw, 'mode')),
    content,
    admitted_revision: asNumber(raw, 'admitted_revision'),
  };
}

const SELECT_SESSION_SQL = `
  SELECT session_id, workspace_id, project_id, role, revision, window_state, prefix_digest, created_at, updated_at
  FROM sessions
  WHERE session_id = $session_id
`;

const SELECT_ITEMS_SQL = `
  SELECT item_id, session_id, layer, position, ref, producer, origin, source_revision, digest,
         untrusted_data, tokens, mode, content_json, admitted_revision, created_at
  FROM context_items
  WHERE session_id = $session_id
  ORDER BY
    CASE layer
      WHEN 'L0' THEN 0
      WHEN 'L1' THEN 1
      WHEN 'L2' THEN 2
      ELSE 3
    END,
    position ASC
`;

const INSERT_SESSION_SQL = `
  INSERT INTO sessions (
    session_id, workspace_id, project_id, role, revision, window_state, prefix_digest, created_at, updated_at
  ) VALUES (
    $session_id, $workspace_id, $project_id, $role, $revision, $window_state, $prefix_digest, $created_at, $updated_at
  )
`;

const UPDATE_SESSION_CAS_SQL = `
  UPDATE sessions
  SET revision = $new_revision,
      window_state = $window_state,
      prefix_digest = $prefix_digest,
      updated_at = $updated_at
  WHERE session_id = $session_id
    AND revision = $expected_revision
`;

const INSERT_ITEM_SQL = `
  INSERT INTO context_items (
    item_id, session_id, layer, position, ref, producer, origin, source_revision, digest,
    untrusted_data, tokens, mode, content_json, admitted_revision, created_at
  ) VALUES (
    $item_id, $session_id, $layer, $position, $ref, $producer, $origin, $source_revision, $digest,
    $untrusted_data, $tokens, $mode, $content_json, $admitted_revision, $created_at
  )
`;

const INSERT_PROJECTION_SQL = `
  INSERT INTO projections (
    projection_id, session_id, request_id, revision, status, window_state,
    available_b, used_tokens, lacuna_free_tokens, cache_prefix_intact,
    prefix_digest, payload_json, created_at
  ) VALUES (
    $projection_id, $session_id, $request_id, $revision, $status, $window_state,
    $available_b, $used_tokens, $lacuna_free_tokens, $cache_prefix_intact,
    $prefix_digest, $payload_json, $created_at
  )
`;

export interface SqliteStoreOptions {
  readonly lazy?: boolean;
}

export class SqliteStoreAdapter implements SqliteStorePort {
  private readonly dbPath: string;
  private readonly lazy: boolean;
  private db: DatabaseSync | undefined;

  constructor(dbPath: string, options: SqliteStoreOptions = {}) {
    this.dbPath = dbPath;
    this.lazy = options.lazy ?? false;
    if (!this.lazy) {
      this.ensureOpen(true);
    }
  }

  private ensureOpen(createIfMissing: boolean): DatabaseSync | undefined {
    if (this.db !== undefined) {
      return this.db;
    }
    if (this.dbPath !== ':memory:' && !createIfMissing && !existsSync(this.dbPath)) {
      return undefined;
    }
    if (this.dbPath !== ':memory:') {
      mkdirSync(dirname(this.dbPath), { recursive: true });
    }
    const db = new DatabaseSync(this.dbPath, {
      enableForeignKeyConstraints: true,
      defensive: true,
      timeout: 5000,
      allowUnknownNamedParameters: false,
    });
    try {
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA synchronous = NORMAL;');
      db.exec(INIT_SCHEMA_SQL);
    } catch (err: unknown) {
      db.close();
      throw err;
    }
    this.db = db;
    return db;
  }

  private runInImmediateTx<T>(db: DatabaseSync, fn: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err: unknown) {
      if (db.isTransaction) {
        db.exec('ROLLBACK');
      }
      throw err;
    }
  }

  getSession(sessionId: string): StoredSession | undefined {
    const db = this.ensureOpen(false);
    if (db === undefined) return undefined;
    const stmt = db.prepare(SELECT_SESSION_SQL);
    const row = stmt.get({ $session_id: sessionId });
    return row === undefined ? undefined : parseSessionRow(row);
  }

  getSessionItems(sessionId: string): readonly AdmittedContextItem[] {
    const db = this.ensureOpen(false);
    if (db === undefined) return [];
    const stmt = db.prepare(SELECT_ITEMS_SQL);
    const rows = stmt.all({ $session_id: sessionId });
    return rows.map((row) => parseContextItemRow(row));
  }

  commitAdmission(input: CommitAdmissionInput): CommitAdmissionResult {
    // Nota Node v24.19.0: StatementSync.prototype.close não existe; encerramento apenas via db.close().
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para commit.');
    }
    return this.runInImmediateTx<CommitAdmissionResult>(db, () => {
      const selectStmt = db.prepare(SELECT_SESSION_SQL);
      const rawExisting = selectStmt.get({ $session_id: input.session_id });
      const existing = rawExisting === undefined ? undefined : parseSessionRow(rawExisting);

      if (existing && !isScopeEqual(existing.scope, input.scope)) {
        throw new ScopeViolationError('Violação de isolamento de escopo para a sessão solicitada.');
      }

      if (!existing && input.expectedRevision !== 0) {
        return {
          kind: 'conflict',
          currentRevision: 0,
          currentWindowState: 'FLOW_NORMAL',
        };
      }

      if (existing && existing.revision !== input.expectedRevision) {
        return {
          kind: 'conflict',
          currentRevision: existing.revision,
          currentWindowState: existing.window_state,
        };
      }

      const newRevision = input.expectedRevision + 1;

      if (!existing) {
        const insertSession = db.prepare(INSERT_SESSION_SQL);
        insertSession.run({
          $session_id: input.session_id,
          $workspace_id: input.scope.workspace_id,
          $project_id: input.scope.project_id,
          $role: input.scope.role,
          $revision: newRevision,
          $window_state: input.projection.window_state,
          $prefix_digest: input.prefixDigest,
          $created_at: input.nowIso,
          $updated_at: input.nowIso,
        });
      } else {
        const updateSession = db.prepare(UPDATE_SESSION_CAS_SQL);
        const result = updateSession.run({
          $session_id: input.session_id,
          $expected_revision: input.expectedRevision,
          $new_revision: newRevision,
          $window_state: input.projection.window_state,
          $prefix_digest: input.prefixDigest,
          $updated_at: input.nowIso,
        });
        if (Number(result.changes) !== 1) {
          return {
            kind: 'conflict',
            currentRevision: existing.revision,
            currentWindowState: existing.window_state,
          };
        }
      }

      const insertItem = db.prepare(INSERT_ITEM_SQL);
      for (const item of input.newItems) {
        insertItem.run({
          $item_id: item.item_id,
          $session_id: input.session_id,
          $layer: item.layer,
          $position: item.position,
          $ref: item.ref,
          $producer: item.producer,
          $origin: item.origin,
          $source_revision: item.source_revision,
          $digest: item.digest,
          $untrusted_data: item.untrusted_data ? 1 : 0,
          $tokens: item.tokens,
          $mode: item.mode,
          $content_json: JSON.stringify(item.content),
          $admitted_revision: newRevision,
          $created_at: input.nowIso,
        });
      }

      const insertProjection = db.prepare(INSERT_PROJECTION_SQL);
      insertProjection.run({
        $projection_id: `proj-${randomUUID()}`,
        $session_id: input.session_id,
        $request_id: input.request_id,
        $revision: newRevision,
        $status: input.projection.status,
        $window_state: input.projection.window_state,
        $available_b: input.projection.budget.available_b,
        $used_tokens: input.projection.budget.used_tokens,
        $lacuna_free_tokens: input.projection.budget.lacuna_free_tokens,
        $cache_prefix_intact: input.projection.budget.cache_prefix_intact ? 1 : 0,
        $prefix_digest: input.prefixDigest,
        $payload_json: JSON.stringify(input.projection),
        $created_at: input.nowIso,
      });

      return { kind: 'committed', revision: newRevision };
    });
  }

  inspectPragmas(): SqlitePragmaSnapshot {
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para inspeção de PRAGMAs.');
    }
    const jmRow = db.prepare('PRAGMA journal_mode;').get();
    const fkRow = db.prepare('PRAGMA foreign_keys;').get();
    const journalMode = isRecord(jmRow) ? String(jmRow['journal_mode'] ?? '') : '';
    const foreignKeys = isRecord(fkRow) ? asNumber(fkRow, 'foreign_keys') : 0;
    return { journalMode, foreignKeys };
  }

  close(): void {
    if (this.db !== undefined) {
      this.db.close();
      this.db = undefined;
    }
  }
}
