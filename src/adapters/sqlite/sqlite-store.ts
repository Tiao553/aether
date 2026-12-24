import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { buildSafeFts5Query } from '../../contracts/sanitizers.js';
import { isExactScopeEqual } from '../../domain/authorization.js';
import {
  isScopeEqual,
  type AdmissionMode,
  type AdmittedContextItem,
  type ContextLayer,
  type WindowState,
} from '../../domain/layers.js';
import { compareCodeUnits } from '../../domain/prefix-stability.js';
import type { CompactionReason } from '../../domain/state-machine.js';
import type { TransformLineage } from '../../ports/output-filter.js';
import {
  ScopeViolationError,
  type ArtifactSearchMatch,
  type CommitAdmissionInput,
  type CommitAdmissionResult,
  type CommitWindowMaintainInput,
  type SearchArtifactsInput,
  type SqlitePragmaSnapshot,
  type SqliteStorePort,
  type StoredArtifact,
  type StoredCheckpoint,
  type StoredFilterEngine,
  type StoredSession,
  type StoredTelemetryEventSeen,
  type StoredWindowState,
} from '../../ports/sqlite-store.js';
import { ADDITIVE_COLUMN_MIGRATIONS, INIT_SCHEMA_SQL } from './schema.js';

export { buildSafeFts5Query };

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

function asNullableString(row: Record<string, unknown>, key: string): string | null {
  const val = row[key];
  if (val === null || val === undefined) return null;
  if (typeof val !== 'string') {
    throw new Error(`Coluna SQLite inválida (esperado string | null): ${key}`);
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

function asFilterEngine(value: string): StoredFilterEngine {
  if (value === 'none' || value === 'snip' || value === 'rtk') {
    return value;
  }
  throw new Error(`Valor inválido para filter_engine no SQLite: ${value}`);
}

function asTransformLineage(value: string): TransformLineage {
  if (value === 'RAW_OFFLOAD' || value === 'D3_TCP_MICRO_FOLD') {
    return value;
  }
  throw new Error(`Valor inválido para transform_lineage no SQLite: ${value}`);
}

function asCompactionReason(value: string | null): CompactionReason | null {
  if (value === null) return null;
  if (value === 'l0_l1_prefix_saturated' || value === 'l3_exhausted_at_safe_boundary') {
    return value;
  }
  throw new Error(`Valor inválido para compaction_reason no SQLite: ${value}`);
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

function asNullableNumber(row: Record<string, unknown>, key: string): number | null {
  const val = row[key];
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'bigint') return Number(val);
  throw new Error(`Coluna SQLite inválida (esperado number | null): ${key}`);
}

function parseDependsOnJson(raw: unknown): readonly string[] | undefined {
  if (typeof raw !== 'string' || raw.length === 0 || raw === '[]') return undefined;
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) return undefined;
  const refs = parsed.filter((item): item is string => typeof item === 'string');
  return refs.length > 0 ? refs : undefined;
}

function ensureAdditiveColumns(db: DatabaseSync): void {
  const tableCols = new Map<string, Set<string>>();
  for (const mig of ADDITIVE_COLUMN_MIGRATIONS) {
    let cols = tableCols.get(mig.table);
    if (!cols) {
      const rows = db.prepare(`PRAGMA table_info(${mig.table});`).all() as Array<{ name: string }>;
      cols = new Set(rows.map((r) => r.name));
      tableCols.set(mig.table, cols);
    }
    if (!cols.has(mig.column)) {
      db.exec(mig.alterSql);
      cols.add(mig.column);
    }
  }
}

function parseContextItemRow(raw: unknown): AdmittedContextItem {
  if (!isRecord(raw)) {
    throw new Error('Linha de context_item inválida retornada pelo SQLite.');
  }
  const contentJson = asString(raw, 'content_json');
  const content = JSON.parse(contentJson) as unknown;
  const dependsOnRefs = parseDependsOnJson(raw['depends_on_json']);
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
    ...(dependsOnRefs !== undefined ? { depends_on_refs: dependsOnRefs } : {}),
    content,
    admitted_revision: asNumber(raw, 'admitted_revision'),
  };
}

function parseWindowStateRow(raw: unknown): StoredWindowState {
  if (!isRecord(raw)) {
    throw new Error('Linha de window_states inválida retornada pelo SQLite.');
  }
  return {
    session_id: asString(raw, 'session_id'),
    cwnd_l3: asNumber(raw, 'cwnd_l3'),
    ssthresh_l3: asNumber(raw, 'ssthresh_l3'),
    stable_turns_under_exit: asNumber(raw, 'stable_turns_under_exit'),
    last_used_tokens: asNumber(raw, 'last_used_tokens'),
    lacuna_ratio: asNumber(raw, 'lacuna_ratio'),
    checkpoint_renew_required: asNumber(raw, 'checkpoint_renew_required') === 1,
    compaction_mode: 'D3',
    compaction_reason: asCompactionReason(asNullableString(raw, 'compaction_reason')),
    available_b: asNullableNumber(raw, 'available_b'),
    updated_at: asString(raw, 'updated_at'),
  };
}

