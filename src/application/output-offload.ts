import { randomUUID } from 'node:crypto';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import {
  validateExclusiveEngine,
  type ExclusiveEngineSelection,
} from '../contracts/sanitizers.js';
import type { ScopeRef } from '../domain/layers.js';
import type { ModelProfile } from '../domain/token-budget.js';
import type { BlobStorePort } from '../ports/blob-store.js';
import type {
  OutputFilter,
  OutputFilterEngine,
  OutputMetadataExtractor,
} from '../ports/output-filter.js';
import type { SqliteStorePort, StoredArtifact } from '../ports/sqlite-store.js';
import type { TokenCounter } from '../ports/token-counter.js';

export interface OutputOffloadInput {
  readonly rawContent: Buffer;
  readonly scope: ScopeRef;
  readonly sessionId: string;
  readonly cwd?: string | undefined;
  readonly command?: string | undefined;
  readonly exitCode?: number | undefined;
  readonly modelProfile: ModelProfile;
  readonly blobStore: BlobStorePort;
  readonly store: SqliteStorePort;
  readonly tokenCounter: TokenCounter;
  readonly extractMetadata: OutputMetadataExtractor;
  readonly nowIso?: string | undefined;
}

export interface OutputOffloadResult {
  readonly schema: 'aether.OutputOffloadResult/v1';
  readonly artifact_id: string;
  readonly artifact_uri: string;
  readonly sha256: string;
  readonly byte_size: number;
  readonly raw_tokens: number;
  readonly filter_engine: 'none';
  readonly transform_lineage: 'RAW_OFFLOAD';
  readonly deduplicated: boolean;
  readonly cwd: string;
  readonly command: string;
  readonly exit_code: number;
  readonly scope: ScopeRef;
  readonly session_id: string;
  readonly created_at: string;
}

export interface OutputFilterServiceInput {
  readonly rawContent: Buffer;
  readonly scope: ScopeRef;
  readonly sessionId: string;
  readonly engineSelection: ExclusiveEngineSelection;
  readonly outputFilter: OutputFilter;
  readonly cwd?: string | undefined;
  readonly command?: string | undefined;
  readonly exitCode?: number | undefined;
  readonly modelProfile: ModelProfile;
  readonly blobStore: BlobStorePort;
  readonly store: SqliteStorePort;
  readonly tokenCounter: TokenCounter;
  readonly nowIso?: string | undefined;
}

export interface OutputFilterServiceResult {
  readonly schema: 'aether.OutputFilterResult/v1';
  readonly artifact_id: string;
  readonly artifact_uri: string;
  readonly sha256: string;
  readonly byte_size: number;
  readonly raw_tokens: number;
  readonly filtered_tokens: number;
  readonly tokens_saved: number;
  readonly filter_engine: OutputFilterEngine;
  readonly transform_lineage: 'D3_TCP_MICRO_FOLD';
  readonly deduplicated: boolean;
  readonly preserved: {
    readonly cwd: string;
    readonly command: string;
    readonly exit_code: number;
    readonly diagnostic_count: number;
    readonly path_count: number;
  };
  readonly filtered_output: string;
  readonly scope: ScopeRef;
  readonly session_id: string;
  readonly created_at: string;
}

function buildMetaOverrides(
  cwd?: string,
  command?: string,
  exitCode?: number,
): Partial<{ cwd: string; command: string; exit_code: number }> {
  return {
    ...(cwd !== undefined ? { cwd } : {}),
    ...(command !== undefined ? { command } : {}),
    ...(exitCode !== undefined ? { exit_code: exitCode } : {}),
  };
}

