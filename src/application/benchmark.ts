import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DomainDecisionError, EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import type { ContractValidator } from '../contracts/validator.js';
import {
  toObservableInt,
  toObservableNumber,
  type TaskAuthorizationPayload,
} from '../domain/authorization.js';
import type { BlobStorePort } from '../ports/blob-store.js';
import type { ContextProvider } from '../ports/context-provider.js';
import type { OutputFilter, OutputFilterEngine } from '../ports/output-filter.js';
import type { SqliteStorePort } from '../ports/sqlite-store.js';
import type { ObservableInt, ObservableNumber, TelemetrySinkPort } from '../ports/telemetry-sink.js';
import type { TokenCounter } from '../ports/token-counter.js';
import { admitContext, type ContextRequestPayload } from './admit.js';
import { assertValidNowIso, createCheckpoint } from './checkpoint.js';
import { filterOutput } from './output-offload.js';
import { assertValidBenchmarkReport } from './r4-schemas.js';
import { restoreSession } from './restore.js';
import { SessionMutex } from './session-mutex.js';

export const OTEL_SEMANTIC_MAPPING: Readonly<Record<string, string>> = {
  session_id: 'gen_ai.conversation.id',
  active_tokens: 'gen_ai.usage.input_tokens',
  lacuna_tokens: 'aether.window.lacuna_free_tokens',
  cache_read: 'gen_ai.usage.cache_read.input_tokens',
  cache_write: 'gen_ai.usage.cache_creation.input_tokens',
  latency_ms: 'aether.operation.duration_ms',
  restore_count: 'aether.output.restore_count',
  ntfs_retry_count: 'aether.blob.ntfs_retry_count',
  dedup_hit_rate: 'aether.blob.dedup_hit_rate',
  memory: 'process.memory.usage',
  'scope.workspace_id': 'aether.scope.workspace_id',
  'scope.project_id': 'aether.scope.project_id',
  'scope.role': 'aether.scope.role',
};

export interface BenchmarkOutputReductionEntry {
  readonly raw_tokens: number;
  readonly filtered_tokens: number;
  readonly reduction_ratio: number;
}

export interface BenchmarkReport {
  readonly schema: 'aether.BenchmarkReport/v1';
  readonly run_timestamp: string;
  readonly determinism: 'D3';
  readonly workload_fixtures: readonly string[];
  readonly metrics: {
    readonly active_tokens: number;
    readonly lacuna_tokens: number;
    readonly cache_read: ObservableInt;
    readonly cache_write: ObservableInt;
    readonly restore_count: ObservableInt;
    readonly restore_rate: ObservableNumber;
    readonly latency_ms: ObservableNumber;
    readonly stage_latency_ms: {
      readonly admit: ObservableNumber;
      readonly filter_snip: ObservableNumber;
      readonly filter_rtk: ObservableNumber;
      readonly checkpoint: ObservableNumber;
      readonly restore: ObservableNumber;
    };
    readonly memory: {
      readonly rss_bytes: ObservableInt;
      readonly heap_used_bytes: ObservableInt;
    };
    readonly output_reduction: {
      readonly snip: BenchmarkOutputReductionEntry;
      readonly rtk: BenchmarkOutputReductionEntry;
    };
    readonly dedup_hit_rate: ObservableNumber;
    readonly ntfs_retry_count: number;
    readonly revocation_blocked: boolean;
    readonly side_effects_replayed: 0;
  };
  readonly otel_mapping: Readonly<Record<string, string>>;
  readonly telemetry_events_emitted: number;
}

export interface RunBenchmarkInput {
  readonly fixturesRootDir: string;
  readonly nowIso?: string | undefined;
  readonly validator: ContractValidator;
  readonly store: SqliteStorePort;
  readonly blobStore: BlobStorePort;
  readonly tokenCounter: TokenCounter;
  readonly providers: readonly ContextProvider[];
  readonly createOutputFilter: (engine: OutputFilterEngine) => OutputFilter;
  readonly telemetrySink?: TelemetrySinkPort | undefined;
  readonly observeRuntimeMetrics?: boolean | undefined;
}

const WORKLOAD_OUTPUT_FILES = ['pytest-fail.log', 'tsc-fail.log', 'git-diff.log'] as const;
const WORKLOAD_SESSION_FILES = ['session-pressure-01.json', 'session-revocation-02.json'] as const;

