# DESIGN: R3 CTX Data Plane (`R3-CTX-DATA-PLANE`)

> Technical design for implementing `R3-CTX-DATA-PLANE` (`AE-03`, `100% D3`) on `@olimpo/aether`: zero-`node-gyp` `web-tree-sitter` WASM *lazy-loaded* adapter behind the frozen `CodeProvider` port (`TS/JS`, `Python`, `SQL`, `Rust` + pure structural fallback), `ripgrep` lexical search with pure-Node fallback and strict root containment, `ctx://path#symbol` / `#L<start>-L<end>` resolution with Git freshness integrated into `reconciliation.ts`, public CLI `aether ctx read <uri> --json` + additive `aether.CtxReadResult/v1` contract (`14` total schemas), zero-dependency *opt-in* read-only MCP `stdio` server (`aether mcp serve --read-only`), and full closure of all `18` residual backlog items (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`).

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R3-CTX-DATA-PLANE` |
| **Date** | `2026-12-23` |
| **Author** | `design-agent` |
| **DEFINE** | [DEFINE_R3_CTX_DATA_PLANE.md](./DEFINE_R3_CTX_DATA_PLANE.md) |
| **ADR** | [ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md](../../../design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) |
| **Baseline** | `v0.4.1-r4.1` (`30/30` test suites, `123/123` tests, `13` contracts) |
| **Status** | `✅ Shipped` |

---

## Architecture Overview

### Hexagonal Layer Boundaries & AST Isolation Outside `L0–L3`

```text
┌───────────────────────────────────────────────────────────────────────────────────────┐
│                                   CLI / TRANSPORT EDGE                                │
│  src/cli/index.ts (strict lazy dynamic imports — 0 WASM loaded at startup)            │
│    ├── aether ctx read <uri> ... --json   ──► src/cli/commands/ctx.ts                 │
│    ├── aether mcp serve --read-only ...   ──► src/cli/commands/mcp.ts                 │
│    ├── aether output gc [--dry-run] ...   ──► src/cli/commands/output.ts              │
│    └── shared containment & atomic write  ──► src/cli/shared.ts + contracts/path-safety│
└───────────────────────────────┬───────────────────────────────┬───────────────────────┘
                                │                               │
                                ▼                               ▼
┌───────────────────────────────────────────┐   ┌───────────────────────────────────────┐
│            APPLICATION LAYER              │   │        ADAPTERS (EDGE / I/O)          │
│  (ZERO ../adapters/, ZERO node:sqlite,    │   │                                       │
│   ZERO node:fs/node:path in benchmark.ts) │   │  src/adapters/ctx/ (implements        │
│                                           │   │    CodeProvider — ctx_treesitter):    │
│  • src/application/ctx-read.ts            │   │    • uri-parser.ts (root containment) │
│    - calls CodeProvider.resolveUri()      │   │    • git-freshness.ts (git shell:false│
│    - enforces maxTokens (TokenCounter)    │   │      + SHA-256 dirty / fs:<sha12>)    │
│    - validates aether.CtxReadResult/v1    │   │    • ripgrep-search.ts (rg + Node     │
│    - emits untrusted_data: true           │   │      fallback, compareCodeUnits)      │
│    - emits ast_excluded_from_context:true │   │    • treesitter-wasm.ts (lazy         │
│  • src/application/output-gc.ts (BL-R2-11)│   │      await import('web-tree-sitter'), │
│  • src/application/benchmark.ts (DI       │   │      6 ABI-15 MIT .wasm in dist/      │
│    BenchmarkFixtureLoader — BL-R4-04)     │   │      grammars/, tree.delete() finally,│
│  • src/application/window-control.ts      │   │      fallback -> structural-chunker)  │
│    (isExactScopeEqual — BL-R4-06)         │   │    • ctx-provider.ts (facade)         │
│  • src/application/admit.ts (exit 6       │   │                                       │
│    cross-scope — BL-R4-11)                │   │  src/adapters/mcp/                    │
│  • src/application/checkpoint|restore.ts  │   │    • mcp-readonly-server.ts           │
│    (onTelemetryEmit — BL-R4-13)           │   │      (0-dep JSON-RPC 2.0 stdio,       │
└───────────────────┬───────────────────────┘   │       1 MiB line cap, 2 tools ONLY:   │
                    │                           │       ctx_read & output_restore)      │
                    ▼                           └───────────────────┬───────────────────┘
┌───────────────────────────────────────────────────────────────────┴───────────────────┐
│                                 PORTS (PURE INTERFACES)                               │
│  ZERO ProcessError imports in src/ports/* (BL-R2-13)                                  │
│  • src/ports/code-provider.ts      (FROZEN R4.1 signature preserved; additive fields) │
│  • src/ports/blob-store.ts         (getStats(): BlobStoreStats REQUIRED — BL-R4-03;   │
│                                     optional listBlobs/deleteBlob for BL-R2-11)       │
│  • src/ports/sqlite-store.ts       (optional listReferencedBlobPaths & batch record)  │
│  • src/ports/output-filter.ts      (pure types; validateExclusiveEngine -> sanitizers)│
│  • src/ports/telemetry-sink.ts     (TelemetryEmitResult { written })                  │
└───────────────────────────────────────────────────┬───────────────────────────────────┘
                                                    │
                                                    ▼
┌───────────────────────────────────────────────────────────────────────────────────────┐
│                               DOMAIN LAYER (100% PURE D3)                             │
│  ZERO node:fs, ZERO node:sqlite, ZERO child_process, ZERO ../adapters/                │
│  • src/domain/ctx-uri.ts            (pure ctx:// parser: path, #symbol, #Lstart-Lend) │
│  • src/domain/reconciliation.ts     (pure Git/CTX revision comparator + compareRevs)  │
│  • src/domain/structural-chunker.ts (D3 fallback for MD/JSON/YAML/log/missing WASM)   │
│  • src/domain/layers.ts             (enforceLayerTrust: untrusted_data NEVER in L0)   │
│  • src/domain/tcp-aimd-window.ts    (AIMD/Lacuna 100% independent of MCP/LLM)         │
└───────────────────────────────────────────────────────────────────────────────────────┘

AST ISOLATION INVARIANT:
  [source file] ──► [web-tree-sitter WASM (ephemeral Tree/SyntaxNode inside ctx adapter)]
                          │  extracts byte/line span only; tree.delete() + parser.delete()
                          ▼
                    [bounded UTF-8 slice + ChunkDescriptor/v1 + sha256 + untrusted_data:true]
                          │  (ZERO Tree / SyntaxNode / symbol table crosses adapter boundary)
                          ▼
                    [L2/L3 context_items or CtxReadResult/v1]  (L0 strictly blocked)
```

```mermaid
flowchart LR
  CLI["aether ctx read / mcp serve --read-only"] --> APP["src/application/{ctx-read,output-restore,output-gc}.ts"]
  APP --> PORTS["src/ports/{code-provider,blob-store,sqlite-store}.ts"]
  PORTS --> DOMAIN["src/domain/{ctx-uri,reconciliation,structural-chunker,layers}.ts"]
  CLI -.DI.-> CTX["src/adapters/ctx/{uri-parser,git-freshness,ripgrep-search,treesitter-wasm,ctx-provider}.ts"]
  CLI -.DI.-> MCP["src/adapters/mcp/mcp-readonly-server.ts"]
  CTX -.lazy import.-> WASM["web-tree-sitter@0.27.3 + dist/grammars/*.wasm (6 ABI-15 MIT)"]
  CTX -.fallback.-> DOMAIN
```

---

## Components

| Component | Purpose | Technology |
|-----------|---------|------------|
| `src/domain/ctx-uri.ts` | Pure canonical parser & validator for `ctx://<path>`, `ctx://<path>#<symbol>`, `ctx://<path>#L<start>-L<end>`, `ctx://<path>#L<line>`; rejects traversal, UNC, absolute paths, null bytes, query/auth strings before any I/O | TypeScript strict (0 Node I/O imports) |
| `src/domain/reconciliation.ts` | Extended with optional `compareRevisions` callback + pure `createCtxGitRevisionComparator(ancestry)` handling `git:<sha>`, `git:<sha>+dirty:<sha12>`, `fs:<sha12>`, and `revoked` deletions | TypeScript strict (pure D3) |
| `src/contracts/path-safety.ts` & `src/contracts/sanitizers.ts` | Shared ancestral symlink validator (`assertNoSymlinkAncestors`, `assertNotUncPath`, `assertContainedRealPath` — `BL-R2-06`, `BL-R4-09`, `BL-R41-01`) and pure sanitizers extracted out of `src/ports/` (`BL-R2-13`) | TypeScript strict + `node:fs`/`node:path` |
| `src/adapters/ctx/treesitter-wasm.ts` | Lazy-loaded `web-tree-sitter@0.27.3` (`await import('web-tree-sitter')`) AST extractor for TS, TSX, JS, Python, SQL, Rust (ABI 15); enforces strict `timeoutMs`, deletes WASM `Tree`/`Parser` in `finally`, falls back cleanly to `structural-chunker.ts` | `web-tree-sitter@0.27.3` + 6 MIT `.wasm` in `dist/grammars/` |
| `src/adapters/ctx/ripgrep-search.ts` | Lexical search via `rg --json --no-follow --fixed-strings` (`shell: false`, hard `timeoutMs` kill) with deterministic pure-Node fallback and `compareCodeUnits` ordering | `node:child_process`, `node:fs` |
| `src/adapters/ctx/git-freshness.ts` | Resolves `git rev-parse HEAD`, working-tree dirty state (`git status --porcelain`), `git merge-base --is-ancestor`, and `fs:<sha12>` outside Git (`shell: false`, timeout) | `node:child_process`, `node:crypto` |
| `src/adapters/ctx/ctx-provider.ts` | Implements frozen `CodeProvider` (`providerId: 'ctx_treesitter'`) orchestrating URI containment, freshness, line-range fast path (no WASM), AST extraction, structural fallback, lexical search, and chunk listing | TypeScript strict |
| `src/application/ctx-read.ts` | Application service `readCtxUri()` enforcing `--max-tokens` truncation (`CalibratedLexicalTokenCounter`), `--expected-git-rev` stale check (exit `3`), `untrusted_data: true`, `ast_excluded_from_context: true`, and `aether.CtxReadResult/v1` validation | TypeScript strict (0 adapter imports) |
| `contracts/aether.ctx-read-result.v1.schema.json` | Additive Draft `2020-12` schema (`additionalProperties: false`, registered #14 in `manifest.yaml`; all `9` R0 + `4` R4.1 schemas byte-untouched) | JSON Schema Draft `2020-12` |
| `src/adapters/mcp/mcp-readonly-server.ts` | Zero-dependency JSON-RPC 2.0 `stdio` server (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`), 1 MiB line cap, strictly exposing `ctx_read` and `output_restore` with startup-bound root/scope and `redactMessage` | TypeScript strict (`node:stream`/`readline`, 0 extra deps) |
| `src/application/output-gc.ts` | Deterministic mark-and-sweep garbage collector for unreferenced `.blob` files + orphan `.tmp` files (`aether output gc [--dry-run]`, `BL-R2-11`) | TypeScript strict (ports only) |
| `scripts/copy-wasm-grammars.mjs` | Build script copying strictly the 6 Tier-1 MIT `.wasm` files + license from `devDependencies/tree-sitter-wasm` into `dist/grammars/` (`1.43 MB` gzipped) | Node.js ESM |

---

## Key Decisions

### Decision 1: `web-tree-sitter@0.27.3` (`dependencies`) + `tree-sitter-wasm@2.0.5` (`devDependencies` → selective 6-file copy to `dist/grammars/`) (`A-301` & `A-302`)

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted ([ADR-009](../../../design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md)) |
| **Date** | `2026-12-23` |

**Context:** `DEFINE_R3` requires AST symbol extraction for TypeScript/JS, Python, SQL, and Rust on Windows 11 + Linux / Node 24 LTS with zero `node-gyp` compilation, verified ABI compatibility (especially SQL), and `< 500ms` CLI cold start.

**Choice:**
- Add `web-tree-sitter: "^0.27.3"` (`MIT`, `0` transitive deps, `4.71 MB` unpacked) to `dependencies`.
- Add `tree-sitter-wasm: "^2.0.5"` (`MIT`, `0` transitive deps) to `devDependencies`.
- Copy strictly the 6 ABI-15 `.wasm` files (`typescript`, `tsx`, `javascript`, `python`, `rust`, `sql` = `17.40 MB` raw / **`1.43 MB` gzipped**) + `LICENSE.tree-sitter-wasm` into `dist/grammars/` during `npm run build` (`scripts/copy-wasm-grammars.mjs`).
- Lazy-load `web-tree-sitter` via `await import('web-tree-sitter')` ONLY when parsing a Tier-1 AST file (never for line-range `#L<start>-L<end>`, structural languages, or any other CLI command).

**Rationale:** Verified empirically on Node `v24.19.0` Windows 11: `Parser.init()` completes in `7.9 ms`, and all 6 grammars load and parse with `ABI = 15`, `hasError = false` in `2.6–17.8 ms`. Keeping `tree-sitter-wasm` in `devDependencies` avoids pulling `134 MB` of 70+ unused grammars into consumer installs while committing `0` binary blobs to Git (`dist/` is gitignored).

**Alternatives Rejected:**
1. Native `tree-sitter` + `tree-sitter-{typescript,python,rust}` / `@derekstride/tree-sitter-sql` — Rejected because all require `node-gyp-build` / `node-addon-api`.
2. `tree-sitter-wasms@0.1.13` — Rejected because all 5 probed grammars failed to load under `web-tree-sitter@0.27.3` (legacy dynamic-linking format) and `sql` is absent.
3. `@unit-mesh/treesitter-artifacts@1.7.7` — Rejected because `tree-sitter-sql.wasm` threw `RuntimeError: null function or function signature mismatch` in our Node `v24.19.0` probe.
4. `@repomix/tree-sitter-wasms@0.1.19` / `@2h2d/tree-sitter-wasms@0.2.4` — Rejected because neither ships `tree-sitter-sql.wasm`.

**Consequences:**
- Consumer `npm install @olimpo/aether` has zero native addons and only `+1.43 MB` gzipped grammars.
- `scripts/verify-pack.mjs` enforces presence of all 6 `.wasm` files in `dist/grammars/` and `0` `.node`/`node-gyp` artifacts.

---

### Decision 2: Zero-Dependency JSON-RPC 2.0 MCP Read-Only `stdio` Server (`A-303`)

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted ([ADR-009](../../../design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md)) |
| **Date** | `2026-12-23` |

**Context:** `aether mcp serve --read-only` must serve `initialize`, `notifications/initialized`, `ping`, `tools/list`, and `tools/call` strictly for `ctx_read` and `output_restore` over newline-delimited JSON-RPC 2.0 `stdio`, with zero network sockets, zero resident daemon, and `< 500ms` cold start.

**Choice:** Implement a self-contained ~220-line JSON-RPC 2.0 `stdio` adapter (`src/adapters/mcp/mcp-readonly-server.ts`) compliant with MCP `2024-11-05` / `2025-03-26` / `2025-06-18` (verified via Context7 MCP).

**Rationale:** `@modelcontextprotocol/sdk@1.32.3` pulls `17` runtime dependencies (`express`, `hono`, `cors`, `jose`, `zod`, `cross-spawn`, `eventsource`, `@hono/node-server`, `express-rate-limit`, etc.) and `4.51 MB` unpacked just for HTTP/OAuth features we explicitly prohibit. A pure-TS `stdio` server adds `0` runtime dependencies, `< 5ms` startup overhead, strict 1 MiB line cap, explicit `ToolAnnotations`, and deterministic `redactMessage` filtering on all errors.

**Alternatives Rejected:**
1. `@modelcontextprotocol/sdk@1.32.3` — Rejected due to 17 transitive runtime deps (web frameworks/HTTP servers) violating Aether's lean local-first footprint.
2. Persistent background MCP daemon / HTTP SSE transport — Rejected by `DEFINE_R3` Out of Scope and local-first architecture.

**Consequences:**
- Zero extra runtime dependencies and trivial E2E verification over piped `stdin`/`stdout` in `vitest` and `scripts/verify-pack.mjs`.
- Strictly scoped to the 5 JSON-RPC methods and 2 read-only tools; any future MCP resources/prompts expansion will require a dedicated ADR.

---

### Decision 3: Additive `CodeProvider` Compatibility & Pure `src/ports/` Hygiene (`BL-R2-13`, `BL-R4-03`)

| Attribute | Value |
|-----------|-------|
| **Status** | Accepted |
| **Date** | `2026-12-23` |

**Context:** `src/ports/code-provider.ts` was frozen in `R4.1`. Simultaneously, `BL-R2-13` requires removing `ProcessError` imports from `src/ports/*`, and `BL-R4-03` requires making `BlobStorePort.getStats()` mandatory.

**Choice:**
- Preserve every existing required method and property of `src/ports/code-provider.ts` unchanged; add strictly optional additive metadata fields (`language?`, `extraction_mode?`, `fallback_reason?`, `git_dirty?`, `byte_start?`, `byte_end?`, `truncated?`, `maxTokens?` on `CodeResolveQuery`) so all R4.1 callers/mocks compile without change while `ctx_treesitter` reports full provenance to `ctx-read.ts`.
- Move `formatArtifactUri`/`parseArtifactUri`, `validateExclusiveEngine`, and `buildSafeFts5Query` out of `src/ports/{blob-store,output-filter,sqlite-store}.ts` into `src/contracts/sanitizers.ts`, achieving **0 `ProcessError` imports in `src/ports/`**.
- Make `getStats(): BlobStoreStats` required on `BlobStorePort` and update the single test mock (`tests/unit/r41-gap06-adaptive.test.ts:669`).

**Alternatives Rejected:**
1. Breaking `CodeProvider` signature with a new `CodeProviderV2` — Rejected; optional additive fields keep 100% compatibility with the R4.1 frozen port.
2. Keeping `ProcessError` re-exports in `src/ports/` — Rejected because it would leave `ProcessError` imported in `src/ports/` and fail `BL-R2-13`.

**Consequences:**
- `src/ports/` becomes 100% pure interfaces/types/domain-exception declarations with zero CLI/process error coupling.

---

## File Manifest

### Chunk 1 — `CodeProvider` Adapter `ctx_treesitter` + `ripgrep`/Node Fallback + Git Freshness + Fixture Repo

| # | File | Action | Purpose | Agent | Dependencies |
|---|------|--------|---------|-------|--------------|
| 1 | `package.json` | Modify | Add `web-tree-sitter: "^0.27.3"` (`dependencies`), `tree-sitter-wasm: "^2.0.5"` (`devDependencies`), `"copy:grammars"`, update `"build"` to run `tsc && node scripts/copy-wasm-grammars.mjs` and add `"verify:r3"` | `@build-agent` | None |
| 2 | `scripts/copy-wasm-grammars.mjs` | Create | Copy strictly the 6 Tier-1 MIT `.wasm` files (`typescript`, `tsx`, `javascript`, `python`, `rust`, `sql`) + `LICENSE.tree-sitter-wasm` from `tree-sitter-wasm` into `dist/grammars/` | `@build-agent` | 1 |
| 3 | `src/contracts/path-safety.ts` | Create | Shared path containment helpers (`assertNotUncPath`, `assertNoSymlinkAncestors`, `assertContainedRealPath`) with zero `O_NOFOLLOW` assumptions (Node 24 Windows + Linux) | `@build-agent` | None |
| 4 | `src/domain/ctx-uri.ts` | Create | Pure `ctx://` URI parser (`parseCtxUri`, `CtxUriSyntaxError`, `ParsedCtxUri`, `CtxUriTarget` for file / `#symbol` / `#Lstart-Lend` / `#Lline`), zero Node I/O | `@build-agent` | None |
| 5 | `src/domain/reconciliation.ts` | Modify | Add optional `compareRevisions` to `ReconcileContextItemsInput` + pure `parseCtxGitRevision`, `compareCtxGitRevisions`, `createCtxGitRevisionComparator(ancestry)` for `git:<sha>`, `git:<sha>+dirty:<sha12>`, `fs:<sha12>` | `@build-agent` | None |
| 6 | `src/ports/code-provider.ts` | Modify | Additive optional metadata fields on `CodeResolveQuery` (`maxTokens?`) and `CodeSliceResult` (`language?`, `extraction_mode?`, `fallback_reason?`, `git_dirty?`, `byte_start?`, `byte_end?`, `truncated?`, `estimated_tokens?`) preserving 100% R4.1 signature | `@build-agent` | None |
| 7 | `src/adapters/ctx/uri-parser.ts` | Create | Adapter wrapper calling `parseCtxUri` (mapping syntax error → exit `2`), validating `--root` & target via `assertNotUncPath`, `assertNoSymlinkAncestors`, `lstatSync`, `realpathSync` containment | `@build-agent` | 3, 4 |
| 8 | `src/adapters/ctx/git-freshness.ts` | Create | Git freshness resolver (`git rev-parse HEAD`, `git status --porcelain -- <relPath>`, `git merge-base --is-ancestor`, `shell: false`, strict timeout) + SHA-256 `dirty`/`fs:<sha12>` + `--expected-git-rev` matcher | `@build-agent` | 3 |
| 9 | `src/adapters/ctx/ripgrep-search.ts` | Create | Lexical search via `rg --json --no-follow --fixed-strings` (`shell: false`, hard `timeoutMs` kill) + deterministic pure-Node fallback, strict root/symlink containment, `compareCodeUnits` deterministic sort | `@build-agent` | 3, 8 |
| 10 | `src/adapters/ctx/treesitter-wasm.ts` | Create | Lazy `await import('web-tree-sitter')` AST extractor for TS/TSX/JS/Python/SQL/Rust (`dist/grammars/*.wasm`), strict `timeoutMs`, explicit `tree.delete()`/`parser.delete()` in `finally`, automatic fallback to `structural-chunker.ts` (`non_ast_language`, `wasm_grammar_missing`, `wasm_parse_timeout`, `wasm_runtime_unavailable`), `isWasmLoadedForTest()` probe | `@build-agent` | 2, 6 |
| 11 | `src/adapters/ctx/ctx-provider.ts` | Create | `CtxTreesitterCodeProvider` implementing `CodeProvider` (`providerId: 'ctx_treesitter'`), routing line-range fast path (no WASM), AST Tier-1, structural fallback, `searchLexical`, and `listChunks` | `@build-agent` | 6, 7, 8, 9, 10 |
| 12 | `tests/fixtures/ctx-repo/` (8 files: `src/app.ts`, `src/util.js`, `py/worker.py`, `sql/schema.sql`, `rust/engine.rs`, `docs/guide.md`, `config/settings.json`, `config/pipeline.yaml`, `logs/run.log`) | Create | Deterministic multi-language fixture repository (`< 50 KB`, never packaged into npm tarball) covering TS, JS, Python, SQL (CREATE TABLE/VIEW/FUNCTION + CTE), Rust (struct/impl/fn/trait), Markdown, JSON, YAML, and logs | `@build-agent` | None |
| 13 | `tests/unit/ctx-treesitter.test.ts` | Create | Unit + negative tests covering `AT-301`, `AT-302`, `AT-303`, `AT-304`, `AT-305`, `AT-306`, `AT-307`, `AT-308` (AST 4 langs, zero-WASM structural fallback, missing grammar & timeout fallback, `rg` + Node fallback parity, AST isolation + L0 trust block, 3 URI forms, Git clean/dirty/non-Git + `reconciliation.ts` + SQLite CAS revocation) | `@build-agent` | 5, 11, 12 |
| 14 | `tests/negative/ctx-security-and-freshness.test.ts` | Create | Negative tests covering `AT-309`, `AT-310`, `AT-311` (`--expected-git-rev` stale exit `3`, malformed `ctx://` & invalid flags exit `2`, missing file/symbol exit `3`, path traversal `..`, UNC, symlink/junction escape exit `2`) | `@build-agent` | 11, 12 |

### Chunk 2 — CLI `aether ctx read` + `aether.CtxReadResult/v1` + Opt-in Read-Only MCP `stdio` Server

| # | File | Action | Purpose | Agent | Dependencies |
|---|------|--------|---------|-------|--------------|
| 15 | `contracts/aether.ctx-read-result.v1.schema.json` | Create | Additive Draft `2020-12` JSON Schema (`additionalProperties: false`, `untrusted_data: true`, `ast_excluded_from_context: true`, `$ref` to `aether.chunk-descriptor.v1.schema.json`) — contract #14 (`9` R0 + `4` R4.1 untouched) | `@build-agent` | None |
| 16 | `manifest.yaml` | Modify | Move `ctx read` from `planned` to new `active_r3` section (with `mcp serve --read-only` and `output gc`), register `aether.CtxReadResult/v1` (total `14` contracts) | `@build-agent` | 15 |
| 17 | `src/contracts/registry.ts` | Modify | Add optional `readonly active_r3?: readonly ManifestCommandEntry[]` to `AetherManifest.commands` | `@build-agent` | 16 |
| 18 | `src/application/ctx-read.ts` | Create | Pure application use-case `readCtxUri()` orchestrating `CodeProvider.resolveUri`, `TokenCounter` max-tokens enforcement, `--expected-git-rev` stale check (throws `DomainDecisionError` exit `3`), and Ajv validation against `aether.CtxReadResult/v1` | `@build-agent` | 6, 15 |
| 19 | `src/cli/commands/ctx.ts` | Create | CLI handler `runCtxRead` parsing flags (`--root`, `--timeout-ms`, `--max-tokens`, `--expected-git-rev`, `--workspace`, `--project`, `--role`), instantiating `CtxTreesitterCodeProvider` + `CalibratedLexicalTokenCounter`, invoking `readCtxUri` | `@build-agent` | 11, 18 |
| 20 | `src/adapters/mcp/mcp-readonly-server.ts` | Create | Zero-dependency JSON-RPC 2.0 `stdio` MCP server (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`), 1 MiB frame cap, strictly exposing `ctx_read` and `output_restore` with startup-bound root/scope/caps, `ToolAnnotations`, `redactMessage`, clean EOF exit `0` | `@build-agent` | 11, 18 |
| 21 | `src/cli/commands/mcp.ts` | Create | CLI handler `runMcpServe` requiring `--read-only` (exit `2` if omitted), validating `--root`/`--db`/`--blob-dir`/`--timeout-ms`/`--max-tokens`, binding immutable scope, running `McpReadOnlyServer` over `stdin`/`stdout` | `@build-agent` | 20 |
| 22 | `src/cli/index.ts` | Modify | Wire lazy dynamic imports for `ctx read`, `mcp serve`, and `output gc`; update unknown-command supported list and `help` topics | `@build-agent` | 19, 21 |
| 23 | `src/cli/commands/describe.ts` & `src/cli/commands/help.ts` | Modify | Add `active_r3` to `DescribeReport.commands`; add `ctx`, `ctx read`, `mcp`, `mcp serve`, `output gc` help topics; update contract count copy (`14`) and `window inspect|maintain` `--role` docs | `@build-agent` | 16, 17, 22 |
| 24 | `scripts/run-gate.mjs` | Modify | Invoke `copy-wasm-grammars.mjs` after `tsc` in `runVerify`; add `runR3Smokes()` verifying `aether ctx read` (`< 500ms` SLA, `stderr === ''`, `aether.CtxReadResult/v1`) and `aether mcp serve --read-only` handshake/tool call | `@build-agent` | 2, 22 |
| 25 | `scripts/verify-pack.mjs` | Modify | Verify `14` contracts, all 6 `.wasm` files in `dist/grammars/`, `0` `.node`/`node-gyp` files, `0` `tests/fixtures/`, `0` BPE imports in `dist/`, real `ctx read` (TS/Python/SQL/Rust + MD/JSON) and `mcp serve --read-only` in clean isolated `--omit=dev` install | `@build-agent` | 2, 22 |
| 26 | `tests/conformance/schemas.test.ts` & `tests/unit/cli.test.ts` | Modify | Update registered contract count assertions `13 → 14` and add positive/negative conformance validation for `aether.CtxReadResult/v1` | `@build-agent` | 15, 16, 23 |
| 27 | `tests/integration/ctx-cli-and-mcp.test.ts` | Create | Integration + negative tests covering `AT-312`, `AT-313`, `AT-314`, `AT-315`, `AT-316` (`aether ctx read` schema/cold-start/stderr, `mcp serve --read-only` lifecycle & 2 tools, missing `--read-only` exit `2`, cross-project block, traversal block, unknown write tool error, `client_secret=` redaction, AIMD independence & `UNKNOWN`) | `@build-agent` | 19, 21, 22 |

### Chunk 3 — Closure of All `18` Residual Backlog Items (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`)

| # | File | Action | Purpose | Backlog ID(s) | Dependencies |
|---|------|--------|---------|---------------|--------------|
| 28 | `src/contracts/sanitizers.ts` | Create | Extract pure sanitizers (`ARTIFACT_URI_PREFIX`, `ARTIFACT_URI_RE`, `formatArtifactUri`, `parseArtifactUri`, `validateExclusiveEngine`, `ExclusiveEngineSelection`, `MAX_FTS5_QUERY_CHARS`, `MAX_FTS5_QUERY_TERMS`, `buildSafeFts5Query`) out of `src/ports/` | `BL-R2-13` | None |
| 29 | `src/ports/blob-store.ts`, `src/ports/output-filter.ts`, `src/ports/sqlite-store.ts` | Modify | Remove ALL `ProcessError` imports & sanitizer implementations from `src/ports/*` (`BL-R2-13`); make `getStats(): BlobStoreStats` REQUIRED on `BlobStorePort` (`BL-R4-03`); add optional `listBlobs?`/`deleteBlob?` (`BL-R2-11`) and `listReferencedBlobPaths?`/`recordTelemetryEventsBatch?` (`BL-R2-11`, `BL-R4-14`) | `BL-R2-11`, `BL-R2-13`, `BL-R4-03`, `BL-R4-14` | 28 |
| 30 | `src/adapters/blob/atomic-blob-store.ts` | Modify | Add `maxBytes?: number` (default `10 MiB`) enforced in `put()` (`BL-R2-12`); implement `listBlobs()` and `deleteBlob(relPath)` with strict containment & `lstatSync` (`BL-R2-11`); import URI helpers from `src/contracts/sanitizers.ts` (`BL-R2-13`) | `BL-R2-11`, `BL-R2-12`, `BL-R2-13` | 28, 29 |
| 31 | `src/adapters/sqlite/sqlite-store.ts` | Modify | Implement `listReferencedBlobPaths()` (`SELECT DISTINCT blob_rel_path FROM artifacts ORDER BY blob_rel_path ASC`, `BL-R2-11`), `recordTelemetryEventsBatch(entries)` (batched `BEGIN IMMEDIATE`, `BL-R4-14`), update `commitWindowMaintain` to `isExactScopeEqual` (`BL-R4-06`), import `buildSafeFts5Query` from `src/contracts/sanitizers.ts` (`BL-R2-13`) | `BL-R2-11`, `BL-R2-13`, `BL-R4-06`, `BL-R4-14` | 28, 29 |
| 32 | `src/application/output-gc.ts` | Create | Pure application mark-and-sweep GC (`runOutputGc`: `--dry-run`, preserves 100% of referenced blobs, deletes orphan `.blob` and stale `.tmp`, returns `aether.OutputGcResult/v1`) | `BL-R2-11` | 29 |
| 33 | `src/adapters/output-filter/metadata-extractor.ts`, `snip-adapter.ts`, `rtk-adapter.ts`, `registry.ts` | Modify | Export shared `PY_PASSED_RE` & `HEADER_META_RE` from `metadata-extractor.ts` and remove duplicates from `snip-adapter.ts`/`rtk-adapter.ts` (`BL-R2-15`); import `validateExclusiveEngine` from `src/contracts/sanitizers.ts` (`BL-R2-13`) | `BL-R2-13`, `BL-R2-15` | 28 |
| 34 | `src/adapters/fixture-providers/fixture-providers.ts` | Modify | Validate `assertNotUncPath`, `assertNoSymlinkAncestors`, and `realpathSync` containment in `FixtureCandidatesProvider.discover` (`L495-527`) | `BL-R2-06` | 3 |
| 35 | `src/contracts/exit-codes.ts` | Modify | Expand `redactMessage` boundary regex (`L145-148`) to redact prefixed secret keys (`client_secret=`, `db_password=`, `aws_secret_access_key=`, `service_api_key=`, `oauth_access_token=`, `private_key=`) without false positives on `active_tokens`/`max_tokens`/`token_count` | `BL-R4-10` | None |
| 36 | `src/contracts/validator.ts` & `src/application/r4-schemas.ts` | Modify | Export `installAjvFormats(ajv)` from `src/contracts/validator.ts` and reuse it in `src/application/r4-schemas.ts` (deleting duplicated `installFormats`) | `BL-R4-07` | None |
| 37 | `src/cli/shared.ts` | Modify | Upgrade `assertSafeOutputPath` (`L83-125`) to call `assertNoSymlinkAncestors` before `mkdirSync` (`BL-R4-09`); add `writeFileAtomicSync` (temp + `fsync` + NTFS bounded retry `rename`, `BL-R4-05`) and `readRegularJsonFileSync` (`BL-R4-07`) | `BL-R4-05`, `BL-R4-07`, `BL-R4-09` | 3 |
| 38 | `src/adapters/telemetry/telemetry-ndjson.ts` | Modify | Validate ancestral symlinks before `mkdirSync` in `assertSafeParentAndTarget` (`L51-98`, `BL-R4-09`) and add cooperative lockfile (`.rollback.lock` with `O_CREAT\|O_EXCL`, bounded retry, stale cleanup) around Windows `truncateSync` fallback in `rollbackAppend` (`L248-268`, `BL-R4-05`) | `BL-R4-05`, `BL-R4-09` | 3 |
| 39 | `src/application/window-control.ts` & `src/application/admit.ts` | Modify | Migrate `inspectWindow` (`L217`) & `maintainWindow` (`L279`) from `isScopeEqual` to `isExactScopeEqual` (`BL-R4-06`); uniformize cross-scope existing session / `ScopeViolationError` in `admit.ts` (`L150-156`, `L260-266`) to non-leaking exit `6` (`BL-R4-11`) | `BL-R4-06`, `BL-R4-11` | None |
| 40 | `src/application/checkpoint.ts`, `src/application/restore.ts`, `src/application/output-offload.ts`, `src/application/output-restore.ts` | Modify | Propagate `onTelemetryEmit?: (res: TelemetryEmitResult) => void` in `checkpoint.ts` & `restore.ts` (`BL-R4-13`); remove residual cast `[] as ReturnType<...>` in `restore.ts:269` (`BL-R4-07`); import sanitizers from `src/contracts/sanitizers.ts` (`BL-R2-13`) | `BL-R2-13`, `BL-R4-07`, `BL-R4-13` | 28 |
| 41 | `src/application/benchmark.ts` | Modify | Remove `node:fs` & `node:path` imports (`L2-3`) completely via injected `loadBenchmarkFixtures: BenchmarkFixtureLoader` (`BL-R4-04`); call required `input.blobStore.getStats()` (`L823`, `BL-R4-03`); increment `telemetryEventsEmitted` ONLY when `res.written === true` via `onTelemetryEmit` (`L741-783`, `BL-R4-13`); import `formatArtifactUri` from `src/contracts/sanitizers.ts` (`BL-R2-13`) | `BL-R2-13`, `BL-R4-03`, `BL-R4-04`, `BL-R4-13` | 28, 29, 40 |
| 42 | `src/cli/commands/benchmark.ts` | Modify | Inject `createFsBenchmarkFixtureLoader(fixturesRootDir)` into `runBenchmark`/`runComparativeBenchmark` (`BL-R4-04`); use `writeFileAtomicSync` for `--output` (`L184-196`, `BL-R4-05`); replace `readFileSync` + per-line tx in `seedSeenTelemetryEvents` (`L29-97`) with streaming `createReadStream` + `readline`, `maxSeedBytes` cap (`20 MiB`), batched `recordTelemetryEventsBatch` (`250`/tx), and structured malformed-line warnings (`BL-R4-14`) | `BL-R4-04`, `BL-R4-05`, `BL-R4-14` | 31, 37, 41 |
| 43 | `src/cli/commands/output.ts`, `window.ts`, `context-admit.ts`, `contracts-validate.ts` | Modify | Add `runOutputGc` (`BL-R2-11`) and instantiate `AtomicBlobStore` only in URI branch of `runOutputRestore` (`L201`, `BL-R2-14`); unify `engine`/`engines` in `WindowMaintainCliOptions` (`L163-164`, `BL-R2-14`); add `assertNotUncPath` to `window.ts --profile` (`L38`) & `contracts-validate.ts filePath` (`L42`, `BL-R41-01`); reuse `parseJsonFileOrStdin` / `readRegularJsonFileSync` in `context-admit.ts` (`L28-108`) & `window.ts` (`L38-67`, `BL-R4-07`); import sanitizers from `src/contracts/sanitizers.ts` (`BL-R2-13`) | `BL-R2-11`, `BL-R2-13`, `BL-R2-14`, `BL-R4-07`, `BL-R41-01` | 28, 32, 37 |
| 44 | `.github/workflows/ci.yml` | Modify | Deduplicate redundant `npm run verify:r4` step from `verify-linux` (`L36-38`, keeping `npm run verify` + `npm run verify:pack`) | `BL-R4-11` | None |
| 45 | `tests/negative/r4-mandatory-negatives.test.ts` & existing test call sites (`blob-store.test.ts`, `fts5-artifacts.test.ts`, `output-filter.test.ts`, `r41-gap06-adaptive.test.ts`, `r41-comparative-benchmark.test.ts`) | Modify | Add explicit revision `5 → 6` change test & E2E `runCli` `stderr` redaction test (`BL-R4-08`); update sanitizer imports (`BL-R2-13`), add `getStats()` to `r41-gap06-adaptive.test.ts:669` (`BL-R4-03`), pass `loadBenchmarkFixtures` in `r41-comparative-benchmark.test.ts` (`BL-R4-04`) | `BL-R2-13`, `BL-R4-03`, `BL-R4-04`, `BL-R4-08` | 28, 29, 35, 41 |
| 46 | `tests/unit/r3-backlog-closure.test.ts` | Create | Comprehensive test suite proving `AT-317`, `AT-318`, `AT-319`, `AT-320` (all `18/18` backlog items, `output gc`, `maxBytes`, ancestral symlink blocking, prefixed secret redaction, `isExactScopeEqual` in `window`, atomic `--output`, streaming `seedSeenTelemetryEvents`, `telemetry_events_emitted: 0` on `--now T1` replay, UNC parity on `window`/`contracts validate`, static checks for `0` `ProcessError` in `src/ports/`, `0` `node:fs`/`node:path` in `benchmark.ts`, `0` `../adapters/` or `node:sqlite` in `src/application/` & `src/domain/`, Gate V9, `0` `stmt.close()`/`O_NOFOLLOW`/`localeCompare`) | `AT-317..AT-320` | 28–45 |

**Total Manifest Entries:** `46` entries across `3` clean, independent Implementation Chunks.

---

## Implementation Chunks

> **Chunking Topology:** 3 strictly layered, independently verifiable chunks. Chunk 1 builds the pure domain + `CodeProvider` adapter + fixture repo; Chunk 2 exposes the public CLI `aether ctx read`, additive contract #14, opt-in MCP `stdio` server, and pack/SLA gates; Chunk 3 closes all `18/18` residual backlog items cleanly.

### Chunk 1: `CodeProvider` Adapter `ctx_treesitter` + `ripgrep`/Node Fallback + Git Freshness + Fixture Repo
- **Manifest Entries:** `1..14`
- **Key Deliverables:**
  - `web-tree-sitter@0.27.3` (`dependencies`) + `tree-sitter-wasm@2.0.5` (`devDependencies`) + `scripts/copy-wasm-grammars.mjs` (`dist/grammars/*.wasm`, 6 ABI-15 MIT grammars = `1.43 MB` gz, zero `node-gyp`).
  - `src/domain/ctx-uri.ts`, `src/domain/reconciliation.ts` (Git revision comparator), `src/contracts/path-safety.ts`, additive optional fields on `src/ports/code-provider.ts`.
  - `src/adapters/ctx/{uri-parser,git-freshness,ripgrep-search,treesitter-wasm,ctx-provider}.ts`.
  - `tests/fixtures/ctx-repo/` (TS, JS, Python, SQL, Rust, MD, JSON, YAML, log).
  - Unit & negative tests covering **`AT-301..AT-311`**.
- **Verification:** `npm run build && npx vitest run tests/unit/ctx-treesitter.test.ts tests/negative/ctx-security-and-freshness.test.ts` exit `0`.

### Chunk 2: CLI `aether ctx read` + `aether.CtxReadResult/v1` + Opt-In Read-Only MCP `stdio` Server
- **Manifest Entries:** `15..27`
- **Key Deliverables:**
  - Additive Draft `2020-12` `contracts/aether.ctx-read-result.v1.schema.json` (total `14` schemas; `9` R0 + `4` R4.1 byte-untouched).
  - `src/application/ctx-read.ts` (zero `../adapters/`), `src/cli/commands/ctx.ts`, `src/adapters/mcp/mcp-readonly-server.ts` (zero-dep JSON-RPC 2.0 `stdio`), `src/cli/commands/mcp.ts`.
  - Wired into `src/cli/index.ts`, `describe.ts`, `help.ts`, `manifest.yaml` (`active_r3`).
  - `scripts/run-gate.mjs` (`ctx read` `< 500ms` SLA + MCP smoke) & `scripts/verify-pack.mjs` (14 contracts, 6 `.wasm`, 0 `.node`, `ctx read` + `mcp serve --read-only` from clean isolated install).
  - Integration + negative tests covering **`AT-312..AT-316`**.
- **Verification:** `npm run typecheck && npm run build && npx vitest run tests/conformance/schemas.test.ts tests/unit/cli.test.ts tests/integration/ctx-cli-and-mcp.test.ts && npm run verify:pack` exit `0`.

### Chunk 3: Closure of All `18` Residual Backlog Items (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`)
- **Manifest Entries:** `28..46`
- **Key Deliverables:**
  - All `18/18` triaged backlog items closed with exact surgical edits (see Exact Backlog Mapping table below).
  - `aether output gc [--dry-run]`, `src/contracts/sanitizers.ts`, `BlobStorePort.getStats()` required, `BenchmarkFixtureLoader` DI removing `node:fs`/`node:path` from `benchmark.ts`, atomic `--output`, cooperative lockfile on Windows `truncateSync`, `isExactScopeEqual` in `window-control.ts`, ancestral symlink checks before `mkdirSync`, expanded `redactMessage`, deduplicated `verify-linux`, `{ written }` telemetry counting, streaming batched `seedSeenTelemetryEvents`, and 100% UNC parity.
  - Tests covering **`AT-317..AT-320`**.
- **Verification:** `npm run verify && npm run verify:pack` exit `0` (`0` frozen schema diffs, `0` hexagonal violations, Gate V9 `PASS`).

---

## Exact Backlog-to-Code Mapping (`18/18` Items in Chunk 3)

| Backlog ID | Exact File(s) & Line(s) | Surgical Change | Proof Test (`AT-*`) |
| :--- | :--- | :--- | :---: |
| **`BL-R2-06`** | `src/adapters/fixture-providers/fixture-providers.ts:495-527` | Call `assertNotUncPath`, `assertNoSymlinkAncestors`, and `assertContainedRealPath(realpathSync(dirname(fullPath)), fullPath)` in `FixtureCandidatesProvider.discover` | `AT-317` |
| **`BL-R2-11`** | `src/ports/blob-store.ts`, `src/ports/sqlite-store.ts`, `src/adapters/blob/atomic-blob-store.ts`, `src/adapters/sqlite/sqlite-store.ts`, `src/application/output-gc.ts`, `src/cli/commands/output.ts`, `src/cli/index.ts`, `help.ts`, `manifest.yaml` | Add `aether output gc [--dry-run] [--db <path>] [--blob-dir <dir>] [--max-temp-age-ms <ms>] --json` mark-and-sweep removing only unreferenced `.blob` + stale `.tmp`, preserving 100% referenced blobs | `AT-317` |
| **`BL-R2-12`** | `src/adapters/blob/atomic-blob-store.ts:41-46, 153-162, 190` | Add `maxBytes?: number` (default `10 * 1024 * 1024`) to `AtomicBlobStoreOptions`; reject `raw.byteLength > this.maxBytes` with exit `2` before FS I/O | `AT-317` |
| **`BL-R2-13`** | `src/contracts/sanitizers.ts` (new), `src/ports/{blob-store,output-filter,sqlite-store}.ts` (`L1`), callers | Move `formatArtifactUri`, `parseArtifactUri`, `validateExclusiveEngine`, `buildSafeFts5Query` to `src/contracts/sanitizers.ts`; `0` `ProcessError` imports in `src/ports/*` | `AT-317`, `AT-320` |
| **`BL-R2-14`** | `src/cli/commands/output.ts:199-234`, `src/cli/commands/window.ts:163-164, 189-194` | Move `new AtomicBlobStore(...)` inside URI branch of `runOutputRestore` (not instantiated for `--query`); remove redundant `engine?: string` keeping unified `engines?: readonly string[]` | `AT-317` |
| **`BL-R2-15`** | `src/adapters/output-filter/metadata-extractor.ts:134-139`, `snip-adapter.ts:14-15`, `rtk-adapter.ts:15-16` | Export `PY_PASSED_RE` and `HEADER_META_RE` from `metadata-extractor.ts`; import in `snip-adapter.ts` & `rtk-adapter.ts` | `AT-317` |
| **`BL-R4-03`** | `src/ports/blob-store.ts:32`, `src/application/benchmark.ts:823`, `tests/unit/r41-gap06-adaptive.test.ts:669` | Change `getStats?(): BlobStoreStats` → `getStats(): BlobStoreStats` (required); update benchmark call & mock | `AT-319` |
| **`BL-R4-04`** | `src/application/benchmark.ts:2-3, 217-229, 344-380, 431-475, 634-656, 994-1005`, `src/cli/commands/benchmark.ts`, `tests/unit/r41-comparative-benchmark.test.ts` | Remove `node:fs` and `node:path` from `src/application/benchmark.ts`; inject `loadBenchmarkFixtures: BenchmarkFixtureLoader` (`readText(relPath)`, `readJson<T>(relPath)`) implemented at CLI edge | `AT-319`, `AT-320` |
| **`BL-R4-05`** | `src/cli/shared.ts`, `src/cli/commands/benchmark.ts:184-196`, `src/adapters/telemetry/telemetry-ndjson.ts:248-268` | Use `writeFileAtomicSync` (temp + `fsync` + NTFS bounded retry `rename`) for `benchmark --output`; wrap Windows `truncateSync` fallback in cooperative `.rollback.lock` (`O_CREAT\|O_EXCL` + bounded retry + stale unlock) | `AT-318` |
| **`BL-R4-06`** | `src/application/window-control.ts:4, 217, 279`, `src/adapters/sqlite/sqlite-store.ts:892`, `src/cli/commands/help.ts:353-384` | Switch `window inspect\|maintain` & `commitWindowMaintain` from `isScopeEqual` to `isExactScopeEqual` (checks `role`); document `--role` in `help.ts` | `AT-318` |
| **`BL-R4-07`** | `src/contracts/validator.ts:24-42`, `src/application/r4-schemas.ts:249-267`, `src/application/restore.ts:269`, `src/cli/commands/context-admit.ts:28-108`, `src/cli/commands/window.ts:38-67`, `src/cli/shared.ts` | Export/reuse `installAjvFormats`; remove residual `[] as ReturnType<...>` cast in `restore.ts:269`; delegate JSON file reading in `context-admit.ts` & `window.ts` to `src/cli/shared.ts` | `AT-319` |
| **`BL-R4-08`** | `tests/negative/r4-mandatory-negatives.test.ts` | Add explicit revision `5 → 6` change negative test + E2E `runCli` test asserting synthetic secret redaction in `stderr` | `AT-318` |
| **`BL-R4-09`** | `src/contracts/path-safety.ts`, `src/cli/shared.ts:83-125`, `src/adapters/telemetry/telemetry-ndjson.ts:51-98` | Walk all existing ancestor directories with `lstatSync` BEFORE `mkdirSync(..., { recursive: true })`, rejecting any symlink/junction ancestor | `AT-318` |
| **`BL-R4-10`** | `src/contracts/exit-codes.ts:145-148` | Expand `redactMessage` key-value regex to match prefixed secret keys (`client_secret=`, `db_password=`, `aws_secret_access_key=`, `service_api_key=`, `oauth_access_token=`, `private_key=`) while preserving `active_tokens`/`max_tokens` untouched | `AT-318` |
| **`BL-R4-11`** | `.github/workflows/ci.yml:36-38`, `src/application/admit.ts:150-156, 260-266` | Remove duplicate `npm run verify:r4` in `verify-linux`; change cross-scope existing session / `ScopeViolationError` in `admit.ts` to non-leaking exit `6` (`OPERATIONAL_FAILURE`); document benchmark soft ceiling & `telemetry_events_seen` retention policy in Runbook | `AT-319` |
| **`BL-R4-13`** | `src/application/checkpoint.ts:60, 287`, `src/application/restore.ts:66, 318`, `src/application/benchmark.ts:741-783` | Pass `onTelemetryEmit?: (res: TelemetryEmitResult) => void` to `createCheckpoint`/`restoreSession`; increment `telemetryEventsEmitted` ONLY when `res.written === true` (2nd replay with `--now T1` emits `0`) | `AT-319` |
| **`BL-R4-14`** | `src/cli/commands/benchmark.ts:29-97`, `src/ports/sqlite-store.ts`, `src/adapters/sqlite/sqlite-store.ts` | Replace `readFileSync` + per-line tx in `seedSeenTelemetryEvents` with async `createReadStream` + `readline`, `maxSeedBytes` cap (`20 MiB`), batched `recordTelemetryEventsBatch` (`250`/tx), and structured malformed-line warning report | `AT-318` |
| **`BL-R41-01`** | `src/cli/commands/window.ts:38`, `src/cli/commands/contracts-validate.ts:41` | Add `assertNotUncPath(options.profilePath, '--profile')` and `assertNotUncPath(options.filePath, 'contracts validate')` achieving `100%` CLI UNC parity | `AT-311` |

---

## Agent Assignment Rationale

| Agent | Files Assigned | Why This Agent |
|-------|----------------|----------------|
| `@build-agent` (`sdd-chunk-builder`) | `1..46` (Chunks 1, 2, 3 sequentially) | Repository uses TypeScript strict ESM + Node 24 LTS + SQLite WAL + WASM; no specialized data-warehouse agent applies. Each chunk is self-contained and verified before advancing. |

**Agent Discovery:**
- Scanned: `.agents/rules/**/*.md` (none local; global AgentSpec workflow routing uses `build-agent` / `sdd-chunk-builder`).

---

## Code Patterns

### Pattern 1: Pure `ctx://` URI Parser (`src/domain/ctx-uri.ts`)

```ts
// Zero node:fs, node:path, or ProcessError imports — pure domain validation.
export type CtxUriTarget =
  | { readonly kind: 'file' }
  | { readonly kind: 'symbol'; readonly symbol: string }
  | { readonly kind: 'line_range'; readonly lineStart: number; readonly lineEnd: number };

export interface ParsedCtxUri {
  readonly raw: string;
  readonly path: string; // normalized POSIX relative path, never starts with '/', never contains '..'
  readonly target: CtxUriTarget;
}

export class CtxUriSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CtxUriSyntaxError';
  }
}

const LINE_RANGE_RE = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/;
const SYMBOL_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:(?:\.|::)[A-Za-z_][A-Za-z0-9_]*)*$/;
const WIN_DRIVE_RE = /^[A-Za-z]:/;

export function parseCtxUri(raw: string): ParsedCtxUri {
  if (!raw.startsWith('ctx://') || raw.includes('\0') || raw.includes('?') || raw.includes('@')) {
    throw new CtxUriSyntaxError(`URI ctx:// inválida: "${raw}"`);
  }
  const rest = raw.slice('ctx://'.length);
  const hashIdx = rest.indexOf('#');
  const rawPath = hashIdx === -1 ? rest : rest.slice(0, hashIdx);
  const rawFrag = hashIdx === -1 ? undefined : rest.slice(hashIdx + 1);

  if (
    rawPath.length === 0 ||
    rawPath.startsWith('/') ||
    rawPath.includes('\\') ||
    WIN_DRIVE_RE.test(rawPath)
  ) {
    throw new CtxUriSyntaxError(`Caminho inválido em URI ctx://: "${raw}"`);
  }

  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new CtxUriSyntaxError(`Segmento de caminho proibido em URI ctx://: "${raw}"`);
    }
  }
  const normalizedPath = segments.join('/');

  if (rawFrag === undefined) {
    return { raw, path: normalizedPath, target: { kind: 'file' } };
  }
  if (rawFrag.length === 0) {
    throw new CtxUriSyntaxError(`Fragmento vazio em URI ctx://: "${raw}"`);
  }
  const lineMatch = LINE_RANGE_RE.exec(rawFrag);
  if (lineMatch && lineMatch[1]) {
    const lineStart = Number.parseInt(lineMatch[1], 10);
    const lineEnd = lineMatch[2] ? Number.parseInt(lineMatch[2], 10) : lineStart;
    if (lineEnd < lineStart) {
      throw new CtxUriSyntaxError(`Intervalo de linhas invertido em URI ctx://: "${raw}"`);
    }
    return { raw, path: normalizedPath, target: { kind: 'line_range', lineStart, lineEnd } };
  }
  if (/^L/i.test(rawFrag) && /^L[^A-Za-z_]?/.test(rawFrag) && !SYMBOL_RE.test(rawFrag)) {
    throw new CtxUriSyntaxError(`Intervalo de linhas inválido em URI ctx://: "${raw}"`);
  }
  if (!SYMBOL_RE.test(rawFrag)) {
    throw new CtxUriSyntaxError(`Símbolo inválido em URI ctx://: "${raw}"`);
  }
  return { raw, path: normalizedPath, target: { kind: 'symbol', symbol: rawFrag } };
}
```

### Pattern 2: Lazy `web-tree-sitter@0.27.3` Loader with Explicit Cleanup & Fallback (`src/adapters/ctx/treesitter-wasm.ts`)

```ts
// Never imported at top-level; loaded on demand ONLY for Tier-1 AST files.
type WebTreeSitterModule = typeof import('web-tree-sitter');

