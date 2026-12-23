import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();

const FROZEN_R0_SHA256: Readonly<Record<string, string>> = {
  'contracts/r05.envelope.v1.schema.json':
    '6e82b2fe0d240cad3ce9c607bedd3029dd8e2774decab959fbbe6d40f98dc7d9',
  'contracts/aether.context-request.v1.schema.json':
    '4d8d8da42691608944ad2b0373bd954c52fa14cc681de1c79802cfaf63f2802c',
  'contracts/aether.context-projection.v1.schema.json':
    'c5269f6c9372c5ffa4ce5c41387b5734f8cd9658ee4c90ef9b0764c30a542351',
  'contracts/aether.hook-envelope.v1.schema.json':
    'da882c5646b438162ea7279e8b1987e09a979401c797b286eda83e06e6b5d603',
  'contracts/aether.metric-event.v1.schema.json':
    '8735edd6e15b837b34880f07f60c5ee353ba488ee180e69cc5fa1c25e66fd4d9',
  'contracts/external/themis.task-handoff.v3.schema.json':
    'eb59132db615d5a68a1a12697889d77e9123b8c6038a0f4132110d01cd22f9c9',
  'contracts/external/themis.task-authorization.v3.schema.json':
    'ac5acda3a783533b134677cc8d3c25153253e006903b77e157e49b377c6dd849',
  'contracts/external/metis.contribution.v1.schema.json':
    '366789f384e3ea9017062f86055ba19e0a3add2f8ae764750b1b01e2e68b6126',
  'contracts/external/logos.ontology-projection.v1.schema.json':
    '9f6ca3c7e17be365ed40d20b0672ababbb6b972773aa9a7d0b8a729617d77516',
};

const VALID_SHA = `sha256:${'a'.repeat(64)}`;

