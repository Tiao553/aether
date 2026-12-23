import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import type { ScopeRef } from '../domain/layers.js';

export const MAX_CLI_INPUT_BYTES = 10 * 1024 * 1024;
export const DEFAULT_DB_RELATIVE_PATH = join('.aether', 'aether.db');
export const DEFAULT_BLOB_DIR_RELATIVE_PATH = join('.aether', 'blobs');

const WINDOWS_UNC_RE = /^\\\\/;

export function assertNotUncPath(rawPath: string, label: string): void {
  if (WINDOWS_UNC_RE.test(rawPath)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho UNC proibido para ${label}: ${rawPath}`,
    );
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
  const parentDir = dirname(fullPath);
  if (existsSync(parentDir)) {
    const parentStat = lstatSync(parentDir);
    if (parentStat.isSymbolicLink() || !parentStat.isDirectory()) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Diretório pai de ${label} inválido ou symlink proibido: ${rawPath}`,
      );
    }
    if (existsSync(fullPath)) {
      const targetStat = lstatSync(fullPath);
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

export async function readRegularFileOrStdin(
  source: string,
  options: {
    readonly readStdin?: (() => Promise<string>) | undefined;
    readonly maxBytes?: number | undefined;
    readonly label?: string | undefined;
  } = {},
): Promise<Buffer> {
  const maxBytes = options.maxBytes ?? MAX_CLI_INPUT_BYTES;
  const label = options.label ?? 'entrada';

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

  assertNotUncPath(source, label);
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
