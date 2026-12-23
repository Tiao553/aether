import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { compareCodeUnits } from '../../domain/prefix-stability.js';
import {
  formatArtifactUri,
  parseArtifactUri,
  type BlobGetResult,
  type BlobPutResult,
  type BlobStorePort,
} from '../../ports/blob-store.js';

export const DEFAULT_MAX_RETRIES = 5;
export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [15, 30, 60, 120, 240];
export const DEFAULT_ORPHAN_MAX_AGE_MS = 60_000;

const WINDOWS_UNC_RE = /^\\\\/;
const TRANSIENT_NTFS_CODES = new Set(['EPERM', 'EBUSY']);
const WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4));

export interface AtomicBlobStoreFsHooks {
  readonly renameSync?: (oldPath: string, newPath: string) => void;
  readonly sleepMs?: (delayMs: number) => void;
}

export interface AtomicBlobStoreOptions {
  readonly rootDir: string;
  readonly maxRetries?: number;
  readonly retryDelaysMs?: readonly number[];
  readonly fsHooks?: AtomicBlobStoreFsHooks;
}

function defaultSleepMs(delayMs: number): void {
  if (delayMs <= 0) return;
  Atomics.wait(WAIT_BUFFER, 0, 0, delayMs);
}

function getErrnoCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return undefined;
  }
  const code = (err as { readonly code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}

function sha256Hex(raw: Buffer): string {
  return createHash('sha256').update(raw).digest('hex');
}

function writeAllSync(fd: number, data: Buffer): void {
  let offset = 0;
  while (offset < data.length) {
    const written = writeSync(fd, data, offset, data.length - offset);
    if (written <= 0) {
      throw new Error(`writeSync retornou ${written} bytes (short write irrecuperável).`);
    }
    offset += written;
  }
}

function tryFsyncDirectory(dirPath: string): void {
  if (process.platform === 'win32') return;
  let fd: number | undefined;
  try {
    fd = openSync(dirPath, fsConstants.O_RDONLY);
    fsyncSync(fd);
  } catch {
    // Best-effort em filesystems POSIX que recusam fsync em diretório.
  } finally {
    if (fd !== undefined) {
      try {
        closeSync(fd);
      } catch {
        // Ignore close error on best-effort directory handle.
      }
    }
  }
}

function tryUnlink(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup.
  }
}

function assertNotUnc(rawPath: string, label: string): void {
  if (WINDOWS_UNC_RE.test(rawPath)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho UNC proibido para ${label}: ${rawPath}`,
    );
  }
}

function assertContainedRealPath(baseReal: string, targetPath: string, label: string): string {
  const targetReal = realpathSync(targetPath);
  const rel = relative(baseReal, targetReal);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Caminho de ${label} escapa do diretório raiz do Blob Store.`,
    );
  }
  return targetReal;
}

