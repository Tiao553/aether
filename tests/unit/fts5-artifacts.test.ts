import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import {
  MAX_FTS5_QUERY_CHARS,
  MAX_FTS5_QUERY_TERMS,
  buildSafeFts5Query,
} from '../../src/contracts/sanitizers.js';
import type { StoredArtifact } from '../../src/ports/sqlite-store.js';

function makeArtifact(overrides: Partial<StoredArtifact> & { artifact_id: string; workspace_id: string; project_id: string; sha256: string }): StoredArtifact {
  return {
    session_id: 'sess-1',
    byte_size: 1200,
    raw_tokens: 400,
    filtered_tokens: 80,
    filter_engine: 'snip',
    transform_lineage: 'D3_TCP_MICRO_FOLD',
    cwd: 'C:/workspace/sample-project',
    command: 'pytest -vv tests/',
    exit_code: 1,
    restore_uri: `artifact://sha256/${overrides.sha256}`,
    blob_rel_path: `objects/${overrides.sha256.slice(0, 2)}/${overrides.sha256}.blob`,
    paths_text: 'src/auth/guard.py',
    diagnostics_text: 'PermissionError: TaskAuthorization/v3 revoked',
    summary_text: 'cmd=pytest PermissionError src/auth/guard.py',
    created_at: '2026-12-23T00:00:00.000Z',
    ...overrides,
  };
}

