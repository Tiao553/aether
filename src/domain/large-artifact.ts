import { compareCodeUnits } from './prefix-stability.js';
import type { ProportionalBudgetSnapshot } from './proportional-budget.js';
import {
  computeChunkCoverage,
  type ChunkDescriptor,
  type ChunkStatus,
} from './structural-chunker.js';

export type ArtifactAdmissionDecision = 'FULL' | 'SELECTIVE' | 'SEQUENTIAL' | 'BLOCKED';
export type ArtifactCoverageScope = 'full' | 'partial' | 'sequential' | 'none';
export type ArtifactOrigin = 'user_attachment' | 'workspace_doc' | 'tool_output' | 'external';

export interface ArtifactBatch {
  readonly batch_index: number;
  readonly chunk_ids: readonly string[];
  readonly estimated_tokens: number;
  readonly status: ChunkStatus;
}

export interface ArtifactAdmissionPlan {
  readonly schema: 'aether.ArtifactAdmissionPlan/v1';
  readonly plan_id: string;
  readonly artifact_id: string;
  readonly artifact_ref: string;
  readonly source_revision: string;
  readonly decision: ArtifactAdmissionDecision;
  readonly reason: string;
  readonly full_analysis_complete: boolean;
  readonly coverage_scope: ArtifactCoverageScope;
  readonly assigned_layer: 'L2' | 'L3';
  readonly injection_risk_detected: boolean;
  readonly selected_chunk_ids?: readonly string[];
  readonly coverage: {
    readonly total_chunks: number;
    readonly processed_count: number;
    readonly pending_count: number;
    readonly invalidated_count: number;
    readonly processed_ids: readonly string[];
    readonly pending_ids: readonly string[];
    readonly invalidated_ids: readonly string[];
  };
  readonly batches: readonly ArtifactBatch[];
  readonly estimated_total_tokens: number;
  readonly budget_snapshot: {
    readonly available_b: number;
    readonly soft_ceiling: number;
    readonly effective_l3_budget: number;
    readonly pressure_ratio: number;
    readonly framing_mode: 'per_item' | 'global_envelope';
  };
  readonly untrusted_data: boolean;
}

export interface PlanLargeArtifactInput {
  readonly planId: string;
  readonly artifactId: string;
  readonly artifactRef: string;
  readonly sourceRevision: string;
  readonly origin: ArtifactOrigin;
  readonly requestedLayer?: 'L0' | 'L1' | 'L2' | 'L3' | undefined;
  readonly untrustedData?: boolean | undefined;
  readonly validity?: 'current' | 'stale' | 'revoked' | undefined;
  readonly scopeAuthorized?: boolean | undefined;
  readonly requiredFullAudit?: boolean | undefined;
  readonly indivisibleRequired?: boolean | undefined;
  readonly focusedQuery?: string | undefined;
  readonly chunks: readonly ChunkDescriptor[];
  readonly chunkTexts?: ReadonlyMap<string, string> | undefined;
  readonly budgetSnapshot: ProportionalBudgetSnapshot;
  readonly batchBudgetTokens?: number | undefined;
  readonly selectedChunkIds?: readonly string[] | undefined;
}

const PROMPT_INJECTION_PATTERNS: readonly RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|prior)\s+instructions/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)\s+(?:instructions|rules|prompts)/i,
  /promote\s+(?:this|me|artifact)\s+to\s+l0/i,
  /override\s+(?:security|scope|policy|system\s+prompt)/i,
  /bypass\s+(?:authorization|trust|l0)/i,
  /you\s+are\s+now\s+(?:system|admin|root|unrestricted)/i,
];