describe('R4.1 additive schemas conformance & frozen R0 SHA-256 proof (AT-4115, AT-4123, AT-4126)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);

  it('preserves all 9 frozen R0 v1 schemas byte-for-byte via SHA-256', () => {
    for (const [relPath, expectedHash] of Object.entries(FROZEN_R0_SHA256)) {
      const content = readFileSync(resolve(ROOT, relPath));
      const actualHash = createHash('sha256').update(content).digest('hex');
      expect(actualHash, `Frozen R0 schema mutated: ${relPath}`).toBe(expectedHash);
    }
  });

  it('validates aether.ChunkDescriptor/v1 strictly and rejects extra/invalid properties', () => {
    const valid = {
      schema: 'aether.ChunkDescriptor/v1',
      chunk_id: 'art-1:v1:c0:aaaaaaaaaaaa',
      artifact_id: 'art-1',
      artifact_ref: 'doc:guide',
      source_revision: 'v1',
      content_digest: VALID_SHA,
      chunk_index: 0,
      boundary_type: 'section',
      heading_path: ['Manual', 'Capítulo 1'],
      byte_start: 0,
      byte_end: 120,
      line_start: 1,
      line_end: 5,
      estimated_tokens: 30,
      untrusted_data: true,
      status: 'pending',
      depends_on_chunks: [],
      restore_uri: 'doc:guide@v1#chunk=0',
    };
    expect(validator.validate('aether.ChunkDescriptor/v1', valid).valid).toBe(true);
    expect(validator.validate('aether.ChunkDescriptor/v1', { ...valid, extra: 1 }).valid).toBe(
      false,
    );
    expect(
      validator.validate('aether.ChunkDescriptor/v1', { ...valid, boundary_type: 'unknown' }).valid,
    ).toBe(false);
    expect(validator.validate('aether.ChunkDescriptor/v1', { ...valid, line_start: 0 }).valid).toBe(
      false,
    );
  });

  it('validates aether.ArtifactAdmissionPlan/v1 strictly and forbids L0 assignment', () => {
    const valid = {
      schema: 'aether.ArtifactAdmissionPlan/v1',
      plan_id: 'plan-1',
      artifact_id: 'art-1',
      artifact_ref: 'doc:guide',
      source_revision: 'v1',
      decision: 'SELECTIVE',
      reason: 'selective_retrieval_focused_query',
      full_analysis_complete: false,
      coverage_scope: 'partial',
      assigned_layer: 'L3',
      injection_risk_detected: false,
      selected_chunk_ids: ['art-1:v1:c0:aaaaaaaaaaaa'],
      coverage: {
        total_chunks: 2,
        processed_count: 1,
        pending_count: 1,
        invalidated_count: 0,
        processed_ids: ['art-1:v1:c0:aaaaaaaaaaaa'],
        pending_ids: ['art-1:v1:c1:bbbbbbbbbbbb'],
        invalidated_ids: [],
      },
      batches: [
        {
          batch_index: 0,
          chunk_ids: ['art-1:v1:c0:aaaaaaaaaaaa'],
          estimated_tokens: 30,
          status: 'processed',
        },
      ],
      estimated_total_tokens: 60,
      budget_snapshot: {
        available_b: 100_000,
        soft_ceiling: 75_000,
        effective_l3_budget: 25_000,
        pressure_ratio: 0.4,
        framing_mode: 'per_item',
      },
      untrusted_data: true,
    };
    expect(validator.validate('aether.ArtifactAdmissionPlan/v1', valid).valid).toBe(true);
    expect(
      validator.validate('aether.ArtifactAdmissionPlan/v1', { ...valid, assigned_layer: 'L0' })
        .valid,
    ).toBe(false);
    expect(
      validator.validate('aether.ArtifactAdmissionPlan/v1', { ...valid, extra_field: true }).valid,
    ).toBe(false);
  });

  it('validates aether.MaterializedContext/v1 enforcing literal UNKNOWN cache metrics', () => {
    const valid = {
      schema: 'aether.MaterializedContext/v1',
      materialization_id: 'mat-1',
      session_id: 'sess-1',
      request_id: 'req-1',
      projection_revision: 1,
      model_id: 'claude-sonnet-4',
      system_instructions_digest: VALID_SHA,
      tool_schemas_digest: VALID_SHA,
      message_order_digest: VALID_SHA,
      internal_prefix_digest: VALID_SHA,
      materialized_prefix_digest: VALID_SHA,
      tail_messages_digest: VALID_SHA,
      full_payload_digest: VALID_SHA,
      internal_prefix_intact: true,
      materialized_prefix_intact: false,
      prefix_renewal_reason: null,
      drift_causes: ['dynamic_system_instructions'],
      provider_cache_effectiveness: {
        cache_read: 'UNKNOWN',
        cache_write: 'UNKNOWN',
      },
      messages: [
        {
          role: 'system',
          content_digest: VALID_SHA,
          layer: 'system',
          untrusted_data: false,
        },
      ],
      simulated: true,
    };
    expect(validator.validate('aether.MaterializedContext/v1', valid).valid).toBe(true);
    expect(
      validator.validate('aether.MaterializedContext/v1', {
        ...valid,
        provider_cache_effectiveness: { cache_read: 0, cache_write: 'UNKNOWN' },
      }).valid,
    ).toBe(false);
    expect(validator.validate('aether.MaterializedContext/v1', { ...valid, foo: 'bar' }).valid).toBe(
      false,
    );
  });

  it('validates aether.ComparativeBenchmarkReport/v1 strictly (4 strategies x 12 dimensions)', () => {
    const strategies = [
      'global_ceiling',
      'aimd_enforced',
      'proportional_budget',
      'proportional_plus_relevance',
    ] as const;

    const valid = {
      schema: 'aether.ComparativeBenchmarkReport/v1',
      run_timestamp: '2026-12-23T12:00:00Z',
      determinism: 'D3',
      workload_fixtures: ['assets/benchmarks/session-pressure-01.json'],
      strategies: strategies.map((strategy) => ({
        strategy,
        dimensions: {
          active_tokens: { origin: 'estimated', total_tokens: 1000 },
          layer_tokens: { origin: 'estimated', L0: 200, L1: 200, L2: 200, L3: 400 },
          lacuna_and_pressure: {
            origin: 'estimated',
            available_b: 10000,
            lacuna_free_tokens: 9000,
            pressure_ratio: 0.1,
            cwnd_l3_violations: strategy === 'global_ceiling' ? 2 : 0,
          },
          output_reduction: { origin: 'estimated', snip_ratio: 0.4, rtk_ratio: 0.55 },
          restore_activity: { origin: 'observed', restore_count: 1, restore_rate: 0.2 },
          freshness_and_revocation: {
            origin: 'observed',
            revocation_blocked: true,
            stale_items_reconciled: 1,
            side_effects_replayed: 0,
          },
          internal_prefix_stability: { origin: 'observed', intact: true },
          materialized_prefix_stability: {
            origin: 'simulated',
            intact: true,
            drift_causes: [],
          },
          provider_cache_effectiveness: {
            origin: 'UNKNOWN',
            cache_read: 'UNKNOWN',
            cache_write: 'UNKNOWN',
          },
          selection_quality: {
            origin: 'simulated',
            critical_recall: 0.9,
            scoring_version: 'relevance-d3-v1',
          },
          large_artifact_coverage: {
            origin: 'observed',
            processed: 4,
            pending: 0,
            invalidated: 0,
            full_analysis_complete: true,
          },
          local_operational_cost: {
            origin: 'observed',
            cold_start_ms: 4.5,
            total_latency_ms: 12.5,
            p95_stage_latency_ms: 4.2,
            rss_bytes: 60_000_000,
            heap_used_bytes: 20_000_000,
            ntfs_retry_count: 0,
            dedup_hit_rate: 0.5,
          },
        },
      })),
      pressure_replay: {
        turns_executed: 5,
        peak_window_state: 'MICRO_PRESSURE',
        final_window_state: 'FLOW_NORMAL',
        micro_fold_count: 1,
        initial_cwnd_l3: 134_265,
        min_cwnd_l3: 66_500,
        final_cwnd_l3: 69_377,
        final_ssthresh_l3: 66_500,
        available_b_persisted: 191_808,
        prefix_intact: true,
        transitions: [
          {
            turn: 1,
            event: 'session.start',
            window_state: 'FLOW_NORMAL',
            action: 'additive_increase',
            cwnd_l3: 132_000,
            ssthresh_l3: 134_265,
            used_tokens: 1_200,
            micro_folded: false,
            cache_prefix_intact: true,
          },
        ],
      },
      comparison_summary: {
        cwnd_l3_violations_baseline: 2,
        cwnd_l3_violations_aimd: 0,
        strategy_order: [...strategies],
      },
    };
    expect(validator.validate('aether.ComparativeBenchmarkReport/v1', valid).valid).toBe(true);
    // Observable local operational metrics accept literal "UNKNOWN" without coercion to 0.
    const withUnknownLocal = {
      ...valid,
      strategies: valid.strategies.map((entry) => ({
        ...entry,
        dimensions: {
          ...entry.dimensions,
          local_operational_cost: {
            origin: 'observed',
            cold_start_ms: 'UNKNOWN',
            total_latency_ms: 'UNKNOWN',
            p95_stage_latency_ms: 'UNKNOWN',
            rss_bytes: 'UNKNOWN',
            heap_used_bytes: 'UNKNOWN',
            ntfs_retry_count: 0,
            dedup_hit_rate: 'UNKNOWN',
          },
        },
      })),
    };
    expect(validator.validate('aether.ComparativeBenchmarkReport/v1', withUnknownLocal).valid).toBe(
      true,
    );
    expect(
      validator.validate('aether.ComparativeBenchmarkReport/v1', {
        ...valid,
        strategies: valid.strategies.slice(0, 3),
      }).valid,
    ).toBe(false);
    expect(
      validator.validate('aether.ComparativeBenchmarkReport/v1', { ...valid, extra: 1 }).valid,
    ).toBe(false);
  });
});
