import {
  enforceLayerTrust,
  type AdmittedContextItem,
  type ContextItemDraft,
  type ContextLayer,
  type OmissionRecord,
  type WindowState,
} from '../domain/layers.js';
import { computeLacunaThresholds } from '../domain/lacuna-policy.js';
import {
  compareCodeUnits,
  computePrefixDigest,
  extractPrefixItems,
  verifyPrefixStability,
} from '../domain/prefix-stability.js';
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
import type { ContextProjectionPayload } from '../ports/sqlite-store.js';
import type { TokenCounter } from '../ports/token-counter.js';

export interface ComposeProjectionInput {
  readonly requestId: string;
  readonly currentRevision: number;
  readonly currentWindowState?: WindowState;
  readonly previousStableTurnsUnderExit?: number;
  readonly previousCompactionReason?: CompactionReason | null | undefined;
  readonly modelProfile: ModelProfile;
  readonly requiredRefs: readonly string[];
  readonly existingItems: readonly AdmittedContextItem[];
  readonly candidateDrafts: readonly ContextItemDraft[];
  readonly initialOmissions: readonly OmissionRecord[];
  readonly tokenCounter: TokenCounter;
}

export type ComposeProjectionResult =
  | {
      readonly kind: 'ok';
      readonly admittedItems: readonly AdmittedContextItem[];
      readonly newItems: readonly AdmittedContextItem[];
      readonly prefixDigest: string;
      readonly stateEval: WindowStateEvaluationResult;
      readonly projection: ContextProjectionPayload;
    }
  | {
      readonly kind: 'blocked';
      readonly reason:
        | 'l0_budget_overflow'
        | 'required_ref_budget_overflow'
        | 'missing_required_ref';
      readonly message: string;
      readonly projection: ContextProjectionPayload;
    };

