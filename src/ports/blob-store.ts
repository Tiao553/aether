import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';

export const ARTIFACT_URI_PREFIX = 'artifact://sha256/';
export const ARTIFACT_URI_RE = /^artifact:\/\/sha256\/([0-9a-f]{64})$/;

export interface BlobPutResult {
  readonly artifact_uri: string;
  readonly sha256: string;
  readonly byte_size: number;
  readonly blob_rel_path: string;
  readonly deduplicated: boolean;
}

export interface BlobGetResult {
  readonly artifact_uri: string;
  readonly sha256: string;
  readonly byte_size: number;
  readonly content: Buffer;
}

export interface BlobStoreStats {
  readonly put_total: number;
  readonly put_dedup_hits: number;
  readonly ntfs_retry_count: number;
  readonly dedup_hit_rate: number | 'UNKNOWN';
}

export interface BlobStorePort {
  put(raw: Buffer): BlobPutResult;
  get(artifactUri: string): BlobGetResult;
  cleanupOrphanTemps(maxAgeMs?: number): number;
  getStats?(): BlobStoreStats;
}

export function formatArtifactUri(sha256: string): string {
  const normalized = sha256.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Digest SHA-256 inválido para artifact_uri: "${sha256}"`,
    );
  }
  return `${ARTIFACT_URI_PREFIX}${normalized}`;
}

export function parseArtifactUri(uri: string): string {
  const match = ARTIFACT_URI_RE.exec(uri);
  if (!match || !match[1]) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `artifact_uri inválido (esperado artifact://sha256/<64-hex>): "${uri}"`,
    );
  }
  return match[1];
}
