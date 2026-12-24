import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
  redactValue,
} from '../contracts/exit-codes.js';
import type { ContractValidator } from '../contracts/validator.js';
import {
  computeCheckpointDigest,
  computeContextItemsDigest,
  isExactScopeEqual,
  normalizeSideEffectIds,
  resolveSessionLacunaTokens,
  revalidateAuthorization,
  toObservableNumber,
  type TaskAuthorizationPayload,
} from '../domain/authorization.js';
import type { ScopeRef, WindowState } from '../domain/layers.js';
import { computePrefixDigest } from '../domain/prefix-stability.js';
import type { SqliteStorePort } from '../ports/sqlite-store.js';
import type { TelemetryEmitResult, TelemetrySinkPort } from '../ports/telemetry-sink.js';
import { assertValidCheckpointResult } from './r4-schemas.js';
import type { SessionMutex } from './session-mutex.js';

export interface CheckpointResult {
  readonly schema: 'aether.CheckpointResult/v1';
  readonly checkpoint_id: string;
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly prefix_digest: string;
  readonly context_items_digest: string;
  readonly checkpoint_digest: string;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly lacuna_ratio: number;
  readonly authorization_id: string;
  readonly task_id: string;
  readonly task_revision_digest: string;
  readonly completed_side_effect_ids: readonly string[];
  readonly compaction_mode: 'D3';
  readonly created_at: string;
}

export interface CreateCheckpointInput {
  readonly checkpointId?: string | undefined;
  readonly sessionId: string;
  readonly scope: ScopeRef;
  readonly expectedRevision: number;
  readonly authorization: unknown;
  readonly completedSideEffectIds?: readonly string[] | undefined;
  readonly nowIso?: string | undefined;
  readonly availableB?: number | undefined;
  readonly validator: ContractValidator;
  readonly store: SqliteStorePort;
  readonly mutex: SessionMutex;
  readonly telemetrySink?: TelemetrySinkPort | undefined;
  readonly telemetryEventId?: string | undefined;
  readonly onTelemetryEmit?: ((result: TelemetryEmitResult) => void) | undefined;
}

export function assertValidAvailableB(availableB: number | undefined): void {
  if (availableB !== undefined && (!Number.isInteger(availableB) || availableB < 0)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `available_b inválido (esperado inteiro >= 0): ${String(availableB)}`,
    );
  }
}

export function validateTaskAuthorization(
  validator: ContractValidator,
  rawAuth: unknown,
): TaskAuthorizationPayload {
  const check = validator.validate('themis.TaskAuthorization/v3', rawAuth);
  if (!check.valid) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Payload inválido para o schema themis.TaskAuthorization/v3.',
      check.errors.map((err) => ({
        instancePath: err.instancePath,
        keyword: err.keyword,
        message: err.message,
      })),
    );
  }
  return rawAuth as TaskAuthorizationPayload;
}

