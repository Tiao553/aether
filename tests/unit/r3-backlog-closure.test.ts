import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AtomicBlobStore } from '../../src/adapters/blob/atomic-blob-store.js';
import { FixtureCandidatesProvider } from '../../src/adapters/fixture-providers/fixture-providers.js';
import {
  HEADER_META_RE,
  PY_PASSED_RE,
} from '../../src/adapters/output-filter/metadata-extractor.js';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { TelemetryNdjsonSink } from '../../src/adapters/telemetry/telemetry-ndjson.js';
import { seedSeenTelemetryEvents } from '../../src/cli/commands/benchmark.js';
import { runOutputRestore } from '../../src/cli/commands/output.js';
import { runCli } from '../../src/cli/index.js';
import { assertSafeOutputPath, writeFileAtomicSync } from '../../src/cli/shared.js';
import { EXIT_CODES, ProcessError, redactMessage } from '../../src/contracts/exit-codes.js';
import { assertNoSymlinkAncestors } from '../../src/contracts/path-safety.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import { inspectWindow, maintainWindow } from '../../src/application/window-control.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { createOutputFilter } from '../../src/adapters/output-filter/registry.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import type { StoredArtifact } from '../../src/ports/sqlite-store.js';
import { createInitialTcpWindowState } from '../../src/domain/tcp-aimd-window.js';

const ROOT = resolvePackageRoot();

function captureIo() {
  let out = '';
  let err = '';
  return {
    stdout: () => out,
    stderr: () => err,
    io: {
      writeStdout: (chunk: string) => {
        out += chunk;
      },
      writeStderr: (chunk: string) => {
        err += chunk;
      },
    },
  };
}

