import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();
const VALID_DIR = resolve(ROOT, 'tests/fixtures/contracts/valid');
const INVALID_DIR = resolve(ROOT, 'tests/fixtures/contracts/invalid');

const PREFIX_TO_SCHEMA_ID: readonly (readonly [string, string])[] = [
  ['r05.envelope.v1', 'r05.Envelope/v1'],
  ['aether.context-request.v1', 'aether.ContextRequest/v1'],
  ['aether.context-projection.v1', 'aether.ContextProjection/v1'],
  ['aether.hook-envelope.v1', 'aether.HookEnvelope/v1'],
  ['aether.metric-event.v1', 'aether.MetricEvent/v1'],
  ['themis.task-handoff.v3', 'themis.TaskHandoff/v3'],
  ['themis.task-authorization.v3', 'themis.TaskAuthorization/v3'],
  ['metis.contribution.v1', 'metis.Contribution/v1'],
  ['logos.ontology-projection.v1', 'logos.OntologyProjection/v1'],
];

/** Additive schemas with a positive fixture here and their negatives in their own suite. */
const ADDITIVE_PREFIXES: readonly (readonly [string, string])[] = [
  ['aether.host-integration-manifest.v1', 'aether.HostIntegrationManifest/v1'],
];

function schemaIdForFilename(filename: string): string {
  const match = [...PREFIX_TO_SCHEMA_ID, ...ADDITIVE_PREFIXES].find(([prefix]) => filename.startsWith(prefix));
  if (!match) {
    throw new Error(`No schema mapping found for fixture: ${filename}`);
  }
  return match[1];
}

describe('Contracts conformance (AT-003, AT-004, AT-005)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);

  it('AT-003: loads and compiles all 15 schemas (9 frozen R0 + 4 additive R4.1 + 1 additive R3 + 1 additive R5, AT-509) under Ajv2020 strict mode', () => {
    expect(registry.list()).toHaveLength(15);
    const ids = new Set(registry.list().map((entry) => entry.id));
    for (const [, frozenId] of PREFIX_TO_SCHEMA_ID) {
      expect(ids.has(frozenId), `Missing frozen R0 schema: ${frozenId}`).toBe(true);
    }
    for (const entry of registry.list()) {
      expect(entry.schema['$schema']).toBe('https://json-schema.org/draft/2020-12/schema');
    }
  });

  it('AT-003: accepts 100% of positive contract fixtures', () => {
    const files = readdirSync(VALID_DIR).filter((f) => f.endsWith('.valid.json')).sort();
    expect(files).toHaveLength(10);

    for (const file of files) {
      const schemaId = schemaIdForFilename(file);
      const payload = JSON.parse(readFileSync(join(VALID_DIR, file), 'utf8')) as unknown;
      const result = validator.validate(schemaId, payload);
      expect(result.valid, `Expected ${file} to be valid: ${JSON.stringify(result.errors)}`).toBe(true);
      expect(result.errors).toEqual([]);
    }
  });

  it('AT-004: rejects 100% of negative contract fixtures (>= 2 per schema)', () => {
    const files = readdirSync(INVALID_DIR).filter((f) => f.endsWith('.invalid.json')).sort();
    expect(files.length).toBeGreaterThanOrEqual(18);

    const perSchema = new Map<string, number>();
    for (const file of files) {
      const schemaId = schemaIdForFilename(file);
      perSchema.set(schemaId, (perSchema.get(schemaId) ?? 0) + 1);
      const payload = JSON.parse(readFileSync(join(INVALID_DIR, file), 'utf8')) as unknown;
      const result = validator.validate(schemaId, payload);
      expect(result.valid, `Expected ${file} to be rejected`).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    }

    for (const [, schemaId] of PREFIX_TO_SCHEMA_ID) {
      expect(perSchema.get(schemaId) ?? 0, `Schema ${schemaId} needs >= 2 negative fixtures`).toBeGreaterThanOrEqual(2);
    }
  });

  it('AT-005: rejects incompatible schema versions explicitly with exit code 2', () => {
    expect(() => validator.validate('aether.ContextRequest/v99', {})).toThrow(ProcessError);

    try {
      validator.validate('aether.ContextRequest/v1', {
        schema: 'aether.ContextRequest/v99',
      });
      throw new Error('Should have thrown ProcessError');
    } catch (err: unknown) {
      expect(err).toBeInstanceOf(ProcessError);
      const pe = err as ProcessError;
      expect(pe.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(pe.code).toBe('INVALID_SCHEMA_OR_ARGS');
      expect(pe.message).toContain('v99');
    }
  });
});
