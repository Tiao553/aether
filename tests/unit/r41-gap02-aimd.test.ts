import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { admitContext } from '../../src/application/admit.js';
import { createCheckpoint } from '../../src/application/checkpoint.js';
import { composeProjection } from '../../src/application/compose.js';
import { runMicroFold } from '../../src/application/micro-fold.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type { AdmittedContextItem, ScopeRef } from '../../src/domain/layers.js';
import { createInitialTcpWindowState, tcpWindowStep } from '../../src/domain/tcp-aimd-window.js';
import type { OutputFilter } from '../../src/ports/output-filter.js';

const ROOT = resolvePackageRoot();
const SCOPE: ScopeRef = { workspace_id: 'ws-aimd', project_id: 'proj-aimd', role: 'executor' };

function makeDigest(ch: string): string {
  return `sha256:${ch.repeat(64)}`;
}

const mockOutputFilter: OutputFilter = {
  engine: 'snip',
  filter() {
    return {
      engine: 'snip',
      transform_lineage: 'D3_TCP_MICRO_FOLD',
      filtered_output: 'summary',
      metadata: {
        cwd: '.',
        command: 'pytest',
        exit_code: 1,
        paths: ['tests/a.py'],
        diagnostics: ['ERROR: failure'],
        summary_text: 'summary',
      },
    };
  },
};