export function offloadOutput(input: OutputOffloadInput): OutputOffloadResult {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const rawText = input.rawContent.toString('utf8');
  const metadata = input.extractMetadata(
    rawText,
    buildMetaOverrides(input.cwd, input.command, input.exitCode),
  );
  const rawTokens = input.tokenCounter.count(rawText, input.modelProfile);
  const putResult = input.blobStore.put(input.rawContent);

  const artifact: StoredArtifact = {
    artifact_id: `art-${randomUUID()}`,
    workspace_id: input.scope.workspace_id,
    project_id: input.scope.project_id,
    session_id: input.sessionId,
    sha256: putResult.sha256,
    byte_size: putResult.byte_size,
    raw_tokens: rawTokens,
    filtered_tokens: rawTokens,
    filter_engine: 'none',
    transform_lineage: 'RAW_OFFLOAD',
    cwd: metadata.cwd,
    command: metadata.command,
    exit_code: metadata.exit_code,
    restore_uri: putResult.artifact_uri,
    blob_rel_path: putResult.blob_rel_path,
    paths_text: metadata.paths.join('\n'),
    diagnostics_text: metadata.diagnostics.join('\n'),
    summary_text: metadata.summary_text,
    created_at: nowIso,
  };

  if (!input.store.upsertArtifact) {
    throw new Error('SqliteStorePort não implementa upsertArtifact.');
  }
  const stored = input.store.upsertArtifact(artifact);

  return {
    schema: 'aether.OutputOffloadResult/v1',
    artifact_id: stored.artifact.artifact_id,
    artifact_uri: stored.artifact.restore_uri,
    sha256: stored.artifact.sha256,
    byte_size: stored.artifact.byte_size,
    raw_tokens: stored.artifact.raw_tokens,
    filter_engine: 'none',
    transform_lineage: 'RAW_OFFLOAD',
    deduplicated: putResult.deduplicated || stored.deduplicated,
    cwd: stored.artifact.cwd,
    command: stored.artifact.command,
    exit_code: stored.artifact.exit_code,
    scope: input.scope,
    session_id: stored.artifact.session_id,
    created_at: stored.artifact.created_at,
  };
}

export function filterOutput(input: OutputFilterServiceInput): OutputFilterServiceResult {
  // Valida exclusividade Snip XOR RTK ANTES de qualquer escrita em disco ou SQLite.
  const engine = validateExclusiveEngine(input.engineSelection);
  if (input.outputFilter.engine !== engine) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `OutputFilter injetado ("${input.outputFilter.engine}") diverge da seleção exclusiva ("${engine}").`,
    );
  }
  const outputFilter = input.outputFilter;

  const nowIso = input.nowIso ?? new Date().toISOString();
  const rawText = input.rawContent.toString('utf8');
  const rawTokens = input.tokenCounter.count(rawText, input.modelProfile);
  const putResult = input.blobStore.put(input.rawContent);

  const filterResult = outputFilter.filter({
    rawText,
    restoreUri: putResult.artifact_uri,
    metadata: buildMetaOverrides(input.cwd, input.command, input.exitCode),
  });
  const filteredTokens = input.tokenCounter.count(filterResult.filtered_output, input.modelProfile);

  const artifact: StoredArtifact = {
    artifact_id: `art-${randomUUID()}`,
    workspace_id: input.scope.workspace_id,
    project_id: input.scope.project_id,
    session_id: input.sessionId,
    sha256: putResult.sha256,
    byte_size: putResult.byte_size,
    raw_tokens: rawTokens,
    filtered_tokens: filteredTokens,
    filter_engine: engine,
    transform_lineage: 'D3_TCP_MICRO_FOLD',
    cwd: filterResult.metadata.cwd,
    command: filterResult.metadata.command,
    exit_code: filterResult.metadata.exit_code,
    restore_uri: putResult.artifact_uri,
    blob_rel_path: putResult.blob_rel_path,
    paths_text: filterResult.metadata.paths.join('\n'),
    diagnostics_text: filterResult.metadata.diagnostics.join('\n'),
    summary_text: filterResult.metadata.summary_text,
    created_at: nowIso,
  };

  if (!input.store.upsertArtifact) {
    throw new Error('SqliteStorePort não implementa upsertArtifact.');
  }
  const stored = input.store.upsertArtifact(artifact);

  return {
    schema: 'aether.OutputFilterResult/v1',
    artifact_id: stored.artifact.artifact_id,
    artifact_uri: stored.artifact.restore_uri,
    sha256: stored.artifact.sha256,
    byte_size: stored.artifact.byte_size,
    raw_tokens: rawTokens,
    filtered_tokens: filteredTokens,
    tokens_saved: Math.max(0, rawTokens - filteredTokens),
    filter_engine: engine,
    transform_lineage: 'D3_TCP_MICRO_FOLD',
    deduplicated: putResult.deduplicated || stored.deduplicated,
    preserved: {
      cwd: filterResult.metadata.cwd,
      command: filterResult.metadata.command,
      exit_code: filterResult.metadata.exit_code,
      diagnostic_count: filterResult.metadata.diagnostics.length,
      path_count: filterResult.metadata.paths.length,
    },
    filtered_output: filterResult.filtered_output,
    scope: input.scope,
    session_id: stored.artifact.session_id,
    created_at: stored.artifact.created_at,
  };
}
