import { createHash, randomUUID } from 'node:crypto';
import type { AdmittedContextItem, OmissionRecord, ScopeRef } from '../domain/layers.js';
import {
  compareCodeUnits,
  computePrefixDigest,
  extractPrefixItems,
  verifyPrefixStability,
} from '../domain/prefix-stability.js';
import type { CompactionReason } from '../domain/state-machine.js';
import {
  DEFAULT_TCP_WINDOW_CONFIG,
  tcpWindowStep,
  type TcpWindowConfig,
  type TcpWindowState,
  type TcpWindowStepResult,
} from '../domain/tcp-aimd-window.js';
import type { ModelProfile } from '../domain/token-budget.js';
import type { BlobStorePort } from '../ports/blob-store.js';
import type { OutputFilter } from '../ports/output-filter.js';
import type {
  FoldedL3Update,
  StoredArtifact,
} from '../ports/sqlite-store.js';
import type { TokenCounter } from '../ports/token-counter.js';

export interface MicroFoldInput {
  readonly sessionId: string;
  readonly scope: ScopeRef;
  readonly items: readonly AdmittedContextItem[];
  readonly modelProfile: ModelProfile;
  readonly previousWindowState: TcpWindowState;
  readonly previousCompactionReason?: CompactionReason | null | undefined;
  readonly safeBoundary: boolean;
  readonly blobStore?: BlobStorePort | undefined;
  readonly outputFilter: OutputFilter;
  readonly tokenCounter: TokenCounter;
  readonly scoreItem?: ((item: AdmittedContextItem) => number) | undefined;
  readonly config?: TcpWindowConfig | undefined;
  readonly nowIso?: string | undefined;
}

export interface MicroFoldResult {
  readonly nextItems: readonly AdmittedContextItem[];
  readonly foldedUpdates: readonly FoldedL3Update[];
  readonly evictedL3ItemIds: readonly string[];
  readonly artifactRecords: readonly StoredArtifact[];
  readonly omissions: readonly OmissionRecord[];
  readonly stepResult: TcpWindowStepResult;
  readonly prefixDigest: string;
  readonly cachePrefixIntact: boolean;
  readonly transformLineage: 'D3_TCP_MICRO_FOLD' | null;
}

function serializeItemPayload(item: AdmittedContextItem): string {
  if (typeof item.content === 'string') {
    return item.content;
  }
  return JSON.stringify(item.content, null, 2);
}

function sumLayerTokens(items: readonly AdmittedContextItem[]) {
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let l3 = 0;
  for (const item of items) {
    if (item.layer === 'L0') l0 += item.tokens;
    else if (item.layer === 'L1') l1 += item.tokens;
    else if (item.layer === 'L2') l2 += item.tokens;
    else l3 += item.tokens;
  }
  return { l0, l1, l2, l3, total: l0 + l1 + l2 + l3 };
}

function extractToolPairId(item: AdmittedContextItem): string | null {
  if (item.content === null || typeof item.content !== 'object' || Array.isArray(item.content)) {
    return null;
  }
  const rec = item.content as Record<string, unknown>;
  if (typeof rec['tool_use_id'] === 'string' && rec['tool_use_id'].length > 0) {
    return rec['tool_use_id'];
  }
  if (rec['type'] === 'tool_use' && typeof rec['id'] === 'string' && rec['id'].length > 0) {
    return rec['id'];
  }
  return null;
}

function isPureInMemoryUri(rawBuffer: Buffer): { sha256: string; uri: string; relPath: string } {
  // Fallback apenas usado em testes puros sem BlobStore anexado (SHA-256 real).
  const digest = createHash('sha256').update(rawBuffer).digest('hex');
  return {
    sha256: digest,
    uri: `artifact://sha256/${digest}`,
    relPath: `objects/${digest.slice(0, 2)}/${digest}.blob`,
  };
}

