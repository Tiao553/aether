import {
  layerRank,
  type AdmittedContextItem,
  type ContextItemDraft,
  type ContextLayer,
  type OmissionRecord,
  type WindowState,
} from '../domain/layers.js';
import { computeLacunaThresholds } from '../domain/lacuna-policy.js';
import {
  computePrefixDigest,
  extractPrefixItems,
  verifyPrefixStability,
} from '../domain/prefix-stability.js';
import {
  reconcileContextItems,
  type ReconciliationCandidate,
  type ReconciliationPlan,
} from '../domain/reconciliation.js';
import {
  evaluateWindowState,
  type CompactionReason,
  type WindowStateEvaluationResult,
} from '../domain/state-machine.js';
import {
  computeBudgetLimits,
  computeLacunaFreeTokens,
  type ModelProfile,
} from '../domain/token-budget.js';
import type { ContextProjectionPayload, RepackedPosition } from '../ports/sqlite-store.js';
import type { TokenCounter } from '../ports/token-counter.js';

export interface ComposeProjectionInput {
  readonly requestId: string;
  readonly currentRevision: number;
  readonly currentWindowState?: WindowState;
  readonly previousStableTurnsUnderExit?: number;
  readonly previousCompactionReason?: CompactionReason | null | undefined;
  readonly cwndL3?: number | undefined;
  readonly allowL3UpToAvailableB?: boolean | undefined;
  readonly modelProfile: ModelProfile;
  readonly requiredRefs: readonly string[];
  readonly existingItems: readonly AdmittedContextItem[];
  readonly candidateDrafts: readonly ContextItemDraft[];
  readonly candidates?: readonly ReconciliationCandidate[] | undefined;
  readonly initialOmissions: readonly OmissionRecord[];
  readonly tokenCounter: TokenCounter;
}

export type ComposeProjectionResult =
  | {
      readonly kind: 'ok';
      readonly admittedItems: readonly AdmittedContextItem[];
      readonly newItems: readonly AdmittedContextItem[];
      readonly updatedItems: readonly AdmittedContextItem[];
      readonly deletedItemIds: readonly string[];
      readonly repackedPositions: readonly RepackedPosition[];
      readonly reconciliation: ReconciliationPlan;
      readonly prefixRenewed: boolean;
      readonly prefixRenewalReason: string | null;
      readonly prefixDigest: string;
      readonly stateEval: WindowStateEvaluationResult;
      readonly projection: ContextProjectionPayload;
    }
  | {
      readonly kind: 'blocked';
      readonly reason:
        | 'l0_budget_overflow'
        | 'required_ref_budget_overflow'
        | 'missing_required_ref'
        | 'revoked_required_l0'
        | 'revision_conflict_required';
      readonly message: string;
      readonly projection: ContextProjectionPayload;
    };

function pushUniqueOmission(
  omissions: OmissionRecord[],
  seenKeys: Set<string>,
  entry: OmissionRecord,
): void {
  const key = `${entry.ref}\0${entry.reason}`;
  if (seenKeys.has(key)) return;
  seenKeys.add(key);
  omissions.push(entry);
}

function toProjectionItems(items: readonly AdmittedContextItem[]) {
  return items.map((item) => ({
    item_id: item.item_id,
    layer: item.layer,
    ref: item.ref,
    tokens: item.tokens,
    mode: item.mode,
  }));
}

