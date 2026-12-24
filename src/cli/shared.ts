import { randomUUID } from 'node:crypto';
import {
  closeSync,
  constants as fsConstants,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import {
  assertNoSymlinkAncestors,
  assertNotUncPath,
} from '../contracts/path-safety.js';
import type { ScopeRef } from '../domain/layers.js';

export { assertNotUncPath, assertNoSymlinkAncestors };

export const MAX_CLI_INPUT_BYTES = 10 * 1024 * 1024;
export const DEFAULT_DB_RELATIVE_PATH = join('.aether', 'aether.db');
export const DEFAULT_BLOB_DIR_RELATIVE_PATH = join('.aether', 'blobs');

const ATOMIC_WRITE_RETRY_DELAYS_MS: readonly number[] = [15, 30, 60, 120, 240];
const TRANSIENT_NTFS_CODES = new Set(['EPERM', 'EBUSY']);
const WAIT_BUFFER = new Int32Array(new SharedArrayBuffer(4));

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

export function resolveDbPath(dbPath?: string): string {
  if (dbPath === ':memory:') return ':memory:';
  if (dbPath !== undefined) {
    assertNotUncPath(dbPath, '--db');
  }
  return resolve(dbPath ?? DEFAULT_DB_RELATIVE_PATH);
}

export function resolveBlobDir(blobDir?: string): string {
  if (blobDir !== undefined) {
    assertNotUncPath(blobDir, '--blob-dir');
  }
  return resolve(blobDir ?? DEFAULT_BLOB_DIR_RELATIVE_PATH);
}

export function buildScope(workspace?: string, project?: string, role?: string): ScopeRef {
  return {
    workspace_id: workspace && workspace.trim().length > 0 ? workspace.trim() : 'default',
    project_id: project && project.trim().length > 0 ? project.trim() : 'default',
    role: role && role.trim().length > 0 ? role.trim() : 'builder',
  };
}

export function parseIntFlag(raw: string, name: string): number {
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

export function parseFloatFlag(raw: string, name: string): number {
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

export function validateNowIso(rawNow?: string): string | undefined {
  if (rawNow === undefined) return undefined;
  const trimmed = rawNow.trim();
  const parsed = Date.parse(trimmed);
  if (trimmed.length === 0 || !Number.isFinite(parsed)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --now inválida (esperado ISO-8601): "${rawNow}"`,
    );
  }
  return new Date(parsed).toISOString();
}

export function assertSafeOutputPath(rawPath: string, label: string): string {
  assertNotUncPath(rawPath, label);
  if (rawPath.trim().length === 0 || rawPath.endsWith('/') || rawPath.endsWith('\\')) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho inválido para ${label}: ${rawPath}`,
    );
  }
  const fullPath = resolve(rawPath);
  // BL-R4-09: percorre todos os diretórios ancestrais existentes antes de qualquer mkdirSync.
  assertNoSymlinkAncestors(fullPath, label, EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

  const parentDir = dirname(fullPath);
  let parentStat;
  try {
    parentStat = lstatSync(parentDir);
  } catch (err: unknown) {
    const code = getErrnoCode(err);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') {
      throw err;
    }
    parentStat = undefined;
  }
  if (parentStat !== undefined) {
    if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Diretório pai de ${label} inválido ou symlink proibido: ${rawPath}`,
      );
    }
    let targetStat;
    try {
      targetStat = lstatSync(fullPath);
    } catch (err: unknown) {
      const code = getErrnoCode(err);
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw err;
      }
      targetStat = undefined;
    }
    if (targetStat !== undefined) {
      if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Destino de ${label} deve ser arquivo regular (symlinks e diretórios proibidos): ${rawPath}`,
        );
      }
      const parentReal = realpathSync(parentDir);
      const targetReal = realpathSync(fullPath);
      const rel = relative(parentReal, targetReal);
      if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Destino de ${label} escapa do diretório pai autorizado: ${rawPath}`,
        );
      }
    }
  }
  return fullPath;
}

export interface WriteFileAtomicOptions {
  readonly label?: string | undefined;
  readonly maxRetries?: number | undefined;
  readonly retryDelaysMs?: readonly number[] | undefined;
  readonly renameFn?: ((oldPath: string, newPath: string) => void) | undefined;
  readonly sleepMs?: ((delayMs: number) => void) | undefined;
}

/**
 * BL-R4-05: gravação atômica (arquivo temporário exclusivo + fsync + rename com retry NTFS limitado).
 */
export function writeFileAtomicSync(
  rawTargetPath: string,
  data: Buffer | string,
  options: WriteFileAtomicOptions = {},
): void {
  const label = options.label ?? '--output';
  const safePath = assertSafeOutputPath(rawTargetPath, label);
  const parentDir = dirname(safePath);
  mkdirSync(parentDir, { recursive: true });
  // Revalida que o diretório pai criado não é symlink nem escapou.
  assertNoSymlinkAncestors(safePath, label, EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : data;
  const tmpPath = `${safePath}.${process.pid}.${randomUUID()}.tmp`;
  const openFlags = fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL;

  let fd: number | undefined;
  try {
    fd = openSync(tmpPath, openFlags, 0o600);
    writeAllSync(fd, buf);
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
    try {
      unlinkSync(tmpPath);
    } catch {
      // Best-effort temp cleanup.
    }
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Falha ao gravar arquivo temporário atômico para ${label} (${rawTargetPath}): ${msg}`,
    );
  }

  const maxRetries = options.maxRetries ?? ATOMIC_WRITE_RETRY_DELAYS_MS.length;
  const retryDelays = options.retryDelaysMs ?? ATOMIC_WRITE_RETRY_DELAYS_MS;
  const renameFn = options.renameFn ?? renameSync;
  const sleepFn = options.sleepMs ?? defaultSleepMs;

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      renameFn(tmpPath, safePath);
      return;
    } catch (err: unknown) {
      lastError = err;
      const code = getErrnoCode(err);
      if (code !== undefined && TRANSIENT_NTFS_CODES.has(code) && attempt < maxRetries) {
        const delay = retryDelays[attempt] ?? retryDelays[retryDelays.length - 1] ?? 15;
        sleepFn(delay);
        continue;
      }
      break;
    }
  }

  try {
    unlinkSync(tmpPath);
  } catch {
    // Best-effort temp cleanup on rename failure.
  }
  const msg = lastError instanceof Error ? lastError.message : String(lastError);
  throw new ProcessError(
    EXIT_CODES.OPERATIONAL_FAILURE,
    'OPERATIONAL_FAILURE',
    `Falha ao concluir gravação atômica de ${label} (${rawTargetPath}): ${msg}`,
  );
}

