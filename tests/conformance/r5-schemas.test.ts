import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();
const ID = 'aether.HostIntegrationManifest/v1';
const NEW_FILE = 'aether.host-integration-manifest.v1.schema.json';

const FROZEN_14: Readonly<Record<string, string>> = {
  'aether.artifact-admission-plan.v1.schema.json': '1d4eb064c16205512bca14cdf268d75f4ecb1766fe4a80064c52959a52aa6228',
  'aether.chunk-descriptor.v1.schema.json': 'cef6018a6e006d19786e38ce1483a620fb1d8e1f892a3366a226fd03afe62a66',
  'aether.comparative-benchmark-report.v1.schema.json': 'ee8156a9e5c5b454fba4c2c9aa0c66d56f3e9606953f6b85a12053e6fc063ade',
  'aether.context-projection.v1.schema.json': 'c5269f6c9372c5ffa4ce5c41387b5734f8cd9658ee4c90ef9b0764c30a542351',
  'aether.context-request.v1.schema.json': '4d8d8da42691608944ad2b0373bd954c52fa14cc681de1c79802cfaf63f2802c',
  'aether.ctx-read-result.v1.schema.json': '24a06a82329bbef2b71532b565a8d42366ecb78e0c2c1cf9613728b77800e880',
  'aether.hook-envelope.v1.schema.json': 'da882c5646b438162ea7279e8b1987e09a979401c797b286eda83e06e6b5d603',
  'aether.materialized-context.v1.schema.json': 'abd3d756e6ebc858306506382ba21474a2919ff5ddfc6f554834bf3b31888aca',
  'aether.metric-event.v1.schema.json': '8735edd6e15b837b34880f07f60c5ee353ba488ee180e69cc5fa1c25e66fd4d9',
  'external/logos.ontology-projection.v1.schema.json': '9f6ca3c7e17be365ed40d20b0672ababbb6b972773aa9a7d0b8a729617d77516',
  'external/metis.contribution.v1.schema.json': '366789f384e3ea9017062f86055ba19e0a3add2f8ae764750b1b01e2e68b6126',
  'external/themis.task-authorization.v3.schema.json': 'ac5acda3a783533b134677cc8d3c25153253e006903b77e157e49b377c6dd849',
  'external/themis.task-handoff.v3.schema.json': 'eb59132db615d5a68a1a12697889d77e9123b8c6038a0f4132110d01cd22f9c9',
  'r05.envelope.v1.schema.json': '6e82b2fe0d240cad3ce9c607bedd3029dd8e2774decab959fbbe6d40f98dc7d9',
};

type Manifest = Record<string, unknown> & { config: Record<string, unknown> };

const valid = JSON.parse(
  readFileSync(resolve(ROOT, 'tests/fixtures/contracts/valid/aether.host-integration-manifest.v1.valid.json'), 'utf8'),
) as Manifest;

describe('R5 host integration manifest contract (AT-509)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);

  it('AT-509: 15 schemas compile and the 14 previous ones are byte for byte unchanged', () => {
    expect(registry.list()).toHaveLength(15);
    const contracts = join(ROOT, 'contracts');
    const files = readdirSync(contracts, { recursive: true, encoding: 'utf8' })
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\\/g, '/'));
    expect(files.sort()).toEqual([...Object.keys(FROZEN_14), NEW_FILE].sort());
    for (const [file, sha] of Object.entries(FROZEN_14)) {
      const actual = createHash('sha256').update(readFileSync(join(contracts, file))).digest('hex');
      expect(actual, `frozen schema mutated: ${file}`).toBe(sha);
    }
  });

  it('AT-509: a valid manifest passes', () => {
    expect(validator.validate(ID, valid).valid).toBe(true);
  });

  const invalid: ReadonlyArray<readonly [string, (m: Manifest) => unknown]> = [
    ['unknown host', (m) => ({ ...m, host: 'cursor' })],
    ['extra property', (m) => ({ ...m, extra: 1 })],
    ['missing config', ({ config: _config, ...rest }) => rest],
    ['bad install scope', (m) => ({ ...m, install_scope: 'global' })],
    ['bad date', (m) => ({ ...m, installed_at: 'yesterday' })],
    ['bad digest', (m) => ({ ...m, config: { ...m.config, installed_sha256: 'sha256:abc' } })],
    ['no entries', (m) => ({ ...m, config: { ...m.config, entries: [] } })],
    ['bad entry kind', (m) => ({ ...m, config: { ...m.config, entries: [{ kind: 'x', path: [], value: {} }] } })],
    ['scope without role', (m) => ({ ...m, scope: { workspace_id: 'local', project_id: 'p' } })],
  ];

  it.each(invalid)('AT-509: rejects %s', (_name, mutate) => {
    expect(validator.validate(ID, mutate(structuredClone(valid))).valid).toBe(false);
  });
});
