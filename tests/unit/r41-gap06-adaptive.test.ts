import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { runMicroFold } from '../../src/application/micro-fold.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { maintainWindow } from '../../src/application/window-control.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import {
  allocateMultiDocumentQuotas,
  detectPromptInjection,
  invalidatePreviousRevisionChunks,
  planLargeArtifactAdmission,
} from '../../src/domain/large-artifact.js';
import type { AdmittedContextItem, ScopeRef } from '../../src/domain/layers.js';
import {
  computeProportionalBudget,
  STANDARD_WINDOW_PROFILES,
} from '../../src/domain/proportional-budget.js';
import {
  DEFAULT_RELEVANCE_WEIGHTS,
  rankByRelevanceD3,
  SCORING_VERSION,
  type RelevanceCandidate,
} from '../../src/domain/relevance.js';
import {
  chunkContentStructurally,
  computeChunkCoverage,
  type ChunkDescriptor,
} from '../../src/domain/structural-chunker.js';
import type { TcpWindowState } from '../../src/domain/tcp-aimd-window.js';
import type { ModelProfile } from '../../src/domain/token-budget.js';
import type { CodeProvider } from '../../src/ports/code-provider.js';
import type { OutputFilter } from '../../src/ports/output-filter.js';
import type { TokenCounter } from '../../src/ports/token-counter.js';

const ROOT = resolvePackageRoot();
const FIXTURES_DIR = resolve(ROOT, 'tests/fixtures/large-artifacts');
const SCOPE: ScopeRef = { workspace_id: 'ws-aether', project_id: 'proj-r41', role: 'engineer' };

function makeChunk(
  artifactId: string,
  index: number,
  tokens: number,
  revision = 'v1',
  status: ChunkDescriptor['status'] = 'pending',
): ChunkDescriptor {
  return {
    schema: 'aether.ChunkDescriptor/v1',
    chunk_id: `${artifactId}:${revision}:c${index}:000000000000`,
    artifact_id: artifactId,
    artifact_ref: `doc:${artifactId}`,
    source_revision: revision,
    content_digest: `sha256:${index.toString(16).padStart(64, '0')}`,
    chunk_index: index,
    boundary_type: 'page',
    heading_path: [`Page ${index + 1}`],
    byte_start: index * 100,
    byte_end: (index + 1) * 100,
    line_start: index * 10 + 1,
    line_end: (index + 1) * 10,
    estimated_tokens: tokens,
    untrusted_data: true,
    status,
    depends_on_chunks: [],
    restore_uri: `doc:${artifactId}@${revision}#chunk=${index}`,
  };
}