function parseArtifactRow(raw: unknown): StoredArtifact {
  if (!isRecord(raw)) {
    throw new Error('Linha de artifacts inválida retornada pelo SQLite.');
  }
  return {
    artifact_id: asString(raw, 'artifact_id'),
    workspace_id: asString(raw, 'workspace_id'),
    project_id: asString(raw, 'project_id'),
    session_id: asString(raw, 'session_id'),
    sha256: asString(raw, 'sha256'),
    byte_size: asNumber(raw, 'byte_size'),
    raw_tokens: asNumber(raw, 'raw_tokens'),
    filtered_tokens: asNumber(raw, 'filtered_tokens'),
    filter_engine: asFilterEngine(asString(raw, 'filter_engine')),
    transform_lineage: asTransformLineage(asString(raw, 'transform_lineage')),
    cwd: asString(raw, 'cwd'),
    command: asString(raw, 'command'),
    exit_code: asNumber(raw, 'exit_code'),
    restore_uri: asString(raw, 'restore_uri'),
    blob_rel_path: asString(raw, 'blob_rel_path'),
    paths_text: asString(raw, 'paths_text'),
    diagnostics_text: asString(raw, 'diagnostics_text'),
    summary_text: asString(raw, 'summary_text'),
    created_at: asString(raw, 'created_at'),
  };
}

const SELECT_SESSION_SQL = `
  SELECT session_id, workspace_id, project_id, role, revision, window_state, prefix_digest, created_at, updated_at
  FROM sessions
  WHERE session_id = $session_id
`;

const SELECT_ITEMS_SQL = `
  SELECT item_id, session_id, layer, position, ref, producer, origin, source_revision, digest,
         untrusted_data, tokens, mode, depends_on_json, content_json, admitted_revision, created_at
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

const SELECT_WINDOW_STATE_SQL = `
  SELECT session_id, cwnd_l3, ssthresh_l3, stable_turns_under_exit, last_used_tokens,
         lacuna_ratio, checkpoint_renew_required, compaction_mode, compaction_reason, available_b, updated_at
  FROM window_states
  WHERE session_id = $session_id
`;

const UPSERT_WINDOW_STATE_SQL = `
  INSERT INTO window_states (
    session_id, cwnd_l3, ssthresh_l3, stable_turns_under_exit, last_used_tokens,
    lacuna_ratio, checkpoint_renew_required, compaction_mode, compaction_reason, available_b, updated_at
  ) VALUES (
    $session_id, $cwnd_l3, $ssthresh_l3, $stable_turns_under_exit, $last_used_tokens,
    $lacuna_ratio, $checkpoint_renew_required, $compaction_mode, $compaction_reason, $available_b, $updated_at
  )
  ON CONFLICT (session_id) DO UPDATE SET
    cwnd_l3 = excluded.cwnd_l3,
    ssthresh_l3 = excluded.ssthresh_l3,
    stable_turns_under_exit = excluded.stable_turns_under_exit,
    last_used_tokens = excluded.last_used_tokens,
    lacuna_ratio = excluded.lacuna_ratio,
    checkpoint_renew_required = excluded.checkpoint_renew_required,
    compaction_mode = excluded.compaction_mode,
    compaction_reason = excluded.compaction_reason,
    available_b = excluded.available_b,
    updated_at = excluded.updated_at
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
    untrusted_data, tokens, mode, depends_on_json, content_json, admitted_revision, created_at
  ) VALUES (
    $item_id, $session_id, $layer, $position, $ref, $producer, $origin, $source_revision, $digest,
    $untrusted_data, $tokens, $mode, $depends_on_json, $content_json, $admitted_revision, $created_at
  )
`;

const DELETE_ITEM_BY_ID_SQL = `
  DELETE FROM context_items
  WHERE session_id = $session_id
    AND item_id = $item_id
`;

const SELECT_ITEM_ID_BY_REF_SQL = `
  SELECT item_id
  FROM context_items
  WHERE session_id = $session_id
    AND ref = $ref
`;

const DELETE_ITEM_BY_REF_SQL = `
  DELETE FROM context_items
  WHERE session_id = $session_id
    AND ref = $ref
