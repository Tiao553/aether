import {
  DEFAULT_CTX_MAX_TOKENS,
  DEFAULT_CTX_TIMEOUT_MS,
  MAX_CTX_MAX_TOKENS,
  MAX_CTX_TIMEOUT_MS,
  MIN_CTX_MAX_TOKENS,
  MIN_CTX_TIMEOUT_MS,
  readCtxUri,
} from '../../application/ctx-read.js';
import { restoreOutputByUri, searchArtifacts } from '../../application/output-restore.js';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
  redactMessage,
  redactValue,
} from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import type { ScopeRef } from '../../domain/layers.js';
import type { CodeProvider } from '../../ports/code-provider.js';
import type { TokenCounter } from '../../ports/token-counter.js';
import { AtomicBlobStore } from '../blob/atomic-blob-store.js';
import { resolveValidatedRootDir } from '../ctx/uri-parser.js';
import { SqliteStoreAdapter } from '../sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../token-counter/calibrated-lexical.js';

export const MAX_MCP_LINE_BYTES = 1_048_576;
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const DEFAULT_MCP_PROTOCOL_VERSION = SUPPORTED_MCP_PROTOCOL_VERSIONS[0];

const JSONRPC_PARSE_ERROR = -32700;
const JSONRPC_INVALID_REQUEST = -32600;
const JSONRPC_METHOD_NOT_FOUND = -32601;
const JSONRPC_INVALID_PARAMS = -32602;

const ALLOWED_CTX_READ_KEYS: ReadonlySet<string> = new Set([
  'uri',
  'expected_git_rev',
  'max_tokens',
  'timeout_ms',
]);

const ALLOWED_OUTPUT_RESTORE_KEYS: ReadonlySet<string> = new Set([
  'artifact_uri',
  'query',
  'session_id',
  'limit',
]);

const MAX_MCP_OUTPUT_RESTORE_LIMIT = 50;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

type JsonRpcId = string | number | null;

