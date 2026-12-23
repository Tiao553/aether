import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

const execFileAsync = promisify(execFile);
const ROOT = resolvePackageRoot();
const BIN_PATH = resolve(ROOT, 'dist/cli/bin.js');
const OUTPUTS_DIR = resolve(ROOT, 'tests/fixtures/outputs');
const R1_FIXTURES = resolve(ROOT, 'tests/fixtures/r1');
const VALID_FIXTURES = resolve(ROOT, 'tests/fixtures/contracts/valid');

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

function sha256Of(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

describe('Integration & Stress 25k+: aether output & aether window CLI (AT-201, AT-202, AT-205, AT-212)', () => {
  it('AT-201: offloads, filters (Snip and RTK separately), searches FTS5, and restores all 3 25k+ fixtures byte-for-byte with identical SHA-256', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r2-stress-'));
    try {
      const dbPath = join(tempDir, 'r2.db');
      const blobDir = join(tempDir, 'blobs');

      const fixtures = [
        { file: 'pytest-fail.log', requiredSignal: 'PermissionError', requiredPath: 'src/auth/guard.py', exitCode: 1 },
        { file: 'tsc-fail.log', requiredSignal: 'TS2322', requiredPath: 'src/domain/admission/rule_001.ts', exitCode: 2 },
        { file: 'git-diff.log', requiredSignal: 'git diff', requiredPath: 'src/modules/module_001.ts', exitCode: 0 },
      ];

      for (const fx of fixtures) {
        const fxPath = resolve(OUTPUTS_DIR, fx.file);
        const rawBuf = readFileSync(fxPath);
        const expectedSha = sha256Of(rawBuf);

        // 1. offload raw
        const capOff = captureIo();
        const offCode = await runCli(
          [
            'output',
            'offload',
            fxPath,
            '--workspace',
            'ws-01',
            '--project',
            'proj-a',
            '--session',
            'sess-stress',
            '--db',
            dbPath,
            '--blob-dir',
            blobDir,
            '--json',
          ],
          capOff.io,
          ROOT,
        );
        expect(offCode).toBe(EXIT_CODES.OK);
        expect(capOff.stderr()).toBe('');
        const offJson = JSON.parse(capOff.stdout()) as {
          schema: string;
          artifact_uri: string;
          sha256: string;
          raw_tokens: number;
          transform_lineage: string;
        };
        expect(offJson.schema).toBe('aether.OutputOffloadResult/v1');
        expect(offJson.sha256).toBe(expectedSha);
        expect(offJson.raw_tokens).toBeGreaterThanOrEqual(25000);
        expect(offJson.transform_lineage).toBe('RAW_OFFLOAD');

        // 2. filter with Snip and RTK separately (from artifact_uri and from file)
        for (const engine of ['snip', 'rtk'] as const) {
          const capFilt = captureIo();
          const filtCode = await runCli(
            [
              'output',
              'filter',
              engine === 'snip' ? fxPath : offJson.artifact_uri,
              '--engine',
              engine,
              '--workspace',
              'ws-01',
              '--project',
              'proj-a',
              '--session',
              'sess-stress',
              '--db',
              dbPath,
              '--blob-dir',
              blobDir,
              '--json',
            ],
            capFilt.io,
            ROOT,
          );
          expect(filtCode).toBe(EXIT_CODES.OK);
          expect(capFilt.stderr()).toBe('');
          const filtJson = JSON.parse(capFilt.stdout()) as {
            schema: string;
            artifact_uri: string;
            sha256: string;
            raw_tokens: number;
            filtered_tokens: number;
            filter_engine: string;
            transform_lineage: string;
            preserved: { cwd: string; exit_code: number };
            filtered_output: string;
          };
          expect(filtJson.schema).toBe('aether.OutputFilterResult/v1');
          expect(filtJson.artifact_uri).toBe(offJson.artifact_uri);
          expect(filtJson.sha256).toBe(expectedSha);
          expect(filtJson.filter_engine).toBe(engine);
          expect(filtJson.transform_lineage).toBe('D3_TCP_MICRO_FOLD');
          expect(filtJson.filtered_tokens).toBeLessThan(filtJson.raw_tokens * 0.5);
          expect(filtJson.preserved.cwd).toBe('C:/workspace/sample-project');
          expect(filtJson.preserved.exit_code).toBe(fx.exitCode);
          expect(filtJson.filtered_output).toContain(fx.requiredSignal);
          if (engine === 'snip') {
            expect(filtJson.filtered_output).toContain(fx.requiredPath);
          } else if (fx.file === 'pytest-fail.log') {
            expect(filtJson.filtered_output).toContain(fx.requiredPath);
          } else {
            // RTK compacta diretórios em legenda @d0=.../ preservando o basename.
            expect(filtJson.filtered_output).toMatch(/legend:.*@d0=.*\//);
            expect(filtJson.filtered_output).toContain(basename(fx.requiredPath));
          }
        }

        // 3. restore byte-for-byte with identical SHA-256
        const capRest = captureIo();
        const restCode = await runCli(
          [
            'output',
            'restore',
            offJson.artifact_uri,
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
          capRest.io,
          ROOT,
        );
        expect(restCode).toBe(EXIT_CODES.OK);
        expect(capRest.stderr()).toBe('');
        const restJson = JSON.parse(capRest.stdout()) as {
          schema: string;
          mode: string;
          verified: boolean;
          sha256: string;
          content: string;
        };
        expect(restJson.schema).toBe('aether.OutputRestoreResult/v1');
        expect(restJson.mode).toBe('restore');
        expect(restJson.verified).toBe(true);
        expect(restJson.sha256).toBe(expectedSha);
        expect(Buffer.from(restJson.content, 'utf8').equals(rawBuf)).toBe(true);
      }

      // 4. FTS5 search scoped to proj-a finds PermissionError, proj-b returns 0
      const capSearchA = captureIo();
      const sACode = await runCli(
        [
          'output',
          'restore',
          '--query',
          'PermissionError',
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
        capSearchA.io,
        ROOT,
      );
      expect(sACode).toBe(EXIT_CODES.OK);
      expect((JSON.parse(capSearchA.stdout()) as { count: number }).count).toBeGreaterThanOrEqual(1);

      const capSearchB = captureIo();
      const sBCode = await runCli(
        [
          'output',
          'restore',
          '--query',
          'PermissionError',
          '--workspace',
          'ws-01',
          '--project',
          'proj-b',
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        capSearchB.io,
        ROOT,
      );
      expect(sBCode).toBe(EXIT_CODES.OK);
      expect((JSON.parse(capSearchB.stdout()) as { count: number }).count).toBe(0);

      // 5. AT-202 via CLI: --snip --rtk together -> exit 2, empty stdout, stderr JSON
      const capXor = captureIo();
      const xorCode = await runCli(
        [
          'output',
          'filter',
          resolve(OUTPUTS_DIR, 'pytest-fail.log'),
          '--snip',
          '--rtk',
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        capXor.io,
        ROOT,
      );
      expect(xorCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capXor.stdout()).toBe('');
      expect((JSON.parse(capXor.stderr()) as { exit_code: number }).exit_code).toBe(2);

      // 6. GAP-01: duplicate --engine snip --engine rtk -> exit 2 with ZERO side effects on fresh paths
      const cleanDir = join(tempDir, 'untouched');
      const cleanDb = join(cleanDir, 'should-not-exist.db');
      const cleanBlobs = join(cleanDir, 'blobs');
      const capDupEngine = captureIo();
      const dupCode = await runCli(
        [
          'output',
          'filter',
          resolve(OUTPUTS_DIR, 'pytest-fail.log'),
          '--engine',
          'snip',
          '--engine',
          'rtk',
          '--db',
          cleanDb,
          '--blob-dir',
          cleanBlobs,
          '--json',
        ],
        capDupEngine.io,
        ROOT,
      );
      expect(dupCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capDupEngine.stdout()).toBe('');
      expect((JSON.parse(capDupEngine.stderr()) as { exit_code: number }).exit_code).toBe(2);
      expect(existsSync(cleanDb)).toBe(false);
      expect(existsSync(cleanBlobs)).toBe(false);

      const capDupWin = captureIo();
      const dupWinCode = await runCli(
        [
          'window',
          'maintain',
          '--session',
          'sess-none',
          '--expected-revision',
          '0',
          '--engine',
          'snip',
          '--engine',
          'rtk',
          '--db',
          cleanDb,
          '--blob-dir',
          cleanBlobs,
          '--json',
        ],
        capDupWin.io,
        ROOT,
      );
      expect(dupWinCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capDupWin.stdout()).toBe('');
      expect((JSON.parse(capDupWin.stderr()) as { exit_code: number }).exit_code).toBe(2);
      expect(existsSync(cleanDb)).toBe(false);
      expect(existsSync(cleanBlobs)).toBe(false);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-212: exercises window inspect/maintain CAS (exit 0/4), help topics, and real subprocess smoke', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r2-win-'));
    try {
      const dbPath = join(tempDir, 'win.db');
      const blobDir = join(tempDir, 'blobs');

      // Seed session via context admit
      const capAdmit = captureIo();
      const admitCode = await runCli(
        [
          'context',
          'admit',
          resolve(R1_FIXTURES, 'request-valid.json'),
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--json',
        ],
        capAdmit.io,
        ROOT,
      );
      expect(admitCode).toBe(EXIT_CODES.OK);

      // window inspect
      const capIns = captureIo();
      const insCode = await runCli(
        [
          'window',
          'inspect',
          '--session',
          'sess-r1-01',
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--db',
          dbPath,
          '--json',
        ],
        capIns.io,
        ROOT,
      );
      expect(insCode).toBe(EXIT_CODES.OK);
      expect(capIns.stderr()).toBe('');
      const insJson = JSON.parse(capIns.stdout()) as {
        schema: string;
        window_state: string;
        revision: number;
        cache_prefix_intact: boolean;
      };
      expect(insJson.schema).toBe('aether.WindowInspectReport/v1');
      expect(insJson.window_state).toBe('FLOW_NORMAL');
      expect(insJson.revision).toBe(1);
      expect(insJson.cache_prefix_intact).toBe(true);

      // window maintain with matching CAS revision 1 -> 2
      const capMt = captureIo();
      const mtCode = await runCli(
        [
          'window',
          'maintain',
          '--session',
          'sess-r1-01',
          '--expected-revision',
          '1',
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
        capMt.io,
        ROOT,
      );
      expect(mtCode).toBe(EXIT_CODES.OK);
      expect(capMt.stderr()).toBe('');
      const mtJson = JSON.parse(capMt.stdout()) as {
        schema: string;
        status: string;
        revision: number;
        cache_prefix_intact: boolean;
      };
      expect(mtJson.schema).toBe('aether.WindowMaintainReport/v1');
      expect(mtJson.status).toBe('ok');
      expect(mtJson.revision).toBe(2);
      expect(mtJson.cache_prefix_intact).toBe(true);

      // window maintain stale CAS expected-revision 1 -> exit 4
      const capCas = captureIo();
      const casCode = await runCli(
        [
          'window',
          'maintain',
          '--session',
          'sess-r1-01',
          '--expected-revision',
          '1',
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
        capCas.io,
        ROOT,
      );
      expect(casCode).toBe(EXIT_CODES.CAS_REVISION_CONFLICT);
      expect(capCas.stderr()).toBe('');
      expect((JSON.parse(capCas.stdout()) as { status: string }).status).toBe('conflict');

      // window inspect with tight profile (L0 > available_b) -> window maintain returns exit 3 CRITICAL
      const tinyProfilePath = join(tempDir, 'tiny-profile.json');
      writeFileSync(
        tinyProfilePath,
        JSON.stringify({
          id: 'claude-sonnet-4',
          input_limit: 1024,
          output_reserve: 1000, // available_b = 24
          lacuna_ratio: 0.2,
        }),
        'utf8',
      );
      const capCrit = captureIo();
      const critCode = await runCli(
        [
          'window',
          'maintain',
          '--session',
          'sess-r1-01',
          '--expected-revision',
          '2',
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--profile',
          tinyProfilePath,
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        capCrit.io,
        ROOT,
      );
      expect(critCode).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(capCrit.stderr()).toBe('');
      const critJson = JSON.parse(capCrit.stdout()) as { status: string; window_state: string };
      expect(critJson.status).toBe('blocked');
      expect(critJson.window_state).toBe('CRITICAL');

      // GAP-11: window maintain --safe-boundary reaches COMPACTION (D3 pure) when L0+L1 >= ceil(0.85 * available_b)
      const compProfilePath = join(tempDir, 'comp-profile.json');
      const insPayload = JSON.parse(capIns.stdout()) as {
        budget: { l0_tokens: number; l1_tokens: number; l2_tokens: number; l3_tokens: number };
      };
      const prefixUsed = insPayload.budget.l0_tokens + insPayload.budget.l1_tokens;
      // Set available_b so that l0 <= available_b AND prefixUsed >= ceil(0.85 * available_b).
      const targetAvail = Math.max(insPayload.budget.l0_tokens + 1, Math.min(prefixUsed, 900));
      writeFileSync(
        compProfilePath,
        JSON.stringify({
          id: 'claude-sonnet-4',
          input_limit: 1024,
          output_reserve: 1024 - targetAvail,
          lacuna_ratio: 0.3,
        }),
        'utf8',
      );
      const capComp = captureIo();
      const compCode = await runCli(
        [
          'window',
          'maintain',
          '--session',
          'sess-r1-01',
          '--expected-revision',
          '2',
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--profile',
          compProfilePath,
          '--safe-boundary',
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        capComp.io,
        ROOT,
      );
      expect(compCode).toBe(EXIT_CODES.OK);
      expect(capComp.stderr()).toBe('');
      const compJson = JSON.parse(capComp.stdout()) as {
        status: string;
        window_state: string;
        compaction_mode: string;
        checkpoint_renew_required: boolean;
      };
      expect(compJson.status).toBe('ok');
      expect(compJson.window_state).toBe('COMPACTION');
      expect(compJson.compaction_mode).toBe('D3');
      expect(compJson.checkpoint_renew_required).toBe(true);

      // Help topics for R2 commands
      for (const argv of [
        ['output', '--help'],
        ['output', 'offload', '--help'],
        ['output', 'filter', '--help'],
        ['output', 'restore', '--help'],
        ['window', '--help'],
        ['window', 'inspect', '--help'],
        ['window', 'maintain', '--help'],
      ] as const) {
        const cap = captureIo();
        expect(await runCli(argv, cap.io, ROOT)).toBe(EXIT_CODES.OK);
        expect(cap.stderr()).toBe('');
        expect(cap.stdout()).toContain('Uso:');
      }

      // Real subprocess check for window inspect
      const start = performance.now();
      const sub = await execFileAsync(process.execPath, [
        BIN_PATH,
        'window',
        'inspect',
        '--session',
        'sess-r1-01',
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--db',
        dbPath,
        '--json',
      ]);
      const elapsed = performance.now() - start;
      expect(sub.stderr).toBe('');
      expect(elapsed).toBeLessThan(1500);
      expect((JSON.parse(sub.stdout) as { schema: string }).schema).toBe('aether.WindowInspectReport/v1');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