`;

const UPDATE_ITEM_BY_REF_SQL = `
  UPDATE context_items
  SET layer = $layer,
      position = $position,
      producer = $producer,
      origin = $origin,
      source_revision = $source_revision,
      digest = $digest,
      untrusted_data = $untrusted_data,
      tokens = $tokens,
      mode = $mode,
      depends_on_json = $depends_on_json,
      content_json = $content_json,
      admitted_revision = $admitted_revision
  WHERE session_id = $session_id
    AND ref = $ref
`;

const SELECT_MAX_POSITION_SQL = `
  SELECT COALESCE(MAX(position), -1) AS max_pos
  FROM context_items
  WHERE session_id = $session_id
`;

const SHIFT_SESSION_POSITIONS_SQL = `
  UPDATE context_items
  SET position = position + $offset
  WHERE session_id = $session_id
`;

const UPDATE_ITEM_POSITION_SQL = `
  UPDATE context_items
  SET layer = $layer,
      position = $position
  WHERE session_id = $session_id
    AND item_id = $item_id
`;

const UPDATE_L3_ITEM_FOLD_SQL = `
  UPDATE context_items
  SET mode = $mode,
      tokens = $tokens,
      content_json = $content_json
  WHERE session_id = $session_id
    AND item_id = $item_id
    AND layer = 'L3'
`;

const DELETE_L3_ITEM_SQL = `
  DELETE FROM context_items
  WHERE session_id = $session_id
    AND item_id = $item_id
    AND layer = 'L3'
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

const SELECT_ARTIFACT_BY_KEY_SQL = `
  SELECT artifact_id, workspace_id, project_id, session_id, sha256, byte_size,
         raw_tokens, filtered_tokens, filter_engine, transform_lineage, cwd, command,
         exit_code, restore_uri, blob_rel_path, paths_text, diagnostics_text, summary_text, created_at
  FROM artifacts
  WHERE workspace_id = $workspace_id
    AND project_id = $project_id
    AND sha256 = $sha256
    AND filter_engine = $filter_engine
`;

const INSERT_ARTIFACT_SQL = `
  INSERT INTO artifacts (
    artifact_id, workspace_id, project_id, session_id, sha256, byte_size,
    raw_tokens, filtered_tokens, filter_engine, transform_lineage, cwd, command,
    exit_code, restore_uri, blob_rel_path, paths_text, diagnostics_text, summary_text, created_at
  ) VALUES (
    $artifact_id, $workspace_id, $project_id, $session_id, $sha256, $byte_size,
    $raw_tokens, $filtered_tokens, $filter_engine, $transform_lineage, $cwd, $command,
    $exit_code, $restore_uri, $blob_rel_path, $paths_text, $diagnostics_text, $summary_text, $created_at
  )
`;

const SELECT_ARTIFACT_BY_URI_SQL = `
  SELECT artifact_id, workspace_id, project_id, session_id, sha256, byte_size,
         raw_tokens, filtered_tokens, filter_engine, transform_lineage, cwd, command,
         exit_code, restore_uri, blob_rel_path, paths_text, diagnostics_text, summary_text, created_at
  FROM artifacts
  WHERE workspace_id = $workspace_id
    AND project_id = $project_id
    AND restore_uri = $restore_uri
  ORDER BY
    CASE filter_engine WHEN 'none' THEN 0 WHEN 'snip' THEN 1 ELSE 2 END,
    artifact_id ASC
  LIMIT 1
`;

const SELECT_ARTIFACT_BY_URI_ENGINE_SQL = `
  SELECT artifact_id, workspace_id, project_id, session_id, sha256, byte_size,
         raw_tokens, filtered_tokens, filter_engine, transform_lineage, cwd, command,
         exit_code, restore_uri, blob_rel_path, paths_text, diagnostics_text, summary_text, created_at
  FROM artifacts
  WHERE workspace_id = $workspace_id
    AND project_id = $project_id
    AND restore_uri = $restore_uri
    AND filter_engine = $filter_engine
  LIMIT 1
`;

const SEARCH_ARTIFACTS_FTS_SQL = `
  SELECT a.artifact_id, a.restore_uri, a.sha256, a.filter_engine, a.transform_lineage,
         a.cwd, a.command, a.exit_code, bm25(artifacts_fts) AS rank, a.summary_text
  FROM artifacts_fts
  JOIN artifacts a ON a.rowid = artifacts_fts.rowid
  WHERE artifacts_fts MATCH $query
    AND a.workspace_id = $workspace_id
    AND a.project_id = $project_id
  ORDER BY rank ASC, a.artifact_id ASC
  LIMIT $limit
`;

const SEARCH_ARTIFACTS_FTS_SESSION_SQL = `
  SELECT a.artifact_id, a.restore_uri, a.sha256, a.filter_engine, a.transform_lineage,
         a.cwd, a.command, a.exit_code, bm25(artifacts_fts) AS rank, a.summary_text
  FROM artifacts_fts
  JOIN artifacts a ON a.rowid = artifacts_fts.rowid
  WHERE artifacts_fts MATCH $query
    AND a.workspace_id = $workspace_id
    AND a.project_id = $project_id
    AND a.session_id = $session_id
  ORDER BY rank ASC, a.artifact_id ASC
  LIMIT $limit
`;