let wasmModulePromise: Promise<WebTreeSitterModule> | undefined;
let wasmLoaded = false;
const languageCache = new Map<string, Awaited<ReturnType<WebTreeSitterModule['Language']['load']>>>();

export function isWasmRuntimeLoaded(): boolean {
  return wasmLoaded;
}

async function loadWebTreeSitter(timeoutMs: number): Promise<WebTreeSitterModule> {
  if (!wasmModulePromise) {
    wasmModulePromise = (async () => {
      const mod = await import('web-tree-sitter');
      await mod.Parser.init();
      wasmLoaded = true;
      return mod;
    })().catch((err: unknown) => {
      wasmModulePromise = undefined;
      throw err;
    });
  }
  return withTimeout(wasmModulePromise, timeoutMs, 'wasm_parse_timeout');
}

// AST node types verified empirically against tree-sitter-wasm@2.0.5 (ABI 15):
// - TypeScript / TSX / JS: function_declaration, class_declaration, method_definition,
//   interface_declaration, type_alias_declaration, enum_declaration, lexical_declaration (arrow/fn)
// - Python: function_definition, class_definition (qualified ClassName.method_name)
// - Rust: function_item, struct_item, enum_item, trait_item, impl_item (Type::method / Type.method), mod_item
// - SQL: statement > create_table|create_view|create_function|create_procedure (object_reference),
//   statement > cte (identifier)
// Every Tree and Parser instance MUST call .delete() inside finally { ... }!
```

### Pattern 3: Pure Git Revision Comparator for `src/domain/reconciliation.ts`

```ts
export interface GitRevisionAncestry {
  /** Pure predicate pre-resolved by adapter (e.g., `git merge-base --is-ancestor`). */
  readonly isAncestor?: ((ancestorSha: string, descendantSha: string) => boolean) | undefined;
  /** Revision observed directly from live working tree during the current turn. */
  readonly observedFreshRevision?: string | undefined;
}

