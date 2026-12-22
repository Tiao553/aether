import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { composeProjection } from '../../src/application/compose.js';
import type { ContextItemDraft, ContextLayer } from '../../src/domain/layers.js';
import {
  canonicalPrefixBytes,
  computePrefixDigest,
  extractPrefixItems,
} from '../../src/domain/prefix-stability.js';
import type { ModelProfile } from '../../src/domain/token-budget.js';

const counter = new CalibratedLexicalTokenCounter();

const modelProfileArb: fc.Arbitrary<ModelProfile> = fc.record({
  id: fc.constantFrom('claude-sonnet-4', 'gpt-4o', 'gpt-4-turbo', 'gemini-2.5-pro', 'custom-x'),
  input_limit: fc.integer({ min: 4096, max: 200000 }),
  output_reserve: fc.integer({ min: 0, max: 1024 }),
  lacuna_ratio: fc.double({ min: 0.05, max: 0.5, noNaN: true, noDefaultInfinity: true }),
});

function makeDraft(
  layer: ContextLayer,
  ref: string,
  payload: string,
  index: number,
): ContextItemDraft {
  const hex = index.toString(16).padStart(64, '0').slice(-64);
  return {
    item_id: `${layer}-${ref}-${index}`,
    layer,
    ref,
    producer: layer === 'L0' ? 'themis' : 'harness',
    origin: `prop:${ref}`,
    source_revision: 'rev-1',
    digest: `sha256:${hex}`,
    untrusted_data: layer !== 'L0',
    mode: 'full',
    content: { text: payload },
  };
}

describe('Property-based control plane invariants (AT-103, AT-104)', () => {
  it('AT-103: L0 items are never omitted or compressed when tokens(L0) <= available_b (numRuns: 100)', () => {
    fc.assert(
      fc.property(
        modelProfileArb,
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 4 }),
        fc.array(fc.string({ minLength: 1, maxLength: 200 }), { minLength: 0, maxLength: 12 }),
        (profile, l0Ids, tailPayloads) => {
          const l0Drafts = l0Ids.map((id, i) => makeDraft('L0', `handoff:${id}`, `obj-${id}`, i));
          const tailDrafts = tailPayloads.map((text, i) => {
            const layer: ContextLayer = i % 3 === 0 ? 'L1' : i % 3 === 1 ? 'L2' : 'L3';
            return makeDraft(layer, `${layer.toLowerCase()}:item-${i}`, text, 100 + i);
          });

          const l0Tokens = l0Drafts.reduce(
            (sum, d) => sum + counter.countStructured(d.content, profile),
            0,
          );
          const availableB = profile.input_limit - profile.output_reserve;
          fc.pre(l0Tokens <= availableB);

          const result = composeProjection({
            requestId: 'req-prop-at103',
            currentRevision: 0,
            modelProfile: profile,
            requiredRefs: l0Drafts.map((d) => d.ref),
            existingItems: [],
            candidateDrafts: [...tailDrafts, ...l0Drafts],
            initialOmissions: [],
            tokenCounter: counter,
          });

          expect(result.kind).toBe('ok');
          if (result.kind !== 'ok') return;

          for (const draft of l0Drafts) {
            const admitted = result.projection.admitted_items.find((it) => it.ref === draft.ref);
            expect(admitted).toBeDefined();
            expect(admitted?.layer).toBe('L0');
            expect(admitted?.mode).toBe('full');
            expect(
              result.projection.omissions.some((o) => o.ref === draft.ref),
            ).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  });

  it('AT-104: L0+L1 prefix remains byte- and order-identical across arbitrary L2/L3 admissions (numRuns: 100)', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 1, maxLength: 3 }),
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 10 }), { minLength: 0, maxLength: 3 }),
        fc.array(
          fc.record({
            layer: fc.constantFrom<ContextLayer>('L2', 'L3'),
            text: fc.string({ minLength: 1, maxLength: 180 }),
          }),
          { minLength: 1, maxLength: 8 },
        ),
        (l0Ids, l1Ids, waves) => {
          const profile: ModelProfile = {
            id: 'claude-sonnet-4',
            input_limit: 50000,
            output_reserve: 4096,
            lacuna_ratio: 0.3,
          };

          const l0Drafts = l0Ids.map((id, i) => makeDraft('L0', `handoff:${id}`, `req-${id}`, i));
          const l1Drafts = l1Ids.map((id, i) =>
            makeDraft('L1', `contribution:${id}`, `kb-${id}`, 50 + i),
          );

          const initial = composeProjection({
            requestId: 'req-init',
            currentRevision: 0,
            modelProfile: profile,
            requiredRefs: l0Drafts.map((d) => d.ref),
            existingItems: [],
            candidateDrafts: [...l0Drafts, ...l1Drafts],
            initialOmissions: [],
            tokenCounter: counter,
          });

          expect(initial.kind).toBe('ok');
          if (initial.kind !== 'ok') return;

          const baselinePrefixItems = extractPrefixItems(initial.admittedItems);
          const baselineBytes = canonicalPrefixBytes(baselinePrefixItems);
          const baselineDigest = computePrefixDigest(baselinePrefixItems);

          let currentItems = initial.admittedItems;
          let rev = 1;

          for (let i = 0; i < waves.length; i += 1) {
            const wave = waves[i];
            if (!wave) continue;
            const candidate = makeDraft(wave.layer, `turn:wave-${i}`, wave.text, 200 + i);
            const next = composeProjection({
              requestId: `req-wave-${i}`,
              currentRevision: rev,
              modelProfile: profile,
              requiredRefs: l0Drafts.map((d) => d.ref),
              existingItems: currentItems,
              candidateDrafts: [candidate],
              initialOmissions: [],
              tokenCounter: counter,
            });

            expect(next.kind).toBe('ok');
            if (next.kind !== 'ok') return;

            const nextPrefix = extractPrefixItems(next.admittedItems);
            expect(canonicalPrefixBytes(nextPrefix).equals(baselineBytes)).toBe(true);
            expect(computePrefixDigest(nextPrefix)).toBe(baselineDigest);
            expect(next.projection.budget.cache_prefix_intact).toBe(true);

            currentItems = next.admittedItems;
            rev += 1;
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
