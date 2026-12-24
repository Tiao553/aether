import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import {
  EXIT_CODES,
  ProcessError,
  type ExitCodeName,
  type ProcessExitCode,
} from './exit-codes.js';

const WINDOWS_UNC_RE = /^\\\\/;

function codeNameFor(exitCode: ProcessExitCode): ExitCodeName {
  if (exitCode === EXIT_CODES.INVALID_SCHEMA_OR_ARGS) return 'INVALID_SCHEMA_OR_ARGS';
  if (exitCode === EXIT_CODES.PROVIDER_UNAVAILABLE) return 'PROVIDER_UNAVAILABLE';
  return 'OPERATIONAL_FAILURE';
}

/**
 * UNC and device paths. On Windows any two leading separators, in any mix, reach the network or the
 * device namespace (`\\host`, `/\host`, `\\?\`, `//./`), and so does the NT prefix `\??\`.
 */
export function isUncPath(rawPath: string): boolean {
  if (WINDOWS_UNC_RE.test(rawPath)) return true;
  return process.platform === 'win32' && /^(?:[\\/]{2}|[\\/]\?\?[\\/])/.test(rawPath);
}

export function assertNotUncPath(
  rawPath: string,
  label: string,
  exitCode: ProcessExitCode = EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
): void {
  if (rawPath.includes('\0') || isUncPath(rawPath)) {
    throw new ProcessError(
      exitCode,
      codeNameFor(exitCode),
      `Caminho UNC ou inválido proibido para ${label}: ${rawPath}`,
    );
  }
}

/**
 * Percorre cada ancestral existente de targetPath até a raiz do sistema de arquivos,
 * rejeitando qualquer symlink ou junction NTFS antes de qualquer I/O ou mkdirSync.
 * Portátil entre Windows 11 NTFS e Linux em Node 24 LTS via lstatSync + isSymbolicLink().
 */
export function assertNoSymlinkAncestors(
  targetPath: string,
  label: string,
  exitCode: ProcessExitCode = EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
): void {
  const resolvedTarget = resolve(targetPath);
  let cursor = resolvedTarget;
  const visited = new Set<string>();

  while (!visited.has(cursor)) {
    visited.add(cursor);
    let stat;
    try {
      stat = lstatSync(cursor);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') {
        throw err;
      }
      stat = undefined;
    }
    if (stat !== undefined) {
      if (stat.isSymbolicLink()) {
        throw new ProcessError(
          exitCode,
          codeNameFor(exitCode),
          `Ancestral symlink/junction proibido para ${label}: ${cursor}`,
        );
      }
      if (!stat.isDirectory() && cursor !== resolvedTarget) {
        throw new ProcessError(
          exitCode,
          codeNameFor(exitCode),
          `Ancestral inválido (não diretório) para ${label}: ${cursor}`,
        );
      }
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}

/**
 * Verifica se targetReal está contido dentro de rootReal (ou é igual a rootReal).
 */
export function isWithinRealRoot(rootReal: string, targetReal: string): boolean {
  const rel = relative(rootReal, targetReal);
  if (rel === '') return true;
  if (isAbsolute(rel)) return false;
  if (rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) return false;
  return true;
}

/**
 * Valida que candidatePath não é symlink/junction e que seu realpath permanece estritamente
 * dentro de rootReal. Retorna o caminho real resolvido.
 */
export function assertContainedRealPath(
  rootReal: string,
  candidatePath: string,
  label: string,
  exitCode: ProcessExitCode = EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
): string {
  assertNotUncPath(candidatePath, label, exitCode);
  const resolved = resolve(candidatePath);
  const stat = lstatSync(resolved);
  if (stat.isSymbolicLink()) {
    throw new ProcessError(
      exitCode,
      codeNameFor(exitCode),
      `Symlink/junction proibido para ${label}: ${candidatePath}`,
    );
  }
  const targetReal = realpathSync(resolved);
  if (!isWithinRealRoot(rootReal, targetReal)) {
    throw new ProcessError(
      exitCode,
      codeNameFor(exitCode),
      `Caminho fora do diretório raiz autorizado para ${label}: ${candidatePath}`,
    );
  }
  return targetReal;
}

/**
 * Resolves relPath under rootDir and rejects any escape, lexical ("..", absolute) or through
 * a symlink/junction. A target that does not exist yet is returned for the caller to report.
 */
export function resolveContainedPath(
  rootDir: string,
  relPath: string,
  label: string,
  exitCode: ProcessExitCode = EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
): string {
  const root = resolve(rootDir);
  const target = resolve(root, relPath);
  const escape = (): ProcessError =>
    new ProcessError(
      exitCode,
      codeNameFor(exitCode),
      `Caminho fora do diretório raiz autorizado para ${label}: ${relPath}`,
    );
  if (!isWithinRealRoot(root, target)) throw escape();
  let targetReal: string;
  try {
    targetReal = realpathSync(target);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return target;
    throw err;
  }
  if (!isWithinRealRoot(realpathSync(root), targetReal)) throw escape();
  return target;
}
