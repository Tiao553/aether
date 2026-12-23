import type { ContextLayer } from '../domain/layers.js';

export type MaterializedDriftCause =
  | 'l0_l1_revision_update'
  | 'dynamic_system_instructions'
  | 'tool_schema_changed'
  | 'message_reordered'
  | 'model_switched'
  | 'host_compaction_drift'
  | 'prefix_renewed_material_change'
  | 'tool_pair_integrity_violation';

export type MaterializedMessageRole = 'system' | 'user' | 'assistant' | 'tool';

export interface MaterializedMessageDescriptor {
  readonly role: MaterializedMessageRole;
  readonly content_digest: string;
  readonly layer?: ContextLayer | 'system' | 'tail' | undefined;
  readonly ref?: string | undefined;
  readonly source_revision?: string | undefined;
  readonly tool_use_id?: string | undefined;
  readonly tool_kind?: 'tool_use' | 'tool_result' | undefined;
  readonly untrusted_data: boolean;
}

export interface ProviderCacheEffectiveness {
  readonly cache_read: 'UNKNOWN';
  readonly cache_write: 'UNKNOWN';
}

export interface MaterializedContextPayload {
  readonly schema: 'aether.MaterializedContext/v1';
  readonly materialization_id: string;
  readonly session_id: string;
  readonly request_id: string;
  readonly projection_revision: number;
  readonly model_id: string;
  readonly system_instructions_digest: string;
  readonly tool_schemas_digest: string;
  readonly message_order_digest: string;
  readonly internal_prefix_digest: string;
  readonly materialized_prefix_digest: string;
  readonly tail_messages_digest?: string | undefined;
  readonly full_payload_digest: string;
  readonly internal_prefix_intact: boolean;
  readonly materialized_prefix_intact: boolean;
  readonly prefix_renewal_reason?: string | null | undefined;
  readonly drift_causes: readonly MaterializedDriftCause[];
  readonly provider_cache_effectiveness: ProviderCacheEffectiveness;
  readonly messages: readonly MaterializedMessageDescriptor[];
  readonly simulated: boolean;
}

export interface MaterializeMessageInput {
  readonly role: MaterializedMessageRole;
  readonly content: unknown;
  readonly layer?: ContextLayer | 'system' | 'tail' | undefined;
  readonly ref?: string | undefined;
  readonly source_revision?: string | undefined;
  readonly tool_use_id?: string | undefined;
  readonly tool_kind?: 'tool_use' | 'tool_result' | undefined;
  readonly untrusted_data: boolean;
}

export interface MaterializeRequest {
  readonly materializationId: string;
  readonly sessionId: string;
  readonly requestId: string;
  readonly projectionRevision: number;
  readonly modelId: string;
  readonly systemInstructions: string;
  readonly toolSchemas: readonly Record<string, unknown>[];
  readonly internalPrefixDigest: string;
  readonly internalPrefixIntact: boolean;
  readonly prefixRenewalReason?: string | null | undefined;
  readonly hostCompacted?: boolean | undefined;
  readonly messages: readonly MaterializeMessageInput[];
  readonly previous?: MaterializedContextPayload | undefined;
}

export interface ContextMaterializer {
  readonly materializerId: string;
  materialize(request: MaterializeRequest): MaterializedContextPayload;
}
