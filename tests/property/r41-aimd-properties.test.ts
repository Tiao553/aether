import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { composeProjection } from '../../src/application/compose.js';
import { runMicroFold } from '../../src/application/micro-fold.js';
import type { AdmittedContextItem, ScopeRef } from '../../src/domain/layers.js';
import { computeLacunaThresholds } from '../../src/domain/lacuna-policy.js';
import {
  DEFAULT_TCP_WINDOW_CONFIG,
  createInitialTcpWindowState,
  tcpWindowStep,
} from '../../src/domain/tcp-aimd-window.js';
import type { OutputFilter } from '../../src/ports/output-filter.js';

const SCOPE: ScopeRef = { workspace_id: 'ws-prop', project_id: 'proj-prop', role: 'executor' };

const mockFilter: OutputFilter = {
  engine: 'snip',
  filter() {
    return {
      engine: 'snip',
      transform_lineage: 'D3_TCP_MICRO_FOLD',
      filtered_output: 'ok',
      metadata: {
        cwd: '.',
        command: 'cmd',
        exit_code: 0,
        paths: [],
        diagnostics: [],
        summary_text: 'ok',
      },
    };
  },
};

function makeDigest(seed: number): string {
  return `sha256:${seed.toString(16).padStart(64, '0').slice(0, 64)}`;
}