export function readRegularFileSync(
  source: string,
  options: {
    readonly maxBytes?: number | undefined;
    readonly label?: string | undefined;
  } = {},
): Buffer {
  const maxBytes = options.maxBytes ?? MAX_CLI_INPUT_BYTES;
  const label = options.label ?? 'entrada';

  assertNotUncPath(source, label);
  const fullPath = resolve(source);
  assertNoSymlinkAncestors(fullPath, label, EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

  let stats;
  try {
    stats = lstatSync(fullPath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo de ${label} não encontrado: ${source}`,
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
      `Caminho de ${label} deve ser um arquivo regular (symlinks e diretórios proibidos): ${source}`,
    );
  }

  if (stats.size > maxBytes) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Arquivo de ${label} excede o limite (${stats.size} > ${maxBytes} bytes).`,
      [{ size_bytes: stats.size, max_bytes: maxBytes }],
    );
  }

  try {
    return readFileSync(fullPath);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Falha ao ler arquivo de ${label} ${source}: ${message}`,
    );
  }
}

export function readRegularJsonFileSync(
  source: string,
  options: {
    readonly maxBytes?: number | undefined;
    readonly label?: string | undefined;
  } = {},
): unknown {
  const buf = readRegularFileSync(source, options);
  const raw = buf.toString('utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `JSON malformado em ${source}: ${message}`,
    );
  }
}

export async function readRegularFileOrStdin(
  source: string,
  options: {
    readonly readStdin?: (() => Promise<string>) | undefined;
    readonly maxBytes?: number | undefined;
    readonly label?: string | undefined;
  } = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? MAX_CLI_INPUT_BYTES;

  if (source === '-') {
    if (!options.readStdin) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Leitura de stdin ("-") não está disponível neste contexto.',
      );
    }
    const text = await options.readStdin();
    const buf = Buffer.from(text, 'utf8');
    if (buf.byteLength > maxBytes) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Payload via stdin excede o limite de ${maxBytes} bytes.`,
      );
    }
    return buf;
  }

  return readRegularFileSync(source, options);
}

export async function parseJsonFileOrStdin(
  source: string,
  options: {
    readonly readStdin?: (() => Promise<string>) | undefined;
    readonly maxBytes?: number | undefined;
    readonly label?: string | undefined;
  } = {},
): Promise<unknown> {
  const buf = await readRegularFileOrStdin(source, options);
  const raw = buf.toString('utf8');
  try {
    return JSON.parse(raw) as unknown;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `JSON malformado em ${source}: ${message}`,
    );
  }
}

export function emitJsonOutput(
  writeStdout: (chunk: string) => void,
  value: unknown,
  compact: boolean,
): void {
  writeStdout(compact ? `${JSON.stringify(value)}\n` : `${JSON.stringify(value, null, 2)}\n`);
}
