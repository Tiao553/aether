import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadManifest, loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();

const FROZEN_R0_SHA256: Readonly<Record<string, string>> = {
  'contracts/r05.envelope.v1.schema.json':
    '6e82b2fe0d240cad3ce9c607bedd3029dd8e2774decab959fbbe6d40f98dc7d9',
  'contracts/aether.context-request.v1.schema.json':
    '4d8d8da42691608944ad2b0373bd954c52fa14cc681de1c79802cfaf63f2802c',
  'contracts/aether.context-projection.v1.schema.json':
    'c5269f6c9372c5ffa4ce5c41387b5734f8cd9658ee4c90ef9b0764c30a542351',
  'contracts/aether.hook-envelope.v1.schema.json':
    'da882c5646b438162ea7279e8b1987e09a979401c797b286eda83e06e6b5d603',
  'contracts/aether.metric-event.v1.schema.json':
    '8735edd6e15b837b34880f07f60c5ee353ba488ee180e69cc5fa1c25e66fd4d9',
  'contracts/external/themis.task-handoff.v3.schema.json':
    'eb59132db615d5a68a1a12697889d77e9123b8c6038a0f4132110d01cd22f9c9',
  'contracts/external/themis.task-authorization.v3.schema.json':
    'ac5acda3a783533b134677cc8d3c25153253e006903b77e157e49b377c6dd849',
  'contracts/external/metis.contribution.v1.schema.json':
    '366789f384e3ea9017062f86055ba19e0a3add2f8ae764750b1b01e2e68b6126',
  'contracts/external/logos.ontology-projection.v1.schema.json':
    '9f6ca3c7e17be365ed40d20b0672ababbb6b972773aa9a7d0b8a729617d77516',
};

const VALID_SHA = `sha256:${'a'.repeat(64)}`;

describe('R3 additive schema conformance (aether.CtxReadResult/v1, AT-312)', () => {
  const manifest = loadManifest(ROOT);
  const registry = loadSchemaRegistry(ROOT, manifest);
  const validator = new ContractValidator(registry);

  it('registers 15 total (AT-509) schemas, active_r3 commands, and preserves all 9 frozen R0 SHA-256 hashes', () => {
    expect(registry.list()).toHaveLength(15);
    expect(registry.get('aether.CtxReadResult/v1')).toBeDefined();
    expect(manifest.commands.active_r3?.map((c) => c.id)).toEqual([
      'ctx read',
      'mcp serve --read-only',
      'output gc',
    ]);
    expect(manifest.commands.planned.some((c) => c.id === 'ctx read')).toBe(false);

    for (const [relPath, expectedHash] of Object.entries(FROZEN_R0_SHA256)) {
      const content = readFileSync(resolve(ROOT, relPath));
      const actualHash = createHash('sha256').update(content).digest('hex');
      expect(actualHash, `Frozen R0 schema mutated: ${relPath}`).toBe(expectedHash);
    }
  });

  it('validates positive aether.CtxReadResult/v1 payloads and strictly rejects violations', () => {
    const valid = {
      schema: 'aether.CtxReadResult/v1',
      status: 'ok',
      uri: 'ctx://src/app.ts#compute',
      path: 'src/app.ts',
      symbol: 'compute',
      language: 'typescript',
      extraction_mode: 'treesitter_wasm',
      fallback_reason: null,
      source_revision: 'fs:0123456789ab',
      git_dirty: false,
      content_digest: VALID_SHA,
      line_start: 23,
      line_end: 27,
      byte_start: 400,
      byte_end: 580,
      estimated_tokens: 42,
      truncated: false,
      untrusted_data: true,
      ast_excluded_from_context: true,
      chunk: {
        schema: 'aether.ChunkDescriptor/v1',
        chunk_id: 'ctx_1234567890ab:fs:0123456789ab:c0:aaaaaaaaaaaa',
        artifact_id: 'ctx_1234567890ab',
        artifact_ref: 'ctx://src/app.ts#compute',
        source_revision: 'fs:0123456789ab',
        content_digest: VALID_SHA,
        chunk_index: 0,
        boundary_type: 'function',
        heading_path: ['compute'],
        byte_start: 400,
        byte_end: 580,
        line_start: 23,
        line_end: 27,
        estimated_tokens: 42,
        untrusted_data: true,
        status: 'processed',
        depends_on_chunks: [],
        restore_uri: 'ctx://src/app.ts#compute@fs:0123456789ab#L23-L27',
      },
      content: 'export function compute(value: number): number { return value * 2; }',
    };

    expect(validator.validate('aether.CtxReadResult/v1', valid).valid).toBe(true);

    // Structural fallback with nullable symbol and non-null fallback_reason is valid
    const validFallback = {
      ...valid,
      uri: 'ctx://docs/guide.md',
      path: 'docs/guide.md',
      symbol: null,
      language: 'markdown',
      extraction_mode: 'structural_fallback',
      fallback_reason: 'non_ast_language',
    };
    expect(validator.validate('aether.CtxReadResult/v1', validFallback).valid).toBe(true);

    // Negative cases: additionalProperties, untrusted_data: false, ast_excluded_from_context: false, bad URI, invalid mode
    expect(validator.validate('aether.CtxReadResult/v1', { ...valid, ast_tree: {} }).valid).toBe(false);
    expect(validator.validate('aether.CtxReadResult/v1', { ...valid, untrusted_data: false }).valid).toBe(false);
    expect(
      validator.validate('aether.CtxReadResult/v1', { ...valid, ast_excluded_from_context: false }).valid,
    ).toBe(false);
    expect(validator.validate('aether.CtxReadResult/v1', { ...valid, uri: 'file://src/app.ts' }).valid).toBe(
      false,
    );
    expect(
      validator.validate('aether.CtxReadResult/v1', { ...valid, extraction_mode: 'regex_hack' }).valid,
    ).toBe(false);
    expect(validator.validate('aether.CtxReadResult/v1', { ...valid, symbol: '' }).valid).toBe(false);
    expect(
      validator.validate('aether.CtxReadResult/v1', { ...valid, chunk: { ...valid.chunk, extra: 1 } }).valid,
    ).toBe(false);
  });
});