describe('R4.1 GAP-02 property-based AIMD invariants (AT-4111)', () => {
  it('AT-4111: maintains AI/MD bounds, hysteresis, anti-oscillation, COMPACTION escalation, and L0+L1 integrity', () => {
    const tc = new CalibratedLexicalTokenCounter();

    fc.assert(
      fc.property(
        fc.integer({ min: 8_192, max: 200_000 }),
        fc.integer({ min: 10, max: 40 }).map((n) => n / 100),
        fc.integer({ min: 1, max: 3 }),
        fc.array(
          fc.record({
            l0: fc.integer({ min: 100, max: 4_000 }),
            l1: fc.integer({ min: 100, max: 4_000 }),
            l2: fc.integer({ min: 0, max: 2_000 }),
            l3: fc.integer({ min: 0, max: 80_000 }),
            safeBoundary: fc.boolean(),
          }),
          { minLength: 4, maxLength: 16 },
        ),
        (inputLimit, lacunaRatio, minStableTurns, turns) => {
          const profile = {
            id: 'prop-profile',
            input_limit: inputLimit,
            output_reserve: 512,
            lacuna_ratio: lacunaRatio,
          };
          const cfg = {
            ...DEFAULT_TCP_WINDOW_CONFIG,
            min_stable_turns: minStableTurns,
          };
          const thresholds = computeLacunaThresholds(profile, cfg.hysteresis_ratio);
          let state = createInitialTcpWindowState(profile);

          for (const turn of turns) {
            const total = turn.l0 + turn.l1 + turn.l2 + turn.l3;
            const prevCwnd = state.cwnd_l3;
            const prevState = state.window_state;

            const step = tcpWindowStep(
              profile,
              state,
              {
                l0_tokens: turn.l0,
                l1_tokens: turn.l1,
                l2_tokens: turn.l2,
                l3_tokens: turn.l3,
                safe_boundary: turn.safeBoundary,
                l3_exhausted: turn.l3 === 0,
              },
              cfg,
            );

            // Non-negative bounds invariant.
            expect(step.next_state.cwnd_l3).toBeGreaterThanOrEqual(0);
            expect(step.next_state.ssthresh_l3).toBeGreaterThanOrEqual(0);

            // Prolonged pressure inside dead band must never oscillate back to FLOW_NORMAL.
            if (
              prevState === 'MICRO_PRESSURE' &&
              total > thresholds.exit_ceiling &&
              total <= thresholds.soft_ceiling &&
              turn.l0 + turn.l1 < thresholds.compaction_prefix_limit
            ) {
              expect(step.next_state.window_state).toBe('MICRO_PRESSURE');
            }

            // Multiplicative decrease never increases cwnd_l3 above maxL3.
            const maxL3 = Math.max(0, thresholds.soft_ceiling - (turn.l0 + turn.l1 + turn.l2));
            expect(step.next_state.cwnd_l3).toBeLessThanOrEqual(maxL3);

            // Additive increase only happens in FLOW_NORMAL <= exit_ceiling.
            if (step.action === 'additive_increase') {
              expect(step.next_state.window_state).toBe('FLOW_NORMAL');
              expect(total).toBeLessThanOrEqual(thresholds.exit_ceiling);
              expect(step.next_state.cwnd_l3).toBeGreaterThanOrEqual(Math.min(prevCwnd, maxL3));
            }

            // Exhausted L3 at safe boundary above soft ceiling must escalate to COMPACTION.
            if (
              turn.l0 <= thresholds.available_b &&
              turn.l0 + turn.l1 < thresholds.compaction_prefix_limit &&
              total > thresholds.soft_ceiling &&
              turn.l3 === 0 &&
              turn.safeBoundary
            ) {
              expect(step.next_state.window_state).toBe('COMPACTION');
            }

            // L0+L1 >= 85% available_b must trigger COMPACTION (unless CRITICAL).
            if (
              turn.l0 <= thresholds.available_b &&
              turn.l0 + turn.l1 >= thresholds.compaction_prefix_limit
            ) {
              expect(step.next_state.window_state).toBe('COMPACTION');
              if (turn.l3 === 0 && total > thresholds.soft_ceiling) {
                expect(['l0_l1_prefix_saturated', 'l3_exhausted_at_safe_boundary']).toContain(
                  step.compaction_reason,
                );
              } else {
                expect(step.compaction_reason).toBe('l0_l1_prefix_saturated');
              }
            }

            state = step.next_state;
          }

          // Micro-fold invariance: L0+L1 always remain untouched and cwnd_l3 reduction preserved.
          const l0Tokens = Math.min(500, Math.floor(thresholds.available_b * 0.1));
          const l1Tokens = Math.min(500, Math.floor(thresholds.available_b * 0.1));
          const items: AdmittedContextItem[] = [
            {
              item_id: 'l0',
              layer: 'L0',
              position: 0,
              ref: 'handoff:l0',
              producer: 'themis',
              origin: 't',
              source_revision: 'v1',
              digest: makeDigest(1),
              untrusted_data: false,
              tokens: l0Tokens,
              mode: 'full',
              content: { r: 'l0' },
              admitted_revision: 1,
            },
            {
              item_id: 'l1',
              layer: 'L1',
              position: 0,
              ref: 'policy:l1',
              producer: 'logos',
              origin: 'l',
              source_revision: 'v1',
              digest: makeDigest(2),
              untrusted_data: false,
              tokens: l1Tokens,
              mode: 'full',
              content: { r: 'l1' },
              admitted_revision: 1,
            },
            {
              item_id: 'l3',
              layer: 'L3',
              position: 0,
              ref: 'tool:l3',
              producer: 'aether',
              origin: 'a',
              source_revision: 'v1',
              digest: makeDigest(3),
              untrusted_data: true,
              tokens: thresholds.soft_ceiling,
              mode: 'full',
              content: { text: 'ERR '.repeat(400) },
              admitted_revision: 1,
            },
          ];

          const startWin = createInitialTcpWindowState(profile);
          const foldRes = runMicroFold({
            sessionId: 'sess-prop',
            scope: SCOPE,
            items,
            modelProfile: profile,
            previousWindowState: startWin,
            safeBoundary: false,
            outputFilter: mockFilter,
            tokenCounter: tc,
            config: cfg,
          });
          expect(foldRes.cachePrefixIntact).toBe(true);
          expect(foldRes.nextItems.find((i) => i.item_id === 'l0')?.mode).toBe('full');
          expect(foldRes.nextItems.find((i) => i.item_id === 'l1')?.tokens).toBe(l1Tokens);

          // composeProjection always enforces cwndL3 cap over admitted L3 tokens.
          const cap = Math.floor(thresholds.soft_ceiling * 0.2);
          const comp = composeProjection({
            requestId: 'prop-cwnd',
            currentRevision: 0,
            cwndL3: cap,
            modelProfile: profile,
            requiredRefs: [],
            existingItems: [],
            candidateDrafts: [
              {
                item_id: 'l3-cap',
                layer: 'L3',
                ref: 'tool:cap',
                producer: 'aether',
                origin: 'a',
                source_revision: 'v1',
                digest: makeDigest(4),
                untrusted_data: true,
                mode: 'full',
                content: { text: 'word '.repeat(2_000) },
              },
            ],
            initialOmissions: [],
            tokenCounter: tc,
          });
          if (comp.kind === 'ok') {
            const admittedL3Tokens = comp.admittedItems
              .filter((i) => i.layer === 'L3')
              .reduce((sum, i) => sum + i.tokens, 0);
            expect(admittedL3Tokens).toBeLessThanOrEqual(cap);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