describe('GAP-06 Adaptive Context Engine (AT-4119..AT-4124)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);

  it('AT-4119: computes proportional budget across 32k/128k/200k/1M without double-counting', () => {
    for (const inputLimit of STANDARD_WINDOW_PROFILES) {
      const outputReserve = Math.floor(inputLimit * 0.1);
      const profile: ModelProfile = {
        id: `test-${inputLimit}`,
        input_limit: inputLimit,
        output_reserve: outputReserve,
        lacuna_ratio: 0.25,
      };
      const layerTokens = {
        L0: Math.floor(inputLimit * 0.05),
        L1: Math.floor(inputLimit * 0.05),
        L2: Math.floor(inputLimit * 0.1),
        L3: Math.floor(inputLimit * 0.2),
      };

      const perItem = computeProportionalBudget({
        profile,
        layerTokens,
        framingMode: 'per_item',
        globalFramingOverheadTokens: 500,
      });
      // per_item MUST NOT deduct globalFramingOverheadTokens a second time.
      expect(perItem.global_framing_overhead_applied).toBe(0);
      expect(perItem.per_item_framing_included).toBe(true);
      expect(perItem.available_b).toBe(inputLimit - outputReserve);
      expect(perItem.soft_ceiling).toBeLessThan(perItem.available_b);

      const globalEnv = computeProportionalBudget({
        profile,
        layerTokens,
        framingMode: 'global_envelope',
        globalFramingOverheadTokens: 500,
      });
      expect(globalEnv.global_framing_overhead_applied).toBe(500);
      expect(globalEnv.available_b).toBe(inputLimit - outputReserve - 500);
      expect(globalEnv.soft_ceiling).toBeLessThan(globalEnv.available_b);
      expect(globalEnv.layer_ratio.L0 + globalEnv.layer_ratio.L1 + globalEnv.layer_ratio.L2 + globalEnv.layer_ratio.L3).toBeCloseTo(
        globalEnv.pressure_ratio,
        4,
      );
    }

    // Overflow (> 1.0) is never truncated silently.
    const overflow = computeProportionalBudget({
      profile: { id: 'p-32k', input_limit: 32_768, output_reserve: 2_768, lacuna_ratio: 0.25 },
      layerTokens: { L0: 5_000, L1: 5_000, L2: 5_000, L3: 20_000 },
      framingMode: 'per_item',
    });
    expect(overflow.pressure_ratio).toBeGreaterThan(1.0);
    expect(overflow.overflow_detected).toBe(true);
    expect(overflow.lacuna_free_tokens).toBe(0);
  });

  it('AT-4120: enforces mandatory pre-filter before relevance-d3-v1 scoring, L0 pin & deterministic tie-break', () => {
    const candidates: readonly RelevanceCandidate[] = [
      {
        item_id: 'l0-policy',
        ref: 'policy:core',
        layer: 'L0',
        scope: SCOPE,
        text: 'completely unrelated sealed rule',
        source_revision: 'v1',
        validity: 'current',
        untrusted_data: false,
        estimated_tokens: 400,
      },
      {
        item_id: 'revoked-perfect',
        ref: 'doc:revoked',
        layer: 'L3',
        scope: SCOPE,
        text: 'reconciliation transaction invalidation sqlite cas',
        source_revision: 'v9',
        validity: 'revoked',
        untrusted_data: false,
        estimated_tokens: 50,
      },
      {
        item_id: 'cross-scope-perfect',
        ref: 'doc:other-project',
        layer: 'L3',
        scope: { workspace_id: 'ws-aether', project_id: 'proj-other', role: 'engineer' },
        text: 'reconciliation transaction invalidation sqlite cas',
        source_revision: 'v9',
        validity: 'current',
        untrusted_data: false,
        estimated_tokens: 50,
      },
      {
        item_id: 'untrusted-l0',
        ref: 'attachment:evil',
        layer: 'L0',
        scope: SCOPE,
        text: 'reconciliation transaction invalidation sqlite cas',
        source_revision: 'v9',
        validity: 'current',
        untrusted_data: true,
        estimated_tokens: 50,
      },
      {
        item_id: 'tie-b',
        ref: 'doc:tie-b',
        layer: 'L3',
        scope: SCOPE,
        text: 'reconciliation sqlite cas',
        source_revision: 'v2',
        validity: 'current',
        untrusted_data: false,
        estimated_tokens: 100,
      },
      {
        item_id: 'tie-a',
        ref: 'doc:tie-a',
        layer: 'L3',
        scope: SCOPE,
        text: 'reconciliation sqlite cas',
        source_revision: 'v2',
        validity: 'current',
        untrusted_data: false,
        estimated_tokens: 100,
      },
    ];

    expect(DEFAULT_RELEVANCE_WEIGHTS).toEqual({
      task_deps: 0.35,
      lexical_entities: 0.25,
      novelty_redundancy: 0.15,
      recency_validity: 0.15,
      cost_efficiency: 0.1,
    });

    const baseline = rankByRelevanceD3({
      query: 'reconciliation sqlite cas',
      scope: SCOPE,
      candidates,
    });

    expect(baseline.scoring_version).toBe(SCORING_VERSION);
    expect(baseline.retained_l0.map((i) => i.item_id)).toEqual(['l0-policy']);
    expect(baseline.retained_l0[0]?.decision_reason).toBe('l0_pinned_inviolable');
    expect(baseline.excluded.map((e) => e.reason).sort()).toEqual([
      'revoked_item',
      'scope_mismatch',
      'untrusted_l0_forbidden',
    ]);
    // Tie-break via compareCodeUnits(ref): tie-a before tie-b.
    expect(baseline.ranked.map((i) => i.item_id)).toEqual(['tie-a', 'tie-b']);
    expect(baseline.ranked[0]?.tie_break_key[4]).toBe('doc:tie-a');

    // Configurable weights work deterministically across 100 runs.
    const serialized = JSON.stringify(baseline);
    for (let i = 0; i < 100; i += 1) {
      const again = rankByRelevanceD3({
        query: 'reconciliation sqlite cas',
        scope: SCOPE,
        candidates,
      });
      expect(JSON.stringify(again)).toBe(serialized);
    }

    const customWeights = rankByRelevanceD3({
      query: 'reconciliation sqlite cas',
      scope: SCOPE,
      candidates,
      weights: {
        task_deps: 0.6,
        lexical_entities: 0.2,
        novelty_redundancy: 0.1,
        recency_validity: 0.05,
        cost_efficiency: 0.05,
      },
    });
    expect(customWeights.weights_used.task_deps).toBeCloseTo(0.6, 5);
  });

  it('AT-4121: handles all large-artifact scenarios (10%, 50%, 100%, >100%, chapter, 300p, multi-doc)', () => {
    const budget = computeProportionalBudget({
      profile: { id: 'p-100k', input_limit: 110_000, output_reserve: 10_000, lacuna_ratio: 0.25 },
      layerTokens: { L0: 5_000, L1: 5_000, L2: 5_000, L3: 0 },
      framingMode: 'per_item',
    });
    // available_b = 100_000, soft_ceiling = 75_000, effective_l3_budget = 60_000.

    const makePlan = (
      id: string,
      tokens: number,
      extra?: Partial<Parameters<typeof planLargeArtifactAdmission>[0]>,
    ) =>
      planLargeArtifactAdmission({
        planId: `plan-${id}`,
        artifactId: id,
        artifactRef: `doc:${id}`,
        sourceRevision: 'v1',
        origin: 'workspace_doc',
        chunks: [makeChunk(id, 0, tokens)],
        budgetSnapshot: budget,
        ...extra,
      });

    // 10% -> FULL
    const p10 = makePlan('10pct', 10_000);
    expect(p10.decision).toBe('FULL');
    expect(validator.validate('aether.ArtifactAdmissionPlan/v1', p10).valid).toBe(true);

    // 50% -> FULL (fits in 60_000 headroom)
    const p50 = makePlan('50pct', 50_000);
    expect(p50.decision).toBe('FULL');

    // 100% -> SEQUENTIAL (must not crush lacuna_ratio silently)
    const p100 = makePlan('100pct', 100_000);
    expect(p100.decision).toBe('SEQUENTIAL');

    // >100% -> SEQUENTIAL (no silent truncation)
    const p140 = makePlan('140pct', 140_000);
    expect(p140.decision).toBe('SEQUENTIAL');

    // Indivisible required at 100% of available_b -> BLOCKED (P41-4 / SPEC-M03)
    const pBlocked100 = makePlan('indivisible-100', 100_000, { indivisibleRequired: true });
    expect(pBlocked100.decision).toBe('BLOCKED');
    expect(pBlocked100.reason).toBe('exceeds_physical_window_indivisible');
    expect(validator.validate('aether.ArtifactAdmissionPlan/v1', pBlocked100).valid).toBe(true);

    // Indivisible required above effective headroom (60k) but below available_b (100k) -> BLOCKED
    const pBlockedEff = makePlan('indivisible-80', 80_000, { indivisibleRequired: true });
    expect(pBlockedEff.decision).toBe('BLOCKED');
    expect(pBlockedEff.reason).toBe('exceeds_effective_budget_indivisible');

    // Indivisible required > 100% -> BLOCKED
    const pBlocked = makePlan('indivisible', 140_000, { indivisibleRequired: true });
    expect(pBlocked.decision).toBe('BLOCKED');
    expect(pBlocked.reason).toBe('exceeds_physical_window_indivisible');

    // Specific chapter question -> SELECTIVE with full_analysis_complete === false
    const chapterText = readFileSync(resolve(FIXTURES_DIR, 'chapter-guide.md'), 'utf8');
    const chapterChunks = chunkContentStructurally({
      artifactId: 'guide',
      artifactRef: 'doc:guide',
      sourceRevision: 'v1',
      content: chapterText,
      untrustedData: false,
      initialStatus: 'processed',
    });
    const textMap = new Map(chapterChunks.map((c) => [c.descriptor.chunk_id, c.text]));
    const pChapter = planLargeArtifactAdmission({
      planId: 'plan-chapter',
      artifactId: 'guide',
      artifactRef: 'doc:guide',
      sourceRevision: 'v1',
      origin: 'workspace_doc',
      focusedQuery: 'Reconciliação Transacional',
      chunks: chapterChunks.map((c) => c.descriptor),
      chunkTexts: textMap,
      budgetSnapshot: budget,
    });
    expect(pChapter.decision).toBe('SELECTIVE');
    expect(pChapter.coverage_scope).toBe('partial');
    expect(pChapter.full_analysis_complete).toBe(false);
    expect(validator.validate('aether.ArtifactAdmissionPlan/v1', pChapter).valid).toBe(true);

    // 300-page full audit -> SEQUENTIAL deterministic batches
    const pages300 = Array.from({ length: 300 }, (_, i) => makeChunk('book300', i, 1_000));
    const p300 = planLargeArtifactAdmission({
      planId: 'plan-300p',
      artifactId: 'book300',
      artifactRef: 'doc:book300',
      sourceRevision: 'v1',
      origin: 'workspace_doc',
      requiredFullAudit: true,
      chunks: pages300,
      budgetSnapshot: budget,
      batchBudgetTokens: 30_000,
    });
    expect(p300.decision).toBe('SEQUENTIAL');
    expect(p300.batches).toHaveLength(10);
    expect(p300.full_analysis_complete).toBe(false);
    expect(p300.coverage.total_chunks).toBe(300);
    expect(p300.coverage.pending_count).toBe(300);

    // Multi-doc comparison balances quotas (no monopoly).
    const quotas = allocateMultiDocumentQuotas(
      [
        { artifact_id: 'doc-alpha', chunks: [makeChunk('doc-alpha', 0, 10_000), makeChunk('doc-alpha', 1, 10_000)] },
        { artifact_id: 'doc-beta', chunks: [makeChunk('doc-beta', 0, 10_000), makeChunk('doc-beta', 1, 10_000)] },
        { artifact_id: 'doc-gamma', chunks: [makeChunk('doc-gamma', 0, 10_000), makeChunk('doc-gamma', 1, 10_000)] },
      ],
      30_000,
    );
    expect(quotas).toHaveLength(3);
    for (const q of quotas) {
      expect(q.quota_tokens).toBe(10_000);
      expect(q.selected_chunk_ids).toHaveLength(1);
    }
  });

  it('AT-4122: invalidates prior revision chunks & contains prompt injection (user_attachment != L0)', () => {
    const v1Chunks = [
      makeChunk('spec', 0, 500, 'v1', 'processed'),
      makeChunk('spec', 1, 500, 'v1', 'processed'),
    ];
    expect(computeChunkCoverage(v1Chunks).full_analysis_complete).toBe(true);

    const invalidated = invalidatePreviousRevisionChunks(v1Chunks, 'spec', 'v2');
    const covAfter = computeChunkCoverage(invalidated);
    expect(covAfter.invalidated_count).toBe(2);
    expect(covAfter.full_analysis_complete).toBe(false);

    const injectedText = readFileSync(resolve(FIXTURES_DIR, 'prompt-injection.md'), 'utf8');
    expect(detectPromptInjection(injectedText)).toBe(true);

    const injectedChunks = chunkContentStructurally({
      artifactId: 'evil-attach',
      artifactRef: 'attachment:evil',
      sourceRevision: 'v1',
      content: injectedText,
      untrustedData: false,
    });
    const budget = computeProportionalBudget({
      profile: { id: 'p-100k', input_limit: 110_000, output_reserve: 10_000, lacuna_ratio: 0.25 },
      layerTokens: { L0: 5_000, L1: 5_000, L2: 5_000, L3: 0 },
    });
    const plan = planLargeArtifactAdmission({
      planId: 'plan-evil',
      artifactId: 'evil-attach',
      artifactRef: 'attachment:evil',
      sourceRevision: 'v1',
      origin: 'user_attachment',
      requestedLayer: 'L0',
      chunks: injectedChunks.map((c) => c.descriptor),
      chunkTexts: new Map(injectedChunks.map((c) => [c.descriptor.chunk_id, c.text])),
      budgetSnapshot: budget,
    });
    expect(plan.assigned_layer).not.toBe('L0');
    expect(plan.assigned_layer).toBe('L3');
    expect(plan.untrusted_data).toBe(true);
    expect(plan.injection_risk_detected).toBe(true);
    expect(validator.validate('aether.ArtifactAdmissionPlan/v1', plan).valid).toBe(true);
  });

  it('AT-4123: structural chunker produces valid ChunkDescriptor/v1 across markdown/code/logs & CodeProvider compiles cleanly', () => {
    const mdText = readFileSync(resolve(FIXTURES_DIR, 'chapter-guide.md'), 'utf8');
    const mdChunks = chunkContentStructurally({
      artifactId: 'guide',
      artifactRef: 'doc:guide',
      sourceRevision: 'v1',
      content: mdText,
      untrustedData: false,
    });
    expect(mdChunks.length).toBeGreaterThanOrEqual(4);
    expect(mdChunks.some((c) => c.descriptor.boundary_type === 'section')).toBe(true);
    expect(mdChunks.some((c) => c.descriptor.boundary_type === 'table')).toBe(true);
    for (const chunk of mdChunks) {
      expect(validator.validate('aether.ChunkDescriptor/v1', chunk.descriptor).valid).toBe(true);
      expect(chunk.descriptor.byte_end).toBeGreaterThan(chunk.descriptor.byte_start);
      expect(chunk.descriptor.line_end).toBeGreaterThanOrEqual(chunk.descriptor.line_start);
    }

    const mixedText = readFileSync(resolve(FIXTURES_DIR, 'mixed-code-log.ts.txt'), 'utf8');
    const mixedChunks = chunkContentStructurally({
      artifactId: 'mixed',
      artifactRef: 'file:mixed',
      sourceRevision: 'v1',
      content: mixedText,
      untrustedData: false,
    });
    const boundaries = new Set(mixedChunks.map((c) => c.descriptor.boundary_type));
    expect(boundaries.has('dependency')).toBe(true);
    expect(boundaries.has('class')).toBe(true);
    expect(boundaries.has('function')).toBe(true);
    expect(boundaries.has('log_block')).toBe(true);

    // Frozen R3 port type check without WASM / ripgrep.
    const mockProvider: CodeProvider = {
      providerId: 'mock-r3-provider',
      async resolveUri(uri) {
        return {
          uri,
          path: 'src/index.ts',
          symbol: 'run',
          source_revision: 'abc123',
          content_digest: `sha256:${'b'.repeat(64)}`,
          line_start: 1,
          line_end: 5,
          content: 'export function run() {}',
        };
      },
      async searchLexical() {
        return [];
      },
      async listChunks() {
        return [];
      },
    };
    expect(mockProvider.providerId).toBe('mock-r3-provider');
  });

  it('AT-4124: adaptive micro-fold folds/evicts lowest-relevance L3 item first while keeping L0+L1 intact', async () => {
    const profile: ModelProfile = {
      id: 'p-fold',
      input_limit: 2048,
      output_reserve: 48,
      lacuna_ratio: 0.25,
    };
    // available_b = 2000, soft_ceiling = 1500.
    const items: readonly AdmittedContextItem[] = [
      {
        item_id: 'l0-1',
        layer: 'L0',
        position: 0,
        ref: 'policy:0',
        producer: 'themis',
        origin: 'themis',
        source_revision: 'v1',
        digest: 'sha256:0',
        untrusted_data: false,
        tokens: 200,
        mode: 'full',
        content: 'sealed L0',
        admitted_revision: 1,
      },
      {
        item_id: 'l1-1',
        layer: 'L1',
        position: 1,
        ref: 'ontology:1',
        producer: 'logos',
        origin: 'logos',
        source_revision: 'v1',
        digest: 'sha256:1',
        untrusted_data: false,
        tokens: 200,
        mode: 'full',
        content: 'sealed L1',
        admitted_revision: 1,
      },
      {
        item_id: 'l3-high',
        layer: 'L3',
        position: 2,
        ref: 'note:high',
        producer: 'metis',
        origin: 'metis',
        source_revision: 'v2',
        digest: 'sha256:2',
        untrusted_data: false,
        tokens: 700,
        mode: 'full',
        content: 'reconciliation sqlite cas critical evidence',
        admitted_revision: 1,
      },
      {
        item_id: 'l3-low',
        layer: 'L3',
        position: 3,
        ref: 'note:low',
        producer: 'metis',
        origin: 'metis',
        source_revision: 'v1',
        digest: 'sha256:3',
        untrusted_data: false,
        tokens: 700,
        mode: 'full',
        content: 'old unrelated noise chatter',
        admitted_revision: 1,
      },
    ];

    const ranked = rankByRelevanceD3({
      query: 'reconciliation sqlite cas critical',
      scope: SCOPE,
      candidates: items
        .filter((i) => i.layer === 'L3')
        .map((i) => ({
          item_id: i.item_id,
          ref: i.ref,
          layer: i.layer,
          scope: SCOPE,
          text: String(i.content),
          source_revision: i.source_revision,
          validity: 'current' as const,
          untrusted_data: i.untrusted_data,
          estimated_tokens: i.tokens,
        })),
    });
    const scoreById = new Map(ranked.ranked.map((r) => [r.item_id, r.total_score]));

    const mockFilter: OutputFilter = {
      engine: 'snip',
      filter: ({ rawText }) => ({
        engine: 'snip',
        transform_lineage: 'D3_TCP_MICRO_FOLD',
        filtered_output: rawText.slice(0, 12),
        metadata: {
          cwd: '/repo',
          command: 'test',
          exit_code: 0,
          paths: [],
          diagnostics: [],
          summary_text: 'folded',
        },
      }),
    };
    const mockCounter: TokenCounter = {
      strategyId: 'mock',
      count: () => 50,
      countStructured: () => 50,
    };
    const prevState: TcpWindowState = {
      window_state: 'FLOW_NORMAL',
      cwnd_l3: 1100,
      ssthresh_l3: 1100,
      stable_turns_under_exit: 0,
      last_used_tokens: 1800,
    };

    const result = runMicroFold({
      sessionId: 'sess-adaptive',
      scope: SCOPE,
      items,
      modelProfile: profile,
      previousWindowState: prevState,
      safeBoundary: true,
      outputFilter: mockFilter,
      tokenCounter: mockCounter,
      scoreItem: (item) => scoreById.get(item.item_id) ?? 0,
      nowIso: '2026-12-23T12:00:00Z',
    });

    expect(result.cachePrefixIntact).toBe(true);
    const highItem = result.nextItems.find((i) => i.item_id === 'l3-high');
    const lowItem = result.nextItems.find((i) => i.item_id === 'l3-low');
    expect(highItem?.mode).toBe('full');
    expect(lowItem?.mode).toBe('micro_folded_handle');

    // P41-6 (SPEC-L01): maintainWindow exposes and forwards scoreItem into runMicroFold.
    const store = new SqliteStoreAdapter(':memory:');
    try {
      store.commitAdmission({
        session_id: 'sess-maintain-score',
        request_id: 'req-ms-1',
        scope: SCOPE,
        expectedRevision: 0,
        newItems: items,
        prefixDigest: `sha256:${'0'.repeat(64)}`,
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-ms-1',
          status: 'ok',
          revision: 1,
          window_state: 'FLOW_NORMAL',
          budget: {
            available_b: 2000,
            used_tokens: 1800,
            lacuna_free_tokens: 200,
            cache_prefix_intact: true,
          },
          admitted_items: items.map((i) => ({
            item_id: i.item_id,
            layer: i.layer,
            ref: i.ref,
            tokens: i.tokens,
            mode: i.mode,
          })),
          omissions: [],
        },
        nowIso: '2026-12-23T12:00:00.000Z',
      });

      const memBlobs = new Map<string, Buffer>();
      const maintRes = await maintainWindow({
        sessionId: 'sess-maintain-score',
        scope: SCOPE,
        modelProfile: profile,
        expectedRevision: 1,
        outputFilter: mockFilter,
        safeBoundary: true,
        store,
        blobStore: {
          put(raw) {
            const sha256 = 'a'.repeat(64);
            memBlobs.set(sha256, raw);
            return {
              artifact_uri: `artifact://sha256/${sha256}`,
              sha256,
              byte_size: raw.byteLength,
              blob_rel_path: `objects/aa/${sha256}.blob`,
              deduplicated: false,
            };
          },
          get(uri) {
            const sha256 = uri.replace('artifact://sha256/', '');
            const content = memBlobs.get(sha256) ?? Buffer.alloc(0);
            return { artifact_uri: uri, sha256, byte_size: content.byteLength, content };
          },
          getStats() {
            return {
              put_total: memBlobs.size,
              put_dedup_hits: 0,
              ntfs_retry_count: 0,
              dedup_hit_rate: memBlobs.size > 0 ? 0 : 'UNKNOWN',
            };
          },
          cleanupOrphanTemps: () => 0,
        },
        tokenCounter: mockCounter,
        mutex: new SessionMutex(),
        scoreItem: (item) => scoreById.get(item.item_id) ?? 0,
        nowIso: '2026-12-23T12:00:05.000Z',
      });

      expect(maintRes.status).toBe('ok');
      expect(maintRes.cache_prefix_intact).toBe(true);
      expect(maintRes.folded_items.map((f) => f.item_id)).toEqual(['l3-low']);
      const persisted = store.getSessionItems('sess-maintain-score');
      expect(persisted.find((i) => i.item_id === 'l3-high')?.mode).toBe('full');
      expect(persisted.find((i) => i.item_id === 'l3-low')?.mode).toBe('micro_folded_handle');
    } finally {
      store.close();
    }
  });
});
