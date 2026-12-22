import type {
  AdmissionMode,
  AdmittedContextItem,
  ContextLayer,
  OmissionRecord,
  ProjectionStatus,
  ScopeRef,
  WindowState,
} from '../domain/layers.js';

export interface StoredSession {
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly prefix_digest: string;
  readonly created_at: string;
  readonly updated_at: string;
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

export interface CommitAdmissionInput {
  readonly session_id: string;
  readonly request_id: string;
  readonly scope: ScopeRef;
  readonly expectedRevision: number;
  readonly newItems: readonly AdmittedContextItem[];
  readonly prefixDigest: string;
  readonly projection: ContextProjectionPayload;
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
  commitAdmission(input: CommitAdmissionInput): CommitAdmissionResult;
  inspectPragmas(): SqlitePragmaSnapshot;
  close(): void;
}
