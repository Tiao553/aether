import { AtomicBlobStore } from '../../adapters/blob/atomic-blob-store.js';
import { extractOutputMetadata } from '../../adapters/output-filter/metadata-extractor.js';
import { createOutputFilter } from '../../adapters/output-filter/registry.js';
import { SqliteStoreAdapter } from '../../adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../adapters/token-counter/calibrated-lexical.js';
import {
  runOutputGcService,
  type OutputGcResult,
} from '../../application/output-gc.js';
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
import {
  ARTIFACT_URI_RE,
  validateExclusiveEngine,
  type ExclusiveEngineSelection,
} from '../../contracts/sanitizers.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import {
  DEFAULT_BLOB_DIR_RELATIVE_PATH,
  DEFAULT_DB_RELATIVE_PATH,
  MAX_CLI_INPUT_BYTES,
  buildScope,
  parseIntFlag,
  readRegularFileOrStdin,
  resolveBlobDir,
  resolveDbPath,
} from '../shared.js';

export const MAX_OUTPUT_FILE_BYTES = MAX_CLI_INPUT_BYTES;
export { DEFAULT_BLOB_DIR_RELATIVE_PATH, DEFAULT_DB_RELATIVE_PATH };

export const DEFAULT_OUTPUT_MODEL_PROFILE: ModelProfile = {
  id: 'claude-sonnet-4',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
};

function parseOptionalExitCode(raw?: string): number | undefined {
  if (raw === undefined) return undefined;
  return parseIntFlag(raw, '--exit-code');
}

async function readRawPayload(
  source: string,
  readStdin?: () => Promise<string>,
): Promise<Buffer> {
  return readRegularFileOrStdin(source, {
    readStdin,
    maxBytes: MAX_OUTPUT_FILE_BYTES,
    label: 'output',
  });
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

  try {
    if (hasQuery && options.query !== undefined) {
      let limit: number | undefined;
      if (options.limit !== undefined) {
        const parsed = parseIntFlag(options.limit, '--limit');
        if (parsed < 1 || parsed > 200) {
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

    // BL-R2-14: instancia AtomicBlobStore apenas no ramo de restore por URI (nunca em --query).
    const blobStore = new AtomicBlobStore({ rootDir: resolveBlobDir(options.blobDir) });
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

export interface OutputGcCliOptions {
  readonly dryRun?: boolean | undefined;
  readonly maxTempAgeMs?: string | undefined;
  readonly dbPath?: string | undefined;
  readonly blobDir?: string | undefined;
}

export function runOutputGc(options: OutputGcCliOptions): OutputGcResult {
  const maxTempAgeMs =
    options.maxTempAgeMs !== undefined
      ? parseIntFlag(options.maxTempAgeMs, '--max-temp-age-ms')
      : undefined;
  if (maxTempAgeMs !== undefined && maxTempAgeMs < 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --max-temp-age-ms deve ser >= 0 (recebido: ${maxTempAgeMs}).`,
    );
  }

  const blobStore = new AtomicBlobStore({ rootDir: resolveBlobDir(options.blobDir) });
  const store = new SqliteStoreAdapter(resolveDbPath(options.dbPath), { lazy: true });
  try {
    return runOutputGcService({
      dryRun: options.dryRun,
      maxTempAgeMs,
      blobStore,
      store,
    });
  } finally {
    store.close();
  }
}
