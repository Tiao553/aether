import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { admitContext } from '../../src/application/admit.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { DomainDecisionError, EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type { ContextProvider } from '../../src/ports/context-provider.js';
import { ScopeViolationError } from '../../src/ports/sqlite-store.js';

const execFileAsync = promisify(execFile);
const ROOT = resolvePackageRoot();

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (full.endsWith('.ts')) {
      results.push(full);
    }
  }
  return results;
}

const staticThemisProvider: ContextProvider = {
  name: 'themis',
  required: true,
  refPrefixes: ['handoff:'],
  async discover(query) {
    return {
      artifacts: [
        {
          item_id: 'themis:T-1',
          ref: 'handoff:T-1',
          layer: 'L0',
          producer: 'themis',
          origin: 'themis:handoff/T-1',
          source_revision: 'rev-1',
          digest: `sha256:${'c'.repeat(64)}`,
          scope: query.scope,
          untrusted_data: false,
          content: { objective: 'Keep WAL CAS consistent.' },
        },
      ],
      omissions: [],
    };
  },
};

function makeRequest(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 'aether.ContextRequest/v1',
    request_id: 'req-cas-1',
    session_id: 'sess-cas-1',
    harness: { name: 'copilot', version: '1.0.0', hook_event: 'pre.model' },
    scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
    model_profile: {
      id: 'claude-sonnet-4',
      input_limit: 200000,
      output_reserve: 8192,
      lacuna_ratio: 0.3,
    },
    required_refs: ['handoff:T-1'],
    expected_revision: 0,
    ...overrides,
  };
}

