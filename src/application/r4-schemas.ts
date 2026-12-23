import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';

const SCOPE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['workspace_id', 'project_id', 'role'],
  properties: {
    workspace_id: { type: 'string', minLength: 1 },
    project_id: { type: 'string', minLength: 1 },
    role: { type: 'string', minLength: 1 },
  },
} as const;

const SHA256_PREFIXED_SCHEMA = {
  type: 'string',
  pattern: '^sha256:[0-9a-f]{64}$',
} as const;

const OBSERVABLE_INT_SCHEMA = {
  oneOf: [{ type: 'integer', minimum: 0 }, { const: 'UNKNOWN' }],
} as const;

const OBSERVABLE_NUMBER_SCHEMA = {
  oneOf: [{ type: 'number', minimum: 0 }, { const: 'UNKNOWN' }],
} as const;

const WINDOW_STATE_SCHEMA = {
  type: 'string',
  enum: ['FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION', 'CRITICAL'],
} as const;

export const CHECKPOINT_RESULT_V1_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://olimpo.aether/runtime/aether.checkpoint-result.v1.schema.json',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema',
    'checkpoint_id',
    'session_id',
    'scope',
    'revision',
    'window_state',
    'prefix_digest',
    'context_items_digest',
    'checkpoint_digest',
    'cwnd_l3',
    'ssthresh_l3',
    'lacuna_ratio',
    'authorization_id',
    'task_id',
    'task_revision_digest',
    'completed_side_effect_ids',
    'compaction_mode',
    'created_at',
  ],
  properties: {
    schema: { const: 'aether.CheckpointResult/v1' },
    checkpoint_id: { type: 'string', minLength: 1 },
    session_id: { type: 'string', minLength: 1 },
    scope: SCOPE_SCHEMA,
    revision: { type: 'integer', minimum: 0 },
    window_state: WINDOW_STATE_SCHEMA,
    prefix_digest: SHA256_PREFIXED_SCHEMA,
    context_items_digest: SHA256_PREFIXED_SCHEMA,
    checkpoint_digest: SHA256_PREFIXED_SCHEMA,
    cwnd_l3: { type: 'integer', minimum: 0 },
    ssthresh_l3: { type: 'integer', minimum: 0 },
    lacuna_ratio: { type: 'number', minimum: 0.05, maximum: 0.8 },
    authorization_id: { type: 'string', minLength: 1 },
    task_id: { type: 'string', minLength: 1 },
    task_revision_digest: SHA256_PREFIXED_SCHEMA,
    completed_side_effect_ids: { type: 'array', items: { type: 'string', minLength: 1 } },
    compaction_mode: { const: 'D3' },
    created_at: { type: 'string', format: 'date-time' },
  },
} as const;

export const RESTORE_RESULT_V1_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://olimpo.aether/runtime/aether.restore-result.v1.schema.json',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema',
    'status',
    'checkpoint_id',
    'session_id',
    'scope',
    'revision',
    'window_state',
    'prefix_digest',
    'context_items_digest',
    'checkpoint_digest',
    'cwnd_l3',
    'ssthresh_l3',
    'lacuna_ratio',
    'authorization_id',
    'authorization_status',
    'task_id',
    'task_revision_digest',
    'cache_prefix_intact',
    'allow_side_effects',
    'side_effects_replayed',
    'skipped_side_effect_ids',
    'compaction_mode',
    'restored_at',
  ],
  properties: {
    schema: { const: 'aether.RestoreResult/v1' },
    status: { type: 'string', enum: ['restored', 'blocked', 'conflict'] },
    reason: { type: 'string', minLength: 1 },
    checkpoint_id: { type: 'string', minLength: 1 },
    session_id: { type: 'string', minLength: 1 },
    scope: SCOPE_SCHEMA,
    revision: { type: 'integer', minimum: 0 },
    window_state: WINDOW_STATE_SCHEMA,
    prefix_digest: SHA256_PREFIXED_SCHEMA,
    context_items_digest: SHA256_PREFIXED_SCHEMA,
    checkpoint_digest: SHA256_PREFIXED_SCHEMA,
    cwnd_l3: { type: 'integer', minimum: 0 },
    ssthresh_l3: { type: 'integer', minimum: 0 },
    lacuna_ratio: { type: 'number', minimum: 0.05, maximum: 0.8 },
    authorization_id: { type: 'string', minLength: 1 },
    authorization_status: { type: 'string', enum: ['active', 'revoked', 'expired'] },
    task_id: { type: 'string', minLength: 1 },
    task_revision_digest: SHA256_PREFIXED_SCHEMA,
    cache_prefix_intact: { type: 'boolean' },
    allow_side_effects: { type: 'boolean' },
    side_effects_replayed: { const: 0 },
    skipped_side_effect_ids: { type: 'array', items: { type: 'string', minLength: 1 } },
    compaction_mode: { const: 'D3' },
    restored_at: { type: 'string', format: 'date-time' },
  },
} as const;

const REDUCTION_ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['raw_tokens', 'filtered_tokens', 'reduction_ratio'],
  properties: {
    raw_tokens: { type: 'integer', minimum: 0 },
    filtered_tokens: { type: 'integer', minimum: 0 },
    reduction_ratio: { type: 'number', minimum: 0, maximum: 1 },
  },
} as const;

