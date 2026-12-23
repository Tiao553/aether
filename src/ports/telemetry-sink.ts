import type { ScopeRef } from '../domain/layers.js';

export type ObservableInt = number | 'UNKNOWN';
export type ObservableNumber = number | 'UNKNOWN';

export interface MetricEventV1 {
  readonly schema: 'aether.MetricEvent/v1';
  readonly event_id: string;
  readonly session_id: string;
  readonly timestamp: string;
  readonly active_tokens: number;
  readonly lacuna_tokens: number;
  readonly cache_read: ObservableInt;
  readonly cache_write: ObservableInt;
  readonly latency_ms: ObservableNumber;
  readonly restore_count?: ObservableInt;
  readonly scope: ScopeRef;
}

export interface TelemetryEmitResult {
  readonly event_id: string;
  readonly event_digest: string;
  readonly written: boolean;
  readonly deduplicated: boolean;
  readonly line_bytes: number;
  readonly path: string;
}

export interface TelemetrySinkPort {
  emit(event: MetricEventV1): TelemetryEmitResult;
}
