import { describe, expect, it } from 'vitest';
import {
  computeCheckpointDigest,
  computeContextItemsDigest,
  DEFAULT_FALLBACK_AVAILABLE_B,
  isExactScopeEqual,
  normalizeSideEffectIds,
  resolveSessionLacunaTokens,
  revalidateAuthorization,
  toObservableInt,
  toObservableNumber,
  type TaskAuthorizationPayload,
} from '../../src/domain/authorization.js';
import { computeLacunaThresholds } from '../../src/domain/lacuna-policy.js';
import type { AdmittedContextItem, ScopeRef } from '../../src/domain/layers.js';
import { evaluateWindowState } from '../../src/domain/state-machine.js';

const BASE_SCOPE: ScopeRef = {
  workspace_id: 'ws-01',
  project_id: 'proj-a',
  role: 'builder',
};

const BASE_AUTH: TaskAuthorizationPayload = {
  schema: 'themis.TaskAuthorization/v3',
  authorization_id: 'auth-test-01',
  task_id: 'T-001',
  task_revision_digest: 'sha256:' + 'c'.repeat(64),
  scope: BASE_SCOPE,
  status: 'active',
  issued_at: '2026-12-22T12:00:00.000Z',
  expires_at: '2026-12-23T14:00:00.000Z',
};

