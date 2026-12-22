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
  content_json TEXT NOT NULL,
  admitted_revision INTEGER NOT NULL CHECK (admitted_revision >= 1),
  created_at TEXT NOT NULL,
  PRIMARY KEY (session_id, item_id),
  FOREIGN KEY (session_id) REFERENCES sessions (session_id)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_context_items_session_order
  ON context_items (session_id, layer, position);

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
`;