// Recognizes:
//   git:<40-hex>
//   git:<40-hex>+dirty:<12-hex>
//   fs:<12-hex>
// Rules:
// 1. a === b -> 0
// 2. Same HEAD sha: clean < dirty; dirty_1 vs dirty_2 uses observedFreshRevision or returns null (conflict)
// 3. Different HEAD shas: isAncestor(a.sha, b.sha) -> -1; isAncestor(b.sha, a.sha) -> 1; else null
// 4. fs:<d1> vs fs:<d2>: observedFreshRevision breaks tie; else null
// 5. Fallback to compareSourceRevisions(a, b) for non-git revisions (v1, semver, ISO).
```

### Pattern 4: Additive Contract `contracts/aether.ctx-read-result.v1.schema.json` (Draft `2020-12`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://olimpo.aether/contracts/aether.ctx-read-result.v1.schema.json",
  "title": "aether.CtxReadResult/v1",
  "description": "Resultado determinístico (D3) de leitura estrutural ou AST via handle ctx:// com isolamento de AST fora de L0-L3.",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schema", "status", "uri", "path", "symbol", "language",
    "extraction_mode", "fallback_reason", "source_revision", "git_dirty",
    "content_digest", "line_start", "line_end", "byte_start", "byte_end",
    "estimated_tokens", "truncated", "untrusted_data",
    "ast_excluded_from_context", "chunk", "content"
  ],
  "properties": {
    "schema": { "const": "aether.CtxReadResult/v1" },
    "status": { "const": "ok" },
    "uri": { "type": "string", "minLength": 7, "pattern": "^ctx://" },
    "path": { "type": "string", "minLength": 1 },
    "symbol": { "type": ["string", "null"] },
    "language": {
      "type": "string",
      "enum": ["typescript", "tsx", "javascript", "python", "sql", "rust", "markdown", "json", "yaml", "log", "text"]
    },
    "extraction_mode": {
      "type": "string",
      "enum": ["treesitter_wasm", "structural_fallback", "line_range"]
    },
    "fallback_reason": { "type": ["string", "null"] },
    "source_revision": { "type": "string", "minLength": 1 },
    "git_dirty": { "type": "boolean" },
    "content_digest": { "type": "string", "pattern": "^sha256:[0-9a-f]{64}$" },
    "line_start": { "type": "integer", "minimum": 1 },
    "line_end": { "type": "integer", "minimum": 1 },
    "byte_start": { "type": "integer", "minimum": 0 },
    "byte_end": { "type": "integer", "minimum": 0 },
    "estimated_tokens": { "type": "integer", "minimum": 0 },
    "truncated": { "type": "boolean" },
    "untrusted_data": { "const": true },
    "ast_excluded_from_context": { "const": true },
    "chunk": { "$ref": "https://olimpo.aether/contracts/aether.chunk-descriptor.v1.schema.json" },
    "content": { "type": "string" }
  }
}
```

