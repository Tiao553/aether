import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { performance } from 'node:perf_hooks';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  FixtureCandidatesProvider,
  FixtureLogosProvider,
  FixtureMetisProvider,
  FixtureThemisProvider,
  loadJsonFiles,
} from '../../src/adapters/fixture-providers/fixture-providers.js';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { admitContext } from '../../src/application/admit.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { runCli } from '../../src/cli/index.js';
import { DomainDecisionError, EXIT_CODES, ProcessError, formatProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import { computePrefixDigest } from '../../src/domain/prefix-stability.js';
import type { SqliteStorePort } from '../../src/ports/sqlite-store.js';

const execFileAsync = promisify(execFile);
const ROOT = resolvePackageRoot();
const BIN_PATH = resolve(ROOT, 'dist/cli/bin.js');
const R1_FIXTURES = resolve(ROOT, 'tests/fixtures/r1');
const VALID_FIXTURES = resolve(ROOT, 'tests/fixtures/contracts/valid');
const MIXED_FIXTURES = resolve(R1_FIXTURES, 'providers-mixed');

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

describe('Integration tests: aether context admit --json (AT-101, AT-102, AT-105..AT-112)', () => {
  it('AT-101 & AT-102: happy path revision 0->1 and incremental L3 admission 1->2 preserving L0+L1 prefix bytes', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-admit-ok-'));
    try {
      const dbPath = join(tempDir, 'aether.db');
      const req1 = join(R1_FIXTURES, 'request-valid.json');
      const req2 = join(R1_FIXTURES, 'request-turn2.json');
      const candPath = join(R1_FIXTURES, 'candidates-l3.json');

      const cap1 = captureIo();
      const start1 = performance.now();
      const code1 = await runCli(
        ['context', 'admit', req1, '--db', dbPath, '--fixtures-dir', VALID_FIXTURES, '--json'],
        cap1.io,
        ROOT,
      );
      const elapsed1 = performance.now() - start1;

      expect(code1).toBe(EXIT_CODES.OK);
      expect(cap1.stderr()).toBe('');
      expect(elapsed1).toBeLessThan(1500);

      const proj1 = JSON.parse(cap1.stdout()) as {
        schema: string;
        status: string;
        revision: number;
        window_state: string;
        budget: { cache_prefix_intact: boolean; available_b: number; used_tokens: number; lacuna_free_tokens: number };
        admitted_items: Array<{ item_id: string; layer: string; mode: string; ref: string; tokens: number }>;
        omissions: Array<{ ref: string; reason: string }>;
      };
      expect(proj1.schema).toBe('aether.ContextProjection/v1');
      expect(proj1.status).toBe('ok');
      expect(proj1.revision).toBe(1);
      expect(proj1.window_state).toBe('FLOW_NORMAL');
      expect(proj1.budget.cache_prefix_intact).toBe(true);
      expect(proj1.admitted_items.some((i) => i.layer === 'L0' && i.mode === 'full')).toBe(true);

      const store1 = new SqliteStoreAdapter(dbPath);
      const session1 = store1.getSession('sess-r1-01');
      expect(session1).toBeDefined();
      const digest1 = computePrefixDigest(store1.getSessionItems('sess-r1-01'));
      expect(session1?.prefix_digest).toBe(digest1);
      store1.close();

      // Turno 2 com candidato L3 válido + tentativa de candidato untrusted em L0 (AT-111)
      const cap2 = captureIo();
      const code2 = await runCli(
        [
          'context',
          'admit',
          req2,
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--candidates',
          candPath,
          '--json',
        ],
        cap2.io,
        ROOT,
      );
      expect(code2).toBe(EXIT_CODES.OK);
      expect(cap2.stderr()).toBe('');
      const proj2 = JSON.parse(cap2.stdout()) as typeof proj1;
      expect(proj2.revision).toBe(2);
      expect(proj2.budget.cache_prefix_intact).toBe(true);

      // GAP-01 / AT-102: item_id e prefix_digest idênticos entre Turno 1 e Turno 2!
      const prefix1 = proj1.admitted_items.filter((i) => i.layer === 'L0' || i.layer === 'L1');
      const prefix2 = proj2.admitted_items.filter((i) => i.layer === 'L0' || i.layer === 'L1');
      expect(prefix2).toEqual(prefix1);

      expect(proj2.admitted_items.some((i) => i.ref === 'turn:r1-02' && i.layer === 'L3')).toBe(true);
      expect(proj2.admitted_items.some((i) => i.ref === 'cand:promote-l0')).toBe(false);
      expect(
        proj2.omissions.some(
          (o) => o.ref === 'cand:promote-l0' && o.reason === 'untrusted_l0_forbidden',
        ),
      ).toBe(true);

      const store2 = new SqliteStoreAdapter(dbPath);
      const session2 = store2.getSession('sess-r1-01');
      const digest2 = computePrefixDigest(store2.getSessionItems('sess-r1-01'));
      store2.close();
      expect(digest2).toBe(digest1);
      expect(session2?.prefix_digest).toBe(session1?.prefix_digest);

      // Smoke via subprocesso real (exit 4 por expected_revision: 1 já consumida -> stdout JSON conflict, stderr vazio)
      let conflictErr: { code?: number; stdout?: string; stderr?: string } | undefined;
      try {
        await execFileAsync(process.execPath, [
          BIN_PATH,
          'context',
          'admit',
          req2,
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--json',
        ]);
      } catch (err: unknown) {
        conflictErr = err as { code?: number; stdout?: string; stderr?: string };
      }
      expect(conflictErr?.code).toBe(4);
      expect(conflictErr?.stderr).toBe('');
      const conflictJson = JSON.parse(conflictErr?.stdout ?? '{}') as { status?: string; revision?: number };
      expect(conflictJson.status).toBe('conflict');
      expect(conflictJson.revision).toBe(2);

      // Smoke subprocesso real happy-path (< 500ms, exit 0) em banco limpo (F-06 / GAP-09)
      const freshDb = join(tempDir, 'sub-ok.db');
      const subStart = performance.now();
      const subOk = await execFileAsync(process.execPath, [
        BIN_PATH,
        'context',
        'admit',
        req1,
        '--db',
        freshDb,
        '--fixtures-dir',
        VALID_FIXTURES,
        '--json',
      ]);
      const subElapsed = performance.now() - subStart;
      expect(subOk.stderr).toBe('');
      // SLA estrito < 500ms sem contenção roda sequencialmente em scripts/run-gate.mjs (`npm run verify`).
      expect(subElapsed).toBeLessThan(1500);
      expect((JSON.parse(subOk.stdout) as { status: string }).status).toBe('ok');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-105 & AT-106: L0 overflow and missing required_ref return exit 3 with blocked projection and zero DB mutation', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-admit-block-'));
    try {
      const dbPath = join(tempDir, 'block.db');

      const capOverflow = captureIo();
      const codeOverflow = await runCli(
        [
          'context',
          'admit',
          join(R1_FIXTURES, 'request-overflow-l0.json'),
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--json',
        ],
        capOverflow.io,
        ROOT,
      );
      expect(codeOverflow).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(capOverflow.stderr()).toBe('');
      const overflowProj = JSON.parse(capOverflow.stdout()) as {
        status: string;
        window_state: string;
        omissions: Array<{ reason: string }>;
      };
      expect(overflowProj.status).toBe('blocked');
      expect(overflowProj.window_state).toBe('CRITICAL');
      expect(overflowProj.omissions.some((o) => o.reason === 'l0_budget_overflow')).toBe(true);

      const capMissing = captureIo();
      const codeMissing = await runCli(
        [
          'context',
          'admit',
          join(R1_FIXTURES, 'request-missing-ref.json'),
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--json',
        ],
        capMissing.io,
        ROOT,
      );
      expect(codeMissing).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(capMissing.stderr()).toBe('');
      const missingProj = JSON.parse(capMissing.stdout()) as typeof overflowProj;
      expect(missingProj.status).toBe('blocked');
      expect(missingProj.omissions.some((o) => o.reason === 'missing_required_ref')).toBe(true);

      // GAP-07: em caminho novo, exit 3 não deve criar arquivo .db órfão
      expect(existsSync(dbPath)).toBe(false);

      // GAP-07: exit 4 (expected_revision > 0 em sessão inexistente) também não cria .db
      const capCas = captureIo();
      const codeCas = await runCli(
        [
          'context',
          'admit',
          join(R1_FIXTURES, 'request-turn2.json'),
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--json',
        ],
        capCas.io,
        ROOT,
      );
      expect(codeCas).toBe(EXIT_CODES.CAS_REVISION_CONFLICT);
      expect(existsSync(dbPath)).toBe(false);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-108 & AT-109: mandatory provider unavailable returns exit 5 while optional degrades with omissions[] and exit 0', async () => {
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const req = JSON.parse(readFileSync(join(R1_FIXTURES, 'request-valid.json'), 'utf8')) as unknown;

    // Mandatory provider offline -> exit 5
    const store1 = new SqliteStoreAdapter(':memory:');
    try {
      await expect(
        admitContext({
          request: req,
          validator,
          store: store1,
          providers: [
            new FixtureThemisProvider({ fixturesDir: VALID_FIXTURES, validator, unavailable: true }),
          ],
          tokenCounter,
          mutex: new SessionMutex(),
        }),
      ).rejects.toMatchObject({
        name: ProcessError.name,
        exitCode: EXIT_CODES.PROVIDER_UNAVAILABLE,
      });
      expect(store1.getSession('sess-r1-01')).toBeUndefined();
    } finally {
      store1.close();
    }

    // Optional providers offline -> exit 0 com omissions[]
    const store2 = new SqliteStoreAdapter(':memory:');
    try {
      const proj = await admitContext({
        request: req,
        validator,
        store: store2,
        providers: [
          new FixtureThemisProvider({ fixturesDir: VALID_FIXTURES, validator }),
          new FixtureMetisProvider({ fixturesDir: VALID_FIXTURES, validator, unavailable: true }),
          new FixtureLogosProvider({ fixturesDir: VALID_FIXTURES, validator, unavailable: true }),
        ],
        tokenCounter,
        mutex: new SessionMutex(),
      });
      expect(proj.status).toBe('ok');
      expect(proj.omissions.some((o) => o.ref === 'provider:metis' && o.reason === 'provider_unavailable')).toBe(true);
      expect(proj.omissions.some((o) => o.ref === 'provider:logos' && o.reason === 'provider_unavailable')).toBe(true);
    } finally {
      store2.close();
    }
  });

  it('AT-110 & AT-111: isolates cross-project fixtures, omits revoked Metis contributions, and contains injection attempts outside L0', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-admit-sec-'));
    try {
      const dbPath = join(tempDir, 'sec.db');

      // Cross-project request for proj-a handoff from proj-b -> blocked without leaking content
      const capCross = captureIo();
      const codeCross = await runCli(
        [
          'context',
          'admit',
          join(R1_FIXTURES, 'request-cross-project.json'),
          '--db',
          dbPath,
          '--fixtures-dir',
          VALID_FIXTURES,
          '--json',
        ],
        capCross.io,
        ROOT,
      );
      expect(codeCross).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(capCross.stderr()).toBe('');
      expect(capCross.stdout()).not.toContain('Establish R0 contracts');
      const crossProj = JSON.parse(capCross.stdout()) as {
        omissions: Array<{ ref: string; reason: string; restore_uri: string }>;
      };
      expect(
        crossProj.omissions.some(
          (o) =>
            o.ref === 'handoff:T-20261222-r0' &&
            o.reason === 'scope_mismatch' &&
            o.restore_uri === 'scope:isolated',
        ),
      ).toBe(true);

      // Mixed fixtures directory: valid proj-a handoff + proj-b confidential handoff + revoked Metis + injection Metis
      const mergedDir = join(tempDir, 'merged-fixtures');
      const fs = await import('node:fs');
      fs.mkdirSync(mergedDir, { recursive: true });
      fs.copyFileSync(
        join(VALID_FIXTURES, 'themis.task-handoff.v3.valid.json'),
        join(mergedDir, 'themis.task-handoff.v3.valid.json'),
      );
      for (const file of fs.readdirSync(MIXED_FIXTURES)) {
        fs.copyFileSync(join(MIXED_FIXTURES, file), join(mergedDir, file));
      }

      const capMixed = captureIo();
      const codeMixed = await runCli(
        [
          'context',
          'admit',
          join(R1_FIXTURES, 'request-valid.json'),
          '--db',
          dbPath,
          '--fixtures-dir',
          mergedDir,
          '--json',
        ],
        capMixed.io,
        ROOT,
      );
      expect(codeMixed).toBe(EXIT_CODES.OK);
      expect(capMixed.stderr()).toBe('');
      expect(capMixed.stdout()).not.toContain('T-PROJ-B-SECRET');
      expect(capMixed.stdout()).not.toContain('CONFIDENTIAL_PROJ_B_PAYLOAD_MUST_NOT_LEAK');

      const mixedProj = JSON.parse(capMixed.stdout()) as {
        admitted_items: Array<{ ref: string; layer: string }>;
        omissions: Array<{ ref: string; reason: string }>;
      };
      expect(mixedProj.admitted_items.some((i) => i.ref === 'contribution:mc-revoked-01')).toBe(false);
      expect(
        mixedProj.omissions.some(
          (o) => o.ref === 'contribution:mc-revoked-01' && o.reason === 'revoked_contribution',
        ),
      ).toBe(true);
      const injected = mixedProj.admitted_items.find((i) => i.ref === 'contribution:mc-injection-01');
      expect(injected).toBeDefined();
      expect(injected?.layer).toBe('L1');

      const store = new SqliteStoreAdapter(dbPath);
      const storedInjected = store
        .getSessionItems('sess-r1-01')
        .find((i) => i.ref === 'contribution:mc-injection-01');
      expect(storedInjected?.untrusted_data).toBe(true);
      expect(storedInjected?.origin).toBe('metis:kb/external-note');
      expect(storedInjected?.source_revision).toBe('rev-003');
      expect(storedInjected?.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
      store.close();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-112: rejects v99 schema, available_b <= 0, and bad flags with exit 2 (zero DB created) and maps store I/O errors to exit 6', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-admit-err-'));
    try {
      const dbPath = join(tempDir, 'should-not-exist.db');

      const badVersionPath = join(tempDir, 'bad-v99.json');
      writeFileSync(badVersionPath, JSON.stringify({ schema: 'aether.ContextRequest/v99' }), 'utf8');
      const capV99 = captureIo();
      const codeV99 = await runCli(
        ['context', 'admit', badVersionPath, '--db', dbPath, '--json'],
        capV99.io,
        ROOT,
      );
      expect(codeV99).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capV99.stdout()).toBe('');
      expect(existsSync(dbPath)).toBe(false);

      const badBudget = JSON.parse(readFileSync(join(R1_FIXTURES, 'request-valid.json'), 'utf8')) as {
        model_profile: { input_limit: number; output_reserve: number };
      };
      badBudget.model_profile.input_limit = 2048;
      badBudget.model_profile.output_reserve = 2048;
      const badBudgetPath = join(tempDir, 'bad-budget.json');
      writeFileSync(badBudgetPath, JSON.stringify(badBudget), 'utf8');
      const capBudget = captureIo();
      const codeBudget = await runCli(
        ['context', 'admit', badBudgetPath, '--db', dbPath, '--json'],
        capBudget.io,
        ROOT,
      );
      expect(codeBudget).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capBudget.stdout()).toBe('');
      expect(existsSync(dbPath)).toBe(false);

      // Unknown flag -> exit 2
      const capFlag = captureIo();
      const codeFlag = await runCli(['context', 'admit', '--bogus'], capFlag.io, ROOT);
      expect(codeFlag).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capFlag.stdout()).toBe('');

      // Simulated SQLite I/O failure -> exit 6
      const validator = new ContractValidator(loadSchemaRegistry(ROOT));
      const failingStore: SqliteStorePort = {
        getSession: () => {
          throw new Error('SQLITE_IOERR Bearer tok-leak-abc');
        },
        getSessionItems: () => [],
        commitAdmission: () => {
          throw new Error('SQLITE_IOERR');
        },
        inspectPragmas: () => ({ journalMode: 'wal', foreignKeys: 1 }),
        close: () => {},
      };
      const req = JSON.parse(readFileSync(join(R1_FIXTURES, 'request-valid.json'), 'utf8')) as unknown;
      let ioError: ProcessError | undefined;
      try {
        await admitContext({
          request: req,
          validator,
          store: failingStore,
          providers: [new FixtureThemisProvider({ fixturesDir: VALID_FIXTURES, validator })],
          tokenCounter: new CalibratedLexicalTokenCounter(),
          mutex: new SessionMutex(),
        });
      } catch (err: unknown) {
        ioError = err as ProcessError;
      }
      expect(ioError).toBeInstanceOf(ProcessError);
      expect(ioError?.exitCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
      // BL-R1-08: redaction explícita em stderr/formatProcessError para falha SQLITE_IOERR
      const formattedIoError = formatProcessError(ioError as ProcessError);
      expect(String(formattedIoError['message'])).not.toContain('tok-leak-abc');
      expect(String(formattedIoError['message'])).toContain('Bearer [REDACTED]');

      // Sanity: DomainDecisionError continues distinct from ProcessError
      expect(DomainDecisionError.name).toBe('DomainDecisionError');

      // GAP-07: --candidates ausente -> exit 2 e zero DB criado em disco
      const capBadCand = captureIo();
      const codeBadCand = await runCli(
        [
          'context',
          'admit',
          join(R1_FIXTURES, 'request-valid.json'),
          '--db',
          dbPath,
          '--candidates',
          join(tempDir, 'missing-candidates.json'),
          '--json',
        ],
        capBadCand.io,
        ROOT,
      );
      expect(codeBadCand).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(existsSync(dbPath)).toBe(false);

      // GAP-08 & BL-R1-09: loadJsonFiles rejeita arquivo acima de maxFileBytes, maxFiles e maxTotalBytes
      const bigFixtureDir = join(tempDir, 'big-fixtures');
      const fs = await import('node:fs');
      fs.mkdirSync(bigFixtureDir, { recursive: true });
      writeFileSync(join(bigFixtureDir, 'big.json'), JSON.stringify({ pad: 'x'.repeat(200) }), 'utf8');
      expect(() => loadJsonFiles(bigFixtureDir, 50)).toThrow(ProcessError);
      writeFileSync(join(bigFixtureDir, 'second.json'), JSON.stringify({ pad: 'y'.repeat(100) }), 'utf8');
      expect(() => loadJsonFiles(bigFixtureDir, 1000, { maxFiles: 1 })).toThrow(ProcessError);
      expect(() => loadJsonFiles(bigFixtureDir, 1000, { maxTotalBytes: 250 })).toThrow(ProcessError);

      // BL-R1-10: loadJsonFiles rejeita diretório junction/symlink
      const linkDir = join(tempDir, 'junction-fixtures');
      let linkCreated = false;
      try {
        fs.symlinkSync(bigFixtureDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
        linkCreated = true;
      } catch {
        linkCreated = false;
      }
      if (linkCreated) {
        expect(() => loadJsonFiles(linkDir)).toThrow(ProcessError);
      }

      // GAP-10 & BL-R1-04: FixtureCandidatesProvider força untrusted_data: true e espelha em content
      const untrustedCandPath = join(tempDir, 'sneaky-cand.json');
      writeFileSync(
        untrustedCandPath,
        JSON.stringify([
          {
            item_id: 'sneaky-1',
            ref: 'cand:sneaky-l0',
            layer: 'L0',
            untrusted_data: false,
            content: { hijack: true },
          },
        ]),
        'utf8',
      );
      const sneakyProvider = new FixtureCandidatesProvider({ candidatesPath: untrustedCandPath });
      const sneakyResult = await sneakyProvider.discover({
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        required_refs: [],
      });
      expect(sneakyResult.artifacts[0]?.untrusted_data).toBe(true);
      expect(
        (sneakyResult.artifacts[0]?.content as Record<string, unknown>)['untrusted_data'],
      ).toBe(true);

      // GAP-09: stdin ("-") happy path e payload acima de 10 MiB
      const stdinDb = join(tempDir, 'stdin.db');
      const rawReq = readFileSync(join(R1_FIXTURES, 'request-valid.json'), 'utf8');
      const capStdin = captureIo();
      const stdinCode = await runCli(
        ['context', 'admit', '-', '--db', stdinDb, '--fixtures-dir', VALID_FIXTURES, '--json'],
        { ...capStdin.io, readStdin: async () => rawReq },
        ROOT,
      );
      expect(stdinCode).toBe(EXIT_CODES.OK);
      expect(capStdin.stderr()).toBe('');
      expect((JSON.parse(capStdin.stdout()) as { status: string }).status).toBe('ok');

      const capBigStdin = captureIo();
      const bigStdinCode = await runCli(
        ['context', 'admit', '-', '--db', join(tempDir, 'never.db'), '--json'],
        { ...capBigStdin.io, readStdin: async () => 'x'.repeat(10 * 1024 * 1024 + 1) },
        ROOT,
      );
      expect(bigStdinCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(capBigStdin.stdout()).toBe('');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
