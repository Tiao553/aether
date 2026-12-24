import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CtxTreesitterCodeProvider } from '../../src/adapters/ctx/ctx-provider.js';
import { isGitAncestorSync } from '../../src/adapters/ctx/git-freshness.js';
import { isWasmRuntimeLoaded } from '../../src/adapters/ctx/treesitter-wasm.js';
import { SqliteStoreAdapter } from '../../src/adapters/sqlite/sqlite-store.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { admitContext } from '../../src/application/admit.js';
import { SessionMutex } from '../../src/application/session-mutex.js';
import { loadSchemaRegistry } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import {
  enforceLayerTrust,
  type AdmittedContextItem,
  type ContextItemDraft,
  type ScopeRef,
} from '../../src/domain/layers.js';
import { compareCodeUnits } from '../../src/domain/prefix-stability.js';
import {
  createCtxGitRevisionComparator,
  reconcileContextItems,
} from '../../src/domain/reconciliation.js';
import type { ContextProvider } from '../../src/ports/context-provider.js';

const REPO_ROOT = resolve(process.cwd());
const FIXTURE_REPO = join(REPO_ROOT, 'tests', 'fixtures', 'ctx-repo');
const TEST_SCOPE: ScopeRef = {
  workspace_id: 'ws-r3',
  project_id: 'proj-ctx',
  role: 'builder',
};