const INSERT_CHECKPOINT_SQL = `
  INSERT INTO checkpoints (
    checkpoint_id, session_id, workspace_id, project_id, role, revision, window_state,
    prefix_digest, cwnd_l3, ssthresh_l3, lacuna_ratio, authorization_id, task_id,
    task_revision_digest, context_items_digest, completed_side_effects_json,
    snapshot_json, checkpoint_digest, available_b, created_at
  ) VALUES (
    $checkpoint_id, $session_id, $workspace_id, $project_id, $role, $revision, $window_state,
    $prefix_digest, $cwnd_l3, $ssthresh_l3, $lacuna_ratio, $authorization_id, $task_id,
    $task_revision_digest, $context_items_digest, $completed_side_effects_json,
    $snapshot_json, $checkpoint_digest, $available_b, $created_at
  )
`;

const SELECT_CHECKPOINT_BY_ID_SQL = `
  SELECT checkpoint_id, session_id, workspace_id, project_id, role, revision, window_state,
         prefix_digest, cwnd_l3, ssthresh_l3, lacuna_ratio, authorization_id, task_id,
         task_revision_digest, context_items_digest, completed_side_effects_json,
         snapshot_json, checkpoint_digest, available_b, created_at
  FROM checkpoints
  WHERE checkpoint_id = $checkpoint_id
`;

const SELECT_LATEST_CHECKPOINT_BY_SESSION_SQL = `
  SELECT checkpoint_id, session_id, workspace_id, project_id, role, revision, window_state,
         prefix_digest, cwnd_l3, ssthresh_l3, lacuna_ratio, authorization_id, task_id,
         task_revision_digest, context_items_digest, completed_side_effects_json,
         snapshot_json, checkpoint_digest, available_b, created_at
  FROM checkpoints
  WHERE session_id = $session_id
  ORDER BY revision DESC, created_at DESC, checkpoint_id DESC
  LIMIT 1
`;

const SELECT_TELEMETRY_SEEN_SQL = `
  SELECT 1 AS seen
  FROM telemetry_events_seen
  WHERE event_id = $event_id
`;

const SELECT_REFERENCED_BLOB_PATHS_SQL = `
  SELECT DISTINCT blob_rel_path
  FROM artifacts
  ORDER BY blob_rel_path ASC
`;

const INSERT_TELEMETRY_SEEN_SQL = `
  INSERT OR IGNORE INTO telemetry_events_seen (
    event_id, workspace_id, project_id, session_id, event_digest, recorded_at
  ) VALUES (
    $event_id, $workspace_id, $project_id, $session_id, $event_digest, $recorded_at
  )
`;

function parseCheckpointRow(raw: unknown): StoredCheckpoint {
  if (!isRecord(raw)) {
    throw new Error('Linha de checkpoints inválida retornada pelo SQLite.');
  }
  return {
    checkpoint_id: asString(raw, 'checkpoint_id'),
    session_id: asString(raw, 'session_id'),
    scope: {
      workspace_id: asString(raw, 'workspace_id'),
      project_id: asString(raw, 'project_id'),
      role: asString(raw, 'role'),
    },
    revision: asNumber(raw, 'revision'),
    window_state: asWindowState(asString(raw, 'window_state')),
    prefix_digest: asString(raw, 'prefix_digest'),
    cwnd_l3: asNumber(raw, 'cwnd_l3'),
    ssthresh_l3: asNumber(raw, 'ssthresh_l3'),
    lacuna_ratio: asNumber(raw, 'lacuna_ratio'),
    authorization_id: asString(raw, 'authorization_id'),
    task_id: asString(raw, 'task_id'),
    task_revision_digest: asString(raw, 'task_revision_digest'),
    context_items_digest: asString(raw, 'context_items_digest'),
    completed_side_effects_json: asString(raw, 'completed_side_effects_json'),
    snapshot_json: asString(raw, 'snapshot_json'),
    checkpoint_digest: asString(raw, 'checkpoint_digest'),
    available_b: asNullableNumber(raw, 'available_b'),
    created_at: asString(raw, 'created_at'),
  };
}

export interface SqliteStoreOptions {
  readonly lazy?: boolean;
  /** Per-statement busy timeout; `hook run` uses a short one. */
  readonly busyTimeoutMs?: number;
}

export class SqliteStoreAdapter implements SqliteStorePort {
  private readonly dbPath: string;
  private readonly lazy: boolean;
  private readonly busyTimeoutMs: number;
  private db: DatabaseSync | undefined;

