import {
  isScopeEqual,
  isUntrustedLayerAllowed,
  layerRank,
  type ContextLayer,
  type ScopeRef,
} from './layers.js';
import { compareCodeUnits } from './prefix-stability.js';
import { compareSourceRevisions } from './reconciliation.js';

export const SCORING_VERSION = 'relevance-d3-v1' as const;

export type RelevanceValidityState = 'current' | 'stale' | 'revoked' | 'obsolete' | 'conflict';

/**
 * Pesos iniciais EXPERIMENTAIS configuráveis (35/25/15/15/10).
 * Não representam dogma — devem ser recalibrados via benchmark comparativo.
 */
export interface RelevanceWeights {
  readonly task_deps: number;
  readonly lexical_entities: number;
  readonly novelty_redundancy: number;
  readonly recency_validity: number;
  readonly cost_efficiency: number;
}

export const DEFAULT_RELEVANCE_WEIGHTS: RelevanceWeights = {
  task_deps: 0.35,
  lexical_entities: 0.25,
  novelty_redundancy: 0.15,
  recency_validity: 0.15,
  cost_efficiency: 0.1,
};

export interface RelevanceSignalScores {
  readonly task_relevance: number;
  readonly lexical_bm25: number;
  readonly entity_ref_match: number;
  readonly task_spec_dependency: number;
  readonly logos_relation: number;
  readonly novelty: number;
  readonly redundancy_penalty: number;
  readonly recency: number;
  readonly revision_validity: number;
  readonly estimated_cost: number;
}

export interface RelevanceFamilyScores {
  readonly task_deps: number;
  readonly lexical_entities: number;
  readonly novelty_redundancy: number;
  readonly recency_validity: number;
  readonly cost_efficiency: number;
}

export interface RelevanceCandidate {
  readonly item_id: string;
  readonly ref: string;
  readonly layer: ContextLayer;
  readonly scope: ScopeRef;
  readonly text: string;
  readonly source_revision: string;
  readonly digest?: string | undefined;
  readonly validity: RelevanceValidityState;
  readonly untrusted_data: boolean;
  readonly authorized?: boolean | undefined;
  readonly estimated_tokens: number;
  readonly turn_distance?: number | undefined;
  readonly depends_on_refs?: readonly string[] | undefined;
  readonly entity_refs?: readonly string[] | undefined;
  readonly logos_relations?: readonly string[] | undefined;
}

export interface RelevancePreFilterExclusion {
  readonly item_id: string;
  readonly ref: string;
  readonly reason:
    | 'scope_mismatch'
    | 'unauthorized'
    | 'untrusted_l0_forbidden'
    | 'revoked_item'
    | 'obsolete_item'
    | 'conflict_item';
}

export interface RankedRelevanceItem {
  readonly item_id: string;
  readonly ref: string;
  readonly layer: ContextLayer;
  readonly source_revision: string;
  readonly estimated_tokens: number;
  readonly scoring_version: typeof SCORING_VERSION;
  readonly signal_scores: RelevanceSignalScores;
  readonly family_scores: RelevanceFamilyScores;
  readonly total_score: number;
  readonly tie_break_key: readonly [number, number, string, number, string, string];
  readonly decision_reason: string;
  readonly pinned_l0: boolean;
}

export interface RankRelevanceInput {
  readonly query: string;
  readonly scope: ScopeRef;
  readonly candidates: readonly RelevanceCandidate[];
  readonly taskSpecDeps?: readonly string[] | undefined;
  readonly targetEntities?: readonly string[] | undefined;
  readonly activeLogosEntities?: readonly string[] | undefined;
  readonly admittedDigests?: readonly string[] | undefined;
  readonly admittedTexts?: readonly string[] | undefined;
  readonly weights?: RelevanceWeights | undefined;
  readonly maxCostTokens?: number | undefined;
}

export interface RankRelevanceResult {
  readonly scoring_version: typeof SCORING_VERSION;
  readonly weights_used: RelevanceWeights;
  readonly retained_l0: readonly RankedRelevanceItem[];
  readonly ranked: readonly RankedRelevanceItem[];
  readonly excluded: readonly RelevancePreFilterExclusion[];
}