const registry = loadSchemaRegistry(REPO_ROOT);
const validator = new ContractValidator(registry);

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function sha256(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
  }).trim();
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('R3 Chunk 1 — ctx_treesitter CodeProvider, ripgrep/Node fallback & Git freshness', () => {
  // AT-302 MUST run before any Tier-1 AST test to prove zero eager WASM loading.
  it('AT-302: structural fallback (MD, JSON, YAML, log) and #Lstart-Lend do not load WASM', async () => {
    const provider = new CtxTreesitterCodeProvider({ rootDir: FIXTURE_REPO });

    expect(isWasmRuntimeLoaded()).toBe(false);

    const nonAstUris = [
      { uri: 'ctx://docs/guide.md', lang: 'markdown' },
      { uri: 'ctx://config/settings.json', lang: 'json' },
      { uri: 'ctx://config/pipeline.yaml', lang: 'yaml' },
      { uri: 'ctx://logs/run.log', lang: 'log' },
    ] as const;

    for (const item of nonAstUris) {
      const res = await provider.resolveUri(item.uri, {
        scope: TEST_SCOPE,
        timeoutMs: 2000,
      });
      expect(res.extraction_mode).toBe('structural_fallback');
      expect(res.fallback_reason).toBe('non_ast_language');
      expect(res.language).toBe(item.lang);
      expect(res.content_digest).toBe(sha256(res.content));
      expect(res.chunk).toBeDefined();
      const check = validator.validate('aether.ChunkDescriptor/v1', res.chunk);
      expect(check.valid, JSON.stringify(check.errors)).toBe(true);
      expect(res.chunk?.untrusted_data).toBe(true);
    }

    // Line-range on a Tier-1 .ts file must also stay zero-WASM.
    const rangeRes = await provider.resolveUri('ctx://src/app.ts#L1-L12', {
      scope: TEST_SCOPE,
      timeoutMs: 2000,
    });
    expect(rangeRes.extraction_mode).toBe('line_range');
    expect(rangeRes.fallback_reason).toBeNull();
    expect(rangeRes.line_start).toBe(1);
    expect(rangeRes.line_end).toBe(12);
    expect(isWasmRuntimeLoaded()).toBe(false);
  });

  it('AT-301: lazy web-tree-sitter WASM resolves symbols across TS, JS, Python, SQL, and Rust', async () => {
    const provider = new CtxTreesitterCodeProvider({ rootDir: FIXTURE_REPO });

    const cases = [
      {
        uri: 'ctx://src/app.ts#calculateTotal',
        expectedLang: 'typescript',
        mustContain: 'export function calculateTotal',
      },
      {
        uri: 'ctx://src/app.ts#OrderService.process',
        expectedLang: 'typescript',
        mustContain: 'process(orderId: OrderId',
      },
      {
        uri: 'ctx://src/app.ts#OrderConfig',
        expectedLang: 'typescript',
        mustContain: 'export interface OrderConfig',
      },
      {
        uri: 'ctx://src/util.js#Formatter.format',
        expectedLang: 'javascript',
        mustContain: 'format(label, amount)',
      },
      {
        uri: 'ctx://py/worker.py#Worker.execute',
        expectedLang: 'python',
        mustContain: 'def execute(self, payload: TaskPayload)',
      },
      {
        uri: 'ctx://py/worker.py#compute_metrics',
        expectedLang: 'python',
        mustContain: 'def compute_metrics',
      },
      {
        uri: 'ctx://sql/schema.sql#orders',
        expectedLang: 'sql',
        mustContain: 'CREATE TABLE orders',
      },
      {
        uri: 'ctx://sql/schema.sql#active_orders',
        expectedLang: 'sql',
        mustContain: 'CREATE VIEW active_orders',
      },
      {
        uri: 'ctx://sql/schema.sql#calc_total',
        expectedLang: 'sql',
        mustContain: 'CREATE FUNCTION calc_total',
      },
      {
        uri: 'ctx://sql/schema.sql#recent_orders',
        expectedLang: 'sql',
        mustContain: 'recent_orders AS',
      },
      {
        uri: 'ctx://rust/engine.rs#Engine::run',
        expectedLang: 'rust',
        mustContain: 'pub fn run(&self, value: i32)',
      },
      {
        uri: 'ctx://rust/engine.rs#Engine.is_active',
        expectedLang: 'rust',
        mustContain: 'pub fn is_active(&self)',
      },
      {
        uri: 'ctx://rust/engine.rs#Executor',
        expectedLang: 'rust',
        mustContain: 'pub trait Executor',
      },
    ] as const;

    for (const tc of cases) {
      const res = await provider.resolveUri(tc.uri, {
        scope: TEST_SCOPE,
        timeoutMs: 4000,
      });
      expect(res.extraction_mode).toBe('treesitter_wasm');
      expect(res.fallback_reason).toBeNull();
      expect(res.language).toBe(tc.expectedLang);
      expect(res.content).toContain(tc.mustContain);
      expect(res.line_start).toBeGreaterThanOrEqual(1);
      expect(res.line_end).toBeGreaterThanOrEqual(res.line_start);
      expect(res.byte_start).toBeGreaterThanOrEqual(0);
      expect(res.byte_end).toBeGreaterThan(res.byte_start ?? -1);
      expect(res.content_digest).toBe(sha256(res.content));
      expect(res.chunk).toBeDefined();
      const check = validator.validate('aether.ChunkDescriptor/v1', res.chunk);
      expect(check.valid, `${tc.uri}: ${JSON.stringify(check.errors)}`).toBe(true);
      expect(res.chunk?.untrusted_data).toBe(true);
    }

    expect(isWasmRuntimeLoaded()).toBe(true);

    // listChunks returns pure ChunkDescriptor[] with zero AST node leakage.
    const tsChunks = await provider.listChunks({
      scope: TEST_SCOPE,
      path: 'src/app.ts',
      timeoutMs: 4000,
    });
    expect(tsChunks.length).toBeGreaterThanOrEqual(6);
    for (const chunk of tsChunks) {
      const check = validator.validate('aether.ChunkDescriptor/v1', chunk);
      expect(check.valid).toBe(true);
      expect(chunk.untrusted_data).toBe(true);
    }
  });

  it('AT-303: missing WASM grammar directory or parse timeout degrades deterministically to structural fallback', async () => {
    const missingGrammarsProvider = new CtxTreesitterCodeProvider({
      rootDir: FIXTURE_REPO,
      grammarsDir: join(FIXTURE_REPO, '__does_not_exist_grammars__'),
    });

    const missingRes = await missingGrammarsProvider.resolveUri('ctx://src/app.ts#compute', {
      scope: TEST_SCOPE,
      timeoutMs: 2000,
    });
    expect(missingRes.extraction_mode).toBe('structural_fallback');
    expect(missingRes.fallback_reason).toBe('wasm_grammar_missing');
    expect(missingRes.content).toContain('compute');
    expect(validator.validate('aether.ChunkDescriptor/v1', missingRes.chunk).valid).toBe(true);

    const slowProvider = new CtxTreesitterCodeProvider({
      rootDir: FIXTURE_REPO,
      beforeWasmParseHook: async () => {
        await new Promise((r) => setTimeout(r, 250));
      },
    });

    const timeoutRes = await slowProvider.resolveUri('ctx://src/app.ts#compute', {
      scope: TEST_SCOPE,
      timeoutMs: 40,
    });
    expect(timeoutRes.extraction_mode).toBe('structural_fallback');
    expect(timeoutRes.fallback_reason).toBe('wasm_parse_timeout');
    expect(timeoutRes.content.length).toBeGreaterThan(0);
    expect(validator.validate('aether.ChunkDescriptor/v1', timeoutRes.chunk).valid).toBe(true);
  });

  it('AT-304 & AT-305: lexical search via rg stub and pure-Node fallback (ENOENT + timeout) produce identical sorted hits without symlink leak', async () => {
    const sandbox = createTempDir('aether-r3-search-');
    const repoDir = join(sandbox, 'repo');
    const outsideDir = join(sandbox, 'outside');
    cpSync(FIXTURE_REPO, repoDir, { recursive: true });
    cpSync(join(FIXTURE_REPO, 'src'), outsideDir, { recursive: true });
    writeFileSync(
      join(outsideDir, 'secret-outside.ts'),
      'export function calculateTotal() { return 999999; }\n',
      'utf8',
    );

    // Create directory junction (works without admin on Windows 11 NTFS) pointing outside repoDir.
    const linkPath = join(repoDir, 'linked-outside');
    symlinkSync(outsideDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

    // Lightweight Node rg --json stub simulating rg invocation (including emitting a symlink hit to verify defense-in-depth filtering).
    const rgStubPath = join(sandbox, 'rg-stub.mjs');
    writeFileSync(
      rgStubPath,
      [
        "import { readdirSync, readFileSync, statSync } from 'node:fs';",
        "import { join, relative } from 'node:path';",
        'const args = process.argv.slice(2);',
        'const sepIdx = args.indexOf("--");',
        'const needle = args[sepIdx + 1];',
        'const root = process.cwd();',
        'function walk(dir) {',
        '  for (const name of readdirSync(dir)) {',
        '    if (name === ".git" || name === "node_modules") continue;',
        '    const full = join(dir, name);',
        '    const st = statSync(full);',
        '    if (st.isDirectory()) { walk(full); continue; }',
        '    const rel = relative(root, full).replace(/\\\\/g, "/");',
        '    const lines = readFileSync(full, "utf8").split(/\\r?\\n/);',
        '    lines.forEach((line, i) => {',
        '      if (line.includes(needle)) {',
        '        process.stdout.write(JSON.stringify({ type: "match", data: { path: { text: rel }, line_number: i + 1, lines: { text: line + "\\n" } } }) + "\\n");',
        '      }',
        '    });',
        '  }',
        '}',
        'walk(root);',
      ].join('\n'),
      'utf8',
    );

    const hangingStubPath = join(sandbox, 'rg-hang.mjs');
    writeFileSync(hangingStubPath, 'setTimeout(() => {}, 10000);\n', 'utf8');

    const rgProvider = new CtxTreesitterCodeProvider({
      rootDir: repoDir,
      rgBin: process.execPath,
      rgArgsPrefix: [rgStubPath],
    });
    const enoentProvider = new CtxTreesitterCodeProvider({
      rootDir: repoDir,
      rgBin: '__nonexistent_rg_binary_r3__',
    });
    const timeoutProvider = new CtxTreesitterCodeProvider({
      rootDir: repoDir,
      rgBin: process.execPath,
      rgArgsPrefix: [hangingStubPath],
    });

    const rgHits = await rgProvider.searchLexical({
      scope: TEST_SCOPE,
      query: 'calculateTotal',
      maxHits: 20,
      timeoutMs: 2000,
    });
    const nodeHits = await enoentProvider.searchLexical({
      scope: TEST_SCOPE,
      query: 'calculateTotal',
      maxHits: 20,
      timeoutMs: 2000,
    });
    const timeoutHits = await timeoutProvider.searchLexical({
      scope: TEST_SCOPE,
      query: 'calculateTotal',
      maxHits: 20,
      timeoutMs: 120,
    });

    expect(rgHits.length).toBeGreaterThanOrEqual(3);
    // Strict parity between rg and both pure-Node fallback triggers.
    expect(nodeHits).toEqual(rgHits);
    expect(timeoutHits).toEqual(rgHits);

    // Zero external symlink/junction leakage.
    expect(rgHits.some((h) => h.path.includes('linked-outside') || h.path.includes('secret-outside'))).toBe(
      false,
    );

    // Deterministic compareCodeUnits ordering and populated source_revision.
    for (let i = 0; i < rgHits.length; i += 1) {
      const hit = rgHits[i]!;
      expect(hit.source_revision.length).toBeGreaterThan(0);
      if (i > 0) {
        const prev = rgHits[i - 1]!;
        const cmp =
          compareCodeUnits(prev.path, hit.path) ||
          prev.line - hit.line ||
          compareCodeUnits(prev.snippet, hit.snippet);
        expect(cmp).toBeLessThanOrEqual(0);
      }
    }
  });

  it('AT-306: AST indices stay strictly outside L0-L3 and untrusted ctx:// slices are blocked from L0', async () => {
    const provider = new CtxTreesitterCodeProvider({ rootDir: FIXTURE_REPO });
    const slice = await provider.resolveUri('ctx://src/app.ts#compute', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
      maxTokens: 120,
    });

    expect(slice.estimated_tokens).toBeLessThanOrEqual(120);
    expect(slice.chunk?.untrusted_data).toBe(true);

    // Ensure no Tree / SyntaxNode internals leak on the returned slice.
    const serializedSlice = JSON.stringify(slice);
    expect(serializedSlice).not.toContain('rootNode');
    expect(serializedSlice).not.toContain('namedChildren');

    // Attempt L0 admission: MUST be rejected by enforceLayerTrust.
    const l0Draft: ContextItemDraft = {
      item_id: 'ctx-l0-forbidden',
      layer: 'L0',
      ref: slice.uri,
      producer: provider.providerId,
      origin: 'ctx_read',
      source_revision: slice.source_revision,
      digest: slice.content_digest,
      untrusted_data: true,
      mode: 'full',
      content: { uri: slice.uri, content: slice.content, chunk: slice.chunk },
    };
    const trustCheck = enforceLayerTrust(l0Draft);
    expect(trustCheck.allowed).toBe(false);
    if (!trustCheck.allowed) {
      expect(trustCheck.omission.reason).toBe('untrusted_l0_forbidden');
    }

    // Admit bounded slice into L3 via admitContext and verify SQLite + projection hygiene.
    const store = new SqliteStoreAdapter(':memory:');
    try {
      const ctxAsProvider: ContextProvider = {
        name: 'ctx_treesitter_bridge',
        required: true,
        refPrefixes: ['ctx://'],
        async discover() {
          return {
            artifacts: [
              {
                item_id: 'contrib-ctx-1',
                producer: 'ctx_treesitter',
                origin: 'ctx_read',
                ref: slice.uri,
                layer: 'L3',
                source_revision: slice.source_revision,
                digest: slice.content_digest,
                scope: TEST_SCOPE,
                validity: 'current',
                untrusted_data: true,
                content: {
                  uri: slice.uri,
                  content: slice.content,
                  chunk: slice.chunk,
                },
              },
              {
                item_id: 'contrib-ctx-l0-attempt',
                producer: 'ctx_treesitter',
                origin: 'ctx_read',
                ref: `${slice.uri}#l0_attempt`,
                layer: 'L0',
                source_revision: slice.source_revision,
                digest: slice.content_digest,
                scope: TEST_SCOPE,
                validity: 'current',
                untrusted_data: true,
                content: { uri: slice.uri, content: slice.content },
              },
            ],
            omissions: [],
          };
        },
      };

      const result = await admitContext({
        request: {
          schema: 'aether.ContextRequest/v1',
          request_id: 'req-at306-1',
          session_id: 'sess-at306',
          harness: { name: 'vitest', version: '1.0.0', hook_event: 'PreToolUse' },
          scope: TEST_SCOPE,
          model_profile: {
            id: 'gpt-4.1',
            input_limit: 16384,
            output_reserve: 2048,
            lacuna_ratio: 0.25,
          },
          required_refs: [],
          expected_revision: 0,
        },
        validator,
        store,
        providers: [ctxAsProvider],
        tokenCounter: new CalibratedLexicalTokenCounter(),
        mutex: new SessionMutex(),
      });

      expect(result.status).toBe('ok');
      expect(result.admitted_items.filter((i) => i.layer === 'L0')).toHaveLength(0);
      expect(result.admitted_items.filter((i) => i.layer === 'L3')).toHaveLength(1);
      expect(
        result.omissions.some((o) => o.reason === 'untrusted_l0_forbidden'),
      ).toBe(true);

      const persisted = store.getSessionItems('sess-at306');
      expect(persisted).toHaveLength(1);
      expect(persisted[0]?.layer).toBe('L3');
      expect(persisted[0]?.untrusted_data).toBe(true);
      expect(JSON.stringify(persisted)).not.toContain('rootNode');
    } finally {
      store.close();
    }
  });

  it('AT-307: resolves all 3 ctx:// handle forms and enforces maxTokens truncation with exact provenance', async () => {
    const provider = new CtxTreesitterCodeProvider({ rootDir: FIXTURE_REPO });

    const fileRes = await provider.resolveUri('ctx://src/app.ts', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
      maxTokens: 120,
    });
    expect(fileRes.truncated).toBe(true);
    expect(fileRes.estimated_tokens).toBeLessThanOrEqual(120);
    expect(fileRes.line_start).toBe(1);
    expect(fileRes.line_end).toBeLessThan(120);
    expect(fileRes.content_digest).toBe(sha256(fileRes.content));
    expect(fileRes.byte_end).toBe(Buffer.byteLength(fileRes.content, 'utf8'));

    const symRes = await provider.resolveUri('ctx://src/app.ts#targetFn', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
      maxTokens: 120,
    });
    expect(symRes.symbol).toBe('targetFn');
    expect(symRes.extraction_mode).toBe('treesitter_wasm');
    expect(symRes.content).toContain('export function targetFn');
    expect(symRes.estimated_tokens).toBeLessThanOrEqual(120);
    expect(symRes.content_digest).toBe(sha256(symRes.content));

    const rangeRes = await provider.resolveUri('ctx://src/app.ts#L10-L40', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
      maxTokens: 120,
    });
    expect(rangeRes.extraction_mode).toBe('line_range');
    expect(rangeRes.line_start).toBe(10);
    expect(rangeRes.estimated_tokens).toBeLessThanOrEqual(120);
    expect(rangeRes.content_digest).toBe(sha256(rangeRes.content));

    const singleLineRes = await provider.resolveUri('ctx://src/app.ts#L15', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
      maxTokens: 120,
    });
    expect(singleLineRes.extraction_mode).toBe('line_range');
    expect(singleLineRes.line_start).toBe(15);
    expect(singleLineRes.line_end).toBe(15);
    expect(singleLineRes.truncated).toBe(false);
  });

  it('AT-308: Git freshness (clean, dirty, new commit, deleted, non-Git) integrates with reconciliation.ts & SQLite CAS', async () => {
    // 1. Non-Git directory -> fs:<sha12>
    const nonGitDir = createTempDir('aether-r3-nongit-');
    writeFileSync(
      join(nonGitDir, 'sample.ts'),
      'export function alpha() { return 1; }\n',
      'utf8',
    );
    const nonGitProvider = new CtxTreesitterCodeProvider({ rootDir: nonGitDir });
    const nonGitSlice = await nonGitProvider.resolveUri('ctx://sample.ts#alpha', {
      scope: TEST_SCOPE,
      timeoutMs: 2000,
    });
    expect(nonGitSlice.source_revision).toMatch(/^fs:[0-9a-f]{12}$/);
    expect(nonGitSlice.git_dirty).toBe(false);

    // 2. Real temporary Git repo: C1 -> dirty -> C2 -> deleted
    const gitRepo = createTempDir('aether-r3-git-');
    runGit(gitRepo, ['init']);
    runGit(gitRepo, ['config', 'user.email', 'aether-test@olimpo.local']);
    runGit(gitRepo, ['config', 'user.name', 'Aether Test']);

    const appFile = join(gitRepo, 'app.ts');
    writeFileSync(appFile, 'export function compute(x: number): number { return x + 1; }\n', 'utf8');
    runGit(gitRepo, ['add', 'app.ts']);
    runGit(gitRepo, ['commit', '-m', 'C1']);
    const c1Sha = runGit(gitRepo, ['rev-parse', 'HEAD']);

    const gitProvider = new CtxTreesitterCodeProvider({ rootDir: gitRepo });
    const sliceC1 = await gitProvider.resolveUri('ctx://app.ts#compute', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
    });
    expect(sliceC1.source_revision).toBe(`git:${c1Sha}`);
    expect(sliceC1.git_dirty).toBe(false);

    // Modify working tree -> dirty
    writeFileSync(appFile, 'export function compute(x: number): number { return x + 2; }\n', 'utf8');
    const sliceDirty = await gitProvider.resolveUri('ctx://app.ts#compute', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
    });
    expect(sliceDirty.source_revision).toMatch(new RegExp(`^git:${c1Sha}\\+dirty:[0-9a-f]{12}$`));
    expect(sliceDirty.git_dirty).toBe(true);

    // Commit C2
    runGit(gitRepo, ['add', 'app.ts']);
    runGit(gitRepo, ['commit', '-m', 'C2']);
    const c2Sha = runGit(gitRepo, ['rev-parse', 'HEAD']);
    const sliceC2 = await gitProvider.resolveUri('ctx://app.ts#compute', {
      scope: TEST_SCOPE,
      timeoutMs: 3000,
    });
    expect(sliceC2.source_revision).toBe(`git:${c2Sha}`);
    expect(sliceC2.git_dirty).toBe(false);

    // Pure reconciliation with Git ancestry comparator
    const compareRevisions = createCtxGitRevisionComparator({
      isAncestor: (anc, desc) => isGitAncestorSync(gitRepo, anc, desc),
      observedFreshRevision: sliceC2.source_revision,
    });

    const existingC1: AdmittedContextItem = {
      item_id: 'item-app-compute',
      layer: 'L3',
      position: 0,
      ref: 'ctx://app.ts#compute',
      producer: 'ctx_treesitter',
      origin: 'ctx_read',
      source_revision: sliceC1.source_revision,
      digest: sliceC1.content_digest,
      untrusted_data: true,
      tokens: 20,
      mode: 'full',
      content: sliceC1.content,
      admitted_revision: 1,
    };
    const dependentItem: AdmittedContextItem = {
      item_id: 'item-dep-summary',
      layer: 'L3',
      position: 1,
      ref: 'summary:app-compute',
      producer: 'summarizer',
      origin: 'derived',
      source_revision: 'v1',
      digest: sha256('derived from C1'),
      untrusted_data: true,
      tokens: 15,
      mode: 'summary_ref',
      depends_on_refs: ['ctx://app.ts#compute'],
      content: 'derived from C1',
      admitted_revision: 1,
    };

    // C1 -> C1+dirty reconciles as newer and invalidates transitive dependent
    const dirtyPlan = reconcileContextItems({
      existingItems: [existingC1, dependentItem],
      candidates: [
        {
          validity: 'current',
          draft: {
            item_id: 'item-app-compute',
            layer: 'L3',
            ref: 'ctx://app.ts#compute',
            producer: 'ctx_treesitter',
            origin: 'ctx_read',
            source_revision: sliceDirty.source_revision,
            digest: sliceDirty.content_digest,
            untrusted_data: true,
            mode: 'full',
            content: sliceDirty.content,
          },
        },
      ],
      requiredRefs: [],
      compareRevisions,
    });
    expect(dirtyPlan.actions.some((a) => a.action === 'reconcile_newer_revision')).toBe(true);
    expect(dirtyPlan.toDeleteItemIds).toContain('item-dep-summary');

    // C1 -> C2 reconciles as newer
    const c2Plan = reconcileContextItems({
      existingItems: [existingC1],
      candidates: [
        {
          validity: 'current',
          draft: {
            item_id: 'item-app-compute',
            layer: 'L3',
            ref: 'ctx://app.ts#compute',
            producer: 'ctx_treesitter',
            origin: 'ctx_read',
            source_revision: sliceC2.source_revision,
            digest: sliceC2.content_digest,
            untrusted_data: true,
            mode: 'full',
            content: sliceC2.content,
          },
        },
      ],
      requiredRefs: [],
      compareRevisions,
    });
    expect(c2Plan.actions.some((a) => a.action === 'reconcile_newer_revision')).toBe(true);

    // Late C1 against persisted C2 is rejected as obsolete
    const existingC2: AdmittedContextItem = {
      ...existingC1,
      source_revision: sliceC2.source_revision,
      digest: sliceC2.content_digest,
      content: sliceC2.content,
      admitted_revision: 2,
    };
    const obsoletePlan = reconcileContextItems({
      existingItems: [existingC2],
      candidates: [
        {
          validity: 'current',
          draft: {
            item_id: 'item-app-compute',
            layer: 'L3',
            ref: 'ctx://app.ts#compute',
            producer: 'ctx_treesitter',
            origin: 'ctx_read',
            source_revision: sliceC1.source_revision,
            digest: sliceC1.content_digest,
            untrusted_data: true,
            mode: 'full',
            content: sliceC1.content,
          },
        },
      ],
      requiredRefs: [],
      compareRevisions,
    });
    expect(obsoletePlan.actions.some((a) => a.action === 'reject_obsolete')).toBe(true);

    // Delete file -> candidate marked revoked -> invalidate_revoked + CAS removal in SQLite
    unlinkSync(appFile);
    const revokePlan = reconcileContextItems({
      existingItems: [existingC2],
      candidates: [
        {
          validity: 'revoked',
          draft: {
            item_id: 'item-app-compute',
            layer: 'L3',
            ref: 'ctx://app.ts#compute',
            producer: 'ctx_treesitter',
            origin: 'ctx_read',
            source_revision: sliceC2.source_revision,
            digest: sliceC2.content_digest,
            untrusted_data: true,
            mode: 'full',
            content: null,
          },
        },
      ],
      requiredRefs: [],
      compareRevisions,
    });
    expect(revokePlan.actions.some((a) => a.action === 'invalidate_revoked')).toBe(true);
    expect(revokePlan.toDeleteItemIds).toContain('item-app-compute');

    // Verify SQLite CAS persists initial item and cleanly removes revoked item on next revision.
    const store = new SqliteStoreAdapter(':memory:');
    try {
      const projectionRev1 = {
        schema: 'aether.ContextProjection/v1' as const,
        request_id: 'req-at308-1',
        status: 'ok' as const,
        revision: 1,
        window_state: 'FLOW_NORMAL' as const,
        budget: {
          available_b: 14336,
          used_tokens: 20,
          lacuna_free_tokens: 14316,
          cache_prefix_intact: true,
        },
        admitted_items: [
          {
            item_id: existingC2.item_id,
            layer: existingC2.layer,
            ref: existingC2.ref,
            tokens: existingC2.tokens,
            mode: existingC2.mode,
          },
        ],
        omissions: [],
      };
      const commit1 = store.commitAdmission({
        session_id: 'sess-at308',
        request_id: 'req-at308-1',
        scope: TEST_SCOPE,
        expectedRevision: 0,
        newItems: [existingC2],
        prefixDigest: sha256('empty-prefix'),
        projection: projectionRev1,
        nowIso: '2026-12-23T12:00:00.000Z',
      });
      expect(commit1.kind).toBe('committed');
      expect(store.getSessionItems('sess-at308')).toHaveLength(1);

      const projectionRev2 = {
        ...projectionRev1,
        request_id: 'req-at308-2',
        revision: 2,
        budget: { ...projectionRev1.budget, used_tokens: 0, lacuna_free_tokens: 14336 },
        admitted_items: [],
        omissions: revokePlan.omissions,
      };
      const commit2 = store.commitAdmission({
        session_id: 'sess-at308',
        request_id: 'req-at308-2',
        scope: TEST_SCOPE,
        expectedRevision: 1,
        newItems: [],
        deletedItemIds: revokePlan.toDeleteItemIds,
        prefixDigest: sha256('empty-prefix'),
        projection: projectionRev2,
        nowIso: '2026-12-23T12:01:00.000Z',
      });
      expect(commit2.kind).toBe('committed');
      expect(store.getSessionItems('sess-at308')).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});
