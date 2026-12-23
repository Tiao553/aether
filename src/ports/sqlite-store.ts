import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import type {
  AdmissionMode,
  AdmittedContextItem,
  ContextLayer,
  OmissionRecord,
  ProjectionStatus,
  ScopeRef,
  WindowState,
} from '../domain/layers.js';
import type { CompactionReason } from '../domain/state-machine.js';
import type { TransformLineage } from './output-filter.js';

export const MAX_FTS5_QUERY_CHARS = 1024;
export const MAX_FTS5_QUERY_TERMS = 32;

export function buildSafeFts5Query(rawQuery: string): string {
  if (rawQuery.length > MAX_FTS5_QUERY_CHARS) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Consulta FTS5 excede o limite de ${MAX_FTS5_QUERY_CHARS} caracteres.`,
    );
  }
  const cleaned = rawQuery.replace(/\0/g, ' ').trim();
  const tokens = cleaned
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Consulta FTS5 vazia após sanitização.',
    );
  }
  if (tokens.length > MAX_FTS5_QUERY_TERMS) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Consulta FTS5 excede o limite de ${MAX_FTS5_QUERY_TERMS} termos.`,
    );
  }
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' AND ');
}

export type StoredFilterEngine = 'none' | 'snip' | 'rtk';

export interface StoredSession {
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly prefix_digest: string;
  readonly created_at: string;
  readonly updated_at: string;
}

export interface StoredWindowState {
  readonly session_id: string;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly stable_turns_under_exit: number;
  readonly last_used_tokens: number;
  readonly lacuna_ratio: number;
  readonly checkpoint_renew_required: boolean;
  readonly compaction_mode: 'D3';
  readonly compaction_reason: CompactionReason | null;
  readonly available_b?: number | null;
  readonly updated_at: string;
}

export interface StoredArtifact {
  readonly artifact_id: string;
  readonly workspace_id: string;
  readonly project_id: string;
  readonly session_id: string;
  readonly sha256: string;
  readonly byte_size: number;
  readonly raw_tokens: number;
  readonly filtered_tokens: number;
  readonly filter_engine: StoredFilterEngine;
  readonly transform_lineage: TransformLineage;
  readonly cwd: string;
  readonly command: string;
  readonly exit_code: number;
  readonly restore_uri: string;
  readonly blob_rel_path: string;
  readonly paths_text: string;
  readonly diagnostics_text: string;
  readonly summary_text: string;
  readonly created_at: string;
}

export interface ArtifactSearchMatch {
  readonly artifact_id: string;
  readonly artifact_uri: string;
  readonly sha256: string;
  readonly filter_engine: StoredFilterEngine;
  readonly transform_lineage: TransformLineage;
  readonly cwd: string;
  readonly command: string;
  readonly exit_code: number;
  readonly rank: number;
  readonly summary_text: string;
}

export interface SearchArtifactsInput {
  readonly workspace_id: string;
  readonly project_id: string;
  readonly session_id?: string | undefined;
  readonly query: string;
  readonly limit?: number | undefined;
}

export interface FoldedL3Update {
  readonly item_id: string;
  readonly tokens: number;
  readonly mode: 'micro_folded_handle';
  readonly content: unknown;
}

export interface CommitWindowMaintainInput {
  readonly session_id: string;
  readonly request_id: string;
  readonly scope: ScopeRef;
  readonly expectedRevision: number;
  readonly windowState: WindowState;
  readonly storedWindowState: Omit<StoredWindowState, 'updated_at'>;
  readonly foldedL3Items: readonly FoldedL3Update[];
  readonly evictedL3ItemIds: readonly string[];
  readonly artifactRecords?: readonly StoredArtifact[] | undefined;
  readonly prefixDigest: string;
  readonly projection: ContextProjectionPayload;
  readonly nowIso: string;
}

export interface ContextProjectionBudget {
  readonly available_b: number;
  readonly used_tokens: number;
  readonly lacuna_free_tokens: number;
  readonly cache_prefix_intact: boolean;
}

export interface ContextProjectionItem {
  readonly item_id: string;
  readonly layer: ContextLayer;
  readonly ref: string;
  readonly tokens: number;
  readonly mode: AdmissionMode;
}

export interface ContextProjectionPayload {
  readonly schema: 'aether.ContextProjection/v1';
  readonly request_id: string;
  readonly status: ProjectionStatus;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly budget: ContextProjectionBudget;
  readonly admitted_items: readonly ContextProjectionItem[];
  readonly omissions: readonly OmissionRecord[];
}

export interface StoredCheckpoint {
  readonly checkpoint_id: string;
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly prefix_digest: string;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly lacuna_ratio: number;
  readonly authorization_id: string;
  readonly task_id: string;
  readonly task_revision_digest: string;
  readonly context_items_digest: string;
  readonly completed_side_effects_json: string;
  readonly snapshot_json: string;
  readonly checkpoint_digest: string;
  readonly available_b?: number | null;
  readonly created_at: string;
}

export interface StoredTelemetryEventSeen {
  readonly event_id: string;
  readonly workspace_id: string;
  readonly project_id: string;
  readonly session_id: string;
  readonly event_digest: string;
  readonly recorded_at: string;
}

export interface RepackedPosition {
  readonly item_id: string;
  readonly layer: ContextLayer;
  readonly position: number;
}

export interface CommitAdmissionInput {
  readonly session_id: string;
  readonly request_id: string;
  readonly scope: ScopeRef;
  readonly expectedRevision: number;
  readonly newItems: readonly AdmittedContextItem[];
  readonly deletedItemIds?: readonly string[];
  readonly updatedItems?: readonly AdmittedContextItem[];
  readonly repackedPositions?: readonly RepackedPosition[];
  readonly prefixDigest: string;
  readonly projection: ContextProjectionPayload;
  readonly storedWindowState?: Omit<StoredWindowState, 'updated_at'> | undefined;
  readonly nowIso: string;
}

export type CommitAdmissionResult =
  | { readonly kind: 'committed'; readonly revision: number }
  | {
      readonly kind: 'conflict';
      readonly currentRevision: number;
      readonly currentWindowState: WindowState;
    };

export class ScopeViolationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ScopeViolationError';
  }
}

export interface SqlitePragmaSnapshot {
  readonly journalMode: string;
  readonly foreignKeys: number;
}

export interface SqliteStorePort {
  getSession(sessionId: string): StoredSession | undefined;
  getSessionItems(sessionId: string): readonly AdmittedContextItem[];
  getWindowState?(sessionId: string): StoredWindowState | undefined;
  commitAdmission(input: CommitAdmissionInput): CommitAdmissionResult;
  commitWindowMaintain?(input: CommitWindowMaintainInput): CommitAdmissionResult;
  upsertArtifact?(artifact: StoredArtifact): { readonly artifact: StoredArtifact; readonly deduplicated: boolean };
  getArtifactByUri?(
    workspaceId: string,
    projectId: string,
    restoreUri: string,
    filterEngine?: StoredFilterEngine,
  ): StoredArtifact | undefined;
  searchArtifactsFts?(input: SearchArtifactsInput): readonly ArtifactSearchMatch[];
  saveCheckpoint?(checkpoint: StoredCheckpoint): void;
  getCheckpoint?(checkpointId: string): StoredCheckpoint | undefined;
  getLatestCheckpointForSession?(sessionId: string): StoredCheckpoint | undefined;
  hasTelemetryEvent?(eventId: string): boolean;
  recordTelemetryEvent?(entry: StoredTelemetryEventSeen): boolean;
  inspectPragmas(): SqlitePragmaSnapshot;
  close(): void;
}