describe('R4.1 GAP-02: cwnd_l3 enforcement, post-fold AIMD preservation, STRICT migration (AT-4109..AT-4110)', () => {
  it('AT-4109: enforces effectiveL3Budget = min(cwnd_l3, softCeiling - fixedTokens) (100k/50k/40k/15k)', () => {
    const tc = new CalibratedLexicalTokenCounter();
    // input_limit=100_000, output_reserve=0, lacuna_ratio=0.3 -> available_b=100_000, soft_ceiling=70_000
    const profile = {
      id: 'aimd-100k',
      input_limit: 100_000,
      output_reserve: 0,
      lacuna_ratio: 0.3,
    };

    const existingFixed: AdmittedContextItem[] = [
      {
        item_id: 'l0-fixed',
        layer: 'L0',
        position: 0,
        ref: 'handoff:fixed-l0',
        producer: 'themis',
        origin: 'themis:handoff/l0',
        source_revision: 'v1',
        digest: makeDigest('0'),
        untrusted_data: false,
        tokens: 20_000,
        mode: 'full',
        content: { fixed: 'l0' },
        admitted_revision: 1,
      },
      {
        item_id: 'l2-fixed',
        layer: 'L2',
        position: 0,
        ref: 'contribution:fixed-l2',
        producer: 'metis',
        origin: 'metis:kb/l2',
        source_revision: 'v1',
        digest: makeDigest('2'),
        untrusted_data: true,
        tokens: 20_000,
        mode: 'full',
        content: { fixed: 'l2' },
        admitted_revision: 1,
      },
    ];

    // fixedTokens = 40_000, soft_ceiling = 70_000 -> rawL3Headroom = 30_000, cwndL3 = 15_000 -> effectiveL3Budget = 15_000.
    // Make two L3 candidates (~8_500 tokens each): first fits (<=15k), second exceeds cwnd_l3 (>15k) while still <= 30k headroom.
    const bigChunk = 'tokenword '.repeat(5_000);
    const chunkTokens = tc.countStructured({ text: bigChunk }, profile);
    expect(chunkTokens).toBeGreaterThan(7_500);
    expect(chunkTokens).toBeLessThan(15_000);

    const res = composeProjection({
      requestId: 'req-cwnd-cap',
      currentRevision: 1,
      cwndL3: 15_000,
      modelProfile: profile,
      requiredRefs: [],
      existingItems: existingFixed,
      candidateDrafts: [
        {
          item_id: 'l3-a',
          layer: 'L3',
          ref: 'artifact:a',
          producer: 'aether',
          origin: 'aether:blob/a',
          source_revision: 'v1',
          digest: makeDigest('a'),
          untrusted_data: true,
          mode: 'full',
          content: { text: bigChunk },
        },
        {
          item_id: 'l3-b',
          layer: 'L3',
          ref: 'artifact:b',
          producer: 'aether',
          origin: 'aether:blob/b',
          source_revision: 'v1',
          digest: makeDigest('b'),
          untrusted_data: true,
          mode: 'full',
          content: { text: bigChunk },
        },
      ],
      initialOmissions: [],
      tokenCounter: tc,
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    const admittedL3 = res.admittedItems.filter((i) => i.layer === 'L3');
    expect(admittedL3.length).toBe(1);
    expect(admittedL3[0]?.ref).toBe('artifact:a');
    expect(admittedL3[0]?.tokens).toBeLessThanOrEqual(15_000);
    expect(
      res.projection.omissions.some(
        (o) => o.ref === 'artifact:b' && o.reason === 'cwnd_l3_exceeded',
      ),
    ).toBe(true);
  });

  it('AT-4110: micro-fold preserves reduced cwnd_l3 and ssthresh_l3 after multiplicative decrease', () => {
    const tc = new CalibratedLexicalTokenCounter();
    const profile = {
      id: 'fold-preserve',
      input_limit: 2048,
      output_reserve: 0,
      lacuna_ratio: 0.3,
    };
    const bigText = 'ERROR: fail line\n'.repeat(400);
    const bigTokens = tc.countStructured({ text: bigText }, profile);
    const l3Item: AdmittedContextItem = {
      item_id: 'l3-1',
      layer: 'L3',
      position: 0,
      ref: 'tool:out',
      producer: 'aether',
      origin: 'aether:tool',
      source_revision: 'v1',
      digest: makeDigest('a'),
      untrusted_data: true,
      tokens: bigTokens,
      mode: 'full',
      content: { text: bigText },
      admitted_revision: 1,
    };

    const prevWin = createInitialTcpWindowState(profile);
    const initStep = tcpWindowStep(profile, prevWin, {
      l0_tokens: 0,
      l1_tokens: 0,
      l2_tokens: 0,
      l3_tokens: bigTokens,
      safe_boundary: false,
      l3_exhausted: false,
    });
    expect(initStep.action).toBe('multiplicative_decrease');
    expect(initStep.next_state.cwnd_l3).toBeLessThan(prevWin.cwnd_l3);

    const folded = runMicroFold({
      sessionId: 'sess-fold',
      scope: SCOPE,
      items: [l3Item],
      modelProfile: profile,
      previousWindowState: prevWin,
      safeBoundary: false,
      outputFilter: mockOutputFilter,
      tokenCounter: tc,
      nowIso: '2026-12-23T00:00:00.000Z',
    });

    expect(folded.stepResult.action).toBe('multiplicative_decrease');
    expect(folded.stepResult.next_state.cwnd_l3).toBeLessThanOrEqual(initStep.next_state.cwnd_l3);
    expect(folded.stepResult.next_state.cwnd_l3).toBeLessThan(prevWin.cwnd_l3);
    expect(folded.stepResult.next_state.ssthresh_l3).toBe(initStep.next_state.ssthresh_l3);
  });

  it('micro-fold evicts paired tool_use/tool_result together to prevent orphan blocks', () => {
    const tc = new CalibratedLexicalTokenCounter();
    const profile = {
      id: 'pair-evict',
      input_limit: 2048,
      output_reserve: 0,
      lacuna_ratio: 0.3,
    };
    const items: AdmittedContextItem[] = [
      {
        item_id: 'tu-1',
        layer: 'L3',
        position: 0,
        ref: 'tool:use:1',
        producer: 'aether',
        origin: 'aether:tool',
        source_revision: 'v1',
        digest: makeDigest('1'),
        untrusted_data: true,
        tokens: 800,
        mode: 'full',
        content: { type: 'tool_use', id: 'call_42', name: 'read_file' },
        admitted_revision: 1,
      },
      {
        item_id: 'tr-1',
        layer: 'L3',
        position: 1,
        ref: 'tool:res:1',
        producer: 'aether',
        origin: 'aether:tool',
        source_revision: 'v1',
        digest: makeDigest('2'),
        untrusted_data: true,
        tokens: 900,
        mode: 'full',
        content: { type: 'tool_result', tool_use_id: 'call_42', content: 'ok' },
        admitted_revision: 1,
      },
    ];
    const folded = runMicroFold({
      sessionId: 'sess-pair',
      scope: SCOPE,
      items,
      modelProfile: profile,
      previousWindowState: createInitialTcpWindowState(profile),
      safeBoundary: false,
      outputFilter: mockOutputFilter,
      tokenCounter: tc,
      nowIso: '2026-12-23T00:00:00.000Z',
    });

    const remainingIds = new Set(folded.nextItems.map((i) => i.item_id));
    expect(remainingIds.has('tu-1')).toBe(remainingIds.has('tr-1'));
  });

  it('P41-3 (CC-01/SPEC-M02): multi-item paired eviction in Loop 1 skips evicted partners and splices foldedUpdates', () => {
    const tc = new CalibratedLexicalTokenCounter();
    // input_limit=2000, output_reserve=0, lacuna_ratio=0.3 -> soft_ceiling=1400.
    const profile = {
      id: 'pair-loop1',
      input_limit: 2000,
      output_reserve: 0,
      lacuna_ratio: 0.3,
    };

    // Case A: tu-a (already handle -> evicts immediately in Loop 1) evicts partner tr-a;
    // tr-a must NOT be double-processed/duplicated, and l3-keep must survive once total <= 1400.
    const caseAItems: AdmittedContextItem[] = [
      {
        item_id: 'tu-a',
        layer: 'L3',
        position: 0,
        ref: 'tool:use:a',
        producer: 'aether',
        origin: 'aether:tool',
        source_revision: 'v1',
        digest: makeDigest('1'),
        untrusted_data: true,
        tokens: 500,
        mode: 'micro_folded_handle',
        content: { type: 'tool_use', id: 'call_a', name: 'read_file' },
        admitted_revision: 1,
      },
      {
        item_id: 'tr-a',
        layer: 'L3',
        position: 1,
        ref: 'tool:res:a',
        producer: 'aether',
        origin: 'aether:tool',
        source_revision: 'v1',
        digest: makeDigest('2'),
        untrusted_data: true,
        tokens: 600,
        mode: 'full',
        content: { type: 'tool_result', tool_use_id: 'call_a', content: 'payload' },
        admitted_revision: 1,
      },
      {
        item_id: 'l3-keep',
        layer: 'L3',
        position: 2,
        ref: 'note:keep',
        producer: 'aether',
        origin: 'aether:note',
        source_revision: 'v1',
        digest: makeDigest('3'),
        untrusted_data: true,
        tokens: 800,
        mode: 'full',
        content: { text: 'important survivor' },
        admitted_revision: 1,
      },
    ];
    const resA = runMicroFold({
      sessionId: 'sess-pair-a',
      scope: SCOPE,
      items: caseAItems,
      modelProfile: profile,
      previousWindowState: createInitialTcpWindowState(profile),
      safeBoundary: false,
      outputFilter: mockOutputFilter,
      tokenCounter: tc,
      nowIso: '2026-12-23T00:00:00.000Z',
    });
    expect(resA.evictedL3ItemIds).toEqual(['tu-a', 'tr-a']);
    expect(new Set(resA.evictedL3ItemIds).size).toBe(resA.evictedL3ItemIds.length);
    expect(resA.nextItems.map((i) => i.item_id)).toEqual(['l3-keep']);

    // Case B: tu-b (full, 900 -> folds to ~40 in Loop 1, total still 1940 > 1400),
    // then tr-b (already handle, 1000 -> evicts in Loop 1) evicts already-folded partner tu-b;
    // tu-b must be spliced out of foldedUpdates (zero overlap with evictedL3ItemIds) and both absent from nextItems.
    const caseBItems: AdmittedContextItem[] = [
      {
        item_id: 'tu-b',
        layer: 'L3',
        position: 0,
        ref: 'tool:use:b',
        producer: 'aether',
        origin: 'aether:tool',
        source_revision: 'v1',
        digest: makeDigest('4'),
        untrusted_data: true,
        tokens: 900,
        mode: 'full',
        content: { type: 'tool_use', id: 'call_b', name: 'run_cmd', payload: 'x '.repeat(300) },
        admitted_revision: 1,
      },
      {
        item_id: 'tr-b',
        layer: 'L3',
        position: 1,
        ref: 'tool:res:b',
        producer: 'aether',
        origin: 'aether:tool',
        source_revision: 'v1',
        digest: makeDigest('5'),
        untrusted_data: true,
        tokens: 1000,
        mode: 'micro_folded_handle',
        content: { type: 'tool_result', tool_use_id: 'call_b', content: 'result' },
        admitted_revision: 1,
      },
      {
        item_id: 'l3-survivor',
        layer: 'L3',
        position: 2,
        ref: 'note:survivor',
        producer: 'aether',
        origin: 'aether:note',
        source_revision: 'v1',
        digest: makeDigest('6'),
        untrusted_data: true,
        tokens: 900,
        mode: 'full',
        content: { text: 'kept after pair eviction' },
        admitted_revision: 1,
      },
    ];
    const resB = runMicroFold({
      sessionId: 'sess-pair-b',
      scope: SCOPE,
      items: caseBItems,
      modelProfile: profile,
      previousWindowState: createInitialTcpWindowState(profile),
      safeBoundary: false,
      outputFilter: mockOutputFilter,
      tokenCounter: tc,
      nowIso: '2026-12-23T00:00:00.000Z',
    });
    expect(resB.evictedL3ItemIds).toEqual(['tr-b', 'tu-b']);
    expect(resB.foldedUpdates.some((f) => resB.evictedL3ItemIds.includes(f.item_id))).toBe(false);
    expect(resB.nextItems.map((i) => i.item_id)).toEqual(['l3-survivor']);
  });

  it('BL-R4-12: idempotent PRAGMA table_info migration preserves STRICT=1 on legacy DB and persists available_b', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether-r41-mig-'));
    const dbPath = join(dir, 'legacy.sqlite');
    try {
      // Create legacy R4 tables WITHOUT available_b or depends_on_json.
      const legacy = new DatabaseSync(dbPath);
      legacy.exec(`
        CREATE TABLE sessions (
          session_id TEXT PRIMARY KEY,
          workspace_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          role TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 0),
          window_state TEXT NOT NULL CHECK (window_state IN ('FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION', 'CRITICAL')),
          prefix_digest TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL
        ) STRICT;
        CREATE TABLE context_items (
          item_id TEXT NOT NULL,
          session_id TEXT NOT NULL,
          layer TEXT NOT NULL CHECK (layer IN ('L0', 'L1', 'L2', 'L3')),
          position INTEGER NOT NULL CHECK (position >= 0),
          ref TEXT NOT NULL,
          producer TEXT NOT NULL,
          origin TEXT NOT NULL,
          source_revision TEXT NOT NULL,
          digest TEXT NOT NULL,
          untrusted_data INTEGER NOT NULL CHECK (untrusted_data IN (0, 1)),
          tokens INTEGER NOT NULL CHECK (tokens >= 0),
          mode TEXT NOT NULL CHECK (mode IN ('full', 'micro_folded_handle', 'summary_ref')),
          content_json TEXT NOT NULL,
          admitted_revision INTEGER NOT NULL CHECK (admitted_revision >= 1),
          created_at TEXT NOT NULL,
          PRIMARY KEY (session_id, item_id),
          FOREIGN KEY (session_id) REFERENCES sessions (session_id)
        ) STRICT;
        CREATE TABLE window_states (
          session_id TEXT PRIMARY KEY,
          cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
          ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
          stable_turns_under_exit INTEGER NOT NULL CHECK (stable_turns_under_exit >= 0),
          last_used_tokens INTEGER NOT NULL CHECK (last_used_tokens >= 0),
          lacuna_ratio REAL NOT NULL CHECK (lacuna_ratio >= 0.05 AND lacuna_ratio <= 0.8),
          checkpoint_renew_required INTEGER NOT NULL CHECK (checkpoint_renew_required IN (0, 1)),
          compaction_mode TEXT NOT NULL CHECK (compaction_mode IN ('D3')),
          compaction_reason TEXT,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (session_id) REFERENCES sessions (session_id)
        ) STRICT;
        CREATE TABLE checkpoints (
          checkpoint_id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          workspace_id TEXT NOT NULL,
          project_id TEXT NOT NULL,
          role TEXT NOT NULL,
          revision INTEGER NOT NULL CHECK (revision >= 0),
          window_state TEXT NOT NULL CHECK (window_state IN ('FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION', 'CRITICAL')),
          prefix_digest TEXT NOT NULL CHECK (length(prefix_digest) = 71),
          cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
          ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
          lacuna_ratio REAL NOT NULL CHECK (lacuna_ratio >= 0.05 AND lacuna_ratio <= 0.8),
          authorization_id TEXT NOT NULL,
          task_id TEXT NOT NULL,
          task_revision_digest TEXT NOT NULL CHECK (length(task_revision_digest) = 71),
          context_items_digest TEXT NOT NULL CHECK (length(context_items_digest) = 71),
          completed_side_effects_json TEXT NOT NULL,
          snapshot_json TEXT NOT NULL,
          checkpoint_digest TEXT NOT NULL CHECK (length(checkpoint_digest) = 71),
          created_at TEXT NOT NULL,
          FOREIGN KEY (session_id) REFERENCES sessions (session_id)
        ) STRICT;
        INSERT INTO sessions VALUES ('s-leg', 'ws-aimd', 'proj-aimd', 'executor', 1, 'FLOW_NORMAL', '${makeDigest('0')}', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
        INSERT INTO window_states VALUES ('s-leg', 1000, 1000, 0, 50, 0.3, 0, 'D3', NULL, '2026-01-01T00:00:00.000Z');
      `);
      legacy.close();

      // Open twice to prove idempotency.
      const store1 = new SqliteStoreAdapter(dbPath);
      expect(store1.getWindowState('s-leg')?.available_b).toBeNull();
      store1.close();

      const store2 = new SqliteStoreAdapter(dbPath);
      const validator = new ContractValidator(loadSchemaRegistry(ROOT));
      const tokenCounter = new CalibratedLexicalTokenCounter();
      const mutex = new SessionMutex();

      await admitContext({
        request: {
          schema: 'aether.ContextRequest/v1',
          request_id: 'req-mig-1',
          session_id: 'sess-new-avail',
          harness: { name: 'codex', version: '1.0.0', hook_event: 'PreInvocation' },
          scope: SCOPE,
          model_profile: { id: 'p', input_limit: 50_000, output_reserve: 2_000, lacuna_ratio: 0.3 },
          required_refs: [],
          expected_revision: 0,
        },
        validator,
        store: store2,
        tokenCounter,
        mutex,
        providers: [],
        nowIso: '2026-12-23T00:00:00.000Z',
      });
      expect(store2.getWindowState('sess-new-avail')?.available_b).toBe(48_000);

      await createCheckpoint({
        checkpointId: 'cp-mig-1',
        sessionId: 'sess-new-avail',
        scope: SCOPE,
        expectedRevision: 1,
        authorization: {
          schema: 'themis.TaskAuthorization/v3',
          authorization_id: 'auth-mig',
          task_id: 'T1',
          task_revision_digest: makeDigest('f'),
          scope: SCOPE,
          status: 'active',
          issued_at: '2026-12-01T00:00:00.000Z',
          expires_at: '2027-12-01T00:00:00.000Z',
        },
        nowIso: '2026-12-23T00:00:10.000Z',
        validator,
        store: store2,
        mutex,
      });
      expect(store2.getCheckpoint('cp-mig-1')?.available_b).toBe(48_000);
      store2.close();

      // Verify STRICT=1 preserved and negative/text rejected.
      const check = new DatabaseSync(dbPath);
      const strictRows = check.prepare("SELECT name, strict FROM pragma_table_list WHERE name IN ('window_states','checkpoints','context_items')").all() as Array<{ name: string; strict: number }>;
      expect(strictRows.every((r) => r.strict === 1)).toBe(true);
      expect(() =>
        check.prepare("UPDATE window_states SET available_b = -1 WHERE session_id = 's-leg'").run(),
      ).toThrow();
      expect(() =>
        check.prepare("UPDATE window_states SET available_b = 'bad' WHERE session_id = 's-leg'").run(),
      ).toThrow();
      check.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