describe('SqliteStoreAdapter WAL, CAS concurrency, scope isolation, and encapsulation (AT-107, AT-110, AT-113)', () => {
  it('AT-113: enables WAL mode, foreign_keys=1, emits zero ExperimentalWarning, and isolates node:sqlite imports', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'aether-wal-test-'));
    try {
      const dbPath = join(tempDir, 'state.db');
      const store = new SqliteStoreAdapter(dbPath);
      try {
        const pragmas = store.inspectPragmas();
        expect(pragmas.journalMode.toLowerCase()).toBe('wal');
        expect(pragmas.foreignKeys).toBe(1);
      } finally {
        store.close();
      }

      // Probe em subprocesso garantindo zero ExperimentalWarning em stderr
      const probe = await execFileAsync(process.execPath, [
        '--input-type=module',
        '-e',
        `import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync(':memory:'); db.exec('SELECT 1'); db.close(); process.stdout.write('OK');`,
      ]);
      expect(probe.stdout).toBe('OK');
      expect(probe.stderr).toBe('');

      // Scan estático: node:sqlite permitido ESTRITAMENTE apenas em src/adapters/sqlite/ (GAP-11: zero carve-out para doctor.ts)
      const srcFiles = collectTsFiles(resolve(ROOT, 'src'));
      const allowedPrefix = resolve(ROOT, 'src/adapters/sqlite').toLowerCase();
      for (const file of srcFiles) {
        const normalized = resolve(file).toLowerCase();
        const isAllowed = normalized.startsWith(allowedPrefix);
        const content = readFileSync(file, 'utf8');
        if (!isAllowed) {
          expect(content, `Direct node:sqlite import forbidden in ${file}`).not.toMatch(
            /['"]node:sqlite['"]/,
          );
        }
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('AT-107: enforces CAS expected_revision and prevents lost updates under concurrent calls with SessionMutex', async () => {
    const store = new SqliteStoreAdapter(':memory:');
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const mutex = new SessionMutex();

    try {
      const outcomes = await Promise.allSettled([
        admitContext({
          request: makeRequest({ request_id: 'req-race-1', expected_revision: 0 }),
          validator,
          store,
          providers: [staticThemisProvider],
          tokenCounter,
          mutex,
        }),
        admitContext({
          request: makeRequest({ request_id: 'req-race-2', expected_revision: 0 }),
          validator,
          store,
          providers: [staticThemisProvider],
          tokenCounter,
          mutex,
        }),
      ]);

      const fulfilled = outcomes.filter((o) => o.status === 'fulfilled');
      const rejected = outcomes.filter((o) => o.status === 'rejected');
      expect(fulfilled.length).toBe(1);
      expect(rejected.length).toBe(1);

      const err = (rejected[0] as PromiseRejectedResult).reason;
      expect(err).toBeInstanceOf(DomainDecisionError);
      expect((err as DomainDecisionError).exitCode).toBe(EXIT_CODES.CAS_REVISION_CONFLICT);
      expect((err as DomainDecisionError).payload['status']).toBe('conflict');

      const session = store.getSession('sess-cas-1');
      expect(session?.revision).toBe(1);

      // Rejeita expected_revision > 0 para sessão inexistente
      const missingRes = store.commitAdmission({
        session_id: 'sess-missing',
        request_id: 'req-miss',
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        expectedRevision: 3,
        newItems: [],
        prefixDigest: `sha256:${'0'.repeat(64)}`,
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-miss',
          status: 'ok',
          revision: 4,
          window_state: 'FLOW_NORMAL',
          budget: { available_b: 1000, used_tokens: 0, lacuna_free_tokens: 1000, cache_prefix_intact: true },
          admitted_items: [],
          omissions: [],
        },
        nowIso: new Date().toISOString(),
      });
      expect(missingRes.kind).toBe('conflict');
    } finally {
      store.close();
    }
  });

  it('AT-110: blocks cross-project/cross-workspace continuation of an existing session_id', async () => {
    const store = new SqliteStoreAdapter(':memory:');
    const validator = new ContractValidator(loadSchemaRegistry(ROOT));
    const tokenCounter = new CalibratedLexicalTokenCounter();
    const mutex = new SessionMutex();

    try {
      await admitContext({
        request: makeRequest({ request_id: 'req-proj-a-1' }),
        validator,
        store,
        providers: [staticThemisProvider],
        tokenCounter,
        mutex,
      });

      await expect(
        admitContext({
          request: makeRequest({
            request_id: 'req-proj-b-1',
            expected_revision: 1,
            scope: { workspace_id: 'ws-01', project_id: 'proj-b', role: 'builder' },
          }),
          validator,
          store,
          providers: [staticThemisProvider],
          tokenCounter,
          mutex,
        }),
      ).rejects.toMatchObject({
        name: ProcessError.name,
        exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      });

      expect(() =>
        store.commitAdmission({
          session_id: 'sess-cas-1',
          request_id: 'req-direct-cross',
          scope: { workspace_id: 'ws-02', project_id: 'proj-a', role: 'builder' },
          expectedRevision: 1,
          newItems: [],
          prefixDigest: `sha256:${'0'.repeat(64)}`,
          projection: {
            schema: 'aether.ContextProjection/v1',
            request_id: 'req-direct-cross',
            status: 'ok',
            revision: 2,
            window_state: 'FLOW_NORMAL',
            budget: { available_b: 1000, used_tokens: 0, lacuna_free_tokens: 1000, cache_prefix_intact: true },
            admitted_items: [],
            omissions: [],
          },
          nowIso: new Date().toISOString(),
        }),
      ).toThrow(ScopeViolationError);

      // Revisão original permanece intacta
      expect(store.getSession('sess-cas-1')?.revision).toBe(1);
    } finally {
      store.close();
    }
  });

  it('GAP-09: tests direct commitAdmission() stale-CAS on existing session and atomic ROLLBACK on constraint failure', () => {
    const store = new SqliteStoreAdapter(':memory:');
    const now = new Date().toISOString();
    const scope = { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' };
    const mkProj = (requestId: string, rev: number) => ({
      schema: 'aether.ContextProjection/v1' as const,
      request_id: requestId,
      status: 'ok' as const,
      revision: rev,
      window_state: 'FLOW_NORMAL' as const,
      budget: { available_b: 1000, used_tokens: 10, lacuna_free_tokens: 990, cache_prefix_intact: true },
      admitted_items: [],
      omissions: [],
    });

    try {
      const r1 = store.commitAdmission({
        session_id: 'sess-tx',
        request_id: 'req-tx-1',
        scope,
        expectedRevision: 0,
        newItems: [
          {
            item_id: 'it-1',
            layer: 'L0',
            position: 0,
            ref: 'handoff:T-TX',
            producer: 'themis',
            origin: 'themis:T-TX',
            source_revision: 'rev-1',
            digest: `sha256:${'a'.repeat(64)}`,
            untrusted_data: false,
            tokens: 10,
            mode: 'full',
            content: { ok: true },
            admitted_revision: 1,
          },
        ],
        prefixDigest: `sha256:${'a'.repeat(64)}`,
        projection: mkProj('req-tx-1', 1),
        nowIso: now,
      });
      expect(r1).toEqual({ kind: 'committed', revision: 1 });

      // Stale CAS direto em sessão existente -> conflict sem alterar revisão
      const stale = store.commitAdmission({
        session_id: 'sess-tx',
        request_id: 'req-tx-stale',
        scope,
        expectedRevision: 0,
        newItems: [],
        prefixDigest: `sha256:${'b'.repeat(64)}`,
        projection: mkProj('req-tx-stale', 1),
        nowIso: now,
      });
      expect(stale).toEqual({ kind: 'conflict', currentRevision: 1, currentWindowState: 'FLOW_NORMAL' });
      expect(store.getSession('sess-tx')?.revision).toBe(1);

      // ROLLBACK atômico: inserir item com PK duplicada (session_id, item_id) após UPDATE da sessão
      // deve reverter o incremento de revisão para 1.
      expect(() =>
        store.commitAdmission({
          session_id: 'sess-tx',
          request_id: 'req-tx-dup',
          scope,
          expectedRevision: 1,
          newItems: [
            {
              item_id: 'it-1', // PK duplicada (sess-tx, it-1)
              layer: 'L0',
              position: 1,
              ref: 'handoff:T-DUP',
              producer: 'themis',
              origin: 'themis:T-DUP',
              source_revision: 'rev-2',
              digest: `sha256:${'c'.repeat(64)}`,
              untrusted_data: false,
              tokens: 10,
              mode: 'full',
              content: { dup: true },
              admitted_revision: 2,
            },
          ],
          prefixDigest: `sha256:${'c'.repeat(64)}`,
          projection: mkProj('req-tx-dup', 2),
          nowIso: now,
        }),
      ).toThrow();

      expect(store.getSession('sess-tx')?.revision).toBe(1);
      expect(store.getSessionItems('sess-tx').length).toBe(1);
      expect(store.getSessionItems('sess-tx')[0]?.item_id).toBe('it-1');
    } finally {
      store.close();
    }
  });
});
