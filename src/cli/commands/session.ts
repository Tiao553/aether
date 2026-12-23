import { SqliteStoreAdapter } from '../../adapters/sqlite/sqlite-store.js';
import { TelemetryNdjsonSink } from '../../adapters/telemetry/telemetry-ndjson.js';
import { createCheckpoint, type CheckpointResult } from '../../application/checkpoint.js';
import { restoreSession, type RestoreResult } from '../../application/restore.js';
import { SessionMutex } from '../../application/session-mutex.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import type { ScopeRef } from '../../domain/layers.js';
import {
  assertSafeOutputPath,
  parseJsonFileOrStdin,
  resolveDbPath,
  validateNowIso,
} from '../shared.js';

const sharedMutex = new SessionMutex();

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function parseScopeObject(raw: unknown): ScopeRef {
  if (!isRecord(raw)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campo obrigatório "scope" inválido ou ausente (esperado { workspace_id, project_id, role }).',
    );
  }
  const workspaceId = raw['workspace_id'];
  const projectId = raw['project_id'];
  const role = raw['role'];
  if (
    typeof workspaceId !== 'string' ||
    workspaceId.trim().length === 0 ||
    typeof projectId !== 'string' ||
    projectId.trim().length === 0 ||
    typeof role !== 'string' ||
    role.trim().length === 0
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campos workspace_id, project_id e role de "scope" devem ser strings não vazias.',
    );
  }
  return {
    workspace_id: workspaceId.trim(),
    project_id: projectId.trim(),
    role: role.trim(),
  };
}

function parseOptionalStringArray(raw: unknown, fieldName: string): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string')) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Campo "${fieldName}" deve ser um array de strings.`,
    );
  }
  return raw as string[];
}

export interface SessionCheckpointCliOptions {
  readonly payloadPath: string;
  readonly dbPath?: string | undefined;
  readonly now?: string | undefined;
  readonly telemetryPath?: string | undefined;
  readonly readStdin?: (() => Promise<string>) | undefined;
}

export async function runSessionCheckpoint(
  options: SessionCheckpointCliOptions,
  rootDir: string = resolvePackageRoot(),
): Promise<CheckpointResult> {
  if (options.payloadPath.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Uso esperado: aether session checkpoint <payload-file|-> [--db <path>] [--now <iso>] [--telemetry-path <path>] [--json]',
    );
  }

  const rawPayload = await parseJsonFileOrStdin(options.payloadPath, {
    readStdin: options.readStdin,
    label: 'session checkpoint',
  });
  if (!isRecord(rawPayload)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Payload de session checkpoint deve ser um objeto JSON.',
    );
  }

  const sessionId = rawPayload['session_id'];
  if (typeof sessionId !== 'string' || sessionId.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campo obrigatório "session_id" ausente ou inválido em session checkpoint.',
    );
  }
  const expectedRevision = rawPayload['expected_revision'];
  if (typeof expectedRevision !== 'number' || !Number.isInteger(expectedRevision) || expectedRevision < 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campo obrigatório "expected_revision" deve ser inteiro >= 0.',
    );
  }
  const scope = parseScopeObject(rawPayload['scope']);
  const completedSideEffectIds = parseOptionalStringArray(
    rawPayload['completed_side_effect_ids'],
    'completed_side_effect_ids',
  );
  const checkpointId =
    typeof rawPayload['checkpoint_id'] === 'string' && rawPayload['checkpoint_id'].trim().length > 0
      ? rawPayload['checkpoint_id'].trim()
      : undefined;
  const nowIso = validateNowIso(options.now);
  if (options.telemetryPath !== undefined) {
    assertSafeOutputPath(options.telemetryPath, '--telemetry-path');
  }

  const registry = loadSchemaRegistry(rootDir);
  const validator = new ContractValidator(registry, { eagerCompile: false });
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });

  try {
    const telemetrySink =
      options.telemetryPath !== undefined
        ? new TelemetryNdjsonSink({
            filePath: options.telemetryPath,
            store,
            validator,
          })
        : undefined;

    return await createCheckpoint({
      checkpointId,
      sessionId: sessionId.trim(),
      scope,
      expectedRevision,
      authorization: rawPayload['authorization'],
      completedSideEffectIds,
      nowIso,
      validator,
      store,
      mutex: sharedMutex,
      telemetrySink,
    });
  } finally {
    store.close();
  }
}

export interface SessionRestoreCliOptions {
  readonly payloadPath: string;
  readonly dbPath?: string | undefined;
  readonly now?: string | undefined;
  readonly telemetryPath?: string | undefined;
  readonly readStdin?: (() => Promise<string>) | undefined;
}

export async function runSessionRestore(
  options: SessionRestoreCliOptions,
  rootDir: string = resolvePackageRoot(),
): Promise<RestoreResult> {
  if (options.payloadPath.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Uso esperado: aether session restore <payload-file|-> [--db <path>] [--now <iso>] [--telemetry-path <path>] [--json]',
    );
  }

  const rawPayload = await parseJsonFileOrStdin(options.payloadPath, {
    readStdin: options.readStdin,
    label: 'session restore',
  });
  if (!isRecord(rawPayload)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Payload de session restore deve ser um objeto JSON.',
    );
  }

  const checkpointId =
    typeof rawPayload['checkpoint_id'] === 'string' && rawPayload['checkpoint_id'].trim().length > 0
      ? rawPayload['checkpoint_id'].trim()
      : undefined;
  const sessionId =
    typeof rawPayload['session_id'] === 'string' && rawPayload['session_id'].trim().length > 0
      ? rawPayload['session_id'].trim()
      : undefined;
  if (!checkpointId && !sessionId) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Payload de session restore exige "checkpoint_id" ou "session_id".',
    );
  }

  const scope = parseScopeObject(rawPayload['scope']);
  const rawExpectedRev = rawPayload['expected_revision'];
  if (
    rawExpectedRev !== undefined &&
    (typeof rawExpectedRev !== 'number' || !Number.isInteger(rawExpectedRev) || rawExpectedRev < 0)
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campo opcional "expected_revision" deve ser inteiro >= 0.',
    );
  }

  const rawAllowSideEffects = rawPayload['allow_side_effects'];
  if (rawAllowSideEffects !== undefined && typeof rawAllowSideEffects !== 'boolean') {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campo opcional "allow_side_effects" deve ser boolean.',
    );
  }

  const nowIso = validateNowIso(options.now);
  if (options.telemetryPath !== undefined) {
    assertSafeOutputPath(options.telemetryPath, '--telemetry-path');
  }

  const registry = loadSchemaRegistry(rootDir);
  const validator = new ContractValidator(registry, { eagerCompile: false });
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });

  try {
    const telemetrySink =
      options.telemetryPath !== undefined
        ? new TelemetryNdjsonSink({
            filePath: options.telemetryPath,
            store,
            validator,
          })
        : undefined;

    return await restoreSession({
      checkpointId,
      sessionId,
      scope,
      authorization: rawPayload['authorization'],
      expectedRevision: rawExpectedRev,
      allowSideEffects: rawAllowSideEffects,
      nowIso,
      validator,
      store,
      mutex: sharedMutex,
      telemetrySink,
    });
  } finally {
    store.close();
  }
}