export function composeProjection(input: ComposeProjectionInput): ComposeProjectionResult {
  const limits = computeBudgetLimits(input.modelProfile);
  const omissions: OmissionRecord[] = [];
  const seenOmissionKeys = new Set<string>();
  for (const o of input.initialOmissions) {
    pushUniqueOmission(omissions, seenOmissionKeys, o);
  }
  const nextRevision = input.currentRevision + 1;

  const existingByRef = new Map<string, AdmittedContextItem>();
  for (const item of input.existingItems) {
    existingByRef.set(item.ref, item);
  }
  const existingPrefixItems = extractPrefixItems(
    [...input.existingItems].sort(
      (a, b) => layerRank(a.layer) - layerRank(b.layer) || a.position - b.position,
    ),
  );

  // Reconciliação determinística de 7 estados + invalidação transitiva de dependentes (ADR-007).
  const reconciliationCandidates: readonly ReconciliationCandidate[] =
    input.candidates ?? input.candidateDrafts.map((draft) => ({ draft, validity: 'current' as const }));

  const reconciliation = reconcileContextItems({
    existingItems: input.existingItems,
    candidates: reconciliationCandidates,
    requiredRefs: input.requiredRefs,
  });

  for (const o of reconciliation.omissions) {
    pushUniqueOmission(omissions, seenOmissionKeys, o);
  }

  if (reconciliation.blockedReason !== null) {
    return {
      kind: 'blocked',
      reason: reconciliation.blockedReason,
      message:
        reconciliation.blockedReason === 'revoked_required_l0'
          ? 'Contexto obrigatório ou L0 revogado/invalidado por dependência.'
          : 'Conflito de revisão não resolvido em contexto obrigatório ou L0.',
      projection: {
        schema: 'aether.ContextProjection/v1',
        request_id: input.requestId,
        status: 'blocked',
        revision: input.currentRevision,
        window_state: 'CRITICAL',
        budget: {
          available_b: limits.available_b,
          used_tokens: 0,
          lacuna_free_tokens: limits.available_b,
          cache_prefix_intact: !reconciliation.prefixRenewed,
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  const keepByLayer: Record<ContextLayer, AdmittedContextItem[]> = {
    L0: [],
    L1: [],
    L2: [],
    L3: [],
  };
  for (const item of reconciliation.keepExisting) {
    keepByLayer[item.layer].push(item);
  }
  for (const layer of ['L0', 'L1', 'L2', 'L3'] as const) {
    keepByLayer[layer].sort((a, b) => a.position - b.position);
  }

  const materializeDraft = (draft: ContextItemDraft): AdmittedContextItem => {
    const tokens = input.tokenCounter.countStructured(draft.content, input.modelProfile);
    return {
      item_id: draft.item_id,
      layer: draft.layer,
      position: 0,
      ref: draft.ref,
      producer: draft.producer,
      origin: draft.origin,
      source_revision: draft.source_revision,
      digest: draft.digest,
      untrusted_data: draft.untrusted_data,
      tokens,
      mode: draft.layer === 'L0' ? 'full' : draft.mode,
      ...(draft.depends_on_refs !== undefined && draft.depends_on_refs.length > 0
        ? { depends_on_refs: draft.depends_on_refs }
        : {}),
      content: draft.content,
      admitted_revision: nextRevision,
    };
  };

  const updateByLayer: Record<ContextLayer, AdmittedContextItem[]> = {
    L0: [],
    L1: [],
    L2: [],
    L3: [],
  };
  for (const draft of reconciliation.toUpdate) {
    const existing = existingByRef.get(draft.ref);
    const materialized = materializeDraft(draft);
    // Preserva slot lógico anterior ao reconciliar dentro da mesma camada.
    const positioned =
      existing && existing.layer === materialized.layer
        ? { ...materialized, position: existing.position }
        : materialized;
    updateByLayer[positioned.layer].push(positioned);
  }

  const newDraftsByLayer: Record<ContextLayer, ContextItemDraft[]> = {
    L0: [],
    L1: [],
    L2: [],
    L3: [],
  };
  for (const draft of reconciliation.toInsert) {
    newDraftsByLayer[draft.layer].push(draft);
  }

  // Checa se todas as referências obrigatórias foram resolvidas após reconciliação.
  const availableRefSet = new Set<string>();
  for (const item of reconciliation.keepExisting) availableRefSet.add(item.ref);
  for (const draft of reconciliation.toUpdate) availableRefSet.add(draft.ref);
  for (const draft of reconciliation.toInsert) availableRefSet.add(draft.ref);

  const missingRefs: string[] = [];
  for (const reqRef of input.requiredRefs) {
    if (!availableRefSet.has(reqRef)) {
      missingRefs.push(reqRef);
      pushUniqueOmission(omissions, seenOmissionKeys, {
        ref: reqRef,
        reason: 'missing_required_ref',
        restore_uri: `required:${reqRef}`,
      });
    }
  }

  if (missingRefs.length > 0) {
    return {
      kind: 'blocked',
      reason: 'missing_required_ref',
      message: `Referências obrigatórias ausentes ou bloqueadas: ${missingRefs.join(', ')}`,
      projection: {
        schema: 'aether.ContextProjection/v1',
        request_id: input.requestId,
        status: 'blocked',
        revision: input.currentRevision,
        window_state: 'CRITICAL',
        budget: {
          available_b: limits.available_b,
          used_tokens: 0,
          lacuna_free_tokens: limits.available_b,
          cache_prefix_intact: !reconciliation.prefixRenewed,
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  const deleteIdSet = new Set<string>(reconciliation.toDeleteItemIds);
  const updatedRefSet = new Set<string>(reconciliation.toUpdate.map((d) => d.ref));
  const keptRefSet = new Set<string>(reconciliation.keepExisting.map((i) => i.ref));

  const nextPositionByLayer: Record<ContextLayer, number> = {
    L0: keepByLayer.L0.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    L1: keepByLayer.L1.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    L2: keepByLayer.L2.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    L3: keepByLayer.L3.reduce((max, item) => Math.max(max, item.position), -1) + 1,
  };
  const allocateAppendPos = (item: AdmittedContextItem): AdmittedContextItem => {
    const position = nextPositionByLayer[item.layer];
    nextPositionByLayer[item.layer] = position + 1;
    return { ...item, position };
  };

  // Ordena L0 existentes + reconciliados preservando estabilidade do prefixo.
  const survivingL0: AdmittedContextItem[] = [...keepByLayer.L0, ...updateByLayer.L0].sort(
    (a, b) => a.position - b.position,
  );
  const newL0Items = newDraftsByLayer.L0.map((draft) => allocateAppendPos(materializeDraft(draft)));
  const allL0Items = [...survivingL0, ...newL0Items];
  const l0Tokens = allL0Items.reduce((sum, item) => sum + item.tokens, 0);

  if (l0Tokens > limits.available_b) {
    for (const item of allL0Items) {
      pushUniqueOmission(omissions, seenOmissionKeys, {
        ref: item.ref,
        reason: 'l0_budget_overflow',
        restore_uri: `${item.producer}:${item.ref}@${item.source_revision}`,
      });
    }
    return {
      kind: 'blocked',
      reason: 'l0_budget_overflow',
      message: `Contexto obrigatório L0 (${l0Tokens} tokens) excede available_b (${limits.available_b} tokens).`,
      projection: {
        schema: 'aether.ContextProjection/v1',
        request_id: input.requestId,
        status: 'blocked',
        revision: input.currentRevision,
        window_state: 'CRITICAL',
        budget: {
          available_b: limits.available_b,
          used_tokens: l0Tokens,
          lacuna_free_tokens: 0,
          cache_prefix_intact: !reconciliation.prefixRenewed,
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  const admittedByLayer: Record<ContextLayer, AdmittedContextItem[]> = {
    L0: [...allL0Items],
    L1: [],
    L2: [],
    L3: [],
  };
  const newItems: AdmittedContextItem[] = [...newL0Items];
  const updatedItems: AdmittedContextItem[] = [...updateByLayer.L0];
  let usedTokens = l0Tokens;

  const recordEvictedExisting = (item: AdmittedContextItem, reason: string): void => {
    pushUniqueOmission(omissions, seenOmissionKeys, {
      ref: item.ref,
      reason,
      restore_uri: `${item.producer}:${item.ref}@${item.source_revision}`,
    });
    const persisted = existingByRef.get(item.ref);
    if (persisted) {
      deleteIdSet.add(persisted.item_id);
    }
  };

  // L1 existentes + reconciliados cabendo em available_b.
  const survivingL1 = [...keepByLayer.L1, ...updateByLayer.L1].sort(
    (a, b) => a.position - b.position,
  );
  for (const item of survivingL1) {
    const isUpdated = updatedRefSet.has(item.ref);
    if (usedTokens + item.tokens <= limits.available_b) {
      admittedByLayer.L1.push(item);
      if (isUpdated) updatedItems.push(item);
      usedTokens += item.tokens;
      continue;
    }
    recordEvictedExisting(item, 'budget_exceeded');
  }

  const admitNonL3IfFits = (
    item: AdmittedContextItem,
    origin: 'keep' | 'update' | 'new',
  ): void => {
    if (usedTokens + item.tokens <= limits.soft_ceiling) {
      const positioned = origin === 'new' ? allocateAppendPos(item) : item;
      admittedByLayer[positioned.layer].push(positioned);
      if (origin === 'new') newItems.push(positioned);
      else if (origin === 'update') updatedItems.push(positioned);
      usedTokens += positioned.tokens;
      return;
    }
    if (origin === 'new') {
      pushUniqueOmission(omissions, seenOmissionKeys, {
        ref: item.ref,
        reason: 'budget_exceeded',
        restore_uri: `${item.producer}:${item.ref}@${item.source_revision}`,
      });
    } else {
      recordEvictedExisting(item, 'budget_exceeded');
    }
  };

  for (const draft of newDraftsByLayer.L1) {
    admitNonL3IfFits(materializeDraft(draft), 'new');
  }

  const survivingL2 = [...keepByLayer.L2, ...updateByLayer.L2].sort(
    (a, b) => a.position - b.position,
  );
  for (const item of survivingL2) {
    admitNonL3IfFits(item, updatedRefSet.has(item.ref) ? 'update' : 'keep');
  }
  for (const draft of newDraftsByLayer.L2) {
    admitNonL3IfFits(materializeDraft(draft), 'new');
  }

  // GAP-02: enforcement real de cwnd_l3 sobre itens L3 existentes + reconciliados + novos.
  const admittedL1Tokens = admittedByLayer.L1.reduce((sum, item) => sum + item.tokens, 0);
  const admittedL2Tokens = admittedByLayer.L2.reduce((sum, item) => sum + item.tokens, 0);
  const fixedNonL3Tokens = l0Tokens + admittedL1Tokens + admittedL2Tokens;
  const l3Ceiling = input.allowL3UpToAvailableB ? limits.available_b : limits.soft_ceiling;
  const rawL3Headroom = Math.max(0, l3Ceiling - fixedNonL3Tokens);
  const effectiveL3Budget =
    !input.allowL3UpToAvailableB && input.cwndL3 !== undefined
      ? Math.min(Math.max(0, input.cwndL3), rawL3Headroom)
      : rawL3Headroom;

  let l3UsedTokens = 0;
  const admitL3IfFits = (
    item: AdmittedContextItem,
    origin: 'keep' | 'update' | 'new',
  ): void => {
    const fitsCwnd = l3UsedTokens + item.tokens <= effectiveL3Budget;
    const fitsCeiling = usedTokens + item.tokens <= l3Ceiling;
    if (fitsCwnd && fitsCeiling) {
      const positioned = origin === 'new' ? allocateAppendPos(item) : item;
      admittedByLayer.L3.push(positioned);
      if (origin === 'new') newItems.push(positioned);
      else if (origin === 'update') updatedItems.push(positioned);
      usedTokens += positioned.tokens;
      l3UsedTokens += positioned.tokens;
      return;
    }
    const reason =
      !input.allowL3UpToAvailableB && input.cwndL3 !== undefined && !fitsCwnd
        ? 'cwnd_l3_exceeded'
        : 'budget_exceeded';
    if (origin === 'new') {
      pushUniqueOmission(omissions, seenOmissionKeys, {
        ref: item.ref,
        reason,
        restore_uri: `${item.producer}:${item.ref}@${item.source_revision}`,
      });
    } else {
      recordEvictedExisting(item, reason);
    }
  };

  const survivingL3 = [...keepByLayer.L3, ...updateByLayer.L3].sort(
    (a, b) => a.position - b.position,
  );
  for (const item of survivingL3) {
    admitL3IfFits(item, updatedRefSet.has(item.ref) ? 'update' : 'keep');
  }
  for (const draft of newDraftsByLayer.L3) {
    admitL3IfFits(materializeDraft(draft), 'new');
  }

  // Recompactação determinística em duas fases quando há deleções ou atualizações persistidas.
  const deletedItemIds = [...deleteIdSet];
  const needsRepack = deletedItemIds.length > 0 || updatedItems.length > 0;
  const repackedPositions: RepackedPosition[] = [];
  const admittedItems: AdmittedContextItem[] = [];
  const finalNewItems: AdmittedContextItem[] = [];
  const finalUpdatedItems: AdmittedContextItem[] = [];

  const updatedIdMap = new Map<string, AdmittedContextItem>();
  const newIdMap = new Map<string, AdmittedContextItem>();
  for (const item of updatedItems) updatedIdMap.set(item.ref, item);
  for (const item of newItems) newIdMap.set(item.ref, item);

  for (const layer of ['L0', 'L1', 'L2', 'L3'] as const) {
    const layerItems = admittedByLayer[layer];
    for (let idx = 0; idx < layerItems.length; idx += 1) {
      const item = layerItems[idx] as AdmittedContextItem;
      const finalPos = needsRepack ? idx : item.position;
      const finalItem: AdmittedContextItem =
        finalPos === item.position ? item : { ...item, position: finalPos };
      admittedItems.push(finalItem);
      if (newIdMap.has(finalItem.ref)) {
        finalNewItems.push(finalItem);
      } else if (updatedIdMap.has(finalItem.ref)) {
        finalUpdatedItems.push(finalItem);
      } else if (needsRepack && keptRefSet.has(finalItem.ref)) {
        repackedPositions.push({
          item_id: finalItem.item_id,
          layer: finalItem.layer,
          position: finalItem.position,
        });
      }
    }
  }

  // BL-R1-03: reason distinto quando required_ref não-L0 é omitida por orçamento (preserva exit 3).
  const admittedRefSet = new Set(admittedItems.map((item) => item.ref));
  const evictedRequiredRefs = input.requiredRefs.filter((ref) => !admittedRefSet.has(ref));
  if (evictedRequiredRefs.length > 0) {
    return {
      kind: 'blocked',
      reason: 'required_ref_budget_overflow',
      message: `Referências obrigatórias excederam o orçamento disponível: ${evictedRequiredRefs.join(', ')}`,
      projection: {
        schema: 'aether.ContextProjection/v1',
        request_id: input.requestId,
        status: 'blocked',
        revision: input.currentRevision,
        window_state: 'CRITICAL',
        budget: {
          available_b: limits.available_b,
          used_tokens: usedTokens,
          lacuna_free_tokens: computeLacunaFreeTokens(limits.available_b, usedTokens),
          cache_prefix_intact:
            !reconciliation.prefixRenewed &&
            verifyPrefixStability(existingPrefixItems, admittedItems),
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  const cachePrefixIntact =
    !reconciliation.prefixRenewed &&
    verifyPrefixStability(existingPrefixItems, admittedItems);
  const prefixDigest = computePrefixDigest(admittedItems);
  const lacunaFreeTokens = computeLacunaFreeTokens(limits.available_b, usedTokens);

  // BL-R1-05: window_state dinâmico via política de Lacuna + máquina de estados com histerese.
  const thresholds = computeLacunaThresholds(input.modelProfile);
  const stateEval = evaluateWindowState({
    previousState: input.currentWindowState ?? 'FLOW_NORMAL',
    previousStableTurnsUnderExit: input.previousStableTurnsUnderExit ?? 0,
    previousCompactionReason: input.previousCompactionReason ?? null,
    minStableTurns: 1,
    l0Tokens,
    l1Tokens: admittedL1Tokens,
    usedTokens,
    safeBoundary: false,
    l3Exhausted: !admittedItems.some((item) => item.layer === 'L3'),
    thresholds,
  });

  const projection: ContextProjectionPayload = {
    schema: 'aether.ContextProjection/v1',
    request_id: input.requestId,
    status: 'ok',
    revision: nextRevision,
    window_state: stateEval.nextState,
    budget: {
      available_b: limits.available_b,
      used_tokens: usedTokens,
      lacuna_free_tokens: lacunaFreeTokens,
      cache_prefix_intact: cachePrefixIntact,
    },
    admitted_items: toProjectionItems(admittedItems),
    omissions,
  };

  return {
    kind: 'ok',
    admittedItems,
    newItems: finalNewItems,
    updatedItems: finalUpdatedItems,
    deletedItemIds,
    repackedPositions,
    reconciliation,
    prefixRenewed: reconciliation.prefixRenewed,
    prefixRenewalReason: reconciliation.prefixRenewalReason,
    prefixDigest,
    stateEval,
    projection,
  };
}
