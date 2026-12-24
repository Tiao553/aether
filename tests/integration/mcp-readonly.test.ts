import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { MAX_MCP_LINE_BYTES, McpReadOnlyServer } from '../../src/adapters/mcp/mcp-readonly-server.js';
import { runCli } from '../../src/cli/index.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';

const ROOT = resolvePackageRoot();
const BIN_PATH = resolve(ROOT, 'dist/cli/bin.js');
const CTX_REPO = resolve(ROOT, 'tests/fixtures/ctx-repo');
const PYTEST_LOG = resolve(ROOT, 'tests/fixtures/outputs/pytest-fail.log');

function runMcpSubprocess(
  args: readonly string[],
  frames: readonly unknown[],
): { readonly status: number | null; readonly stderr: string; readonly responses: readonly Record<string, unknown>[] } {
  const input = frames.map((f) => JSON.stringify(f)).join('\n') + '\n';
  const res = spawnSync(process.execPath, [BIN_PATH, ...args], {
    cwd: ROOT,
    input,
    encoding: 'utf8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  if (res.error) throw res.error;
  const responses = res.stdout
    .trim()
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  return {
    status: res.status,
    stderr: res.stderr,
    responses,
  };
}

describe('Opt-in Read-Only MCP stdio Server (AT-314, AT-315)', () => {
  const registry = loadSchemaRegistry(ROOT);
  const validator = new ContractValidator(registry);

  it('AT-314: rejects missing --read-only or missing --workspace/--project with exit 2 before reading stdin', () => {
    const missingReadOnly = spawnSync(
      process.execPath,
      [BIN_PATH, 'mcp', 'serve', '--workspace', 'ws-01', '--project', 'proj-a', '--root', CTX_REPO],
      { cwd: ROOT, input: '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    expect(missingReadOnly.status).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(missingReadOnly.stdout).toBe('');
    expect(JSON.parse(missingReadOnly.stderr)['code']).toBe('INVALID_SCHEMA_OR_ARGS');

    const missingWorkspace = spawnSync(
      process.execPath,
      [BIN_PATH, 'mcp', 'serve', '--read-only', '--project', 'proj-a', '--root', CTX_REPO],
      { cwd: ROOT, input: '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    expect(missingWorkspace.status).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(missingWorkspace.stdout).toBe('');

    const missingProject = spawnSync(
      process.execPath,
      [BIN_PATH, 'mcp', 'serve', '--read-only', '--workspace', 'ws-01', '--root', CTX_REPO],
      { cwd: ROOT, input: '', encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] },
    );
    expect(missingProject.status).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(missingProject.stdout).toBe('');
  });

  it('AT-314: serves full stdio JSON-RPC 2.0 lifecycle (initialize, initialized, ping, tools/list, ctx_read, output_restore) and exits 0 cleanly on EOF', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-mcp-at314-'));
    try {
      const dbPath = join(tempDir, 'mcp.db');
      const blobDir = join(tempDir, 'blobs');

      // Seed an offloaded artifact in ws-01 / proj-a
      let offOut = '';
      const offCode = await runCli(
        [
          'output',
          'offload',
          PYTEST_LOG,
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--session',
          'sess-mcp',
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        {
          writeStdout: (c) => {
            offOut += c;
          },
          writeStderr: () => {},
        },
        ROOT,
      );
      expect(offCode).toBe(EXIT_CODES.OK);
      const offloaded = JSON.parse(offOut) as { artifact_uri: string; sha256: string };

      const run = runMcpSubprocess(
        [
          'mcp',
          'serve',
          '--read-only',
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--root',
          CTX_REPO,
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
        ],
        [
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: {
              protocolVersion: '2025-06-18',
              capabilities: {},
              clientInfo: { name: 'aether-test', version: '1.0.0' },
            },
          },
          { jsonrpc: '2.0', method: 'notifications/initialized' },
          { jsonrpc: '2.0', id: 2, method: 'ping' },
          { jsonrpc: '2.0', id: 3, method: 'tools/list' },
          {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'ctx_read', arguments: { uri: 'ctx://src/app.ts#compute' } },
          },
          {
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'output_restore', arguments: { artifact_uri: offloaded.artifact_uri } },
          },
          {
            jsonrpc: '2.0',
            id: 6,
            method: 'tools/call',
            params: { name: 'output_restore', arguments: { query: 'PermissionError', limit: 5 } },
          },
        ],
      );

      expect(run.status).toBe(0);
      expect(run.stderr).toBe('');
      // 7 frames sent, 1 notification -> exactly 6 responses
      expect(run.responses).toHaveLength(6);

      // [0] initialize
      const initRes = run.responses[0]?.['result'] as Record<string, unknown>;
      expect(initRes['protocolVersion']).toBe('2025-06-18');
      expect((initRes['serverInfo'] as Record<string, unknown>)['name']).toBe('aether-mcp-readonly');

      // [1] ping
      expect(run.responses[1]?.['id']).toBe(2);
      expect(run.responses[1]?.['result']).toEqual({});

      // [2] tools/list -> strictly 2 read-only tools & output_restore limit capped at 50
      const toolsRes = run.responses[2]?.['result'] as {
        tools: Array<{
          name: string;
          annotations: Record<string, boolean>;
          inputSchema: { properties: Record<string, Record<string, unknown>> };
        }>;
      };
      expect(toolsRes.tools.map((t) => t.name)).toEqual(['ctx_read', 'output_restore']);
      for (const tool of toolsRes.tools) {
        expect(tool.annotations['readOnlyHint']).toBe(true);
        expect(tool.annotations['destructiveHint']).toBe(false);
        expect(tool.annotations['idempotentHint']).toBe(true);
        expect(tool.annotations['openWorldHint']).toBe(false);
      }
      expect(toolsRes.tools[1]?.inputSchema.properties['limit']?.['maximum']).toBe(50);

      // [3] ctx_read
      const ctxTool = run.responses[3]?.['result'] as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
      };
      expect(ctxTool.isError).toBe(false);
      const ctxPayload = JSON.parse(ctxTool.content[0]?.text ?? '{}') as Record<string, unknown>;
      expect(validator.validate('aether.CtxReadResult/v1', ctxPayload).valid).toBe(true);
      expect(ctxPayload['extraction_mode']).toBe('treesitter_wasm');
      expect(ctxPayload['symbol']).toBe('compute');

      // [4] output_restore by artifact_uri
      const restoreTool = run.responses[4]?.['result'] as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
      };
      expect(restoreTool.isError).toBe(false);
      const restorePayload = JSON.parse(restoreTool.content[0]?.text ?? '{}') as Record<string, unknown>;
      expect(restorePayload['schema']).toBe('aether.OutputRestoreResult/v1');
      expect(restorePayload['verified']).toBe(true);
      expect(restorePayload['sha256']).toBe(offloaded.sha256);

      // [5] output_restore by FTS5 query
      const searchTool = run.responses[5]?.['result'] as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
      };
      expect(searchTool.isError).toBe(false);
      const searchPayload = JSON.parse(searchTool.content[0]?.text ?? '{}') as Record<string, unknown>;
      expect(searchPayload['mode']).toBe('search');
      expect(Number(searchPayload['count'])).toBeGreaterThanOrEqual(1);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-315: blocks cross-project access, path traversal, scope overrides, unknown write tools (-32602), redacts secrets, and enforces 1 MiB line cap', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-mcp-at315-'));
    try {
      const dbPath = join(tempDir, 'mcp-sec.db');
      const blobDir = join(tempDir, 'blobs');

      // Seed artifact in proj-b; MCP server is pinned to proj-a
      let offOut = '';
      const offCode = await runCli(
        [
          'output',
          'offload',
          PYTEST_LOG,
          '--workspace',
          'ws-01',
          '--project',
          'proj-b',
          '--session',
          'sess-b',
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
          '--json',
        ],
        {
          writeStdout: (c) => {
            offOut += c;
          },
          writeStderr: () => {},
        },
        ROOT,
      );
      expect(offCode).toBe(EXIT_CODES.OK);
      const projBArtifact = JSON.parse(offOut) as { artifact_uri: string };

      const run = runMcpSubprocess(
        [
          'mcp',
          'serve',
          '--read-only',
          '--workspace',
          'ws-01',
          '--project',
          'proj-a',
          '--root',
          CTX_REPO,
          '--db',
          dbPath,
          '--blob-dir',
          blobDir,
        ],
        [
          // 1. Cross-project artifact restore -> isError: true
          {
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'output_restore', arguments: { artifact_uri: projBArtifact.artifact_uri } },
          },
          // 2. Scope override attempt -> isError: true
          {
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: {
              name: 'output_restore',
              arguments: { artifact_uri: projBArtifact.artifact_uri, project_id: 'proj-b' },
            },
          },
          // 3. Path traversal in ctx_read -> isError: true
          {
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'ctx_read', arguments: { uri: 'ctx://../escape.ts' } },
          },
          // 4. Unknown write tool -> JSON-RPC error -32602
          {
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'ctx_write', arguments: { uri: 'ctx://src/app.ts', content: 'pwn' } },
          },
          // 5. Secret leakage in error message (client_secret=...) -> redacted
          {
            jsonrpc: '2.0',
            id: 5,
            method: 'tools/call',
            params: { name: 'ctx_read', arguments: { uri: 'ctx://invalid?client_secret=super-top-secret-999' } },
          },
          // 6. output_restore limit > 50 -> isError: true (SPEC-01)
          {
            jsonrpc: '2.0',
            id: 6,
            method: 'tools/call',
            params: { name: 'output_restore', arguments: { query: 'PermissionError', limit: 51 } },
          },
        ],
      );

      expect(run.status).toBe(0);
      expect(run.stderr).toBe('');
      expect(run.responses).toHaveLength(6);

      // [0] Cross-project blocked
      const crossRes = run.responses[0]?.['result'] as { isError: boolean; content: Array<{ text: string }> };
      expect(crossRes.isError).toBe(true);
      expect(crossRes.content[0]?.text).not.toContain('PermissionError');

      // [1] Scope override blocked
      const overrideRes = run.responses[1]?.['result'] as { isError: boolean };
      expect(overrideRes.isError).toBe(true);

      // [2] Path traversal blocked
      const travRes = run.responses[2]?.['result'] as { isError: boolean };
      expect(travRes.isError).toBe(true);

      // [3] Unknown write tool -> JSON-RPC -32602
      const writeErr = run.responses[3]?.['error'] as { code: number; message: string };
      expect(writeErr.code).toBe(-32602);
      expect(writeErr.message).toContain('ctx_write');

      // [4] Secret redaction
      const secretRes = run.responses[4]?.['result'] as { isError: boolean; content: Array<{ text: string }> };
      expect(secretRes.isError).toBe(true);
      const secretText = secretRes.content[0]?.text ?? '';
      expect(secretText).not.toContain('super-top-secret-999');
      expect(secretText).toContain('client_secret=[REDACTED]');

      // [5] output_restore limit > 50 rejected
      const limitRes = run.responses[5]?.['result'] as { isError: boolean; content: Array<{ text: string }> };
      expect(limitRes.isError).toBe(true);
      expect(limitRes.content[0]?.text).toContain('1..50');

      // 7. Oversized > 1 MiB line cap enforcement + clean EPIPE exit
      const server = new McpReadOnlyServer({
        rootDir: CTX_REPO,
        dbPath,
        blobDir,
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
      });
      const inputStream = new PassThrough();
      const outputStream = new PassThrough();
      let capturedOut = '';
      outputStream.on('data', (chunk) => {
        capturedOut += String(chunk);
      });
      const servePromise = server.serve(inputStream, outputStream);
      inputStream.write(`${'a'.repeat(MAX_MCP_LINE_BYTES + 64)}\n`);
      inputStream.write(`${JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'ping' })}\n`);
      inputStream.end();
      await servePromise;

      const outLines = capturedOut
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Record<string, unknown>);
      expect(outLines).toHaveLength(2);
      expect((outLines[0]?.['error'] as { code: number })['code']).toBe(-32600);
      expect(outLines[1]?.['id']).toBe(9);
      expect(outLines[1]?.['result']).toEqual({});

      // EPIPE on output stream stops serve() cleanly without throwing
      const epipeIn = new PassThrough();
      const epipeOut = new PassThrough();
      const epipeServe = server.serve(epipeIn, epipeOut);
      epipeOut.emit('error', Object.assign(new Error('broken pipe'), { code: 'EPIPE' }));
      epipeIn.write(`${JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' })}\n`);
      epipeIn.end();
      await expect(epipeServe).resolves.toBeUndefined();
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
