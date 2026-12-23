import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AtomicBlobStore } from '../../adapters/blob/atomic-blob-store.js';
import { createOutputFilter } from '../../adapters/output-filter/registry.js';
import { SqliteStoreAdapter } from '../../adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../adapters/token-counter/calibrated-lexical.js';
import { SessionMutex } from '../../application/session-mutex.js';
import {
  inspectWindow,
  maintainWindow,
  type WindowInspectReport,
  type WindowMaintainReport,
} from '../../application/window-control.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import type { ScopeRef } from '../../domain/layers.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import { validateExclusiveEngine } from '../../ports/output-filter.js';

export const DEFAULT_DB_RELATIVE_PATH = join('.aether', 'aether.db');
export const DEFAULT_BLOB_DIR_RELATIVE_PATH = join('.aether', 'blobs');

const sharedMutex = new SessionMutex();

function resolveDbPath(dbPath?: string): string {
  if (dbPath === ':memory:') return ':memory:';
  return resolve(dbPath ?? DEFAULT_DB_RELATIVE_PATH);
}

function resolveBlobDir(blobDir?: string): string {
  return resolve(blobDir ?? DEFAULT_BLOB_DIR_RELATIVE_PATH);
}

function buildScope(workspace?: string, project?: string, role?: string): ScopeRef {
  return {
    workspace_id: workspace && workspace.trim().length > 0 ? workspace.trim() : 'default',
    project_id: project && project.trim().length > 0 ? project.trim() : 'default',
    role: role && role.trim().length > 0 ? role.trim() : 'builder',
  };
}

function parseIntFlag(raw: string, name: string): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || String(parsed) !== raw.trim()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag ${name} inválida (esperado inteiro): "${raw}"`,
    );
  }
  return parsed;
}

function parseFloatFlag(raw: string, name: string): number {
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag ${name} inválida (esperado número): "${raw}"`,
    );
  }
  return parsed;
}

function resolveModelProfile(options: {
  readonly profilePath?: string | undefined;
  readonly inputLimit?: string | undefined;
  readonly outputReserve?: string | undefined;
  readonly lacunaRatio?: string | undefined;
}): ModelProfile {
  if (options.profilePath !== undefined) {
    const fullPath = resolve(options.profilePath);
    let stats;
    try {
      stats = lstatSync(fullPath);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo --profile inválido ou não encontrado: ${msg}`,
      );
    }
    if (stats.isSymbolicLink() || !stats.isFile() || stats.size > 1024 * 1024) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Arquivo --profile inválido, symlink proibido ou acima de 1 MiB.',
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as unknown;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `JSON inválido em --profile: ${msg}`,
      );
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Arquivo --profile deve conter um objeto ModelProfile JSON.',
      );
    }
    const obj = parsed as Record<string, unknown>;
    const nested =
      obj['model_profile'] !== null &&
      typeof obj['model_profile'] === 'object' &&
      !Array.isArray(obj['model_profile'])
        ? (obj['model_profile'] as Record<string, unknown>)
        : obj;
    const id = typeof nested['id'] === 'string' ? nested['id'] : '';
    const inputLimit = Number(nested['input_limit']);
    const outputReserve = Number(nested['output_reserve']);
    const lacunaRatio = Number(nested['lacuna_ratio']);
    if (!id || !Number.isFinite(inputLimit) || !Number.isFinite(outputReserve) || !Number.isFinite(lacunaRatio)) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Campos obrigatórios ausentes em --profile (id, input_limit, output_reserve, lacuna_ratio).',
      );
    }
    return {
      id,
      input_limit: inputLimit,
      output_reserve: outputReserve,
      lacuna_ratio: lacunaRatio,
    };
  }

  return {
    id: 'claude-sonnet-4',
    input_limit:
      options.inputLimit !== undefined ? parseIntFlag(options.inputLimit, '--input-limit') : 200000,
    output_reserve:
      options.outputReserve !== undefined
        ? parseIntFlag(options.outputReserve, '--output-reserve')
        : 8192,
    lacuna_ratio:
      options.lacunaRatio !== undefined
        ? parseFloatFlag(options.lacunaRatio, '--lacuna-ratio')
        : 0.3,
  };
}

export interface WindowInspectCliOptions {
  readonly session: string;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
  readonly profilePath?: string | undefined;
  readonly inputLimit?: string | undefined;
  readonly outputReserve?: string | undefined;
  readonly lacunaRatio?: string | undefined;
  readonly safeBoundary?: boolean | undefined;
  readonly dbPath?: string | undefined;
}

export function runWindowInspect(options: WindowInspectCliOptions): WindowInspectReport {
  if (options.session.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória ausente: --session <session_id>',
    );
  }
  const modelProfile = resolveModelProfile(options);
  const scope = buildScope(options.workspace, options.project, options.role);
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });
  try {
    return inspectWindow({
      sessionId: options.session.trim(),
      scope,
      modelProfile,
      store,
      safeBoundary: options.safeBoundary,
    });
  } finally {
    store.close();
  }
}

export interface WindowMaintainCliOptions {
  readonly session: string;
  readonly expectedRevision: string;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
  readonly profilePath?: string | undefined;
  readonly inputLimit?: string | undefined;
  readonly outputReserve?: string | undefined;
  readonly lacunaRatio?: string | undefined;
  readonly engine?: string | undefined;
  readonly engines?: readonly string[] | undefined;
  readonly snip?: boolean | undefined;
  readonly rtk?: boolean | undefined;
  readonly safeBoundary?: boolean | undefined;
  readonly dbPath?: string | undefined;
  readonly blobDir?: string | undefined;
}

export async function runWindowMaintain(
  options: WindowMaintainCliOptions,
): Promise<WindowMaintainReport> {
  if (options.session.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória ausente: --session <session_id>',
    );
  }
  if (options.expectedRevision.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória ausente: --expected-revision <int>',
    );
  }
  const engine = validateExclusiveEngine({
    engineFlag: options.engine,
    engines: options.engines,
    snip: options.snip,
    rtk: options.rtk,
  });
  const expectedRevision = parseIntFlag(options.expectedRevision, '--expected-revision');
  if (expectedRevision < 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --expected-revision deve ser >= 0 (recebido: ${expectedRevision}).`,
    );
  }
  const modelProfile = resolveModelProfile(options);
  const scope = buildScope(options.workspace, options.project, options.role);
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });
  const blobStore = new AtomicBlobStore({ rootDir: resolveBlobDir(options.blobDir) });

  try {
    return await maintainWindow({
      sessionId: options.session.trim(),
      scope,
      modelProfile,
      expectedRevision,
      outputFilter: createOutputFilter(engine),
      safeBoundary: options.safeBoundary ?? false,
      store,
      blobStore,
      tokenCounter: new CalibratedLexicalTokenCounter(),
      mutex: sharedMutex,
    });
  } finally {
    store.close();
  }
}
