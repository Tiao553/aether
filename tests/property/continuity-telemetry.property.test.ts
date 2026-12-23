import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { redactMessage } from '../../src/adapters/telemetry/redactor.js';
import {
  computeCheckpointDigest,
  revalidateAuthorization,
  toObservableInt,
  toObservableNumber,
  type TaskAuthorizationStatus,
} from '../../src/domain/authorization.js';

describe('R4 continuity & telemetry properties (fast-check >= 100 runs)', () => {
  it('revoked or expired authorizations never pass revalidation', () => {
    const statusArb = fc.constantFrom<TaskAuthorizationStatus>('revoked', 'expired');
    const scopePartArb = fc.string({ minLength: 1, maxLength: 12 });

    fc.assert(
      fc.property(statusArb, scopePartArb, scopePartArb, scopePartArb, (status, ws, proj, role) => {
        const res = revalidateAuthorization({
          authorization: {
            schema: 'themis.TaskAuthorization/v3',
            authorization_id: 'auth-prop',
            task_id: 'task-prop',
            task_revision_digest: 'sha256:' + 'c'.repeat(64),
            scope: { workspace_id: ws, project_id: proj, role },
            status,
            issued_at: '2026-12-22T00:00:00.000Z',
            expires_at: '2026-12-25T00:00:00.000Z',
          },
          expectedScope: { workspace_id: ws, project_id: proj, role },
          nowIso: '2026-12-23T12:00:00.000Z',
        });
        expect(res.ok).toBe(false);
        if (!res.ok) {
          expect(res.reason).toBe(
            status === 'revoked' ? 'authorization_revoked' : 'authorization_expired',
          );
        }
      }),
      { numRuns: 100 },
    );
  });

  it('checkpoint_digest is deterministic and sensitive to revision/digest changes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 1000 }),
        fc.integer({ min: 0, max: 10000 }),
        (rev, cwnd) => {
          const base = {
            checkpoint_id: 'cp-prop',
            session_id: 'sess-prop',
            scope: { workspace_id: 'ws', project_id: 'proj', role: 'builder' },
            revision: rev,
            window_state: 'FLOW_NORMAL' as const,
            prefix_digest: 'sha256:' + 'a'.repeat(64),
            cwnd_l3: cwnd,
            ssthresh_l3: cwnd,
            lacuna_ratio: 0.3,
            authorization_id: 'auth-1',
            task_id: 'task-1',
            task_revision_digest: 'sha256:' + 'c'.repeat(64),
            context_items_digest: 'sha256:' + 'b'.repeat(64),
            completed_side_effect_ids: ['fx-1'],
            created_at: '2026-12-23T12:00:00.000Z',
          };
          const d1 = computeCheckpointDigest(base);
          const d2 = computeCheckpointDigest(base);
          const d3 = computeCheckpointDigest({ ...base, revision: rev + 1 });
          expect(d1).toBe(d2);
          expect(d1).not.toBe(d3);
          expect(d1).toMatch(/^sha256:[0-9a-f]{64}$/);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('unobservable or invalid values never coerce to 0 (always explicit UNKNOWN)', () => {
    fc.assert(
      fc.property(
        fc.oneof(
          fc.constant(undefined),
          fc.constant(null),
          fc.constant(Number.NaN),
          fc.constant(Number.POSITIVE_INFINITY),
          fc.double({ min: -1e9, max: -1e-6, noNaN: true }),
        ),
        (badVal) => {
          expect(toObservableInt(badVal)).toBe('UNKNOWN');
          expect(toObservableNumber(badVal)).toBe('UNKNOWN');
        },
      ),
      { numRuns: 100 },
    );
  });

  it('redactor removes dynamically generated synthetic bearer and key secrets', () => {
    const suffixArb = fc.array(fc.constantFrom(...'abcdef0123456789'.split('')), {
      minLength: 24,
      maxLength: 36,
    });
    fc.assert(
      fc.property(suffixArb, (chars) => {
        const dynTok = ['sk', '-', chars.join('')].join('');
        const msg = `err=${dynTok}`;
        const redacted = redactMessage(msg);
        expect(redacted).not.toContain(dynTok);
        expect(redacted).toContain('[REDACTED_KEY]');
      }),
      { numRuns: 100 },
    );
  });
});
