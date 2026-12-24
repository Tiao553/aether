import { performance } from 'node:perf_hooks';
import { DomainDecisionError, EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import type { ContractValidator } from '../contracts/validator.js';
import {
  computeCheckpointDigest,
  computeContextItemsDigest,
  isExactScopeEqual,
  normalizeSideEffectIds,
  resolveSessionLacunaTokens,
  revalidateAuthorization,
  toObservableNumber,
  type AuthBlockReason,
  type TaskAuthorizationStatus,
} from '../domain/authorization.js';
import type { AdmittedContextItem, ScopeRef, WindowState } from '../domain/layers.js';
import { computePrefixDigest } from '../domain/prefix-stability.js';
import type { SqliteStorePort, StoredCheckpoint } from '../ports/sqlite-store.js';
import type { TelemetryEmitResult, TelemetrySinkPort } from '../ports/telemetry-sink.js';
import {
  assertValidAvailableB,
  assertValidNowIso,
  validateTaskAuthorization,
} from './checkpoint.js';
import { assertValidRestoreResult } from './r4-schemas.js';
import type { SessionMutex } from './session-mutex.js';

export interface RestoreResult {
  readonly schema: 'aether.RestoreResult/v1';
  readonly status: 'restored' | 'blocked' | 'conflict';
  readonly reason?: string;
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
  readonly authorization_status: TaskAuthorizationStatus;
  readonly task_id: string;
  readonly task_revision_digest: string;
  readonly cache_prefix_intact: boolean;
  readonly allow_side_effects: boolean;
  readonly side_effects_replayed: 0;
  readonly skipped_side_effect_ids: readonly string[];
  readonly compaction_mode: 'D3';
  readonly restored_at: string;
}

export interface RestoreSessionInput {
  readonly checkpointId?: string | undefined;
  readonly sessionId?: string | undefined;
  readonly scope: ScopeRef;
  readonly authorization: unknown;
  readonly expectedRevision?: number | undefined;
  readonly allowSideEffects?: boolean | undefined;
  readonly nowIso?: string | undefined;
  readonly availableB?: number | undefined;
  readonly validator: ContractValidator;
  readonly store: SqliteStorePort;
  readonly mutex: SessionMutex;
  readonly telemetrySink?: TelemetrySinkPort | undefined;
  readonly telemetryEventId?: string | undefined;
  readonly onTelemetryEmit?: ((result: TelemetryEmitResult) => void) | undefined;
}

function parseCompletedSideEffects(rawJson: string): readonly string[] {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    const strings = parsed.filter((item): item is string => typeof item === 'string');
    return normalizeSideEffectIds(strings);
  } catch {
    return [];
  }
}

function buildRestoreResult(params: {
  readonly cp: StoredCheckpoint;
  readonly status: 'restored' | 'blocked' | 'conflict';
  readonly reason?: string;
  readonly authId: string;
  readonly authStatus: TaskAuthorizationStatus;
  readonly taskId: string;
  readonly taskRevisionDigest: string;
  readonly cachePrefixIntact: boolean;
  readonly allowSideEffects: boolean;
  readonly skippedSideEffectIds: readonly string[];
  readonly restoredAt: string;
}): RestoreResult {
  return {
    schema: 'aether.RestoreResult/v1',
    status: params.status,
    ...(params.reason !== undefined ? { reason: params.reason } : {}),
    checkpoint_id: params.cp.checkpoint_id,
    session_id: params.cp.session_id,
    scope: params.cp.scope,
    revision: params.cp.revision,
    window_state: params.cp.window_state,
    prefix_digest: params.cp.prefix_digest,
    context_items_digest: params.cp.context_items_digest,
    checkpoint_digest: params.cp.checkpoint_digest,
    cwnd_l3: params.cp.cwnd_l3,
    ssthresh_l3: params.cp.ssthresh_l3,
    lacuna_ratio: params.cp.lacuna_ratio,
    authorization_id: params.authId,
    authorization_status: params.authStatus,
    task_id: params.taskId,
    task_revision_digest: params.taskRevisionDigest,
    cache_prefix_intact: params.cachePrefixIntact,
    allow_side_effects: params.allowSideEffects,
    side_effects_replayed: 0,
    skipped_side_effect_ids: params.skippedSideEffectIds,
    compaction_mode: 'D3',
    restored_at: params.restoredAt,
  };
}

