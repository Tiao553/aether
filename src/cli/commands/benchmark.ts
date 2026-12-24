import { createReadStream, lstatSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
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
  type BenchmarkFixtureLoader,
  type BenchmarkReport,
  type ComparativeBenchmarkReport,
} from '../../application/benchmark.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import { sha256Prefixed } from '../../domain/authorization.js';
import { canonicalJson } from '../../domain/prefix-stability.js';
import { resolveContainedPath } from '../../contracts/path-safety.js';
import type { SqliteStorePort, StoredTelemetryEventSeen } from '../../ports/sqlite-store.js';
import {
  assertNotUncPath,
  assertSafeOutputPath,
  validateNowIso,
  writeFileAtomicSync,
} from '../shared.js';

export const MAX_TELEMETRY_SEED_BYTES = 20 * 1024 * 1024;
export const TELEMETRY_SEED_BATCH_SIZE = 250;
const MAX_STORED_SEED_WARNINGS = 50;
const SEED_WARNINGS_KEY = 'aether.telemetry_seed.warnings';

export interface SeedTelemetryWarning {
  readonly line: number;
  readonly reason: 'malformed_json' | 'invalid_record' | 'missing_event_id' | 'byte_cap_exceeded';
}

export interface SeedTelemetryResult {
  readonly linesRead: number;
  readonly bytesRead: number;
  readonly eventsInserted: number;
  readonly batchCount: number;
  readonly truncatedByCap: boolean;
  readonly warnings: readonly SeedTelemetryWarning[];
}

