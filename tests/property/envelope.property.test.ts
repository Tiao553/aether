import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();
const registry = loadSchemaRegistry(ROOT);
const validator = new ContractValidator(registry);

const nonEmptyIdArb = fc.stringMatching(/^[a-zA-Z0-9._-]{1,24}$/);
const semverArb = fc
  .tuple(fc.integer({ min: 0, max: 9 }), fc.integer({ min: 0, max: 20 }), fc.integer({ min: 0, max: 50 }))
  .map(([maj, min, pat]) => `${maj}.${min}.${pat}`);
const sha256Arb = fc
  .stringMatching(/^[0-9a-f]{64}$/)
  .map((hex) => `sha256:${hex}`);

const scopeArb = fc.record({
  workspace_id: nonEmptyIdArb,
  project_id: nonEmptyIdArb,
  role: fc.constantFrom('builder', 'reviewer', 'planner', 'validator'),
});

const okOutcomeArb = fc.record({
  kind: fc.constant('ok' as const),
  data: fc.dictionary(nonEmptyIdArb, fc.string({ maxLength: 16 }), { maxKeys: 3 }),
});

const domainDecisionOutcomeArb = fc.record({
  kind: fc.constant('domain_decision' as const),
  code: fc.constantFrom('BLOCKED_REQUIRED_CONTEXT', 'CAS_REVISION_CONFLICT'),
  reason: fc.string({ minLength: 1, maxLength: 40 }),
});

const processErrorOutcomeArb = fc.record({
  kind: fc.constant('process_error' as const),
  code: fc.constantFrom('INVALID_SCHEMA_OR_ARGS', 'PROVIDER_UNAVAILABLE', 'OPERATIONAL_FAILURE'),
  message: fc.string({ minLength: 1, maxLength: 40 }),
});

const isoDateArb = fc
  .integer({ min: Date.UTC(2025, 0, 1), max: Date.UTC(2028, 11, 31) })
  .map((ms) => new Date(ms).toISOString());

const validEnvelopeArb = fc.record({
  schema: fc.constant('r05.Envelope/v1' as const),
  cli_version: semverArb,
  request_id: nonEmptyIdArb,
  producer: fc.constantFrom('aether', 'themis', 'metis', 'logos', 'fixture'),
  scope: scopeArb,
  outcome: fc.oneof(okOutcomeArb, domainDecisionOutcomeArb, processErrorOutcomeArb),
  timestamp: isoDateArb,
});

const REQUIRED_FIELDS = [
  'schema',
  'cli_version',
  'request_id',
  'producer',
  'scope',
  'outcome',
  'timestamp',
] as const;

describe('r05.Envelope/v1 property-based invariants (AT-009)', () => {
  it('accepts all generated valid envelopes and preserves round-trip JSON equality', () => {
    fc.assert(
      fc.property(validEnvelopeArb, (env) => {
        const res = validator.validate('r05.Envelope/v1', env);
        expect(res.valid).toBe(true);

        const roundTripped = JSON.parse(JSON.stringify(env)) as unknown;
        const res2 = validator.validate('r05.Envelope/v1', roundTripped);
        expect(res2.valid).toBe(true);
        expect(roundTripped).toEqual(env);
      }),
      { numRuns: 100 },
    );
  });

  it('rejects any envelope missing any single required field', () => {
    fc.assert(
      fc.property(validEnvelopeArb, fc.constantFrom(...REQUIRED_FIELDS), (env, field) => {
        const mutated: Record<string, unknown> = { ...env };
        delete mutated[field];
        const res = validator.validate('r05.Envelope/v1', mutated);
        expect(res.valid).toBe(false);
        expect(res.errors.length).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });

  it('accepts valid sha256 artifact_ref digests', () => {
    fc.assert(
      fc.property(validEnvelopeArb, sha256Arb, (env, digest) => {
        const withRef = {
          ...env,
          artifact_ref: { uri: `artifact:${digest}`, revision: 'rev-1', digest },
        };
        expect(validator.validate('r05.Envelope/v1', withRef).valid).toBe(true);
      }),
      { numRuns: 100 },
    );
  });

  it('rejects malformed artifact_ref digests (wrong prefix, uppercase, bad length, non-hex)', () => {
    const malformedDigestArb = fc.oneof(
      fc.stringMatching(/^md5:[0-9a-f]{32}$/),
      fc.stringMatching(/^sha256:[0-9A-F]{64}$/).filter((s) => /[A-F]/.test(s)),
      fc.stringMatching(/^sha256:[0-9a-f]{1,63}$/),
      fc.stringMatching(/^sha256:[0-9a-f]{65,80}$/),
      fc.stringMatching(/^sha256:[0-9a-f]{63}g$/),
    );

    fc.assert(
      fc.property(validEnvelopeArb, malformedDigestArb, (env, badDigest) => {
        const withBadRef = {
          ...env,
          artifact_ref: { uri: 'artifact:bad', revision: 'rev-1', digest: badDigest },
        };
        const res = validator.validate('r05.Envelope/v1', withBadRef);
        expect(res.valid).toBe(false);
        expect(res.errors.length).toBeGreaterThan(0);
      }),
      { numRuns: 100 },
    );
  });

  it('rejects unknown schema versions with exit code 2', () => {
    fc.assert(
      fc.property(fc.integer({ min: 2, max: 999 }), (major) => {
        const badSchema = `r05.Envelope/v${major}`;
        try {
          validator.validate(badSchema, {});
          return false;
        } catch (err: unknown) {
          return err instanceof ProcessError && err.exitCode === EXIT_CODES.INVALID_SCHEMA_OR_ARGS;
        }
      }),
      { numRuns: 100 },
    );
  });
});
