import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { TelemetryNdjsonSink } from '../../src/adapters/telemetry/telemetry-ndjson.js';
import { createCheckpoint } from '../../src/application/checkpoint.js';
import { restoreSession } from '../../src/application/restore.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();

const VALID_PROVIDERS_DIR = resolve(ROOT, 'tests/fixtures/contracts/valid');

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

function loadValidAuth() {
  return JSON.parse(
    readFileSync(
      resolve(ROOT, 'tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json'),
      'utf8',
    ),
  ) as Record<string, unknown>;
}

describe('R4 session continuity CLI E2E (AT-401..AT-406, AT-412, BL-R2-05, BL-R2-07, BL-R2-09)', () => {
  it('AT-401 & AT-406 & BL-R2-05: admit persists window_states, checkpoint & restore round-trip with 0 replayed side effects', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-sess-e2e-'));
    const dbPath = join(tempDir, 'sess.db');
    const telemetryPath = join(tempDir, 'events.ndjson');
    const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const nowIso = '2026-12-23T12:00:00.000Z';

    try {
      const admitCap = captureIo();
      expect(
        await runCli(
          ['context', 'admit', reqPath, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admitCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      expect(admitCap.stderr()).toBe('');

      // BL-R2-05: window_states persisted by commitAdmission
      const store = new SqliteStoreAdapter(dbPath);
      const ws = store.getWindowState?.('sess-r1-01');
      store.close();
      expect(ws).toBeDefined();
      expect(ws?.lacuna_ratio).toBe(0.3);

      const auth = loadValidAuth();
      const cpPayloadPath = join(tempDir, 'cp.json');
      writeFileSync(
        cpPayloadPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 1,
          authorization: auth,
          completed_side_effect_ids: ['fx-002', 'fx-001', 'fx-001'],
        }),
        'utf8',
      );

      const cpCap = captureIo();
      const cpCode = await runCli(
        ['session', 'checkpoint', cpPayloadPath, '--db', dbPath, '--now', nowIso, '--telemetry-path', telemetryPath, '--json'],
        cpCap.io,
        ROOT,
      );
      expect(cpCode).toBe(EXIT_CODES.OK);
      expect(cpCap.stderr()).toBe('');
      const cp = JSON.parse(cpCap.stdout()) as Record<string, unknown>;
      expect(cp['schema']).toBe('aether.CheckpointResult/v1');
      expect(cp['revision']).toBe(1);
      expect(cp['completed_side_effect_ids']).toEqual(['fx-001', 'fx-002']);
      expect(cp['compaction_mode']).toBe('D3');

      const rsPayloadPath = join(tempDir, 'rs.json');
      writeFileSync(
        rsPayloadPath,
        JSON.stringify({
          checkpoint_id: cp['checkpoint_id'],
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 1,
          authorization: auth,
          allow_side_effects: false,
        }),
        'utf8',
      );

      // Restore twice -> zero side effects replayed, idempotent telemetry
      for (let i = 0; i < 2; i += 1) {
        const rsCap = captureIo();
        const rsCode = await runCli(
          ['session', 'restore', rsPayloadPath, '--db', dbPath, '--now', nowIso, '--telemetry-path', telemetryPath, '--json'],
          rsCap.io,
          ROOT,
        );
        expect(rsCode).toBe(EXIT_CODES.OK);
        expect(rsCap.stderr()).toBe('');
        const rs = JSON.parse(rsCap.stdout()) as Record<string, unknown>;
        expect(rs['schema']).toBe('aether.RestoreResult/v1');
        expect(rs['status']).toBe('restored');
        expect(rs['authorization_status']).toBe('active');
        expect(rs['cache_prefix_intact']).toBe(true);
        expect(rs['side_effects_replayed']).toBe(0);
        expect(rs['skipped_side_effect_ids']).toEqual(['fx-001', 'fx-002']);
      }

      const lines = readFileSync(telemetryPath, 'utf8').trimEnd().split('\n');
      expect(lines).toHaveLength(2); // 1 checkpoint + 1 deduped restore event
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-403 & AT-405 & BL-R2-09: blocks expired auth (exit 3), unifies cross-scope exit 6 without leaking', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-sess-scope-'));
    const dbPath = join(tempDir, 'sess.db');
    const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const auth = loadValidAuth();

    try {
      const admitCap = captureIo();
      expect(
        await runCli(
          ['context', 'admit', reqPath, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admitCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);

      const cpPayloadPath = join(tempDir, 'cp.json');
      writeFileSync(
        cpPayloadPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 1,
          authorization: auth,
        }),
        'utf8',
      );
      const cpCap = captureIo();
      expect(
        await runCli(['session', 'checkpoint', cpPayloadPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--json'], cpCap.io, ROOT),
      ).toBe(EXIT_CODES.OK);
      const cp = JSON.parse(cpCap.stdout()) as Record<string, unknown>;

      // Expired at exact boundary 2026-12-23T14:00:00.000Z
      const rsPayloadPath = join(tempDir, 'rs.json');
      writeFileSync(
        rsPayloadPath,
        JSON.stringify({
          checkpoint_id: cp['checkpoint_id'],
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          authorization: auth,
        }),
        'utf8',
      );
      const expCap = captureIo();
      const expCode = await runCli(
        ['session', 'restore', rsPayloadPath, '--db', dbPath, '--now', '2026-12-23T14:00:00.000Z', '--json'],
        expCap.io,
        ROOT,
      );
      expect(expCode).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(expCap.stderr()).toBe('');
      expect((JSON.parse(expCap.stdout()) as { reason: string }).reason).toBe('authorization_expired');

      // BL-R2-09: cross-scope lookup exit 6 on window inspect, session checkpoint, and session restore
      const winMissingCap = captureIo();
      expect(
        await runCli(['window', 'inspect', '--session', 'no-such', '--workspace', 'ws-01', '--project', 'proj-a', '--db', dbPath, '--json'], winMissingCap.io, ROOT),
      ).toBe(EXIT_CODES.OPERATIONAL_FAILURE);

      const winCrossCap = captureIo();
      expect(
        await runCli(['window', 'inspect', '--session', 'sess-r1-01', '--workspace', 'ws-01', '--project', 'proj-b', '--db', dbPath, '--json'], winCrossCap.io, ROOT),
      ).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
      expect(JSON.parse(winCrossCap.stderr()).message).toBe(JSON.parse(winMissingCap.stderr()).message);

      const rsCrossPath = join(tempDir, 'rs-cross.json');
      writeFileSync(
        rsCrossPath,
        JSON.stringify({
          checkpoint_id: cp['checkpoint_id'],
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'reviewer' },
          authorization: auth,
        }),
        'utf8',
      );
      const rsCrossCap = captureIo();
      expect(
        await runCli(['session', 'restore', rsCrossPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--json'], rsCrossCap.io, ROOT),
      ).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
      expect(rsCrossCap.stdout()).toBe('');

      // Reject tampered checkpoint_digest with exit 3
      const db = new DatabaseSync(dbPath);
      db.prepare('UPDATE checkpoints SET checkpoint_digest = ? WHERE checkpoint_id = ?').run(
        'sha256:' + '0'.repeat(64),
        String(cp['checkpoint_id']),
      );
      db.close();

      const tamperedCap = captureIo();
      expect(
        await runCli(['session', 'restore', rsPayloadPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--json'], tamperedCap.io, ROOT),
      ).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect((JSON.parse(tamperedCap.stdout()) as { reason: string }).reason).toBe(
        'checkpoint_digest_corrupted',
      );
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-412: rejects TaskAuthorization/v2 with exit 2 and surfaces active_r4 in describe/help', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-sess-v2-'));
    const badPayloadPath = join(tempDir, 'bad-auth.json');
    try {
      const auth = loadValidAuth();
      writeFileSync(
        badPayloadPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 1,
          authorization: { ...auth, schema: 'themis.TaskAuthorization/v2' },
        }),
        'utf8',
      );

      const cap = captureIo();
      expect(await runCli(['session', 'checkpoint', badPayloadPath, '--json'], cap.io, ROOT)).toBe(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      );
      expect(cap.stdout()).toBe('');
      expect(JSON.parse(cap.stderr()).exit_code).toBe(2);

      const descCap = captureIo();
      expect(await runCli(['describe', '--json'], descCap.io, ROOT)).toBe(EXIT_CODES.OK);
      const desc = JSON.parse(descCap.stdout()) as {
        commands: {
          active_r3?: { id: string }[];
          active_r4?: unknown[];
          planned: { id: string }[];
        };
      };
      expect(Array.isArray(desc.commands.active_r4)).toBe(true);
      expect(desc.commands.active_r4?.length).toBe(2);
      expect(desc.commands.active_r3?.map((c) => c.id)).toContain('ctx read');
      expect(desc.commands.planned.some((p) => p.id === 'ctx read')).toBe(false);

      // Help topics for R4 commands
      for (const argv of [
        ['session', '--help'],
        ['session', 'checkpoint', '--help'],
        ['session', 'restore', '--help'],
        ['benchmark', '--help'],
        ['benchmark', 'run', '--help'],
      ] as const) {
        const hCap = captureIo();
        expect(await runCli(argv, hCap.io, ROOT)).toBe(EXIT_CODES.OK);
        expect(hCap.stderr()).toBe('');
        expect(hCap.stdout()).toContain('Uso:');
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('BL-R2-07: context admit and contracts validate reject symlink inputs when OS allows symlink creation', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-symlink-r4-'));
    const target = resolve(ROOT, 'tests/fixtures/contracts/valid/aether.context-request.v1.valid.json');
    const linkPath = join(tempDir, 'link.json');
    let created = false;
    try {
      symlinkSync(target, linkPath, 'file');
      created = true;
    } catch {
      // Windows sem Developer Mode / privilégio de symlink — verifica paridade via código-fonte.
    }

    try {
      if (created) {
        const c1 = captureIo();
        expect(
          await runCli(['contracts', 'validate', linkPath, '--schema', 'aether.ContextRequest/v1', '--json'], c1.io, ROOT),
        ).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

        const c2 = captureIo();
        expect(await runCli(['context', 'admit', linkPath, '--json'], c2.io, ROOT)).toBe(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        );
      } else {
        const caSrc = readFileSync(resolve(ROOT, 'src/cli/commands/context-admit.ts'), 'utf8');
        const cvSrc = readFileSync(resolve(ROOT, 'src/cli/commands/contracts-validate.ts'), 'utf8');
        const sharedSrc = readFileSync(resolve(ROOT, 'src/cli/shared.ts'), 'utf8');
        expect(caSrc).toContain('parseJsonFileOrStdin');
        expect(cvSrc).toContain('readRegularJsonFileSync');
        expect(sharedSrc).toContain('lstatSync');
        expect(sharedSrc).toContain('isSymbolicLink()');
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('P4-1: createCheckpoint and restoreSession use explicit availableB for MetricEvent lacuna_tokens and reject invalid availableB (exit 2)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-sess-availb-'));
    const dbPath = join(tempDir, 'sess.db');
    const telemetryPath = join(tempDir, 'events.ndjson');
    const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const nowIso = '2026-12-23T12:00:00.000Z';
    const scope = { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' };
    const auth = loadValidAuth();
    const explicitAvailableB = 8192;

    try {
      const admitCap = captureIo();
      expect(
        await runCli(
          ['context', 'admit', reqPath, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admitCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);

      const registry = loadSchemaRegistry(ROOT);
      const validator = new ContractValidator(registry, { eagerCompile: false });
      const store = new SqliteStoreAdapter(dbPath, { lazy: false });
      const telemetrySink = new TelemetryNdjsonSink({
        filePath: telemetryPath,
        store,
        validator,
      });
      const mutex = new SessionMutex();

      try {
        await expect(
          createCheckpoint({
            sessionId: 'sess-r1-01',
            scope,
            expectedRevision: 1,
            authorization: auth,
            availableB: -1,
            nowIso,
            validator,
            store,
            mutex,
          }),
        ).rejects.toMatchObject({
          exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        } satisfies Partial<ProcessError>);

        const cp = await createCheckpoint({
          checkpointId: 'cp-availb-01',
          sessionId: 'sess-r1-01',
          scope,
          expectedRevision: 1,
          authorization: auth,
          availableB: explicitAvailableB,
          nowIso,
          validator,
          store,
          mutex,
          telemetrySink,
        });

        await expect(
          restoreSession({
            checkpointId: cp.checkpoint_id,
            scope,
            authorization: auth,
            availableB: 10.5,
            nowIso,
            validator,
            store,
            mutex,
          }),
        ).rejects.toMatchObject({
          exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        } satisfies Partial<ProcessError>);

        await restoreSession({
          checkpointId: cp.checkpoint_id,
          scope,
          authorization: auth,
          expectedRevision: 1,
          availableB: explicitAvailableB,
          nowIso,
          validator,
          store,
          mutex,
          telemetrySink,
        });
      } finally {
        store.close();
      }

      const events = readFileSync(telemetryPath, 'utf8')
        .trimEnd()
        .split('\n')
        .map((line) => JSON.parse(line) as { active_tokens: number; lacuna_tokens: number });
      expect(events).toHaveLength(2);
      for (const evt of events) {
        expect(evt.lacuna_tokens).toBe(Math.max(0, explicitAvailableB - evt.active_tokens));
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