describe('SQLite STRICT artifacts + FTS5 + scope isolation + BL-R1-06', () => {
  it('AT-205: indexes artifacts into FTS5, sanitizes queries, and strictly isolates cross-workspace/cross-project queries', () => {
    const store = new SqliteStoreAdapter(':memory:');
    try {
      const artA = makeArtifact({
        artifact_id: 'art-a',
        workspace_id: 'ws-01',
        project_id: 'proj-a',
        sha256: 'a'.repeat(64),
      });
      const artB = makeArtifact({
        artifact_id: 'art-b',
        workspace_id: 'ws-01',
        project_id: 'proj-b',
        sha256: 'b'.repeat(64),
        diagnostics_text: 'PermissionError: SECRET_PROJ_B_DIAG',
        summary_text: 'SECRET_PROJ_B_DIAG PermissionError',
      });

      expect(store.upsertArtifact(artA).deduplicated).toBe(false);
      expect(store.upsertArtifact(artA).deduplicated).toBe(true);
      expect(store.upsertArtifact(artB).deduplicated).toBe(false);

      // Query scoped to ws-01/proj-a never returns proj-b artifact
      const matchesA = store.searchArtifactsFts({
        workspace_id: 'ws-01',
        project_id: 'proj-a',
        query: 'PermissionError',
      });
      expect(matchesA.map((m) => m.artifact_id)).toEqual(['art-a']);

      const noLeak = store.searchArtifactsFts({
        workspace_id: 'ws-01',
        project_id: 'proj-a',
        query: 'SECRET_PROJ_B_DIAG',
      });
      expect(noLeak).toEqual([]);

      // Restore lookup cross-scope returns undefined
      expect(store.getArtifactByUri('ws-01', 'proj-a', artB.restore_uri)).toBeUndefined();
      expect(store.getArtifactByUri('ws-01', 'proj-b', artB.restore_uri)?.artifact_id).toBe('art-b');

      // FTS5 metacharacters safely escaped
      expect(buildSafeFts5Query('TS2322 "foo" OR bar*')).toBe('"TS2322" AND """foo""" AND "OR" AND "bar*"');
      let err: ProcessError | undefined;
      try {
        buildSafeFts5Query('   \0  ');
      } catch (e: unknown) {
        err = e as ProcessError;
      }
      expect(err?.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

      // GAP-21: defensive length and term count caps
      expect(() => buildSafeFts5Query('a'.repeat(MAX_FTS5_QUERY_CHARS + 1))).toThrow(ProcessError);
      expect(() =>
        buildSafeFts5Query(Array.from({ length: MAX_FTS5_QUERY_TERMS + 1 }, (_, i) => `t${i}`).join(' ')),
      ).toThrow(ProcessError);
    } finally {
      store.close();
    }
  });

  it('GAP-06 & GAP-11: commits artifactRecords atomically inside CAS tx (zero orphans on conflict) and keeps FTS5 triggers in sync with integrity-check', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether-fts5-triggers-'));
    const dbPath = join(dir, 'fts.db');
    try {
      const store = new SqliteStoreAdapter(dbPath);
      const scope = { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' };
      store.commitAdmission({
        session_id: 'sess-tx',
        request_id: 'req-tx-1',
        scope,
        expectedRevision: 0,
        newItems: [
          {
            item_id: 'l0-1',
            layer: 'L0',
            position: 0,
            ref: 'handoff:T-1',
            producer: 'themis',
            origin: 'themis:1',
            source_revision: 'rev-1',
            digest: `sha256:${'1'.repeat(64)}`,
            untrusted_data: false,
            tokens: 10,
            mode: 'full',
            content: { ok: true },
            admitted_revision: 1,
          },
        ],
        prefixDigest: `sha256:${'1'.repeat(64)}`,
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-tx-1',
          status: 'ok',
          revision: 1,
          window_state: 'FLOW_NORMAL',
          budget: { available_b: 1000, used_tokens: 10, lacuna_free_tokens: 990, cache_prefix_intact: true },
          admitted_items: [],
          omissions: [],
        },
        nowIso: '2026-12-23T00:00:00.000Z',
      });

      const orphanArt = makeArtifact({
        artifact_id: 'art-cas-orphan',
        workspace_id: 'ws-01',
        project_id: 'proj-a',
        session_id: 'sess-tx',
        sha256: 'c'.repeat(64),
        diagnostics_text: 'UNIQUE_ORPHAN_DIAG_CAS',
        summary_text: 'UNIQUE_ORPHAN_DIAG_CAS',
      });

      // Stale CAS expectedRevision=0 must NOT persist artifactRecords
      const conflict = store.commitWindowMaintain({
        session_id: 'sess-tx',
        request_id: 'req-mt-conflict',
        scope,
        expectedRevision: 0,
        windowState: 'MICRO_PRESSURE',
        storedWindowState: {
          session_id: 'sess-tx',
          cwnd_l3: 500,
          ssthresh_l3: 500,
          stable_turns_under_exit: 0,
          last_used_tokens: 10,
          lacuna_ratio: 0.3,
          checkpoint_renew_required: false,
          compaction_mode: 'D3',
          compaction_reason: null,
        },
        foldedL3Items: [],
        evictedL3ItemIds: [],
        artifactRecords: [orphanArt],
        prefixDigest: `sha256:${'1'.repeat(64)}`,
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-mt-conflict',
          status: 'ok',
          revision: 1,
          window_state: 'MICRO_PRESSURE',
          budget: { available_b: 1000, used_tokens: 10, lacuna_free_tokens: 990, cache_prefix_intact: true },
          admitted_items: [],
          omissions: [],
        },
        nowIso: '2026-12-23T00:00:00.000Z',
      });
      expect(conflict.kind).toBe('conflict');
      expect(store.getArtifactByUri('ws-01', 'proj-a', orphanArt.restore_uri)).toBeUndefined();
      expect(
        store.searchArtifactsFts({ workspace_id: 'ws-01', project_id: 'proj-a', query: 'UNIQUE_ORPHAN_DIAG_CAS' }),
      ).toEqual([]);

      // Valid CAS expectedRevision=1 commits artifact atomically into artifacts + artifacts_fts
      const committed = store.commitWindowMaintain({
        session_id: 'sess-tx',
        request_id: 'req-mt-ok',
        scope,
        expectedRevision: 1,
        windowState: 'FLOW_NORMAL',
        storedWindowState: {
          session_id: 'sess-tx',
          cwnd_l3: 500,
          ssthresh_l3: 500,
          stable_turns_under_exit: 1,
          last_used_tokens: 10,
          lacuna_ratio: 0.3,
          checkpoint_renew_required: false,
          compaction_mode: 'D3',
          compaction_reason: null,
        },
        foldedL3Items: [],
        evictedL3ItemIds: [],
        artifactRecords: [orphanArt],
        prefixDigest: `sha256:${'1'.repeat(64)}`,
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-mt-ok',
          status: 'ok',
          revision: 2,
          window_state: 'FLOW_NORMAL',
          budget: { available_b: 1000, used_tokens: 10, lacuna_free_tokens: 990, cache_prefix_intact: true },
          admitted_items: [],
          omissions: [],
        },
        nowIso: '2026-12-23T00:00:00.000Z',
      });
      expect(committed.kind).toBe('committed');
      expect(
        store.searchArtifactsFts({ workspace_id: 'ws-01', project_id: 'proj-a', query: 'UNIQUE_ORPHAN_DIAG_CAS' }),
      ).toHaveLength(1);
      store.close();

      // Verify artifacts_au, artifacts_ad triggers and FTS5 integrity-check directly
      const rawDb = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
      try {
        rawDb
          .prepare(
            `UPDATE artifacts SET diagnostics_text = 'UPDATED_DIAG_XYZ', summary_text = 'UPDATED_TOKEN_XYZ' WHERE artifact_id = 'art-cas-orphan'`,
          )
          .run();
        expect(
          rawDb.prepare(`SELECT rowid FROM artifacts_fts WHERE artifacts_fts MATCH '"UNIQUE_ORPHAN_DIAG_CAS"'`).all(),
        ).toEqual([]);
        expect(
          rawDb.prepare(`SELECT rowid FROM artifacts_fts WHERE artifacts_fts MATCH '"UPDATED_TOKEN_XYZ"'`).all(),
        ).toHaveLength(1);
        expect(() => rawDb.exec(`INSERT INTO artifacts_fts(artifacts_fts) VALUES('integrity-check')`)).not.toThrow();

        rawDb.prepare(`DELETE FROM artifacts WHERE artifact_id = 'art-cas-orphan'`).run();
        expect(
          rawDb.prepare(`SELECT rowid FROM artifacts_fts WHERE artifacts_fts MATCH '"UPDATED_TOKEN_XYZ"'`).all(),
        ).toEqual([]);
        expect(() => rawDb.exec(`INSERT INTO artifacts_fts(artifacts_fts) VALUES('integrity-check')`)).not.toThrow();
      } finally {
        rawDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('BL-R1-06: enforces UNIQUE (session_id, layer, position) and UNIQUE (session_id, ref) on context_items', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether-bl-r1-06-'));
    const dbPath = join(dir, 'unique.db');
    try {
      const store = new SqliteStoreAdapter(dbPath);
      store.commitAdmission({
        session_id: 'sess-u',
        request_id: 'req-u',
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        expectedRevision: 0,
        newItems: [
          {
            item_id: 'i-1',
            layer: 'L0',
            position: 0,
            ref: 'handoff:T-1',
            producer: 'themis',
            origin: 'themis:1',
            source_revision: 'rev-1',
            digest: `sha256:${'1'.repeat(64)}`,
            untrusted_data: false,
            tokens: 10,
            mode: 'full',
            content: { ok: true },
            admitted_revision: 1,
          },
        ],
        prefixDigest: `sha256:${'1'.repeat(64)}`,
        projection: {
          schema: 'aether.ContextProjection/v1',
          request_id: 'req-u',
          status: 'ok',
          revision: 1,
          window_state: 'FLOW_NORMAL',
          budget: {
            available_b: 1000,
            used_tokens: 10,
            lacuna_free_tokens: 990,
            cache_prefix_intact: true,
          },
          admitted_items: [],
          omissions: [],
        },
        nowIso: '2026-12-23T00:00:00.000Z',
      });
      store.close();

      // Verify raw SQLite rejects duplicate (session_id, layer, position) and duplicate (session_id, ref)
      const rawDb = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
      try {
        expect(() =>
          rawDb
            .prepare(
              `INSERT INTO context_items (
                item_id, session_id, layer, position, ref, producer, origin, source_revision,
                digest, untrusted_data, tokens, mode, content_json, admitted_revision, created_at
              ) VALUES (
                'i-dup-pos', 'sess-u', 'L0', 0, 'handoff:T-2', 'themis', 't', 'r1',
                'sha256:2', 0, 10, 'full', '{}', 1, '2026-12-23T00:00:00.000Z'
              )`,
            )
            .run(),
        ).toThrow(/UNIQUE constraint failed/);

        expect(() =>
          rawDb
            .prepare(
              `INSERT INTO context_items (
                item_id, session_id, layer, position, ref, producer, origin, source_revision,
                digest, untrusted_data, tokens, mode, content_json, admitted_revision, created_at
              ) VALUES (
                'i-dup-ref', 'sess-u', 'L0', 1, 'handoff:T-1', 'themis', 't', 'r1',
                'sha256:2', 0, 10, 'full', '{}', 1, '2026-12-23T00:00:00.000Z'
              )`,
            )
            .run(),
        ).toThrow(/UNIQUE constraint failed/);
      } finally {
        rawDb.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
