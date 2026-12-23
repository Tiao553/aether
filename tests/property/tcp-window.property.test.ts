import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createOutputFilter } from '../../src/adapters/output-filter/registry.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { runMicroFold } from '../../src/application/micro-fold.js';
import { computeLacunaThresholds } from '../../src/domain/lacuna-policy.js';
import type { AdmittedContextItem } from '../../src/domain/layers.js';
import {
  computePrefixDigest,
  extractPrefixItems,
  verifyPrefixStability,
} from '../../src/domain/prefix-stability.js';
import { createInitialTcpWindowState, tcpWindowStep, type TcpWindowState } from '../../src/domain/tcp-aimd-window.js';
import type { ModelProfile } from '../../src/domain/token-budget.js';

const counter = new CalibratedLexicalTokenCounter();
const snipFilter = createOutputFilter('snip');

const profileArb: fc.Arbitrary<ModelProfile> = fc
  .record({
    input_limit: fc.integer({ min: 10000, max: 200000 }),
    output_reserve: fc.integer({ min: 512, max: 4096 }),
    lacuna_ratio: fc.double({ min: 0.1, max: 0.5, noNaN: true }),
  })
  .map((r) => ({ id: 'claude-sonnet-4', ...r }));

describe('Property-based tests: TCP/AIMD + Lacuna + hysteresis (AT-206..AT-208)', () => {
  it('AT-206: converges to used_tokens <= soft_ceiling whenever L0+L1 < 85% and foldable L3 is sufficient', () => {
    fc.assert(
      fc.property(
        profileArb,
        fc.integer({ min: 100, max: 1500 }),
        fc.integer({ min: 100, max: 1500 }),
        fc.array(fc.integer({ min: 500, max: 5000 }), { minLength: 2, maxLength: 8 }),
        (profile, l0Tokens, l1Tokens, l3Sizes) => {
          const thresholds = computeLacunaThresholds(profile);
          if (l0Tokens + l1Tokens >= thresholds.compaction_prefix_limit) return;
          if (l0Tokens + l1Tokens > thresholds.soft_ceiling) return;

          const items: AdmittedContextItem[] = [
            {
              item_id: 'l0-0',
              layer: 'L0',
              position: 0,
              ref: 'handoff:T-1',
              producer: 'themis',
              origin: 'themis:1',
              source_revision: 'rev-1',
              digest: `sha256:${'0'.repeat(64)}`,
              untrusted_data: false,
              tokens: l0Tokens,
              mode: 'full',
              content: { task: 'preserve-me' },
              admitted_revision: 1,
            },
            {
              item_id: 'l1-0',
              layer: 'L1',
              position: 0,
              ref: 'contribution:c-1',
              producer: 'metis',
              origin: 'metis:1',
              source_revision: 'rev-1',
              digest: `sha256:${'1'.repeat(64)}`,
              untrusted_data: true,
              tokens: l1Tokens,
              mode: 'full',
              content: { note: 'stable-prefix' },
              admitted_revision: 1,
            },
            ...l3Sizes.map((tokens, idx) => ({
              item_id: `l3-${idx}`,
              layer: 'L3' as const,
              position: idx,
              ref: `turn:${idx}`,
              producer: 'harness',
              origin: `turn:${idx}`,
              source_revision: 'rev-1',
              digest: `sha256:${'2'.repeat(64)}`,
              untrusted_data: true,
              tokens,
              mode: 'full' as const,
              content: 'cwd: C:/ws\ncommand: pytest\nexit_code: 0\n' + 'ok PASSED\n'.repeat(20),
              admitted_revision: 1,
            })),
          ];

          const res = runMicroFold({
            sessionId: 'prop-206',
            scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
            items,
            modelProfile: profile,
            previousWindowState: createInitialTcpWindowState(profile),
            safeBoundary: false,
            outputFilter: snipFilter,
            tokenCounter: counter,
          });

          const finalUsed = res.nextItems.reduce((sum, i) => sum + i.tokens, 0);
          expect(finalUsed).toBeLessThanOrEqual(thresholds.soft_ceiling);
          expect(thresholds.available_b - finalUsed).toBeGreaterThanOrEqual(thresholds.lacuna_target);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('AT-207: micro_fold modifies strictly L3 while preserving L0 full and L0+L1 prefix_digest identically', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1000, max: 3000 }),
        fc.integer({ min: 1000, max: 3000 }),
        fc.array(fc.integer({ min: 2000, max: 8000 }), { minLength: 1, maxLength: 6 }),
        (l0Tokens, l1Tokens, l3Sizes) => {
          const profile: ModelProfile = {
            id: 'claude-sonnet-4',
            input_limit: 12000,
            output_reserve: 1000, // available_b = 11000, soft_ceiling = 7700
            lacuna_ratio: 0.3,
          };
          const items: AdmittedContextItem[] = [
            {
              item_id: 'l0-0',
              layer: 'L0',
              position: 0,
              ref: 'handoff:T-1',
              producer: 'themis',
              origin: 'themis:1',
              source_revision: 'rev-1',
              digest: `sha256:${'a'.repeat(64)}`,
              untrusted_data: false,
              tokens: l0Tokens,
              mode: 'full',
              content: { immutable: true },
              admitted_revision: 1,
            },
            {
              item_id: 'l1-0',
              layer: 'L1',
              position: 0,
              ref: 'contribution:c-1',
              producer: 'metis',
              origin: 'metis:1',
              source_revision: 'rev-1',
              digest: `sha256:${'b'.repeat(64)}`,
              untrusted_data: true,
              tokens: l1Tokens,
              mode: 'full',
              content: { prefix: 'stable' },
              admitted_revision: 1,
            },
            ...l3Sizes.map((tokens, idx) => ({
              item_id: `l3-${idx}`,
              layer: 'L3' as const,
              position: idx,
              ref: `turn:${idx}`,
              producer: 'harness',
              origin: `turn:${idx}`,
              source_revision: 'rev-1',
              digest: `sha256:${'c'.repeat(64)}`,
              untrusted_data: true,
              tokens,
              mode: 'full' as const,
              content: 'cwd: C:/ws\ncommand: pytest\nexit_code: 1\nPermissionError\n' + 'x PASSED\n'.repeat(30),
              admitted_revision: 1,
            })),
          ];

          const prevPrefix = extractPrefixItems(items);
          const prevDigest = computePrefixDigest(items);

          const res = runMicroFold({
            sessionId: 'prop-207',
            scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
            items,
            modelProfile: profile,
            previousWindowState: createInitialTcpWindowState(profile),
            safeBoundary: false,
            outputFilter: snipFilter,
            tokenCounter: counter,
          });

          expect(res.cachePrefixIntact).toBe(true);
          expect(verifyPrefixStability(prevPrefix, res.nextItems)).toBe(true);
          expect(res.prefixDigest).toBe(prevDigest);
          for (const item of res.nextItems.filter((i) => i.layer === 'L0')) {
            expect(item.mode).toBe('full');
          }
          for (const folded of res.foldedUpdates) {
            const orig = items.find((i) => i.item_id === folded.item_id);
            expect(orig?.layer).toBe('L3');
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('AT-208: hysteresis dead band prevents FLOW_NORMAL <-> MICRO_PRESSURE oscillation', () => {
    const profile: ModelProfile = {
      id: 'claude-sonnet-4',
      input_limit: 200000,
      output_reserve: 8192,
      lacuna_ratio: 0.3,
    };
    const thresholds = computeLacunaThresholds(profile);

    fc.assert(
      fc.property(
        fc.constantFrom<'FLOW_NORMAL' | 'MICRO_PRESSURE'>('FLOW_NORMAL', 'MICRO_PRESSURE'),
        fc.array(
          fc.integer({ min: thresholds.exit_ceiling + 1, max: thresholds.soft_ceiling }),
          { minLength: 1, maxLength: 30 },
        ),
        (startState, deadBandSequence) => {
          let state: TcpWindowState = {
            ...createInitialTcpWindowState(profile),
            window_state: startState,
          };
          for (const usedTokens of deadBandSequence) {
            const step = tcpWindowStep(profile, state, {
              l0_tokens: 1000,
              l1_tokens: 4000,
              l2_tokens: 0,
              l3_tokens: usedTokens - 5000,
              safe_boundary: false,
              l3_exhausted: false,
            });
            expect(step.next_state.window_state).toBe(startState);
            state = step.next_state;
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
