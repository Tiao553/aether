import { createHash } from 'node:crypto';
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
import { planLargeArtifactAdmission } from '../domain/large-artifact.js';
import type {
  AdmittedContextItem,
  ContextItemDraft,
  ContextLayer,
  ScopeRef,
  WindowState,
} from '../domain/layers.js';
import { compareCodeUnits } from '../domain/prefix-stability.js';
import { computeProportionalBudget } from '../domain/proportional-budget.js';
import { rankByRelevanceD3, SCORING_VERSION } from '../domain/relevance.js';
import { chunkContentStructurally } from '../domain/structural-chunker.js';
import { createInitialTcpWindowState } from '../domain/tcp-aimd-window.js';
import { computeBudgetLimits, type ModelProfile } from '../domain/token-budget.js';
import { formatArtifactUri, type BlobGetResult, type BlobPutResult, type BlobStorePort } from '../ports/blob-store.js';
import type { ContextMaterializer } from '../ports/context-materializer.js';
import type { ContextProvider, ProviderArtifact } from '../ports/context-provider.js';
import type { OutputFilter, OutputFilterEngine } from '../ports/output-filter.js';
import type { SqliteStorePort } from '../ports/sqlite-store.js';
import type { ObservableInt, ObservableNumber, TelemetrySinkPort } from '../ports/telemetry-sink.js';
import type { TokenCounter } from '../ports/token-counter.js';
import { admitContext, type ContextRequestPayload } from './admit.js';
import { assertValidNowIso, createCheckpoint } from './checkpoint.js';
import { composeProjection } from './compose.js';
import { materializeAndValidateContext } from './context-materializer.js';
import { runMicroFold } from './micro-fold.js';
import { filterOutput } from './output-offload.js';
import { assertValidBenchmarkReport } from './r4-schemas.js';
import { restoreSession } from './restore.js';
import { SessionMutex } from './session-mutex.js';
import { maintainWindow } from './window-control.js';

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

export type ComparativeStrategyId =
  | 'global_ceiling'
  | 'aimd_enforced'
  | 'proportional_budget'
  | 'proportional_plus_relevance';

export interface PressureReplayTransition {
  readonly turn: number;
  readonly event: string;
  readonly window_state: WindowState;
  readonly action: string;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly used_tokens: number;
  readonly micro_folded: boolean;
  readonly cache_prefix_intact: boolean;
}

export interface ComparativeStrategyEntry {
  readonly strategy: ComparativeStrategyId;
  readonly dimensions: {
    readonly active_tokens: { readonly origin: 'estimated'; readonly total_tokens: number };
    readonly layer_tokens: {
      readonly origin: 'estimated';
      readonly L0: number;
      readonly L1: number;
      readonly L2: number;
      readonly L3: number;
    };
    readonly lacuna_and_pressure: {
      readonly origin: 'estimated';
      readonly available_b: number;
      readonly lacuna_free_tokens: number;
      readonly pressure_ratio: number;
      readonly cwnd_l3_violations: number;
    };
    readonly output_reduction: {
      readonly origin: 'estimated';
      readonly snip_ratio: number;
      readonly rtk_ratio: number;
    };
    readonly restore_activity: {
      readonly origin: 'observed';
      readonly restore_count: ObservableInt;
      readonly restore_rate: ObservableNumber;
    };
    readonly freshness_and_revocation: {
      readonly origin: 'observed';
      readonly revocation_blocked: boolean;
      readonly stale_items_reconciled: number;
      readonly side_effects_replayed: 0;
    };
    readonly internal_prefix_stability: { readonly origin: 'observed'; readonly intact: boolean };
    readonly materialized_prefix_stability: {
      readonly origin: 'simulated';
      readonly intact: boolean;
      readonly drift_causes: readonly string[];
    };
    readonly provider_cache_effectiveness: {
      readonly origin: 'UNKNOWN';
      readonly cache_read: 'UNKNOWN';
      readonly cache_write: 'UNKNOWN';
    };
    readonly selection_quality: {
      readonly origin: 'simulated';
      readonly critical_recall: number;
      readonly scoring_version: string;
    };
    readonly large_artifact_coverage: {
      readonly origin: 'observed';
      readonly processed: number;
      readonly pending: number;
      readonly invalidated: number;
      readonly full_analysis_complete: boolean;
    };
    readonly local_operational_cost: {
      readonly origin: 'observed';
      readonly cold_start_ms: ObservableNumber;
      readonly total_latency_ms: ObservableNumber;
      readonly p95_stage_latency_ms: ObservableNumber;
      readonly rss_bytes: ObservableInt;
      readonly heap_used_bytes: ObservableInt;
      readonly ntfs_retry_count: number;
      readonly dedup_hit_rate: ObservableNumber;
    };
  };
}

export interface ComparativeBenchmarkReport {
  readonly schema: 'aether.ComparativeBenchmarkReport/v1';
  readonly run_timestamp: string;
  readonly determinism: 'D3';
  readonly workload_fixtures: readonly string[];
  readonly strategies: readonly ComparativeStrategyEntry[];
  readonly pressure_replay: {
    readonly turns_executed: number;
    readonly peak_window_state: WindowState;
    readonly final_window_state: WindowState;
    readonly micro_fold_count: number;
    readonly initial_cwnd_l3: number;
    readonly min_cwnd_l3: number;
    readonly final_cwnd_l3: number;
    readonly final_ssthresh_l3: number;
    readonly available_b_persisted: number | null;
    readonly prefix_intact: boolean;
    readonly transitions: readonly PressureReplayTransition[];
  };
  readonly comparison_summary: {
    readonly cwnd_l3_violations_baseline: number;
    readonly cwnd_l3_violations_aimd: number;
    readonly strategy_order: readonly ComparativeStrategyId[];
  };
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
  readonly skipPressureReplay?: boolean | undefined;
}

export interface RunComparativeBenchmarkInput extends RunBenchmarkInput {
  readonly materializer: ContextMaterializer;
  readonly createStore?: ((tag: string) => SqliteStorePort) | undefined;
  readonly coldStartMs?: number | undefined;
}