### Pattern 5: Ancestral Symlink Check (`src/contracts/path-safety.ts` — `BL-R2-06` & `BL-R4-09`)

```ts
// Walks every existing ancestor from target's parent up to filesystem root BEFORE mkdirSync.
export function assertNoSymlinkAncestors(targetPath: string, label: string, exitCode: ProcessExitCode = EXIT_CODES.INVALID_SCHEMA_OR_ARGS): void {
  let cursor = resolve(targetPath);
  const visited = new Set<string>();
  while (!visited.has(cursor)) {
    visited.add(cursor);
    if (existsSync(cursor)) {
      const stat = lstatSync(cursor);
      if (stat.isSymbolicLink()) {
        throw new ProcessError(exitCode, exitCode === 2 ? 'INVALID_SCHEMA_OR_ARGS' : 'OPERATIONAL_FAILURE',
          `Ancestral symlink/junction proibido para ${label}: ${cursor}`);
      }
      if (!stat.isDirectory() && cursor !== resolve(targetPath)) {
        throw new ProcessError(exitCode, exitCode === 2 ? 'INVALID_SCHEMA_OR_ARGS' : 'OPERATIONAL_FAILURE',
          `Ancestral inválido (não diretório) para ${label}: ${cursor}`);
      }
    }
    const parent = dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }
}
```

