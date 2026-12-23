import { SECRET_KEY_PATTERN, redactMessage, redactValue } from '../../contracts/exit-codes.js';
import type { MetricEventV1 } from '../../ports/telemetry-sink.js';

export { SECRET_KEY_PATTERN, redactMessage, redactValue };

export function redactMetricEvent(event: MetricEventV1): MetricEventV1 {
  const base: MetricEventV1 = {
    schema: 'aether.MetricEvent/v1',
    event_id: redactMessage(event.event_id),
    session_id: redactMessage(event.session_id),
    timestamp: event.timestamp,
    active_tokens: event.active_tokens,
    lacuna_tokens: event.lacuna_tokens,
    cache_read: event.cache_read,
    cache_write: event.cache_write,
    latency_ms: event.latency_ms,
    scope: {
      workspace_id: redactMessage(event.scope.workspace_id),
      project_id: redactMessage(event.scope.project_id),
      role: redactMessage(event.scope.role),
    },
  };
  if (event.restore_count !== undefined) {
    return { ...base, restore_count: event.restore_count };
  }
  return base;
}