export interface SeedTelemetryOptions {
  readonly maxSeedBytes?: number | undefined;
  readonly batchSize?: number | undefined;
  readonly onWarning?: ((warning: SeedTelemetryWarning) => void) | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * BL-R4-04: Adapter de leitura de fixtures injetado na camada de aplicação (benchmark.ts),
 * removendo completamente node:fs e node:path de src/application/.
 */
export function createFsBenchmarkFixtureLoader(fixturesRootDir: string): BenchmarkFixtureLoader {
  const rootResolved = resolve(fixturesRootDir);

  const readText = (relPath: string): string => {
    const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    const fullPath = resolveContainedPath(rootResolved, normalized, 'fixture de benchmark');
    try {
      return readFileSync(fullPath, 'utf8');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Fixture de benchmark ausente ou ilegível (${fullPath}): ${msg}`,
      );
    }
  };

  const readJson = <T>(relPath: string): T => {
    const raw = readText(relPath);
    try {
      return JSON.parse(raw) as T;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `JSON de fixture inválido (${relPath}): ${msg}`,
      );
    }
  };

  return { readText, readJson };
}

/**
 * SPEC-02: otel_mapping is the only open string map in aether.BenchmarkReport/v1, so seed
 * warnings travel there without changing the contract or writing to stderr on success.
 */
function withSeedWarnings(
  report: BenchmarkReport,
  warnings: readonly SeedTelemetryWarning[],
): BenchmarkReport {
  if (warnings.length === 0) return report;
  const summary = warnings.map((w) => `line ${w.line}: ${w.reason}`).join('; ');
  return { ...report, otel_mapping: { ...report.otel_mapping, [SEED_WARNINGS_KEY]: summary } };
}

/**
 * BL-R4-14: Pré-carrega event_ids já gravados em NDJSON via streaming (createReadStream + readline),
 * teto rígido de bytes (20 MiB), commits em lote (250/tx) e avisos estruturados devolvidos ao chamador, sem escrever em stderr.
 */
export async function seedSeenTelemetryEvents(
  telemetryPath: string,
  store: SqliteStorePort,
  fallbackTimestamp: string,
  options: SeedTelemetryOptions = {},
): Promise<SeedTelemetryResult> {
  const maxSeedBytes = options.maxSeedBytes ?? MAX_TELEMETRY_SEED_BYTES;
  const batchSize = Math.max(1, options.batchSize ?? TELEMETRY_SEED_BATCH_SIZE);

  // BL-R4-15: elimina existsSync redundante antes de lstatSync para evitar race TOCTOU.
  let stat;
  try {
    stat = lstatSync(telemetryPath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return {
        linesRead: 0,
        bytesRead: 0,
        eventsInserted: 0,
        batchCount: 0,
        truncatedByCap: false,
        warnings: [],
      };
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

  const warnings: SeedTelemetryWarning[] = [];
  const pushWarning = (warning: SeedTelemetryWarning): void => {
    if (warnings.length < MAX_STORED_SEED_WARNINGS) {
      warnings.push(warning);
    }
    options.onWarning?.(warning);
  };

  const batch: StoredTelemetryEventSeen[] = [];
  let linesRead = 0;
  let bytesRead = 0;
  let eventsInserted = 0;
  let batchCount = 0;
  let truncatedByCap = false;

  const flushBatch = (): void => {
    if (batch.length === 0) return;
    if (store.recordTelemetryEventsBatch) {
      eventsInserted += store.recordTelemetryEventsBatch(batch);
    } else if (store.recordTelemetryEvent) {
      for (const entry of batch) {
        if (store.recordTelemetryEvent(entry)) {
          eventsInserted += 1;
        }
      }
    }
    batchCount += 1;
    batch.length = 0;
  };

  const stream = createReadStream(telemetryPath, { encoding: 'utf8' });
  const rl = createInterface({ input: stream, crlfDelay: Infinity });

  try {
    for await (const rawLine of rl) {
      linesRead += 1;
      const lineBytes = Buffer.byteLength(rawLine, 'utf8') + 1;
      if (bytesRead + lineBytes > maxSeedBytes) {
        truncatedByCap = true;
        pushWarning({ line: linesRead, reason: 'byte_cap_exceeded' });
        rl.close();
        stream.destroy();
        break;
      }
      bytesRead += lineBytes;

      const line = rawLine.trim();
      if (line.length === 0) continue;

      let parsed: unknown;
      try {
        parsed = JSON.parse(line) as unknown;
      } catch {
        pushWarning({ line: linesRead, reason: 'malformed_json' });
        continue;
      }
      if (!isRecord(parsed)) {
        pushWarning({ line: linesRead, reason: 'invalid_record' });
        continue;
      }
      const eventId = parsed['event_id'];
      if (typeof eventId !== 'string' || eventId.trim().length === 0) {
        pushWarning({ line: linesRead, reason: 'missing_event_id' });
        continue;
      }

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

      batch.push({
        event_id: eventId.trim(),
        workspace_id: workspaceId,
        project_id: projectId,
        session_id: sessionId,
        event_digest: sha256Prefixed(canonicalJson(parsed)),
        recorded_at: recordedAt,
      });

      if (batch.length >= batchSize) {
        flushBatch();
      }
    }
  } finally {
    rl.close();
    stream.destroy();
  }

  flushBatch();

  return {
    linesRead,
    bytesRead,
    eventsInserted,
    batchCount,
    truncatedByCap,
    warnings,
  };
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
  let seedWarnings: readonly SeedTelemetryWarning[] = [];

  try {
    store = new SqliteStoreAdapter(join(tempDir, 'bench.db'), { lazy: false });
    const blobStore = new AtomicBlobStore({ rootDir: join(tempDir, 'blobs') });
    if (safeTelemetryPath !== undefined) {
      ({ warnings: seedWarnings } = await seedSeenTelemetryEvents(
        safeTelemetryPath,
        store,
        nowIso ?? new Date().toISOString(),
      ));
    }
    const registry = loadSchemaRegistry(rootDir);
    const validator = new ContractValidator(registry, { eagerCompile: false });
    const providers = createFixtureProviders({
      fixturesDir: join(fixturesRootDir, 'contracts', 'valid'),
      validator,
    });
    const loadBenchmarkFixtures = createFsBenchmarkFixtureLoader(fixturesRootDir);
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
            loadBenchmarkFixtures,
            nowIso,
            validator,
            store,
            blobStore,
            tokenCounter: new CalibratedLexicalTokenCounter(),
            providers,
            createOutputFilter,
            materializer: new SimulatedContextMaterializer(),
            createStore: (tag) =>
              new SqliteStoreAdapter(join(tempDir, `cmp-${tag}.db`), { lazy: false }),
            coldStartMs,
          })
        : withSeedWarnings(
            await runBenchmark({
              loadBenchmarkFixtures,
              nowIso,
              validator,
              store,
              blobStore,
              tokenCounter: new CalibratedLexicalTokenCounter(),
              providers,
              createOutputFilter,
              telemetrySink,
            }),
            seedWarnings,
          );

    if (safeOutputPath !== undefined) {
      writeFileAtomicSync(safeOutputPath, `${JSON.stringify(report, null, 2)}\n`, {
        label: '--output',
      });
    }

    return report;
  } finally {
    store?.close();
    rmSync(tempDir, { recursive: true, force: true });
  }
}