---

## Data Flow

### Flow A — `aether ctx read <uri> --json`

```text
1. CLI parses argv strictly (strict: true, lazy dynamic import of commands/ctx.ts)
   │
   ▼
2. parseCtxUri(uri) (pure domain) + flag validation (--timeout-ms 1..60000, --max-tokens 16..200000)
   │  [invalid syntax/flags -> exit 2, stdout === '', redacted JSON on stderr — ZERO I/O, ZERO WASM]
   ▼
3. resolveContainedCtxPath(rootDir, parsed.path)
   │  - assertNotUncPath(rootDir), assertNoSymlinkAncestors, lstatSync (reject symlink/junction), realpathSync containment
   │  - missing file -> DomainDecisionError exit 3 ({ status: "blocked", reason: "file_not_found" })
   ▼
4. resolveGitFreshness(rootDir, relPath, rawBytes, timeoutMs)
   │  - git rev-parse HEAD + git status --porcelain (shell: false, timeoutMs)
   │  - emits git:<sha>, git:<sha>+dirty:<sha12>, or fs:<sha12>
   │  - if --expected-git-rev mismatched -> DomainDecisionError exit 3 ({ status: "blocked", reason: "stale_git_revision" })
   ▼
5. Extraction Router:
   │  a) target.kind === 'line_range'  ──► direct UTF-8 line slice (ZERO WASM!) -> extraction_mode: "line_range"
   │  b) non-Tier-1 extension          ──► structural-chunker.ts (ZERO WASM!)   -> extraction_mode: "structural_fallback", fallback_reason: "non_ast_language"
   │  c) Tier-1 (.ts/.tsx/.js/.py/.sql/.rs):
   │       lazy await import('web-tree-sitter') + Language.load(dist/grammars/...) within timeoutMs
   │       ├── success -> extract exact symbol/file span; tree.delete() + parser.delete() -> extraction_mode: "treesitter_wasm"
   │       ├── symbol missing -> DomainDecisionError exit 3 ({ status: "blocked", reason: "symbol_not_found" })
   │       └── missing .wasm / timeout / runtime err -> fallback to structural-chunker.ts with explicit fallback_reason
   ▼
6. Application (`ctx-read.ts`):
   │  - enforce --max-tokens via CalibratedLexicalTokenCounter (sets truncated: true & recomputes line_end/byte_end/sha256)
   │  - construct ChunkDescriptor/v1 + CtxReadResult/v1 (untrusted_data: true, ast_excluded_from_context: true)
   │  - validate against Ajv2020 strict schema aether.CtxReadResult/v1
   ▼
7. Emit 1 compact JSON line to stdout, stderr === '', exit 0.
```

