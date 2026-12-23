import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SimulatedContextMaterializer } from '../../src/adapters/materializer/simulated-materializer.js';
import {
  materializeAndValidateContext,
  validateToolPairChain,
} from '../../src/application/context-materializer.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type {
  MaterializeMessageInput,
  MaterializeRequest,
} from '../../src/ports/context-materializer.js';

const ROOT = resolvePackageRoot();
const FIXTURES_DIR = join(ROOT, 'tests', 'fixtures', 'cache-stability');

interface BaselineFixture {
  readonly materialization_id: string;
  readonly session_id: string;
  readonly request_id: string;
  readonly projection_revision: number;
  readonly model_id: string;
  readonly system_instructions: string;
  readonly tool_schemas: readonly Record<string, unknown>[];
  readonly internal_prefix_digest: string;
  readonly internal_prefix_intact: boolean;
  readonly prefix_renewal_reason: string | null;
  readonly host_compacted: boolean;
  readonly messages: readonly MaterializeMessageInput[];
}

interface ScenarioFixture {
  readonly id: string;
  readonly description: string;
  readonly expected_internal_intact: boolean;
  readonly expected_materialized_intact: boolean;
  readonly expected_drift_causes: readonly string[];
  readonly patch: {
    readonly append_messages?: readonly MaterializeMessageInput[];
    readonly internal_prefix_digest?: string;
    readonly internal_prefix_intact?: boolean;
    readonly replace_l0_content?: unknown;
    readonly replace_l0_revision?: string;
    readonly system_instructions?: string;
    readonly tool_schemas?: readonly Record<string, unknown>[];
    readonly swap_l0_l1?: boolean;
    readonly model_id?: string;
    readonly prefix_renewal_reason?: string | null;
    readonly host_compacted?: boolean;
    readonly drop_tool_use_id?: string;
  };
}

function toRequest(base: BaselineFixture): MaterializeRequest {
  return {
    materializationId: base.materialization_id,
    sessionId: base.session_id,
    requestId: base.request_id,
    projectionRevision: base.projection_revision,
    modelId: base.model_id,
    systemInstructions: base.system_instructions,
    toolSchemas: base.tool_schemas,
    internalPrefixDigest: base.internal_prefix_digest,
    internalPrefixIntact: base.internal_prefix_intact,
    prefixRenewalReason: base.prefix_renewal_reason,
    hostCompacted: base.host_compacted,
    messages: base.messages,
  };
}

function applyScenario(
  base: BaselineFixture,
  scenario: ScenarioFixture,
): MaterializeRequest {
  const patch = scenario.patch;
  let messages = [...base.messages];

  if (patch.replace_l0_content !== undefined) {
    messages = messages.map((m) =>
      m.layer === 'L0'
        ? {
            ...m,
            content: patch.replace_l0_content,
            ...(patch.replace_l0_revision !== undefined
              ? { source_revision: patch.replace_l0_revision }
              : {}),
          }
        : m,
    );
  }
  if (patch.swap_l0_l1) {
    const l0Idx = messages.findIndex((m) => m.layer === 'L0');
    const l1Idx = messages.findIndex((m) => m.layer === 'L1');
    if (l0Idx >= 0 && l1Idx >= 0) {
      const tmp = messages[l0Idx]!;
      messages[l0Idx] = messages[l1Idx]!;
      messages[l1Idx] = tmp;
    }
  }
  if (patch.drop_tool_use_id) {
    messages = messages.filter(
      (m) => !(m.tool_kind === 'tool_use' && m.tool_use_id === patch.drop_tool_use_id),
    );
  }
  if (patch.append_messages) {
    messages = [...messages, ...patch.append_messages];
  }

  return {
    materializationId: `mat-${scenario.id}`,
    sessionId: base.session_id,
    requestId: `req-${scenario.id}`,
    projectionRevision: base.projection_revision + 1,
    modelId: patch.model_id ?? base.model_id,
    systemInstructions: patch.system_instructions ?? base.system_instructions,
    toolSchemas: patch.tool_schemas ?? base.tool_schemas,
    internalPrefixDigest: patch.internal_prefix_digest ?? base.internal_prefix_digest,
    internalPrefixIntact: patch.internal_prefix_intact ?? base.internal_prefix_intact,
    prefixRenewalReason:
      patch.prefix_renewal_reason !== undefined
        ? patch.prefix_renewal_reason
        : base.prefix_renewal_reason,
    hostCompacted: patch.host_compacted ?? base.host_compacted,
    messages,
  };
}