export function assertValidNowIso(nowIso: string): string {
  const trimmed = nowIso.trim();
  const parsed = Date.parse(trimmed);
  if (trimmed.length === 0 || !Number.isFinite(parsed)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Timestamp --now inválido (esperado ISO-8601): "${nowIso}"`,
    );
  }
  return new Date(parsed).toISOString();
}

export async function createCheckpoint(input: CreateCheckpointInput): Promise<CheckpointResult> {
  const startMs = performance.now();
  const authorization = validateTaskAuthorization(input.validator, input.authorization);
  const nowIso = assertValidNowIso(input.nowIso ?? new Date().toISOString());
  assertValidAvailableB(input.availableB);

  if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `expected_revision inválido (esperado inteiro >= 0): ${String(input.expectedRevision)}`,
    );
  }

  return input.mutex.runExclusive(input.sessionId, async () => {
    if (!input.store.saveCheckpoint) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'SqliteStorePort não implementa saveCheckpoint.',
      );
    }

    const session = input.store.getSession(input.sessionId);
    // BL-R2-09: lookup não-vazador (exit 6 idêntico para sessão inexistente ou cross-scope).
    if (!session || !isExactScopeEqual(session.scope, input.scope)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'Sessão não encontrada no escopo autorizado.',
      );
    }

    const authCheck = revalidateAuthorization({
      authorization,
      expectedScope: session.scope,
      nowIso,
    });
    if (!authCheck.ok) {
      throw new DomainDecisionError(
        EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
        'BLOCKED_REQUIRED_CONTEXT',
        authCheck.message,
        {
          status: 'blocked',
          reason: authCheck.reason,
          session_id: session.session_id,
          revision: session.revision,
          side_effects_replayed: 0,
          compaction_mode: 'D3',
        },
      );
    }

    if (session.revision !== input.expectedRevision) {
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        `Conflito CAS em checkpoint: expected_revision=${input.expectedRevision}, current_revision=${session.revision}.`,
        {
          status: 'conflict',
          reason: 'cas_revision_conflict',
          session_id: session.session_id,
          revision: session.revision,
          side_effects_replayed: 0,
          compaction_mode: 'D3',
        },
      );
    }

    const items = input.store.getSessionItems(input.sessionId);
    const storedWindow = input.store.getWindowState?.(input.sessionId);
    const cwndL3 = storedWindow?.cwnd_l3 ?? 0;
    const ssthreshL3 = storedWindow?.ssthresh_l3 ?? 0;
    const lacunaRatio = storedWindow?.lacuna_ratio ?? 0.3;
    const effectiveAvailableB = input.availableB ?? storedWindow?.available_b ?? undefined;
    const prefixDigest = computePrefixDigest(items);
    const contextItemsDigest = computeContextItemsDigest(items);
    const completedSideEffectIds = normalizeSideEffectIds(input.completedSideEffectIds);
    const checkpointId =
      input.checkpointId !== undefined && input.checkpointId.trim().length > 0
        ? input.checkpointId.trim()
        : `cp-${randomUUID()}`;

    const checkpointDigest = computeCheckpointDigest({
      checkpoint_id: checkpointId,
      session_id: session.session_id,
      scope: session.scope,
      revision: session.revision,
      window_state: session.window_state,
      prefix_digest: prefixDigest,
      cwnd_l3: cwndL3,
      ssthresh_l3: ssthreshL3,
      lacuna_ratio: lacunaRatio,
      authorization_id: authorization.authorization_id,
      task_id: authorization.task_id,
      task_revision_digest: authorization.task_revision_digest,
      context_items_digest: contextItemsDigest,
      completed_side_effect_ids: completedSideEffectIds,
      created_at: nowIso,
    });

    const snapshotPayload = redactValue({
      session_id: session.session_id,
      scope: session.scope,
      revision: session.revision,
      window_state: session.window_state,
      prefix_digest: prefixDigest,
      context_items_digest: contextItemsDigest,
      item_count: items.length,
      item_ids: items.map((item) => item.item_id),
      cwnd_l3: cwndL3,
      ssthresh_l3: ssthreshL3,
      lacuna_ratio: lacunaRatio,
      authorization_id: authorization.authorization_id,
      task_id: authorization.task_id,
      task_revision_digest: authorization.task_revision_digest,
      completed_side_effect_ids: completedSideEffectIds,
      compaction_mode: 'D3',
      created_at: nowIso,
    });

    try {
      input.store.saveCheckpoint({
        checkpoint_id: checkpointId,
        session_id: session.session_id,
        scope: session.scope,
        revision: session.revision,
        window_state: session.window_state,
        prefix_digest: prefixDigest,
        cwnd_l3: cwndL3,
        ssthresh_l3: ssthreshL3,
        lacuna_ratio: lacunaRatio,
        authorization_id: authorization.authorization_id,
        task_id: authorization.task_id,
        task_revision_digest: authorization.task_revision_digest,
        context_items_digest: contextItemsDigest,
        completed_side_effects_json: JSON.stringify(completedSideEffectIds),
        snapshot_json: JSON.stringify(snapshotPayload),
        checkpoint_digest: checkpointDigest,
        available_b: effectiveAvailableB ?? null,
        created_at: nowIso,
      });
    } catch (err: unknown) {
      if (err instanceof ProcessError || err instanceof DomainDecisionError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao persistir checkpoint no SQLite: ${msg}`,
      );
    }

    const result: CheckpointResult = {
      schema: 'aether.CheckpointResult/v1',
      checkpoint_id: checkpointId,
      session_id: session.session_id,
      scope: session.scope,
      revision: session.revision,
      window_state: session.window_state,
      prefix_digest: prefixDigest,
      context_items_digest: contextItemsDigest,
      checkpoint_digest: checkpointDigest,
      cwnd_l3: cwndL3,
      ssthresh_l3: ssthreshL3,
      lacuna_ratio: lacunaRatio,
      authorization_id: authorization.authorization_id,
      task_id: authorization.task_id,
      task_revision_digest: authorization.task_revision_digest,
      completed_side_effect_ids: completedSideEffectIds,
      compaction_mode: 'D3',
      created_at: nowIso,
    };

    assertValidCheckpointResult(result);

    if (input.telemetrySink) {
      const activeTokens = items.reduce((sum, item) => sum + item.tokens, 0);
      // Evolução para lacuna_tokens: ObservableInt / persistência de available_b em window_states: BL-R4-12.
      const lacunaTokens = resolveSessionLacunaTokens(activeTokens, effectiveAvailableB);
      const emitResult = input.telemetrySink.emit({
        schema: 'aether.MetricEvent/v1',
        event_id: input.telemetryEventId ?? `met-cp-${checkpointId}`,
        session_id: session.session_id,
        timestamp: nowIso,
        active_tokens: activeTokens,
        lacuna_tokens: lacunaTokens,
        cache_read: 'UNKNOWN',
        cache_write: 'UNKNOWN',
        latency_ms: toObservableNumber(Number((performance.now() - startMs).toFixed(3))),
        restore_count: 'UNKNOWN',
        scope: session.scope,
      });
      input.onTelemetryEmit?.(emitResult);
    }

    return result;
  });
}
