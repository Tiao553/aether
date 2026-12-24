import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadManifest, resolvePackageRoot } from '../../contracts/registry.js';
import {
  assertNotUncPath,
  parseIntFlag,
  resolveBlobDir,
  resolveDbPath,
} from '../shared.js';

export interface McpServeCliOptions {
  readonly readOnly: boolean;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
  readonly rootDir?: string | undefined;
  readonly dbPath?: string | undefined;
  readonly blobDir?: string | undefined;
  readonly timeoutMs?: string | undefined;
  readonly maxTokens?: string | undefined;
  readonly input?: NodeJS.ReadableStream | undefined;
  readonly output?: NodeJS.WritableStream | undefined;
}

export async function runMcpServe(
  options: McpServeCliOptions,
  packageRoot: string = resolvePackageRoot(),
): Promise<void> {
  if (options.readOnly !== true) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória --read-only ausente em "aether mcp serve". O servidor MCP do Aether é estritamente read-only opt-in.',
    );
  }

  const workspaceId = options.workspace?.trim() ?? '';
  if (workspaceId.length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória --workspace <id> ausente ou vazia em "aether mcp serve --read-only".',
    );
  }

  const projectId = options.project?.trim() ?? '';
  if (projectId.length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória --project <id> ausente ou vazia em "aether mcp serve --read-only".',
    );
  }

  const role = options.role !== undefined ? options.role.trim() : 'builder';
  if (role.length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag --role não pode ser vazia em "aether mcp serve --read-only".',
    );
  }

  if (options.rootDir !== undefined) {
    if (options.rootDir.trim().length === 0) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Flag --root não pode ser vazia em "aether mcp serve --read-only".',
      );
    }
    assertNotUncPath(options.rootDir, '--root');
  }

  const timeoutMsCap =
    options.timeoutMs !== undefined ? parseIntFlag(options.timeoutMs, '--timeout-ms') : undefined;
  const maxTokensCap =
    options.maxTokens !== undefined ? parseIntFlag(options.maxTokens, '--max-tokens') : undefined;

  const rootDir = options.rootDir ?? process.cwd();
  const dbPath = resolveDbPath(options.dbPath);
  const blobDir = resolveBlobDir(options.blobDir);
  const manifest = loadManifest(packageRoot);

  const { McpReadOnlyServer } = await import('../../adapters/mcp/mcp-readonly-server.js');
  const server = new McpReadOnlyServer({
    rootDir,
    dbPath,
    blobDir,
    scope: {
      workspace_id: workspaceId,
      project_id: projectId,
      role,
    },
    packageRoot,
    serverVersion: manifest.cli_version,
    ...(timeoutMsCap !== undefined ? { timeoutMsCap } : {}),
    ...(maxTokensCap !== undefined ? { maxTokensCap } : {}),
  });

  await server.serve(options.input ?? process.stdin, options.output ?? process.stdout);
}
