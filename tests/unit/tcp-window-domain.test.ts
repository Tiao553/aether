import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createOutputFilter } from '../../src/adapters/output-filter/registry.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { composeProjection } from '../../src/application/compose.js';
import { runMicroFold } from '../../src/application/micro-fold.js';
import { DeterministicD3CompactionStrategy } from '../../src/application/window-control.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import {
  COMPACTION_PREFIX_RATIO,
  computeLacunaThresholds,
} from '../../src/domain/lacuna-policy.js';
import type { AdmittedContextItem, ScopeRef } from '../../src/domain/layers.js';
import { evaluateWindowState } from '../../src/domain/state-machine.js';
import {
  createInitialTcpWindowState,
  tcpWindowStep,
} from '../../src/domain/tcp-aimd-window.js';
import type { ModelProfile } from '../../src/domain/token-budget.js';

interface PressureTrace {
  readonly turns: readonly {
    readonly turn: number;
    readonly event: string;
    readonly expected_revision: number;
    readonly layer: string;
    readonly tokens: number;
    readonly expected_state: string;
  }[];
}

const sessionPressureTrace = JSON.parse(
  readFileSync(resolve(resolvePackageRoot(), 'tests/fixtures/sessions/session-pressure-01.json'), 'utf8'),
) as PressureTrace;

const PROFILE: ModelProfile = {
  id: 'claude-sonnet-4',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
};

const SCOPE: ScopeRef = {
  workspace_id: 'ws-01',
  project_id: 'proj-a',
  role: 'builder',
};

function makeItem(
  overrides: Partial<AdmittedContextItem> & {
    item_id: string;
    layer: AdmittedContextItem['layer'];
    ref: string;
    tokens: number;
  },
): AdmittedContextItem {
  return {
    position: 0,
    producer: 'harness',
    origin: `origin:${overrides.ref}`,
    source_revision: 'rev-1',
    digest: `sha256:${'a'.repeat(64)}`,
    untrusted_data: overrides.layer !== 'L0',
    mode: 'full',
    content: { summary: overrides.ref },
    admitted_revision: 1,
    ...overrides,
  };
}

