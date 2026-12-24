import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
} from '../../contracts/exit-codes.js';
import {
  assertNoSymlinkAncestors,
  assertNotUncPath,
  isWithinRealRoot,
} from '../../contracts/path-safety.js';
import {
  CtxUriSyntaxError,
  parseCtxUri,
  type ParsedCtxUri,
} from '../../domain/ctx-uri.js';

export const MAX_CTX_FILE_BYTES = 2 * 1024 * 1024;

export interface ContainedCtxFile {
  readonly rootReal: string;
  readonly fullPath: string;
  readonly relPosixPath: string;
  readonly sizeBytes: number;
}

export function parseCtxUriStrict(rawUri: string): ParsedCtxUri {
  try {
    return parseCtxUri(rawUri);
  } catch (err: unknown) {
    if (err instanceof CtxUriSyntaxError) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        err.message,
      );
    }
    throw err;
  }
}

export function resolveValidatedRootDir(rootDir: string): string {
  if (typeof rootDir !== 'string' || rootDir.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag --root não pode ser vazia.',
    );
  }
  assertNotUncPath(rootDir, '--root');
  assertNoSymlinkAncestors(rootDir, '--root');

  const resolvedRoot = resolve(rootDir);
  if (!existsSync(resolvedRoot)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Diretório --root não encontrado: ${rootDir}`,
    );
  }
  const rootStat = lstatSync(resolvedRoot);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Diretório --root inválido ou symlink/junction proibido: ${rootDir}`,
    );
  }
  return realpathSync(resolvedRoot);
}

export function normalizeRelativePosixPathStrict(rawRelPath: string, label: string): string {
  const parsed = parseCtxUriStrict(`ctx://${rawRelPath}`);
  if (parsed.target.kind !== 'file') {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho relativo inválido para ${label}: ${rawRelPath}`,
    );
  }
  return parsed.path;
}

/**
 * Resolve relPosixPath sob rootDir rejeitando UNC, path traversal, symlinks/junctions
 * em qualquer segmento intermediário ou alvo, e escape fora de realpathSync(rootDir).
 */
export function resolveContainedCtxPath(
  rootDir: string,
  relPosixPath: string,
  uriForDecision: string,
  maxFileBytes: number = MAX_CTX_FILE_BYTES,
): ContainedCtxFile {
  const rootReal = resolveValidatedRootDir(rootDir);
  const segments = relPosixPath.split('/');

  let cursor = rootReal;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] as string;
    cursor = join(cursor, seg);
    let stat;
    try {
      stat = lstatSync(cursor);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new DomainDecisionError(
          EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
          'BLOCKED_REQUIRED_CONTEXT',
          `Arquivo não encontrado para ${uriForDecision}: ${relPosixPath}`,
          {
            status: 'blocked',
            reason: 'file_not_found',
            uri: uriForDecision,
            path: relPosixPath,
          },
        );
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro de I/O ao inspecionar ${relPosixPath}: ${msg}`,
      );
    }

    if (stat.isSymbolicLink()) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Symlink ou junction proibido em caminho CTX: ${relPosixPath}`,
      );
    }

    const isLast = i === segments.length - 1;
    if (!isLast && !stat.isDirectory()) {
      throw new DomainDecisionError(
        EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
        'BLOCKED_REQUIRED_CONTEXT',
        `Segmento intermediário não é diretório para ${uriForDecision}: ${relPosixPath}`,
        {
          status: 'blocked',
          reason: 'file_not_found',
          uri: uriForDecision,
          path: relPosixPath,
        },
      );
    }

    if (isLast) {
      if (!stat.isFile()) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Alvo CTX deve ser um arquivo regular: ${relPosixPath}`,
        );
      }
      const targetReal = realpathSync(cursor);
      if (!isWithinRealRoot(rootReal, targetReal)) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Caminho CTX escapa do diretório raiz autorizado: ${relPosixPath}`,
        );
      }
      if (stat.size > maxFileBytes) {
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Arquivo CTX excede o limite de segurança (${stat.size} > ${maxFileBytes} bytes): ${relPosixPath}`,
          [{ size_bytes: stat.size, max_bytes: maxFileBytes }],
        );
      }
      return {
        rootReal,
        fullPath: targetReal,
        relPosixPath,
        sizeBytes: stat.size,
      };
    }
  }

  throw new ProcessError(
    EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
    'INVALID_SCHEMA_OR_ARGS',
    `Caminho CTX vazio: ${uriForDecision}`,
  );
}
