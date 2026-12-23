import { lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createFixtureProviders } from '../../adapters/fixture-providers/fixture-providers.js';
import { SqliteStoreAdapter } from '../../adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../adapters/token-counter/calibrated-lexical.js';
import { admitContext, validateContextRequest } from '../../application/admit.js';
import { SessionMutex } from '../../application/session-mutex.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import type { ContextProjectionPayload } from '../../ports/sqlite-store.js';
import { assertNotUncPath, resolveDbPath } from '../shared.js';

export const MAX_REQUEST_BYTES = 10 * 1024 * 1024;
export const DEFAULT_DB_RELATIVE_PATH = join('.aether', 'aether.db');

export interface ContextAdmitOptions {
  readonly requestPath: string;
  readonly dbPath?: string;
  readonly providersDir?: string;
  readonly fixturesDir?: string;
  readonly candidatesPath?: string;
  readonly readStdin?: () => Promise<string>;
}

const sharedMutex = new SessionMutex();

async function readRequestJson(options: ContextAdmitOptions): Promise<unknown> {
  let raw: string;

  if (options.requestPath === '-') {
    if (!options.readStdin) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Leitura de stdin ("-") não está disponível neste contexto.',
      );
    }
    raw = await options.readStdin();
    if (Buffer.byteLength(raw, 'utf8') > MAX_REQUEST_BYTES) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Payload via stdin excede o limite de ${MAX_REQUEST_BYTES} bytes.`,
      );
    }
  } else {
    assertNotUncPath(options.requestPath, 'request-file');
    const fullPath = resolve(options.requestPath);
    let stats;
    try {
      stats = lstatSync(fullPath);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Arquivo de requisição não encontrado: ${options.requestPath}`,
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro de I/O ao inspecionar ${options.requestPath}: ${message}`,
      );
    }

    if (stats.isSymbolicLink() || !stats.isFile()) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Caminho de requisição deve ser um arquivo regular (symlinks e diretórios proibidos): ${options.requestPath}`,
      );
    }

    if (stats.size > MAX_REQUEST_BYTES) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo de requisição excede o limite (${stats.size} > ${MAX_REQUEST_BYTES} bytes).`,
      );
    }

    try {
      raw = readFileSync(fullPath, 'utf8');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao ler arquivo de requisição ${options.requestPath}: ${message}`,
      );
    }
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `JSON malformado na requisição: ${message}`,
    );
  }
}

export async function runContextAdmit(
  options: ContextAdmitOptions,
  rootDir: string = resolvePackageRoot(),
): Promise<ContextProjectionPayload> {
  if (options.requestPath.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Uso esperado: aether context admit <request-file|-> [--providers-dir <path>] [--db <path>] [--fixtures-dir <path>] [--candidates <file>] [--json]',
    );
  }

  const rawRequest = await readRequestJson(options);
  const registry = loadSchemaRegistry(rootDir);
  const validator = new ContractValidator(registry, { eagerCompile: false });

  // Valida contrato e orçamento ANTES de abrir/criar qualquer arquivo SQLite em disco.
  const prevalidatedRequest = validateContextRequest(validator, rawRequest);

  const explicitProvidersDir = options.providersDir ?? options.fixturesDir;
  if (explicitProvidersDir === undefined && options.candidatesPath === undefined) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Nenhum diretório de providers informado. Informe --providers-dir <path> (ou --fixtures-dir <path> / --candidates <file>); fallback implícito para tests/fixtures foi removido em R4.1.',
    );
  }
  if (explicitProvidersDir !== undefined) {
    assertNotUncPath(
      explicitProvidersDir,
      options.providersDir !== undefined ? '--providers-dir' : '--fixtures-dir',
    );
  }
  if (options.candidatesPath !== undefined) {
    assertNotUncPath(options.candidatesPath, '--candidates');
  }

  const dbPath = resolveDbPath(options.dbPath);
  const fixturesDir = explicitProvidersDir !== undefined ? resolve(explicitProvidersDir) : undefined;

  // GAP-07: lazy: true evita criar diretório/.db em disco quando o resultado é exit 2/3/4/5 em caminho novo.
  const store = new SqliteStoreAdapter(dbPath, { lazy: true });
  try {
    const providers =
      fixturesDir !== undefined
        ? createFixtureProviders({
            fixturesDir,
            validator,
            ...(options.candidatesPath !== undefined
              ? { candidatesPath: options.candidatesPath }
              : {}),
          })
        : createFixtureProviders({
            fixturesDir: join(rootDir, '__nonexistent_providers__'),
            validator,
            ...(options.candidatesPath !== undefined
              ? { candidatesPath: options.candidatesPath }
              : {}),
          });
    const tokenCounter = new CalibratedLexicalTokenCounter();
    return await admitContext({
      request: rawRequest,
      prevalidatedRequest,
      validator,
      store,
      providers,
      tokenCounter,
      mutex: sharedMutex,
    });
  } finally {
    store.close();
  }
}
