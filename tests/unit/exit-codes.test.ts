import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DomainDecisionError,
  EXIT_CODES,
  EXIT_CODE_METADATA,
  ProcessError,
  formatProcessError,
  redactMessage,
  redactValue,
} from '../../src/contracts/exit-codes.js';
import {
  SchemaRegistry,
  assertPathWithinRoot,
  loadManifest,
  loadSchemaRegistry,
  resolvePackageRoot,
  validateManifestForDescribe,
} from '../../src/contracts/registry.js';

const ROOT = resolvePackageRoot();

function collectSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectSourceFiles(full));
    } else if (full.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

describe('Exit codes, redaction, manifest validation, and isolation (AT-007, AT-010, GAP-01, GAP-03)', () => {
  it('AT-007: defines all 6 canonical exit codes separating domain decisions from process errors', () => {
    expect(EXIT_CODES).toEqual({
      OK: 0,
      INVALID_SCHEMA_OR_ARGS: 2,
      BLOCKED_REQUIRED_CONTEXT: 3,
      CAS_REVISION_CONFLICT: 4,
      PROVIDER_UNAVAILABLE: 5,
      OPERATIONAL_FAILURE: 6,
    });

    const codes = EXIT_CODE_METADATA.map((item) => item.code).sort((a, b) => a - b);
    expect(codes).toEqual([0, 2, 3, 4, 5, 6]);

    const domainBlocked = new DomainDecisionError(
      EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
      'BLOCKED_REQUIRED_CONTEXT',
      'L0 exceeds B',
      { outcome: { kind: 'domain_decision', code: 'BLOCKED_REQUIRED_CONTEXT' } },
    );
    expect(domainBlocked.exitCode).toBe(3);

    const casConflict = new DomainDecisionError(
      EXIT_CODES.CAS_REVISION_CONFLICT,
      'CAS_REVISION_CONFLICT',
      'Revision mismatch',
      { outcome: { kind: 'domain_decision', code: 'CAS_REVISION_CONFLICT' } },
    );
    expect(casConflict.exitCode).toBe(4);

    const opFail = new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'I/O failure',
    );
    expect(opFail.exitCode).toBe(6);
  });

  it('GAP-01: preserves domain token metrics, redacts credentials/messages, and handles cycles & __proto__', () => {
    const providerDown = new ProcessError(
      EXIT_CODES.PROVIDER_UNAVAILABLE,
      'PROVIDER_UNAVAILABLE',
      'Auth failed with Bearer sk-secret-123 and postgres://admin:p4ss@db.local/app',
      [
        {
          authorization_token: 'super-secret',
          access_token: 'acc-1',
          api_key: 'key-1',
          token: 'raw-tok',
          provider: 'themis',
          active_tokens: 24310,
          lacuna_tokens: 160690,
          used_tokens: 1200,
          token_budget: 185000,
        },
      ],
    );

    const formatted = formatProcessError(providerDown);
    expect(formatted['exit_code']).toBe(5);
    expect(formatted['code']).toBe('PROVIDER_UNAVAILABLE');
    expect(String(formatted['message'])).not.toContain('sk-secret-123');
    expect(String(formatted['message'])).not.toContain('p4ss');
    expect(String(formatted['message'])).toContain('Bearer [REDACTED]');
    expect(redactMessage('api_key=mysecretvalue')).toBe('api_key=[REDACTED]');

    const details = formatted['details'] as Array<Record<string, unknown>>;
    expect(details[0]?.['authorization_token']).toBe('[REDACTED]');
    expect(details[0]?.['access_token']).toBe('[REDACTED]');
    expect(details[0]?.['api_key']).toBe('[REDACTED]');
    expect(details[0]?.['token']).toBe('[REDACTED]');
    expect(details[0]?.['provider']).toBe('themis');
    expect(details[0]?.['active_tokens']).toBe(24310);
    expect(details[0]?.['lacuna_tokens']).toBe(160690);
    expect(details[0]?.['used_tokens']).toBe(1200);
    expect(details[0]?.['token_budget']).toBe(185000);

    const cyclic: Record<string, unknown> = { ok: 'yes' };
    cyclic['self'] = cyclic;
    const cyclicRedacted = redactValue(cyclic) as Record<string, unknown>;
    expect(cyclicRedacted['ok']).toBe('yes');
    expect(cyclicRedacted['self']).toBe('[Circular]');

    const protoPayload = JSON.parse('{"__proto__":{"polluted":true},"safe":1}') as unknown;
    const protoRedacted = redactValue(protoPayload) as Record<string, unknown>;
    expect(protoRedacted['safe']).toBe(1);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
    expect(Object.getPrototypeOf(protoRedacted)).toBeNull();

    const errRedacted = redactValue(new Error('token=xyz999')) as Record<string, unknown>;
    expect(errRedacted['message']).toBe('token=[REDACTED]');

    // AT-114: redactMessage também é aplicado em folhas string dentro de redactValue()
    const nestedStr = redactValue({
      note: 'Authorization header was Bearer sk-flat-secret-999',
      available_b: 191808,
      used_tokens: 1200,
      lacuna_free_tokens: 190608,
      lacuna_tokens: 57542,
      active_tokens: 1200,
      tokens: 1200,
    }) as Record<string, unknown>;
    expect(nestedStr['note']).toBe('Authorization header was Bearer [REDACTED]');
    expect(nestedStr['available_b']).toBe(191808);
    expect(nestedStr['used_tokens']).toBe(1200);
    expect(nestedStr['lacuna_free_tokens']).toBe(190608);
    expect(nestedStr['lacuna_tokens']).toBe(57542);
    expect(nestedStr['active_tokens']).toBe(1200);
    expect(nestedStr['tokens']).toBe(1200);
  });

  it('AT-114: assertPathWithinRoot blocks cross-drive/absolute escapes, validateManifestForDescribe validates full manifest, and .gitignore ignores WAL files', () => {
    expect(() => assertPathWithinRoot('C:\\workspace\\aether', 'D:\\evil\\schema.json', 'schema')).toThrow(
      ProcessError,
    );
    expect(() => assertPathWithinRoot(ROOT, '/etc/passwd', 'schema')).toThrow(ProcessError);

    const minimal = {
      name: 'aether',
      cli_version: '0.1.0',
      runtime: { node_min: '24.0.0' },
      contracts: [],
    } as unknown as ReturnType<typeof loadManifest>;
    expect(() => validateManifestForDescribe(minimal)).toThrow(ProcessError);

    const gitignore = readFileSync(resolve(ROOT, '.gitignore'), 'utf8');
    expect(gitignore).toContain('*.db*');
    expect(gitignore).toContain('.aether/');
  });

  it('GAP-03: rejects malformed YAML, YAML arrays, missing manifest keys, duplicate IDs, and path escape', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-manifest-test-'));
    try {
      writeFileSync(join(tempDir, 'manifest.yaml'), 'name: [unclosed', 'utf8');
      expect(() => loadManifest(tempDir)).toThrow(ProcessError);

      writeFileSync(join(tempDir, 'manifest.yaml'), '- a\n- b\n', 'utf8');
      expect(() => loadManifest(tempDir)).toThrow(ProcessError);

      writeFileSync(join(tempDir, 'manifest.yaml'), 'name: aether\ncli_version: 0.1.0\n', 'utf8');
      expect(() => loadManifest(tempDir)).toThrow(ProcessError);

      writeFileSync(
        join(tempDir, 'manifest.yaml'),
        [
          'name: aether',
          'cli_version: 0.1.0',
          'runtime:',
          '  node_min: "24.0.0"',
          'contracts:',
          '  - id: "escape/v1"',
          '    file: "../outside.json"',
          '    producer: "test"',
          '    consumer: "test"',
        ].join('\n'),
        'utf8',
      );
      expect(() => loadSchemaRegistry(tempDir)).toThrow(ProcessError);

      expect(
        () =>
          new SchemaRegistry([
            { id: 'dup/v1', $id: 'u1', file: 'a', producer: 'p', consumer: 'c', schema: {} },
            { id: 'dup/v1', $id: 'u2', file: 'b', producer: 'p', consumer: 'c', schema: {} },
          ]),
      ).toThrow(ProcessError);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-010: repository has independent .git and zero imports from sibling Olimpo CLIs', () => {
    expect(existsSync(resolve(ROOT, '.git'))).toBe(true);

    const pkg = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const depNames = [
      ...Object.keys(pkg.dependencies ?? {}),
      ...Object.keys(pkg.devDependencies ?? {}),
    ];
    const forbidden = ['atlas', 'themis', 'metis', 'logos', 'olympo-distribution'];
    for (const dep of depNames) {
      for (const name of forbidden) {
        expect(dep.toLowerCase()).not.toContain(name);
      }
    }

    const srcFiles = collectSourceFiles(resolve(ROOT, 'src'));
    const siblingImportPattern = /from\s+['"](\.\.\/)+?(atlas|themis|metis|logos|olympo-distribution)|import\s*\(\s*['"](\.\.\/)+?(atlas|themis|metis|logos|olympo-distribution)|@olimpo\/(atlas|themis|metis|logos|olympo-distribution)/i;
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      expect(siblingImportPattern.test(content), `Forbidden sibling import in ${file}`).toBe(false);
    }
  });
});