interface SessionPressureTurn {
  readonly turn: number;
  readonly event: string;
  readonly expected_revision: number;
  readonly layer: ContextLayer;
  readonly tokens: number;
  readonly artifact?: string;
  readonly expected_cache_prefix_intact?: boolean;
  readonly expected_state?: string;
}

interface SessionPressureTrace {
  readonly trace_id: string;
  readonly model_profile: ModelProfile;
  readonly scope: ScopeRef;
  readonly turns: readonly SessionPressureTurn[];
}

export interface PressureReplayResult {
  readonly turnsExecuted: number;
  readonly finalRevision: number;
  readonly peakWindowState: WindowState;
  readonly finalWindowState: WindowState;
  readonly microFoldCount: number;
  readonly initialCwndL3: number;
  readonly minCwndL3: number;
  readonly finalCwndL3: number;
  readonly finalSsthreshL3: number;
  readonly availableBPersisted: number | null;
  readonly prefixIntact: boolean;
  readonly cwndL3Violations: number;
  readonly finalLayerTokens: {
    readonly L0: number;
    readonly L1: number;
    readonly L2: number;
    readonly L3: number;
  };
  readonly lastOmissionCount: number;
  readonly transitions: readonly PressureReplayTransition[];
}

const WORKLOAD_OUTPUT_FILES = ['pytest-fail.log', 'tsc-fail.log', 'git-diff.log'] as const;
const WORKLOAD_SESSION_FILES = ['session-pressure-01.json', 'session-revocation-02.json'] as const;

const WINDOW_STATE_SEVERITY: Readonly<Record<WindowState, number>> = {
  FLOW_NORMAL: 0,
  MICRO_PRESSURE: 1,
  COMPACTION: 2,
  CRITICAL: 3,
};

function maxWindowState(a: WindowState, b: WindowState): WindowState {
  return WINDOW_STATE_SEVERITY[b] > WINDOW_STATE_SEVERITY[a] ? b : a;
}

class InMemoryBlobStore implements BlobStorePort {
  private readonly blobs = new Map<string, Buffer>();
  private putTotal = 0;
  private putDedup = 0;

  put(raw: Buffer): BlobPutResult {
    const sha256 = createHash('sha256').update(raw).digest('hex');
    const uri = formatArtifactUri(sha256);
    const existed = this.blobs.has(sha256);
    this.putTotal += 1;
    if (existed) {
      this.putDedup += 1;
    } else {
      this.blobs.set(sha256, Buffer.from(raw));
    }
    return {
      artifact_uri: uri,
      sha256,
      byte_size: raw.byteLength,
      blob_rel_path: `memory/${sha256.slice(0, 2)}/${sha256}.blob`,
      deduplicated: existed,
    };
  }

