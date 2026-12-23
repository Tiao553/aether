import { buildMaterializedContext } from '../../application/context-materializer.js';
import type {
  ContextMaterializer,
  MaterializedContextPayload,
  MaterializeRequest,
} from '../../ports/context-materializer.js';

export interface SimulatedMaterializationRecord {
  readonly requestId: string;
  readonly internalPrefixDigest: string;
  readonly materializedPrefixDigest: string;
  readonly internalPrefixIntact: boolean;
  readonly materializedPrefixIntact: boolean;
  readonly driftCauses: readonly string[];
  readonly payload: MaterializedContextPayload;
}

export interface HostAdapterDelta {
  readonly internalPrefixMatches: boolean;
  readonly materializedPrefixMatches: boolean;
  readonly projectionVsPayloadDiverged: boolean;
  readonly driftCauses: readonly string[];
  readonly providerCacheEffectiveness: {
    readonly cache_read: 'UNKNOWN';
    readonly cache_write: 'UNKNOWN';
  };
}

/**
 * Materializador / HostAdapter simulado em memória (R4.1).
 * Demonstra o delta entre projeção lógica interna (L0+L1) e o payload
 * efetivamente materializado para o LLM sem qualquer chamada de rede.
 */
export class SimulatedContextMaterializer implements ContextMaterializer {
  readonly materializerId = 'simulated-in-memory-host-v1';
  private readonly history: SimulatedMaterializationRecord[] = [];

  materialize(request: MaterializeRequest): MaterializedContextPayload {
    const payload = buildMaterializedContext(request, true);
    this.history.push({
      requestId: payload.request_id,
      internalPrefixDigest: payload.internal_prefix_digest,
      materializedPrefixDigest: payload.materialized_prefix_digest,
      internalPrefixIntact: payload.internal_prefix_intact,
      materializedPrefixIntact: payload.materialized_prefix_intact,
      driftCauses: payload.drift_causes,
      payload,
    });
    return payload;
  }

  getHistory(): readonly SimulatedMaterializationRecord[] {
    return this.history;
  }

  computeDelta(
    before: MaterializedContextPayload,
    after: MaterializedContextPayload,
  ): HostAdapterDelta {
    const internalPrefixMatches = before.internal_prefix_digest === after.internal_prefix_digest;
    const materializedPrefixMatches =
      before.materialized_prefix_digest === after.materialized_prefix_digest;
    return {
      internalPrefixMatches,
      materializedPrefixMatches,
      projectionVsPayloadDiverged: internalPrefixMatches !== materializedPrefixMatches,
      driftCauses: after.drift_causes,
      providerCacheEffectiveness: {
        cache_read: 'UNKNOWN',
        cache_write: 'UNKNOWN',
      },
    };
  }
}