### Flow B — `aether mcp serve --read-only` (`stdio` JSON-RPC 2.0)

```text
1. Require --read-only (absent -> exit 2 immediately before reading stdin)
   │
   ▼
2. Freeze startup config: { rootDir, dbPath, blobDir, scope(workspace,project,role), maxTokensCap, timeoutMsCap }
   │
   ▼
3. Line-buffered stdin reader (max 1 MiB / line; zero TCP/HTTP/IPC sockets):
   │  ├── initialize                -> negotiate protocolVersion (2024-11-05 | 2025-03-26 | 2025-06-18), capabilities.tools
   │  ├── notifications/initialized -> no response frame (notification)
   │  ├── ping                      -> result: {}
   │  ├── tools/list                -> exactly 2 tools: [ctx_read, output_restore] with readOnlyHint: true
   │  └── tools/call:
   │        ├── ctx_read        -> clamp max_tokens/timeout_ms to startup caps -> readCtxUri(bound rootDir) -> CallToolResult
   │        ├── output_restore  -> bound scope (cannot override workspace/project/role) -> restoreOutputByUri | searchArtifacts -> CallToolResult
   │        └── unknown tool    -> JSON-RPC error -32602 (redacted; zero FS/SQLite touch)
   ▼
4. On stdin EOF -> drain pending call, close SQLite handles, exit 0.
```

