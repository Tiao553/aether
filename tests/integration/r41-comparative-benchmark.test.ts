import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AtomicBlobStore } from '../../src/adapters/blob/atomic-blob-store.js';
import { createFixtureProviders } from '../../src/adapters/fixture-providers/fixture-providers.js';
import { SimulatedContextMaterializer } from '../../src/adapters/materializer/simulated-materializer.js';
import { createOutputFilter } from '../../src/adapters/output-filter/registry.js';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import type { ContextRequestPayload } from '../../src/application/admit.js';
import {
  replaySessionPressureTrace,
  runComparativeBenchmark,
  type ComparativeBenchmarkReport,
} from '../../src/application/benchmark.js';
import { createFsBenchmarkFixtureLoader } from '../../src/cli/commands/benchmark.js';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();
const ASSETS_DIR = join(ROOT, 'assets', 'benchmarks');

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

describe('R4.1 Section 10 & GAP-05: 5-turn replay, comparative 4x12 benchmark & no silent fallback (AT-4112, AT-4118, AT-4125, AT-4126)', () => {
  it('AT-4112 (BL-R4-01 & BL-R4-12): executes a real 5-turn replay of session-pressure-01.json via admit + windowMaintain', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r41-replay-'));
    const store = new SqliteStoreAdapter(join(tempDir, 'replay.db'));
    const blobStore = new AtomicBlobStore({ rootDir: join(tempDir, 'blobs') });
    try {
      const registry = loadSchemaRegistry(ROOT);
      const validator = new ContractValidator(registry);
      const trace = JSON.parse(
        readFileSync(join(ASSETS_DIR, 'sessions', 'session-pressure-01.json'), 'utf8'),
      );
      const baseRequest = JSON.parse(
        readFileSync(join(ASSETS_DIR, 'r1', 'request-valid.json'), 'utf8'),
      ) as ContextRequestPayload;
      const providers = createFixtureProviders({
        fixturesDir: join(ASSETS_DIR, 'contracts', 'valid'),
        validator,
      });

      const replay = await replaySessionPressureTrace({
        trace,
        baseRequest,
        loadBenchmarkFixtures: createFsBenchmarkFixtureLoader(ASSETS_DIR),
        runTimestamp: '2026-12-23T12:00:00.000Z',
        validator,
        store,
        blobStore,
        tokenCounter: new CalibratedLexicalTokenCounter(),
        baseProviders: providers,
        outputFilter: createOutputFilter('snip'),
        sessionId: 'sess-replay-at4112',
      });

      expect(replay.turnsExecuted).toBe(5);
      expect(replay.finalRevision).toBe(10);
      expect(replay.peakWindowState).toBe('MICRO_PRESSURE');
      expect(replay.finalWindowState).toBe('FLOW_NORMAL');
      expect(replay.microFoldCount).toBeGreaterThanOrEqual(1);
      expect(replay.minCwndL3).toBeLessThan(replay.initialCwndL3);
      expect(replay.finalSsthreshL3).toBeLessThan(replay.initialCwndL3);
      expect(replay.prefixIntact).toBe(true);
      expect(replay.availableBPersisted).toBe(200_000 - 8_192);
      expect(replay.cwndL3Violations).toBe(0);
      expect(replay.transitions).toHaveLength(5);
      expect(replay.transitions[3]?.window_state).toBe('MICRO_PRESSURE');
      expect(replay.transitions[3]?.micro_folded).toBe(true);
      expect(replay.transitions[4]?.window_state).toBe('FLOW_NORMAL');
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-4118: context admit fails cleanly with exit 2 and zero DB when no provider flag is given', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r41-nofallback-'));
    const dbPath = join(tempDir, 'never.db');
    try {
      const cap = captureIo();
      const code = await runCli(
        ['context', 'admit', join(ASSETS_DIR, 'r1', 'request-valid.json'), '--db', dbPath, '--json'],
        cap.io,
        ROOT,
      );
      expect(code).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(cap.stdout()).toBe('');
      expect(cap.stderr()).toContain('providers-dir');
      expect(existsSync(dbPath)).toBe(false);

      // Explicit --providers-dir succeeds cleanly
      const okDb = join(tempDir, 'ok.db');
      const okCap = captureIo();
      const okCode = await runCli(
        [
          'context',
          'admit',
          join(ASSETS_DIR, 'r1', 'request-valid.json'),
          '--providers-dir',
          join(ASSETS_DIR, 'contracts', 'valid'),
          '--db',
          okDb,
          '--json',
        ],
        okCap.io,
        ROOT,
      );
      expect(okCode).toBe(EXIT_CODES.OK);
      expect(okCap.stderr()).toBe('');
      const parsed = JSON.parse(okCap.stdout()) as { status: string };
      expect(parsed.status).toBe('ok');

      // P41-5: UNC paths rejected with exit 2 and zero DB created on all context admit path inputs.
      const uncDb = join(tempDir, 'unc-never.db');
      const uncCases: readonly (readonly string[])[] = [
        ['context', 'admit', '\\\\evil-server\\share\\req.json', '--providers-dir', join(ASSETS_DIR, 'contracts', 'valid'), '--db', uncDb, '--json'],
        ['context', 'admit', join(ASSETS_DIR, 'r1', 'request-valid.json'), '--providers-dir', '\\\\evil-server\\share\\providers', '--db', uncDb, '--json'],
        ['context', 'admit', join(ASSETS_DIR, 'r1', 'request-valid.json'), '--providers-dir', join(ASSETS_DIR, 'contracts', 'valid'), '--candidates', '\\\\evil-server\\share\\cand.json', '--db', uncDb, '--json'],
        ['context', 'admit', join(ASSETS_DIR, 'r1', 'request-valid.json'), '--providers-dir', join(ASSETS_DIR, 'contracts', 'valid'), '--db', '\\\\evil-server\\share\\aether.db', '--json'],
      ];
      for (const args of uncCases) {
        const uncCap = captureIo();
        const uncCode = await runCli([...args], uncCap.io, ROOT);
        expect(uncCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
        expect(uncCap.stdout()).toBe('');
        expect(uncCap.stderr()).toContain('UNC');
      }
      expect(existsSync(uncDb)).toBe(false);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-4125: produces valid aether.ComparativeBenchmarkReport/v1 across 4 strategies x 12 dimensions', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-r41-cmp-'));
    const store = new SqliteStoreAdapter(join(tempDir, 'cmp.db'));
    const blobStore = new AtomicBlobStore({ rootDir: join(tempDir, 'blobs') });
    try {
      const registry = loadSchemaRegistry(ROOT);
      const validator = new ContractValidator(registry);
      const providers = createFixtureProviders({
        fixturesDir: join(ASSETS_DIR, 'contracts', 'valid'),
        validator,
      });

      const report = await runComparativeBenchmark({
        loadBenchmarkFixtures: createFsBenchmarkFixtureLoader(ASSETS_DIR),
        nowIso: '2026-12-23T12:00:00.000Z',
        validator,
        store,
        blobStore,
        tokenCounter: new CalibratedLexicalTokenCounter(),
        providers,
        createOutputFilter,
        materializer: new SimulatedContextMaterializer(),
        createStore: (tag) => new SqliteStoreAdapter(join(tempDir, `cmp-${tag}.db`)),
      });

      expect(report.schema).toBe('aether.ComparativeBenchmarkReport/v1');
      expect(report.strategies).toHaveLength(4);
      expect(report.comparison_summary.cwnd_l3_violations_aimd).toBe(0);
      expect(report.comparison_summary.cwnd_l3_violations_baseline).toBeGreaterThanOrEqual(1);
      expect(report.pressure_replay.turns_executed).toBe(5);
      expect(report.pressure_replay.peak_window_state).toBe('MICRO_PRESSURE');
      expect(report.pressure_replay.final_window_state).toBe('FLOW_NORMAL');
      expect(report.pressure_replay.micro_fold_count).toBeGreaterThanOrEqual(1);
      expect(report.pressure_replay.available_b_persisted).toBe(200_000 - 8_192);
      expect(report.pressure_replay.transitions).toHaveLength(5);

      const byStrategy = new Map(report.strategies.map((s) => [s.strategy, s]));
      const globalStrat = byStrategy.get('global_ceiling');
      const aimdStrat = byStrategy.get('aimd_enforced');
      const relStrat = byStrategy.get('proportional_plus_relevance');
      expect(globalStrat?.dimensions.lacuna_and_pressure.cwnd_l3_violations).toBeGreaterThanOrEqual(1);
      expect(aimdStrat?.dimensions.lacuna_and_pressure.cwnd_l3_violations).toBe(0);
      expect(relStrat?.dimensions.selection_quality.critical_recall).toBeGreaterThan(
        globalStrat?.dimensions.selection_quality.critical_recall ?? 1,
      );

      for (const s of report.strategies) {
        expect(s.dimensions.active_tokens.origin).toBe('estimated');
        expect(s.dimensions.materialized_prefix_stability.origin).toBe('simulated');
        expect(s.dimensions.selection_quality.origin).toBe('simulated');
        expect(s.dimensions.restore_activity.origin).toBe('observed');
        expect(s.dimensions.provider_cache_effectiveness).toEqual({
          origin: 'UNKNOWN',
          cache_read: 'UNKNOWN',
          cache_write: 'UNKNOWN',
        });
        expect(s.dimensions.freshness_and_revocation.revocation_blocked).toBe(true);
        expect(s.dimensions.freshness_and_revocation.stale_items_reconciled).toBeGreaterThanOrEqual(1);
        expect(s.dimensions.freshness_and_revocation.side_effects_replayed).toBe(0);
        expect(typeof s.dimensions.local_operational_cost.cold_start_ms).toBe('number');
      }

      // observeRuntimeMetrics: false preserves literal "UNKNOWN" without coercing to 0.
      const unobsStore = new SqliteStoreAdapter(join(tempDir, 'cmp-unobs.db'));
      try {
        const unobsReport = await runComparativeBenchmark({
          loadBenchmarkFixtures: createFsBenchmarkFixtureLoader(ASSETS_DIR),
          nowIso: '2026-12-23T12:00:00.000Z',
          validator,
          store: unobsStore,
          blobStore: new AtomicBlobStore({ rootDir: join(tempDir, 'blobs-unobs') }),
          tokenCounter: new CalibratedLexicalTokenCounter(),
          providers,
          createOutputFilter,
          materializer: new SimulatedContextMaterializer(),
          createStore: (tag) => new SqliteStoreAdapter(join(tempDir, `cmp-unobs-${tag}.db`)),
          observeRuntimeMetrics: false,
        });
        for (const s of unobsReport.strategies) {
          expect(s.dimensions.local_operational_cost.cold_start_ms).toBe('UNKNOWN');
          expect(s.dimensions.local_operational_cost.total_latency_ms).toBe('UNKNOWN');
          expect(s.dimensions.local_operational_cost.p95_stage_latency_ms).toBe('UNKNOWN');
          expect(s.dimensions.local_operational_cost.rss_bytes).toBe('UNKNOWN');
          expect(s.dimensions.local_operational_cost.heap_used_bytes).toBe('UNKNOWN');
        }
      } finally {
        unobsStore.close();
      }

      // CLI --comparative smoke
      const cap = captureIo();
      const code = await runCli(
        ['benchmark', 'run', '--comparative', '--now', '2026-12-23T12:00:00.000Z', '--json'],
        cap.io,
        ROOT,
      );
      expect(code).toBe(EXIT_CODES.OK);
      expect(cap.stderr()).toBe('');
      const cliReport = JSON.parse(cap.stdout()) as ComparativeBenchmarkReport;
      expect(cliReport.schema).toBe('aether.ComparativeBenchmarkReport/v1');
      expect(cliReport.strategies).toHaveLength(4);
    } finally {
      store.close();
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-4126: keeps src/application/ free of adapter/sqlite imports and removes existsSync before lstatSync in benchmark CLI', () => {
    const appFiles = [
      join(ROOT, 'src', 'application', 'context-materializer.ts'),
      join(ROOT, 'src', 'application', 'benchmark.ts'),
    ];
    for (const file of appFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content).not.toMatch(/\.\.\/adapters\//);
      expect(content).not.toContain('node:sqlite');
      expect(content).not.toMatch(/\b(stmt\.close|O_NOFOLLOW|localeCompare|TODO|FIXME)\b/);
    }

    const benchCli = readFileSync(join(ROOT, 'src', 'cli', 'commands', 'benchmark.ts'), 'utf8');
    expect(benchCli).not.toMatch(/\bexistsSync\s*\(/);
    expect(benchCli).not.toMatch(/import\s*\{[^}]*\bexistsSync\b/);
    expect(benchCli).toContain("join(rootDir, 'assets', 'benchmarks')");
  });
});