describe('TCP/AIMD window domain, Lacuna policy, hysteresis, and BL-R1-01/03', () => {
  it('computes exact Lacuna thresholds matching session-pressure-01.json', () => {
    const thresholds = computeLacunaThresholds(PROFILE);
    expect(COMPACTION_PREFIX_RATIO).toBe(0.85);
    expect(thresholds.available_b).toBe(191808);
    expect(thresholds.lacuna_target).toBe(57542);
    expect(thresholds.soft_ceiling).toBe(134266);
    expect(thresholds.hysteresis_margin_tokens).toBe(5754);
    expect(thresholds.exit_ceiling).toBe(128512);
    expect(thresholds.compaction_prefix_limit).toBe(163037);
  });

  it('AT-209 & AT-210: transitions to COMPACTION (D3 pure) on L0+L1 >= 85% or L3 exhausted at safe_boundary, and CRITICAL on L0 > available_b', () => {
    const thresholds = computeLacunaThresholds(PROFILE);

    // L0 + L1 >= 85% -> COMPACTION D3
    const saturated = evaluateWindowState({
      previousState: 'FLOW_NORMAL',
      previousStableTurnsUnderExit: 0,
      minStableTurns: 1,
      l0Tokens: 100000,
      l1Tokens: 63037,
      usedTokens: 163037,
      safeBoundary: false,
      l3Exhausted: false,
      thresholds,
    });
    expect(saturated.nextState).toBe('COMPACTION');
    expect(saturated.checkpointRenewRequired).toBe(true);
    expect(saturated.compactionMode).toBe('D3');
    expect(saturated.compactionReason).toBe('l0_l1_prefix_saturated');

    // Seam ADR-005: DeterministicD3CompactionStrategy
    const plan = new DeterministicD3CompactionStrategy().plan({
      session_id: 'sess-1',
      revision: 1,
      reason: 'l0_l1_prefix_saturated',
      available_b: thresholds.available_b,
      soft_ceiling: thresholds.soft_ceiling,
      used_tokens: 163037,
      l0_tokens: 100000,
      l1_tokens: 63037,
      prefix_digest: `sha256:${'0'.repeat(64)}`,
    });
    expect(plan.mode).toBe('D3');
    expect(plan.action).toBe('checkpoint_and_renew');
    expect(plan.checkpoint_renew_required).toBe(true);
    expect(plan.preserves_prefix_digest).toBe(true);

    // L3 exhausted at safe_boundary above soft_ceiling -> COMPACTION D3
    const exhausted = evaluateWindowState({
      previousState: 'MICRO_PRESSURE',
      previousStableTurnsUnderExit: 0,
      minStableTurns: 1,
      l0Tokens: 10000,
      l1Tokens: 20000,
      usedTokens: 140000,
      safeBoundary: true,
      l3Exhausted: true,
      thresholds,
    });
    expect(exhausted.nextState).toBe('COMPACTION');
    expect(exhausted.checkpointRenewRequired).toBe(true);
    expect(exhausted.compactionReason).toBe('l3_exhausted_at_safe_boundary');

    // L0 > available_b -> CRITICAL
    const critical = evaluateWindowState({
      previousState: 'FLOW_NORMAL',
      previousStableTurnsUnderExit: 0,
      minStableTurns: 1,
      l0Tokens: 191809,
      l1Tokens: 0,
      usedTokens: 191809,
      safeBoundary: false,
      l3Exhausted: true,
      thresholds,
    });
    expect(critical.nextState).toBe('CRITICAL');
    expect(critical.checkpointRenewRequired).toBe(false);
  });

  it('AT-211: reproduces session-pressure-01.json turns 1->5 deterministically with micro_fold', () => {
    const counter = new CalibratedLexicalTokenCounter();
    const filter = createOutputFilter('snip');
    let state = createInitialTcpWindowState(PROFILE);

    let l0 = 0;
    let l1 = 0;
    let l3 = 0;

    for (const turn of sessionPressureTrace.turns) {
      if (turn.turn === 5) {
        // Turn 5: post-fold tail cleared / pre.model check -> returns to FLOW_NORMAL
        l3 = 0;
      } else if (turn.layer === 'L0') {
        l0 += turn.tokens;
      } else if (turn.layer === 'L1') {
        l1 += turn.tokens;
      } else if (turn.layer === 'L3') {
        l3 += turn.tokens;
      }

      if (turn.turn === 4) {
        const items: AdmittedContextItem[] = [
          makeItem({ item_id: 'l0-1', layer: 'L0', ref: 'handoff:T-1', tokens: l0, untrusted_data: false }),
          makeItem({ item_id: 'l1-1', layer: 'L1', ref: 'contribution:c1', tokens: l1 }),
          makeItem({
            item_id: 'l3-1',
            layer: 'L3',
            ref: 'artifact:pytest',
            position: 0,
            tokens: l3,
            content: 'cwd: C:/workspace/sample-project\ncommand: pytest\nexit_code: 1\n' + 'tests/test_a.py::test_1 PASSED\n'.repeat(1200),
          }),
        ];
        const foldRes = runMicroFold({
          sessionId: 'session-pressure-01',
          scope: SCOPE,
          items,
          modelProfile: PROFILE,
          previousWindowState: state,
          safeBoundary: false,
          outputFilter: filter,
          tokenCounter: counter,
        });
        expect(foldRes.stepResult.next_state.window_state).toBe(turn.expected_state);
        expect(foldRes.cachePrefixIntact).toBe(true);
        expect(foldRes.transformLineage).toBe('D3_TCP_MICRO_FOLD');
        expect(foldRes.omissions.length).toBeGreaterThan(0);
        expect(foldRes.omissions[0]?.restore_uri).toMatch(/^artifact:\/\/sha256\/[0-9a-f]{64}$/);
        state = foldRes.stepResult.next_state;
        continue;
      }

      const step = tcpWindowStep(PROFILE, state, {
        l0_tokens: l0,
        l1_tokens: l1,
        l2_tokens: 0,
        l3_tokens: l3,
        safe_boundary: false,
        l3_exhausted: l3 === 0,
      });
      expect(step.next_state.window_state).toBe(turn.expected_state);
      state = step.next_state;
    }
  });

  it('prevents oscillation inside dead band (exit_ceiling, soft_ceiling]', () => {
    const thresholds = computeLacunaThresholds(PROFILE);
    const deadBandMid = Math.floor((thresholds.exit_ceiling + thresholds.soft_ceiling) / 2);

    // Entering MICRO_PRESSURE above soft_ceiling stays MICRO_PRESSURE inside dead band.
    let state = createInitialTcpWindowState(PROFILE);
    state = tcpWindowStep(PROFILE, state, {
      l0_tokens: 1000,
      l1_tokens: 5000,
      l2_tokens: 0,
      l3_tokens: thresholds.soft_ceiling + 100,
      safe_boundary: false,
      l3_exhausted: false,
    }).next_state;
    expect(state.window_state).toBe('MICRO_PRESSURE');

    for (let i = 0; i < 10; i += 1) {
      const value = i % 2 === 0 ? deadBandMid : thresholds.soft_ceiling;
      state = tcpWindowStep(PROFILE, state, {
        l0_tokens: 1000,
        l1_tokens: 5000,
        l2_tokens: 0,
        l3_tokens: value - 6000,
        safe_boundary: false,
        l3_exhausted: false,
      }).next_state;
      expect(state.window_state).toBe('MICRO_PRESSURE');
    }

    // Crossing below exit_ceiling recovers to FLOW_NORMAL.
    state = tcpWindowStep(PROFILE, state, {
      l0_tokens: 1000,
      l1_tokens: 5000,
      l2_tokens: 0,
      l3_tokens: thresholds.exit_ceiling - 6000,
      safe_boundary: false,
      l3_exhausted: false,
    }).next_state;
    expect(state.window_state).toBe('FLOW_NORMAL');
  });

  it('BL-R1-01 & BL-R1-03 & BL-R1-05: locale-free registry order, required_ref_budget_overflow reason, and dynamic COMPACTION window_state in compose', () => {
    // BL-R1-01: SchemaRegistry ordering deterministic via compareCodeUnits
    const registry = loadSchemaRegistry(resolvePackageRoot());
    const ids = registry.list().map((entry) => entry.id);
    expect(ids[0]).toBe('r05.Envelope/v1');
    const rest = ids.slice(1);
    const expectedRest = [...rest].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(rest).toEqual(expectedRest);

    // BL-R1-03: non-L0 required_ref exceeding budget returns distinct reason
    const counter = new CalibratedLexicalTokenCounter();
    const tinyProfile: ModelProfile = {
      id: 'claude-sonnet-4',
      input_limit: 1024,
      output_reserve: 900,
      lacuna_ratio: 0.2,
    };
    const reqNonL0 = composeProjection({
      requestId: 'req-bl-r1-03',
      currentRevision: 0,
      modelProfile: tinyProfile,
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
    if (reqNonL0.kind === 'blocked') {
      expect(reqNonL0.reason).toBe('required_ref_budget_overflow');
    }

    // BL-R1-05: dynamic COMPACTION state in composeProjection when L0+L1 >= 85%
    const compProfile: ModelProfile = {
      id: 'claude-sonnet-4',
      input_limit: 2048,
      output_reserve: 1048, // available_b = 1000, compaction_prefix_limit = 850
      lacuna_ratio: 0.1,
    };
    const compRes = composeProjection({
      requestId: 'req-bl-r1-05',
      currentRevision: 1,
      modelProfile: compProfile,
      requiredRefs: ['handoff:T-1'],
      existingItems: [
        makeItem({ item_id: 'l0-1', layer: 'L0', ref: 'handoff:T-1', tokens: 500, untrusted_data: false }),
        makeItem({ item_id: 'l1-1', layer: 'L1', ref: 'contribution:c1', tokens: 360 }),
      ],
      candidateDrafts: [],
      initialOmissions: [],
      tokenCounter: counter,
    });
    expect(compRes.kind).toBe('ok');
    if (compRes.kind === 'ok') {
      expect(compRes.projection.window_state).toBe('COMPACTION');
    }
  });

  it('GAP-02, GAP-03, GAP-10: deduplicates omissions[] on fold->evict, uses real SHA-256 in-memory URI, and resets stable_turns_under_exit', () => {
    const counter = new CalibratedLexicalTokenCounter();
    const filter = createOutputFilter('snip');

    // GAP-03: Two buffers sharing identical first 32 bytes must produce distinct real SHA-256 URIs
    const sharedPrefix = 'cwd: C:/workspace/sample-project\ncommand: pytest\nexit_code: 1\n';
    const contentA = `${sharedPrefix}${'tests/test_a.py::test_1 PASSED\n'.repeat(120)}UNIQUE_TAIL_A`;
    const contentB = `${sharedPrefix}${'tests/test_a.py::test_1 PASSED\n'.repeat(120)}UNIQUE_TAIL_B`;
    const expectedShaA = createHash('sha256').update(Buffer.from(contentA, 'utf8')).digest('hex');
    const expectedShaB = createHash('sha256').update(Buffer.from(contentB, 'utf8')).digest('hex');
    expect(expectedShaA).not.toBe(expectedShaB);

    const smallProfile: ModelProfile = {
      id: 'claude-sonnet-4',
      input_limit: 1200,
      output_reserve: 200, // available_b = 1000, soft_ceiling = 700, exit_ceiling = 670
      lacuna_ratio: 0.3,
    };
    const init = createInitialTcpWindowState(smallProfile);

    const resA = runMicroFold({
      sessionId: 'sess-sha',
      scope: SCOPE,
      items: [
        makeItem({ item_id: 'l0', layer: 'L0', ref: 'handoff:1', tokens: 100, untrusted_data: false }),
        makeItem({ item_id: 'l3-a', layer: 'L3', ref: 'artifact:same-prefix', tokens: 700, content: contentA }),
      ],
      modelProfile: smallProfile,
      previousWindowState: init,
      safeBoundary: false,
      outputFilter: filter,
      tokenCounter: counter,
    });
    const resB = runMicroFold({
      sessionId: 'sess-sha',
      scope: SCOPE,
      items: [
        makeItem({ item_id: 'l0', layer: 'L0', ref: 'handoff:1', tokens: 100, untrusted_data: false }),
        makeItem({ item_id: 'l3-b', layer: 'L3', ref: 'artifact:same-prefix', tokens: 700, content: contentB }),
      ],
      modelProfile: smallProfile,
      previousWindowState: init,
      safeBoundary: false,
      outputFilter: filter,
      tokenCounter: counter,
    });
    expect(resA.omissions[0]?.restore_uri).toBe(`artifact://sha256/${expectedShaA}`);
    expect(resB.omissions[0]?.restore_uri).toBe(`artifact://sha256/${expectedShaB}`);
    expect(resA.omissions[0]?.restore_uri).not.toBe(resB.omissions[0]?.restore_uri);

    // GAP-02 & GAP-10: Item folded in Step A then evicted in Step B produces exactly 1 omission entry
    // and resets stable_turns_under_exit to 0 even when min_stable_turns = 2.
    const evictProfile: ModelProfile = {
      id: 'claude-sonnet-4',
      input_limit: 1200,
      output_reserve: 400, // available_b = 800, soft_ceiling = 560, exit_ceiling = 536
      lacuna_ratio: 0.3,
    };
    const evictRes = runMicroFold({
      sessionId: 'sess-evict',
      scope: SCOPE,
      items: [
        makeItem({ item_id: 'l0', layer: 'L0', ref: 'handoff:1', tokens: 500, untrusted_data: false }),
        makeItem({
          item_id: 'l3-big',
          layer: 'L3',
          ref: 'artifact:evict-me',
          tokens: 600,
          content: `${sharedPrefix}${'tests/test_a.py::test_1 PASSED\n'.repeat(200)}`,
        }),
      ],
      modelProfile: evictProfile,
      previousWindowState: { ...createInitialTcpWindowState(evictProfile), stable_turns_under_exit: 1 },
      safeBoundary: false,
      outputFilter: filter,
      tokenCounter: counter,
      config: {
        beta: 0.5,
        additive_increase_ratio: 0.05,
        hysteresis_ratio: 0.03,
        min_stable_turns: 2,
      },
    });
    const refs = evictRes.omissions.map((o) => o.ref);
    expect(new Set(refs).size).toBe(refs.length);
    expect(evictRes.omissions).toHaveLength(1);
    expect(evictRes.omissions[0]?.reason).toBe('l3_evicted_to_blob');
    expect(evictRes.omissions[0]?.restore_uri).toMatch(/^artifact:\/\/sha256\/[0-9a-f]{64}$/);
    expect(evictRes.foldedUpdates).toHaveLength(0);
    expect(evictRes.evictedL3ItemIds).toEqual(['l3-big']);
    expect(evictRes.stepResult.next_state.window_state).toBe('MICRO_PRESSURE');
    expect(evictRes.stepResult.next_state.stable_turns_under_exit).toBe(0);
  });
});