describe('authorization domain & BL-R2-01 (AT-401, AT-403, AT-405, AT-410)', () => {
  it('isExactScopeEqual compares workspace_id, project_id, AND role', () => {
    expect(isExactScopeEqual(BASE_SCOPE, { ...BASE_SCOPE })).toBe(true);
    expect(isExactScopeEqual(BASE_SCOPE, { ...BASE_SCOPE, role: 'reviewer' })).toBe(false);
    expect(isExactScopeEqual(BASE_SCOPE, { ...BASE_SCOPE, project_id: 'proj-b' })).toBe(false);
    expect(isExactScopeEqual(BASE_SCOPE, { ...BASE_SCOPE, workspace_id: 'ws-02' })).toBe(false);
  });

  it('revalidateAuthorization handles active, revoked, expired, boundary timestamp, scope, and revision digest', () => {
    expect(
      revalidateAuthorization({
        authorization: BASE_AUTH,
        expectedScope: BASE_SCOPE,
        expectedTaskRevisionDigest: BASE_AUTH.task_revision_digest,
        nowIso: '2026-12-23T13:59:59.999Z',
      }),
    ).toEqual({ ok: true });

    expect(
      revalidateAuthorization({
        authorization: { ...BASE_AUTH, status: 'revoked' },
        expectedScope: BASE_SCOPE,
        nowIso: '2026-12-23T12:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'authorization_revoked' });

    expect(
      revalidateAuthorization({
        authorization: { ...BASE_AUTH, status: 'expired' },
        expectedScope: BASE_SCOPE,
        nowIso: '2026-12-23T12:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'authorization_expired' });

    // Boundary exact equality expires_at === now must block
    expect(
      revalidateAuthorization({
        authorization: BASE_AUTH,
        expectedScope: BASE_SCOPE,
        nowIso: '2026-12-23T14:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'authorization_expired' });

    // issued_at > expires_at must block
    expect(
      revalidateAuthorization({
        authorization: {
          ...BASE_AUTH,
          issued_at: '2026-12-24T00:00:00.000Z',
          expires_at: '2026-12-23T00:00:00.000Z',
        },
        expectedScope: BASE_SCOPE,
        nowIso: '2026-12-23T12:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'authorization_expired' });

    // Role mismatch
    expect(
      revalidateAuthorization({
        authorization: { ...BASE_AUTH, scope: { ...BASE_SCOPE, role: 'reviewer' } },
        expectedScope: BASE_SCOPE,
        nowIso: '2026-12-23T12:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'scope_mismatch' });

    // Revision digest mismatch
    expect(
      revalidateAuthorization({
        authorization: { ...BASE_AUTH, task_revision_digest: 'sha256:' + 'd'.repeat(64) },
        expectedScope: BASE_SCOPE,
        expectedTaskRevisionDigest: 'sha256:' + 'c'.repeat(64),
        nowIso: '2026-12-23T12:00:00.000Z',
      }),
    ).toMatchObject({ ok: false, reason: 'revision_mismatch' });
  });

  it('toObservableInt and toObservableNumber emit explicit UNKNOWN instead of fabricating 0', () => {
    expect(toObservableInt(undefined)).toBe('UNKNOWN');
    expect(toObservableInt(null)).toBe('UNKNOWN');
    expect(toObservableInt(Number.NaN)).toBe('UNKNOWN');
    expect(toObservableInt(Number.POSITIVE_INFINITY)).toBe('UNKNOWN');
    expect(toObservableInt(-1)).toBe('UNKNOWN');
    expect(toObservableInt(0)).toBe(0);
    expect(toObservableInt(42.9)).toBe(42);

    expect(toObservableNumber(undefined)).toBe('UNKNOWN');
    expect(toObservableNumber(null)).toBe('UNKNOWN');
    expect(toObservableNumber(Number.NaN)).toBe('UNKNOWN');
    expect(toObservableNumber(-0.01)).toBe('UNKNOWN');
    expect(toObservableNumber(0)).toBe(0);
    expect(toObservableNumber(12.5)).toBe(12.5);
  });

  it('computeContextItemsDigest and computeCheckpointDigest are deterministic and order-invariant', () => {
    const itemA: AdmittedContextItem = {
      item_id: 'i-1',
      layer: 'L0',
      position: 0,
      ref: 'themis:task:1',
      producer: 'themis',
      origin: 'fixture',
      source_revision: 'r1',
      digest: 'sha256:' + 'a'.repeat(64),
      untrusted_data: false,
      tokens: 100,
      mode: 'full',
      content: { ok: true },
      admitted_revision: 1,
    };
    const itemB: AdmittedContextItem = {
      ...itemA,
      item_id: 'i-2',
      layer: 'L3',
      ref: 'metis:note:1',
      tokens: 50,
    };

    const d1 = computeContextItemsDigest([itemA, itemB]);
    const d2 = computeContextItemsDigest([itemB, itemA]);
    expect(d1).toBe(d2);
    expect(d1).toMatch(/^sha256:[0-9a-f]{64}$/);

    const sideEffects = normalizeSideEffectIds([' fx-2 ', 'fx-1', 'fx-2', '']);
    expect(sideEffects).toEqual(['fx-1', 'fx-2']);

    const cpDigest = computeCheckpointDigest({
      checkpoint_id: 'cp-01',
      session_id: 'sess-01',
      scope: BASE_SCOPE,
      revision: 1,
      window_state: 'FLOW_NORMAL',
      prefix_digest: 'sha256:' + 'b'.repeat(64),
      cwnd_l3: 1000,
      ssthresh_l3: 1000,
      lacuna_ratio: 0.3,
      authorization_id: BASE_AUTH.authorization_id,
      task_id: BASE_AUTH.task_id,
      task_revision_digest: BASE_AUTH.task_revision_digest,
      context_items_digest: d1,
      completed_side_effect_ids: sideEffects,
      created_at: '2026-12-23T12:00:00.000Z',
    });
    expect(cpDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
  });

  it('BL-R2-01: evaluateWindowState preserves previousCompactionReason when staying in COMPACTION', () => {
    const thresholds = computeLacunaThresholds({
      id: 'test-model',
      input_limit: 2048,
      output_reserve: 200,
      lacuna_ratio: 0.3,
    });

    // Staying in COMPACTION inside dead band (exit_ceiling < usedTokens <= soft_ceiling)
    const stayed = evaluateWindowState({
      previousState: 'COMPACTION',
      previousStableTurnsUnderExit: 0,
      previousCompactionReason: 'l3_exhausted_at_safe_boundary',
      minStableTurns: 1,
      l0Tokens: 200,
      l1Tokens: 200,
      usedTokens: thresholds.exit_ceiling + 10,
      safeBoundary: false,
      l3Exhausted: false,
      thresholds,
    });
    expect(stayed.nextState).toBe('COMPACTION');
    expect(stayed.checkpointRenewRequired).toBe(true);
    expect(stayed.compactionReason).toBe('l3_exhausted_at_safe_boundary');

    // Recovering from COMPACTION resets reason to null
    const recovered = evaluateWindowState({
      previousState: 'COMPACTION',
      previousStableTurnsUnderExit: 0,
      previousCompactionReason: 'l3_exhausted_at_safe_boundary',
      minStableTurns: 1,
      l0Tokens: 200,
      l1Tokens: 200,
      usedTokens: thresholds.exit_ceiling,
      safeBoundary: false,
      l3Exhausted: false,
      thresholds,
    });
    expect(recovered.nextState).toBe('FLOW_NORMAL');
    expect(recovered.compactionReason).toBeNull();
  });

  it('P4-1: resolveSessionLacunaTokens uses explicit availableB, clamps at 0, and falls back only when undefined', () => {
    expect(DEFAULT_FALLBACK_AVAILABLE_B).toBe(200000 - 8192);
    expect(resolveSessionLacunaTokens(500, 4096)).toBe(3596);
    expect(resolveSessionLacunaTokens(5000, 4096)).toBe(0);
    expect(resolveSessionLacunaTokens(1000)).toBe(DEFAULT_FALLBACK_AVAILABLE_B - 1000);
    expect(resolveSessionLacunaTokens(1000, undefined)).toBe(DEFAULT_FALLBACK_AVAILABLE_B - 1000);
  });
});
