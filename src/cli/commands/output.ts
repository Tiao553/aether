import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AtomicBlobStore } from '../../adapters/blob/atomic-blob-store.js';
import { extractOutputMetadata } from '../../adapters/output-filter/metadata-extractor.js';
import { createOutputFilter } from '../../adapters/output-filter/registry.js';
import { SqliteStoreAdapter } from '../../adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../adapters/token-counter/calibrated-lexical.js';
import {
  filterOutput,
  offloadOutput,
  type OutputFilterServiceResult,
  type OutputOffloadResult,
} from '../../application/output-offload.js';
import {
  restoreOutputByUri,
  searchArtifacts,
  type OutputRestoreByUriResult,
  type OutputSearchFtsResult,
} from '../../application/output-restore.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import type { ScopeRef } from '../../domain/layers.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import { ARTIFACT_URI_RE } from '../../ports/blob-store.js';
import {
  validateExclusiveEngine,
  type ExclusiveEngineSelection,
} from '../../ports/output-filter.js';

export const MAX_OUTPUT_FILE_BYTES = 10 * 1024 * 1024;
export const DEFAULT_DB_RELATIVE_PATH = join('.aether', 'aether.db');
export const DEFAULT_BLOB_DIR_RELATIVE_PATH = join('.aether', 'blobs');

export const DEFAULT_OUTPUT_MODEL_PROFILE: ModelProfile = {
  id: 'claude-sonnet-4',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
};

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