  get(artifactUri: string): BlobGetResult {
    const sha256 = artifactUri.replace('artifact://sha256/', '');
    const content = this.blobs.get(sha256);
    if (!content) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Blob em memória não encontrado: ${artifactUri}`,
      );
    }
    return { artifact_uri: artifactUri, sha256, byte_size: content.byteLength, content };
  }

  cleanupOrphanTemps(): number {
    return 0;
  }

  getStats() {
    return {
      put_total: this.putTotal,
      put_dedup_hits: this.putDedup,
      ntfs_retry_count: 0,
      dedup_hit_rate:
        this.putTotal > 0 ? Number((this.putDedup / this.putTotal).toFixed(4)) : ('UNKNOWN' as const),
    };
  }
}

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

function resolveTraceArtifactPath(fixturesRootDir: string, artifactPath: string): string {
  const normalized = artifactPath.replace(/^tests\/fixtures\//, '');
  return join(fixturesRootDir, normalized);
}

function sha256PrefixedHex(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function p95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1));
  return Number((sorted[idx] ?? 0).toFixed(3));
}

const DETERMINISTIC_PAD_LINE =
  'a b c d e f g h i j k l m n o p q r s t u v w x y z 0 1 2 3 4 5 6 7 8 9 a b c d e f g h i j k l m n o p q r s t u v w x y z\n';

/**
 * Escala deterministicamente o conteúdo de um turno para atingir aproximadamente `targetTokens`
 * usando o `tokenCounter` real em O(1), preservando o conteúdo real do artefato na cabeça.
 */
function buildScaledTurnText(
  baseText: string,
  targetTokens: number,
  tokenCounter: TokenCounter,
  profile: ModelProfile,
  padTokensPerLine?: number,
): string {
  if (targetTokens <= 0) return '';
  const header = baseText.trim().length > 0 ? `${baseText.trim()}\n` : 'synthetic_turn_payload\n';
  const headerTokens = tokenCounter.count(header, profile);
  if (headerTokens >= targetTokens) {
    if (headerTokens <= targetTokens * 1.05) {
      return header;
    }
    const ratio = targetTokens / Math.max(1, headerTokens);
    return header.slice(0, Math.max(1, Math.floor(header.length * ratio)));
  }

  const remaining = targetTokens - headerTokens;
  const padTokens = Math.max(1, padTokensPerLine ?? tokenCounter.count(DETERMINISTIC_PAD_LINE, profile));
  // CalibratedLexicalTokenCounter é linear em repetições de linhas idênticas: 1 única repetição exata evita re-scan de 400KB.
  const repeats = Math.max(1, Math.ceil(remaining / padTokens));
  return `${header}${DETERMINISTIC_PAD_LINE.repeat(repeats)}`;
}

/**
 * BL-R4-01: Executa replay real de 5 turnos de `session-pressure-01.json`
 * via `admitContext` + `maintainWindow`, escalando deterministicamente os payloads
 * para `turn.tokens` de modo que o Turno 4 entre em `MICRO_PRESSURE`, acione `micro_fold`
 * e reduza `cwnd_l3`/`ssthresh_l3`, sem mascarar `available_b`.
 */
export async function replaySessionPressureTrace(input: {
  readonly trace: SessionPressureTrace;
  readonly baseRequest: ContextRequestPayload;
  readonly fixturesRootDir: string;
  readonly runTimestamp: string;
  readonly validator: ContractValidator;
  readonly store: SqliteStorePort;
  readonly blobStore: BlobStorePort;
  readonly tokenCounter: TokenCounter;
  readonly baseProviders: readonly ContextProvider[];
  readonly outputFilter: OutputFilter;
  readonly sessionId: string;
  readonly enforceCwndOverride?: number | undefined;
  readonly scoreItem?: ((item: AdmittedContextItem) => number) | undefined;
}): Promise<PressureReplayResult> {
  const mutex = new SessionMutex();
  const initialTcp = createInitialTcpWindowState(input.trace.model_profile);
  const padTokensPerLine = Math.max(
    1,
    input.tokenCounter.count(DETERMINISTIC_PAD_LINE, input.trace.model_profile),
  );
  const replayArtifacts: ProviderArtifact[] = [];
  const transitions: PressureReplayTransition[] = [];
  let cwndL3Violations = 0;
  let lastOmissionCount = 0;
  let prefixIntact = true;
  let peakWindowState: WindowState = 'FLOW_NORMAL';
  let finalWindowState: WindowState = 'FLOW_NORMAL';
  let microFoldCount = 0;
  let minCwndL3 = initialTcp.cwnd_l3;
  let turnsExecuted = 0;

  for (const turn of input.trace.turns) {
    const turnRef = `turn:pressure-${turn.turn}`;
    if (turn.tokens > 0) {
      const baseText = turn.artifact
        ? readTextFixture(resolveTraceArtifactPath(input.fixturesRootDir, turn.artifact))
        : `Synthetic replay content for turn ${turn.turn} (${turn.event})`;
      const scaledText = buildScaledTurnText(
        baseText,
        turn.tokens,
        input.tokenCounter,
        input.trace.model_profile,
        padTokensPerLine,
      );
      const isUntrusted = turn.layer === 'L2' || turn.layer === 'L3';
      replayArtifacts.push({
        item_id: `replay-t${turn.turn}`,
        ref: turnRef,
        layer: turn.layer,
        producer: 'benchmark-replay',
        origin: `trace:${input.trace.trace_id}:turn:${turn.turn}`,
        source_revision: `v${turn.turn}`,
        digest: sha256PrefixedHex(`${turn.turn}:${scaledText.length}:${scaledText.slice(0, 256)}`),
        scope: input.trace.scope,
        untrusted_data: isUntrusted,
        validity: 'current',
        content: {
          turn: turn.turn,
          event: turn.event,
          text: scaledText,
          untrusted_data: isUntrusted,
        },
      });
    }

    const dynamicProvider: ContextProvider = {
      name: 'pressure-replay',
      required: false,
      refPrefixes: ['turn:'],
      async discover() {
        return { artifacts: [...replayArtifacts], omissions: [] };
      },
    };

    const currentSession = input.store.getSession(input.sessionId);
    const expectedRev = currentSession?.revision ?? 0;

    const req: ContextRequestPayload = {
      schema: 'aether.ContextRequest/v1',
      request_id: `req-pressure-t${turn.turn}`,
      session_id: input.sessionId,
      harness: input.baseRequest.harness,
      scope: input.trace.scope,
      model_profile: input.trace.model_profile,
      required_refs: input.baseRequest.required_refs,
      expected_revision: expectedRev,
    };

    // Em eventos `post.tool`, o output bruto entra em L3 (ate available_b) antes de `maintainWindow`
    // aplicar micro_fold e reduzir cwnd_l3; em turnos de projeção (`session.start`, `pre.prompt`, `pre.model`),
    // `admitContext` impõe `cwnd_l3` estritamente.
    const isPostToolCapture = turn.event === 'post.tool' && turn.tokens > 0;
    const winBeforeAdmit = input.store.getWindowState?.(input.sessionId);
    const cwndCapBeforeAdmit =
      input.enforceCwndOverride ?? winBeforeAdmit?.cwnd_l3 ?? initialTcp.cwnd_l3;

    const proj = await admitContext({
      request: req,
      validator: input.validator,
      store: input.store,
      providers: [...input.baseProviders, dynamicProvider],
      tokenCounter: input.tokenCounter,
      mutex,
      nowIso: input.runTimestamp,
      allowL3UpToAvailableB: isPostToolCapture,
    });

    lastOmissionCount = proj.omissions.length;
    if (!proj.budget.cache_prefix_intact) {
      prefixIntact = false;
    }

    if (!isPostToolCapture) {
      const l3AfterAdmit = input.store
        .getSessionItems(input.sessionId)
        .filter((i) => i.layer === 'L3')
        .reduce((acc, i) => acc + i.tokens, 0);
      if (l3AfterAdmit > cwndCapBeforeAdmit) {
        cwndL3Violations += 1;
      }
    }

    const maint = await maintainWindow({
      sessionId: input.sessionId,
      scope: input.trace.scope,
      modelProfile: input.trace.model_profile,
      expectedRevision: proj.revision,
      outputFilter: input.outputFilter,
      safeBoundary: turn.turn === input.trace.turns.length,
      store: input.store,
      blobStore: input.blobStore,
      tokenCounter: input.tokenCounter,
      mutex,
      ...(input.scoreItem ? { scoreItem: input.scoreItem } : {}),
      nowIso: input.runTimestamp,
    });

    const winAfterMaintain = input.store.getWindowState?.(input.sessionId);
    const turnCwnd = winAfterMaintain?.cwnd_l3 ?? initialTcp.cwnd_l3;
    const turnSsthresh = winAfterMaintain?.ssthresh_l3 ?? initialTcp.ssthresh_l3;
    const microFolded = maint.transform_lineage === 'D3_TCP_MICRO_FOLD';

    if (microFolded) {
      microFoldCount += 1;
    }
    if (turnCwnd < minCwndL3) {
      minCwndL3 = turnCwnd;
    }
    peakWindowState = maxWindowState(peakWindowState, maint.window_state);
    finalWindowState = maint.window_state;
    if (!maint.cache_prefix_intact) {
      prefixIntact = false;
    }

    transitions.push({
      turn: turn.turn,
      event: turn.event,
      window_state: maint.window_state,
      action: maint.action,
      cwnd_l3: turnCwnd,
      ssthresh_l3: turnSsthresh,
      used_tokens: maint.budget.used_tokens,
      micro_folded: microFolded,
      cache_prefix_intact: maint.cache_prefix_intact,
    });

    turnsExecuted += 1;
  }

  const finalItems = input.store.getSessionItems(input.sessionId);
  const finalSession = input.store.getSession(input.sessionId);
  const finalWindow = input.store.getWindowState?.(input.sessionId);
  const finalLayerTokens = { L0: 0, L1: 0, L2: 0, L3: 0 };
  for (const item of finalItems) {
    finalLayerTokens[item.layer] += item.tokens;
  }

  return {
    turnsExecuted,
    finalRevision: finalSession?.revision ?? 0,
    peakWindowState,
    finalWindowState,
    microFoldCount,
    initialCwndL3: initialTcp.cwnd_l3,
    minCwndL3,
    finalCwndL3: finalWindow?.cwnd_l3 ?? initialTcp.cwnd_l3,
    finalSsthreshL3: finalWindow?.ssthresh_l3 ?? initialTcp.ssthresh_l3,
    availableBPersisted: finalWindow?.available_b ?? null,
    prefixIntact,
    cwndL3Violations,
    finalLayerTokens,
    lastOmissionCount,
    transitions,
  };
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
  const pressureTrace = readJsonFixture<SessionPressureTrace>(
    join(sessionsDir, 'session-pressure-01.json'),
  );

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

  // 1b. BL-R4-01: Replay real de 5 turnos de session-pressure-01.json em sessão/blob isolados
  if (!input.skipPressureReplay) {
    await replaySessionPressureTrace({
      trace: pressureTrace,
      baseRequest: requestValid,
      fixturesRootDir: input.fixturesRootDir,
      runTimestamp,
      validator: input.validator,
      store: input.store,
      blobStore: new InMemoryBlobStore(),
      tokenCounter: input.tokenCounter,
      baseProviders: input.providers,
      outputFilter: input.createOutputFilter('snip'),
      sessionId: `${requestValid.session_id}-pressure-replay`,
    });
  }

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

function computeRecallForOrderedIds(
  orderedItems: readonly { readonly id: string; readonly tokens: number }[],
  criticalIds: ReadonlySet<string>,
  tokenBudget: number,
): number {
  if (criticalIds.size === 0) return 1;
  const selected = new Set<string>();
  let used = 0;
  for (const item of orderedItems) {
    if (selected.size > 0 && used + item.tokens > tokenBudget) {
      break;
    }
    selected.add(item.id);
    used += item.tokens;
    if (used >= tokenBudget) break;
  }
  let hits = 0;
  for (const id of criticalIds) {
    if (selected.has(id)) hits += 1;
  }
  return Number((hits / criticalIds.size).toFixed(4));
}

async function runStaleReconciliationProbe(input: {
  readonly baseRequest: ContextRequestPayload;
  readonly runTimestamp: string;
  readonly validator: ContractValidator;
  readonly store: SqliteStorePort;
  readonly tokenCounter: TokenCounter;
  readonly baseProviders: readonly ContextProvider[];
  readonly sessionId: string;
}): Promise<number> {
  const mutex = new SessionMutex();
  let currentRev: 'v1' | 'v2' = 'v1';
  const probeRef = 'contribution:bench-reconcile-01';
  const digestV1 = sha256PrefixedHex('bench-reconcile-payload-v1');
  const digestV2 = sha256PrefixedHex('bench-reconcile-payload-v2-updated');

  const dynamicProvider: ContextProvider = {
    name: 'bench-stale-probe',
    required: false,
    refPrefixes: ['contribution:bench-reconcile-'],
    async discover() {
      const isV2 = currentRev === 'v2';
      return {
        artifacts: [
          {
            item_id: isV2 ? 'probe-reconcile-v2' : 'probe-reconcile-v1',
            ref: probeRef,
            layer: 'L2',
            producer: 'metis',
            origin: 'metis:bench/reconcile',
            source_revision: currentRev,
            digest: isV2 ? digestV2 : digestV1,
            scope: input.baseRequest.scope,
            untrusted_data: true,
            validity: 'current',
            content: { revision: currentRev, note: isV2 ? 'fresh v2' : 'stale v1' },
          },
        ],
        omissions: [],
      };
    },
  };

  const p1 = await admitContext({
    request: {
      ...input.baseRequest,
      request_id: 'req-stale-probe-1',
      session_id: input.sessionId,
      expected_revision: 0,
    },
    validator: input.validator,
    store: input.store,
    providers: [...input.baseProviders, dynamicProvider],
    tokenCounter: input.tokenCounter,
    mutex,
    nowIso: input.runTimestamp,
  });

  currentRev = 'v2';
  await admitContext({
    request: {
      ...input.baseRequest,
      request_id: 'req-stale-probe-2',
      session_id: input.sessionId,
      expected_revision: p1.revision,
    },
    validator: input.validator,
    store: input.store,
    providers: [...input.baseProviders, dynamicProvider],
    tokenCounter: input.tokenCounter,
    mutex,
    nowIso: input.runTimestamp,
  });

  const live = input.store.getSessionItems(input.sessionId);
  const reconciled = live.find(
    (item) => item.ref === probeRef && item.source_revision === 'v2' && item.digest === digestV2,
  );
  return reconciled ? 1 : 0;
}

/**
 * Seção 10: Avaliação comparativa determinística (D3) das 4 estratégias × 12 dimensões.
 * Executa cada estratégia independentemente e preserva `"UNKNOWN"` sem coerção para `0`.
 */
export async function runComparativeBenchmark(
  input: RunComparativeBenchmarkInput,
): Promise<ComparativeBenchmarkReport> {
  const initStart = performance.now();
  const runTimestamp = assertValidNowIso(input.nowIso ?? new Date().toISOString());
  const observeRuntime = input.observeRuntimeMetrics ?? true;

  const sessionsDir = join(input.fixturesRootDir, 'sessions');
  const r1Dir = join(input.fixturesRootDir, 'r1');
  const outputsDir = join(input.fixturesRootDir, 'outputs');

  const requestValid = readJsonFixture<ContextRequestPayload>(join(r1Dir, 'request-valid.json'));
  const pressureTrace = readJsonFixture<SessionPressureTrace>(
    join(sessionsDir, 'session-pressure-01.json'),
  );
  const pytestText = readTextFixture(join(outputsDir, 'pytest-fail.log'));
  const tscText = readTextFixture(join(outputsDir, 'tsc-fail.log'));
  const diffText = readTextFixture(join(outputsDir, 'git-diff.log'));

  const measuredColdStartMs =
    input.coldStartMs !== undefined
      ? input.coldStartMs
      : Number((performance.now() - initStart).toFixed(3));

  const baseReport = await runBenchmark({ ...input, skipPressureReplay: true });

  const strategyOrder: readonly ComparativeStrategyId[] = [
    'global_ceiling',
    'aimd_enforced',
    'proportional_budget',
    'proportional_plus_relevance',
  ];

  // Probe real v1 -> v2 para stale_items_reconciled (observado no SQLite).
  const reconcileStore = input.createStore?.('reconcile') ?? input.store;
  const shouldCloseReconcile = input.createStore !== undefined;
  let staleItemsReconciled = 0;
  try {
    staleItemsReconciled = await runStaleReconciliationProbe({
      baseRequest: requestValid,
      runTimestamp,
      validator: input.validator,
      store: reconcileStore,
      tokenCounter: input.tokenCounter,
      baseProviders: input.providers,
      sessionId: `${requestValid.session_id}-cmp-reconcile`,
    });
  } finally {
    if (shouldCloseReconcile) {
      reconcileStore.close();
    }
  }

  // Chunks estruturais com evidência crítica (`PermissionError`) posicionada após diff/tsc
  // para medir recall posicional FIFO vs. relevância D3 de forma genuína.
  const artifactDoc = `${diffText}\n${tscText}\n${pytestText}`;
  const chunkEntries = chunkContentStructurally({
    artifactId: 'bench-combined-logs',
    artifactRef: 'artifact:bench-logs',
    sourceRevision: 'v1',
    content: artifactDoc,
    profile: pressureTrace.model_profile,
    estimateTokens: (text) => input.tokenCounter.count(text, pressureTrace.model_profile),
    untrustedData: true,
  });
  const chunkDescriptors = chunkEntries.map((entry) => entry.descriptor);
  const chunkTexts = new Map(chunkEntries.map((entry) => [entry.descriptor.chunk_id, entry.text]));

  const relevanceQuery = 'PermissionError TaskAuthorization revoked';
  const relevanceRes = rankByRelevanceD3({
    query: relevanceQuery,
    scope: pressureTrace.scope,
    candidates: chunkEntries.map((entry, idx) => ({
      item_id: entry.descriptor.chunk_id,
      ref: entry.descriptor.restore_uri,
      layer: 'L3',
      scope: pressureTrace.scope,
      text: entry.text,
      source_revision: 'v1',
      digest: entry.descriptor.content_digest,
      validity: 'current',
      untrusted_data: true,
      estimated_tokens: entry.descriptor.estimated_tokens,
      turn_distance: idx,
    })),
  });

  const criticalChunkIds = new Set(
    chunkEntries
      .filter((entry) => entry.text.includes('PermissionError'))
      .map((entry) => entry.descriptor.chunk_id),
  );
  const totalChunkTokens = chunkEntries.reduce((sum, e) => sum + e.descriptor.estimated_tokens, 0);
  const tightSelectionBudget = Math.max(1, Math.floor(totalChunkTokens * 0.35));

  const fifoOrdered = chunkEntries.map((e) => ({
    id: e.descriptor.chunk_id,
    tokens: e.descriptor.estimated_tokens,
  }));
  const chunkTokenById = new Map(
    chunkEntries.map((e) => [e.descriptor.chunk_id, e.descriptor.estimated_tokens]),
  );
  const relevanceOrdered = relevanceRes.ranked.map((r) => ({
    id: r.item_id,
    tokens: chunkTokenById.get(r.item_id) ?? 1,
  }));

  const fifoCriticalRecall = computeRecallForOrderedIds(
    fifoOrdered,
    criticalChunkIds,
    tightSelectionBudget,
  );
  const relevanceCriticalRecall = computeRecallForOrderedIds(
    relevanceOrdered,
    criticalChunkIds,
    tightSelectionBudget,
  );

  // Estratégia 2: `aimd_enforced` — replay real de 5 turnos sob AIMD.
  const aimdStore = input.createStore?.('aimd') ?? input.store;
  const shouldCloseAimd = input.createStore !== undefined;
  let aimdReplay: PressureReplayResult;
  try {
    aimdReplay = await replaySessionPressureTrace({
      trace: pressureTrace,
      baseRequest: requestValid,
      fixturesRootDir: input.fixturesRootDir,
      runTimestamp,
      validator: input.validator,
      store: aimdStore,
      blobStore: new InMemoryBlobStore(),
      tokenCounter: input.tokenCounter,
      baseProviders: input.providers,
      outputFilter: input.createOutputFilter('snip'),
      sessionId: `${requestValid.session_id}-cmp-aimd`,
    });
  } finally {
    if (shouldCloseAimd) {
      aimdStore.close();
    }
  }

  // Estratégia 1: `global_ceiling` — executa composeProjection SEM cwndL3 contra o mesmo perfil/pressão.
  const limits = computeBudgetLimits(pressureTrace.model_profile);
  const globalL0Draft: ContextItemDraft = {
    item_id: 'global-l0',
    layer: 'L0',
    ref: 'turn:global-l0',
    producer: 'benchmark-global',
    origin: 'trace:global:l0',
    source_revision: 'v1',
    digest: sha256PrefixedHex('global-l0'),
    untrusted_data: false,
    mode: 'full',
    content: {
      text: buildScaledTurnText('L0 baseline', 1_200, input.tokenCounter, pressureTrace.model_profile),
    },
  };
  const globalL1Draft: ContextItemDraft = {
    item_id: 'global-l1',
    layer: 'L1',
    ref: 'turn:global-l1',
    producer: 'benchmark-global',
    origin: 'trace:global:l1',
    source_revision: 'v1',
    digest: sha256PrefixedHex('global-l1'),
    untrusted_data: false,
    mode: 'full',
    content: {
      text: buildScaledTurnText('L1 baseline', 6_400, input.tokenCounter, pressureTrace.model_profile),
    },
  };
  const globalL3A: ContextItemDraft = {
    item_id: 'global-l3-a',
    layer: 'L3',
    ref: 'turn:global-l3-a',
    producer: 'benchmark-global',
    origin: 'trace:global:l3-a',
    source_revision: 'v1',
    digest: sha256PrefixedHex('global-l3-a'),
    untrusted_data: true,
    mode: 'full',
    content: {
      text: buildScaledTurnText(pytestText, 28_000, input.tokenCounter, pressureTrace.model_profile),
    },
  };
  const globalL3B: ContextItemDraft = {
    item_id: 'global-l3-b',
    layer: 'L3',
    ref: 'turn:global-l3-b',
    producer: 'benchmark-global',
    origin: 'trace:global:l3-b',
    source_revision: 'v1',
    digest: sha256PrefixedHex('global-l3-b'),
    untrusted_data: true,
    mode: 'full',
    content: {
      text: buildScaledTurnText(tscText, 75_000, input.tokenCounter, pressureTrace.model_profile),
    },
  };
  const globalComposed = composeProjection({
    requestId: 'req-cmp-global-ceiling',
    currentRevision: 0,
    cwndL3: undefined,
    modelProfile: pressureTrace.model_profile,
    requiredRefs: [],
    existingItems: [],
    candidateDrafts: [globalL0Draft, globalL1Draft, globalL3A, globalL3B],
    initialOmissions: [],
    tokenCounter: input.tokenCounter,
  });
  const globalLayerTokens = { L0: 0, L1: 0, L2: 0, L3: 0 };
  if (globalComposed.kind === 'ok') {
    for (const item of globalComposed.admittedItems) {
      globalLayerTokens[item.layer] += item.tokens;
    }
  }
  const baselineViolations = globalLayerTokens.L3 > aimdReplay.minCwndL3 ? 1 : 0;

  // Estratégia 3: `proportional_budget` — orçamento proporcional (per_item) + projeção sob effective_l3_budget + plano sem query.
  const propBudgetInput = computeProportionalBudget({
    profile: pressureTrace.model_profile,
    layerTokens: {
      L0: globalLayerTokens.L0,
      L1: globalLayerTokens.L1,
      L2: aimdReplay.finalLayerTokens.L2,
      L3: 0,
    },
    framingMode: 'per_item',
    cwndL3: aimdReplay.finalCwndL3,
  });
  const propChunkDrafts: ContextItemDraft[] = chunkEntries.map((entry) => ({
    item_id: `prop-${entry.descriptor.chunk_id}`,
    layer: 'L3',
    ref: entry.descriptor.restore_uri,
    producer: 'benchmark-prop',
    origin: 'trace:proportional',
    source_revision: 'v1',
    digest: entry.descriptor.content_digest,
    untrusted_data: true,
    mode: 'full',
    content: { text: entry.text },
  }));
  const propComposed = composeProjection({
    requestId: 'req-cmp-proportional-budget',
    currentRevision: 0,
    cwndL3: propBudgetInput.effective_l3_budget,
    modelProfile: pressureTrace.model_profile,
    requiredRefs: [],
    existingItems: [],
    candidateDrafts: [globalL0Draft, globalL1Draft, ...propChunkDrafts],
    initialOmissions: [],
    tokenCounter: input.tokenCounter,
  });
  const propLayerTokens = { L0: 0, L1: 0, L2: 0, L3: 0 };
  if (propComposed.kind === 'ok') {
    for (const item of propComposed.admittedItems) {
      propLayerTokens[item.layer] += item.tokens;
    }
  }
  const propCwndViolations = propLayerTokens.L3 > propBudgetInput.effective_l3_budget ? 1 : 0;
  const propSnapshot = computeProportionalBudget({
    profile: pressureTrace.model_profile,
    layerTokens: propLayerTokens,
    framingMode: 'per_item',
    cwndL3: aimdReplay.finalCwndL3,
  });
  const propArtifactPlan = planLargeArtifactAdmission({
    planId: 'plan-bench-prop',
    artifactId: 'bench-combined-logs',
    artifactRef: 'artifact:bench-logs',
    sourceRevision: 'v1',
    origin: 'user_attachment',
    chunks: chunkDescriptors,
    chunkTexts,
    budgetSnapshot: propSnapshot,
    untrustedData: true,
  });

  // Estratégia 4: `proportional_plus_relevance` — `rankByRelevanceD3` + `runMicroFold` com `scoreItem` + plano focalizado.
  const relevanceScoreById = new Map(
    relevanceRes.ranked.map((entry) => [entry.item_id, entry.total_score]),
  );
  const relL0Tokens = globalLayerTokens.L0;
  const relL1Tokens = globalLayerTokens.L1;
  const relChunkItems: AdmittedContextItem[] = chunkEntries.map((entry, idx) => ({
    item_id: entry.descriptor.chunk_id,
    layer: 'L3',
    position: idx,
    ref: entry.descriptor.restore_uri,
    producer: 'benchmark-rel',
    origin: 'trace:proportional_plus_relevance',
    source_revision: 'v1',
    digest: entry.descriptor.content_digest,
    untrusted_data: true,
    tokens: entry.descriptor.estimated_tokens,
    mode: 'full',
    content: entry.text,
    admitted_revision: 1,
  }));
  const relPrefixItems: AdmittedContextItem[] = [
    {
      item_id: 'rel-l0',
      layer: 'L0',
      position: 0,
      ref: 'turn:rel-l0',
      producer: 'benchmark-rel',
      origin: 'trace:rel:l0',
      source_revision: 'v1',
      digest: sha256PrefixedHex('rel-l0'),
      untrusted_data: false,
      tokens: Math.min(400, relL0Tokens),
      mode: 'full',
      content: 'sealed L0',
      admitted_revision: 1,
    },
    {
      item_id: 'rel-l1',
      layer: 'L1',
      position: 0,
      ref: 'turn:rel-l1',
      producer: 'benchmark-rel',
      origin: 'trace:rel:l1',
      source_revision: 'v1',
      digest: sha256PrefixedHex('rel-l1'),
      untrusted_data: false,
      tokens: Math.min(400, relL1Tokens),
      mode: 'full',
      content: 'sealed L1',
      admitted_revision: 1,
    },
  ];
  const relTightInputLimit = Math.max(
    2_048,
    Math.floor((800 + totalChunkTokens) / 0.8),
  );
  const relFoldProfile: ModelProfile = {
    id: pressureTrace.model_profile.id,
    input_limit: relTightInputLimit,
    output_reserve: Math.floor(relTightInputLimit * 0.1),
    lacuna_ratio: pressureTrace.model_profile.lacuna_ratio,
  };
  const relFolded = runMicroFold({
    sessionId: `${requestValid.session_id}-cmp-rel`,
    scope: pressureTrace.scope,
    items: [...relPrefixItems, ...relChunkItems],
    modelProfile: relFoldProfile,
    previousWindowState: createInitialTcpWindowState(relFoldProfile),
    safeBoundary: true,
    blobStore: new InMemoryBlobStore(),
    outputFilter: input.createOutputFilter('snip'),
    tokenCounter: input.tokenCounter,
    scoreItem: (item) => relevanceScoreById.get(item.item_id) ?? 0,
    nowIso: runTimestamp,
  });
  const relPostFoldDrafts: ContextItemDraft[] = relFolded.nextItems
    .filter((item) => item.layer === 'L3')
    .map((item) => ({
      item_id: item.item_id,
      layer: item.layer,
      ref: item.ref,
      producer: item.producer,
      origin: item.origin,
      source_revision: item.source_revision,
      digest: item.digest,
      untrusted_data: item.untrusted_data,
      mode: item.mode,
      content: item.content,
    }));
  const relPostComposed = composeProjection({
    requestId: 'req-cmp-proportional-relevance',
    currentRevision: 0,
    cwndL3: relFolded.stepResult.next_state.cwnd_l3,
    modelProfile: pressureTrace.model_profile,
    requiredRefs: [],
    existingItems: [],
    candidateDrafts: [globalL0Draft, globalL1Draft, ...relPostFoldDrafts],
    initialOmissions: [],
    tokenCounter: input.tokenCounter,
  });
  const relLayerTokens = { L0: 0, L1: 0, L2: 0, L3: 0 };
  if (relPostComposed.kind === 'ok') {
    for (const item of relPostComposed.admittedItems) {
      relLayerTokens[item.layer] += item.tokens;
    }
  }
  const relCwndViolations =
    relLayerTokens.L3 > relFolded.stepResult.next_state.cwnd_l3 ? 1 : 0;
  const relSnapshot = computeProportionalBudget({
    profile: pressureTrace.model_profile,
    layerTokens: relLayerTokens,
    framingMode: 'per_item',
    cwndL3: relFolded.stepResult.next_state.cwnd_l3,
  });
  const relArtifactPlan = planLargeArtifactAdmission({
    planId: 'plan-bench-rel',
    artifactId: 'bench-combined-logs',
    artifactRef: 'artifact:bench-logs',
    sourceRevision: 'v1',
    origin: 'user_attachment',
    chunks: chunkDescriptors,
    chunkTexts,
    budgetSnapshot: relSnapshot,
    focusedQuery: relevanceQuery,
    untrustedData: true,
  });

  // Materialização simulada para a dimensão materialized_prefix_stability.
  const matBase = materializeAndValidateContext(
    {
      materializationId: 'mat-bench-1',
      sessionId: requestValid.session_id,
      requestId: 'req-bench-1',
      projectionRevision: 1,
      modelId: pressureTrace.model_profile.id,
      systemInstructions: 'Deterministic Aether system prompt.',
      toolSchemas: [{ name: 'read_file', parameters: { type: 'object' } }],
      internalPrefixDigest: sha256PrefixedHex('internal-prefix-bench'),
      internalPrefixIntact: aimdReplay.prefixIntact,
      messages: [
        { role: 'system', layer: 'system', content: 'CORE', untrusted_data: false },
        {
          role: 'user',
          layer: 'L0',
          ref: 'handoff:T-20261222-r0',
          source_revision: 'v1',
          content: 'handoff',
          untrusted_data: false,
        },
      ],
    },
    { materializer: input.materializer, validator: input.validator },
  );

  const stageLatencies = [
    baseReport.metrics.stage_latency_ms.admit,
    baseReport.metrics.stage_latency_ms.filter_snip,
    baseReport.metrics.stage_latency_ms.filter_rtk,
    baseReport.metrics.stage_latency_ms.checkpoint,
    baseReport.metrics.stage_latency_ms.restore,
  ].filter((v): v is number => typeof v === 'number');

  // Nunca coagir `"UNKNOWN"` para `0` quando `observeRuntimeMetrics: false`.
  const coldStartMs: ObservableNumber = observeRuntime
    ? toObservableNumber(measuredColdStartMs)
    : 'UNKNOWN';
  const totalLatencyMs: ObservableNumber = observeRuntime
    ? baseReport.metrics.latency_ms
    : 'UNKNOWN';
  const p95StageMs: ObservableNumber =
    observeRuntime && stageLatencies.length > 0 ? p95(stageLatencies) : 'UNKNOWN';
  const rssBytes: ObservableInt = observeRuntime
    ? baseReport.metrics.memory.rss_bytes
    : 'UNKNOWN';
  const heapUsedBytes: ObservableInt = observeRuntime
    ? baseReport.metrics.memory.heap_used_bytes
    : 'UNKNOWN';
  const dedupHitRate: ObservableNumber = baseReport.metrics.dedup_hit_rate;
  const restoreCount: ObservableInt = baseReport.metrics.restore_count;
  const restoreRate: ObservableNumber = baseReport.metrics.restore_rate;

  const strategyData: Readonly<
    Record<
      ComparativeStrategyId,
      {
        readonly layerTokens: { readonly L0: number; readonly L1: number; readonly L2: number; readonly L3: number };
        readonly availableB: number;
        readonly cwndL3Violations: number;
        readonly prefixIntact: boolean;
        readonly criticalRecall: number;
        readonly scoringVersion: string;
        readonly artifactPlan: typeof propArtifactPlan;
      }
    >
  > = {
    global_ceiling: {
      layerTokens: globalLayerTokens,
      availableB: limits.available_b,
      cwndL3Violations: baselineViolations,
      prefixIntact: globalComposed.kind === 'ok' ? globalComposed.projection.budget.cache_prefix_intact : false,
      criticalRecall: fifoCriticalRecall,
      scoringVersion: 'fifo_position',
      artifactPlan: propArtifactPlan,
    },
    aimd_enforced: {
      layerTokens: aimdReplay.finalLayerTokens,
      availableB: aimdReplay.availableBPersisted ?? limits.available_b,
      cwndL3Violations: aimdReplay.cwndL3Violations,
      prefixIntact: aimdReplay.prefixIntact,
      criticalRecall: fifoCriticalRecall,
      scoringVersion: 'fifo_position',
      artifactPlan: propArtifactPlan,
    },
    proportional_budget: {
      layerTokens: propLayerTokens,
      availableB: propSnapshot.available_b,
      cwndL3Violations: propCwndViolations,
      prefixIntact:
        propComposed.kind === 'ok' ? propComposed.projection.budget.cache_prefix_intact : false,
      criticalRecall: fifoCriticalRecall,
      scoringVersion: 'fifo_position',
      artifactPlan: propArtifactPlan,
    },
    proportional_plus_relevance: {
      layerTokens: relLayerTokens,
      availableB: relSnapshot.available_b,
      cwndL3Violations: relCwndViolations,
      prefixIntact:
        relFolded.cachePrefixIntact &&
        (relPostComposed.kind === 'ok'
          ? relPostComposed.projection.budget.cache_prefix_intact
          : false),
      criticalRecall: relevanceCriticalRecall,
      scoringVersion: SCORING_VERSION,
      artifactPlan: relArtifactPlan,
    },
  };

  const strategies: ComparativeStrategyEntry[] = strategyOrder.map((strategy) => {
    const data = strategyData[strategy];
    const totalTokens =
      data.layerTokens.L0 + data.layerTokens.L1 + data.layerTokens.L2 + data.layerTokens.L3;
    const lacunaFree = Math.max(0, data.availableB - totalTokens);
    const pressureRatio = Number((totalTokens / data.availableB).toFixed(6));

    return {
      strategy,
      dimensions: {
        active_tokens: { origin: 'estimated', total_tokens: totalTokens },
        layer_tokens: { origin: 'estimated', ...data.layerTokens },
        lacuna_and_pressure: {
          origin: 'estimated',
          available_b: data.availableB,
          lacuna_free_tokens: lacunaFree,
          pressure_ratio: pressureRatio,
          cwnd_l3_violations: data.cwndL3Violations,
        },
        output_reduction: {
          origin: 'estimated',
          snip_ratio: baseReport.metrics.output_reduction.snip.reduction_ratio,
          rtk_ratio: baseReport.metrics.output_reduction.rtk.reduction_ratio,
        },
        restore_activity: {
          origin: 'observed',
          restore_count: restoreCount,
          restore_rate: restoreRate,
        },
        freshness_and_revocation: {
          origin: 'observed',
          revocation_blocked: baseReport.metrics.revocation_blocked,
          stale_items_reconciled: staleItemsReconciled,
          side_effects_replayed: 0,
        },
        internal_prefix_stability: {
          origin: 'observed',
          intact: data.prefixIntact,
        },
        materialized_prefix_stability: {
          origin: 'simulated',
          intact: matBase.materialized_prefix_intact,
          drift_causes: [...matBase.drift_causes].sort(compareCodeUnits),
        },
        provider_cache_effectiveness: {
          origin: 'UNKNOWN',
          cache_read: 'UNKNOWN',
          cache_write: 'UNKNOWN',
        },
        selection_quality: {
          origin: 'simulated',
          critical_recall: data.criticalRecall,
          scoring_version: data.scoringVersion,
        },
        large_artifact_coverage: {
          origin: 'observed',
          processed: data.artifactPlan.coverage.processed_count,
          pending: data.artifactPlan.coverage.pending_count,
          invalidated: data.artifactPlan.coverage.invalidated_count,
          full_analysis_complete: data.artifactPlan.full_analysis_complete,
        },
        local_operational_cost: {
          origin: 'observed',
          cold_start_ms: coldStartMs,
          total_latency_ms: totalLatencyMs,
          p95_stage_latency_ms: p95StageMs,
          rss_bytes: rssBytes,
          heap_used_bytes: heapUsedBytes,
          ntfs_retry_count: baseReport.metrics.ntfs_retry_count,
          dedup_hit_rate: dedupHitRate,
        },
      },
    };
  });

  const report: ComparativeBenchmarkReport = {
    schema: 'aether.ComparativeBenchmarkReport/v1',
    run_timestamp: runTimestamp,
    determinism: 'D3',
    workload_fixtures: [...WORKLOAD_OUTPUT_FILES, ...WORKLOAD_SESSION_FILES],
    strategies,
    pressure_replay: {
      turns_executed: aimdReplay.turnsExecuted,
      peak_window_state: aimdReplay.peakWindowState,
      final_window_state: aimdReplay.finalWindowState,
      micro_fold_count: aimdReplay.microFoldCount,
      initial_cwnd_l3: aimdReplay.initialCwndL3,
      min_cwnd_l3: aimdReplay.minCwndL3,
      final_cwnd_l3: aimdReplay.finalCwndL3,
      final_ssthresh_l3: aimdReplay.finalSsthreshL3,
      available_b_persisted: aimdReplay.availableBPersisted,
      prefix_intact: aimdReplay.prefixIntact,
      transitions: aimdReplay.transitions,
    },
    comparison_summary: {
      cwnd_l3_violations_baseline: baselineViolations,
      cwnd_l3_violations_aimd: aimdReplay.cwndL3Violations,
      strategy_order: strategyOrder,
    },
  };

  const check = input.validator.validate('aether.ComparativeBenchmarkReport/v1', report);
  if (!check.valid) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Saída comparativa viola o contrato aether.ComparativeBenchmarkReport/v1.',
      check.errors.map((e) => ({
        instancePath: e.instancePath,
        keyword: e.keyword,
        message: e.message,
      })),
    );
  }

  return report;
}