function ensureSafeDirectory(dirPath: string, label: string): string {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
  const stat = lstatSync(dirPath);
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Diretório de ${label} inválido ou symlink proibido: ${dirPath}`,
    );
  }
  return realpathSync(dirPath);
}

export class AtomicBlobStore implements BlobStorePort {
  private readonly rootDir: string;
  private readonly objectsDir: string;
  private readonly tmpDir: string;
  private readonly maxRetries: number;
  private readonly retryDelaysMs: readonly number[];
  private readonly renameFn: (oldPath: string, newPath: string) => void;
  private readonly sleepFn: (delayMs: number) => void;
  private putTotal = 0;
  private putDedupHits = 0;
  private ntfsRetryCount = 0;

  constructor(options: AtomicBlobStoreOptions) {
    assertNotUnc(options.rootDir, 'Blob Store');
    this.rootDir = resolve(options.rootDir);
    this.objectsDir = join(this.rootDir, 'objects');
    this.tmpDir = join(this.rootDir, 'tmp');
    this.maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
    this.renameFn = options.fsHooks?.renameSync ?? renameSync;
    this.sleepFn = options.fsHooks?.sleepMs ?? defaultSleepMs;
  }

  private verifyExistingBlob(
    objectsReal: string,
    finalPath: string,
    expectedSha256: string,
  ): number {
    const stat = lstatSync(finalPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Blob existente não é arquivo regular ou é symlink proibido: ${expectedSha256}`,
      );
    }
    const safePath = assertContainedRealPath(objectsReal, finalPath, `blob ${expectedSha256}`);
    const content = readFileSync(safePath);
    const actualSha256 = sha256Hex(content);
    if (actualSha256 !== expectedSha256) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Corrupção SHA-256 detectada no Blob Store: esperado=${expectedSha256}, observado=${actualSha256}`,
      );
    }
    return content.byteLength;
  }

  put(raw: Buffer): BlobPutResult {
    const sha256 = sha256Hex(raw);
    const artifactUri = formatArtifactUri(sha256);
    const shard = sha256.slice(0, 2);
    const blobRelPath = `objects/${shard}/${sha256}.blob`;
    const shardDir = join(this.objectsDir, shard);
    const finalPath = join(shardDir, `${sha256}.blob`);

    let objectsReal: string;
    let tmpReal: string;
    try {
      ensureSafeDirectory(this.rootDir, 'raiz');
      objectsReal = ensureSafeDirectory(this.objectsDir, 'objects');
      tmpReal = ensureSafeDirectory(this.tmpDir, 'tmp');
      const shardReal = ensureSafeDirectory(shardDir, `shard ${shard}`);
      assertContainedRealPath(objectsReal, shardReal, `shard ${shard}`);
    } catch (err: unknown) {
      if (err instanceof ProcessError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao preparar diretórios do Blob Store: ${msg}`,
      );
    }

    // Deduplicação idempotente antes de criar arquivo temporário.
    this.putTotal += 1;
    if (existsSync(finalPath)) {
      const byteSize = this.verifyExistingBlob(objectsReal, finalPath, sha256);
      this.putDedupHits += 1;
      return {
        artifact_uri: artifactUri,
        sha256,
        byte_size: byteSize,
        blob_rel_path: blobRelPath,
        deduplicated: true,
      };
    }

    const tmpName = `${sha256}.${process.pid}.${randomUUID()}.tmp`;
    const tmpPath = join(tmpReal, tmpName);
    const noFollowFlag =
      typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
    const openFlags =
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | noFollowFlag;

    let fd: number | undefined;
    try {
      fd = openSync(tmpPath, openFlags, 0o600);
      writeAllSync(fd, raw);
      fsyncSync(fd);
      closeSync(fd);
      fd = undefined;
    } catch (err: unknown) {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close failure after write error.
        }
      }
      tryUnlink(tmpPath);
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao gravar arquivo temporário atômico no Blob Store: ${msg}`,
      );
    }

    // Same-volume atomic rename com retry curto e limitado para EPERM/EBUSY (Windows/NTFS).
    let lastError: unknown;
    let renamed = false;
    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        this.renameFn(tmpPath, finalPath);
        renamed = true;
        break;
      } catch (err: unknown) {
        lastError = err;
        const code = getErrnoCode(err);
        if (code === 'EEXIST') {
          tryUnlink(tmpPath);
          const byteSize = this.verifyExistingBlob(objectsReal, finalPath, sha256);
          this.putDedupHits += 1;
          return {
            artifact_uri: artifactUri,
            sha256,
            byte_size: byteSize,
            blob_rel_path: blobRelPath,
            deduplicated: true,
          };
        }
        if (code !== undefined && TRANSIENT_NTFS_CODES.has(code) && attempt < this.maxRetries) {
          this.ntfsRetryCount += 1;
          const delay =
            this.retryDelaysMs[attempt] ??
            this.retryDelaysMs[this.retryDelaysMs.length - 1] ??
            15;
          this.sleepFn(delay);
          continue;
        }
        break;
      }
    }

    if (!renamed) {
      tryUnlink(tmpPath);
      const code = getErrnoCode(lastError);
      const msg = lastError instanceof Error ? lastError.message : String(lastError);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao concluir rename atômico no Blob Store (${code ?? 'UNKNOWN'} após ${this.maxRetries + 1} tentativas): ${msg}`,
      );
    }

    tryFsyncDirectory(dirname(finalPath));

    return {
      artifact_uri: artifactUri,
      sha256,
      byte_size: raw.byteLength,
      blob_rel_path: blobRelPath,
      deduplicated: false,
    };
  }

  get(artifactUri: string): BlobGetResult {
    const sha256 = parseArtifactUri(artifactUri);
    const shard = sha256.slice(0, 2);
    const finalPath = join(this.objectsDir, shard, `${sha256}.blob`);

    if (!existsSync(this.objectsDir)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Blob não encontrado no storage: ${artifactUri}`,
      );
    }

    let objectsReal: string;
    try {
      const objStat = lstatSync(this.objectsDir);
      if (objStat.isSymbolicLink() || !objStat.isDirectory()) {
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          'Diretório objects do Blob Store é inválido ou symlink proibido.',
        );
      }
      objectsReal = realpathSync(this.objectsDir);
    } catch (err: unknown) {
      if (err instanceof ProcessError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro ao acessar diretório objects do Blob Store: ${msg}`,
      );
    }

    if (!existsSync(finalPath)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Blob não encontrado no storage: ${artifactUri}`,
      );
    }

    let safePath: string;
    try {
      const stat = lstatSync(finalPath);
      if (stat.isSymbolicLink() || !stat.isFile()) {
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Blob inválido ou symlink proibido: ${artifactUri}`,
        );
      }
      safePath = assertContainedRealPath(objectsReal, finalPath, artifactUri);
    } catch (err: unknown) {
      if (err instanceof ProcessError) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro ao validar integridade de caminho do blob ${artifactUri}: ${msg}`,
      );
    }

    let content: Buffer;
    try {
      content = readFileSync(safePath);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro ao ler blob ${artifactUri}: ${msg}`,
      );
    }

    const actualSha256 = sha256Hex(content);
    if (actualSha256 !== sha256) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Mismatch SHA-256 ao restaurar ${artifactUri}: esperado=${sha256}, observado=${actualSha256}`,
      );
    }

    return {
      artifact_uri: artifactUri,
      sha256,
      byte_size: content.byteLength,
      content,
    };
  }

  getStats(): {
    readonly put_total: number;
    readonly put_dedup_hits: number;
    readonly ntfs_retry_count: number;
    readonly dedup_hit_rate: number | 'UNKNOWN';
  } {
    return {
      put_total: this.putTotal,
      put_dedup_hits: this.putDedupHits,
      ntfs_retry_count: this.ntfsRetryCount,
      dedup_hit_rate:
        this.putTotal === 0
          ? 'UNKNOWN'
          : Number((this.putDedupHits / this.putTotal).toFixed(6)),
    };
  }

  cleanupOrphanTemps(maxAgeMs: number = DEFAULT_ORPHAN_MAX_AGE_MS): number {
    if (!existsSync(this.tmpDir)) {
      return 0;
    }
    const stat = lstatSync(this.tmpDir);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      return 0;
    }
    const tmpReal = realpathSync(this.tmpDir);
    const entries = readdirSync(tmpReal).sort(compareCodeUnits);
    const now = Date.now();
    let removed = 0;

    for (const entry of entries) {
      if (!entry.endsWith('.tmp')) continue;
      const fullPath = join(tmpReal, entry);
      let entryStat;
      try {
        entryStat = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (entryStat.isSymbolicLink() || !entryStat.isFile()) {
        continue;
      }
      if (now - entryStat.mtimeMs >= maxAgeMs) {
        try {
          unlinkSync(fullPath);
          removed += 1;
        } catch {
          // Best-effort cleanup of orphan temporary files.
        }
      }
    }

    return removed;
  }
}
