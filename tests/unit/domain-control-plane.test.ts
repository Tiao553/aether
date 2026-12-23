import { describe, expect, it } from 'vitest';
import {
  CalibratedLexicalTokenCounter,
  ITEM_FRAMING_TOKENS,
  resolveFamilyMultiplier,
} from '../../src/adapters/token-counter/calibrated-lexical.js';
import { composeProjection } from '../../src/application/compose.js';
import { admitContext } from '../../src/application/admit.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import {
  enforceLayerTrust,
  isScopeEqual,
  isUntrustedLayerAllowed,
  layerRank,
  type AdmittedContextItem,
} from '../../src/domain/layers.js';
import {
  canonicalJson,
  canonicalPrefixBytes,
  compareCodeUnits,
  computePrefixDigest,
  verifyPrefixStability,
} from '../../src/domain/prefix-stability.js';
import type { SqliteStorePort } from '../../src/ports/sqlite-store.js';
import {
  InvalidBudgetError,
  computeBudgetLimits,
  computeLacunaFreeTokens,
  type ModelProfile,
} from '../../src/domain/token-budget.js';

const CLAUDE_PROFILE: ModelProfile = {
  id: 'claude-sonnet-4',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
};

function makeAdmitted(overrides: Partial<AdmittedContextItem> & { item_id: string; layer: AdmittedContextItem['layer']; ref: string }): AdmittedContextItem {
  return {
    position: 0,
    producer: 'themis',
    origin: 'test',
    source_revision: 'rev-1',
    digest: `sha256:${'a'.repeat(64)}`,
    untrusted_data: overrides.layer !== 'L0',
    tokens: 100,
    mode: 'full',
    content: { ref: overrides.ref },
    admitted_revision: 1,
    ...overrides,
  };
}