export function runMicroFold(input: MicroFoldInput): MicroFoldResult {
  const config = input.config ?? DEFAULT_TCP_WINDOW_CONFIG;
  const nowIso = input.nowIso ?? new Date().toISOString();
  const previousPrefixItems = extractPrefixItems(input.items);

  const workingItems: AdmittedContextItem[] = input.items.map((item) => ({ ...item }));
  const foldedUpdates: FoldedL3Update[] = [];
  const evictedL3ItemIds: string[] = [];
  const artifactRecords: StoredArtifact[] = [];
  const omissionsByRef = new Map<string, OmissionRecord>();
  let appliedFold = false;

  const initialTotals = sumLayerTokens(workingItems);
  const initialL3Items = workingItems.filter((item) => item.layer === 'L3');
  const initialStep = tcpWindowStep(
    input.modelProfile,
    input.previousWindowState,
    {
      l0_tokens: initialTotals.l0,
      l1_tokens: initialTotals.l1,
      l2_tokens: initialTotals.l2,
      l3_tokens: initialTotals.l3,
      safe_boundary: input.safeBoundary,
      l3_exhausted: initialL3Items.length === 0,
      previous_compaction_reason: input.previousCompactionReason ?? null,
    },
    config,
  );

  // Não toca em L3 quando em CRITICAL (L0 > available_b) ou COMPACTION por prefixo L0+L1 >= 85%.
  if (
    initialStep.next_state.window_state !== 'CRITICAL' &&
    initialStep.compaction_reason !== 'l0_l1_prefix_saturated' &&
    initialTotals.total > initialStep.thresholds.soft_ceiling
  ) {
    // Atuação estritamente restrita à cauda L3 em ordem determinística (scoreItem opcional ascending).
    const l3Candidates = workingItems
      .filter((item) => item.layer === 'L3')
      .sort((a, b) => {
        if (input.scoreItem) {
          const sa = input.scoreItem(a);
          const sb = input.scoreItem(b);
          if (sa !== sb) return sa - sb;
        }
        if (a.position !== b.position) return a.position - b.position;
        return compareCodeUnits(a.item_id, b.item_id);
      });

    // Agrupa pares tool_use/tool_result para impedir órfãos durante eviction.
    const l3ByPairId = new Map<string, AdmittedContextItem[]>();
    for (const item of l3Candidates) {
      const pairId = extractToolPairId(item);
      if (!pairId) continue;
      const list = l3ByPairId.get(pairId);
      if (list) list.push(item);
      else l3ByPairId.set(pairId, [item]);
    }

    let currentTotal = initialTotals.total;
    const evictedSet = new Set<string>();

    for (const candidate of l3Candidates) {
      if (currentTotal <= initialStep.thresholds.soft_ceiling) {
        break;
      }
      if (evictedSet.has(candidate.item_id)) continue;

      const rawText = serializeItemPayload(candidate);
      const rawBuffer = Buffer.from(rawText, 'utf8');
      const storedBlob = input.blobStore
        ? input.blobStore.put(rawBuffer)
        : (() => {
            const fake = isPureInMemoryUri(rawBuffer);
            return {
              artifact_uri: fake.uri,
              sha256: fake.sha256,
              byte_size: rawBuffer.byteLength,
              blob_rel_path: fake.relPath,
              deduplicated: false,
            };
          })();

      const filterRes = input.outputFilter.filter({
        rawText,
        restoreUri: storedBlob.artifact_uri,
      });

      const handleContent = {
        mode: 'micro_folded_handle',
        restore_uri: storedBlob.artifact_uri,
        engine: filterRes.engine,
        transform_lineage: 'D3_TCP_MICRO_FOLD',
        cwd: filterRes.metadata.cwd,
        command: filterRes.metadata.command,
        exit_code: filterRes.metadata.exit_code,
        untrusted_data: true,
        filtered_output: filterRes.filtered_output,
      };
      const foldedTokens = input.tokenCounter.countStructured(handleContent, input.modelProfile);

      const artifactRecord: StoredArtifact = {
        artifact_id: `art-${randomUUID()}`,
        workspace_id: input.scope.workspace_id,
        project_id: input.scope.project_id,
        session_id: input.sessionId,
        sha256: storedBlob.sha256,
        byte_size: storedBlob.byte_size,
        raw_tokens: candidate.tokens,
        filtered_tokens: foldedTokens,
        filter_engine: filterRes.engine,
        transform_lineage: 'D3_TCP_MICRO_FOLD',
        cwd: filterRes.metadata.cwd,
        command: filterRes.metadata.command,
        exit_code: filterRes.metadata.exit_code,
        restore_uri: storedBlob.artifact_uri,
        blob_rel_path: storedBlob.blob_rel_path,
        paths_text: filterRes.metadata.paths.join('\n'),
        diagnostics_text: filterRes.metadata.diagnostics.join('\n'),
        summary_text: filterRes.metadata.summary_text,
        created_at: nowIso,
      };
      artifactRecords.push(artifactRecord);

      const idx = workingItems.findIndex((i) => i.item_id === candidate.item_id);
      if (idx === -1) continue;

      if (candidate.mode === 'full' && foldedTokens < candidate.tokens) {
        const updatedItem: AdmittedContextItem = {
          ...candidate,
          mode: 'micro_folded_handle',
          tokens: foldedTokens,
          content: handleContent,
        };
        workingItems[idx] = updatedItem;
        foldedUpdates.push({
          item_id: candidate.item_id,
          tokens: foldedTokens,
          mode: 'micro_folded_handle',
          content: handleContent,
        });
        omissionsByRef.set(candidate.ref, {
          ref: candidate.ref,
          reason: 'micro_folded_l3',
          restore_uri: storedBlob.artifact_uri,
        });
        currentTotal -= candidate.tokens - foldedTokens;
        appliedFold = true;
      } else {
        evictedSet.add(candidate.item_id);
        evictedL3ItemIds.push(candidate.item_id);
        omissionsByRef.set(candidate.ref, {
          ref: candidate.ref,
          reason: 'l3_evicted_to_blob',
          restore_uri: storedBlob.artifact_uri,
        });
        currentTotal -= candidate.tokens;
        // Evicta parceiro tool_use/tool_result junto para não deixar órfãos.
        const pairId = extractToolPairId(candidate);
        if (pairId) {
          for (const partner of l3ByPairId.get(pairId) ?? []) {
            if (evictedSet.has(partner.item_id)) continue;
            const pItem = workingItems.find((i) => i.item_id === partner.item_id);
            if (!pItem) continue;
            const pFold = foldedUpdates.find((f) => f.item_id === partner.item_id);
            if (pFold) {
              const pfi = foldedUpdates.indexOf(pFold);
              if (pfi >= 0) foldedUpdates.splice(pfi, 1);
            }
            const pOmission = omissionsByRef.get(partner.ref);
            evictedSet.add(partner.item_id);
            evictedL3ItemIds.push(partner.item_id);
            omissionsByRef.set(partner.ref, {
              ref: partner.ref,
              reason: 'l3_evicted_to_blob',
              restore_uri: pOmission?.restore_uri ?? storedBlob.artifact_uri,
            });
            currentTotal -= pItem.tokens;
          }
        }
        appliedFold = true;
      }
    }

    // Se ainda estiver acima do teto, evicta L3 recém-dobrados também antes de sinalizar COMPACTION.
    if (currentTotal > initialStep.thresholds.soft_ceiling) {
      for (const candidate of l3Candidates) {
        if (currentTotal <= initialStep.thresholds.soft_ceiling) {
          break;
        }
        if (evictedSet.has(candidate.item_id)) continue;
        const item = workingItems.find((i) => i.item_id === candidate.item_id);
        if (!item) continue;
        const foldEntry = foldedUpdates.find((f) => f.item_id === candidate.item_id);
        const omissionEntry = omissionsByRef.get(candidate.ref);
        const restoreUri = omissionEntry?.restore_uri ?? `${item.producer}:${item.ref}@${item.source_revision}`;
        evictedSet.add(candidate.item_id);
        evictedL3ItemIds.push(candidate.item_id);
        if (foldEntry) {
          const fi = foldedUpdates.indexOf(foldEntry);
          if (fi >= 0) foldedUpdates.splice(fi, 1);
        }
        omissionsByRef.set(candidate.ref, {
          ref: candidate.ref,
          reason: 'l3_evicted_to_blob',
          restore_uri: restoreUri,
        });
        currentTotal -= item.tokens;
        const pairId = extractToolPairId(candidate);
        if (pairId) {
          for (const partner of l3ByPairId.get(pairId) ?? []) {
            if (evictedSet.has(partner.item_id)) continue;
            const pItem = workingItems.find((i) => i.item_id === partner.item_id);
            if (!pItem) continue;
            const pFold = foldedUpdates.find((f) => f.item_id === partner.item_id);
            const pOmission = omissionsByRef.get(partner.ref);
            evictedSet.add(partner.item_id);
            evictedL3ItemIds.push(partner.item_id);
            if (pFold) {
              const pfi = foldedUpdates.indexOf(pFold);
              if (pfi >= 0) foldedUpdates.splice(pfi, 1);
            }
            omissionsByRef.set(partner.ref, {
              ref: partner.ref,
              reason: 'l3_evicted_to_blob',
              restore_uri: pOmission?.restore_uri ?? restoreUri,
            });
            currentTotal -= pItem.tokens;
          }
        }
        appliedFold = true;
      }
    }

    for (let i = workingItems.length - 1; i >= 0; i -= 1) {
      const item = workingItems[i];
      if (item && evictedSet.has(item.item_id)) {
        workingItems.splice(i, 1);
      }
    }
  }

  // Verificação pétrea de invariantes antes do retorno.
  const cachePrefixIntact = verifyPrefixStability(previousPrefixItems, workingItems);
  const allL0Full = workingItems.every((item) => item.layer !== 'L0' || item.mode === 'full');
  if (!cachePrefixIntact || !allL0Full) {
    throw new Error('Violação interna de invariante no micro_fold: L0/L1 foi alterado.');
  }

  const finalTotals = sumLayerTokens(workingItems);
  const remainingL3 = workingItems.filter((item) => item.layer === 'L3');
  const l3Exhausted = remainingL3.length === 0;

  const finalStep = tcpWindowStep(
    input.modelProfile,
    {
      ...input.previousWindowState,
      // Mantém entrada em MICRO_PRESSURE quando o turno começou acima de soft_ceiling
      window_state:
        initialStep.next_state.window_state === 'MICRO_PRESSURE'
          ? 'MICRO_PRESSURE'
          : input.previousWindowState.window_state,
    },
    {
      l0_tokens: finalTotals.l0,
      l1_tokens: finalTotals.l1,
      l2_tokens: finalTotals.l2,
      l3_tokens: finalTotals.l3,
      safe_boundary: input.safeBoundary,
      l3_exhausted: l3Exhausted,
      previous_compaction_reason: input.previousCompactionReason ?? initialStep.compaction_reason,
    },
    config,
  );

  // Preserva action 'multiplicative_decrease' se houve fold neste passo e não escalou para COMPACTION/CRITICAL.
  // Se o fold forçar permanência em MICRO_PRESSURE, zera stable_turns_under_exit.
  const overrideForcesMicroPressure =
    finalStep.next_state.window_state !== 'COMPACTION' &&
    finalStep.next_state.window_state !== 'CRITICAL' &&
    appliedFold;
  const effectiveWindowState = overrideForcesMicroPressure
    ? 'MICRO_PRESSURE'
    : finalStep.next_state.window_state;
  const effectiveStableTurns = overrideForcesMicroPressure
    ? 0
    : finalStep.next_state.stable_turns_under_exit;

  // GAP-02: preserva redução AIMD (cwnd_l3 / ssthresh_l3) de initialStep após o fold
  // em vez de descartá-la quando finalStep cai em 'hold'.
  const postFoldMaxL3 = Math.max(
    0,
    finalStep.thresholds.soft_ceiling - (finalTotals.l0 + finalTotals.l1 + finalTotals.l2),
  );
  const preserveInitialAimd =
    appliedFold &&
    initialStep.action === 'multiplicative_decrease' &&
    finalStep.next_state.window_state !== 'CRITICAL' &&
    finalStep.next_state.window_state !== 'COMPACTION';
  const preservedCwnd = preserveInitialAimd
    ? Math.min(initialStep.next_state.cwnd_l3, postFoldMaxL3)
    : finalStep.next_state.cwnd_l3;
  const preservedSsthresh = preserveInitialAimd
    ? initialStep.next_state.ssthresh_l3
    : finalStep.next_state.ssthresh_l3;

  const effectiveStep: TcpWindowStepResult = {
    ...finalStep,
    previous_state: input.previousWindowState.window_state,
    next_state: {
      ...finalStep.next_state,
      window_state: effectiveWindowState,
      cwnd_l3: preservedCwnd,
      ssthresh_l3: preservedSsthresh,
      stable_turns_under_exit: effectiveStableTurns,
    },
    action:
      finalStep.next_state.window_state === 'CRITICAL' ||
      finalStep.next_state.window_state === 'COMPACTION'
        ? finalStep.action
        : appliedFold
          ? 'multiplicative_decrease'
          : finalStep.action,
  };

  return {
    nextItems: workingItems,
    foldedUpdates,
    evictedL3ItemIds,
    artifactRecords,
    omissions: [...omissionsByRef.values()],
    stepResult: effectiveStep,
    prefixDigest: computePrefixDigest(workingItems),
    cachePrefixIntact,
    transformLineage: appliedFold ? 'D3_TCP_MICRO_FOLD' : null,
  };
}