function sortDraftsDeterministically(drafts: readonly ContextItemDraft[]): ContextItemDraft[] {
  return [...drafts].sort((a, b) => {
    const byRef = compareCodeUnits(a.ref, b.ref);
    if (byRef !== 0) return byRef;
    return compareCodeUnits(a.item_id, b.item_id);
  });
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
  const omissions: OmissionRecord[] = [...input.initialOmissions];
  const nextRevision = input.currentRevision + 1;

  const existingByRef = new Map<string, AdmittedContextItem>();
  const existingByLayer: Record<ContextLayer, AdmittedContextItem[]> = {
    L0: [],
    L1: [],
    L2: [],
    L3: [],
  };
  for (const item of input.existingItems) {
    existingByRef.set(item.ref, item);
    existingByLayer[item.layer].push(item);
  }
  for (const layer of ['L0', 'L1', 'L2', 'L3'] as const) {
    existingByLayer[layer].sort((a, b) => a.position - b.position);
  }

  const existingPrefixItems = extractPrefixItems([
    ...existingByLayer.L0,
    ...existingByLayer.L1,
  ]);

  // Deduplica candidatos entrantes e aplica defesa de camada não confiável também no compose puro.
  const seenRefs = new Set<string>(existingByRef.keys());
  const newDraftsByLayer: Record<ContextLayer, ContextItemDraft[]> = {
    L0: [],
    L1: [],
    L2: [],
    L3: [],
  };

  for (const draft of sortDraftsDeterministically(input.candidateDrafts)) {
    const trustCheck = enforceLayerTrust(draft);
    if (!trustCheck.allowed) {
      omissions.push(trustCheck.omission);
      continue;
    }
    if (seenRefs.has(draft.ref)) {
      continue;
    }
    seenRefs.add(draft.ref);
    newDraftsByLayer[draft.layer].push(draft);
  }

  // Checa se todas as referências obrigatórias foram resolvidas (no estado atual ou em candidatos válidos).
  const omittedRefs = new Set(omissions.map((o) => o.ref));
  const missingRefs: string[] = [];
  for (const reqRef of input.requiredRefs) {
    if (!seenRefs.has(reqRef)) {
      missingRefs.push(reqRef);
      if (!omittedRefs.has(reqRef)) {
        omissions.push({
          ref: reqRef,
          reason: 'missing_required_ref',
          restore_uri: `required:${reqRef}`,
        });
        omittedRefs.add(reqRef);
      }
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
          cache_prefix_intact: true,
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  // Constrói itens L0 preservando modo "full" inviolável e alocando position apenas quando admitido.
  const nextPositionByLayer: Record<ContextLayer, number> = {
    L0: existingByLayer.L0.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    L1: existingByLayer.L1.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    L2: existingByLayer.L2.reduce((max, item) => Math.max(max, item.position), -1) + 1,
    L3: existingByLayer.L3.reduce((max, item) => Math.max(max, item.position), -1) + 1,
  };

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
      content: draft.content,
      admitted_revision: nextRevision,
    };
  };

  const allocatePosition = (item: AdmittedContextItem): AdmittedContextItem => {
    const position = nextPositionByLayer[item.layer];
    nextPositionByLayer[item.layer] = position + 1;
    return { ...item, position };
  };

  const newL0Items = newDraftsByLayer.L0.map((draft) => allocatePosition(materializeDraft(draft)));
  const allL0Items = [...existingByLayer.L0, ...newL0Items];
  const l0Tokens = allL0Items.reduce((sum, item) => sum + item.tokens, 0);

  if (l0Tokens > limits.available_b) {
    for (const item of allL0Items) {
      omissions.push({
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
          cache_prefix_intact: true,
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  const admittedItems: AdmittedContextItem[] = [...allL0Items];
  const newItems: AdmittedContextItem[] = [...newL0Items];
  let usedTokens = l0Tokens;

  // Preserva itens L1 existentes no prefixo enquanto couberem em available_b.
  for (const item of existingByLayer.L1) {
    if (usedTokens + item.tokens <= limits.available_b) {
      admittedItems.push(item);
      usedTokens += item.tokens;
      continue;
    }
    omissions.push({
      ref: item.ref,
      reason: 'budget_exceeded',
      restore_uri: `${item.producer}:${item.ref}@${item.source_revision}`,
    });
  }

  const admitIfFits = (item: AdmittedContextItem, isNew: boolean): void => {
    if (usedTokens + item.tokens <= limits.soft_ceiling) {
      const positioned = isNew ? allocatePosition(item) : item;
      admittedItems.push(positioned);
      if (isNew) {
        newItems.push(positioned);
      }
      usedTokens += positioned.tokens;
      return;
    }
    omissions.push({
      ref: item.ref,
      reason: 'budget_exceeded',
      restore_uri: `${item.producer}:${item.ref}@${item.source_revision}`,
    });
  };

  for (const draft of newDraftsByLayer.L1) {
    admitIfFits(materializeDraft(draft), true);
  }
  for (const item of existingByLayer.L2) {
    admitIfFits(item, false);
  }
  for (const draft of newDraftsByLayer.L2) {
    admitIfFits(materializeDraft(draft), true);
  }
  for (const item of existingByLayer.L3) {
    admitIfFits(item, false);
  }
  for (const draft of newDraftsByLayer.L3) {
    admitIfFits(materializeDraft(draft), true);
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
          cache_prefix_intact: verifyPrefixStability(existingPrefixItems, admittedItems),
        },
        admitted_items: [],
        omissions,
      },
    };
  }

  const cachePrefixIntact = verifyPrefixStability(existingPrefixItems, admittedItems);
  const prefixDigest = computePrefixDigest(admittedItems);
  const lacunaFreeTokens = computeLacunaFreeTokens(limits.available_b, usedTokens);

  // BL-R1-05: window_state dinâmico via política de Lacuna + máquina de estados com histerese.
  const admittedL1Tokens = admittedItems
    .filter((item) => item.layer === 'L1')
    .reduce((sum, item) => sum + item.tokens, 0);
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
    newItems,
    prefixDigest,
    stateEval,
    projection,
  };
}
