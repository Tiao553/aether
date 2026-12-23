import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { admitContext } from '../../src/application/admit.js';
import { createCheckpoint } from '../../src/application/checkpoint.js';
import { composeProjection } from '../../src/application/compose.js';
import { restoreSession } from '../../src/application/restore.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { DomainDecisionError, EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type { AdmittedContextItem, ContextItemDraft, ScopeRef } from '../../src/domain/layers.js';
import {
  compareSourceRevisions,
  reconcileContextItems,
} from '../../src/domain/reconciliation.js';
import type { ContextProvider, ProviderArtifact } from '../../src/ports/context-provider.js';

const ROOT = resolvePackageRoot();
const SCOPE: ScopeRef = { workspace_id: 'ws-r41', project_id: 'proj-r41', role: 'executor' };
const MODEL_PROFILE = {
  id: 'r41-test',
  input_limit: 100_000,
  output_reserve: 4_000,
  lacuna_ratio: 0.3,
};

function makeDigest(ch: string): string {
  return `sha256:${ch.repeat(64)}`;
}

function makeDraft(overrides: Partial<ContextItemDraft> = {}): ContextItemDraft {
  return {
    item_id: 'item-1',
    layer: 'L2',
    ref: 'handoff:TASK-001',
    producer: 'themis',
    origin: 'themis:handoff/TASK-001',
    source_revision: 'v1',
    digest: makeDigest('1'),
    untrusted_data: false,
    mode: 'full',
    content: { summary: 'v1 payload' },
    ...overrides,
  };
}

function makeAdmitted(overrides: Partial<AdmittedContextItem> = {}): AdmittedContextItem {
  return {
    ...makeDraft(),
    position: 0,
    tokens: 20,
    admitted_revision: 1,
    ...overrides,
  };
}

function makeRequest(sessionId: string, expectedRevision: number, requiredRefs: string[] = []) {
  return {
    schema: 'aether.ContextRequest/v1' as const,
    request_id: `req-${sessionId}-${expectedRevision}`,
    session_id: sessionId,
    harness: { name: 'codex', version: '1.0.0', hook_event: 'PreInvocation' },
    scope: SCOPE,
    model_profile: MODEL_PROFILE,
    required_refs: requiredRefs,
    expected_revision: expectedRevision,
  };
}

function makeAuth(status: 'active' | 'revoked' | 'expired' = 'active') {
  return {
    schema: 'themis.TaskAuthorization/v3' as const,
    authorization_id: 'auth-r41-01',
    task_id: 'TASK-001',
    task_revision_digest: makeDigest('f'),
    scope: SCOPE,
    status,
    issued_at: '2026-12-01T00:00:00.000Z',
    expires_at: '2027-12-01T00:00:00.000Z',
  };
}

function makeStaticProvider(artifacts: readonly ProviderArtifact[]): ContextProvider {
  return {
    name: 'themis',
    required: false,
    refPrefixes: ['handoff:', 'contribution:', 'policy:'],
    async discover() {
      return { artifacts, omissions: [] };
    },
  };
}

