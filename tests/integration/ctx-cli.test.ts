import { execFile, execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const execFileAsync = promisify(execFile);
const ROOT = resolvePackageRoot();
const BIN_PATH = resolve(ROOT, 'dist/cli/bin.js');
const CTX_REPO = resolve(ROOT, 'tests/fixtures/ctx-repo');

function captureIo(): {
  stdout: () => string;
  stderr: () => string;
  io: { writeStdout: (chunk: string) => void; writeStderr: (chunk: string) => void };
} {
  let out = '';
  let err = '';
  return {
    stdout: () => out,
    stderr: () => err,
    io: {
      writeStdout: (chunk) => {
        out += chunk;
      },
      writeStderr: (chunk) => {
        err += chunk;
      },
    },
  };
}

describe('CLI aether ctx read & AIMD independence (AT-312, AT-316)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);

  it('AT-312: aether ctx read --json returns valid aether.CtxReadResult/v1 across AST, line_range, and structural files with stderr=""', async () => {
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      BIN_PATH,
      'ctx',
      'read',
      'ctx://src/app.ts#compute',
      '--root',
      CTX_REPO,
      '--json',
    ]);

    expect(stderr).toBe('');

    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    const validation = validator.validate('aether.CtxReadResult/v1', parsed);
    expect(validation.valid, JSON.stringify(validation.errors)).toBe(true);
    expect(parsed['extraction_mode']).toBe('treesitter_wasm');
    expect(parsed['language']).toBe('typescript');
    expect(parsed['symbol']).toBe('compute');
    expect(parsed['untrusted_data']).toBe(true);
    expect(parsed['ast_excluded_from_context']).toBe(true);
    expect(String(parsed['content'])).toContain('export function compute');

    // Line-range & structural fallback via runCli
    for (const [uri, expectedMode, expectedLang] of [
      ['ctx://src/app.ts#L1-L15', 'line_range', 'typescript'],
      ['ctx://py/worker.py#Worker.execute', 'treesitter_wasm', 'python'],
      ['ctx://sql/schema.sql#orders', 'treesitter_wasm', 'sql'],
      ['ctx://rust/engine.rs#Engine::run', 'treesitter_wasm', 'rust'],
      ['ctx://docs/guide.md', 'structural_fallback', 'markdown'],
      ['ctx://config/settings.json', 'structural_fallback', 'json'],
    ] as const) {
      const cap = captureIo();
      const code = await runCli(
        ['ctx', 'read', uri, '--root', CTX_REPO, '--json'],
        cap.io,
        ROOT,
      );
      expect(code).toBe(EXIT_CODES.OK);
      expect(cap.stderr()).toBe('');
      const payload = JSON.parse(cap.stdout()) as Record<string, unknown>;
      expect(validator.validate('aether.CtxReadResult/v1', payload).valid).toBe(true);
      expect(payload['extraction_mode']).toBe(expectedMode);
      expect(payload['language']).toBe(expectedLang);
    }
  });

  it('AT-312: enforces --max-tokens truncation, exit 2 on invalid args/traversal/UNC, and exit 3 on missing symbol or stale --expected-git-rev', async () => {
    // Truncation via --max-tokens
    const truncCap = captureIo();
    const truncCode = await runCli(
      ['ctx', 'read', 'ctx://src/app.ts', '--root', CTX_REPO, '--max-tokens', '64', '--json'],
      truncCap.io,
      ROOT,
    );
    expect(truncCode).toBe(EXIT_CODES.OK);
    expect(truncCap.stderr()).toBe('');
    const truncPayload = JSON.parse(truncCap.stdout()) as Record<string, unknown>;
    expect(truncPayload['truncated']).toBe(true);
    expect(Number(truncPayload['estimated_tokens'])).toBeLessThanOrEqual(64);
    expect(validator.validate('aether.CtxReadResult/v1', truncPayload).valid).toBe(true);

    // Invalid URI / traversal / UNC / invalid flags -> exit 2, stdout === ''
    const invalidCases: readonly (readonly string[])[] = [
      ['ctx', 'read', 'file://src/app.ts', '--root', CTX_REPO, '--json'],
      ['ctx', 'read', 'ctx://../package.json', '--root', CTX_REPO, '--json'],
      ['ctx', 'read', 'ctx://src/app.ts', '--root', '\\\\server\\share\\repo', '--json'],
      ['ctx', 'read', 'ctx://src/app.ts', '--root', CTX_REPO, '--timeout-ms', '0', '--json'],
      ['ctx', 'read', 'ctx://src/app.ts', '--root', CTX_REPO, '--max-tokens', '4', '--json'],
      ['ctx', 'bogus'],
    ];
    for (const argv of invalidCases) {
      const cap = captureIo();
      const code = await runCli(argv, cap.io, ROOT);
      expect(code, `Expected exit 2 for ${argv.join(' ')}`).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(cap.stdout()).toBe('');
      expect(JSON.parse(cap.stderr())['exit_code']).toBe(2);
    }

    // Missing symbol -> exit 3, stderr === ''
    const missCap = captureIo();
    const missCode = await runCli(
      ['ctx', 'read', 'ctx://src/app.ts#doesNotExist', '--root', CTX_REPO, '--json'],
      missCap.io,
      ROOT,
    );
    expect(missCode).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
    expect(missCap.stderr()).toBe('');
    const missPayload = JSON.parse(missCap.stdout()) as Record<string, unknown>;
    expect(missPayload['status']).toBe('blocked');
    expect(missPayload['reason']).toBe('symbol_not_found');

    // Stale --expected-git-rev in a real temp git repo -> exit 3, stderr === ''
    const gitDir = mkdtempSync(join(tmpdir(), 'aether-ctx-cli-git-'));
    try {
      writeFileSync(join(gitDir, 'index.ts'), 'export function hello(): string { return "v1"; }\n', 'utf8');
      execFileSync('git', ['init'], { cwd: gitDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.email', 'aether@olimpo.local'], { cwd: gitDir, stdio: 'ignore' });
      execFileSync('git', ['config', 'user.name', 'Aether CI'], { cwd: gitDir, stdio: 'ignore' });
      execFileSync('git', ['add', 'index.ts'], { cwd: gitDir, stdio: 'ignore' });
      execFileSync('git', ['commit', '-m', 'initial'], { cwd: gitDir, stdio: 'ignore' });
      const rev1 = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: gitDir, encoding: 'utf8' }).trim();

      const okCap = captureIo();
      const okCode = await runCli(
        ['ctx', 'read', 'ctx://index.ts#hello', '--root', gitDir, '--expected-git-rev', rev1, '--json'],
        okCap.io,
        ROOT,
      );
      expect(okCode).toBe(EXIT_CODES.OK);
      expect(okCap.stderr()).toBe('');
      expect((JSON.parse(okCap.stdout()) as { source_revision: string }).source_revision).toBe(`git:${rev1}`);

      // Dirty file makes clean expected rev1 stale -> exit 3
      writeFileSync(join(gitDir, 'index.ts'), 'export function hello(): string { return "v2"; }\n', 'utf8');
      const staleCap = captureIo();
      const staleCode = await runCli(
        ['ctx', 'read', 'ctx://index.ts#hello', '--root', gitDir, '--expected-git-rev', rev1, '--json'],
        staleCap.io,
        ROOT,
      );
      expect(staleCode).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(staleCap.stderr()).toBe('');
      const stalePayload = JSON.parse(staleCap.stdout()) as Record<string, unknown>;
      expect(stalePayload['status']).toBe('blocked');
      expect(stalePayload['reason']).toBe('stale_git_revision');
    } finally {
      rmSync(gitDir, { recursive: true, force: true });
    }
  });

  it('AT-316: TCP/AIMD control plane and benchmark remain 100% independent of MCP with literal UNKNOWN cache metrics', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-at316-'));
    try {
      const dbPath = join(tempDir, 'aether.db');
      const blobDir = join(tempDir, 'blobs');
      const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
      const providersDir = resolve(ROOT, 'tests/fixtures/contracts/valid');

      const admitCap = captureIo();
      const admitCode = await runCli(
        ['context', 'admit', reqPath, '--providers-dir', providersDir, '--db', dbPath, '--json'],
        admitCap.io,
        ROOT,
      );
      expect(admitCode).toBe(EXIT_CODES.OK);
      expect(admitCap.stderr()).toBe('');
      const projection = JSON.parse(admitCap.stdout()) as {
        schema: string;
        status: string;
        revision: number;
      };
      expect(projection.schema).toBe('aether.ContextProjection/v1');
      expect(projection.status).toBe('ok');

      const mntCap = captureIo();
      const mntCode = await runCli(
        [
          'window',
          'maintain',
          '--session',
          'sess-r1-01',
          '--expected-revision',
          String(projection.revision),
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        mntCap.io,
        ROOT,
      );
      expect(mntCode).toBe(EXIT_CODES.OK);
      expect(mntCap.stderr()).toBe('');
      const maintained = JSON.parse(mntCap.stdout()) as { schema: string; status: string };
      expect(maintained.schema).toBe('aether.WindowMaintainReport/v1');
      expect(maintained.status).toBe('ok');

      const benchCap = captureIo();
      const benchCode = await runCli(
        ['benchmark', 'run', '--now', '2026-12-23T12:00:00.000Z', '--json'],
        benchCap.io,
        ROOT,
      );
      expect(benchCode).toBe(EXIT_CODES.OK);
      expect(benchCap.stderr()).toBe('');
      const bench = JSON.parse(benchCap.stdout()) as {
        schema: string;
        metrics: {
          cache_read: string;
          cache_write: string;
          revocation_blocked: boolean;
          side_effects_replayed: number;
        };
      };
      expect(bench.schema).toBe('aether.BenchmarkReport/v1');
      expect(bench.metrics.cache_read).toBe('UNKNOWN');
      expect(bench.metrics.cache_write).toBe('UNKNOWN');
      expect(bench.metrics.revocation_blocked).toBe(true);
      expect(bench.metrics.side_effects_replayed).toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