export async function restoreSession(input: RestoreSessionInput): Promise<RestoreResult> {
  const startMs = performance.now();
  const authorization = validateTaskAuthorization(input.validator, input.authorization);
  const nowIso = assertValidNowIso(input.nowIso ?? new Date().toISOString());
  assertValidAvailableB(input.availableB);
  const allowSideEffects = input.allowSideEffects ?? false;

  const hasCpId = input.checkpointId !== undefined && input.checkpointId.trim().length > 0;
  const hasSessId = input.sessionId !== undefined && input.sessionId.trim().length > 0;
  if (!hasCpId && !hasSessId) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Informe checkpoint_id ou session_id para restaurar sessão.',
    );
  }
  if (
    input.expectedRevision !== undefined &&
    (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0)
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `expected_revision inválido (esperado inteiro >= 0): ${String(input.expectedRevision)}`,
    );
  }

  const trimmedCpId = hasCpId ? (input.checkpointId as string).trim() : '';
  const trimmedSessionId = hasSessId ? (input.sessionId as string).trim() : '';

  // BL-R4-02: lookup read-only prévio não-vazador para unificar lockKey em session_id
  // e eliminar corrida lógica com admit/checkpoint.
  const lookupCp = hasCpId
    ? input.store.getCheckpoint?.(trimmedCpId)
    : input.store.getLatestCheckpointForSession?.(trimmedSessionId);
  if (!lookupCp || !isExactScopeEqual(lookupCp.scope, input.scope)) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Checkpoint não encontrado no escopo autorizado.',
    );
  }

  return input.mutex.runExclusive(lookupCp.session_id, async () => {
    const cp = input.store.getCheckpoint?.(lookupCp.checkpoint_id);

    // BL-R2-09: lookup não-vazador (exit 6 idêntico para inexistente ou cross-scope).
    if (!cp || !isExactScopeEqual(cp.scope, input.scope)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'Checkpoint não encontrado no escopo autorizado.',
      );
    }

    const completedSideEffectIds = parseCompletedSideEffects(cp.completed_side_effects_json);

    const failBlocked = (
      reason: AuthBlockReason,
      message: string,
      cachePrefixIntact: boolean,
    ): never => {
      const blocked = buildRestoreResult({
        cp,
        status: 'blocked',
        reason,
        authId: authorization.authorization_id,
        authStatus: authorization.status,
        taskId: authorization.task_id,
        taskRevisionDigest: authorization.task_revision_digest,
        cachePrefixIntact,
        allowSideEffects,
        skippedSideEffectIds: completedSideEffectIds,
        restoredAt: nowIso,
      });
      assertValidRestoreResult(blocked);
      throw new DomainDecisionError(
        EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
        'BLOCKED_REQUIRED_CONTEXT',
        message,
        blocked as unknown as Record<string, unknown>,
      );
    };

    // 1. Integridade do snapshot/checkpoint_digest antes de qualquer decisão.
    const expectedDigest = computeCheckpointDigest({
      checkpoint_id: cp.checkpoint_id,
      session_id: cp.session_id,
      scope: cp.scope,
      revision: cp.revision,
      window_state: cp.window_state,
      prefix_digest: cp.prefix_digest,
      cwnd_l3: cp.cwnd_l3,
      ssthresh_l3: cp.ssthresh_l3,
      lacuna_ratio: cp.lacuna_ratio,
      authorization_id: cp.authorization_id,
      task_id: cp.task_id,
      task_revision_digest: cp.task_revision_digest,
      context_items_digest: cp.context_items_digest,
      completed_side_effect_ids: completedSideEffectIds,
      created_at: cp.created_at,
    });
    if (expectedDigest !== cp.checkpoint_digest) {
      failBlocked(
        'checkpoint_digest_corrupted',
        'Digest de integridade do checkpoint diverge do snapshot salvo.',
        false,
      );
    }

    // 2. Revalidação obrigatória de themis.TaskAuthorization/v3 (status, expiração, escopo, task_revision_digest).
    const authCheck = revalidateAuthorization({
      authorization,
      expectedScope: cp.scope,
      expectedTaskRevisionDigest: cp.task_revision_digest,
      nowIso,
    });
    if (!authCheck.ok) {
      failBlocked(authCheck.reason, authCheck.message, true);
    }

    // 3. Conflito CAS de revisão esperada.
    if (input.expectedRevision !== undefined && input.expectedRevision !== cp.revision) {
      const conflict = buildRestoreResult({
        cp,
        status: 'conflict',
        reason: 'cas_revision_conflict',
        authId: authorization.authorization_id,
        authStatus: authorization.status,
        taskId: authorization.task_id,
        taskRevisionDigest: authorization.task_revision_digest,
        cachePrefixIntact: true,
        allowSideEffects,
        skippedSideEffectIds: completedSideEffectIds,
        restoredAt: nowIso,
      });
      assertValidRestoreResult(conflict);
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        `Conflito CAS em restore: expected_revision=${input.expectedRevision}, checkpoint_revision=${cp.revision}.`,
        conflict as unknown as Record<string, unknown>,
      );
    }

    // 4. Revalidação contra estado vivo da sessão (mudança material de revisão / prefixo / itens).
    const liveSession = input.store.getSession(cp.session_id);
    let liveItems: readonly AdmittedContextItem[] = [];
    if (liveSession) {
      if (liveSession.revision !== cp.revision) {
        failBlocked(
          'revision_mismatch',
          `Mudança material de revisão: sessão em rev=${liveSession.revision}, checkpoint em rev=${cp.revision}.`,
          true,
        );
      }
      liveItems = input.store.getSessionItems(cp.session_id);
      const livePrefixDigest = computePrefixDigest(liveItems);
      if (liveSession.prefix_digest !== cp.prefix_digest || livePrefixDigest !== cp.prefix_digest) {
        failBlocked(
          'prefix_digest_mismatch',
          'prefix_digest vivo diverge do checkpoint; revalidação obrigatória.',
          false,
        );
      }
      const liveItemsDigest = computeContextItemsDigest(liveItems);
      if (liveItemsDigest !== cp.context_items_digest) {
        failBlocked(
          'revision_mismatch',
          'context_items_digest vivo diverge do checkpoint; revalidação obrigatória.',
          false,
        );
      }
    }

    // 5. Restore determinístico D3 sem repetir side effects (zero mutação destrutiva).
    const result = buildRestoreResult({
      cp,
      status: 'restored',
      authId: authorization.authorization_id,
      authStatus: authorization.status,
      taskId: authorization.task_id,
      taskRevisionDigest: authorization.task_revision_digest,
      cachePrefixIntact: true,
      allowSideEffects,
      skippedSideEffectIds: completedSideEffectIds,
      restoredAt: nowIso,
    });
    assertValidRestoreResult(result);

    if (input.telemetrySink) {
      const activeTokens = liveItems.reduce((sum, item) => sum + item.tokens, 0);
      // Evolução para lacuna_tokens: ObservableInt / persistência de available_b em window_states: BL-R4-12.
      const effectiveAvailableB =
        input.availableB ?? cp.available_b ?? input.store.getWindowState?.(cp.session_id)?.available_b ?? undefined;
      const lacunaTokens = resolveSessionLacunaTokens(activeTokens, effectiveAvailableB);
      const emitResult = input.telemetrySink.emit({
        schema: 'aether.MetricEvent/v1',
        event_id: input.telemetryEventId ?? `met-rs-${cp.checkpoint_id}-${cp.revision}`,
        session_id: cp.session_id,
        timestamp: nowIso,
        active_tokens: activeTokens,
        lacuna_tokens: lacunaTokens,
        cache_read: 'UNKNOWN',
        cache_write: 'UNKNOWN',
        latency_ms: toObservableNumber(Number((performance.now() - startMs).toFixed(3))),
        restore_count: 1,
        scope: cp.scope,
      });
      input.onTelemetryEmit?.(emitResult);
    }

    return result;
  });
}