export const BENCHMARK_REPORT_V1_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://olimpo.aether/runtime/aether.benchmark-report.v1.schema.json',
  type: 'object',
  additionalProperties: false,
  required: [
    'schema',
    'run_timestamp',
    'determinism',
    'workload_fixtures',
    'metrics',
    'otel_mapping',
    'telemetry_events_emitted',
  ],
  properties: {
    schema: { const: 'aether.BenchmarkReport/v1' },
    run_timestamp: { type: 'string', format: 'date-time' },
    determinism: { const: 'D3' },
    workload_fixtures: {
      type: 'array',
      minItems: 1,
      items: { type: 'string', minLength: 1 },
    },
    metrics: {
      type: 'object',
      additionalProperties: false,
      required: [
        'active_tokens',
        'lacuna_tokens',
        'cache_read',
        'cache_write',
        'restore_count',
        'restore_rate',
        'latency_ms',
        'stage_latency_ms',
        'memory',
        'output_reduction',
        'dedup_hit_rate',
        'ntfs_retry_count',
        'revocation_blocked',
        'side_effects_replayed',
      ],
      properties: {
        active_tokens: { type: 'integer', minimum: 0 },
        lacuna_tokens: { type: 'integer', minimum: 0 },
        cache_read: OBSERVABLE_INT_SCHEMA,
        cache_write: OBSERVABLE_INT_SCHEMA,
        restore_count: OBSERVABLE_INT_SCHEMA,
        restore_rate: OBSERVABLE_NUMBER_SCHEMA,
        latency_ms: OBSERVABLE_NUMBER_SCHEMA,
        stage_latency_ms: {
          type: 'object',
          additionalProperties: false,
          required: ['admit', 'filter_snip', 'filter_rtk', 'checkpoint', 'restore'],
          properties: {
            admit: OBSERVABLE_NUMBER_SCHEMA,
            filter_snip: OBSERVABLE_NUMBER_SCHEMA,
            filter_rtk: OBSERVABLE_NUMBER_SCHEMA,
            checkpoint: OBSERVABLE_NUMBER_SCHEMA,
            restore: OBSERVABLE_NUMBER_SCHEMA,
          },
        },
        memory: {
          type: 'object',
          additionalProperties: false,
          required: ['rss_bytes', 'heap_used_bytes'],
          properties: {
            rss_bytes: OBSERVABLE_INT_SCHEMA,
            heap_used_bytes: OBSERVABLE_INT_SCHEMA,
          },
        },
        output_reduction: {
          type: 'object',
          additionalProperties: false,
          required: ['snip', 'rtk'],
          properties: {
            snip: REDUCTION_ENTRY_SCHEMA,
            rtk: REDUCTION_ENTRY_SCHEMA,
          },
        },
        dedup_hit_rate: OBSERVABLE_NUMBER_SCHEMA,
        ntfs_retry_count: { type: 'integer', minimum: 0 },
        revocation_blocked: { type: 'boolean' },
        side_effects_replayed: { const: 0 },
      },
    },
    otel_mapping: {
      type: 'object',
      additionalProperties: { type: 'string', minLength: 1 },
    },
    telemetry_events_emitted: { type: 'integer', minimum: 0 },
  },
} as const;

type FormatsInstaller = (
  instance: Ajv2020,
  options?: { readonly formats?: readonly string[]; readonly keywords?: boolean },
) => unknown;

function installFormats(ajv: Ajv2020): void {
  const options = { formats: ['date-time', 'uri'], keywords: false };
  const candidate = addFormatsImport as unknown as
    | FormatsInstaller
    | { readonly default?: FormatsInstaller };
  if (typeof candidate === 'function') {
    candidate(ajv, options);
    return;
  }
  if (candidate && typeof candidate.default === 'function') {
    candidate.default(ajv, options);
    return;
  }
  throw new ProcessError(
    EXIT_CODES.OPERATIONAL_FAILURE,
    'OPERATIONAL_FAILURE',
    'Não foi possível inicializar ajv-formats para validadores R4.',
  );
}

let cachedAjv: Ajv2020 | undefined;
let cachedCheckpointValidator: ValidateFunction | undefined;
let cachedRestoreValidator: ValidateFunction | undefined;
let cachedBenchmarkValidator: ValidateFunction | undefined;

function getAjv(): Ajv2020 {
  if (cachedAjv === undefined) {
    cachedAjv = new Ajv2020({ strict: true, allErrors: true, validateFormats: true });
    installFormats(cachedAjv);
  }
  return cachedAjv;
}

function assertValid(fn: ValidateFunction, label: string, payload: unknown): void {
  if (!fn(payload)) {
    const errors = (fn.errors ?? []).map((err: ErrorObject) => ({
      instancePath: err.instancePath,
      keyword: err.keyword,
      message: err.message ?? 'Erro de validação',
    }));
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Saída gerada viola o contrato aditivo ${label}.`,
      errors,
    );
  }
}

export function assertValidCheckpointResult(payload: unknown): void {
  if (cachedCheckpointValidator === undefined) {
    cachedCheckpointValidator = getAjv().compile(CHECKPOINT_RESULT_V1_SCHEMA);
  }
  assertValid(cachedCheckpointValidator, 'aether.CheckpointResult/v1', payload);
}

export function assertValidRestoreResult(payload: unknown): void {
  if (cachedRestoreValidator === undefined) {
    cachedRestoreValidator = getAjv().compile(RESTORE_RESULT_V1_SCHEMA);
  }
  assertValid(cachedRestoreValidator, 'aether.RestoreResult/v1', payload);
}

export function assertValidBenchmarkReport(payload: unknown): void {
  if (cachedBenchmarkValidator === undefined) {
    cachedBenchmarkValidator = getAjv().compile(BENCHMARK_REPORT_V1_SCHEMA);
  }
  assertValid(cachedBenchmarkValidator, 'aether.BenchmarkReport/v1', payload);
}
