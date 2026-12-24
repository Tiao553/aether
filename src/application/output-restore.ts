import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import { buildSafeFts5Query, parseArtifactUri } from '../contracts/sanitizers.js';
import type { ScopeRef } from '../domain/layers.js';
import type { BlobStorePort } from '../ports/blob-store.js';
import type { TransformLineage } from '../ports/output-filter.js';
import type { ArtifactSearchMatch, SqliteStorePort } from '../ports/sqlite-store.js';

export interface OutputRestoreByUriInput {
  readonly artifactUri: string;
  readonly scope: ScopeRef;
  readonly blobStore: BlobStorePort;
  readonly store: SqliteStorePort;
}

export interface OutputRestoreByUriResult {
  readonly schema: 'aether.OutputRestoreResult/v1';
  readonly mode: 'restore';
  readonly artifact_uri: string;
  readonly sha256: string;
  readonly verified: true;
  readonly byte_size: number;
  readonly cwd: string;
  readonly command: string;
  readonly exit_code: number;
  readonly transform_lineage: TransformLineage;
  readonly content: string;
}

export interface OutputSearchFtsInput {
  readonly query: string;
  readonly scope: ScopeRef;
  readonly sessionId?: string | undefined;
  readonly limit?: number | undefined;
  readonly store: SqliteStorePort;
}

export interface OutputSearchFtsResult {
  readonly schema: 'aether.OutputRestoreResult/v1';
  readonly mode: 'search';
  readonly query: string;
  readonly safe_fts_query: string;
  readonly count: number;
  readonly matches: readonly ArtifactSearchMatch[];
}

export function restoreOutputByUri(input: OutputRestoreByUriInput): OutputRestoreByUriResult {
  // Valida formato canônico artifact://sha256/<64-hex> (exit 2 em formato inválido).
  parseArtifactUri(input.artifactUri);

  if (!input.store.getArtifactByUri) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'SqliteStorePort não implementa getArtifactByUri.',
    );
  }

  // Isolamento estrito de escopo ANTES de ler bytes do Blob Store.
  const record = input.store.getArtifactByUri(
    input.scope.workspace_id,
    input.scope.project_id,
    input.artifactUri,
  );
  if (!record) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Artifact não encontrado no escopo autorizado (${input.scope.workspace_id}/${input.scope.project_id}): ${input.artifactUri}`,
    );
  }

  const blob = input.blobStore.get(input.artifactUri);
  if (blob.sha256 !== record.sha256) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Mismatch SHA-256 entre índice SQLite e Blob Store para ${input.artifactUri}`,
    );
  }

  return {
    schema: 'aether.OutputRestoreResult/v1',
    mode: 'restore',
    artifact_uri: blob.artifact_uri,
    sha256: blob.sha256,
    verified: true,
    byte_size: blob.byte_size,
    cwd: record.cwd,
    command: record.command,
    exit_code: record.exit_code,
    transform_lineage: record.transform_lineage,
    content: blob.content.toString('utf8'),
  };
}

export function searchArtifacts(input: OutputSearchFtsInput): OutputSearchFtsResult {
  const safeFtsQuery = buildSafeFts5Query(input.query);
  if (!input.store.searchArtifactsFts) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'SqliteStorePort não implementa searchArtifactsFts.',
    );
  }

  const matches = input.store.searchArtifactsFts({
    workspace_id: input.scope.workspace_id,
    project_id: input.scope.project_id,
    ...(input.sessionId !== undefined ? { session_id: input.sessionId } : {}),
    query: input.query,
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });

  return {
    schema: 'aether.OutputRestoreResult/v1',
    mode: 'search',
    query: input.query,
    safe_fts_query: safeFtsQuery,
    count: matches.length,
    matches,
  };
}
