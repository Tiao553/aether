import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { AtomicBlobStore } from '../../adapters/blob/atomic-blob-store.js';
import { createFixtureProviders } from '../../adapters/fixture-providers/fixture-providers.js';
import { SimulatedContextMaterializer } from '../../adapters/materializer/simulated-materializer.js';
import { createOutputFilter } from '../../adapters/output-filter/registry.js';
import { SqliteStoreAdapter } from '../../adapters/sqlite/sqlite-store.js';
import { TelemetryNdjsonSink } from '../../adapters/telemetry/telemetry-ndjson.js';
import { CalibratedLexicalTokenCounter } from '../../adapters/token-counter/calibrated-lexical.js';
import {
  runBenchmark,
  runComparativeBenchmark,
  type BenchmarkReport,
  type ComparativeBenchmarkReport,
} from '../../application/benchmark.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import { sha256Prefixed } from '../../domain/authorization.js';
import { canonicalJson } from '../../domain/prefix-stability.js';
import { assertNotUncPath, assertSafeOutputPath, validateNowIso } from '../shared.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function seedSeenTelemetryEvents(
  telemetryPath: string,
  store: SqliteStoreAdapter,
  fallbackTimestamp: string,
): void {
  // BL-R4-15: elimina existsSync redundante antes de lstatSync para evitar race TOCTOU.
  let stat;
  try {
    stat = lstatSync(telemetryPath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return;
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Erro de I/O ao inspecionar telemetria NDJSON (${telemetryPath}): ${msg}`,
    );
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Arquivo de telemetria NDJSON deve ser regular (symlinks e diretórios proibidos).',
    );
  }
  const rawContent = readFileSync(telemetryPath, 'utf8');
  for (const rawLine of rawContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch {
      continue;
    }
    if (!isRecord(parsed)) continue;
    const eventId = parsed['event_id'];
    if (typeof eventId !== 'string' || eventId.trim().length === 0) continue;
    const scope = isRecord(parsed['scope']) ? parsed['scope'] : undefined;
    const workspaceId =
      typeof scope?.['workspace_id'] === 'string' && scope['workspace_id'].trim().length > 0
        ? scope['workspace_id'].trim()
        : 'preseeded';
    const projectId =
      typeof scope?.['project_id'] === 'string' && scope['project_id'].trim().length > 0
        ? scope['project_id'].trim()
        : 'preseeded';
    const sessionId =
      typeof parsed['session_id'] === 'string' && parsed['session_id'].trim().length > 0
        ? parsed['session_id'].trim()
        : 'preseeded';
    const recordedAt =
      typeof parsed['timestamp'] === 'string' && parsed['timestamp'].trim().length > 0
        ? parsed['timestamp'].trim()
        : fallbackTimestamp;

    store.recordTelemetryEvent({
      event_id: eventId.trim(),
      workspace_id: workspaceId,
      project_id: projectId,
      session_id: sessionId,
      event_digest: sha256Prefixed(canonicalJson(parsed)),
      recorded_at: recordedAt,
    });
  }
}

export interface BenchmarkRunCliOptions {
  readonly fixturesDir?: string | undefined;
  readonly workloadDir?: string | undefined;
  readonly now?: string | undefined;
  readonly telemetryPath?: string | undefined;
  readonly outputPath?: string | undefined;
  readonly comparative?: boolean | undefined;
}

export async function runBenchmarkCli(
  options: BenchmarkRunCliOptions,
  rootDir: string = resolvePackageRoot(),
): Promise<BenchmarkReport | ComparativeBenchmarkReport> {
  const cliInitStart = performance.now();
  const explicitDir = options.workloadDir ?? options.fixturesDir;
  if (explicitDir !== undefined) {
    assertNotUncPath(
      explicitDir,
      options.workloadDir !== undefined ? '--workload-dir' : '--fixtures-dir',
    );
  }
  const fixturesRootDir = resolve(explicitDir ?? join(rootDir, 'assets', 'benchmarks'));
  const nowIso = validateNowIso(options.now);

  const safeTelemetryPath =
    options.telemetryPath !== undefined
      ? assertSafeOutputPath(options.telemetryPath, '--telemetry-path')
      : undefined;
  const safeOutputPath =
    options.outputPath !== undefined
      ? assertSafeOutputPath(options.outputPath, '--output')
      : undefined;

  const tempDir = mkdtempSync(join(tmpdir(), 'aether-bench-'));
  let store: SqliteStoreAdapter | undefined;

  try {
    store = new SqliteStoreAdapter(join(tempDir, 'bench.db'), { lazy: false });
    const blobStore = new AtomicBlobStore({ rootDir: join(tempDir, 'blobs') });
    if (safeTelemetryPath !== undefined) {
      seedSeenTelemetryEvents(safeTelemetryPath, store, nowIso ?? new Date().toISOString());
    }
    const registry = loadSchemaRegistry(rootDir);
    const validator = new ContractValidator(registry, { eagerCompile: false });
    const providers = createFixtureProviders({
      fixturesDir: join(fixturesRootDir, 'contracts', 'valid'),
      validator,
    });
    const telemetrySink =
      safeTelemetryPath !== undefined
        ? new TelemetryNdjsonSink({
            filePath: safeTelemetryPath,
            store,
            validator,
          })
        : undefined;

    const coldStartMs = Number((performance.now() - cliInitStart).toFixed(3));
    const report =
      options.comparative === true
        ? await runComparativeBenchmark({
            fixturesRootDir,
            nowIso,
            validator,
            store,
            blobStore,
            tokenCounter: new CalibratedLexicalTokenCounter(),
            providers,
            createOutputFilter,
            materializer: new SimulatedContextMaterializer(),
            createStore: (tag) => new SqliteStoreAdapter(join(tempDir, `cmp-${tag}.db`), { lazy: false }),
            coldStartMs,
          })
        : await runBenchmark({
            fixturesRootDir,
            nowIso,
            validator,
            store,
            blobStore,
            tokenCounter: new CalibratedLexicalTokenCounter(),
            providers,
            createOutputFilter,
            telemetrySink,
          });

    if (safeOutputPath !== undefined) {
      try {
        mkdirSync(dirname(safeOutputPath), { recursive: true });
        writeFileSync(safeOutputPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Falha ao gravar relatório de benchmark em ${options.outputPath}: ${msg}`,
        );
      }
    }

    return report;
  } finally {
    store?.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
}