function parseOptionalExitCode(raw?: string): number | undefined {
  if (raw === undefined) return undefined;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || String(parsed) !== raw.trim()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --exit-code inválida (esperado inteiro): "${raw}"`,
    );
  }
  return parsed;
}

async function readRawPayload(
  source: string,
  readStdin?: () => Promise<string>,
): Promise<Buffer> {
  if (source === '-') {
    if (!readStdin) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Leitura de stdin ("-") não está disponível neste contexto.',
      );
    }
    const text = await readStdin();
    const buf = Buffer.from(text, 'utf8');
    if (buf.byteLength > MAX_OUTPUT_FILE_BYTES) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Payload via stdin excede o limite de ${MAX_OUTPUT_FILE_BYTES} bytes.`,
      );
    }
    return buf;
  }

  const fullPath = resolve(source);
  let stats;
  try {
    stats = lstatSync(fullPath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo de output não encontrado: ${source}`,
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Erro de I/O ao inspecionar ${source}: ${message}`,
    );
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho de output deve ser um arquivo regular (symlinks e diretórios proibidos): ${source}`,
    );
  }

  if (stats.size > MAX_OUTPUT_FILE_BYTES) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Arquivo de output excede o limite (${stats.size} > ${MAX_OUTPUT_FILE_BYTES} bytes).`,
    );
  }

  try {
    return readFileSync(fullPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Falha ao ler arquivo de output ${source}: ${message}`,
    );
  }
}

export interface OutputOffloadCliOptions {
  readonly sourcePath: string;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
  readonly session?: string | undefined;
  readonly cwd?: string | undefined;
  readonly command?: string | undefined;
  readonly exitCode?: string | undefined;
  readonly dbPath?: string | undefined;
  readonly blobDir?: string | undefined;
  readonly readStdin?: (() => Promise<string>) | undefined;
}

export async function runOutputOffload(
  options: OutputOffloadCliOptions,
): Promise<OutputOffloadResult> {
  const exitCode = parseOptionalExitCode(options.exitCode);
  const rawContent = await readRawPayload(options.sourcePath, options.readStdin);
  const scope = buildScope(options.workspace, options.project, options.role);
  const sessionId =
    options.session && options.session.trim().length > 0 ? options.session.trim() : 'sess-default';

  const blobStore = new AtomicBlobStore({ rootDir: resolveBlobDir(options.blobDir) });
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });
  try {
    return offloadOutput({
      rawContent,
      scope,
      sessionId,
      cwd: options.cwd,
      command: options.command,
      exitCode,
      modelProfile: DEFAULT_OUTPUT_MODEL_PROFILE,
      blobStore,
      store,
      tokenCounter: new CalibratedLexicalTokenCounter(),
      extractMetadata: extractOutputMetadata,
    });
  } finally {
    store.close();
  }
}

export interface OutputFilterCliOptions {
  readonly sourceOrUri: string;
  readonly engineSelection: ExclusiveEngineSelection;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
  readonly session?: string | undefined;
  readonly cwd?: string | undefined;
  readonly command?: string | undefined;
  readonly exitCode?: string | undefined;
  readonly dbPath?: string | undefined;
  readonly blobDir?: string | undefined;
  readonly readStdin?: (() => Promise<string>) | undefined;
}

export async function runOutputFilter(
  options: OutputFilterCliOptions,
): Promise<OutputFilterServiceResult> {
  // Valida exclusividade Snip XOR RTK e flags ANTES de tocar disco/SQLite.
  const exclusiveEngine = validateExclusiveEngine(options.engineSelection);
  const exitCode = parseOptionalExitCode(options.exitCode);
  const scope = buildScope(options.workspace, options.project, options.role);
  const sessionId =
    options.session && options.session.trim().length > 0 ? options.session.trim() : 'sess-default';

  const blobStore = new AtomicBlobStore({ rootDir: resolveBlobDir(options.blobDir) });
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });
  try {
    let rawContent: Buffer;
    let fallbackCwd = options.cwd;
    let fallbackCommand = options.command;
    let fallbackExitCode = exitCode;

    if (ARTIFACT_URI_RE.test(options.sourceOrUri)) {
      const restored = restoreOutputByUri({
        artifactUri: options.sourceOrUri,
        scope,
        blobStore,
        store,
      });
      rawContent = Buffer.from(restored.content, 'utf8');
      fallbackCwd = fallbackCwd ?? restored.cwd;
      fallbackCommand = fallbackCommand ?? restored.command;
      fallbackExitCode = fallbackExitCode ?? restored.exit_code;
    } else {
      rawContent = await readRawPayload(options.sourceOrUri, options.readStdin);
    }

    return filterOutput({
      rawContent,
      scope,
      sessionId,
      engineSelection: { engineFlag: exclusiveEngine },
      outputFilter: createOutputFilter(exclusiveEngine),
      cwd: fallbackCwd,
      command: fallbackCommand,
      exitCode: fallbackExitCode,
      modelProfile: DEFAULT_OUTPUT_MODEL_PROFILE,
      blobStore,
      store,
      tokenCounter: new CalibratedLexicalTokenCounter(),
    });
  } finally {
    store.close();
  }
}

export interface OutputRestoreCliOptions {
  readonly artifactUri?: string | undefined;
  readonly query?: string | undefined;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
  readonly session?: string | undefined;
  readonly limit?: string | undefined;
  readonly dbPath?: string | undefined;
  readonly blobDir?: string | undefined;
}

export function runOutputRestore(
  options: OutputRestoreCliOptions,
): OutputRestoreByUriResult | OutputSearchFtsResult {
  const hasUri = options.artifactUri !== undefined && options.artifactUri.trim().length > 0;
  const hasQuery = options.query !== undefined;

  if (hasUri === hasQuery) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Informe exatamente um entre <artifact_uri> OU --query <termo> (mutuamente exclusivos).',
    );
  }

  const scope = buildScope(options.workspace, options.project, options.role);
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });
  const blobStore = new AtomicBlobStore({ rootDir: resolveBlobDir(options.blobDir) });

  try {
    if (hasQuery && options.query !== undefined) {
      let limit: number | undefined;
      if (options.limit !== undefined) {
        const parsed = Number.parseInt(options.limit, 10);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 200) {
          throw new ProcessError(
            EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
            'INVALID_SCHEMA_OR_ARGS',
            `Flag --limit inválida (esperado inteiro em [1, 200]): "${options.limit}"`,
          );
        }
        limit = parsed;
      }
      return searchArtifacts({
        query: options.query,
        scope,
        sessionId: options.session,
        limit,
        store,
      });
    }

    return restoreOutputByUri({
      artifactUri: options.artifactUri ?? '',
      scope,
      blobStore,
      store,
    });
  } finally {
    store.close();
  }
}
