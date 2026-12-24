import {
  closeSync,
  constants as fsConstants,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  truncateSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import {
  assertNoSymlinkAncestors,
  assertNotUncPath,
} from '../../contracts/path-safety.js';
import type { ContractValidator } from '../../contracts/validator.js';
import { sha256Prefixed } from '../../domain/authorization.js';
import { canonicalJson } from '../../domain/prefix-stability.js';
import type { SqliteStorePort } from '../../ports/sqlite-store.js';
import type {
  MetricEventV1,
  TelemetryEmitResult,
  TelemetrySinkPort,
} from '../../ports/telemetry-sink.js';
import { redactMetricEvent } from './redactor.js';

const ROLLBACK_LOCK_RETRY_DELAYS_MS: readonly number[] = [15, 30, 60, 120, 240];
const ROLLBACK_LOCK_STALE_MS = 5_000;
const WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepMs(delayMs: number): void {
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

function assertNotUnc(rawPath: string): void {
  assertNotUncPath(rawPath, 'telemetria NDJSON', EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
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

function assertSafeParentAndTarget(rawPath: string): string {
  assertNotUnc(rawPath);
  if (rawPath.trim().length === 0 || rawPath.endsWith('/') || rawPath.endsWith('\\')) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho inválido para arquivo NDJSON de telemetria: ${rawPath}`,
    );
  }
  const targetPath = resolve(rawPath);
  const parentDir = dirname(targetPath);

  // BL-R4-09: percorre todos os diretórios ancestrais existentes antes de mkdirSync.
  assertNoSymlinkAncestors(targetPath, 'telemetria NDJSON', EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

  let parentStat;
  try {
    parentStat = lstatSync(parentDir);
  } catch (err: unknown) {
    const code = getErrnoCode(err);
    if (code !== 'ENOENT') {
      throw err;
    }
    mkdirSync(parentDir, { recursive: true });
    parentStat = lstatSync(parentDir);
  }
  if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Diretório pai da telemetria NDJSON inválido ou symlink proibido.',
    );
  }
  const parentReal = realpathSync(parentDir);

  let targetStat;
  try {
    targetStat = lstatSync(targetPath);
  } catch (err: unknown) {
    const code = getErrnoCode(err);
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      return targetPath;
    }
    throw err;
  }
  if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Arquivo de telemetria NDJSON deve ser regular (symlinks e diretórios proibidos).',
    );
  }
  const targetReal = realpathSync(targetPath);
  const rel = relative(parentReal, targetReal);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Arquivo de telemetria NDJSON escapa do diretório pai autorizado.',
    );
  }
  return targetReal;
}

export interface TelemetryNdjsonSinkOptions {
  readonly filePath: string;
  readonly store: SqliteStorePort;
  readonly validator: ContractValidator;
}

export class TelemetryNdjsonSink implements TelemetrySinkPort {
  private readonly filePath: string;
  private readonly store: SqliteStorePort;
  private readonly validator: ContractValidator;

  constructor(options: TelemetryNdjsonSinkOptions) {
    assertNotUnc(options.filePath);
    this.filePath = resolve(options.filePath);
    this.store = options.store;
    this.validator = options.validator;
  }

  emit(event: MetricEventV1): TelemetryEmitResult {
    if (!this.store.hasTelemetryEvent || !this.store.recordTelemetryEvent) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'SqliteStorePort não implementa deduplicação durável de telemetria.',
      );
    }

    // 1. Validação estrita Ajv 2020-12 ANTES da redação (garante rejeição de campos extras).
    const rawValidation = this.validator.validate('aether.MetricEvent/v1', event);
    if (!rawValidation.valid) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Evento de telemetria viola o schema aether.MetricEvent/v1.',
        rawValidation.errors.map((err) => ({
          instancePath: err.instancePath,
          keyword: err.keyword,
          message: err.message,
        })),
      );
    }

    // 2. Aplica redaction SSOT e revalida o evento sanitizado.
    const sanitized = redactMetricEvent(event);
    const validation = this.validator.validate('aether.MetricEvent/v1', sanitized);
    if (!validation.valid) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Evento de telemetria redigido viola o schema aether.MetricEvent/v1.',
        validation.errors.map((err) => ({
          instancePath: err.instancePath,
          keyword: err.keyword,
          message: err.message,
        })),
      );
    }

    const eventDigest = sha256Prefixed(canonicalJson(sanitized));

    // 3. Fast-path de deduplicação idempotente por event_id (zero escrita FS).
    if (this.store.hasTelemetryEvent(sanitized.event_id)) {
      return {
        event_id: sanitized.event_id,
        event_digest: eventDigest,
        written: false,
        deduplicated: true,
        line_bytes: 0,
        path: this.filePath,
      };
    }

    // 4. Segurança de caminho e abertura append-only com O_NOFOLLOW condicional (Windows safe).
    const safeTarget = assertSafeParentAndTarget(this.filePath);
    const lineBuf = Buffer.from(`${JSON.stringify(sanitized)}\n`, 'utf8');
    const noFollowFlag =
      typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0;
    const openFlags =
      fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_APPEND | noFollowFlag;

    let fd: number | undefined;
    let prevSize = 0;
    let appended = false;

    try {
      fd = openSync(safeTarget, openFlags, 0o600);
      prevSize = fstatSync(fd).size;
      writeAllSync(fd, lineBuf);
      appended = true;
      fsyncSync(fd);

      // 5. Commit da chave de deduplicação no SQLite; rollback por ftruncateSync se duplicado ou erro.
      const inserted = this.store.recordTelemetryEvent({
        event_id: sanitized.event_id,
        workspace_id: sanitized.scope.workspace_id,
        project_id: sanitized.scope.project_id,
        session_id: sanitized.session_id,
        event_digest: eventDigest,
        recorded_at: sanitized.timestamp,
      });

      if (!inserted) {
        this.rollbackAppend(fd, safeTarget, prevSize);
        fd = undefined;
        appended = false;
        return {
          event_id: sanitized.event_id,
          event_digest: eventDigest,
          written: false,
          deduplicated: true,
          line_bytes: 0,
          path: safeTarget,
        };
      }

      return {
        event_id: sanitized.event_id,
        event_digest: eventDigest,
        written: true,
        deduplicated: false,
        line_bytes: lineBuf.byteLength,
        path: safeTarget,
      };
    } catch (err: unknown) {
      if (fd !== undefined && appended) {
        this.rollbackAppend(fd, safeTarget, prevSize);
        fd = undefined;
      }
      if (err instanceof ProcessError) {
        throw err;
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao gravar evento NDJSON de telemetria: ${message}`,
      );
    } finally {
      if (fd !== undefined) {
        try {
          closeSync(fd);
        } catch {
          // Ignore close error on cleanup.
        }
      }
    }
  }

  private rollbackAppend(fd: number, safeTarget: string, prevSize: number): void {
    // Em POSIX, ftruncateSync no próprio fd evita TOCTOU; no Windows NTFS,
    // ftruncateSync sobre handle O_APPEND retorna EPERM (Node v24.19.0).
    try {
      ftruncateSync(fd, prevSize);
      fsyncSync(fd);
      closeSync(fd);
      return;
    } catch {
      try {
        closeSync(fd);
      } catch {
        // Ignore close failure before path-based fallback.
      }
    }
    // BL-R4-05: fallback Windows NTFS protegido por lockfile cooperativo (.rollback.lock)
    // com O_CREAT|O_EXCL, retry limitado e limpeza de lock órfão/stale.
    const lockPath = `${safeTarget}.rollback.lock`;
    let lockFd: number | undefined;
    let lockAcquired = false;

    for (let attempt = 0; attempt <= ROLLBACK_LOCK_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        lockFd = openSync(
          lockPath,
          fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL,
          0o600,
        );
        lockAcquired = true;
        break;
      } catch (err: unknown) {
        if (getErrnoCode(err) !== 'EEXIST') {
          break;
        }
        try {
          const lockStat = lstatSync(lockPath);
          if (Date.now() - lockStat.mtimeMs > ROLLBACK_LOCK_STALE_MS) {
            unlinkSync(lockPath);
            continue;
          }
        } catch {
          // Lock pode ter sido liberado entre lstatSync e unlinkSync.
        }
        if (attempt < ROLLBACK_LOCK_RETRY_DELAYS_MS.length) {
          sleepMs(ROLLBACK_LOCK_RETRY_DELAYS_MS[attempt] ?? 15);
        }
      }
    }

    try {
      if (lockAcquired) {
        truncateSync(safeTarget, prevSize);
      }
    } catch {
      // Best-effort rollback em caso de falha I/O persistente.
    } finally {
      if (lockFd !== undefined) {
        try {
          closeSync(lockFd);
        } catch {
          // Ignore close error on rollback lock handle.
        }
      }
      if (lockAcquired) {
        try {
          unlinkSync(lockPath);
        } catch {
          // Ignore unlink error on rollback lock cleanup.
        }
      }
    }
  }
}