---

## Integration Points

| External System | Integration Type | Authentication |
|-----------------|-----------------|----------------|
| `web-tree-sitter@0.27.3` + 6 MIT `.wasm` (`dist/grammars/`) | Local in-process WebAssembly (`await import('web-tree-sitter')`, lazy) | None (offline, 100% local D3) |
| `ripgrep` (`rg` in `PATH`, optional) | Local subprocess (`child_process.spawn`, `shell: false`, `--json --no-follow`, `timeoutMs`) + pure-Node fallback | None (offline) |
| `git` (`git` in `PATH`, optional) | Local subprocess (`child_process.execFileSync`/`spawn`, `shell: false`, `timeoutMs`) + `fs:<sha12>` fallback | None (offline) |
| MCP Client / Harness (`R5`) | Opt-in ephemeral JSON-RPC 2.0 over `stdin`/`stdout` (`aether mcp serve --read-only`) | Startup-bound local scope `(workspace_id, project_id, role)` & `--root` |

---

## Testing Strategy & `AT-301..AT-320` Traceability Matrix

| AT ID | Scenario | Target Test File(s) | Chunk | Verification Method |
| :---: | :--- | :--- | :---: | :--- |
| **AT-301** | AST `web-tree-sitter` nos 4 idiomas Tier-1 (TS/JS, Python, SQL, Rust) | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` on `tests/fixtures/ctx-repo/` verifying `extraction_mode: "treesitter_wasm"`, exact lines/bytes, `ChunkDescriptor/v1` |
| **AT-302** | Fallback estrutural puro `D3` (MD, JSON, YAML, log) sem carregar WASM | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` asserting `extraction_mode: "structural_fallback"`, `fallback_reason: "non_ast_language"`, `isWasmRuntimeLoaded() === false` (in isolated worker/order) |
| **AT-303** | Negativo: gramática WASM ausente ou timeout de parse → fallback estrutural | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` with nonexistent `grammarsDir` & simulated slow parser exceeding `timeoutMs: 50` |
| **AT-304** | Busca lexical `rg` com contenção e determinismo | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` with fake/real `rg` binary + external symlink verifying `compareCodeUnits` order & zero symlink leak |
| **AT-305** | Negativo: `rg` ausente ou timeout → fallback Node puro idêntico | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` with `rgBinary: '__nonexistent_rg__'` & simulated hanging `rg` exceeding `timeoutMs` asserting identical sorted `LexicalSearchHit[]` |
| **AT-306** | Invariante: índices AST fora de `L0–L3` + `L0` inviolável | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` admitting `ctx://` slice into `L3` (OK, `untrusted_data: true`, zero AST nodes persisted) and `L0` (blocked by `enforceLayerTrust`) |
| **AT-307** | 3 formas de handle `ctx://` (`path`, `#symbol`, `#Lstart-Lend`/`#Lline`) & `--max-tokens` | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` on 120-line TS file with `maxTokens: 120` asserting `truncated: true`, exact SHA-256 & byte/line provenance |
| **AT-308** | Frescor Git (clean/dirty/non-Git) & integração `reconciliation.ts` + CAS SQLite | `tests/unit/ctx-treesitter.test.ts` | 1 | `vitest` with real temp `git init` repo (`C1 → dirty → C2 → deleted`) + non-Git dir verifying `reconcile_newer_revision`, dependent invalidation, and `invalidate_revoked` |
| **AT-309** | Negativo: `--expected-git-rev` divergente → exit `3` (`stale_git_revision`) | `tests/negative/ctx-security-and-freshness.test.ts` | 1 | `vitest` asserting exit `3`, `stderr === ''`, `status: "blocked"`, `reason: "stale_git_revision"` |
| **AT-310** | Negativo: `ctx://` quebrado / flags inválidas (exit `2`), arquivo/símbolo ausente (exit `3`) | `tests/negative/ctx-security-and-freshness.test.ts` | 1 | `vitest` asserting exit `2` (`stdout === ''`, redacted `stderr`) and exit `3` (`file_not_found`/`symbol_not_found`, `stderr === ''`) |
| **AT-311** | Negativo Segurança: path traversal, UNC, symlink/junction & `BL-R41-01` | `tests/negative/ctx-security-and-freshness.test.ts` | 1 & 3 | `vitest` testing `ctx read`, `window inspect --profile \\server\share\p.json`, and `contracts validate \\server\share\a.json` → exit `2` |
| **AT-312** | CLI `aether ctx read` — Schema `2020-12`, Cold Start `< 500ms` & `stderr === ''` | `tests/integration/ctx-cli-and-mcp.test.ts`, `scripts/run-gate.mjs` | 2 | Ajv `2020-12` validation against `aether.CtxReadResult/v1` + `run-gate.mjs` subprocess `< 500ms` SLA |
| **AT-313** | Empacotamento limpo `npm pack` (`scripts/verify-pack.mjs`) | `scripts/verify-pack.mjs` | 2 | Clean `--omit=dev` isolated install verifying `14` contracts, 6 `.wasm`, `0` `.node`, `0` `tests/fixtures/`, `0` BPE in `dist/`, `ctx read` + `mcp serve --read-only` |
| **AT-314** | MCP Read-Only *Opt-In* (`stdio` JSON-RPC 2.0) | `tests/integration/ctx-cli-and-mcp.test.ts` | 2 | Real subprocess piped `stdin`/`stdout` exercising `initialize`, `notifications/initialized`, `ping`, `tools/list` (2 tools), `tools/call(ctx_read)`, `tools/call(output_restore)`, EOF → exit `0`; omitting `--read-only` → exit `2` |
| **AT-315** | Negativo MCP: isolamento de escopo, escrita bloqueada e redaction | `tests/integration/ctx-cli-and-mcp.test.ts` | 2 | Subprocess MCP asserting cross-project `proj-b` blocked, `../escape` blocked, unknown `ctx_write` → `-32602`, `client_secret=` → `[REDACTED]` |
| **AT-316** | Invariante: Independência AIMD & `cache_read`/`cache_write === "UNKNOWN"` | `tests/integration/ctx-cli-and-mcp.test.ts` | 2 | `admitContext` + `maintainWindow` + `runBenchmark` with zero MCP process asserting AIMD enforcement & `"UNKNOWN"` |
| **AT-317** | Fechamento Backlog R2 (`BL-R2-06, 11..15`) | `tests/unit/r3-backlog-closure.test.ts` | 3 | `output gc --dry-run` & real sweep preserving active blobs, `maxBytes` reject, ancestral symlink in `FixtureCandidatesProvider`, `0` `ProcessError` in `src/ports/`, no `AtomicBlobStore` in `--query`, shared regexes |
| **AT-318** | Fechamento Backlog R4 Segurança & Durabilidade (`BL-R4-05, 06, 08, 09, 10, 14`) | `tests/unit/r3-backlog-closure.test.ts`, `tests/negative/r4-mandatory-negatives.test.ts` | 3 | Atomic `--output`, `isExactScopeEqual` in `window inspect\|maintain`, rev `5→6` & E2E `stderr` redaction, ancestral symlink before `mkdirSync`, `client_secret=`/`db_password=` redaction, streaming batched `seedSeenTelemetryEvents` |
| **AT-319** | Fechamento Backlog R4 Arquitetura & Observabilidade (`BL-R4-03, 04, 07, 11, 13`) | `tests/unit/r3-backlog-closure.test.ts` | 3 | Required `getStats()`, `0` `node:fs`/`node:path` in `benchmark.ts`, consolidated helpers + cast removed in `restore.ts`, `verify-linux` deduplicated, `admit.ts` cross-scope exit `6`, `--now T1` replay `telemetry_events_emitted: 0` |
| **AT-320** | Gates Invariantes Globais (`R0/R4.1` frozen, Hexagonal, V9, Node 24) | `tests/unit/r3-backlog-closure.test.ts`, `npm run verify`, `npm run verify:pack` | 3 | Static audit + `git diff` proving `0/13` frozen schemas touched, `0` `../adapters/`/`node:sqlite` in `application`/`domain`, Gate V9 `PASS`, `0` `stmt.close()`/`O_NOFOLLOW`/`localeCompare` |