function listTsFilesRecursive(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...listTsFilesRecursive(full));
    } else if (entry.isFile() && entry.name.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

function makeArtifact(blob: { sha256: string; byte_size: number; artifact_uri: string; blob_rel_path: string }, id: string): StoredArtifact {
  return {
    artifact_id: id,
    workspace_id: 'ws-01',
    project_id: 'proj-a',
    session_id: 'sess-gc-1',
    sha256: blob.sha256,
    byte_size: blob.byte_size,
    raw_tokens: 10,
    filtered_tokens: 5,
    filter_engine: 'snip',
    transform_lineage: 'D3_TCP_MICRO_FOLD',
    cwd: 'C:/repo',
    command: 'echo ok',
    exit_code: 0,
    restore_uri: blob.artifact_uri,
    blob_rel_path: blob.blob_rel_path,
    paths_text: 'src/app.ts',
    diagnostics_text: 'ok',
    summary_text: 'ok',
    created_at: '2026-12-23T12:00:00.000Z',
  };
}

describe('R3 Chunk 3 — Closure of All 18 Residual Backlog Items (AT-317..AT-320)', () => {
  it('AT-317 (BL-R2-11, BL-R2-12, BL-R2-14, BL-R2-15): output gc mark-and-sweep, maxBytes cap, lazy BlobStore, shared regexes', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r3-at317-'));
    const dbPath = join(tempDir, 'gc.db');
    const blobDir = join(tempDir, 'blobs');
    const store = new SqliteStoreAdapter(dbPath);
    const blobStore = new AtomicBlobStore({ rootDir: blobDir, maxBytes: 1024 });

    try {
      // BL-R2-12: reject payload exceeding maxBytes with exit 2 before disk write
      let maxErr: ProcessError | undefined;
      try {
        blobStore.put(Buffer.alloc(2048, 0x41));
      } catch (err: unknown) {
        maxErr = err as ProcessError;
      }
      expect(maxErr).toBeInstanceOf(ProcessError);
      expect(maxErr?.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

      // BL-R2-11: active blob referenced in SQLite + orphan blob + stale orphan .tmp
      const active = blobStore.put(Buffer.from('active-referenced-blob', 'utf8'));
      const orphan = blobStore.put(Buffer.from('orphan-unreferenced-blob', 'utf8'));
      store.upsertArtifact(makeArtifact(active, 'art-active-1'));

      const staleTmpPath = join(blobDir, 'tmp', 'orphan-stale.tmp');
      mkdirSync(join(blobDir, 'tmp'), { recursive: true });
      writeFileSync(staleTmpPath, 'stale', 'utf8');
      const oldTime = new Date(Date.now() - 120_000);
      utimesSync(staleTmpPath, oldTime, oldTime);

      // Close before invoking CLI so WAL flushes cleanly
      store.close();

      // Dry run preserves both blobs and .tmp
      const dryCap = captureIo();
      expect(
        await runCli(
          ['output', 'gc', '--dry-run', '--max-temp-age-ms', '60000', '--db', dbPath, '--blob-dir', blobDir, '--json'],
          dryCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      expect(dryCap.stderr()).toBe('');
      const dryReport = JSON.parse(dryCap.stdout()) as Record<string, unknown>;
      expect(dryReport['schema']).toBe('aether.OutputGcResult/v1');
      expect(dryReport['dry_run']).toBe(true);
      expect(dryReport['preserved_blob_count']).toBe(1);
      expect(dryReport['orphan_blobs_found']).toBe(1);
      expect(dryReport['orphan_blobs_deleted']).toBe(0);
      expect(dryReport['orphan_temps_found']).toBe(1);
      expect(dryReport['orphan_temps_deleted']).toBe(0);
      expect(existsSync(join(blobDir, orphan.blob_rel_path))).toBe(true);
      expect(existsSync(staleTmpPath)).toBe(true);

      // Real sweep removes orphan blob & stale .tmp, keeps active blob intact
      const gcCap = captureIo();
      expect(
        await runCli(
          ['output', 'gc', '--max-temp-age-ms', '60000', '--db', dbPath, '--blob-dir', blobDir, '--json'],
          gcCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      expect(gcCap.stderr()).toBe('');
      const gcReport = JSON.parse(gcCap.stdout()) as Record<string, unknown>;
      expect(gcReport['preserved_blob_count']).toBe(1);
      expect(gcReport['orphan_blobs_deleted']).toBe(1);
      expect(gcReport['orphan_temps_deleted']).toBe(1);
      expect(existsSync(join(blobDir, active.blob_rel_path))).toBe(true);
      expect(existsSync(join(blobDir, orphan.blob_rel_path))).toBe(false);
      expect(existsSync(staleTmpPath)).toBe(false);

      // BL-R2-14: output restore --query works even when --blob-dir points to a UNC path (BlobStore never instantiated!)
      const queryRes = runOutputRestore({
        query: 'ok',
        workspace: 'ws-01',
        project: 'proj-a',
        dbPath,
        blobDir: '\\\\server\\share\\never-touched',
      });
      expect(queryRes.schema).toBe('aether.OutputRestoreResult/v1');

      // BL-R2-15: shared regexes exported cleanly from metadata-extractor.ts
      expect(PY_PASSED_RE.test('tests/test_a.py::test_ok PASSED')).toBe(true);
      expect(HEADER_META_RE.test('exit_code: 0')).toBe(true);
    } finally {
      try {
        store.close();
      } catch {
        // already closed
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-317 (BL-R2-06) & AT-318 (BL-R4-09): blocks symlink/junction ancestors in FixtureCandidatesProvider and assertNoSymlinkAncestors', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r3-symlink-'));
    const realTargetDir = join(tempDir, 'real-dir');
    const linkDir = join(tempDir, 'link-dir');
    mkdirSync(realTargetDir, { recursive: true });
    writeFileSync(join(realTargetDir, 'candidates.json'), '[]', 'utf8');

    try {
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      symlinkSync(realTargetDir, linkDir, linkType);

      // BL-R4-09: ancestral symlink check catches link-dir before mkdirSync runs
      let ancErr: ProcessError | undefined;
      try {
        assertNoSymlinkAncestors(join(linkDir, 'nested', 'new-file.json'), 'test-target');
      } catch (err: unknown) {
        ancErr = err as ProcessError;
      }
      expect(ancErr).toBeInstanceOf(ProcessError);
      expect(ancErr?.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

      // BL-R2-06: FixtureCandidatesProvider rejects ancestral symlink/junction
      const provider = new FixtureCandidatesProvider({
        candidatesPath: join(linkDir, 'candidates.json'),
      });
      let provErr: ProcessError | undefined;
      try {
        await provider.discover({
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          required_refs: [],
        });
      } catch (err: unknown) {
        provErr = err as ProcessError;
      }
      expect(provErr).toBeInstanceOf(ProcessError);
      expect(provErr?.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('DEL-R3-01: rejects dangling symlink/junction ancestors and leaves in path-safety, assertSafeOutputPath, and TelemetryNdjsonSink.emit()', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r3-dangling-'));
    const dbPath = join(tempDir, 'dangling.db');
    const store = new SqliteStoreAdapter(dbPath);
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const missingDir = join(tempDir, 'missing-dir-target');
    const danglingJunction = join(tempDir, 'dangling-junction');
    const missingFile = join(tempDir, 'missing-file-target.ndjson');
    const danglingFileLink = join(tempDir, 'dangling-leaf.ndjson');

    const metricEvent = {
      schema: 'aether.MetricEvent/v1' as const,
      event_id: 'ev-dangling-1',
      session_id: 'sess-dangling',
      timestamp: '2026-12-23T12:00:00.000Z',
      active_tokens: 10,
      lacuna_tokens: 5,
      cache_read: 'UNKNOWN' as const,
      cache_write: 'UNKNOWN' as const,
      latency_ms: 1,
      scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
    };

    const expectExit2 = (fn: () => unknown): void => {
      let caught: unknown;
      try {
        fn();
      } catch (err: unknown) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ProcessError);
      expect((caught as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect((caught as ProcessError).code).toBe('INVALID_SCHEMA_OR_ARGS');
    };

    try {
      const dirLinkType = process.platform === 'win32' ? 'junction' : 'dir';
      symlinkSync(missingDir, danglingJunction, dirLinkType);

      // Dangling ancestor junction must be rejected before I/O / mkdirSync
      const nestedUnderDangling = join(danglingJunction, 'nested', 'metrics.ndjson');
      expectExit2(() => assertNoSymlinkAncestors(nestedUnderDangling, 'dangling-anc'));
      expectExit2(() => assertSafeOutputPath(nestedUnderDangling, '--output'));
      expectExit2(() =>
        new TelemetryNdjsonSink({
          filePath: nestedUnderDangling,
          store,
          validator,
        }).emit(metricEvent),
      );
      expect(existsSync(missingDir)).toBe(false);

      // Dangling leaf junction must also be rejected
      expectExit2(() => assertNoSymlinkAncestors(danglingJunction, 'dangling-leaf-dir'));
      expectExit2(() => assertSafeOutputPath(danglingJunction, '--output'));
      expectExit2(() =>
        new TelemetryNdjsonSink({
          filePath: danglingJunction,
          store,
          validator,
        }).emit(metricEvent),
      );
      expect(existsSync(missingDir)).toBe(false);

      // Dangling leaf file symlink (skip cleanly ONLY if OS denies file symlink creation with EPERM/EACCES)
      let fileLinkCreated = false;
      try {
        symlinkSync(missingFile, danglingFileLink, 'file');
        fileLinkCreated = true;
      } catch (err: unknown) {
        const code = (err as NodeJS.ErrnoException | undefined)?.code;
        if (code !== 'EPERM' && code !== 'EACCES') {
          throw err;
        }
      }
      if (fileLinkCreated) {
        expectExit2(() => assertNoSymlinkAncestors(danglingFileLink, 'dangling-leaf-file'));
        expectExit2(() => assertSafeOutputPath(danglingFileLink, '--output'));
        expectExit2(() =>
          new TelemetryNdjsonSink({
            filePath: danglingFileLink,
            store,
            validator,
          }).emit(metricEvent),
        );
        expect(existsSync(missingFile)).toBe(false);
      }

      // DEL-R3-06: output restore --limit rejects trailing junk like "10abc" via parseIntFlag
      expectExit2(() =>
        runOutputRestore({
          query: 'ok',
          workspace: 'ws-01',
          project: 'proj-a',
          limit: '10abc',
          dbPath,
        }),
      );
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-318 (BL-R4-05, BL-R4-06, BL-R4-10, BL-R4-14): atomic write, isExactScopeEqual role isolation, prefixed redaction, streaming seed', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r3-at318-'));
    const dbPath = join(tempDir, 'at318.db');
    const store = new SqliteStoreAdapter(dbPath);
    try {
      // BL-R4-05: atomic output write produces exact bytes with zero stray temp files
      const outPath = join(tempDir, 'report.json');
      writeFileAtomicSync(outPath, '{"ok":true}\n', { label: '--output' });
      expect(readFileSync(outPath, 'utf8')).toBe('{"ok":true}\n');
      expect(readdirSync(tempDir).filter((f) => f.endsWith('.tmp'))).toHaveLength(0);

      // BL-R4-06: window inspect & maintain enforce exact role match (isExactScopeEqual)
      const profile = { id: 'claude-sonnet-4', input_limit: 200000, output_reserve: 8192, lacuna_ratio: 0.3 };
      const tcp = createInitialTcpWindowState(profile);
      store.commitAdmission({
        session_id: 'sess-role-1',
        request_id: 'req-role-1',
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        expectedRevision: 0,
        newItems: [],
        prefixDigest: 'sha256:' + 'a'.repeat(64),
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-role-1',
          status: 'ok',
          revision: 1,
          window_state: 'FLOW_NORMAL',
          budget: {
            available_b: 191808,
            used_tokens: 0,
            lacuna_free_tokens: 191808,
            cache_prefix_intact: true,
          },
          admitted_items: [],
          omissions: [],
        },
        storedWindowState: {
          session_id: 'sess-role-1',
          cwnd_l3: tcp.cwnd_l3,
          ssthresh_l3: tcp.ssthresh_l3,
          stable_turns_under_exit: 0,
          last_used_tokens: 0,
          lacuna_ratio: 0.3,
          checkpoint_renew_required: false,
          compaction_mode: 'D3',
          compaction_reason: null,
          available_b: 191808,
        },
        nowIso: '2026-12-23T12:00:00.000Z',
      });

      expect(() =>
        inspectWindow({
          sessionId: 'sess-role-1',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'reviewer' },
          modelProfile: profile,
          store,
        }),
      ).toThrow(ProcessError);

      await expect(
        maintainWindow({
          sessionId: 'sess-role-1',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'reviewer' },
          modelProfile: profile,
          expectedRevision: 1,
          outputFilter: createOutputFilter('snip'),
          safeBoundary: true,
          store,
          blobStore: new AtomicBlobStore({ rootDir: join(tempDir, 'blobs') }),
          tokenCounter: new CalibratedLexicalTokenCounter(),
          mutex: new SessionMutex(),
        }),
      ).rejects.toThrow(ProcessError);

      // BL-R4-10: prefixed secrets redacted without false positives on *tokens metrics
      const fakeVals = {
        cs: ['cs', 'val', '111'].join(''),
        dp: ['dp', 'val', '222'].join(''),
        as: ['as', 'val', '333'].join(''),
        sa: ['sa', 'val', '444'].join(''),
        oa: ['oa', 'val', '555'].join(''),
        pk: ['pk', 'val', '666'].join(''),
      };
      const sample = [
        `client_secret=${fakeVals.cs}`,
        `db_password=${fakeVals.dp}`,
        `aws_secret_access_key=${fakeVals.as}`,
        `service_api_key=${fakeVals.sa}`,
        `oauth_access_token=${fakeVals.oa}`,
        `private_key=${fakeVals.pk}`,
        'active_tokens=1234',
        'max_tokens=4096',
        'token_count=99',
      ].join(' ');
      const redacted = redactMessage(sample);
      for (const val of Object.values(fakeVals)) {
        expect(redacted).not.toContain(val);
      }
      expect(redacted).toContain('active_tokens=1234');
      expect(redacted).toContain('max_tokens=4096');
      expect(redacted).toContain('token_count=99');

      // BL-R4-14: streaming batched seedSeenTelemetryEvents handles malformed lines silently
      const ndjsonPath = join(tempDir, 'seed.ndjson');
      const lines: string[] = ['not-json', '{"missing_id":true}'];
      for (let i = 0; i < 6; i += 1) {
        lines.push(
          JSON.stringify({
            event_id: `ev-seed-${i}`,
            session_id: 'sess-seed',
            timestamp: '2026-12-23T12:00:00.000Z',
            scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          }),
        );
      }
      writeFileSync(ndjsonPath, `${lines.join('\n')}\n`, 'utf8');
      const seedRes = await seedSeenTelemetryEvents(ndjsonPath, store, '2026-12-23T12:00:00.000Z', {
        batchSize: 2,
      });
      expect(seedRes.eventsInserted).toBe(6);
      expect(seedRes.batchCount).toBe(3);
      expect(seedRes.warnings.map((w) => w.reason)).toEqual(['malformed_json', 'missing_event_id']);
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-319 (BL-R4-11, BL-R4-13): ci.yml deduplicated, cross-scope admit exit 6, replay --now T1 emits 0 duplicate telemetry', async () => {
    const ciYml = readFileSync(join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
    expect(ciYml).not.toContain('npm run verify:r4');

    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r3-at319-'));
    const dbPath = join(tempDir, 'scope.db');
    const telemetryPath = join(tempDir, 'metrics.ndjson');
    const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const providersDir = resolve(ROOT, 'tests/fixtures/contracts/valid');

    try {
      // BL-R4-11: cross-scope context admit returns non-leaking exit 6
      const okCap = captureIo();
      expect(
        await runCli(
          ['context', 'admit', reqPath, '--providers-dir', providersDir, '--db', dbPath, '--json'],
          okCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);

      const baseReq = JSON.parse(readFileSync(reqPath, 'utf8')) as Record<string, unknown>;
      const crossReqPath = join(tempDir, 'cross-req.json');
      writeFileSync(
        crossReqPath,
        JSON.stringify({
          ...baseReq,
          request_id: 'req-cross-scope',
          expected_revision: 1,
          scope: { workspace_id: 'ws-99', project_id: 'proj-z', role: 'builder' },
        }),
        'utf8',
      );
      const crossCap = captureIo();
      const crossCode = await runCli(
        ['context', 'admit', crossReqPath, '--providers-dir', providersDir, '--db', dbPath, '--json'],
        crossCap.io,
        ROOT,
      );
      expect(crossCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
      expect(crossCap.stdout()).toBe('');
      expect(crossCap.stderr()).not.toContain('ws-01');
      expect(crossCap.stderr()).not.toContain('proj-a');

      // BL-R4-13: 2nd benchmark replay with identical --now T1 reports telemetry_events_emitted === 0
      const nowT1 = '2026-12-23T12:00:00.000Z';
      const bench1Cap = captureIo();
      expect(
        await runCli(
          ['benchmark', 'run', '--now', nowT1, '--telemetry-path', telemetryPath, '--json'],
          bench1Cap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      const bench1 = JSON.parse(bench1Cap.stdout()) as { telemetry_events_emitted: number };
      expect(bench1.telemetry_events_emitted).toBeGreaterThan(0);

      const bench2Cap = captureIo();
      expect(
        await runCli(
          ['benchmark', 'run', '--now', nowT1, '--telemetry-path', telemetryPath, '--json'],
          bench2Cap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      expect(bench2Cap.stderr()).toBe('');
      const bench2 = JSON.parse(bench2Cap.stdout()) as { telemetry_events_emitted: number };
      expect(bench2.telemetry_events_emitted).toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-311 (BL-R41-01): UNC path parity on window --profile and contracts validate', async () => {
    const uncProfile = '\\\\server\\share\\profile.json';
    const winCap = captureIo();
    expect(
      await runCli(
        ['window', 'inspect', '--session', 'sess-unc', '--profile', uncProfile, '--json'],
        winCap.io,
        ROOT,
      ),
    ).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(winCap.stdout()).toBe('');
    expect(winCap.stderr()).toContain('UNC');

    const uncContract = '\\\\server\\share\\payload.json';
    const contractCap = captureIo();
    expect(
      await runCli(
        ['contracts', 'validate', uncContract, '--schema', 'r05.Envelope/v1', '--json'],
        contractCap.io,
        ROOT,
      ),
    ).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(contractCap.stdout()).toBe('');
    expect(contractCap.stderr()).toContain('UNC');
  });

  it('AT-320: static invariants — 0 ProcessError in ports, 0 fs/path in benchmark.ts, hexagonal, V9, Node 24 LTS', () => {
    const portFiles = listTsFilesRecursive(join(ROOT, 'src', 'ports'));
    for (const file of portFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `ProcessError leaked into ${file}`).not.toContain('ProcessError');
    }

    const benchmarkContent = readFileSync(join(ROOT, 'src', 'application', 'benchmark.ts'), 'utf8');
    expect(benchmarkContent).not.toMatch(/from\s+['"]node:(?:fs|path)['"]/);

    const appAndDomain = [
      ...listTsFilesRecursive(join(ROOT, 'src', 'application')),
      ...listTsFilesRecursive(join(ROOT, 'src', 'domain')),
    ];
    for (const file of appAndDomain) {
      const content = readFileSync(file, 'utf8');
      expect(content, `adapter import in ${file}`).not.toMatch(/\.\.\/adapters\//);
      expect(content, `node:sqlite import in ${file}`).not.toContain('node:sqlite');
    }

    const allSrc = listTsFilesRecursive(join(ROOT, 'src'));
    for (const file of allSrc) {
      const content = readFileSync(file, 'utf8');
      expect(content, `stmt.close() in ${file}`).not.toContain('stmt.close(');
      // Verify O_NOFOLLOW is never relied upon unguarded on Windows 11 (only conditional typeof check allowed)
      const oNoFollowLines = content
        .split('\n')
        .filter((line) => line.includes('O_NOFOLLOW') && !line.trimStart().startsWith('//'));
      for (const line of oNoFollowLines) {
        expect(line, `Unguarded O_NOFOLLOW in ${file}`).toContain(
          "typeof fsConstants.O_NOFOLLOW === 'number'",
        );
      }
      expect(content, `localeCompare call in ${file}`).not.toMatch(/\.localeCompare\s*\(/);
      expect(content, `Gate V9 sibling import in ${file}`).not.toMatch(
        /from\s+['"][^'"]*(?:\/|\b)(?:atlas|themis|metis|logos)(?:\/|['"])/,
      );
    }
  });
});