function isValidJsonRpcId(value: unknown): value is JsonRpcId {
  return (
    value === null ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

interface McpToolAnnotations {
  readonly readOnlyHint: true;
  readonly destructiveHint: false;
  readonly idempotentHint: true;
  readonly openWorldHint: false;
}

interface McpToolDefinition {
  readonly name: 'ctx_read' | 'output_restore';
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
  readonly annotations: McpToolAnnotations;
}

interface McpCallToolResult {
  readonly content: readonly [{ readonly type: 'text'; readonly text: string }];
  readonly isError: boolean;
}

export interface McpReadOnlyServerOptions {
  readonly rootDir: string;
  readonly dbPath: string;
  readonly blobDir: string;
  readonly scope: ScopeRef;
  readonly maxTokensCap?: number | undefined;
  readonly timeoutMsCap?: number | undefined;
  readonly packageRoot?: string | undefined;
  readonly serverVersion?: string | undefined;
  readonly codeProvider?: CodeProvider | undefined;
  readonly tokenCounter?: TokenCounter | undefined;
  readonly validator?: ContractValidator | undefined;
}

function makeToolError(code: string, message: string, details?: Record<string, unknown>): McpCallToolResult {
  const payload: Record<string, unknown> = {
    code,
    message: redactMessage(message),
    ...(details !== undefined ? { details: redactValue(details) } : {}),
  };
  return {
    isError: true,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}

function makeToolSuccess(payload: unknown): McpCallToolResult {
  return {
    isError: false,
    content: [{ type: 'text', text: JSON.stringify(payload) }],
  };
}

function negotiateProtocolVersion(requested: unknown): string {
  if (typeof requested === 'string') {
    for (const supported of SUPPORTED_MCP_PROTOCOL_VERSIONS) {
      if (requested === supported) {
        return supported;
      }
    }
  }
  return DEFAULT_MCP_PROTOCOL_VERSION;
}

export class McpReadOnlyServer {
  private readonly rootReal: string;
  private readonly dbPath: string;
  private readonly blobDir: string;
  private readonly scope: ScopeRef;
  private readonly maxTokensCap: number;
  private readonly timeoutMsCap: number;
  private readonly packageRoot: string;
  private readonly serverVersion: string;
  private readonly tokenCounter: TokenCounter;
  private readonly injectedCodeProvider: CodeProvider | undefined;
  private cachedCodeProvider: CodeProvider | undefined;
  private cachedValidator: ContractValidator | undefined;
  private readonly tools: readonly McpToolDefinition[];

  constructor(options: McpReadOnlyServerOptions) {
    this.rootReal = resolveValidatedRootDir(options.rootDir);
    this.dbPath = options.dbPath;
    this.blobDir = options.blobDir;
    this.scope = Object.freeze({
      workspace_id: options.scope.workspace_id,
      project_id: options.scope.project_id,
      role: options.scope.role,
    });

    const maxTokensCap = options.maxTokensCap ?? DEFAULT_CTX_MAX_TOKENS;
    if (
      !Number.isInteger(maxTokensCap) ||
      maxTokensCap < MIN_CTX_MAX_TOKENS ||
      maxTokensCap > MAX_CTX_MAX_TOKENS
    ) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Teto --max-tokens inválido para servidor MCP (${MIN_CTX_MAX_TOKENS}..${MAX_CTX_MAX_TOKENS}): ${String(maxTokensCap)}`,
      );
    }
    this.maxTokensCap = maxTokensCap;

    const timeoutMsCap = options.timeoutMsCap ?? DEFAULT_CTX_TIMEOUT_MS;
    if (
      !Number.isInteger(timeoutMsCap) ||
      timeoutMsCap < MIN_CTX_TIMEOUT_MS ||
      timeoutMsCap > MAX_CTX_TIMEOUT_MS
    ) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Teto --timeout-ms inválido para servidor MCP (${MIN_CTX_TIMEOUT_MS}..${MAX_CTX_TIMEOUT_MS}): ${String(timeoutMsCap)}`,
      );
    }
    this.timeoutMsCap = timeoutMsCap;

    this.packageRoot = options.packageRoot ?? resolvePackageRoot();
    this.serverVersion = options.serverVersion ?? '0.5.0';
    this.tokenCounter = options.tokenCounter ?? new CalibratedLexicalTokenCounter();
    this.injectedCodeProvider = options.codeProvider;
    this.cachedValidator = options.validator;

    const readOnlyAnnotations: McpToolAnnotations = {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    };

    this.tools = Object.freeze([
      {
        name: 'ctx_read',
        description:
          'Read a bounded deterministic (D3) code or document slice via ctx:// URI within the startup-pinned repository root (read-only).',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['uri'],
          properties: {
            uri: {
              type: 'string',
              minLength: 7,
              description: 'Canonical ctx://<path>[#<symbol>|#L<start>-L<end>] URI.',
            },
            expected_git_rev: {
              type: 'string',
              minLength: 1,
              description: 'Optional expected Git commit SHA or source_revision for freshness validation.',
            },
            max_tokens: {
              type: 'integer',
              minimum: MIN_CTX_MAX_TOKENS,
              maximum: this.maxTokensCap,
              description: 'Maximum estimated tokens returned in the slice (clamped to server cap).',
            },
            timeout_ms: {
              type: 'integer',
              minimum: MIN_CTX_TIMEOUT_MS,
              maximum: this.timeoutMsCap,
              description: 'Maximum extraction timeout in milliseconds (clamped to server cap).',
            },
          },
        },
        annotations: readOnlyAnnotations,
      },
      {
        name: 'output_restore',
        description:
          'Restore an offloaded artifact byte-for-byte via artifact://sha256/<64-hex> or run a scope-isolated FTS5 lexical search (read-only).',
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          properties: {
            artifact_uri: {
              type: 'string',
              minLength: 1,
              description: 'Canonical artifact://sha256/<64-hex> URI (mutually exclusive with query).',
            },
            query: {
              type: 'string',
              minLength: 1,
              description: 'FTS5 lexical query restricted to the startup-pinned workspace/project scope.',
            },
            session_id: {
              type: 'string',
              minLength: 1,
              description: 'Optional session_id filter for FTS5 search.',
            },
            limit: {
              type: 'integer',
              minimum: 1,
              maximum: MAX_MCP_OUTPUT_RESTORE_LIMIT,
              description: `Maximum FTS5 matches (1..${MAX_MCP_OUTPUT_RESTORE_LIMIT}).`,
            },
          },
        },
        annotations: readOnlyAnnotations,
      },
    ]);
  }

  private getValidator(): ContractValidator {
    if (!this.cachedValidator) {
      const registry = loadSchemaRegistry(this.packageRoot);
      this.cachedValidator = new ContractValidator(registry, { eagerCompile: false });
    }
    return this.cachedValidator;
  }

  private async getCodeProvider(): Promise<CodeProvider> {
    if (this.injectedCodeProvider) {
      return this.injectedCodeProvider;
    }
    if (!this.cachedCodeProvider) {
      const { CtxTreesitterCodeProvider } = await import('../ctx/ctx-provider.js');
      this.cachedCodeProvider = new CtxTreesitterCodeProvider({
        rootDir: this.rootReal,
        tokenCounter: this.tokenCounter,
      });
    }
    return this.cachedCodeProvider;
  }

  private async executeCtxReadTool(args: Record<string, unknown>): Promise<McpCallToolResult> {
    for (const key of Object.keys(args)) {
      if (!ALLOWED_CTX_READ_KEYS.has(key)) {
        return makeToolError(
          'INVALID_TOOL_ARGUMENTS',
          `Argumento não permitido para ctx_read: "${key}" (escopo e raiz são imutáveis no startup).`,
        );
      }
    }

    const rawUri = args['uri'];
    if (typeof rawUri !== 'string' || rawUri.trim().length === 0) {
      return makeToolError(
        'INVALID_TOOL_ARGUMENTS',
        'Argumento obrigatório "uri" ausente ou inválido em ctx_read.',
      );
    }

    const rawExpectedRev = args['expected_git_rev'];
    if (rawExpectedRev !== undefined && typeof rawExpectedRev !== 'string') {
      return makeToolError(
        'INVALID_TOOL_ARGUMENTS',
        'Argumento "expected_git_rev" deve ser string.',
      );
    }

    let effectiveMaxTokens = this.maxTokensCap;
    const rawMaxTokens = args['max_tokens'];
    if (rawMaxTokens !== undefined) {
      if (
        typeof rawMaxTokens !== 'number' ||
        !Number.isInteger(rawMaxTokens) ||
        rawMaxTokens < MIN_CTX_MAX_TOKENS
      ) {
        return makeToolError(
          'INVALID_TOOL_ARGUMENTS',
          `Argumento "max_tokens" inválido (esperado inteiro >= ${MIN_CTX_MAX_TOKENS}).`,
        );
      }
      effectiveMaxTokens = Math.min(rawMaxTokens, this.maxTokensCap);
    }

    let effectiveTimeoutMs = this.timeoutMsCap;
    const rawTimeoutMs = args['timeout_ms'];
    if (rawTimeoutMs !== undefined) {
      if (
        typeof rawTimeoutMs !== 'number' ||
        !Number.isInteger(rawTimeoutMs) ||
        rawTimeoutMs < MIN_CTX_TIMEOUT_MS
      ) {
        return makeToolError(
          'INVALID_TOOL_ARGUMENTS',
          `Argumento "timeout_ms" inválido (esperado inteiro >= ${MIN_CTX_TIMEOUT_MS}).`,
        );
      }
      effectiveTimeoutMs = Math.min(rawTimeoutMs, this.timeoutMsCap);
    }

    try {
      const codeProvider = await this.getCodeProvider();
      const result = await readCtxUri({
        uri: rawUri,
        scope: this.scope,
        codeProvider,
        tokenCounter: this.tokenCounter,
        validator: this.getValidator(),
        maxTokens: effectiveMaxTokens,
        timeoutMs: effectiveTimeoutMs,
        ...(rawExpectedRev !== undefined ? { expectedGitRev: rawExpectedRev } : {}),
      });
      return makeToolSuccess(result);
    } catch (err: unknown) {
      return this.formatToolException(err);
    }
  }

  private executeOutputRestoreTool(args: Record<string, unknown>): McpCallToolResult {
    for (const key of Object.keys(args)) {
      if (!ALLOWED_OUTPUT_RESTORE_KEYS.has(key)) {
        return makeToolError(
          'INVALID_TOOL_ARGUMENTS',
          `Argumento não permitido para output_restore: "${key}" (escopo workspace/project/role é imutável no startup).`,
        );
      }
    }

    const rawUri = args['artifact_uri'];
    const rawQuery = args['query'];
    const rawSessionId = args['session_id'];
    const rawLimit = args['limit'];

    if (rawUri !== undefined && typeof rawUri !== 'string') {
      return makeToolError('INVALID_TOOL_ARGUMENTS', 'Argumento "artifact_uri" deve ser string.');
    }
    if (rawQuery !== undefined && typeof rawQuery !== 'string') {
      return makeToolError('INVALID_TOOL_ARGUMENTS', 'Argumento "query" deve ser string.');
    }
    if (rawSessionId !== undefined && typeof rawSessionId !== 'string') {
      return makeToolError('INVALID_TOOL_ARGUMENTS', 'Argumento "session_id" deve ser string.');
    }

    const hasUri = typeof rawUri === 'string' && rawUri.trim().length > 0;
    const hasQuery = typeof rawQuery === 'string' && rawQuery.trim().length > 0;
    if (hasUri === hasQuery) {
      return makeToolError(
        'INVALID_TOOL_ARGUMENTS',
        'Informe exatamente um entre "artifact_uri" OU "query" (mutuamente exclusivos).',
      );
    }

    let limit: number | undefined;
    if (rawLimit !== undefined) {
      if (
        typeof rawLimit !== 'number' ||
        !Number.isInteger(rawLimit) ||
        rawLimit < 1 ||
        rawLimit > MAX_MCP_OUTPUT_RESTORE_LIMIT
      ) {
        return makeToolError(
          'INVALID_TOOL_ARGUMENTS',
          `Argumento "limit" inválido (esperado inteiro em 1..${MAX_MCP_OUTPUT_RESTORE_LIMIT}).`,
        );
      }
      limit = rawLimit;
    }

    const store = new SqliteStoreAdapter(this.dbPath, { lazy: true });
    try {
      if (hasQuery && rawQuery !== undefined) {
        const result = searchArtifacts({
          query: rawQuery,
          scope: this.scope,
          ...(rawSessionId !== undefined ? { sessionId: rawSessionId } : {}),
          ...(limit !== undefined ? { limit } : {}),
          store,
        });
        return makeToolSuccess(result);
      }

      const blobStore = new AtomicBlobStore({ rootDir: this.blobDir });
      const result = restoreOutputByUri({
        artifactUri: rawUri ?? '',
        scope: this.scope,
        blobStore,
        store,
      });
      return makeToolSuccess(result);
    } catch (err: unknown) {
      return this.formatToolException(err);
    } finally {
      store.close();
    }
  }

  private formatToolException(err: unknown): McpCallToolResult {
    if (err instanceof DomainDecisionError) {
      return makeToolError(err.code, err.message, err.payload);
    }
    if (err instanceof ProcessError) {
      return makeToolError(
        err.code,
        err.message,
        err.details !== undefined ? { details: err.details } : undefined,
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    return makeToolError('OPERATIONAL_FAILURE', message);
  }

  async handleRawLine(line: string): Promise<string | null> {
    const trimmed = line.trim();
    if (trimmed.length === 0) {
      return null;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed) as unknown;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: JSONRPC_PARSE_ERROR,
          message: redactMessage(`JSON-RPC parse error: ${msg}`),
        },
      });
    }

    if (!isPlainObject(parsed)) {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: JSONRPC_INVALID_REQUEST,
          message: 'JSON-RPC request must be a JSON object.',
        },
      });
    }

    const hasId = Object.prototype.hasOwnProperty.call(parsed, 'id');
    const rawId = parsed['id'];
    if (hasId && !isValidJsonRpcId(rawId)) {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: JSONRPC_INVALID_REQUEST,
          message: 'JSON-RPC "id" must be a string, finite number, or null.',
        },
      });
    }
    const id: JsonRpcId | undefined = hasId ? (rawId as JsonRpcId) : undefined;

    if (parsed['jsonrpc'] !== '2.0' || typeof parsed['method'] !== 'string' || parsed['method'].length === 0) {
      return JSON.stringify({
        jsonrpc: '2.0',
        id: id ?? null,
        error: {
          code: JSONRPC_INVALID_REQUEST,
          message: 'Invalid JSON-RPC 2.0 request envelope.',
        },
      });
    }

    const method = parsed['method'];
    const params = parsed['params'];
    const isNotification = id === undefined;

    const replyResult = (result: unknown): string | null => {
      if (isNotification) return null;
      return JSON.stringify({ jsonrpc: '2.0', id, result });
    };

    const replyError = (code: number, message: string): string | null => {
      if (isNotification) return null;
      return JSON.stringify({
        jsonrpc: '2.0',
        id,
        error: {
          code,
          message: redactMessage(message),
        },
      });
    };

    switch (method) {
      case 'initialize': {
        const requestedVersion = isPlainObject(params) ? params['protocolVersion'] : undefined;
        return replyResult({
          protocolVersion: negotiateProtocolVersion(requestedVersion),
          capabilities: {
            tools: {
              listChanged: false,
            },
          },
          serverInfo: {
            name: 'aether-mcp-readonly',
            version: this.serverVersion,
          },
        });
      }

      case 'notifications/initialized':
      case 'initialized': {
        return isNotification ? null : replyResult({});
      }

      case 'ping': {
        return replyResult({});
      }

      case 'tools/list': {
        return replyResult({
          tools: this.tools,
        });
      }

      case 'tools/call': {
        if (!isPlainObject(params)) {
          return replyError(JSONRPC_INVALID_PARAMS, 'tools/call requires an object "params".');
        }
        const toolName = params['name'];
        if (typeof toolName !== 'string' || toolName.length === 0) {
          return replyError(JSONRPC_INVALID_PARAMS, 'tools/call requires non-empty string "params.name".');
        }
        const rawArgs = params['arguments'];
        if (rawArgs !== undefined && !isPlainObject(rawArgs)) {
          return replyError(JSONRPC_INVALID_PARAMS, 'tools/call "params.arguments" must be an object.');
        }
        const toolArgs = rawArgs ?? {};

        if (toolName === 'ctx_read') {
          const callResult = await this.executeCtxReadTool(toolArgs);
          return replyResult(callResult);
        }
        if (toolName === 'output_restore') {
          const callResult = this.executeOutputRestoreTool(toolArgs);
          return replyResult(callResult);
        }
        return replyError(
          JSONRPC_INVALID_PARAMS,
          `Unknown or disallowed tool "${toolName}". Strictly read-only tools permitted: ctx_read, output_restore.`,
        );
      }

      default: {
        return replyError(JSONRPC_METHOD_NOT_FOUND, `Method not found: ${method}`);
      }
    }
  }

  async serve(
    input: NodeJS.ReadableStream,
    output: NodeJS.WritableStream,
  ): Promise<void> {
    const chunks: Buffer[] = [];
    let currentLineBytes = 0;
    let oversized = false;

    let brokenPipe = false;

    const onOutputError = (err: unknown): void => {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? (err as { readonly code?: unknown }).code
          : undefined;
      if (code === 'EPIPE') {
        brokenPipe = true;
        return;
      }
      throw err;
    };

    const writeFrame = (frame: string): void => {
      if (brokenPipe || (output as { readonly destroyed?: boolean }).destroyed === true) {
        brokenPipe = true;
        return;
      }
      try {
        output.write(`${frame}\n`);
      } catch (err: unknown) {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? (err as { readonly code?: unknown }).code
            : undefined;
        if (code === 'EPIPE') {
          brokenPipe = true;
          return;
        }
        throw err;
      }
    };

    const flushLine = async (): Promise<void> => {
      if (brokenPipe) {
        chunks.length = 0;
        currentLineBytes = 0;
        oversized = false;
        return;
      }
      if (oversized) {
        chunks.length = 0;
        currentLineBytes = 0;
        oversized = false;
        writeFrame(
          JSON.stringify({
            jsonrpc: '2.0',
            id: null,
            error: {
              code: JSONRPC_INVALID_REQUEST,
              message: `Frame exceeds maximum line size of ${MAX_MCP_LINE_BYTES} bytes.`,
            },
          }),
        );
        return;
      }

      if (currentLineBytes === 0) {
        chunks.length = 0;
        return;
      }

      const rawBuf = chunks.length === 1 ? (chunks[0] as Buffer) : Buffer.concat(chunks, currentLineBytes);
      chunks.length = 0;
      currentLineBytes = 0;

      const line = rawBuf.toString('utf8').replace(/\r$/, '');
      const response = await this.handleRawLine(line);
      if (response !== null) {
        writeFrame(response);
      }
    };

    output.on('error', onOutputError);
    try {
      for await (const rawChunk of input) {
        if (brokenPipe) break;
        const buf = Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk), 'utf8');
        let offset = 0;
        while (offset < buf.length && !brokenPipe) {
          const nlIdx = buf.indexOf(0x0a, offset);
          if (nlIdx === -1) {
            const slice = buf.subarray(offset);
            if (!oversized) {
              if (currentLineBytes + slice.length > MAX_MCP_LINE_BYTES) {
                oversized = true;
                chunks.length = 0;
                currentLineBytes = 0;
              } else if (slice.length > 0) {
                chunks.push(Buffer.from(slice));
                currentLineBytes += slice.length;
              }
            }
            break;
          }

          const slice = buf.subarray(offset, nlIdx);
          if (!oversized) {
            if (currentLineBytes + slice.length > MAX_MCP_LINE_BYTES) {
              oversized = true;
              chunks.length = 0;
              currentLineBytes = 0;
            } else if (slice.length > 0) {
              chunks.push(Buffer.from(slice));
              currentLineBytes += slice.length;
            }
          }
          await flushLine();
          offset = nlIdx + 1;
        }
      }

      if (!brokenPipe && (oversized || currentLineBytes > 0)) {
        await flushLine();
      }
    } finally {
      output.removeListener('error', onOutputError);
    }
  }
}
