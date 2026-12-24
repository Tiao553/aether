import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { TelemetryNdjsonSink } from '../../src/adapters/telemetry/telemetry-ndjson.js';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES, redactMessage } from '../../src/contracts/exit-codes.js';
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

describe('R4 Mandatory Negative Tests (#1..#4)', () => {
  it('#1 (AT-402): revoked TaskAuthorization/v3 with warm cache blocks restore before side effects', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-neg1-'));
    const dbPath = join(tempDir, 'neg1.db');
    const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const trace = JSON.parse(
      readFileSync(resolve(ROOT, 'tests/fixtures/sessions/session-revocation-02.json'), 'utf8'),
    ) as {
      scope: { workspace_id: string; project_id: string; role: string };
      events: { task_revision_digest?: string }[];
    };
    const baseAuth = JSON.parse(
      readFileSync(
        resolve(ROOT, 'tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;

    try {
      const admitCap = captureIo();
      expect(
        await runCli(
          ['context', 'admit', reqPath, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admitCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);

      const cpPath = join(tempDir, 'cp.json');
      writeFileSync(
        cpPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: trace.scope,
          expected_revision: 1,
          authorization: {
            ...baseAuth,
            status: 'active',
            task_revision_digest: trace.events[0]?.task_revision_digest,
          },
          completed_side_effect_ids: ['fx-hot-cache-01'],
        }),
        'utf8',
      );
      const cpCap = captureIo();
      expect(
        await runCli(['session', 'checkpoint', cpPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--json'], cpCap.io, ROOT),
      ).toBe(EXIT_CODES.OK);
      const cp = JSON.parse(cpCap.stdout()) as { checkpoint_id: string };

      const rsPath = join(tempDir, 'rs-revoked.json');
      writeFileSync(
        rsPath,
        JSON.stringify({
          checkpoint_id: cp.checkpoint_id,
          scope: trace.scope,
          authorization: {
            ...baseAuth,
            status: 'revoked',
            task_revision_digest: trace.events[0]?.task_revision_digest,
          },
          allow_side_effects: false,
        }),
        'utf8',
      );
      const rsCap = captureIo();
      const code = await runCli(
        ['session', 'restore', rsPath, '--db', dbPath, '--now', '2026-12-23T12:05:00.000Z', '--json'],
        rsCap.io,
        ROOT,
      );
      expect(code).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(rsCap.stderr()).toBe('');
      const body = JSON.parse(rsCap.stdout()) as Record<string, unknown>;
      expect(body['status']).toBe('blocked');
      expect(body['reason']).toBe('authorization_revoked');
      expect(body['side_effects_replayed']).toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('#2 (AT-404): material revision change between checkpoint and restore fails deterministically', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-neg2-'));
    const dbPath = join(tempDir, 'neg2.db');
    const req1 = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const req2 = resolve(ROOT, 'tests/fixtures/r1/request-turn2.json');
    const baseAuth = JSON.parse(
      readFileSync(
        resolve(ROOT, 'tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;

    try {
      const admit1 = captureIo();
      expect(
        await runCli(
          ['context', 'admit', req1, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admit1.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);

      const cpPath = join(tempDir, 'cp.json');
      writeFileSync(
        cpPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 1,
          authorization: baseAuth,
        }),
        'utf8',
      );
      const cpCap = captureIo();
      expect(
        await runCli(['session', 'checkpoint', cpPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--json'], cpCap.io, ROOT),
      ).toBe(EXIT_CODES.OK);
      const cp = JSON.parse(cpCap.stdout()) as { checkpoint_id: string };

      // (a) Divergent task_revision_digest -> exit 3 revision_mismatch
      const rsDigestPath = join(tempDir, 'rs-digest.json');
      writeFileSync(
        rsDigestPath,
        JSON.stringify({
          checkpoint_id: cp.checkpoint_id,
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          authorization: { ...baseAuth, task_revision_digest: 'sha256:' + 'd'.repeat(64) },
        }),
        'utf8',
      );
      const digestCap = captureIo();
      expect(
        await runCli(['session', 'restore', rsDigestPath, '--db', dbPath, '--now', '2026-12-23T12:01:00.000Z', '--json'], digestCap.io, ROOT),
      ).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect((JSON.parse(digestCap.stdout()) as { reason: string }).reason).toBe('revision_mismatch');

      // (b) expected_revision CAS conflict -> exit 4
      const rsCasPath = join(tempDir, 'rs-cas.json');
      writeFileSync(
        rsCasPath,
        JSON.stringify({
          checkpoint_id: cp.checkpoint_id,
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 99,
          authorization: baseAuth,
        }),
        'utf8',
      );
      const casCap = captureIo();
      expect(
        await runCli(['session', 'restore', rsCasPath, '--db', dbPath, '--now', '2026-12-23T12:01:00.000Z', '--json'], casCap.io, ROOT),
      ).toBe(EXIT_CODES.CAS_REVISION_CONFLICT);

      // (c) Live session advances to revision 2 -> restore of rev 1 checkpoint blocked (revision_mismatch)
      const admit2 = captureIo();
      expect(
        await runCli(
          ['context', 'admit', req2, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admit2.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      const rsStalePath = join(tempDir, 'rs-stale.json');
      writeFileSync(
        rsStalePath,
        JSON.stringify({
          checkpoint_id: cp.checkpoint_id,
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          authorization: baseAuth,
        }),
        'utf8',
      );
      const staleCap = captureIo();
      expect(
        await runCli(['session', 'restore', rsStalePath, '--db', dbPath, '--now', '2026-12-23T12:02:00.000Z', '--json'], staleCap.io, ROOT),
      ).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect((JSON.parse(staleCap.stdout()) as { reason: string }).reason).toBe('revision_mismatch');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('#3 (AT-409): redaction prevents synthetic dynamically-constructed secrets from leaking in NDJSON/stderr', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-neg3-'));
    const dbPath = join(tempDir, 'neg3.db');
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const registry = loadSchemaRegistry(ROOT);
    const validator = new ContractValidator(registry, { eagerCompile: false });
    const store = new SqliteStoreAdapter(dbPath);

    // Todos os segredos sintéticos construídos dinamicamente via concatenação (zero literais estáticos).
    const secrets = [
      ['ghp', '_', 'x'.repeat(36)].join(''),
      ['github', '_pat_', 'y'.repeat(24)].join(''),
      ['AKIA', '0123456789ABCDEF'].join(''),
      ['xoxb', '-', '1234567890-abcdef'].join(''),
      ['AIza', 'Sy', 'A'.repeat(33)].join(''),
      ['sk', '-', 'z'.repeat(24)].join(''),
      ['-----BEGIN ', 'PRIVATE KEY-----'].join(''),
      ['tok', '999', 'secret'].join(''),
      ['api', 'key', '888'].join(''),
      ['sid', '=', 'cookieval777'].join(''),
      ['db', 'pass', '666'].join(''),
    ];

    const syntheticPayloads = [
      secrets[0] ?? '',
      secrets[1] ?? '',
      secrets[2] ?? '',
      secrets[3] ?? '',
      secrets[4] ?? '',
      secrets[5] ?? '',
      secrets[6] ?? '',
      ['Bearer', ' ', secrets[7] ?? ''].join(''),
      ['x-api-key', ': ', secrets[8] ?? ''].join(''),
      ['cookie', ': ', secrets[9] ?? ''].join(''),
      ['https://', 'alice', ':', secrets[10] ?? '', '@example.local/api'].join(''),
    ];

    try {
      const sink = new TelemetryNdjsonSink({ filePath: ndjsonPath, store, validator });
      for (let i = 0; i < syntheticPayloads.length; i += 1) {
        const payload = syntheticPayloads[i] ?? '';
        sink.emit({
          schema: 'aether.MetricEvent/v1',
          event_id: `met-sec-${i}-${payload}`,
          session_id: `sess-sec-${i}-${payload}`,
          timestamp: '2026-12-23T12:00:00.000Z',
          active_tokens: 100,
          lacuna_tokens: 900,
          cache_read: 'UNKNOWN',
          cache_write: 'UNKNOWN',
          latency_ms: 'UNKNOWN',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        });
        expect(redactMessage(payload)).not.toContain(secrets[i] ?? '__never__');
      }

      const rawNdjson = readFileSync(ndjsonPath, 'utf8');
      for (const secret of secrets) {
        expect(rawNdjson).not.toContain(secret);
      }
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('#4 (AT-410): unobservable metrics are emitted explicitly as "UNKNOWN" (never fabricated 0)', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-neg4-'));
    const dbPath = join(tempDir, 'neg4.db');
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const reqPath = resolve(ROOT, 'tests/fixtures/r1/request-valid.json');
    const baseAuth = JSON.parse(
      readFileSync(
        resolve(ROOT, 'tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;

    try {
      await runCli(
        ['context', 'admit', reqPath, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
        captureIo().io,
        ROOT,
      );
      const cpPath = join(tempDir, 'cp.json');
      writeFileSync(
        cpPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 1,
          authorization: baseAuth,
        }),
        'utf8',
      );
      const cpCap = captureIo();
      expect(
        await runCli(
          ['session', 'checkpoint', cpPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--telemetry-path', ndjsonPath, '--json'],
          cpCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);

      const line = readFileSync(ndjsonPath, 'utf8').trimEnd().split('\n')[0] ?? '{}';
      const event = JSON.parse(line) as Record<string, unknown>;
      expect(event['cache_read']).toBe('UNKNOWN');
      expect(event['cache_write']).toBe('UNKNOWN');
      expect(event['restore_count']).toBe('UNKNOWN');
      expect(event['cache_read']).not.toBe(0);
      expect(event['cache_write']).not.toBe(0);
      expect(event['restore_count']).not.toBe(0);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('BL-R4-08 (#2b): explicit revision 5 -> 6 change blocks restore with revision_mismatch', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-neg-rev56-'));
    const dbPath = join(tempDir, 'rev56.db');
    const reqBase = JSON.parse(
      readFileSync(resolve(ROOT, 'tests/fixtures/r1/request-valid.json'), 'utf8'),
    ) as Record<string, unknown>;
    const baseAuth = JSON.parse(
      readFileSync(
        resolve(ROOT, 'tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json'),
        'utf8',
      ),
    ) as Record<string, unknown>;

    try {
      // Advance session sequentially 0 -> 1 -> 2 -> 3 -> 4 -> 5
      for (let expectedRev = 0; expectedRev < 5; expectedRev += 1) {
        const reqFile = join(tempDir, `req-rev-${expectedRev}.json`);
        writeFileSync(
          reqFile,
          JSON.stringify({
            ...reqBase,
            request_id: `req-r56-${expectedRev + 1}`,
            expected_revision: expectedRev,
          }),
          'utf8',
        );
        const cap = captureIo();
        expect(
          await runCli(
            ['context', 'admit', reqFile, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
            cap.io,
            ROOT,
          ),
        ).toBe(EXIT_CODES.OK);
      }

      const cpPath = join(tempDir, 'cp-rev5.json');
      writeFileSync(
        cpPath,
        JSON.stringify({
          session_id: 'sess-r1-01',
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          expected_revision: 5,
          authorization: baseAuth,
        }),
        'utf8',
      );
      const cpCap = captureIo();
      expect(
        await runCli(
          ['session', 'checkpoint', cpPath, '--db', dbPath, '--now', '2026-12-23T12:00:00.000Z', '--json'],
          cpCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      const cp = JSON.parse(cpCap.stdout()) as { checkpoint_id: string };

      // Advance live session from revision 5 -> 6
      const reqRev6 = join(tempDir, 'req-rev-5.json');
      writeFileSync(
        reqRev6,
        JSON.stringify({ ...reqBase, request_id: 'req-r56-6', expected_revision: 5 }),
        'utf8',
      );
      const admit6 = captureIo();
      expect(
        await runCli(
          ['context', 'admit', reqRev6, '--providers-dir', VALID_PROVIDERS_DIR, '--db', dbPath, '--json'],
          admit6.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.OK);
      expect((JSON.parse(admit6.stdout()) as { revision: number }).revision).toBe(6);

      // Restore of rev 5 checkpoint must fail deterministically with exit 3 revision_mismatch
      const rsPath = join(tempDir, 'rs-rev5.json');
      writeFileSync(
        rsPath,
        JSON.stringify({
          checkpoint_id: cp.checkpoint_id,
          scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
          authorization: baseAuth,
        }),
        'utf8',
      );
      const rsCap = captureIo();
      expect(
        await runCli(
          ['session', 'restore', rsPath, '--db', dbPath, '--now', '2026-12-23T12:01:00.000Z', '--json'],
          rsCap.io,
          ROOT,
        ),
      ).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
      expect(rsCap.stderr()).toBe('');
      const body = JSON.parse(rsCap.stdout()) as { status: string; reason: string };
      expect(body.status).toBe('blocked');
      expect(body.reason).toBe('revision_mismatch');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('BL-R4-08 (#3b): runCli stderr redacts dynamically constructed prefixed secrets end-to-end', async () => {
    const secretA = ['dyn', 'Client', 'Secret', '987654'].join('');
    const secretB = ['dyn', 'Db', 'Password', '432109'].join('');
    const badUri = ['ctx://bad/path?client_secret=', secretA, '&db_password=', secretB].join('');
    const cap = captureIo();
    const code = await runCli(['ctx', 'read', badUri, '--json'], cap.io, ROOT);
    expect(code).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(cap.stdout()).toBe('');
    expect(cap.stderr()).not.toContain(secretA);
    expect(cap.stderr()).not.toContain(secretB);
    expect(cap.stderr()).toContain('[REDACTED]');
  });
});
