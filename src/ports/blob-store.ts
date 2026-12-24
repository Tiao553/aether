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

export interface StoredBlobEntry {
  readonly blob_rel_path: string;
  readonly sha256: string;
  readonly byte_size: number;
  readonly mtime_ms: number;
}

export interface BlobStorePort {
  put(raw: Buffer): BlobPutResult;
  get(artifactUri: string): BlobGetResult;
  cleanupOrphanTemps(maxAgeMs?: number): number;
  getStats(): BlobStoreStats;
  listBlobs?(): readonly StoredBlobEntry[];
  deleteBlob?(blobRelPath: string): boolean;
  listOrphanTemps?(maxAgeMs?: number): readonly string[];
}
