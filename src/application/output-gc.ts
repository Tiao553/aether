import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import { compareCodeUnits } from '../domain/prefix-stability.js';
import type { BlobStorePort } from '../ports/blob-store.js';
import type { SqliteStorePort } from '../ports/sqlite-store.js';

export interface OutputGcInput {
  readonly dryRun?: boolean | undefined;
  readonly maxTempAgeMs?: number | undefined;
  readonly blobStore: BlobStorePort;
  readonly store: SqliteStorePort;
  readonly nowIso?: string | undefined;
}

export interface OutputGcResult {
  readonly schema: 'aether.OutputGcResult/v1';
  readonly dry_run: boolean;
  readonly scanned_blobs: number;
  readonly referenced_blobs: number;
  readonly preserved_blob_count: number;
  readonly orphan_blobs_found: number;
  readonly orphan_blobs_deleted: number;
  readonly bytes_reclaimed: number;
  readonly orphan_temps_found: number;
  readonly orphan_temps_deleted: number;
  readonly candidate_blob_paths: readonly string[];
  readonly deleted_blob_paths: readonly string[];
  readonly executed_at: string;
}

export function runOutputGcService(input: OutputGcInput): OutputGcResult {
  const dryRun = input.dryRun ?? false;
  const maxTempAgeMs = input.maxTempAgeMs ?? 60_000;
  if (!Number.isInteger(maxTempAgeMs) || maxTempAgeMs < 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --max-temp-age-ms inválida (esperado inteiro >= 0): ${String(maxTempAgeMs)}`,
    );
  }

  if (!input.store.listReferencedBlobPaths) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'SqliteStorePort não implementa listReferencedBlobPaths para GC.',
    );
  }
  if (!input.blobStore.listBlobs || !input.blobStore.deleteBlob) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'BlobStorePort não implementa listBlobs/deleteBlob para GC.',
    );
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const referencedSet = new Set(input.store.listReferencedBlobPaths());
  const allBlobs = [...input.blobStore.listBlobs()].sort((a, b) =>
    compareCodeUnits(a.blob_rel_path, b.blob_rel_path),
  );

  const orphanBlobs = allBlobs.filter((entry) => !referencedSet.has(entry.blob_rel_path));
  const preservedBlobCount = allBlobs.length - orphanBlobs.length;
  const candidateBlobPaths = orphanBlobs.map((entry) => entry.blob_rel_path);
  const deletedBlobPaths: string[] = [];
  let bytesReclaimed = 0;

  if (!dryRun) {
    for (const orphan of orphanBlobs) {
      if (input.blobStore.deleteBlob(orphan.blob_rel_path)) {
        deletedBlobPaths.push(orphan.blob_rel_path);
        bytesReclaimed += orphan.byte_size;
      }
    }
  }

  const orphanTemps = input.blobStore.listOrphanTemps
    ? input.blobStore.listOrphanTemps(maxTempAgeMs)
    : [];
  const orphanTempsDeleted = dryRun ? 0 : input.blobStore.cleanupOrphanTemps(maxTempAgeMs);

  return {
    schema: 'aether.OutputGcResult/v1',
    dry_run: dryRun,
    scanned_blobs: allBlobs.length,
    referenced_blobs: referencedSet.size,
    preserved_blob_count: preservedBlobCount,
    orphan_blobs_found: orphanBlobs.length,
    orphan_blobs_deleted: deletedBlobPaths.length,
    bytes_reclaimed: bytesReclaimed,
    orphan_temps_found: orphanTemps.length,
    orphan_temps_deleted: orphanTempsDeleted,
    candidate_blob_paths: candidateBlobPaths,
    deleted_blob_paths: deletedBlobPaths,
    executed_at: nowIso,
  };
}