describe('R4.1 GAP-04: MaterializedContext/v1 & 9 drift scenarios (AT-4115, AT-4116)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);
  const baseline = JSON.parse(
    readFileSync(join(FIXTURES_DIR, 'baseline.json'), 'utf8'),
  ) as BaselineFixture;
  const scenariosDoc = JSON.parse(
    readFileSync(join(FIXTURES_DIR, 'scenarios.json'), 'utf8'),
  ) as { readonly scenarios: readonly ScenarioFixture[] };

  it('AT-4115: enforces 3 formal stability levels and strict UNKNOWN provider cache metrics', () => {
    const materializer = new SimulatedContextMaterializer();
    const payload = materializeAndValidateContext(toRequest(baseline), {
      materializer,
      validator,
    });

    expect(payload.schema).toBe('aether.MaterializedContext/v1');
    expect(payload.simulated).toBe(true);
    expect(payload.internal_prefix_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(payload.materialized_prefix_digest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(payload.provider_cache_effectiveness).toEqual({
      cache_read: 'UNKNOWN',
      cache_write: 'UNKNOWN',
    });
    expect(validateToolPairChain(payload.messages)).toEqual({
      intact: true,
      violation: null,
    });
    expect(materializer.getHistory()).toHaveLength(1);
  });

  it('AT-4116: detects all 9 cache stability and drift scenarios accurately', () => {
    expect(scenariosDoc.scenarios).toHaveLength(9);
    const materializer = new SimulatedContextMaterializer();
    const basePayload = materializeAndValidateContext(toRequest(baseline), {
      materializer,
      validator,
    });

    for (const scenario of scenariosDoc.scenarios) {
      const nextReq = {
        ...applyScenario(baseline, scenario),
        previous: basePayload,
      };
      const nextPayload = materializeAndValidateContext(nextReq, {
        materializer,
        validator,
      });

      expect(nextPayload.internal_prefix_intact, `scenario=${scenario.id}`).toBe(
        scenario.expected_internal_intact,
      );
      expect(nextPayload.materialized_prefix_intact, `scenario=${scenario.id}`).toBe(
        scenario.expected_materialized_intact,
      );
      expect(nextPayload.drift_causes, `scenario=${scenario.id}`).toEqual(
        scenario.expected_drift_causes,
      );
      expect(nextPayload.provider_cache_effectiveness).toEqual({
        cache_read: 'UNKNOWN',
        cache_write: 'UNKNOWN',
      });

      const delta = materializer.computeDelta(basePayload, nextPayload);
      if (
        scenario.id === 'dynamic_system_instructions' ||
        scenario.id === 'tool_schema_change' ||
        scenario.id === 'message_reordering' ||
        scenario.id === 'model_switch'
      ) {
        expect(delta.projectionVsPayloadDiverged, `delta=${scenario.id}`).toBe(true);
      }
      if (scenario.id === 'unchanged_prefix_tail_change') {
        expect(delta.internalPrefixMatches).toBe(true);
        expect(delta.materializedPrefixMatches).toBe(true);
        expect(delta.projectionVsPayloadDiverged).toBe(false);
        expect(nextPayload.full_payload_digest).not.toBe(basePayload.full_payload_digest);
      }
      if (scenario.id === 'tool_pair_chain_violation') {
        expect(validateToolPairChain(nextPayload.messages)).toEqual({
          intact: false,
          violation: 'tool_pair_integrity_violation',
        });
      }
    }
  });
});
