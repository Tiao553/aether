import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AtomicBlobStore } from '../../src/adapters/blob/atomic-blob-store.js';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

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

describe('benchmark run & BL-R2-10 (AT-411, AT-413)', () => {
  it('AT-411: executes reproducibly over F1-A fixtures with explicit UNKNOWN cache metrics and revocation check', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-bench-e2e-'));
    const telemetryPath = join(tempDir, 'bench.ndjson');
    const outputPath = join(tempDir, 'report.json');
    const nowIso = '2026-12-23T12:00:00.000Z';

    try {
      const cap1 = captureIo();
      const code1 = await runCli(
        [
          'benchmark',
          'run',
          '--now',
          nowIso,
          '--telemetry-path',
          telemetryPath,
          '--output',
          outputPath,
          '--json',
        ],
        cap1.io,
        ROOT,
      );
      expect(code1).toBe(EXIT_CODES.OK);
      expect(cap1.stderr()).toBe('');

      const cap2 = captureIo();
      const code2 = await runCli(['benchmark', 'run', '--now', nowIso, '--json'], cap2.io, ROOT);
      expect(code2).toBe(EXIT_CODES.OK);
      expect(cap2.stderr()).toBe('');

      const r1 = JSON.parse(cap1.stdout()) as {
        schema: string;
        determinism: string;
        telemetry_events_emitted: number;
        metrics: {
          active_tokens: number;
          lacuna_tokens: number;
          cache_read: unknown;
          cache_write: unknown;
          restore_count: number;
          restore_rate: number;
          dedup_hit_rate: number;
          ntfs_retry_count: number;
          revocation_blocked: boolean;
          side_effects_replayed: number;
          output_reduction: {
            snip: { raw_tokens: number; filtered_tokens: number; reduction_ratio: number };
            rtk: { raw_tokens: number; filtered_tokens: number; reduction_ratio: number };
          };
        };
        otel_mapping: Record<string, string>;
      };
      const r2 = JSON.parse(cap2.stdout()) as typeof r1;

      expect(r1.schema).toBe('aether.BenchmarkReport/v1');
      expect(r1.determinism).toBe('D3');
      expect(r1.metrics.cache_read).toBe('UNKNOWN');
      expect(r1.metrics.cache_write).toBe('UNKNOWN');
      expect(r1.metrics.revocation_blocked).toBe(true);
      expect(r1.metrics.side_effects_replayed).toBe(0);
      expect(r1.metrics.dedup_hit_rate).toBe(0.5);
      expect(r1.metrics.ntfs_retry_count).toBe(0);
      expect(r1.telemetry_events_emitted).toBe(2);
      expect(r1.otel_mapping['active_tokens']).toBe('gen_ai.usage.input_tokens');

      // Determinism across runs
      expect(r1.metrics.active_tokens).toBe(r2.metrics.active_tokens);
      expect(r1.metrics.lacuna_tokens).toBe(r2.metrics.lacuna_tokens);
      expect(r1.metrics.output_reduction).toEqual(r2.metrics.output_reduction);
      expect(r1.metrics.dedup_hit_rate).toBe(r2.metrics.dedup_hit_rate);
      expect(r1.metrics.restore_count).toBe(r2.metrics.restore_count);
      expect(r1.metrics.restore_rate).toBe(r2.metrics.restore_rate);

      // Verify output file & NDJSON telemetry file (incl. P4-1 lacuna_tokens from real available_b)
      const saved = JSON.parse(readFileSync(outputPath, 'utf8')) as typeof r1;
      expect(saved.schema).toBe('aether.BenchmarkReport/v1');
      const ndjsonLines = readFileSync(telemetryPath, 'utf8').trimEnd().split('\n');
      expect(ndjsonLines).toHaveLength(2);
      const parsedEvents = ndjsonLines.map(
        (line) => JSON.parse(line) as { event_id: string; active_tokens: number; lacuna_tokens: number },
      );
      for (const evt of parsedEvents) {
        expect(evt.active_tokens).toBe(r1.metrics.active_tokens);
        expect(evt.lacuna_tokens).toBe(r1.metrics.lacuna_tokens);
        expect(evt.event_id).toContain(nowIso);
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('P4-2: deduplicates cross-run benchmark telemetry for identical --now and appends distinct events for new --now', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-bench-dedup-'));
    const telemetryPath = join(tempDir, 'bench-dedup.ndjson');
    const t1 = '2026-12-23T12:00:00.000Z';
    const t2 = '2026-12-23T12:05:00.000Z';

    try {
      const run1 = captureIo();
      expect(
        await runCli(['benchmark', 'run', '--now', t1, '--telemetry-path', telemetryPath, '--json'], run1.io, ROOT),
      ).toBe(EXIT_CODES.OK);
      const run2 = captureIo();
      expect(
        await runCli(['benchmark', 'run', '--now', t1, '--telemetry-path', telemetryPath, '--json'], run2.io, ROOT),
      ).toBe(EXIT_CODES.OK);

      const afterSameNow = readFileSync(telemetryPath, 'utf8').trimEnd().split('\n');
      expect(afterSameNow).toHaveLength(2);
      const idsSameNow = afterSameNow.map((line) => (JSON.parse(line) as { event_id: string }).event_id);
      expect(new Set(idsSameNow).size).toBe(2);

      const run3 = captureIo();
      expect(
        await runCli(['benchmark', 'run', '--now', t2, '--telemetry-path', telemetryPath, '--json'], run3.io, ROOT),
      ).toBe(EXIT_CODES.OK);

      const afterNewNow = readFileSync(telemetryPath, 'utf8').trimEnd().split('\n');
      expect(afterNewNow).toHaveLength(4);
      const idsNewNow = afterNewNow.map((line) => (JSON.parse(line) as { event_id: string }).event_id);
      expect(new Set(idsNewNow).size).toBe(4);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('BL-R2-10: AtomicBlobStore exposes deterministic ntfs_retry_count and dedup_hit_rate', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-blob-stats-'));

    try {
      const realStore = new AtomicBlobStore({ rootDir: join(tempDir, 'real') });
      expect(realStore.getStats().dedup_hit_rate).toBe('UNKNOWN');
      expect(realStore.getStats().ntfs_retry_count).toBe(0);

      const buf = Buffer.from('hello-r4-blob-stats', 'utf8');
      realStore.put(buf);
      realStore.put(buf);
      expect(realStore.getStats()).toEqual({
        put_total: 2,
        put_dedup_hits: 1,
        ntfs_retry_count: 0,
        dedup_hit_rate: 0.5,
      });

      // Transient EPERM/EBUSY retry counter verification
      const retryDir = join(tempDir, 'retry');
      let retryCount = 0;
      const retryStore = new AtomicBlobStore({
        rootDir: retryDir,
        retryDelaysMs: [0, 0, 0],
        fsHooks: {
          sleepMs: () => undefined,
          renameSync: () => {
            retryCount += 1;
            const err = new Error('transient') as NodeJS.ErrnoException;
            err.code = retryCount === 1 ? 'EPERM' : 'EBUSY';
            throw err;
          },
        },
      });
      expect(() => retryStore.put(Buffer.from('retry-me', 'utf8'))).toThrow();
      expect(retryStore.getStats().ntfs_retry_count).toBeGreaterThanOrEqual(3);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
