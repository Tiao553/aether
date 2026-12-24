import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { runContractsValidate } from '../../src/cli/commands/contracts-validate.js';
import { isNodeVersionSupported, runDoctor } from '../../src/cli/commands/doctor.js';
import { executeCliAction, runCli } from '../../src/cli/index.js';
import { DomainDecisionError, EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

const execFileAsync = promisify(execFile);
const ROOT = resolvePackageRoot();
const BIN_PATH = resolve(ROOT, 'dist/cli/bin.js');

const COLD_START_LIMIT_MS = 500;
const COLD_START_ATTEMPTS = 3;

/** REQ-554: same policy as run-gate.mjs; the first attempt under the limit wins. */
async function withinColdStartLimit<T>(attempt: () => Promise<{ elapsedMs: number; value: T }>): Promise<T> {
  let best = Number.POSITIVE_INFINITY;
  for (let i = 1; i <= COLD_START_ATTEMPTS; i += 1) {
    const { elapsedMs, value } = await attempt();
    if (elapsedMs < COLD_START_LIMIT_MS) return value;
    best = Math.min(best, elapsedMs);
  }
  throw new Error(
    `cold start: best=${Math.round(best)}ms >= ${COLD_START_LIMIT_MS}ms (${COLD_START_ATTEMPTS} attempts)`,
  );
}

function execWithinColdStartLimit(args: readonly string[]): Promise<{ stdout: string; stderr: string }> {
  return withinColdStartLimit(async () => {
    const start = performance.now();
    const value = await execFileAsync(process.execPath, [BIN_PATH, ...args]);
    const elapsedMs = performance.now() - start;
    expect(value.stderr).toBe('');
    return { elapsedMs, value };
  });
}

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

describe('Aether CLI contract, dispatcher, and smoke tests (AT-001, AT-002, AT-006, AT-007, GAP-02, GAP-06, GAP-07)', () => {
  it('AT-554: a slow first measurement passes when a later attempt is under 500 ms', async () => {
    const timings = [900, 499, 100];
    let calls = 0;
    const value = await withinColdStartLimit(async () => ({ elapsedMs: timings[calls]!, value: ++calls }));
    expect(value).toBe(2);
    expect(calls).toBe(2);
  });

  it('AT-554: fails when all 3 attempts reach 500 ms', async () => {
    let calls = 0;
    await expect(
      withinColdStartLimit(async () => ({ elapsedMs: 500, value: ++calls })),
    ).rejects.toThrow('3 attempts');
    expect(calls).toBe(3);
  });

  it('AT-001: doctor --json emits single valid JSON in stdout, empty stderr, exit 0, < 500ms', async () => {
    const { stdout, stderr } = await execWithinColdStartLimit(['doctor', '--json']);

    expect(stderr).toBe('');
    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    expect(parsed['status']).toBe('ok');
    expect(parsed['cli_version']).toBe('0.5.0');
    expect(parsed['platform']).toBe(process.platform);
    expect(parsed['node_version']).toBe(process.version);
    expect(parsed['node_min']).toBe('24.0.0');
    expect(parsed['node_version_supported']).toBe(true);
    const sqlite = parsed['sqlite'] as Record<string, unknown>;
    expect(sqlite['driver']).toBe('node:sqlite');
    expect(sqlite['fts5']).toBe(true);
    const contracts = parsed['contracts'] as Record<string, unknown>;
    expect(contracts['loaded']).toBe(14);
    expect(contracts['draft_2020_12_verified']).toBe(true);
    expect(contracts['strict_compiled']).toBe(false);
  });

  it('AT-001b: doctor --strict-compile --json compiles all 14 schemas with Ajv2020 strict', async () => {
    const cap = captureIo();
    const code = await runCli(['doctor', '--strict-compile', '--json'], cap.io, ROOT);
    expect(code).toBe(EXIT_CODES.OK);
    expect(cap.stderr()).toBe('');
    const parsed = JSON.parse(cap.stdout()) as Record<string, unknown>;
    const contracts = parsed['contracts'] as Record<string, unknown>;
    expect(contracts['loaded']).toBe(14);
    expect(contracts['draft_2020_12_verified']).toBe(true);
    expect(contracts['strict_compiled']).toBe(true);
  });

  it('GAP-02: doctor enforces manifest.runtime.node_min (>= 24.0.0)', async () => {
    expect(isNodeVersionSupported('24.19.0', '24.0.0')).toBe(true);
    expect(isNodeVersionSupported('v24.0.0', '24.0.0')).toBe(true);
    expect(isNodeVersionSupported('22.13.0', '24.0.0')).toBe(false);
    expect(isNodeVersionSupported('invalid', '24.0.0')).toBe(false);

    const ok = await runDoctor(ROOT, { nodeVersion: '24.19.0' });
    expect(ok.node_version_supported).toBe(true);

    await expect(runDoctor(ROOT, { nodeVersion: '22.13.0' })).rejects.toMatchObject({
      name: 'ProcessError',
      exitCode: EXIT_CODES.OPERATIONAL_FAILURE,
    });
  });

  it('AT-002: describe --json publishes commands, contracts, and all 6 exit codes in < 500ms', async () => {
    const { stdout, stderr } = await execWithinColdStartLimit(['describe', '--json']);

    expect(stderr).toBe('');
    const parsed = JSON.parse(stdout) as Record<string, unknown>;
    expect(parsed['name']).toBe('aether');
    const commands = parsed['commands'] as {
      active_r0: unknown[];
      active_r1: unknown[];
      planned: unknown[];
    };
    expect(Array.isArray(commands.active_r0)).toBe(true);
    expect(commands.active_r0.length).toBe(3);
    expect(Array.isArray(commands.active_r1)).toBe(true);
    expect(commands.active_r1.length).toBe(1);
    expect(Array.isArray(parsed['contracts'])).toBe(true);
    expect((parsed['contracts'] as unknown[]).length).toBe(14);
    expect(Array.isArray(parsed['exit_codes'])).toBe(true);
    expect((parsed['exit_codes'] as unknown[]).length).toBe(6);
  });

  it('contracts validate accepts valid fixture, rejects invalid/malformed/directory/oversized files (GAP-07)', async () => {
    const validFile = resolve(ROOT, 'tests/fixtures/contracts/valid/aether.context-request.v1.valid.json');
    const okCap = captureIo();
    const okCode = await runCli(
      ['contracts', 'validate', validFile, '--schema', 'aether.ContextRequest/v1', '--json'],
      okCap.io,
      ROOT,
    );
    expect(okCode).toBe(EXIT_CODES.OK);
    expect(okCap.stderr()).toBe('');
    expect((JSON.parse(okCap.stdout()) as { valid: boolean }).valid).toBe(true);

    const invalidFile = resolve(ROOT, 'tests/fixtures/contracts/invalid/aether.context-request.v1.missing-profile.invalid.json');
    const badCap = captureIo();
    const badCode = await runCli(
      ['contracts', 'validate', invalidFile, '--schema', 'aether.ContextRequest/v1', '--json'],
      badCap.io,
      ROOT,
    );
    expect(badCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(badCap.stdout()).toBe('');
    const errJson = JSON.parse(badCap.stderr()) as Record<string, unknown>;
    expect(errJson['code']).toBe('INVALID_SCHEMA_OR_ARGS');
    expect(errJson['exit_code']).toBe(2);

    const tempDir = mkdtempSync(join(tmpdir(), 'aether-validate-test-'));
    try {
      const badJsonPath = join(tempDir, 'malformed.json');
      writeFileSync(badJsonPath, '{not json', 'utf8');
      expect(() =>
        runContractsValidate({ filePath: badJsonPath, schemaId: 'r05.Envelope/v1' }, ROOT),
      ).toThrow(ProcessError);

      expect(() =>
        runContractsValidate({ filePath: tempDir, schemaId: 'r05.Envelope/v1' }, ROOT),
      ).toThrow(ProcessError);

      expect(() =>
        runContractsValidate({ filePath: validFile, schemaId: 'aether.ContextRequest/v1', maxBytes: 10 }, ROOT),
      ).toThrow(ProcessError);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-006 / GAP-06: exercises all 6 exit codes (0, 2, 3, 4, 5, 6) through CLI dispatcher preserving channel purity', async () => {
    const invalidCases: readonly (readonly string[])[] = [
      ['unknown-cmd', '--json'],
      ['contracts', 'bogus'],
      ['doctor', '--not-a-flag'],
      ['contracts', 'validate', 'nonexistent.json', '--schema', 'r05.Envelope/v1', '--json'],
    ];

    for (const argv of invalidCases) {
      const cap = captureIo();
      const code = await runCli(argv, cap.io, ROOT);
      expect(code).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(cap.stdout()).toBe('');
      const errObj = JSON.parse(cap.stderr()) as Record<string, unknown>;
      expect(errObj['exit_code']).toBe(2);
      expect(errObj['code']).toBe('INVALID_SCHEMA_OR_ARGS');
    }

    // Exit 3 — DomainDecisionError -> stdout JSON, stderr vazio
    const cap3 = captureIo();
    const code3 = await executeCliAction(async () => {
      throw new DomainDecisionError(
        EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
        'BLOCKED_REQUIRED_CONTEXT',
        'L0 exceeds B',
        { status: 'blocked', code: 'BLOCKED_REQUIRED_CONTEXT' },
      );
    }, cap3.io);
    expect(code3).toBe(3);
    expect(cap3.stderr()).toBe('');
    expect((JSON.parse(cap3.stdout()) as { status: string }).status).toBe('blocked');

    // Exit 4 — CAS_REVISION_CONFLICT -> stdout JSON, stderr vazio
    const cap4 = captureIo();
    const code4 = await executeCliAction(async () => {
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        'Revision mismatch',
        { status: 'conflict', code: 'CAS_REVISION_CONFLICT' },
      );
    }, cap4.io);
    expect(code4).toBe(4);
    expect(cap4.stderr()).toBe('');
    expect((JSON.parse(cap4.stdout()) as { status: string }).status).toBe('conflict');

    // Exit 5 — PROVIDER_UNAVAILABLE -> stdout vazio, stderr JSON
    const cap5 = captureIo();
    const code5 = await executeCliAction(async () => {
      throw new ProcessError(EXIT_CODES.PROVIDER_UNAVAILABLE, 'PROVIDER_UNAVAILABLE', 'Themis offline');
    }, cap5.io);
    expect(code5).toBe(5);
    expect(cap5.stdout()).toBe('');
    expect((JSON.parse(cap5.stderr()) as { exit_code: number }).exit_code).toBe(5);

    // Exit 6 — operacional via runCli com rootDir inexistente -> stdout vazio, stderr JSON
    const cap6 = captureIo();
    const code6 = await runCli(['doctor', '--json'], cap6.io, resolve(ROOT, '__missing_root__'));
    expect(code6).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
    expect(cap6.stdout()).toBe('');
    expect((JSON.parse(cap6.stderr()) as { exit_code: number }).exit_code).toBe(6);

    // Exit 6 — exceção inesperada com segredo em message -> redigida em stderr
    const capUnexpected = captureIo();
    const codeUnexpected = await executeCliAction(async () => {
      throw new Error('Unexpected failure Bearer tok-leak-999');
    }, capUnexpected.io);
    expect(codeUnexpected).toBe(6);
    expect(capUnexpected.stdout()).toBe('');
    expect(capUnexpected.stderr()).not.toContain('tok-leak-999');
    expect(capUnexpected.stderr()).toContain('Bearer [REDACTED]');

    // Subprocesso real retornando exit code 2 com stdout vazio
    await expect(execFileAsync(process.execPath, [BIN_PATH, 'unknown-cmd', '--json'])).rejects.toMatchObject({
      code: 2,
      stdout: '',
    });
  });

  it('supports --help/-h/help, --version/-v/-V/version, subcommand help, and contracts list', async () => {
    // Root help invocations
    for (const argv of [[], ['--help'], ['-h'], ['help']] as const) {
      const cap = captureIo();
      const code = await runCli(argv, cap.io, ROOT);
      expect(code).toBe(EXIT_CODES.OK);
      expect(cap.stderr()).toBe('');
      expect(cap.stdout()).toContain('aether 0.5.0');
      expect(cap.stdout()).toContain('Comandos:');
      expect(cap.stdout()).toContain('contracts list');
    }

    const helpJsonCap = captureIo();
    expect(await runCli(['--help', '--json'], helpJsonCap.io, ROOT)).toBe(EXIT_CODES.OK);
    expect(helpJsonCap.stderr()).toBe('');
    const helpJson = JSON.parse(helpJsonCap.stdout()) as { schema: string; topic: string; cli_version: string };
    expect(helpJson.schema).toBe('aether.HelpReport/v1');
    expect(helpJson.topic).toBe('root');
    expect(helpJson.cli_version).toBe('0.5.0');

    // Version invocations
    for (const argv of [['--version'], ['-v'], ['-V'], ['version']] as const) {
      const cap = captureIo();
      const code = await runCli(argv, cap.io, ROOT);
      expect(code).toBe(EXIT_CODES.OK);
      expect(cap.stderr()).toBe('');
      expect(cap.stdout()).toContain('aether 0.5.0');
    }

    const verJsonCap = captureIo();
    expect(await runCli(['--version', '--json'], verJsonCap.io, ROOT)).toBe(EXIT_CODES.OK);
    expect(verJsonCap.stderr()).toBe('');
    const verJson = JSON.parse(verJsonCap.stdout()) as { schema: string; cli_version: string };
    expect(verJson.schema).toBe('aether.VersionReport/v1');
    expect(verJson.cli_version).toBe('0.5.0');

    // Per-subcommand help (including before required positional in contracts validate)
    const subHelpCases: readonly (readonly string[])[] = [
      ['doctor', '--help'],
      ['describe', '-h'],
      ['contracts'],
      ['contracts', '--help'],
      ['contracts', 'validate', '--help'],
      ['contracts', 'list', '--help'],
      ['context'],
      ['context', '--help'],
      ['context', 'admit', '--help'],
      ['help', 'context', 'admit'],
      ['help', 'contracts', 'validate'],
      ['ctx'],
      ['ctx', '--help'],
      ['ctx', 'read', '--help'],
      ['mcp'],
      ['mcp', '--help'],
      ['mcp', 'serve', '--help'],
      ['help', 'ctx', 'read'],
      ['help', 'mcp', 'serve'],
      ['version', '--help'],
    ];
    for (const argv of subHelpCases) {
      const cap = captureIo();
      const code = await runCli(argv, cap.io, ROOT);
      expect(code).toBe(EXIT_CODES.OK);
      expect(cap.stderr()).toBe('');
      expect(cap.stdout()).toContain('Uso:');
    }

    // contracts list text + JSON
    const listTextCap = captureIo();
    expect(await runCli(['contracts', 'list'], listTextCap.io, ROOT)).toBe(EXIT_CODES.OK);
    expect(listTextCap.stderr()).toBe('');
    expect(listTextCap.stdout()).toContain('r05.Envelope/v1');
    expect(listTextCap.stdout()).toContain('themis.TaskHandoff/v3');

    const listJsonCap = captureIo();
    expect(await runCli(['contracts', 'list', '--json'], listJsonCap.io, ROOT)).toBe(EXIT_CODES.OK);
    expect(listJsonCap.stderr()).toBe('');
    const listJson = JSON.parse(listJsonCap.stdout()) as { schema: string; count: number; contracts: unknown[] };
    expect(listJson.schema).toBe('aether.ContractsListReport/v1');
    expect(listJson.count).toBe(14);
    expect(listJson.contracts.length).toBe(14);

    // Unknown help topic -> exit 2
    const badHelpCap = captureIo();
    expect(await runCli(['help', 'unknown-topic'], badHelpCap.io, ROOT)).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(badHelpCap.stdout()).toBe('');
    expect((JSON.parse(badHelpCap.stderr()) as { exit_code: number }).exit_code).toBe(2);

    // Real subprocess smoke checks
    const helpSub = await execFileAsync(process.execPath, [BIN_PATH, '--help']);
    expect(helpSub.stderr).toBe('');
    expect(helpSub.stdout).toContain('Uso:');

    const verSub = await execFileAsync(process.execPath, [BIN_PATH, '--version']);
    expect(verSub.stderr).toBe('');
    expect(verSub.stdout).toContain('aether 0.5.0');
  });
});