  constructor(dbPath: string, options: SqliteStoreOptions = {}) {
    this.dbPath = dbPath;
    this.lazy = options.lazy ?? false;
    this.busyTimeoutMs = options.busyTimeoutMs ?? 5000;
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
      timeout: this.busyTimeoutMs,
      allowUnknownNamedParameters: false,
    });
    try {
      db.exec('PRAGMA journal_mode = WAL;');
      db.exec('PRAGMA synchronous = NORMAL;');
      db.exec(INIT_SCHEMA_SQL);
      ensureAdditiveColumns(db);
    } catch (err: unknown) {
      db.close();
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('ux_context_items_') || msg.includes('UNIQUE constraint failed')) {
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Falha ao aplicar índices únicos defensivos em context_items (duplicatas detectadas em banco legado): ${msg}`,
        );
      }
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
        try {
          db.exec('ROLLBACK');
        } catch {
          // Preserva o erro original de I/O caso ROLLBACK também falhe.
        }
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

  getWindowState(sessionId: string): StoredWindowState | undefined {
    const db = this.ensureOpen(false);
    if (db === undefined) return undefined;
    const stmt = db.prepare(SELECT_WINDOW_STATE_SQL);
    const row = stmt.get({ $session_id: sessionId });
    return row === undefined ? undefined : parseWindowStateRow(row);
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

      const deletedIds = input.deletedItemIds ?? [];
      const updatedItems = input.updatedItems ?? [];
      const repackedPositions = input.repackedPositions ?? [];

      if (deletedIds.length > 0) {
        const deleteById = db.prepare(DELETE_ITEM_BY_ID_SQL);
        for (const itemId of deletedIds) {
          deleteById.run({
            $session_id: input.session_id,
            $item_id: itemId,
          });
        }
      }

      const requiresTwoPhase = updatedItems.length > 0 || repackedPositions.length > 0;
      if (requiresTwoPhase) {
        const maxPosRow = db.prepare(SELECT_MAX_POSITION_SQL).get({ $session_id: input.session_id });
        let maxPos = isRecord(maxPosRow) ? asNumber(maxPosRow, 'max_pos') : -1;
        for (const item of updatedItems) {
          if (item.position > maxPos) maxPos = item.position;
        }
        for (const item of input.newItems) {
          if (item.position > maxPos) maxPos = item.position;
        }
        for (const pos of repackedPositions) {
          if (pos.position > maxPos) maxPos = pos.position;
        }
        // Offset positivo garante ausência de colisões transitórias com ux_context_items_session_layer_pos e CHECK (position >= 0).
        const tempOffset = Math.max(0, maxPos) + 1_000_000;
        db.prepare(SHIFT_SESSION_POSITIONS_SQL).run({
          $session_id: input.session_id,
          $offset: tempOffset,
        });
      }

      const insertItem = db.prepare(INSERT_ITEM_SQL);
      if (updatedItems.length > 0) {
        const selectIdByRef = db.prepare(SELECT_ITEM_ID_BY_REF_SQL);
        const deleteByRef = db.prepare(DELETE_ITEM_BY_REF_SQL);
        const updateByRef = db.prepare(UPDATE_ITEM_BY_REF_SQL);
        for (const item of updatedItems) {
          const dependsOnJson = JSON.stringify(item.depends_on_refs ?? []);
          const existingRow = selectIdByRef.get({
            $session_id: input.session_id,
            $ref: item.ref,
          });
          const existingItemId = isRecord(existingRow) ? asString(existingRow, 'item_id') : undefined;
          if (existingItemId !== undefined && existingItemId === item.item_id) {
            updateByRef.run({
              $session_id: input.session_id,
              $ref: item.ref,
              $layer: item.layer,
              $position: item.position,
              $producer: item.producer,
              $origin: item.origin,
              $source_revision: item.source_revision,
              $digest: item.digest,
              $untrusted_data: item.untrusted_data ? 1 : 0,
              $tokens: item.tokens,
              $mode: item.mode,
              $depends_on_json: dependsOnJson,
              $content_json: JSON.stringify(item.content),
              $admitted_revision: newRevision,
            });
          } else {
            if (existingItemId !== undefined) {
              deleteByRef.run({
                $session_id: input.session_id,
                $ref: item.ref,
              });
            }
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
              $depends_on_json: dependsOnJson,
              $content_json: JSON.stringify(item.content),
              $admitted_revision: newRevision,
              $created_at: input.nowIso,
            });
          }
        }
      }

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
          $depends_on_json: JSON.stringify(item.depends_on_refs ?? []),
          $content_json: JSON.stringify(item.content),
          $admitted_revision: newRevision,
          $created_at: input.nowIso,
        });
      }

      if (repackedPositions.length > 0) {
        const updatePos = db.prepare(UPDATE_ITEM_POSITION_SQL);
        for (const repacked of repackedPositions) {
          updatePos.run({
            $session_id: input.session_id,
            $item_id: repacked.item_id,
            $layer: repacked.layer,
            $position: repacked.position,
          });
        }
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

      if (input.storedWindowState !== undefined) {
        const upsertState = db.prepare(UPSERT_WINDOW_STATE_SQL);
        upsertState.run({
          $session_id: input.session_id,
          $cwnd_l3: input.storedWindowState.cwnd_l3,
          $ssthresh_l3: input.storedWindowState.ssthresh_l3,
          $stable_turns_under_exit: input.storedWindowState.stable_turns_under_exit,
          $last_used_tokens: input.storedWindowState.last_used_tokens,
          $lacuna_ratio: input.storedWindowState.lacuna_ratio,
          $checkpoint_renew_required: input.storedWindowState.checkpoint_renew_required ? 1 : 0,
          $compaction_mode: input.storedWindowState.compaction_mode,
          $compaction_reason: input.storedWindowState.compaction_reason,
          $available_b: input.storedWindowState.available_b ?? null,
          $updated_at: input.nowIso,
        });
      }

      return { kind: 'committed', revision: newRevision };
    });
  }

  commitWindowMaintain(input: CommitWindowMaintainInput): CommitAdmissionResult {
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para window maintain.');
    }
    return this.runInImmediateTx<CommitAdmissionResult>(db, () => {
      const selectStmt = db.prepare(SELECT_SESSION_SQL);
      const rawExisting = selectStmt.get({ $session_id: input.session_id });
      const existing = rawExisting === undefined ? undefined : parseSessionRow(rawExisting);

      if (!existing) {
        return {
          kind: 'conflict',
          currentRevision: 0,
          currentWindowState: 'FLOW_NORMAL',
        };
      }

      if (!isExactScopeEqual(existing.scope, input.scope)) {
        throw new ScopeViolationError('Violação de isolamento de escopo para a sessão solicitada.');
      }

      if (existing.revision !== input.expectedRevision) {
        return {
          kind: 'conflict',
          currentRevision: existing.revision,
          currentWindowState: existing.window_state,
        };
      }

      const newRevision = input.expectedRevision + 1;
      const updateSession = db.prepare(UPDATE_SESSION_CAS_SQL);
      const result = updateSession.run({
        $session_id: input.session_id,
        $expected_revision: input.expectedRevision,
        $new_revision: newRevision,
        $window_state: input.windowState,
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

      const upsertState = db.prepare(UPSERT_WINDOW_STATE_SQL);
      upsertState.run({
        $session_id: input.session_id,
        $cwnd_l3: input.storedWindowState.cwnd_l3,
        $ssthresh_l3: input.storedWindowState.ssthresh_l3,
        $stable_turns_under_exit: input.storedWindowState.stable_turns_under_exit,
        $last_used_tokens: input.storedWindowState.last_used_tokens,
        $lacuna_ratio: input.storedWindowState.lacuna_ratio,
        $checkpoint_renew_required: input.storedWindowState.checkpoint_renew_required ? 1 : 0,
        $compaction_mode: input.storedWindowState.compaction_mode,
        $compaction_reason: input.storedWindowState.compaction_reason,
        $available_b: input.storedWindowState.available_b ?? null,
        $updated_at: input.nowIso,
      });

      const foldStmt = db.prepare(UPDATE_L3_ITEM_FOLD_SQL);
      for (const folded of input.foldedL3Items) {
        foldStmt.run({
          $session_id: input.session_id,
          $item_id: folded.item_id,
          $mode: folded.mode,
          $tokens: folded.tokens,
          $content_json: JSON.stringify(folded.content),
        });
      }

      const deleteStmt = db.prepare(DELETE_L3_ITEM_SQL);
      for (const itemId of input.evictedL3ItemIds) {
        deleteStmt.run({
          $session_id: input.session_id,
          $item_id: itemId,
        });
      }

      if (input.artifactRecords && input.artifactRecords.length > 0) {
        const selectArt = db.prepare(SELECT_ARTIFACT_BY_KEY_SQL);
        const insertArt = db.prepare(INSERT_ARTIFACT_SQL);
        for (const artifact of input.artifactRecords) {
          const existingArt = selectArt.get({
            $workspace_id: artifact.workspace_id,
            $project_id: artifact.project_id,
            $sha256: artifact.sha256,
            $filter_engine: artifact.filter_engine,
          });
          if (existingArt === undefined) {
            insertArt.run({
              $artifact_id: artifact.artifact_id,
              $workspace_id: artifact.workspace_id,
              $project_id: artifact.project_id,
              $session_id: artifact.session_id,
              $sha256: artifact.sha256,
              $byte_size: artifact.byte_size,
              $raw_tokens: artifact.raw_tokens,
              $filtered_tokens: artifact.filtered_tokens,
              $filter_engine: artifact.filter_engine,
              $transform_lineage: artifact.transform_lineage,
              $cwd: artifact.cwd,
              $command: artifact.command,
              $exit_code: artifact.exit_code,
              $restore_uri: artifact.restore_uri,
              $blob_rel_path: artifact.blob_rel_path,
              $paths_text: artifact.paths_text,
              $diagnostics_text: artifact.diagnostics_text,
              $summary_text: artifact.summary_text,
              $created_at: artifact.created_at,
            });
          }
        }
      }

      const insertProjection = db.prepare(INSERT_PROJECTION_SQL);
      insertProjection.run({
        $projection_id: `proj-${randomUUID()}`,
        $session_id: input.session_id,
        $request_id: input.request_id,
        $revision: newRevision,
        $status: input.projection.status,
        $window_state: input.windowState,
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

  upsertArtifact(
    artifact: StoredArtifact,
  ): { readonly artifact: StoredArtifact; readonly deduplicated: boolean } {
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para persistir artifact.');
    }
    return this.runInImmediateTx(db, () => {
      const existingRow = db.prepare(SELECT_ARTIFACT_BY_KEY_SQL).get({
        $workspace_id: artifact.workspace_id,
        $project_id: artifact.project_id,
        $sha256: artifact.sha256,
        $filter_engine: artifact.filter_engine,
      });
      if (existingRow !== undefined) {
        return { artifact: parseArtifactRow(existingRow), deduplicated: true };
      }

      db.prepare(INSERT_ARTIFACT_SQL).run({
        $artifact_id: artifact.artifact_id,
        $workspace_id: artifact.workspace_id,
        $project_id: artifact.project_id,
        $session_id: artifact.session_id,
        $sha256: artifact.sha256,
        $byte_size: artifact.byte_size,
        $raw_tokens: artifact.raw_tokens,
        $filtered_tokens: artifact.filtered_tokens,
        $filter_engine: artifact.filter_engine,
        $transform_lineage: artifact.transform_lineage,
        $cwd: artifact.cwd,
        $command: artifact.command,
        $exit_code: artifact.exit_code,
        $restore_uri: artifact.restore_uri,
        $blob_rel_path: artifact.blob_rel_path,
        $paths_text: artifact.paths_text,
        $diagnostics_text: artifact.diagnostics_text,
        $summary_text: artifact.summary_text,
        $created_at: artifact.created_at,
      });

      return { artifact, deduplicated: false };
    });
  }

  getArtifactByUri(
    workspaceId: string,
    projectId: string,
    restoreUri: string,
    filterEngine?: StoredFilterEngine,
  ): StoredArtifact | undefined {
    const db = this.ensureOpen(false);
    if (db === undefined) return undefined;
    const row =
      filterEngine !== undefined
        ? db.prepare(SELECT_ARTIFACT_BY_URI_ENGINE_SQL).get({
            $workspace_id: workspaceId,
            $project_id: projectId,
            $restore_uri: restoreUri,
            $filter_engine: filterEngine,
          })
        : db.prepare(SELECT_ARTIFACT_BY_URI_SQL).get({
            $workspace_id: workspaceId,
            $project_id: projectId,
            $restore_uri: restoreUri,
          });
    return row === undefined ? undefined : parseArtifactRow(row);
  }

  searchArtifactsFts(input: SearchArtifactsInput): readonly ArtifactSearchMatch[] {
    const safeQuery = buildSafeFts5Query(input.query);
    const db = this.ensureOpen(false);
    if (db === undefined) return [];
    const limit = Math.max(1, Math.min(200, Math.floor(input.limit ?? 50)));
    const rows =
      input.session_id !== undefined
        ? db.prepare(SEARCH_ARTIFACTS_FTS_SESSION_SQL).all({
            $query: safeQuery,
            $workspace_id: input.workspace_id,
            $project_id: input.project_id,
            $session_id: input.session_id,
            $limit: limit,
          })
        : db.prepare(SEARCH_ARTIFACTS_FTS_SQL).all({
            $query: safeQuery,
            $workspace_id: input.workspace_id,
            $project_id: input.project_id,
            $limit: limit,
          });

    return rows.map((raw) => {
      if (!isRecord(raw)) {
        throw new Error('Linha inválida retornada por artifacts_fts.');
      }
      return {
        artifact_id: asString(raw, 'artifact_id'),
        artifact_uri: asString(raw, 'restore_uri'),
        sha256: asString(raw, 'sha256'),
        filter_engine: asFilterEngine(asString(raw, 'filter_engine')),
        transform_lineage: asTransformLineage(asString(raw, 'transform_lineage')),
        cwd: asString(raw, 'cwd'),
        command: asString(raw, 'command'),
        exit_code: asNumber(raw, 'exit_code'),
        rank: asNumber(raw, 'rank'),
        summary_text: asString(raw, 'summary_text'),
      };
    });
  }

  listReferencedBlobPaths(): readonly string[] {
    const db = this.ensureOpen(false);
    if (db === undefined) return [];
    const rows = db.prepare(SELECT_REFERENCED_BLOB_PATHS_SQL).all();
    const paths: string[] = [];
    for (const raw of rows) {
      if (isRecord(raw) && typeof raw['blob_rel_path'] === 'string') {
        paths.push(raw['blob_rel_path']);
      }
    }
    paths.sort(compareCodeUnits);
    return paths;
  }

  saveCheckpoint(checkpoint: StoredCheckpoint): void {
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para salvar checkpoint.');
    }
    this.runInImmediateTx(db, () => {
      db.prepare(INSERT_CHECKPOINT_SQL).run({
        $checkpoint_id: checkpoint.checkpoint_id,
        $session_id: checkpoint.session_id,
        $workspace_id: checkpoint.scope.workspace_id,
        $project_id: checkpoint.scope.project_id,
        $role: checkpoint.scope.role,
        $revision: checkpoint.revision,
        $window_state: checkpoint.window_state,
        $prefix_digest: checkpoint.prefix_digest,
        $cwnd_l3: checkpoint.cwnd_l3,
        $ssthresh_l3: checkpoint.ssthresh_l3,
        $lacuna_ratio: checkpoint.lacuna_ratio,
        $authorization_id: checkpoint.authorization_id,
        $task_id: checkpoint.task_id,
        $task_revision_digest: checkpoint.task_revision_digest,
        $context_items_digest: checkpoint.context_items_digest,
        $completed_side_effects_json: checkpoint.completed_side_effects_json,
        $snapshot_json: checkpoint.snapshot_json,
        $checkpoint_digest: checkpoint.checkpoint_digest,
        $available_b: checkpoint.available_b ?? null,
        $created_at: checkpoint.created_at,
      });
    });
  }

  getCheckpoint(checkpointId: string): StoredCheckpoint | undefined {
    const db = this.ensureOpen(false);
    if (db === undefined) return undefined;
    const row = db.prepare(SELECT_CHECKPOINT_BY_ID_SQL).get({ $checkpoint_id: checkpointId });
    return row === undefined ? undefined : parseCheckpointRow(row);
  }

  getLatestCheckpointForSession(sessionId: string): StoredCheckpoint | undefined {
    const db = this.ensureOpen(false);
    if (db === undefined) return undefined;
    const row = db.prepare(SELECT_LATEST_CHECKPOINT_BY_SESSION_SQL).get({ $session_id: sessionId });
    return row === undefined ? undefined : parseCheckpointRow(row);
  }

  hasTelemetryEvent(eventId: string): boolean {
    const db = this.ensureOpen(false);
    if (db === undefined) return false;
    const row = db.prepare(SELECT_TELEMETRY_SEEN_SQL).get({ $event_id: eventId });
    return row !== undefined;
  }

  recordTelemetryEvent(entry: StoredTelemetryEventSeen): boolean {
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para deduplicação de telemetria.');
    }
    return this.runInImmediateTx(db, () => {
      const result = db.prepare(INSERT_TELEMETRY_SEEN_SQL).run({
        $event_id: entry.event_id,
        $workspace_id: entry.workspace_id,
        $project_id: entry.project_id,
        $session_id: entry.session_id,
        $event_digest: entry.event_digest,
        $recorded_at: entry.recorded_at,
      });
      return Number(result.changes) === 1;
    });
  }

  recordTelemetryEventsBatch(entries: readonly StoredTelemetryEventSeen[]): number {
    if (entries.length === 0) return 0;
    const db = this.ensureOpen(true);
    if (db === undefined) {
      throw new Error('Falha ao inicializar conexão SQLite para lote de deduplicação de telemetria.');
    }
    return this.runInImmediateTx(db, () => {
      const stmt = db.prepare(INSERT_TELEMETRY_SEEN_SQL);
      let inserted = 0;
      for (const entry of entries) {
        const result = stmt.run({
          $event_id: entry.event_id,
          $workspace_id: entry.workspace_id,
          $project_id: entry.project_id,
          $session_id: entry.session_id,
          $event_digest: entry.event_digest,
          $recorded_at: entry.recorded_at,
        });
        inserted += Number(result.changes);
      }
      return inserted;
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