function readTextFixture(filePath: string): string {
  try {
    return readFileSync(filePath, 'utf8');
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Fixture de benchmark ausente ou ilegível (${filePath}): ${msg}`,
    );
  }
}

function readJsonFixture<T>(filePath: string): T {
  const raw = readTextFixture(filePath);
  try {
    return JSON.parse(raw) as T;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `JSON de fixture inválido (${filePath}): ${msg}`,
    );
  }
}

function computeReductionRatio(rawTokens: number, filteredTokens: number): number {
  if (rawTokens <= 0) return 0;
  const ratio = (rawTokens - filteredTokens) / rawTokens;
  return Number(Math.max(0, Math.min(1, ratio)).toFixed(6));
}

export async function runBenchmark(input: RunBenchmarkInput): Promise<BenchmarkReport> {
  const totalStart = performance.now();
  const runTimestamp = assertValidNowIso(input.nowIso ?? new Date().toISOString());
  const observeRuntime = input.observeRuntimeMetrics ?? true;
  const mutex = new SessionMutex();

  const outputsDir = join(input.fixturesRootDir, 'outputs');
  const sessionsDir = join(input.fixturesRootDir, 'sessions');
  const r1Dir = join(input.fixturesRootDir, 'r1');
  const validContractsDir = join(input.fixturesRootDir, 'contracts', 'valid');

  const requestValid = readJsonFixture<ContextRequestPayload>(join(r1Dir, 'request-valid.json'));
  const baseAuth = readJsonFixture<TaskAuthorizationPayload>(
    join(validContractsDir, 'themis.task-authorization.v3.valid.json'),
  );
  const revocationTrace = readJsonFixture<{
    readonly events: readonly {
      readonly step: number;
      readonly event: string;
      readonly task_revision_digest?: string;
    }[];
  }>(join(sessionsDir, 'session-revocation-02.json'));
  // Garante parsing da fixture de pressão como parte do workload F1-A.
  readJsonFixture(join(sessionsDir, 'session-pressure-01.json'));

  const outputBuffers = WORKLOAD_OUTPUT_FILES.map((name) =>
    Buffer.from(readTextFixture(join(outputsDir, name)), 'utf8'),
  );

  // 1. Etapa admit
  const admitStart = performance.now();
  const projection = await admitContext({
    request: requestValid,
    validator: input.validator,
    store: input.store,
    providers: input.providers,
    tokenCounter: input.tokenCounter,
    mutex,
    nowIso: runTimestamp,
  });
  const admitMs = Number((performance.now() - admitStart).toFixed(3));

  // 2. Etapas OutputFilter (Snip XOR RTK) + deduplicação SHA-256
  let snipRaw = 0;
  let snipFiltered = 0;
  const snipStart = performance.now();
  for (const buf of outputBuffers) {
    const res = filterOutput({
      rawContent: buf,
      scope: requestValid.scope,
      sessionId: requestValid.session_id,
      engineSelection: { engineFlag: 'snip' },
      outputFilter: input.createOutputFilter('snip'),
      modelProfile: requestValid.model_profile,
      blobStore: input.blobStore,
      store: input.store,
      tokenCounter: input.tokenCounter,
      nowIso: runTimestamp,
    });
    snipRaw += res.raw_tokens;
    snipFiltered += res.filtered_tokens;
  }
  const snipMs = Number((performance.now() - snipStart).toFixed(3));

  let rtkRaw = 0;
  let rtkFiltered = 0;
  const rtkStart = performance.now();
  for (const buf of outputBuffers) {
    const res = filterOutput({
      rawContent: buf,
      scope: requestValid.scope,
      sessionId: requestValid.session_id,
      engineSelection: { engineFlag: 'rtk' },
      outputFilter: input.createOutputFilter('rtk'),
      modelProfile: requestValid.model_profile,
      blobStore: input.blobStore,
      store: input.store,
      tokenCounter: input.tokenCounter,
      nowIso: runTimestamp,
    });
    rtkRaw += res.raw_tokens;
    rtkFiltered += res.filtered_tokens;
  }
  const rtkMs = Number((performance.now() - rtkStart).toFixed(3));

  // 3. Garantir janela temporal válida para checkpoint & restore usando o relógio do workload.
  const baseMs = Date.parse(runTimestamp);
  const activeAuth: TaskAuthorizationPayload = {
    ...baseAuth,
    scope: requestValid.scope,
    status: 'active',
    issued_at: new Date(baseMs - 60_000).toISOString(),
    expires_at: new Date(baseMs + 3_600_000).toISOString(),
  };

  let telemetryEventsEmitted = 0;
  const cpStart = performance.now();
  const cp = await createCheckpoint({
    checkpointId: `cp-bench-${requestValid.session_id}-r${projection.revision}`,
    sessionId: requestValid.session_id,
    scope: requestValid.scope,
    expectedRevision: projection.revision,
    authorization: activeAuth,
    completedSideEffectIds: ['bench-fx-01'],
    availableB: projection.budget.available_b,
    nowIso: runTimestamp,
    validator: input.validator,
    store: input.store,
    mutex,
    telemetrySink: input.telemetrySink,
    telemetryEventId: `met-bench-cp-${requestValid.session_id}-${runTimestamp}`,
  });
  const cpMs = Number((performance.now() - cpStart).toFixed(3));
  if (input.telemetrySink) telemetryEventsEmitted += 1;

  // 4. Etapa restore válido (com autorização ativa)
  let restoreAttempts = 0;
  let successfulRestores = 0;
  const rsStart = performance.now();
  restoreAttempts += 1;
  await restoreSession({
    checkpointId: cp.checkpoint_id,
    scope: requestValid.scope,
    authorization: activeAuth,
    expectedRevision: cp.revision,
    allowSideEffects: false,
    availableB: projection.budget.available_b,
    nowIso: runTimestamp,
    validator: input.validator,
    store: input.store,
    mutex,
    telemetrySink: input.telemetrySink,
    telemetryEventId: `met-bench-rs-${requestValid.session_id}-${runTimestamp}`,
  });
  successfulRestores += 1;
  const rsMs = Number((performance.now() - rsStart).toFixed(3));
  if (input.telemetrySink) telemetryEventsEmitted += 1;

  // 5. Cenário de revogação (session-revocation-02.json)
  const revokedDigest =
    revocationTrace.events.find((e) => typeof e.task_revision_digest === 'string')
      ?.task_revision_digest ?? activeAuth.task_revision_digest;
  const revokedAuth: TaskAuthorizationPayload = {
    ...activeAuth,
    task_revision_digest: revokedDigest,
    status: 'revoked',
  };

  let revocationBlocked = false;
  restoreAttempts += 1;
  try {
    await restoreSession({
      checkpointId: cp.checkpoint_id,
      scope: requestValid.scope,
      authorization: revokedAuth,
      expectedRevision: cp.revision,
      allowSideEffects: false,
      availableB: projection.budget.available_b,
      nowIso: runTimestamp,
      validator: input.validator,
      store: input.store,
      mutex,
    });
    successfulRestores += 1;
  } catch (err: unknown) {
    if (
      err instanceof DomainDecisionError &&
      err.exitCode === EXIT_CODES.BLOCKED_REQUIRED_CONTEXT &&
      err.payload['reason'] === 'authorization_revoked' &&
      err.payload['side_effects_replayed'] === 0
    ) {
      revocationBlocked = true;
    } else {
      throw err;
    }
  }

  const blobStats = input.blobStore.getStats?.();
  const dedupHitRate: ObservableNumber = blobStats ? blobStats.dedup_hit_rate : 'UNKNOWN';
  const ntfsRetryCount = blobStats ? blobStats.ntfs_retry_count : 0;

  const mem = observeRuntime ? process.memoryUsage() : undefined;
  const totalMs = Number((performance.now() - totalStart).toFixed(3));

  const report: BenchmarkReport = {
    schema: 'aether.BenchmarkReport/v1',
    run_timestamp: runTimestamp,
    determinism: 'D3',
    workload_fixtures: [...WORKLOAD_OUTPUT_FILES, ...WORKLOAD_SESSION_FILES],
    metrics: {
      active_tokens: projection.budget.used_tokens,
      lacuna_tokens: projection.budget.lacuna_free_tokens,
      cache_read: 'UNKNOWN',
      cache_write: 'UNKNOWN',
      restore_count: successfulRestores,
      restore_rate:
        restoreAttempts > 0 ? Number((successfulRestores / restoreAttempts).toFixed(4)) : 'UNKNOWN',
      latency_ms: observeRuntime ? toObservableNumber(totalMs) : 'UNKNOWN',
      stage_latency_ms: {
        admit: observeRuntime ? toObservableNumber(admitMs) : 'UNKNOWN',
        filter_snip: observeRuntime ? toObservableNumber(snipMs) : 'UNKNOWN',
        filter_rtk: observeRuntime ? toObservableNumber(rtkMs) : 'UNKNOWN',
        checkpoint: observeRuntime ? toObservableNumber(cpMs) : 'UNKNOWN',
        restore: observeRuntime ? toObservableNumber(rsMs) : 'UNKNOWN',
      },
      memory: {
        rss_bytes: observeRuntime ? toObservableInt(mem?.rss) : 'UNKNOWN',
        heap_used_bytes: observeRuntime ? toObservableInt(mem?.heapUsed) : 'UNKNOWN',
      },
      output_reduction: {
        snip: {
          raw_tokens: snipRaw,
          filtered_tokens: snipFiltered,
          reduction_ratio: computeReductionRatio(snipRaw, snipFiltered),
        },
        rtk: {
          raw_tokens: rtkRaw,
          filtered_tokens: rtkFiltered,
          reduction_ratio: computeReductionRatio(rtkRaw, rtkFiltered),
        },
      },
      dedup_hit_rate: dedupHitRate,
      ntfs_retry_count: ntfsRetryCount,
      revocation_blocked: revocationBlocked,
      side_effects_replayed: 0,
    },
    otel_mapping: OTEL_SEMANTIC_MAPPING,
    telemetry_events_emitted: telemetryEventsEmitted,
  };

  assertValidBenchmarkReport(report);
  return report;
}