const TOKEN_SPLIT_RE = /[^a-z0-9_.:/-]+/i;

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function tokenize(text: string): string[] {
  const lowered = text.toLowerCase();
  const parts = lowered.split(TOKEN_SPLIT_RE);
  const out: string[] = [];
  for (const part of parts) {
    if (part.length >= 2) {
      out.push(part);
    }
  }
  return out;
}

function jaccardSimilarity(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function normalizeWeights(weights: RelevanceWeights): RelevanceWeights {
  const sum =
    weights.task_deps +
    weights.lexical_entities +
    weights.novelty_redundancy +
    weights.recency_validity +
    weights.cost_efficiency;
  if (!Number.isFinite(sum) || sum <= 0) {
    return DEFAULT_RELEVANCE_WEIGHTS;
  }
  return {
    task_deps: round6(weights.task_deps / sum),
    lexical_entities: round6(weights.lexical_entities / sum),
    novelty_redundancy: round6(weights.novelty_redundancy / sum),
    recency_validity: round6(weights.recency_validity / sum),
    cost_efficiency: round6(weights.cost_efficiency / sum),
  };
}

function computeBm25Raw(
  queryTerms: readonly string[],
  docFreqs: ReadonlyMap<string, number>,
  docCount: number,
  docTerms: readonly string[],
  avgDocLen: number,
): number {
  if (queryTerms.length === 0 || docTerms.length === 0 || docCount === 0) return 0;
  const k1 = 1.2;
  const b = 0.75;
  const tf = new Map<string, number>();
  for (const term of docTerms) {
    tf.set(term, (tf.get(term) ?? 0) + 1);
  }
  const uniqueQuery = new Set(queryTerms);
  const safeAvg = avgDocLen > 0 ? avgDocLen : 1;
  let score = 0;
  for (const q of uniqueQuery) {
    const freq = tf.get(q) ?? 0;
    if (freq === 0) continue;
    const df = docFreqs.get(q) ?? 0;
    const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5));
    const denom = freq + k1 * (1 - b + b * (docTerms.length / safeAvg));
    score += idf * ((freq * (k1 + 1)) / denom);
  }
  return score;
}

function preFilterCandidate(
  candidate: RelevanceCandidate,
  scope: ScopeRef,
): RelevancePreFilterExclusion | null {
  if (!isScopeEqual(candidate.scope, scope)) {
    return { item_id: candidate.item_id, ref: candidate.ref, reason: 'scope_mismatch' };
  }
  if (candidate.authorized === false) {
    return { item_id: candidate.item_id, ref: candidate.ref, reason: 'unauthorized' };
  }
  if (!isUntrustedLayerAllowed(candidate.layer, candidate.untrusted_data)) {
    return { item_id: candidate.item_id, ref: candidate.ref, reason: 'untrusted_l0_forbidden' };
  }
  if (candidate.validity === 'revoked') {
    return { item_id: candidate.item_id, ref: candidate.ref, reason: 'revoked_item' };
  }
  if (candidate.validity === 'obsolete') {
    return { item_id: candidate.item_id, ref: candidate.ref, reason: 'obsolete_item' };
  }
  if (candidate.validity === 'conflict') {
    return { item_id: candidate.item_id, ref: candidate.ref, reason: 'conflict_item' };
  }
  return null;
}

function compareRankedItems(a: RankedRelevanceItem, b: RankedRelevanceItem): number {
  if (a.total_score !== b.total_score) return b.total_score - a.total_score;
  const rankDiff = layerRank(a.layer) - layerRank(b.layer);
  if (rankDiff !== 0) return rankDiff;
  const revCmp = compareSourceRevisions(a.source_revision, b.source_revision);
  if (revCmp !== null && revCmp !== 0) return -revCmp;
  const revStrCmp = compareCodeUnits(b.source_revision, a.source_revision);
  if (revStrCmp !== 0) return revStrCmp;
  if (a.estimated_tokens !== b.estimated_tokens) return a.estimated_tokens - b.estimated_tokens;
  const refCmp = compareCodeUnits(a.ref, b.ref);
  if (refCmp !== 0) return refCmp;
  return compareCodeUnits(a.item_id, b.item_id);
}

