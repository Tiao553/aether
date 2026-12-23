import { createHash } from 'node:crypto';
import type { AdmittedContextItem, ScopeRef, WindowState } from './layers.js';
import { canonicalJson, compareCodeUnits } from './prefix-stability.js';
import { computeBudgetLimits, computeLacunaFreeTokens } from './token-budget.js';

/**
 * Fallback exigido porque o contrato congelado aether.MetricEvent/v1 (R0)
 * requer lacuna_tokens: integer >= 0 quando o caller não informa available_b.
 * Evolução para ObservableInt ou persistência em window_states fica no backlog BL-R4-12.
 */
export const DEFAULT_FALLBACK_AVAILABLE_B = computeBudgetLimits({
  id: 'default',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
}).available_b;

export function resolveSessionLacunaTokens(activeTokens: number, availableB?: number): number {
  const effectiveAvailableB = availableB ?? DEFAULT_FALLBACK_AVAILABLE_B;
  return computeLacunaFreeTokens(effectiveAvailableB, activeTokens);
}

export type TaskAuthorizationStatus = 'active' | 'revoked' | 'expired';

export interface TaskAuthorizationPayload {
  readonly schema: 'themis.TaskAuthorization/v3';
  readonly authorization_id: string;
  readonly task_id: string;
  readonly task_revision_digest: string;
  readonly scope: ScopeRef;
  readonly status: TaskAuthorizationStatus;
  readonly issued_at: string;
  readonly expires_at: string;
}

export type AuthBlockReason =
  | 'authorization_revoked'
  | 'authorization_expired'
  | 'scope_mismatch'
  | 'revision_mismatch'
  | 'prefix_digest_mismatch'
  | 'checkpoint_digest_corrupted';

export type AuthRevalidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: AuthBlockReason; readonly message: string };

export function isExactScopeEqual(a: ScopeRef, b: ScopeRef): boolean {
  return (
    a.workspace_id === b.workspace_id &&
    a.project_id === b.project_id &&
    a.role === b.role
  );
}

export function sha256Prefixed(input: string): string {
  return `sha256:${createHash('sha256').update(input, 'utf8').digest('hex')}`;
}

export function toObservableInt(value: number | null | undefined): number | 'UNKNOWN' {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 'UNKNOWN';
  }
  return Math.trunc(value);
}

export function toObservableNumber(value: number | null | undefined): number | 'UNKNOWN' {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 'UNKNOWN';
  }
  return value;
}

export function computeContextItemsDigest(items: readonly AdmittedContextItem[]): string {
  const canonical = [...items]
    .sort(
      (a, b) =>
        compareCodeUnits(a.layer, b.layer) ||
        a.position - b.position ||
        compareCodeUnits(a.item_id, b.item_id),
    )
    .map((item) => ({
      item_id: item.item_id,
      layer: item.layer,
      position: item.position,
      ref: item.ref,
      digest: item.digest,
      tokens: item.tokens,
      mode: item.mode,
    }));
  return sha256Prefixed(canonicalJson(canonical));
}

export function normalizeSideEffectIds(ids: readonly string[] | undefined): readonly string[] {
  if (!ids || ids.length === 0) return [];
  const unique = new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0));
  return [...unique].sort(compareCodeUnits);
}

export interface CheckpointDigestFields {
  readonly checkpoint_id: string;
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly prefix_digest: string;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly lacuna_ratio: number;
  readonly authorization_id: string;
  readonly task_id: string;
  readonly task_revision_digest: string;
  readonly context_items_digest: string;
  readonly completed_side_effect_ids: readonly string[];
  readonly created_at: string;
}

export function computeCheckpointDigest(fields: CheckpointDigestFields): string {
  const canonical = {
    checkpoint_id: fields.checkpoint_id,
    session_id: fields.session_id,
    scope: {
      workspace_id: fields.scope.workspace_id,
      project_id: fields.scope.project_id,
      role: fields.scope.role,
    },
    revision: fields.revision,
    window_state: fields.window_state,
    prefix_digest: fields.prefix_digest,
    cwnd_l3: fields.cwnd_l3,
    ssthresh_l3: fields.ssthresh_l3,
    lacuna_ratio: fields.lacuna_ratio,
    authorization_id: fields.authorization_id,
    task_id: fields.task_id,
    task_revision_digest: fields.task_revision_digest,
    context_items_digest: fields.context_items_digest,
    completed_side_effect_ids: [...fields.completed_side_effect_ids],
    created_at: fields.created_at,
  };
  return sha256Prefixed(canonicalJson(canonical));
}

export function revalidateAuthorization(params: {
  readonly authorization: TaskAuthorizationPayload;
  readonly expectedScope: ScopeRef;
  readonly expectedTaskRevisionDigest?: string | undefined;
  readonly nowIso: string;
}): AuthRevalidationResult {
  const { authorization, expectedScope, expectedTaskRevisionDigest, nowIso } = params;
  if (authorization.status === 'revoked') {
    return {
      ok: false,
      reason: 'authorization_revoked',
      message: 'TaskAuthorization/v3 revogada; restore bloqueado mesmo com cache quente.',
    };
  }
  if (authorization.status === 'expired') {
    return {
      ok: false,
      reason: 'authorization_expired',
      message: 'TaskAuthorization/v3 marcada como expirada.',
    };
  }
  const nowMs = Date.parse(nowIso);
  const issuedMs = Date.parse(authorization.issued_at);
  const expiresMs = Date.parse(authorization.expires_at);
  if (!Number.isFinite(nowMs) || !Number.isFinite(issuedMs) || !Number.isFinite(expiresMs)) {
    return {
      ok: false,
      reason: 'authorization_expired',
      message: 'Timestamps de autorização ou relógio inválidos.',
    };
  }
  if (issuedMs > expiresMs || expiresMs <= nowMs) {
    return {
      ok: false,
      reason: 'authorization_expired',
      message: 'TaskAuthorization/v3 expirada para o instante de revalidação.',
    };
  }
  if (!isExactScopeEqual(authorization.scope, expectedScope)) {
    return {
      ok: false,
      reason: 'scope_mismatch',
      message: 'Escopo da TaskAuthorization/v3 diverge do escopo do checkpoint/sessão.',
    };
  }
  if (
    expectedTaskRevisionDigest !== undefined &&
    authorization.task_revision_digest !== expectedTaskRevisionDigest
  ) {
    return {
      ok: false,
      reason: 'revision_mismatch',
      message:
        'Mudança material de task_revision_digest entre checkpoint e restore; revalidação obrigatória.',
    };
  }
  return { ok: true };
}