---

## Error Handling

| Error Type | Exit Code / Protocol Mapping | Handling Strategy | Retry? |
|------------|------------------------------|-------------------|--------|
| Malformed `ctx://`, bad flags (`--timeout-ms`, `--max-tokens`), traversal (`..`), UNC, symlink/junction, missing `--read-only` | CLI exit `2` (`INVALID_SCHEMA_OR_ARGS`), `stdout === ''`, redacted JSON on `stderr` | Reject immediately before FS/Git/WASM I/O | No |
| `--expected-git-rev` mismatch (`stale_git_revision`), missing file (`file_not_found`), missing symbol (`symbol_not_found`) | CLI exit `3` (`BLOCKED_REQUIRED_CONTEXT`), structured decision JSON on `stdout`, `stderr === ''` | Domain decision; never serve stale/fabricated content | No |
| Missing `.wasm` grammar, WASM parse timeout, WASM init error | CLI exit `0` (`extraction_mode: "structural_fallback"`) | Graceful D3 degradation to `structural-chunker.ts` with explicit `fallback_reason` | No |
| `rg` binary missing (`ENOENT`) or timeout | Transparent fallback (`searchLexical` returns `LexicalSearchHit[]`) | Kill timed-out `rg` child; execute pure-Node scanner with remaining/bounded budget | No |
| Unexpected FS I/O error, file exceeding `2 MiB` safety cap | CLI exit `6` (`OPERATIONAL_FAILURE`), redacted JSON on `stderr` | Fail safely without partial/corrupt output | No |
| MCP unknown tool (`ctx_write`) / invalid JSON-RPC | JSON-RPC error `-32602` / `-32600` / `-32700` (redacted) | Protocol-level error, zero side effects | No |
| MCP tool execution error (traversal, cross-project artifact, stale git rev) | MCP `CallToolResult { isError: true, content: [{ type: 'text', text: redactedJson }] }` | Tool-level error per MCP `2025-06-18` spec, zero cross-scope leakage | No |
| Windows NTFS transient `EPERM`/`EBUSY` on atomic rename (`--output` / BlobStore) or `.rollback.lock` `EEXIST` | Bounded retry (`[15, 30, 60, 120, 240]` ms) then exit `6` | `Atomics.wait` bounded backoff + temp/lock cleanup in `finally` | Yes (bounded `5x`) |

---

## Configuration

| Config Key / CLI Flag | Type | Default | Description |
|-----------------------|------|---------|-------------|
| `--root <dir>` | string | `process.cwd()` | Repository root boundary for `ctx read` and `mcp serve --read-only` (UNC & symlink validated) |
| `--timeout-ms <ms>` | integer | `2000` | Hard timeout (`1..60000`) for `web-tree-sitter`, `rg`, and `git` subprocesses |
| `--max-tokens <n>` | integer | `4096` | Upper bound (`16..200000`) on returned `ctx://` slice tokens (`CalibratedLexicalTokenCounter`) |
| `--expected-git-rev <rev>` | string | `undefined` | Optional Git SHA (`>=7` hex), `git:<sha>`, or exact `source_revision` freshness assertion |
| `--read-only` | boolean | *(required)* | Mandatory opt-in guard for `aether mcp serve --read-only` (exit `2` if omitted) |
| `--dry-run` | boolean | `false` | For `aether output gc`: reports orphan `.blob` / `.tmp` candidates without deleting |
| `--max-temp-age-ms <ms>` | integer | `60000` | Minimum age in ms for orphan `.tmp` cleanup in `aether output gc` |
| `AtomicBlobStoreOptions.maxBytes` | integer | `10485760` (`10 MiB`) | Programmatic per-blob payload cap (`BL-R2-12`) |
| `MAX_CTX_FILE_BYTES` | integer | `2097152` (`2 MiB`) | Maximum single source file size read by `ctx_treesitter` |
| `MAX_MCP_LINE_BYTES` | integer | `1048576` (`1 MiB`) | Maximum JSON-RPC `stdio` line size accepted by `McpReadOnlyServer` |
| `MAX_TELEMETRY_SEED_BYTES` | integer | `20971520` (`20 MiB`) | Streaming seed cap for `seedSeenTelemetryEvents` (`BL-R4-14`) |

---

## Security Considerations

- **Zero Shell Execution:** All `rg` and `git` invocations strictly pass `shell: false` and argument arrays (`execFile`/`spawn`) — zero command injection surface.
- **Defense-in-Depth Path Containment:** Every path in `ctx read`, `ripgrep-search`, `output gc`, `FixtureCandidatesProvider`, `assertSafeOutputPath`, `TelemetryNdjsonSink`, `window --profile`, and `contracts validate` enforces `assertNotUncPath`, `assertNoSymlinkAncestors`, `lstatSync` (no symlinks/junctions), and `realpathSync` root containment.
- **Untrusted Data & AST Isolation:** Every `ctx://` slice carries `untrusted_data: true` and `ast_excluded_from_context: true`; `enforceLayerTrust` blocks `L0` admission; ephemeral WASM AST trees are deleted before returning.
- **MCP Scope Pinning & Read-Only Enforcement:** `aether mcp serve --read-only` binds `(rootDir, dbPath, blobDir, workspace_id, project_id, role, maxTokensCap, timeoutMsCap)` at startup; callers cannot escalate scope, switch projects, override root, or invoke mutations.
- **Expanded Secret Redaction (`BL-R4-10`):** `redactMessage` redacts prefixed keys (`client_secret=`, `db_password=`, `aws_secret_access_key=`, `service_api_key=`, `oauth_access_token=`, `private_key=`) across CLI `stderr`, MCP errors, checkpoints, and telemetry NDJSON without corrupting Aether token metrics (`active_tokens`, `max_tokens`, `token_count`).

---

## Observability

| Aspect | Implementation |
|--------|----------------|
| Structured Output | `stdout` emits strictly 1 JSON document (`aether.CtxReadResult/v1`, `aether.OutputGcResult/v1`, or JSON-RPC 2.0 frames in MCP mode) with `stderr === ''` on exit `0` |
| Metrics (`D3`) | `cache_read` and `cache_write` remain `"UNKNOWN"`; `report.telemetry_events_emitted` accurately reflects `res.written === true` (`BL-R4-13`) |
| Retention & Soft Ceiling Policy (`BL-R4-11`) | Documented in `RUNBOOK_R3_CTX_DATA_PLANE.md`: `benchmark run` soft operational ceiling (`< 1500ms` local CI envelope), `telemetry_events_seen` periodic pruning/rotation guidance, and `aether output gc` schedule |

---

## Revision History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | `2026-12-23` | `design-agent` | Initial Phase 2 technical design for `R3-CTX-DATA-PLANE`: verified `web-tree-sitter@0.27.3` + 6 ABI-15 MIT grammars (`tree-sitter-wasm@2.0.5`, `1.43 MB` gz) via Context7 MCP + Node `v24.19.0` probes, zero-dep MCP read-only `stdio` design, `ADR-009`, `46` manifest entries across `3` chunks, `18/18` backlog items mapped to exact files/lines, and `AT-301..AT-320` traceability matrix. |

---

## Next Step

**Ready for:** `/build .agents/sdd/features/DESIGN_R3_CTX_DATA_PLANE.md` (executing Chunks 1 → 2 → 3 sequentially via `sdd-chunk-builder`).