export function rankByRelevanceD3(input: RankRelevanceInput): RankRelevanceResult {
  const weightsUsed = normalizeWeights(input.weights ?? DEFAULT_RELEVANCE_WEIGHTS);
  const excluded: RelevancePreFilterExclusion[] = [];
  const eligible: RelevanceCandidate[] = [];

  // Passo 1 (obrigatório ANTES de qualquer score): segurança, escopo, trust e frescor.
  for (const candidate of input.candidates) {
    const exclusion = preFilterCandidate(candidate, input.scope);
    if (exclusion) {
      excluded.push(exclusion);
      continue;
    }
    eligible.push(candidate);
  }

  const queryTerms = tokenize(input.query);
  const queryTermSet = new Set(queryTerms);
  const taskDepSet = new Set(input.taskSpecDeps ?? []);
  const targetEntitySet = new Set((input.targetEntities ?? []).map((e) => e.toLowerCase()));
  const logosSet = new Set((input.activeLogosEntities ?? []).map((e) => e.toLowerCase()));
  const admittedDigestSet = new Set(input.admittedDigests ?? []);
  const admittedTokenSets = (input.admittedTexts ?? []).map((t) => new Set(tokenize(t)));

  // Estatísticas globais determinísticas do lote elegível para BM25.
  const docsTokens = eligible.map((c) => tokenize(`${c.ref} ${c.text}`));
  const docCount = docsTokens.length;
  const avgDocLen =
    docCount > 0 ? docsTokens.reduce((acc, tokens) => acc + tokens.length, 0) / docCount : 1;
  const docFreqs = new Map<string, number>();
  for (const tokens of docsTokens) {
    const unique = new Set(tokens);
    for (const term of unique) {
      docFreqs.set(term, (docFreqs.get(term) ?? 0) + 1);
    }
  }

  const rawBm25Scores = eligible.map((_, idx) =>
    computeBm25Raw(queryTerms, docFreqs, docCount, docsTokens[idx] ?? [], avgDocLen),
  );
  const maxBm25 = rawBm25Scores.reduce((acc, val) => (val > acc ? val : acc), 0);

  const maxCost =
    input.maxCostTokens !== undefined && input.maxCostTokens > 0
      ? input.maxCostTokens
      : Math.max(1, ...eligible.map((c) => c.estimated_tokens));

  // Detecta duplicidade lexical entre candidatos para penalidade determinística de redundância.
  const candidateTokenSets = docsTokens.map((tokens) => new Set(tokens));

  const scoredItems: RankedRelevanceItem[] = eligible.map((candidate, idx) => {
    const candTokens = candidateTokenSets[idx] ?? new Set<string>();
    const overlapWithQuery =
      queryTermSet.size === 0 ? 0 : jaccardSimilarity(queryTermSet, candTokens);
    const termCoverage =
      queryTermSet.size === 0
        ? 0
        : [...queryTermSet].filter((t) => candTokens.has(t)).length / queryTermSet.size;
    const taskRelevance = clamp01(0.65 * termCoverage + 0.35 * overlapWithQuery);

    const bm25Norm = maxBm25 > 0 ? clamp01((rawBm25Scores[idx] ?? 0) / maxBm25) : 0;

    let entityHits = 0;
    const entityRefsLower = (candidate.entity_refs ?? []).map((e) => e.toLowerCase());
    if (targetEntitySet.size > 0) {
      for (const target of targetEntitySet) {
        if (
          entityRefsLower.includes(target) ||
          candidate.ref.toLowerCase().includes(target) ||
          candTokens.has(target)
        ) {
          entityHits += 1;
        }
      }
    }
    const entityRefMatch =
      targetEntitySet.size > 0 ? clamp01(entityHits / targetEntitySet.size) : 0;

    const taskSpecDep =
      taskDepSet.has(candidate.ref) ||
      (candidate.depends_on_refs ?? []).some((d) => taskDepSet.has(d))
        ? 1
        : 0;

    let logosRelation = 0;
    if (logosSet.size > 0) {
      const candLogos = (candidate.logos_relations ?? []).map((r) => r.toLowerCase());
      const matches = candLogos.filter((r) => logosSet.has(r)).length;
      if (matches > 0) {
        logosRelation = clamp01(matches / Math.max(1, candLogos.length));
      }
    }

    let maxRedundancy = 0;
    if (candidate.digest && admittedDigestSet.has(candidate.digest)) {
      maxRedundancy = 1;
    } else {
      for (const admittedSet of admittedTokenSets) {
        const sim = jaccardSimilarity(candTokens, admittedSet);
        if (sim > maxRedundancy) maxRedundancy = sim;
      }
    }
    const novelty = clamp01(1 - maxRedundancy);
    const redundancyPenalty = clamp01(maxRedundancy);

    const turnDist = Math.max(0, candidate.turn_distance ?? 0);
    const recency = clamp01(1 / (1 + 0.25 * turnDist));
    const revisionValidity = candidate.validity === 'current' ? 1 : 0.4;

    const costEfficiency = clamp01(1 - Math.min(1, candidate.estimated_tokens / maxCost));

    const signalScores: RelevanceSignalScores = {
      task_relevance: round6(taskRelevance),
      lexical_bm25: round6(bm25Norm),
      entity_ref_match: round6(entityRefMatch),
      task_spec_dependency: round6(taskSpecDep),
      logos_relation: round6(logosRelation),
      novelty: round6(novelty),
      redundancy_penalty: round6(redundancyPenalty),
      recency: round6(recency),
      revision_validity: round6(revisionValidity),
      estimated_cost: round6(costEfficiency),
    };

    const familyScores: RelevanceFamilyScores = {
      task_deps: round6(
        clamp01(0.5 * taskRelevance + 0.3 * taskSpecDep + 0.2 * logosRelation),
      ),
      lexical_entities: round6(clamp01(0.6 * bm25Norm + 0.4 * entityRefMatch)),
      novelty_redundancy: round6(clamp01(novelty - 0.5 * redundancyPenalty)),
      recency_validity: round6(clamp01(0.5 * recency + 0.5 * revisionValidity)),
      cost_efficiency: round6(costEfficiency),
    };

    const totalScore = round6(
      clamp01(
        weightsUsed.task_deps * familyScores.task_deps +
          weightsUsed.lexical_entities * familyScores.lexical_entities +
          weightsUsed.novelty_redundancy * familyScores.novelty_redundancy +
          weightsUsed.recency_validity * familyScores.recency_validity +
          weightsUsed.cost_efficiency * familyScores.cost_efficiency,
      ),
    );

    const pinnedL0 = candidate.layer === 'L0';
    const decisionReason = pinnedL0
      ? 'l0_pinned_inviolable'
      : `ranked:${SCORING_VERSION}:score=${totalScore.toFixed(4)}`;

    return {
      item_id: candidate.item_id,
      ref: candidate.ref,
      layer: candidate.layer,
      source_revision: candidate.source_revision,
      estimated_tokens: candidate.estimated_tokens,
      scoring_version: SCORING_VERSION,
      signal_scores: signalScores,
      family_scores: familyScores,
      total_score: totalScore,
      tie_break_key: [
        totalScore,
        layerRank(candidate.layer),
        candidate.source_revision,
        candidate.estimated_tokens,
        candidate.ref,
        candidate.item_id,
      ],
      decision_reason: decisionReason,
      pinned_l0: pinnedL0,
    };
  });

  // L0 selado é sempre retido, independentemente do score.
  const retainedL0 = scoredItems.filter((item) => item.pinned_l0).sort(compareRankedItems);
  const ranked = scoredItems.filter((item) => !item.pinned_l0).sort(compareRankedItems);

  return {
    scoring_version: SCORING_VERSION,
    weights_used: weightsUsed,
    retained_l0: retainedL0,
    ranked,
    excluded,
  };
}