describe('R4.1 GAP-01: reconciliation, invalidation, CAS atomic & mutex unification (AT-4101..AT-4108)', () => {
  it('compareSourceRevisions handles integers, vN, SemVer, ISO UTC, and rejects unorderable strings', () => {
    expect(compareSourceRevisions('v1', 'v2')).toBe(-1);
    expect(compareSourceRevisions('v10', 'v2')).toBe(1);
    expect(compareSourceRevisions('1.2.3', '1.2.10')).toBe(-1);
    expect(compareSourceRevisions('v2.0.0', 'v1.9.9')).toBe(1);
    expect(
      compareSourceRevisions('2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z'),
    ).toBe(-1);
    expect(compareSourceRevisions('rev-alpha', 'rev-alpha')).toBe(0);
    expect(compareSourceRevisions('rev-001', 'rev-002')).toBeNull();
  });

  it('AT-4101: covers all 7 reconciliation states purely and deterministically', () => {
    const existing = [
      makeAdmitted({ item_id: 'i-dedup', ref: 'doc:dedup', source_revision: 'v1', digest: makeDigest('a'), position: 0 }),
      makeAdmitted({ item_id: 'i-upd', ref: 'handoff:TASK-001', source_revision: 'v1', digest: makeDigest('1'), position: 1 }),
      makeAdmitted({ item_id: 'i-obs', ref: 'doc:obs', source_revision: 'v3', digest: makeDigest('3'), position: 2 }),
      makeAdmitted({ item_id: 'i-rev', ref: 'doc:rev', source_revision: 'v1', digest: makeDigest('r'), position: 3 }),
      makeAdmitted({ item_id: 'i-conf', ref: 'doc:conf', source_revision: 'v2', digest: makeDigest('c'), position: 4 }),
      makeAdmitted({ item_id: 'i-l1', layer: 'L1', ref: 'policy:l1', source_revision: '1.0.0', digest: makeDigest('p'), position: 0 }),
    ];

    const plan = reconcileContextItems({
      existingItems: existing,
      requiredRefs: [],
      candidates: [
        { draft: makeDraft({ item_id: 'i-new', ref: 'doc:new', source_revision: 'v1', digest: makeDigest('n') }), validity: 'current' },
        { draft: makeDraft({ item_id: 'i-dedup', ref: 'doc:dedup', source_revision: 'v1', digest: makeDigest('a') }), validity: 'current' },
        { draft: makeDraft({ item_id: 'i-upd-2', ref: 'handoff:TASK-001', source_revision: 'v2', digest: makeDigest('2'), content: { summary: 'v2' } }), validity: 'current' },
        { draft: makeDraft({ item_id: 'i-obs-old', ref: 'doc:obs', source_revision: 'v2', digest: makeDigest('2') }), validity: 'current' },
        { draft: makeDraft({ item_id: 'i-rev-v2', ref: 'doc:rev', source_revision: 'v2', digest: makeDigest('r') }), validity: 'revoked' },
        { draft: makeDraft({ item_id: 'i-conf-diff', ref: 'doc:conf', source_revision: 'v2', digest: makeDigest('d') }), validity: 'current' },
        { draft: makeDraft({ item_id: 'i-l1-new', layer: 'L1', ref: 'policy:l1', source_revision: '1.1.0', digest: makeDigest('q') }), validity: 'current' },
      ],
    });

    const actionSet = new Set(plan.actions.map((a) => a.action));
    expect(actionSet).toContain('admit');
    expect(actionSet).toContain('deduplicate');
    expect(actionSet).toContain('reconcile_newer_revision');
    expect(actionSet).toContain('reject_obsolete');
    expect(actionSet).toContain('invalidate_revoked');
    expect(actionSet).toContain('block_or_reconcile_conflict');
    expect(actionSet).toContain('renew_prefix_material_change');

    expect(plan.toInsert.map((d) => d.ref)).toEqual(['doc:new']);
    expect(plan.toUpdate.map((d) => d.ref)).toEqual(['handoff:TASK-001', 'policy:l1']);
    expect(plan.toDeleteItemIds).toEqual(['i-rev']);
    expect(plan.prefixRenewed).toBe(true);
    expect(plan.prefixRenewalReason).toBe('prefix_renewed_material_change');
    expect(plan.blockedReason).toBeNull();
  });

  it('AT-4102: end-to-end admit reconciles handoff:TASK-001 v1 -> v2 atomically in SQLite without stale seenRefs', async () => {
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const store = new SqliteStoreAdapter(':memory:');
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const mutex = new SessionMutex();

    try {
      const p1 = await admitContext({
        request: makeRequest('sess-upd', 0, ['handoff:TASK-001']),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'th-1',
              ref: 'handoff:TASK-001',
              layer: 'L2',
              producer: 'themis',
              origin: 'themis:handoff/TASK-001',
              source_revision: 'v1',
              digest: makeDigest('1'),
              scope: SCOPE,
              untrusted_data: false,
              content: { task: 'TASK-001', version: 1 },
            },
            {
              item_id: 'kb-1',
              ref: 'contribution:kb-1',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/1',
              source_revision: 'v1',
              digest: makeDigest('a'),
              scope: SCOPE,
              untrusted_data: true,
              content: { note: 'unchanged' },
            },
          ]),
        ],
        nowIso: '2026-12-23T00:00:00.000Z',
      });
      expect(p1.revision).toBe(1);

      const p2 = await admitContext({
        request: makeRequest('sess-upd', 1, ['handoff:TASK-001']),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'th-2',
              ref: 'handoff:TASK-001',
              layer: 'L2',
              producer: 'themis',
              origin: 'themis:handoff/TASK-001',
              source_revision: 'v2',
              digest: makeDigest('2'),
              scope: SCOPE,
              untrusted_data: false,
              content: { task: 'TASK-001', version: 2 },
            },
          ]),
        ],
        nowIso: '2026-12-23T00:01:00.000Z',
      });
      expect(p2.revision).toBe(2);
      expect(p2.budget.cache_prefix_intact).toBe(true);

      const liveItems = store.getSessionItems('sess-upd');
      expect(liveItems.map((i) => i.ref)).toEqual(p2.admitted_items.map((i) => i.ref));
      const updated = liveItems.find((i) => i.ref === 'handoff:TASK-001');
      expect(updated?.source_revision).toBe('v2');
      expect(updated?.digest).toBe(makeDigest('2'));
      expect(updated?.item_id).toBe('th-2');
      expect(liveItems.map((i) => i.position)).toEqual([0, 1]);
    } finally {
      store.close();
    }
  });

  it('AT-4103 & AT-4104: rejects obsolete revisions and blocks revision conflict on L0/required without silent overwrite', async () => {
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const store = new SqliteStoreAdapter(':memory:');
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const mutex = new SessionMutex();

    try {
      await admitContext({
        request: makeRequest('sess-conf', 0, ['handoff:L0-REQ']),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'l0-1',
              ref: 'handoff:L0-REQ',
              layer: 'L0',
              producer: 'themis',
              origin: 'themis:handoff/L0',
              source_revision: 'v2',
              digest: makeDigest('2'),
              scope: SCOPE,
              untrusted_data: false,
              content: { req: 'sealed-v2' },
            },
          ]),
        ],
      });

      // Obsolete v1 is rejected without modifying persisted v2.
      const obsProj = await admitContext({
        request: makeRequest('sess-conf', 1, ['handoff:L0-REQ']),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'l0-old',
              ref: 'handoff:L0-REQ',
              layer: 'L0',
              producer: 'themis',
              origin: 'themis:handoff/L0',
              source_revision: 'v1',
              digest: makeDigest('1'),
              scope: SCOPE,
              untrusted_data: false,
              content: { req: 'stale-v1' },
            },
          ]),
        ],
      });
      expect(obsProj.omissions.some((o) => o.reason === 'obsolete_revision')).toBe(true);
      expect(store.getSessionItems('sess-conf')[0]?.source_revision).toBe('v2');

      // P41-6 (SPEC-L02): obsolete revoked candidate emits ONLY obsolete_revision (no duplicate revoked_contribution).
      const obsRevProj = await admitContext({
        request: makeRequest('sess-conf', 2, ['handoff:L0-REQ']),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'l0-old-revoked',
              ref: 'handoff:L0-REQ',
              layer: 'L0',
              producer: 'themis',
              origin: 'themis:handoff/L0',
              source_revision: 'v1',
              digest: makeDigest('1'),
              scope: SCOPE,
              untrusted_data: false,
              validity: 'revoked',
              content: { req: 'stale-v1-revoked' },
            },
          ]),
        ],
      });
      const reqOmissions = obsRevProj.omissions.filter((o) => o.ref === 'handoff:L0-REQ');
      expect(reqOmissions.map((o) => o.reason)).toEqual(['obsolete_revision']);
      expect(store.getSessionItems('sess-conf')[0]?.source_revision).toBe('v2');

      // Conflict: same v2 revision with different digest on L0 blocks with exit 3.
      await expect(
        admitContext({
          request: makeRequest('sess-conf', 3, ['handoff:L0-REQ']),
          validator,
          store,
          tokenCounter,
          mutex,
          providers: [
            makeStaticProvider([
              {
                item_id: 'l0-conflict',
                ref: 'handoff:L0-REQ',
                layer: 'L0',
                producer: 'themis',
                origin: 'themis:handoff/L0',
                source_revision: 'v2',
                digest: makeDigest('9'),
                scope: SCOPE,
                untrusted_data: false,
                content: { req: 'tampered-v2' },
              },
            ]),
          ],
        }),
      ).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof DomainDecisionError &&
          err.exitCode === EXIT_CODES.BLOCKED_REQUIRED_CONTEXT
        );
      });
      // Persisted state remains untouched.
      expect(store.getSessionItems('sess-conf')[0]?.digest).toBe(makeDigest('2'));
    } finally {
      store.close();
    }
  });

  it('AT-4105: revocation deletes persisted item and transitively invalidates dependents + repacks positions', async () => {
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const store = new SqliteStoreAdapter(':memory:');
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const mutex = new SessionMutex();

    try {
      await admitContext({
        request: makeRequest('sess-rev', 0),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'a-1',
              ref: 'contribution:A',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/A',
              source_revision: 'v1',
              digest: makeDigest('a'),
              scope: SCOPE,
              untrusted_data: true,
              content: { name: 'A' },
            },
            {
              item_id: 'b-1',
              ref: 'contribution:B',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/B',
              source_revision: 'v1',
              digest: makeDigest('b'),
              scope: SCOPE,
              untrusted_data: true,
              depends_on_refs: ['contribution:A'],
              content: { name: 'B' },
            },
            {
              item_id: 'c-1',
              ref: 'contribution:C',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/C',
              source_revision: 'v1',
              digest: makeDigest('c'),
              scope: SCOPE,
              untrusted_data: true,
              depends_on_refs: ['contribution:B'],
              content: { name: 'C' },
            },
            {
              item_id: 'd-1',
              ref: 'contribution:D',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/D',
              source_revision: 'v1',
              digest: makeDigest('d'),
              scope: SCOPE,
              untrusted_data: true,
              content: { name: 'D' },
            },
          ]),
        ],
      });
      expect(store.getSessionItems('sess-rev').length).toBe(4);

      const p2 = await admitContext({
        request: makeRequest('sess-rev', 1),
        validator,
        store,
        tokenCounter,
        mutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'a-1',
              ref: 'contribution:A',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/A',
              source_revision: 'v2',
              digest: makeDigest('a'),
              scope: SCOPE,
              untrusted_data: true,
              validity: 'revoked',
              content: { name: 'A' },
            },
          ]),
        ],
      });

      const live = store.getSessionItems('sess-rev');
      expect(live.map((i) => i.ref)).toEqual(['contribution:D']);
      expect(live[0]?.position).toBe(0);
      expect(p2.admitted_items.map((i) => i.ref)).toEqual(['contribution:D']);
      expect(p2.omissions.some((o) => o.ref === 'contribution:A' && o.reason === 'revoked_contribution')).toBe(true);
      expect(p2.omissions.some((o) => o.ref === 'contribution:B' && o.reason === 'dependency_invalidated')).toBe(true);
      expect(p2.omissions.some((o) => o.ref === 'contribution:C' && o.reason === 'dependency_invalidated')).toBe(true);
    } finally {
      store.close();
    }
  });

  it('AT-4106: explicit prefix renewal when valid L0/L1 receives newer revision', () => {
    const tc = new CalibratedLexicalTokenCounter();
    const res = composeProjection({
      requestId: 'req-prefix-renew',
      currentRevision: 1,
      modelProfile: MODEL_PROFILE,
      requiredRefs: ['handoff:L0'],
      existingItems: [
        makeAdmitted({
          item_id: 'l0-1',
          layer: 'L0',
          ref: 'handoff:L0',
          source_revision: 'v1',
          digest: makeDigest('1'),
          content: { req: 'v1' },
        }),
      ],
      candidateDrafts: [
        makeDraft({
          item_id: 'l0-2',
          layer: 'L0',
          ref: 'handoff:L0',
          source_revision: 'v2',
          digest: makeDigest('2'),
          content: { req: 'v2' },
        }),
      ],
      initialOmissions: [],
      tokenCounter: tc,
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.prefixRenewed).toBe(true);
    expect(res.prefixRenewalReason).toBe('prefix_renewed_material_change');
    expect(res.projection.budget.cache_prefix_intact).toBe(false);
    expect(
      res.projection.omissions.some(
        (o) => o.ref === 'handoff:L0' && o.reason === 'prefix_renewed_material_change',
      ),
    ).toBe(true);
  });

  it('AT-4107: CAS failure rolls back deletions/updates atomically leaving DB identical to pre-turn state', () => {
    const store = new SqliteStoreAdapter(':memory:');
    try {
      const base = makeAdmitted({ item_id: 'i1', ref: 'doc:1', layer: 'L2', position: 0 });
      store.commitAdmission({
        session_id: 'sess-rb',
        request_id: 'r1',
        scope: SCOPE,
        expectedRevision: 0,
        newItems: [base],
        prefixDigest: makeDigest('0'),
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'r1',
          status: 'ok',
          revision: 1,
          window_state: 'FLOW_NORMAL',
          budget: { available_b: 10000, used_tokens: 20, lacuna_free_tokens: 9980, cache_prefix_intact: true },
          admitted_items: [{ item_id: 'i1', layer: 'L2', ref: 'doc:1', tokens: 20, mode: 'full' }],
          omissions: [],
        },
        nowIso: '2026-12-23T00:00:00.000Z',
      });

      // Trigger UNIQUE constraint failure inside BEGIN IMMEDIATE after deleting i1.
      const dupA = makeAdmitted({ item_id: 'i2', ref: 'doc:dup', layer: 'L2', position: 0 });
      const dupB = makeAdmitted({ item_id: 'i3', ref: 'doc:dup', layer: 'L2', position: 1 });
      expect(() =>
        store.commitAdmission({
          session_id: 'sess-rb',
          request_id: 'r2',
          scope: SCOPE,
          expectedRevision: 1,
          deletedItemIds: ['i1'],
          newItems: [dupA, dupB],
          prefixDigest: makeDigest('1'),
          projection: {
            schema: 'aether.ContextProjection/v1',
            request_id: 'r2',
            status: 'ok',
            revision: 2,
            window_state: 'FLOW_NORMAL',
            budget: { available_b: 10000, used_tokens: 40, lacuna_free_tokens: 9960, cache_prefix_intact: true },
            admitted_items: [],
            omissions: [],
          },
          nowIso: '2026-12-23T00:01:00.000Z',
        }),
      ).toThrow();

      // Atomic rollback restored i1 and revision 1.
      expect(store.getSession('sess-rb')?.revision).toBe(1);
      expect(store.getSessionItems('sess-rb').map((i) => i.item_id)).toEqual(['i1']);
    } finally {
      store.close();
    }
  });

  it('AT-4108 & BL-R4-02: restore unifies mutex lockKey by session_id and blocks after revocation', async () => {
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const store = new SqliteStoreAdapter(':memory:');
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const observedLockKeys: string[] = [];
    const baseMutex = new SessionMutex();
    const spyMutex = {
      runExclusive<T>(sessionId: string, fn: () => Promise<T>): Promise<T> {
        observedLockKeys.push(sessionId);
        return baseMutex.runExclusive(sessionId, fn);
      },
    } as SessionMutex;

    try {
      await admitContext({
        request: makeRequest('sess-lock', 0),
        validator,
        store,
        tokenCounter,
        mutex: spyMutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'k-1',
              ref: 'contribution:k1',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/k1',
              source_revision: 'v1',
              digest: makeDigest('k'),
              scope: SCOPE,
              untrusted_data: true,
              content: { text: 'alive' },
            },
          ]),
        ],
        nowIso: '2026-12-23T00:00:00.000Z',
      });

      const cp = await createCheckpoint({
        checkpointId: 'cp-lock-001',
        sessionId: 'sess-lock',
        scope: SCOPE,
        expectedRevision: 1,
        authorization: makeAuth('active'),
        nowIso: '2026-12-23T00:00:10.000Z',
        validator,
        store,
        mutex: spyMutex,
      });

      observedLockKeys.length = 0;
      const restored = await restoreSession({
        checkpointId: cp.checkpoint_id,
        scope: SCOPE,
        authorization: makeAuth('active'),
        nowIso: '2026-12-23T00:00:20.000Z',
        validator,
        store,
        mutex: spyMutex,
      });
      expect(restored.status).toBe('restored');
      // BL-R4-02: lock key MUST be cp.session_id, NOT cp.checkpoint_id.
      expect(observedLockKeys).toEqual(['sess-lock']);

      // Missing/cross-scope lookup fails non-leaking with exit 6 without acquiring mutex.
      observedLockKeys.length = 0;
      await expect(
        restoreSession({
          checkpointId: cp.checkpoint_id,
          scope: { workspace_id: 'other', project_id: 'other', role: 'executor' },
          authorization: makeAuth('active'),
          nowIso: '2026-12-23T00:00:20.000Z',
          validator,
          store,
          mutex: spyMutex,
        }),
      ).rejects.toSatisfy(
        (err: unknown) => err instanceof ProcessError && err.exitCode === EXIT_CODES.OPERATIONAL_FAILURE,
      );
      expect(observedLockKeys).toEqual([]);

      // Revoking item advances session and blocks restore with exit 3 & side_effects_replayed === 0.
      await admitContext({
        request: makeRequest('sess-lock', 1),
        validator,
        store,
        tokenCounter,
        mutex: spyMutex,
        providers: [
          makeStaticProvider([
            {
              item_id: 'k-1',
              ref: 'contribution:k1',
              layer: 'L2',
              producer: 'metis',
              origin: 'metis:kb/k1',
              source_revision: 'v2',
              digest: makeDigest('k'),
              scope: SCOPE,
              untrusted_data: true,
              validity: 'revoked',
              content: { text: 'alive' },
            },
          ]),
        ],
        nowIso: '2026-12-23T00:00:30.000Z',
      });

      await expect(
        restoreSession({
          checkpointId: cp.checkpoint_id,
          scope: SCOPE,
          authorization: makeAuth('active'),
          nowIso: '2026-12-23T00:00:40.000Z',
          validator,
          store,
          mutex: spyMutex,
        }),
      ).rejects.toSatisfy((err: unknown) => {
        return (
          err instanceof DomainDecisionError &&
          err.exitCode === EXIT_CODES.BLOCKED_REQUIRED_CONTEXT &&
          err.payload?.['side_effects_replayed'] === 0
        );
      });
    } finally {
      store.close();
    }
  });
});
