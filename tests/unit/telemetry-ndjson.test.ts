import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { TelemetryNdjsonSink } from '../../src/adapters/telemetry/telemetry-ndjson.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type { MetricEventV1 } from '../../src/ports/telemetry-sink.js';

const ROOT = resolvePackageRoot();

function makeEvent(overrides: Partial<MetricEventV1> = {}): MetricEventV1 {
  return {
    schema: 'aether.MetricEvent/v1',
    event_id: 'met-unit-01',
    session_id: 'sess-unit-01',
    timestamp: '2026-12-23T12:00:00.000Z',
    active_tokens: 1200,
    lacuna_tokens: 8800,
    cache_read: 'UNKNOWN',
    cache_write: 'UNKNOWN',
    latency_ms: 14.5,
    restore_count: 0,
    scope: {
      workspace_id: 'ws-01',
      project_id: 'proj-a',
      role: 'builder',
    },
    ...overrides,
  };
}

describe('TelemetryNdjsonSink (AT-407, AT-408, AT-409, AT-410)', () => {
  it('appends valid LF-terminated MetricEvent/v1 lines and validates against strict Ajv schema', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-tel-unit-'));
    const dbPath = join(tempDir, 'tel.db');
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const registry = loadSchemaRegistry(ROOT);
    const validator = new ContractValidator(registry, { eagerCompile: true });
    const store = new SqliteStoreAdapter(dbPath);

    try {
      const sink = new TelemetryNdjsonSink({ filePath: ndjsonPath, store, validator });
      const r1 = sink.emit(makeEvent({ event_id: 'met-1' }));
      const r2 = sink.emit(makeEvent({ event_id: 'met-2', cache_read: 500, restore_count: 'UNKNOWN' }));
      const r3 = sink.emit(makeEvent({ event_id: 'met-3', latency_ms: 'UNKNOWN' }));

      expect(r1.written).toBe(true);
      expect(r2.written).toBe(true);
      expect(r3.written).toBe(true);

      const raw = readFileSync(ndjsonPath, 'utf8');
      expect(raw.includes('\r')).toBe(false);
      expect(raw.endsWith('\n')).toBe(true);
      const lines = raw.trimEnd().split('\n');
      expect(lines).toHaveLength(3);

      for (const line of lines) {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        const check = validator.validate('aether.MetricEvent/v1', parsed);
        expect(check.valid).toBe(true);
      }
      expect(JSON.parse(lines[0] ?? '{}').cache_read).toBe('UNKNOWN');
      expect(JSON.parse(lines[2] ?? '{}').latency_ms).toBe('UNKNOWN');
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('deduplicates event_id idempotently across store reopen (simulating separate processes)', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-tel-dedup-'));
    const dbPath = join(tempDir, 'tel.db');
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const registry = loadSchemaRegistry(ROOT);
    const validator = new ContractValidator(registry, { eagerCompile: false });

    try {
      const store1 = new SqliteStoreAdapter(dbPath);
      const sink1 = new TelemetryNdjsonSink({ filePath: ndjsonPath, store: store1, validator });
      const first = sink1.emit(makeEvent({ event_id: 'met-idem-01' }));
      const second = sink1.emit(makeEvent({ event_id: 'met-idem-01' }));
      store1.close();

      expect(first.written).toBe(true);
      expect(first.deduplicated).toBe(false);
      expect(second.written).toBe(false);
      expect(second.deduplicated).toBe(true);

      // Reopen em nova instância / processo
      const store2 = new SqliteStoreAdapter(dbPath);
      const sink2 = new TelemetryNdjsonSink({ filePath: ndjsonPath, store: store2, validator });
      const third = sink2.emit(makeEvent({ event_id: 'met-idem-01' }));
      store2.close();

      expect(third.written).toBe(false);
      expect(third.deduplicated).toBe(true);

      const lines = readFileSync(ndjsonPath, 'utf8').trimEnd().split('\n');
      expect(lines).toHaveLength(1);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rolls back appended NDJSON bytes when SQLite recordTelemetryEvent fails', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-tel-rollback-'));
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const registry = loadSchemaRegistry(ROOT);
    const validator = new ContractValidator(registry, { eagerCompile: false });
    const failingStore = {
      getSession: () => undefined,
      getSessionItems: () => [],
      commitAdmission: () => ({ kind: 'committed' as const, revision: 1 }),
      inspectPragmas: () => ({ journalMode: 'wal', foreignKeys: 1 }),
      hasTelemetryEvent: () => false,
      recordTelemetryEvent: () => {
        throw new Error('simulated sqlite write error');
      },
      close: () => undefined,
    };

    try {
      const sink = new TelemetryNdjsonSink({
        filePath: ndjsonPath,
        store: failingStore,
        validator,
      });
      expect(() => sink.emit(makeEvent({ event_id: 'met-fail-01' }))).toThrow(ProcessError);
      expect(readFileSync(ndjsonPath, 'utf8')).toBe('');
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('rejects extra properties violating frozen additionalProperties: false schema', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-tel-strict-'));
    const dbPath = join(tempDir, 'tel.db');
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const registry = loadSchemaRegistry(ROOT);
    const validator = new ContractValidator(registry, { eagerCompile: false });
    const store = new SqliteStoreAdapter(dbPath);

    try {
      const sink = new TelemetryNdjsonSink({ filePath: ndjsonPath, store, validator });
      const bad = { ...makeEvent({ event_id: 'met-extra-01' }), extra_field: 'nope' } as MetricEventV1;
      try {
        sink.emit(bad);
        throw new Error('Should have rejected extra field');
      } catch (err: unknown) {
        expect(err).toBeInstanceOf(ProcessError);
        expect((err as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      }
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('redacts dynamically constructed secrets before writing NDJSON (AT-409)', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-tel-redact-'));
    const dbPath = join(tempDir, 'tel.db');
    const ndjsonPath = join(tempDir, 'metrics.ndjson');
    const registry = loadSchemaRegistry(ROOT);
    const validator = new ContractValidator(registry, { eagerCompile: false });
    const store = new SqliteStoreAdapter(dbPath);

    const ghClassic = ['ghp', '_', 'a'.repeat(36)].join('');
    const awsKey = ['AKIA', '0123456789ABCDEF'].join('');

    try {
      const sink = new TelemetryNdjsonSink({ filePath: ndjsonPath, store, validator });
      sink.emit(
        makeEvent({
          event_id: `evt-${ghClassic}`,
          session_id: `sess-${awsKey}`,
        }),
      );
      const raw = readFileSync(ndjsonPath, 'utf8');
      expect(raw).not.toContain(ghClassic);
      expect(raw).not.toContain(awsKey);
      expect(raw).toContain('[REDACTED_TOKEN]');
      expect(raw).toContain('[REDACTED_KEY]');
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