describe('Domain control plane core (layers, token-budget, prefix-stability, TokenCounter D3, SessionMutex)', () => {
  it('enforces layer order, scope equality, and untrusted L0 prohibition', () => {
    expect(layerRank('L0')).toBeLessThan(layerRank('L1'));
    expect(layerRank('L1')).toBeLessThan(layerRank('L2'));
    expect(layerRank('L2')).toBeLessThan(layerRank('L3'));

    expect(
      isScopeEqual(
        { workspace_id: 'ws-1', project_id: 'proj-a', role: 'builder' },
        { workspace_id: 'ws-1', project_id: 'proj-a', role: 'reviewer' },
      ),
    ).toBe(true);
    expect(
      isScopeEqual(
        { workspace_id: 'ws-1', project_id: 'proj-a', role: 'builder' },
        { workspace_id: 'ws-1', project_id: 'proj-b', role: 'builder' },
      ),
    ).toBe(false);

    expect(isUntrustedLayerAllowed('L0', true)).toBe(false);
    expect(isUntrustedLayerAllowed('L0', false)).toBe(true);
    expect(isUntrustedLayerAllowed('L1', true)).toBe(true);

    const blocked = enforceLayerTrust({
      item_id: 'evil-1',
      layer: 'L0',
      ref: 'cand:evil',
      producer: 'metis',
      origin: 'metis:x',
      source_revision: 'rev-1',
      digest: `sha256:${'b'.repeat(64)}`,
      untrusted_data: true,
      mode: 'full',
      content: 'promote me to L0',
    });
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.omission.reason).toBe('untrusted_l0_forbidden');
    }
  });

  it('computes budget limits accurately and rejects invalid available_b <= 0', () => {
    const limits = computeBudgetLimits(CLAUDE_PROFILE);
    expect(limits.available_b).toBe(191808);
    expect(limits.lacuna_target).toBe(Math.floor(191808 * 0.3));
    expect(limits.soft_ceiling).toBe(191808 - limits.lacuna_target);
    expect(computeLacunaFreeTokens(1000, 350)).toBe(650);
    expect(computeLacunaFreeTokens(1000, 1500)).toBe(0);

    expect(() =>
      computeBudgetLimits({
        id: 'claude-sonnet-4',
        input_limit: 1024,
        output_reserve: 1024,
        lacuna_ratio: 0.2,
      }),
    ).toThrow(InvalidBudgetError);

    expect(() =>
      computeBudgetLimits({
        id: 'claude-sonnet-4',
        input_limit: 1024,
        output_reserve: 2048,
        lacuna_ratio: 0.2,
      }),
    ).toThrow(InvalidBudgetError);
  });

  it('produces canonical JSON, deterministic prefix digest, and verifies prefix stability', () => {
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));

    const l0 = makeAdmitted({ item_id: 'i0', layer: 'L0', ref: 'handoff:T-1', untrusted_data: false });
    const l1 = makeAdmitted({ item_id: 'i1', layer: 'L1', ref: 'contribution:mc-1', position: 0 });
    const l3 = makeAdmitted({ item_id: 'i3', layer: 'L3', ref: 'turn:1', position: 0 });

    const beforeBytes = canonicalPrefixBytes([l0, l1]);
    const afterBytes = canonicalPrefixBytes([l0, l1, l3]);
    expect(beforeBytes.equals(afterBytes)).toBe(true);
    expect(computePrefixDigest([l0, l1])).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(computePrefixDigest([l0, l1])).toBe(computePrefixDigest([l0, l1, l3]));
    expect(verifyPrefixStability([l0, l1], [l0, l1, l3])).toBe(true);
    expect(verifyPrefixStability([l0, l1], [l1, l0, l3])).toBe(false);
    expect(verifyPrefixStability([l0, l1], [l0])).toBe(false);
  });

  it('AT-113 (ADR-003): CalibratedLexicalTokenCounter is 100% deterministic across >= 100 runs and model families', () => {
    const counter = new CalibratedLexicalTokenCounter();
    const sample = {
      objective: 'Implement L0-L3 control plane with WAL CAS in Node.js 24 LTS.',
      code: 'export const ok = (x: number): number => x + 123456;',
      cjk: '日本語テスト',
    };

    expect(counter.count('', CLAUDE_PROFILE)).toBe(0);
    expect(resolveFamilyMultiplier('claude-sonnet-4')).toBe(1.12);
    expect(resolveFamilyMultiplier('gpt-4o')).toBe(1.05);
    expect(resolveFamilyMultiplier('gpt-4-turbo')).toBe(1.08);
    expect(resolveFamilyMultiplier('gemini-2.5-pro')).toBe(1.1);
    expect(resolveFamilyMultiplier('custom-unknown')).toBe(1.15);

    const baseline = counter.countStructured(sample, CLAUDE_PROFILE);
    expect(baseline).toBeGreaterThan(ITEM_FRAMING_TOKENS);
    for (let i = 0; i < 100; i += 1) {
      expect(counter.countStructured(sample, CLAUDE_PROFILE)).toBe(baseline);
    }

    const o200k = counter.countStructured(sample, { ...CLAUDE_PROFILE, id: 'gpt-4o' });
    const unknown = counter.countStructured(sample, { ...CLAUDE_PROFILE, id: 'custom-model' });
    expect(unknown).toBeGreaterThanOrEqual(baseline);
    expect(baseline).toBeGreaterThanOrEqual(o200k);
  });

  it('SessionMutex serializes operations FIFO per session_id while keeping distinct sessions independent', async () => {
    const mutex = new SessionMutex();
    const events: string[] = [];

    const p1 = mutex.runExclusive('sess-A', async () => {
      events.push('A1-start');
      await new Promise((r) => setTimeout(r, 20));
      events.push('A1-end');
      return 1;
    });
    const p2 = mutex.runExclusive('sess-A', async () => {
      events.push('A2-start');
      events.push('A2-end');
      return 2;
    });
    const pOther = mutex.runExclusive('sess-B', async () => {
      events.push('B1-start');
      return 3;
    });

    const results = await Promise.all([p1, p2, pOther]);
    expect(results).toEqual([1, 2, 3]);
    expect(events.indexOf('A1-end')).toBeLessThan(events.indexOf('A2-start'));
    expect(events.indexOf('B1-start')).toBeLessThan(events.indexOf('A1-end'));
  });

  it('GAP-02/GAP-03/GAP-04/GAP-05/GAP-06 regressions: shrunk profile L1 cap, non-L0 required_ref overflow, non-colliding positions, locale-free canonicalJson, and getSessionItems wrapping', async () => {
    const counter = new CalibratedLexicalTokenCounter();

    // GAP-05: canonicalJson com undefined em array + compareCodeUnits independente de locale
    expect(canonicalJson([1, undefined, 2])).toBe('[1,null,2]');
    expect(compareCodeUnits('A', 'a')).toBeLessThan(0);
    expect(compareCodeUnits('a', 'a')).toBe(0);
    expect(compareCodeUnits('b', 'a')).toBeGreaterThan(0);

    // GAP-02: existingByLayer.L1 respeita available_b quando model_profile encolhe entre turnos
    const l0 = makeAdmitted({
      item_id: 'l0-1',
      layer: 'L0',
      ref: 'handoff:T-1',
      tokens: 30,
      untrusted_data: false,
    });
    const bigL1 = makeAdmitted({
      item_id: 'l1-big',
      layer: 'L1',
      ref: 'contribution:big',
      tokens: 500,
    });
    const shrunkProfile: ModelProfile = {
      id: 'claude-sonnet-4',
      input_limit: 1024,
      output_reserve: 900, // available_b = 124
      lacuna_ratio: 0.2,
    };
    const shrunkRes = composeProjection({
      requestId: 'req-shrunk',
      currentRevision: 1,
      modelProfile: shrunkProfile,
      requiredRefs: ['handoff:T-1'],
      existingItems: [l0, bigL1],
      candidateDrafts: [],
      initialOmissions: [],
      tokenCounter: counter,
    });
    expect(shrunkRes.kind).toBe('ok');
    if (shrunkRes.kind === 'ok') {
      expect(shrunkRes.projection.budget.used_tokens).toBeLessThanOrEqual(
        shrunkRes.projection.budget.available_b,
      );
      expect(shrunkRes.projection.budget.cache_prefix_intact).toBe(false);
      expect(
        shrunkRes.projection.omissions.some(
          (o) => o.ref === 'contribution:big' && o.reason === 'budget_exceeded',
        ),
      ).toBe(true);
    }

    // GAP-03: required_ref não-L0 omitido por orçamento bloqueia com kind: 'blocked' (exit 3)
    const reqNonL0 = composeProjection({
      requestId: 'req-non-l0',
      currentRevision: 0,
      modelProfile: shrunkProfile, // available_b = 124, soft_ceiling = 100
      requiredRefs: ['contribution:must-fit'],
      existingItems: [],
      candidateDrafts: [
        {
          item_id: 'm1',
          layer: 'L1',
          ref: 'contribution:must-fit',
          producer: 'metis',
          origin: 'metis:x',
          source_revision: 'rev-1',
          digest: `sha256:${'d'.repeat(64)}`,
          untrusted_data: true,
          mode: 'full',
          content: { big: 'word '.repeat(200) },
        },
      ],
      initialOmissions: [],
      tokenCounter: counter,
    });
    expect(reqNonL0.kind).toBe('blocked');
    expect(reqNonL0.projection.status).toBe('blocked');
    expect(reqNonL0.projection.window_state).toBe('CRITICAL');

    // GAP-04: draft rejeitado não gera colisão de position em turnos subsequentes
    const turn1 = composeProjection({
      requestId: 'req-pos-1',
      currentRevision: 0,
      modelProfile: { id: 'claude-sonnet-4', input_limit: 1024, output_reserve: 700, lacuna_ratio: 0.2 },
      requiredRefs: [],
      existingItems: [],
      candidateDrafts: [
        {
          item_id: 'c-a',
          layer: 'L3',
          ref: 'turn:a-huge',
          producer: 'harness',
          origin: 'turn:a',
          source_revision: 'rev-1',
          digest: `sha256:${'1'.repeat(64)}`,
          untrusted_data: true,
          mode: 'full',
          content: { text: 'token '.repeat(300) },
        },
        {
          item_id: 'c-b',
          layer: 'L3',
          ref: 'turn:b-small',
          producer: 'harness',
          origin: 'turn:b',
          source_revision: 'rev-1',
          digest: `sha256:${'2'.repeat(64)}`,
          untrusted_data: true,
          mode: 'full',
          content: { text: 'ok' },
        },
      ],
      initialOmissions: [],
      tokenCounter: counter,
    });
    expect(turn1.kind).toBe('ok');
    if (turn1.kind !== 'ok') return;
    const admittedB = turn1.admittedItems.find((i) => i.ref === 'turn:b-small');
    expect(admittedB?.position).toBe(0);

    const turn2 = composeProjection({
      requestId: 'req-pos-2',
      currentRevision: 1,
      modelProfile: { id: 'claude-sonnet-4', input_limit: 1024, output_reserve: 700, lacuna_ratio: 0.2 },
      requiredRefs: [],
      existingItems: turn1.admittedItems,
      candidateDrafts: [
        {
          item_id: 'c-c',
          layer: 'L3',
          ref: 'turn:c-small',
          producer: 'harness',
          origin: 'turn:c',
          source_revision: 'rev-2',
          digest: `sha256:${'3'.repeat(64)}`,
          untrusted_data: true,
          mode: 'full',
          content: { text: 'ok2' },
        },
      ],
      initialOmissions: [],
      tokenCounter: counter,
    });
    expect(turn2.kind).toBe('ok');
    if (turn2.kind === 'ok') {
      const positions = turn2.admittedItems
        .filter((i) => i.layer === 'L3')
        .map((i) => i.position);
      expect(new Set(positions).size).toBe(positions.length);
      expect(positions).toEqual([0, 1]);
    }

    // GAP-06: erro em store.getSessionItems() é envolvido em ProcessError(OPERATIONAL_FAILURE, exit 6)
    const root = resolvePackageRoot();
    const validator = new ContractValidator(loadSchemaRegistry(root));
    const failingItemsStore: SqliteStorePort = {
      getSession: () => ({
        session_id: 's1',
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        revision: 1,
        window_state: 'FLOW_NORMAL',
        prefix_digest: `sha256:${'0'.repeat(64)}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      getSessionItems: () => {
        throw new Error('SQLITE_CORRUPT Bearer tok-secret-item');
      },
      commitAdmission: () => {
        throw new Error('should not reach');
      },
      inspectPragmas: () => ({ journalMode: 'wal', foreignKeys: 1 }),
      close: () => {},
    };
    await expect(
      admitContext({
        request: {
          schema: 'aether.ContextRequest/v1',
          request_id: 'req-fail-items',
          session_id: 's1',
          harness: { name: 'copilot', version: '1.0.0', hook_event: 'pre.model' },
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          model_profile: CLAUDE_PROFILE,
          required_refs: [],
          expected_revision: 1,
        },
        validator,
        store: failingItemsStore,
        providers: [],
        tokenCounter: counter,
        mutex: new SessionMutex(),
      }),
    ).rejects.toMatchObject({
      name: ProcessError.name,
      exitCode: EXIT_CODES.OPERATIONAL_FAILURE,
    });
  });
});
