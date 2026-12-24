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
import {
  DEFAULT_DB_RELATIVE_PATH,
  MAX_CLI_INPUT_BYTES,
  assertNotUncPath,
  parseJsonFileOrStdin,
  resolveDbPath,
} from '../shared.js';

export const MAX_REQUEST_BYTES = MAX_CLI_INPUT_BYTES;
export { DEFAULT_DB_RELATIVE_PATH };

export interface ContextAdmitOptions {
  readonly requestPath: string;
  readonly dbPath?: string;
  readonly providersDir?: string;
  readonly fixturesDir?: string;
  readonly candidatesPath?: string;
  readonly readStdin?: () => Promise<string>;
}

const sharedMutex = new SessionMutex();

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

  const rawRequest = await parseJsonFileOrStdin(options.requestPath, {
    readStdin: options.readStdin,
    maxBytes: MAX_REQUEST_BYTES,
    label: 'requisição',
  });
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
