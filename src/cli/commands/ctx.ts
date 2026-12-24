import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CalibratedLexicalTokenCounter } from '../../adapters/token-counter/calibrated-lexical.js';
import { readCtxUri, type CtxReadResult } from '../../application/ctx-read.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import {
  SchemaRegistry,
  resolvePackageRoot,
  type SchemaEntry,
} from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import { assertNotUncPath, buildScope, parseIntFlag } from '../shared.js';

function loadCtxValidator(packageRoot: string): ContractValidator {
  const specs: readonly {
    readonly id: string;
    readonly file: string;
    readonly producer: string;
    readonly consumer: string;
  }[] = [
    {
      id: 'aether.ChunkDescriptor/v1',
      file: 'contracts/aether.chunk-descriptor.v1.schema.json',
      producer: 'aether',
      consumer: 'planner',
    },
    {
      id: 'aether.CtxReadResult/v1',
      file: 'contracts/aether.ctx-read-result.v1.schema.json',
      producer: 'aether',
      consumer: 'harness',
    },
  ];
  const entries: SchemaEntry[] = specs.map((spec) => {
    const schema = JSON.parse(readFileSync(resolve(packageRoot, spec.file), 'utf8')) as Record<
      string,
      unknown
    >;
    return {
      id: spec.id,
      $id: String(schema['$id'] ?? ''),
      file: spec.file,
      producer: spec.producer,
      consumer: spec.consumer,
      schema,
    };
  });
  return new ContractValidator(new SchemaRegistry(entries), { eagerCompile: false });
}

export interface CtxReadCliOptions {
  readonly uri: string;
  readonly rootDir?: string | undefined;
  readonly timeoutMs?: string | undefined;
  readonly maxTokens?: string | undefined;
  readonly expectedGitRev?: string | undefined;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
}

export async function runCtxRead(
  options: CtxReadCliOptions,
  packageRoot: string = resolvePackageRoot(),
): Promise<CtxReadResult> {
  const timeoutMs =
    options.timeoutMs !== undefined ? parseIntFlag(options.timeoutMs, '--timeout-ms') : undefined;
  const maxTokens =
    options.maxTokens !== undefined ? parseIntFlag(options.maxTokens, '--max-tokens') : undefined;

  if (options.rootDir !== undefined) {
    if (options.rootDir.trim().length === 0) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Flag --root não pode ser vazia.',
      );
    }
    assertNotUncPath(options.rootDir, '--root');
  }

  if (options.expectedGitRev !== undefined && options.expectedGitRev.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag --expected-git-rev não pode ser vazia.',
    );
  }

  const rootDir = options.rootDir ?? process.cwd();
  const scope = buildScope(options.workspace, options.project, options.role);
  const tokenCounter = new CalibratedLexicalTokenCounter();
  const validator = loadCtxValidator(packageRoot);

  // Dynamic import keeps CLI cold start free of CTX/WASM modules until `ctx read` executes.
  const { CtxTreesitterCodeProvider } = await import('../../adapters/ctx/ctx-provider.js');
  const codeProvider = new CtxTreesitterCodeProvider({
    rootDir,
    tokenCounter,
  });

  return readCtxUri({
    uri: options.uri,
    scope,
    codeProvider,
    tokenCounter,
    validator,
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(maxTokens !== undefined ? { maxTokens } : {}),
    ...(options.expectedGitRev !== undefined ? { expectedGitRev: options.expectedGitRev } : {}),
  });
}
