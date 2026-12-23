export const INIT_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS sessions (
  session_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  role TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  window_state TEXT NOT NULL CHECK (window_state IN ('FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION', 'CRITICAL')),
  prefix_digest TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_sessions_scope
  ON sessions (workspace_id, project_id);

CREATE TABLE IF NOT EXISTS context_items (
  item_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  layer TEXT NOT NULL CHECK (layer IN ('L0', 'L1', 'L2', 'L3')),
  position INTEGER NOT NULL CHECK (position >= 0),
  ref TEXT NOT NULL,
  producer TEXT NOT NULL,
  origin TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  digest TEXT NOT NULL,
  untrusted_data INTEGER NOT NULL CHECK (untrusted_data IN (0, 1)),
  tokens INTEGER NOT NULL CHECK (tokens >= 0),
  mode TEXT NOT NULL CHECK (mode IN ('full', 'micro_folded_handle', 'summary_ref')),
  depends_on_json TEXT NOT NULL DEFAULT '[]',
  content_json TEXT NOT NULL,
  admitted_revision INTEGER NOT NULL CHECK (admitted_revision >= 1),
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, item_id),
  FOREIGN KEY (session_id) REFERENCES sessions (session_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_context_items_session_order
  ON context_items (session_id, layer, position);

-- BL-R1-06: índices únicos defensivos em context_items (compatíveis com PK (session_id, item_id) do R1)
CREATE UNIQUE INDEX IF NOT EXISTS ux_context_items_session_layer_pos
  ON context_items (session_id, layer, position);

CREATE UNIQUE INDEX IF NOT EXISTS ux_context_items_session_ref
  ON context_items (session_id, ref);

CREATE TABLE IF NOT EXISTS projections (
  projection_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  request_id TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  status TEXT NOT NULL CHECK (status IN ('ok', 'blocked', 'conflict')),
  window_state TEXT NOT NULL CHECK (window_state IN ('FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION', 'CRITICAL')),
  available_b INTEGER NOT NULL CHECK (available_b >= 0),
  used_tokens INTEGER NOT NULL CHECK (used_tokens >= 0),
  lacuna_free_tokens INTEGER NOT NULL CHECK (lacuna_free_tokens >= 0),
  cache_prefix_intact INTEGER NOT NULL CHECK (cache_prefix_intact IN (0, 1)),
  prefix_digest TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions (session_id),
  UNIQUE (session_id, revision)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_projections_request
  ON projections (request_id);

-- Round 2: estado dinâmico do controlador TCP/AIMD + Lacuna (isolado para não alterar tabela sessions R1)
CREATE TABLE IF NOT EXISTS window_states (
  session_id TEXT PRIMARY KEY,
  cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
  ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
  stable_turns_under_exit INTEGER NOT NULL CHECK (stable_turns_under_exit >= 0),
  last_used_tokens INTEGER NOT NULL CHECK (last_used_tokens >= 0),
  lacuna_ratio REAL NOT NULL CHECK (lacuna_ratio >= 0.05 AND lacuna_ratio <= 0.8),
  checkpoint_renew_required INTEGER NOT NULL CHECK (checkpoint_renew_required IN (0, 1)),
  compaction_mode TEXT NOT NULL CHECK (compaction_mode IN ('D3')),
  compaction_reason TEXT,
  available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0),
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions (session_id)
) STRICT;

-- Round 2: registro de artifacts imutáveis e linhagem de transformação (AE-05)
CREATE TABLE IF NOT EXISTS artifacts (
  artifact_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  raw_tokens INTEGER NOT NULL CHECK (raw_tokens >= 0),
  filtered_tokens INTEGER NOT NULL CHECK (filtered_tokens >= 0),
  filter_engine TEXT NOT NULL CHECK (filter_engine IN ('none', 'snip', 'rtk')),
  transform_lineage TEXT NOT NULL CHECK (transform_lineage IN ('RAW_OFFLOAD', 'D3_TCP_MICRO_FOLD')),
  cwd TEXT NOT NULL,
  command TEXT NOT NULL,
  exit_code INTEGER NOT NULL,
  restore_uri TEXT NOT NULL,
  blob_rel_path TEXT NOT NULL,
  paths_text TEXT NOT NULL,
  diagnostics_text TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, project_id, sha256, filter_engine)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_artifacts_scope_session
  ON artifacts (workspace_id, project_id, session_id);

CREATE INDEX IF NOT EXISTS idx_artifacts_restore_uri
  ON artifacts (workspace_id, project_id, restore_uri);

-- Índice FTS5 de conteúdo externo (zero duplicação de texto; busca sempre filtrada por escopo)
CREATE VIRTUAL TABLE IF NOT EXISTS artifacts_fts USING fts5(
  artifact_id UNINDEXED,
  workspace_id UNINDEXED,
  project_id UNINDEXED,
  session_id UNINDEXED,
  command,
  cwd,
  paths_text,
  diagnostics_text,
  summary_text,
  content = 'artifacts',
  content_rowid = 'rowid',
  tokenize = "unicode61 remove_diacritics 0 tokenchars '_./-'"
);

CREATE TRIGGER IF NOT EXISTS artifacts_ai AFTER INSERT ON artifacts BEGIN
  INSERT INTO artifacts_fts (
    rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    new.rowid, new.artifact_id, new.workspace_id, new.project_id, new.session_id,
    new.command, new.cwd, new.paths_text, new.diagnostics_text, new.summary_text
  );
END;

CREATE TRIGGER IF NOT EXISTS artifacts_ad AFTER DELETE ON artifacts BEGIN
  INSERT INTO artifacts_fts (
    artifacts_fts, rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    'delete', old.rowid, old.artifact_id, old.workspace_id, old.project_id, old.session_id,
    old.command, old.cwd, old.paths_text, old.diagnostics_text, old.summary_text
  );
END;

CREATE TRIGGER IF NOT EXISTS artifacts_au AFTER UPDATE ON artifacts BEGIN
  INSERT INTO artifacts_fts (
    artifacts_fts, rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    'delete', old.rowid, old.artifact_id, old.workspace_id, old.project_id, old.session_id,
    old.command, old.cwd, old.paths_text, old.diagnostics_text, old.summary_text
  );
  INSERT INTO artifacts_fts (
    rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    new.rowid, new.artifact_id, new.workspace_id, new.project_id, new.session_id,
    new.command, new.cwd, new.paths_text, new.diagnostics_text, new.summary_text
  );
END;

-- Round 4: snapshots determinísticos de continuidade de sessão (AE-07)
CREATE TABLE IF NOT EXISTS checkpoints (
  checkpoint_id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  role TEXT NOT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  window_state TEXT NOT NULL CHECK (window_state IN ('FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION', 'CRITICAL')),
  prefix_digest TEXT NOT NULL CHECK (length(prefix_digest) = 71),
  cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
  ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
  lacuna_ratio REAL NOT NULL CHECK (lacuna_ratio >= 0.05 AND lacuna_ratio <= 0.8),
  authorization_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  task_revision_digest TEXT NOT NULL CHECK (length(task_revision_digest) = 71),
  context_items_digest TEXT NOT NULL CHECK (length(context_items_digest) = 71),
  completed_side_effects_json TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  checkpoint_digest TEXT NOT NULL CHECK (length(checkpoint_digest) = 71),
  available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0),
  created_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions (session_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_checkpoints_scope_session_rev
  ON checkpoints (workspace_id, project_id, session_id, revision DESC);

-- Round 4: deduplicação idempotente durável de eventos aether.MetricEvent/v1 (AE-08)
CREATE TABLE IF NOT EXISTS telemetry_events_seen (
  event_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  event_digest TEXT NOT NULL CHECK (length(event_digest) = 71),
  recorded_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_telemetry_seen_scope_session
  ON telemetry_events_seen (workspace_id, project_id, session_id);
`;

export interface AdditiveColumnMigration {
  readonly table: 'window_states' | 'checkpoints' | 'context_items';
  readonly column: string;
  readonly alterSql: string;
}

export const ADDITIVE_COLUMN_MIGRATIONS: readonly AdditiveColumnMigration[] = [
  {
    table: 'window_states',
    column: 'available_b',
    alterSql:
      'ALTER TABLE window_states ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);',
  },
  {
    table: 'checkpoints',
    column: 'available_b',
    alterSql:
      'ALTER TABLE checkpoints ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);',
  },
  {
    table: 'context_items',
    column: 'depends_on_json',
    alterSql: "ALTER TABLE context_items ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]';",
  },
];