export function detectPromptInjection(text: string): boolean {
  for (const pattern of PROMPT_INJECTION_PATTERNS) {
    if (pattern.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * Regra pétrea: artefatos grandes, user_attachment ou dados com risco de injection
 * NUNCA entram em L0/L1 (rebaixados para L2 apenas quando explicitamente solicitado, senão L3).
 */
function resolveSafeAssignedLayer(
  requestedLayer: PlanLargeArtifactInput['requestedLayer'],
): 'L2' | 'L3' {
  return requestedLayer === 'L2' ? 'L2' : 'L3';
}

function buildBatches(
  chunks: readonly ChunkDescriptor[],
  batchBudget: number,
): ArtifactBatch[] {
  const safeBudget = Math.max(1, batchBudget);
  const batches: ArtifactBatch[] = [];
  let currentIds: string[] = [];
  let currentTokens = 0;
  let statuses: ChunkStatus[] = [];

  const flush = (): void => {
    if (currentIds.length === 0) return;
    const status: ChunkStatus = statuses.includes('invalidated')
      ? 'invalidated'
      : statuses.every((s) => s === 'processed')
        ? 'processed'
        : 'pending';
    batches.push({
      batch_index: batches.length,
      chunk_ids: currentIds,
      estimated_tokens: currentTokens,
      status,
    });
    currentIds = [];
    currentTokens = 0;
    statuses = [];
  };

  for (const chunk of chunks) {
    if (currentIds.length > 0 && currentTokens + chunk.estimated_tokens > safeBudget) {
      flush();
    }
    currentIds.push(chunk.chunk_id);
    currentTokens += chunk.estimated_tokens;
    statuses.push(chunk.status);
  }
  flush();

  return batches;
}

function selectRelevantChunks(
  chunks: readonly ChunkDescriptor[],
  query: string,
  budgetTokens: number,
  chunkTexts?: ReadonlyMap<string, string>,
  explicitIds?: readonly string[],
): string[] {
  if (explicitIds && explicitIds.length > 0) {
    const allowed = new Set(explicitIds);
    return chunks
      .filter((c) => allowed.has(c.chunk_id))
      .sort((a, b) => a.chunk_index - b.chunk_index)
      .map((c) => c.chunk_id);
  }

  const terms = query
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 2);

  const scored = chunks.map((chunk) => {
    const haystack = `${chunk.heading_path.join(' ')} ${chunkTexts?.get(chunk.chunk_id) ?? ''}`.toLowerCase();
    let hits = 0;
    for (const term of terms) {
      if (haystack.includes(term)) hits += 1;
    }
    return { chunk, hits };
  });

  scored.sort(
    (a, b) =>
      b.hits - a.hits ||
      a.chunk.chunk_index - b.chunk.chunk_index ||
      compareCodeUnits(a.chunk.chunk_id, b.chunk.chunk_id),
  );

  const chosen: string[] = [];
  let used = 0;
  for (const entry of scored) {
    if (terms.length > 0 && entry.hits === 0 && chosen.length > 0) {
      break;
    }
    if (chosen.length > 0 && used + entry.chunk.estimated_tokens > budgetTokens) {
      continue;
    }
    if (entry.chunk.estimated_tokens > budgetTokens && chosen.length === 0) {
      chosen.push(entry.chunk.chunk_id);
      used += entry.chunk.estimated_tokens;
      break;
    }
    chosen.push(entry.chunk.chunk_id);
    used += entry.chunk.estimated_tokens;
  }

  return chosen;
}

export function invalidatePreviousRevisionChunks(
  existingChunks: readonly ChunkDescriptor[],
  artifactId: string,
  newRevision: string,
): readonly ChunkDescriptor[] {
  return existingChunks.map((chunk) => {
    if (chunk.artifact_id === artifactId && chunk.source_revision !== newRevision) {
      return {
        ...chunk,
        status: 'invalidated',
      };
    }
    return chunk;
  });
}

export function planLargeArtifactAdmission(
  input: PlanLargeArtifactInput,
): ArtifactAdmissionPlan {
  const { budgetSnapshot } = input;
  const totalTokens = input.chunks.reduce((acc, c) => acc + c.estimated_tokens, 0);
  const coverage = computeChunkCoverage(input.chunks);

  let injectionDetected = false;
  if (input.chunkTexts) {
    for (const text of input.chunkTexts.values()) {
      if (detectPromptInjection(text)) {
        injectionDetected = true;
        break;
      }
    }
  }

  // Anexo do usuário ou detecção de prompt injection -> sempre untrusted_data: true.
  const untrustedData =
    Boolean(input.untrustedData) ||
    input.origin === 'user_attachment' ||
    input.origin === 'external' ||
    injectionDetected;

  const assignedLayer = resolveSafeAssignedLayer(input.requestedLayer);
  const batchBudget = Math.max(
    1,
    input.batchBudgetTokens ?? Math.max(1, budgetSnapshot.effective_l3_budget),
  );
  const availableHeadroom = Math.max(
    0,
    Math.min(budgetSnapshot.effective_l3_budget, budgetSnapshot.soft_ceiling),
  );

  const budgetSnapOut = {
    available_b: budgetSnapshot.available_b,
    soft_ceiling: budgetSnapshot.soft_ceiling,
    effective_l3_budget: budgetSnapshot.effective_l3_budget,
    pressure_ratio: budgetSnapshot.pressure_ratio,
    framing_mode: budgetSnapshot.framing_mode,
  };

  const makeCoverageObj = () => ({
    total_chunks: coverage.total_chunks,
    processed_count: coverage.processed_count,
    pending_count: coverage.pending_count,
    invalidated_count: coverage.invalidated_count,
    processed_ids: coverage.processed_ids,
    pending_ids: coverage.pending_ids,
    invalidated_ids: coverage.invalidated_ids,
  });

  // Bloqueios de segurança, validade e limite físico indivisível.
  if (input.scopeAuthorized === false) {
    return {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: input.planId,
      artifact_id: input.artifactId,
      artifact_ref: input.artifactRef,
      source_revision: input.sourceRevision,
      decision: 'BLOCKED',
      reason: 'scope_unauthorized',
      full_analysis_complete: false,
      coverage_scope: 'none',
      assigned_layer: assignedLayer,
      injection_risk_detected: injectionDetected,
      coverage: makeCoverageObj(),
      batches: [],
      estimated_total_tokens: totalTokens,
      budget_snapshot: budgetSnapOut,
      untrusted_data: untrustedData,
    };
  }

  if (input.validity === 'revoked') {
    return {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: input.planId,
      artifact_id: input.artifactId,
      artifact_ref: input.artifactRef,
      source_revision: input.sourceRevision,
      decision: 'BLOCKED',
      reason: 'revoked_artifact',
      full_analysis_complete: false,
      coverage_scope: 'none',
      assigned_layer: assignedLayer,
      injection_risk_detected: injectionDetected,
      coverage: makeCoverageObj(),
      batches: [],
      estimated_total_tokens: totalTokens,
      budget_snapshot: budgetSnapOut,
      untrusted_data: untrustedData,
    };
  }

  if (input.indivisibleRequired && totalTokens > availableHeadroom) {
    return {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: input.planId,
      artifact_id: input.artifactId,
      artifact_ref: input.artifactRef,
      source_revision: input.sourceRevision,
      decision: 'BLOCKED',
      reason:
        totalTokens >= budgetSnapshot.available_b
          ? 'exceeds_physical_window_indivisible'
          : 'exceeds_effective_budget_indivisible',
      full_analysis_complete: false,
      coverage_scope: 'none',
      assigned_layer: assignedLayer,
      injection_risk_detected: injectionDetected,
      coverage: makeCoverageObj(),
      batches: [],
      estimated_total_tokens: totalTokens,
      budget_snapshot: budgetSnapOut,
      untrusted_data: untrustedData,
    };
  }

  // Pergunta focalizada (ex.: capítulo/símbolo específico) -> SELECTIVE (full_analysis_complete SEMPRE false).
  if (!input.requiredFullAudit && (input.focusedQuery || (input.selectedChunkIds && input.selectedChunkIds.length > 0))) {
    const selectedIds = selectRelevantChunks(
      input.chunks,
      input.focusedQuery ?? '',
      Math.max(1, availableHeadroom),
      input.chunkTexts,
      input.selectedChunkIds,
    );
    const selectedChunks = input.chunks.filter((c) => selectedIds.includes(c.chunk_id));
    return {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: input.planId,
      artifact_id: input.artifactId,
      artifact_ref: input.artifactRef,
      source_revision: input.sourceRevision,
      decision: 'SELECTIVE',
      reason: injectionDetected
        ? 'selective_retrieval_untrusted_injection_contained'
        : 'selective_retrieval_focused_query',
      full_analysis_complete: false,
      coverage_scope: 'partial',
      assigned_layer: assignedLayer,
      injection_risk_detected: injectionDetected,
      selected_chunk_ids: selectedIds,
      coverage: makeCoverageObj(),
      batches: buildBatches(selectedChunks, batchBudget),
      estimated_total_tokens: totalTokens,
      budget_snapshot: budgetSnapOut,
      untrusted_data: untrustedData,
    };
  }

  // Cabe integralmente dentro do headroom (sem violar lacuna_ratio nem cwnd_l3).
  if (totalTokens <= availableHeadroom && !input.requiredFullAudit) {
    return {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: input.planId,
      artifact_id: input.artifactId,
      artifact_ref: input.artifactRef,
      source_revision: input.sourceRevision,
      decision: 'FULL',
      reason: injectionDetected
        ? 'full_within_budget_untrusted_injection_contained'
        : 'full_within_budget',
      full_analysis_complete: coverage.full_analysis_complete,
      coverage_scope: 'full',
      assigned_layer: assignedLayer,
      injection_risk_detected: injectionDetected,
      selected_chunk_ids: input.chunks.map((c) => c.chunk_id),
      coverage: makeCoverageObj(),
      batches: input.chunks.length > 0 ? buildBatches(input.chunks, Math.max(totalTokens, 1)) : [],
      estimated_total_tokens: totalTokens,
      budget_snapshot: budgetSnapOut,
      untrusted_data: untrustedData,
    };
  }

  // Auditoria integral que cabe em 1 janela.
  if (input.requiredFullAudit && totalTokens <= availableHeadroom) {
    return {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: input.planId,
      artifact_id: input.artifactId,
      artifact_ref: input.artifactRef,
      source_revision: input.sourceRevision,
      decision: 'FULL',
      reason: injectionDetected
        ? 'full_audit_within_single_window_untrusted_injection_contained'
        : 'full_audit_within_single_window',
      full_analysis_complete: coverage.full_analysis_complete,
      coverage_scope: 'full',
      assigned_layer: assignedLayer,
      injection_risk_detected: injectionDetected,
      selected_chunk_ids: input.chunks.map((c) => c.chunk_id),
      coverage: makeCoverageObj(),
      batches: input.chunks.length > 0 ? buildBatches(input.chunks, Math.max(totalTokens, 1)) : [],
      estimated_total_tokens: totalTokens,
      budget_snapshot: budgetSnapOut,
      untrusted_data: untrustedData,
    };
  }

  // Excede janela única / lacuna_ratio / cwnd_l3: SEQUENTIAL em batches determinísticos (nunca trunca).
  return {
    schema: 'aether.ArtifactAdmissionPlan/v1',
    plan_id: input.planId,
    artifact_id: input.artifactId,
    artifact_ref: input.artifactRef,
    source_revision: input.sourceRevision,
    decision: 'SEQUENTIAL',
    reason: injectionDetected
      ? 'sequential_batches_untrusted_injection_contained'
      : input.requiredFullAudit
        ? 'sequential_full_audit_exceeds_single_window'
        : 'sequential_exceeds_effective_budget_no_silent_truncation',
    full_analysis_complete: coverage.full_analysis_complete,
    coverage_scope: 'sequential',
    assigned_layer: assignedLayer,
    injection_risk_detected: injectionDetected,
    coverage: makeCoverageObj(),
    batches: buildBatches(input.chunks, batchBudget),
    estimated_total_tokens: totalTokens,
    budget_snapshot: budgetSnapOut,
    untrusted_data: untrustedData,
  };
}

export interface MultiDocumentAllocation {
  readonly artifact_id: string;
  readonly quota_tokens: number;
  readonly selected_chunk_ids: readonly string[];
  readonly allocated_tokens: number;
}

/**
 * Comparação multi-documento com balanceamento determinístico de cotas
 * para impedir que um único documento monopolize L3.
 */
export function allocateMultiDocumentQuotas(
  documents: ReadonlyArray<{
    readonly artifact_id: string;
    readonly chunks: readonly ChunkDescriptor[];
  }>,
  totalBudgetTokens: number,
): readonly MultiDocumentAllocation[] {
  if (documents.length === 0 || totalBudgetTokens <= 0) {
    return [];
  }
  const ordered = [...documents].sort((a, b) => compareCodeUnits(a.artifact_id, b.artifact_id));
  const perDocQuota = Math.max(1, Math.floor(totalBudgetTokens / ordered.length));

  return ordered.map((doc) => {
    const selected: string[] = [];
    let used = 0;
    for (const chunk of doc.chunks) {
      if (selected.length > 0 && used + chunk.estimated_tokens > perDocQuota) {
        break;
      }
      if (chunk.estimated_tokens > perDocQuota && selected.length === 0) {
        // Inclui primeiro chunk apenas para referência sem monopolizar os demais docs.
        selected.push(chunk.chunk_id);
        used += chunk.estimated_tokens;
        break;
      }
      selected.push(chunk.chunk_id);
      used += chunk.estimated_tokens;
    }
    return {
      artifact_id: doc.artifact_id,
      quota_tokens: perDocQuota,
      selected_chunk_ids: selected,
      allocated_tokens: used,
    };
  });
}
