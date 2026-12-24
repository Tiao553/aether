# BUILD REPORT: R3 CTX Data Plane (`R3-CTX-DATA-PLANE`)

> Implementation report for `R3-CTX-DATA-PLANE` (`AE-03`, `100% D3`) on `@olimpo/aether`.

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R3-CTX-DATA-PLANE` |
| **Date** | `2026-12-23` |
| **Author** | `build-agent` (`sdd-chunk-builder`) |
| **DEFINE** | [DEFINE_R3_CTX_DATA_PLANE.md](./DEFINE_R3_CTX_DATA_PLANE.md) |
| **DESIGN** | [DESIGN_R3_CTX_DATA_PLANE.md](./DESIGN_R3_CTX_DATA_PLANE.md) |
| **ADR** | [ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md](../../../design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) |
| **Status** | `✅ Shipped` (Chunks 1–3 ✅ Passed, Pass 1 Remediation `P3-1`+`P3-2` ✅ Passed) |

---

## Summary

| Metric | Value |
|--------|-------|
| **Tasks Completed** | `46/46` (Chunks 1–3 complete: `#1..#46`, `18/18` residual backlog items closed) |
| **Files Created (Chunk 1)** | `19` (`1` build script, `1` contract guard, `1` domain parser, `5` CTX adapters, `9` fixture repo files, `2` test suites) |
| **Files Modified (Chunk 1)** | `3` (`package.json`, `src/domain/reconciliation.ts`, `src/ports/code-provider.ts`) |
| **Files Created (Chunk 2)** | `8` (`contracts/aether.ctx-read-result.v1.schema.json`, `src/application/ctx-read.ts`, `src/cli/commands/ctx.ts`, `src/adapters/mcp/mcp-readonly-server.ts`, `src/cli/commands/mcp.ts`, `tests/conformance/r3-schemas.test.ts`, `tests/integration/ctx-cli.test.ts`, `tests/integration/mcp-readonly.test.ts`) |
| **Files Modified (Chunk 2)** | `13` (`manifest.yaml`, `src/contracts/registry.ts`, `src/cli/index.ts`, `src/cli/commands/describe.ts`, `src/cli/commands/help.ts`, `src/adapters/ctx/git-freshness.ts`, `src/adapters/ctx/ctx-provider.ts`, `scripts/run-gate.mjs`, `scripts/verify-pack.mjs`, `tests/conformance/schemas.test.ts`, `tests/unit/cli.test.ts`, `tests/integration/session-continuity.test.ts`, `tests/unit/r41-gap03-calibration.test.ts`) |
| **Chunk 3 Deliverables** | `src/contracts/sanitizers.ts`, `src/application/output-gc.ts`, `tests/unit/r3-backlog-closure.test.ts`, `RUNBOOK_R3_CTX_DATA_PLANE.md` + surgical edits closing `18/18` backlog items (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`) |
| **Tests Passing** | `36/36` suites, `150/150` tests (`AT-301..AT-320` + `BL-R4-08` + `DEL-R3-01` dangling symlink/junction & `SPEC-01`/`DEL-R3-06` negatives) |
| **Contracts Registered** | `14` (`9` frozen R0 + `4` R4.1 untouched + `1` additive R3 `aether.CtxReadResult/v1`) |
| **WASM Grammars Packaged** | `6/6` ABI-15 MIT `.wasm` + `LICENSE.tree-sitter-wasm` in `dist/grammars/` (`0` `.node`, `0` BPE/`tree-sitter-wasm` imports in `dist/`) |

---

## Chunk Execution Log

| Chunk | Name | Files | Status | Error Log (if failed) |
|-------|------|-------|--------|-----------------------|
| 1 | `CodeProvider` Adapter `ctx_treesitter` + `ripgrep`/Node Fallback + Git Freshness + Fixture Repo | `1..14` | ✅ Passed | - |
| 2 | CLI `aether ctx read` + `aether.CtxReadResult/v1` + Opt-In Read-Only MCP `stdio` Server | `15..27` | ✅ Passed | - |
| 3 | Closure of All `18` Residual Backlog Items (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`) + Runbook | `28..46` | ✅ Passed | - |

**Legend:** ✅ Passed | 🔄 In Progress | ⏳ Pending | ❌ Failed

---

## Task Execution with Agent Attribution (Chunk 1: `#1..#14`)

| # | Task | Agent | Status | Notes |
|---|------|-------|--------|-------|
| 1 | `package.json`: add `web-tree-sitter@^0.27.3` (`dependencies`), `tree-sitter-wasm@^2.0.5` (`devDependencies`), `copy:grammars`, `verify:r3`, update `build` | `@build-agent` | ✅ Complete | Zero `node-gyp`, zero BPE runtime deps |
| 2 | `scripts/copy-wasm-grammars.mjs`: copy 6 ABI-15 MIT `.wasm` + `LICENSE.tree-sitter-wasm` to `dist/grammars/` | `@build-agent` | ✅ Complete | `18,241,337` bytes raw across 6 grammars |
| 3 | `src/contracts/path-safety.ts`: shared `assertNotUncPath`, `assertNoSymlinkAncestors`, `isWithinRealRoot`, `assertContainedRealPath` | `@build-agent` | ✅ Complete | Zero `O_NOFOLLOW` assumptions; Windows NTFS + Linux |
| 4 | `src/domain/ctx-uri.ts`: pure `parseCtxUri` (`file`, `#symbol`, `#Lstart-Lend`, `#Lline`) | `@build-agent` | ✅ Complete | Zero Node I/O imports |
| 5 | `src/domain/reconciliation.ts`: optional `compareRevisions` + pure `parseCtxGitRevision`, `compareCtxGitRevisions`, `createCtxGitRevisionComparator` | `@build-agent` | ✅ Complete | 100% pure D3, backward compatible |
| 6 | `src/ports/code-provider.ts`: additive optional fields preserving frozen R4.1 signature | `@build-agent` | ✅ Complete | Zero `ProcessError` imports |
| 7 | `src/adapters/ctx/uri-parser.ts`: strict URI + root containment + segment-by-segment `lstatSync` + `realpathSync` | `@build-agent` | ✅ Complete | Exit `2` on traversal/UNC/symlink, exit `3` on `file_not_found`, exit `6` on `> 2 MiB` |
| 8 | `src/adapters/ctx/git-freshness.ts`: `git rev-parse HEAD`, `git status --porcelain`, `git merge-base --is-ancestor`, `fs:<sha12>`, `--expected-git-rev` | `@build-agent` | ✅ Complete | Strict `shell: false` + timeout |
| 9 | `src/adapters/ctx/ripgrep-search.ts`: `rg --json --no-follow --fixed-strings` (`shell: false`, injectable `rgBin`/`rgArgsPrefix`) + deterministic pure-Node fallback | `@build-agent` | ✅ Complete | `compareCodeUnits` ordering, strict symlink/root filtering |
| 10 | `src/adapters/ctx/treesitter-wasm.ts`: lazy `await import('web-tree-sitter')`, 6 ABI-15 grammars from `dist/grammars/`, `tree.delete()`/`parser.delete()` in `finally`, timeout & structural fallback | `@build-agent` | ✅ Complete | Verified UTF-16→UTF-8 byte offset conversion on multibyte chars |
| 11 | `src/adapters/ctx/ctx-provider.ts`: `CtxTreesitterCodeProvider` implementing `CodeProvider` (`providerId: 'ctx_treesitter'`) | `@build-agent` | ✅ Complete | Zero AST objects cross adapter boundary; `untrusted_data: true` |
| 12 | `tests/fixtures/ctx-repo/`: 9 deterministic multi-language fixture files (TS, JS, Python, SQL, Rust, MD, JSON, YAML, log) | `@build-agent` | ✅ Complete | `< 50 KB`, LF UTF-8 |
| 13 | `tests/unit/ctx-treesitter.test.ts`: `AT-301..AT-308` | `@build-agent` | ✅ Complete | `7/7` tests pass |
| 14 | `tests/negative/ctx-security-and-freshness.test.ts`: `AT-309..AT-311` | `@build-agent` | ✅ Complete | `3/3` tests pass |

### Chunk 2 (`#15..#27`)

| # | Task | Agent | Status | Notes |
|---|------|-------|--------|-------|
| 15 | `contracts/aether.ctx-read-result.v1.schema.json`: additive Draft `2020-12` (`additionalProperties: false`, `oneOf` nullable fields for Ajv strict, `$ref` to `ChunkDescriptor/v1`) | `@build-agent` | ✅ Complete | `0/13` R0/R4.1 schemas touched |
| 16 | `manifest.yaml`: register `aether.CtxReadResult/v1` (`14` total contracts), add `active_r3` (`ctx read`, `mcp serve --read-only`), remove `ctx read` from `planned` | `@build-agent` | ✅ Complete | `planned: []` |
| 17 | `src/contracts/registry.ts`: add optional `active_r3` to `AetherManifest.commands` | `@build-agent` | ✅ Complete | Backward compatible |
| 18 | `src/application/ctx-read.ts`: pure `readCtxUri()` using `CodeProvider`, `TokenCounter`, `ContractValidator` | `@build-agent` | ✅ Complete | `0` adapter/`node:sqlite` imports |
| 19 | `src/cli/commands/ctx.ts`: `runCtxRead` with lazy dynamic import of `ctx-provider.ts` and targeted 2-schema validator | `@build-agent` | ✅ Complete | Exit `0/2/3/6`, `stderr === ''` on exit `0` |
| 20 | `src/adapters/mcp/mcp-readonly-server.ts`: zero-dep JSON-RPC 2.0 `stdio` server (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`) | `@build-agent` | ✅ Complete | Strictly `ctx_read` & `output_restore`, `readOnlyHint: true`, `1 MiB` cap, startup-pinned scope/root, secret redaction |
| 21 | `src/cli/commands/mcp.ts`: `runMcpServe` requiring `--read-only`, `--workspace`, `--project` (exit `2` if missing) | `@build-agent` | ✅ Complete | Zero writes, zero network, clean EOF exit `0` |
| 22 | `src/cli/index.ts`: lazy dynamic wiring for `ctx read` and `mcp serve` | `@build-agent` | ✅ Complete | `0` top-level WASM/CTX/MCP imports |
| 23 | `src/cli/commands/describe.ts` & `src/cli/commands/help.ts`: `active_r3`, `ctx`/`ctx read`/`mcp`/`mcp serve` help topics, `14` contracts copy | `@build-agent` | ✅ Complete | All subcommand `--help` covered |
| 24 | `scripts/run-gate.mjs`: invoke `copy-wasm-grammars.mjs` after `tsc`, verify `doctor --strict-compile` (`contracts=14`), add `runR3Smokes()` (`ctx read` `< 500ms` + `mcp serve`) | `@build-agent` | ✅ Complete | `ctx read` `401ms < 500ms`, `mcp serve` `425ms` |
| 25 | `scripts/verify-pack.mjs`: verify `14` contracts, `6` `.wasm` + `LICENSE.tree-sitter-wasm`, `0` `.node`, `0` BPE/`tree-sitter-wasm` imports in `dist/`, real `ctx read` (4 AST langs + MD) & `mcp serve --read-only` in clean `--omit=dev` install | `@build-agent` | ✅ Complete | `13/13` CLI groups, `24` smokes OK |
| 26 | `tests/conformance/schemas.test.ts`, `tests/unit/cli.test.ts`, `tests/conformance/r3-schemas.test.ts`, `tests/integration/session-continuity.test.ts`: `13 → 14` contract assertions & `aether.CtxReadResult/v1` conformance | `@build-agent` | ✅ Complete | All `9` frozen R0 SHA-256 intact |
| 27 | `tests/integration/ctx-cli.test.ts` & `tests/integration/mcp-readonly.test.ts`: `AT-312`, `AT-314`, `AT-315`, `AT-316` | `@build-agent` | ✅ Complete | `6/6` integration tests pass |

---

### Chunk 3 (`#28..#46` — `18/18` Residual Backlog Items + Runbook)

| # | Backlog ID(s) | Status | Notes |
|---|---------------|--------|-------|
| 28–29 | `BL-R2-13`, `BL-R4-03`, `BL-R2-11`, `BL-R4-14` | ✅ Complete | Extracted `src/contracts/sanitizers.ts`; `0` `ProcessError` in `src/ports/`; `BlobStorePort.getStats()` required; optional GC & batch telemetry methods |
| 30–32 | `BL-R2-11`, `BL-R2-12`, `BL-R4-06`, `BL-R4-14` | ✅ Complete | `AtomicBlobStore` `maxBytes` (10 MiB default), `listBlobs`/`deleteBlob`; `SqliteStoreAdapter` `listReferencedBlobPaths`, `recordTelemetryEventsBatch`, `isExactScopeEqual`; `src/application/output-gc.ts` |
| 33–35 | `BL-R2-15`, `BL-R2-06`, `BL-R4-10` | ✅ Complete | Shared `PY_PASSED_RE`/`HEADER_META_RE` in `metadata-extractor.ts`; `FixtureCandidatesProvider` UNC + ancestral symlink + `realpathSync`; expanded `redactMessage` without `*tokens` false positives |
| 36–38 | `BL-R4-05`, `BL-R4-07`, `BL-R4-09` | ✅ Complete | Shared `installAjvFormats`, `writeFileAtomicSync`, `readRegularJsonFileSync`; ancestral symlink check before `mkdirSync`; cooperative `.rollback.lock` on Windows `truncateSync` |
| 39–42 | `BL-R4-04`, `BL-R4-06`, `BL-R4-11`, `BL-R4-13`, `BL-R4-14` | ✅ Complete | `isExactScopeEqual` in `window-control.ts`; cross-scope `admit.ts` exit `6`; `0` `node:fs`/`node:path` in `src/application/benchmark.ts` via `BenchmarkFixtureLoader`; `{ written }` telemetry counting; streaming batched `seedSeenTelemetryEvents` |
| 43 | `BL-R2-11`, `BL-R2-14`, `BL-R4-07`, `BL-R41-01` | ✅ Complete | Wired `aether output gc` in `src/cli/index.ts`, `help.ts`, `manifest.yaml`; lazy `AtomicBlobStore` only on URI branch; unified `engines`; UNC parity on `window --profile` & `contracts validate` |
| 44 | `BL-R4-11` | ✅ Complete | Deduplicated redundant `npm run verify:r4` from `.github/workflows/ci.yml` `verify-linux` |
| 45 | `BL-R2-13`, `BL-R4-03`, `BL-R4-04`, `BL-R4-08` | ✅ Complete | Updated sanitizer/mock/loader call sites; added rev `5 → 6` & E2E `runCli` secret redaction negatives in `tests/negative/r4-mandatory-negatives.test.ts` |
| 46 | `AT-317..AT-320`, `BL-R41-01`, Runbook | ✅ Complete | Created `tests/unit/r3-backlog-closure.test.ts` (`6/6` pass) & `.agents/sdd/reports/RUNBOOK_R3_CTX_DATA_PLANE.md` |

---

## Verification Results (Full Chunks 1–3)

### Type Check, Build, Full Gate & Clean Pack

```text
npm run verify      -> exit 0 (typecheck + tsc + copy-wasm-grammars + 36/36 vitest suites 150/150 tests + all CLI smokes)
  doctor --strict   -> OK (stderr='', node=v24.19.0, sqlite=3.53.3, contracts=14)
  ctx read --json   -> OK (stderr='', elapsed=268ms < 500ms, attempt=1/3)
  mcp serve         -> OK (stderr='', elapsed=294ms, tools=2)
  benchmark run     -> OK (stderr='', elapsed=352ms, revocation_blocked=true)
npm run verify:pack -> exit 0 (259 files, 14 schemas, 6 .wasm + LICENSE, 0 .node, 0 tests/fixtures, 13/13 CLI groups, 24 smokes, total=5015.3ms)
npm run changelog:check -> exit 0 (5 versão(ões) validada(s))
check-secrets.mjs   -> exit 0 (0 secrets across touched/new files)
git diff v0.4.1-r4.1 -- <13 prior schemas> -> EMPTY (exit 0, 0/13 mutated)
```

**Status:** ✅ Pass

### Static & Guardrail Audit

- `.node` binaries in `dist/`, tarball, and clean `--omit=dev` `node_modules`: `0`
- BPE (`gpt-tokenizer`/`js-tiktoken`) or `tree-sitter-wasm` references in `dist/`: `0`
- `ProcessError` imports in `src/ports/`: `0`
- `node:fs`/`node:path` imports in `src/application/benchmark.ts`: `0`
- Hexagonal violations (`../adapters/` or `node:sqlite` in `src/application/` or `src/domain/`): `0`
- Top-level WASM/CTX/MCP imports in `src/cli/index.ts`: `0`
- Frozen schema diffs in `contracts/` (`9` R0 + `4` R4.1): `0`
- Gate V9 / `stmt.close()` / unguarded `O_NOFOLLOW` / `.localeCompare(` / `TODO`/`FIXME` / CRLF: `0`

**Status:** ✅ Pass

### Tests

```text
npx vitest run -> Test Files 36 passed (36) | Tests 150 passed (150) | Exit 0
```

---

## Acceptance Test Verification (Full Scope: `AT-301..AT-320`)

| ID | Scenario | Status | Evidence |
|----|----------|--------|----------|
| `AT-301` | AST `web-tree-sitter` in TS/JS, Python, SQL, Rust | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`13` symbol extractions + `listChunks`, Ajv `ChunkDescriptor/v1`) |
| `AT-302` | Pure D3 structural fallback (MD/JSON/YAML/log) + `#Lstart-Lend` zero WASM | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`isWasmRuntimeLoaded() === false`) |
| `AT-303` | Negative: missing WASM grammar & parse timeout fallback | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`wasm_grammar_missing`, `wasm_parse_timeout`) |
| `AT-304` | Lexical search `rg` path with containment & `compareCodeUnits` | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (Node `rg` stub + external junction filtered out) |
| `AT-305` | Negative: `rg` ENOENT & timeout → pure-Node fallback parity | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`nodeHits` & `timeoutHits` deep-equal `rgHits`) |
| `AT-306` | Invariant: AST outside `L0-L3` + `L0` inviolable | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`enforceLayerTrust` blocks L0; `admitContext` admits bounded L3) |
| `AT-307` | 3 `ctx://` URI forms & `--max-tokens` truncation | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`truncated: true`, exact SHA-256 & byte/line offsets) |
| `AT-308` | Git freshness (clean/dirty/C2/deleted/non-Git) + `reconciliation.ts` + SQLite CAS | ✅ Pass | `tests/unit/ctx-treesitter.test.ts` (`reconcile_newer_revision`, dependent invalidation, `invalidate_revoked`, CAS delete) |
| `AT-309` | Negative: `--expected-git-rev` mismatch → exit `3` (`stale_git_revision`) | ✅ Pass | `tests/negative/ctx-security-and-freshness.test.ts` (dirty & stale commit cases) |
| `AT-310` | Negative: malformed `ctx://` & invalid flags (exit `2`); missing file/symbol (exit `3`) | ✅ Pass | `tests/negative/ctx-security-and-freshness.test.ts` |
| `AT-311` | Negative Security: traversal, drive/absolute, UNC, junction escape (exit `2`) | ✅ Pass | `tests/negative/ctx-security-and-freshness.test.ts` + `tests/unit/r3-backlog-closure.test.ts` (`BL-R41-01` UNC parity on `window --profile` & `contracts validate`) |
| `AT-312` | CLI `aether ctx read` — Schema `2020-12`, Cold Start `< 500ms` & `stderr === ''` | ✅ Pass | `tests/conformance/r3-schemas.test.ts`, `tests/integration/ctx-cli.test.ts`, `scripts/run-gate.mjs` (`401ms < 500ms`) |
| `AT-313` | Clean `npm pack` isolated `--omit=dev` install (`14` contracts, `6` `.wasm`, `0` `.node`) | ✅ Pass | `scripts/verify-pack.mjs` (`13/13` CLI groups, `24` smokes OK) |
| `AT-314` | Opt-in MCP Read-Only `stdio` JSON-RPC 2.0 (`ctx_read`, `output_restore`, `--read-only` guard) | ✅ Pass | `tests/integration/mcp-readonly.test.ts`, `scripts/run-gate.mjs`, `scripts/verify-pack.mjs` |
| `AT-315` | Negative MCP: cross-project block, scope override, traversal, `-32602` unknown write tool, secret redaction, `1 MiB` line cap | ✅ Pass | `tests/integration/mcp-readonly.test.ts` |
| `AT-316` | Invariant: TCP/AIMD control plane & benchmark independent of MCP (`UNKNOWN` cache metrics) | ✅ Pass | `tests/integration/ctx-cli.test.ts` |
| `AT-317` | R2 Backlog Closure (`BL-R2-06, 11..15`) | ✅ Pass | `tests/unit/r3-backlog-closure.test.ts` (`output gc --dry-run`/sweep, `maxBytes`, lazy `BlobStore`, shared regexes, symlink ancestor block) |
| `AT-318` | R4 Security & Durability (`BL-R4-05, 06, 08, 09, 10, 14`) | ✅ Pass | `tests/unit/r3-backlog-closure.test.ts`, `tests/negative/r4-mandatory-negatives.test.ts` (rev `5→6`, E2E `stderr` redaction, atomic write, `isExactScopeEqual`, streaming seed) |
| `AT-319` | R4 Architecture & Observability (`BL-R4-03, 04, 07, 11, 13`) | ✅ Pass | `tests/unit/r3-backlog-closure.test.ts` (`ci.yml` deduplicated, cross-scope admit exit `6`, `--now T1` replay `telemetry_events_emitted: 0`, required `getStats()`, `0` fs/path in `benchmark.ts`) |
| `AT-320` | Global Static Invariants (`R0/R4.1` frozen, Hexagonal, V9, Node 24 LTS) | ✅ Pass | `tests/unit/r3-backlog-closure.test.ts` + `git diff v0.4.1-r4.1` (`0/13` schemas mutated) |

---

## Deviations from Design

- **`rgArgsPrefix` additive option (Chunk 1):** Added to `RipgrepSearchOptions` / `CtxTreesitterCodeProviderOptions` for zero-shell Node stub execution on Windows 11 hosts without `rg`.
- **Single-spawn `git status --porcelain=v2 --branch` & concurrent Git+WASM overlap (Chunk 2):** Upgraded `resolveGitFreshness` to a single `git` call (with fallback to `rev-parse HEAD` + `status --porcelain`) and overlapped `resolveGitFreshness` with `extractSymbolsWithTreesitter` when `expectedRevision === undefined`, cutting `aether ctx read` Windows cold start from ~540ms to `380–401ms` (`< 500ms` SLA).
- **Split integration test files (Chunk 2):** Organized Chunk 2 tests into `tests/conformance/r3-schemas.test.ts`, `tests/integration/ctx-cli.test.ts`, and `tests/integration/mcp-readonly.test.ts`; raised `tests/unit/r41-gap03-calibration.test.ts` AT-4113 test timeout to `15s` to avoid 5s contention timeouts under 35 parallel workers.

---

## Surgical Remediation Log — Pass 1 (`P3-1` + `P3-2`)

| Batch | Finding(s) | Files Updated | Change Summary |
|-------|------------|---------------|----------------|
| `P3-1` | `DEL-R3-01` **[MEDIUM]** | `src/contracts/path-safety.ts`, `src/cli/shared.ts`, `src/adapters/telemetry/telemetry-ndjson.ts`, `tests/unit/r3-backlog-closure.test.ts` | Removed `existsSync` pre-checks before `lstatSync` (catching only `ENOENT`/`ENOTDIR`) so both live and dangling symlinks/junctions are rejected with exit `2` (`INVALID_SCHEMA_OR_ARGS`) before I/O, `mkdirSync`, or `openSync`. Added negative tests verifying zero file created at dangling targets. |
| `P3-2` | `SPEC-01` / `DEL-R3-04` | `src/adapters/mcp/mcp-readonly-server.ts`, `tests/integration/mcp-readonly.test.ts` | Capped MCP `output_restore` `limit` at `<= 50` (`MAX_MCP_OUTPUT_RESTORE_LIMIT = 50`) and added `EPIPE` stream error handling in `serve()`. |
| `P3-2` | `CODE-R3-01` | `src/adapters/mcp/mcp-readonly-server.ts` | Removed redundant `PREFIXED_SECRET_KV_RE`, `redactMcpText`, and `redactMcpValue` wrappers; reused `redactMessage`/`redactValue` from `src/contracts/exit-codes.ts`. |
| `P3-2` | `CODE-R3-03` | `src/adapters/ctx/ripgrep-search.ts` | Changed `rg` `stdio` to `['ignore', 'pipe', 'ignore']`, stored and cleared nested `SIGKILL` timer cleanly on close/non-timeout finish, and guarded `readFileSync` in `resolvePathRev` with `lstatSync` + `maxFileBytes` + `try/catch`. |
| `P3-2` | `CODE-R3-05` | `src/adapters/ctx/treesitter-wasm.ts`, `.github/workflows/ci.yml` | Collapsed redundant `if/else` in `extractSqlSymbols`, documented `progressCallback` `@types` cast, and fixed `14 CLI groups` → `13 CLI groups` in `ci.yml`. |
| `P3-2` | `DEL-R3-06` | `.agents/sdd/reports/RUNBOOK_R3_CTX_DATA_PLANE.md`, `src/cli/commands/output.ts`, `tests/unit/r3-backlog-closure.test.ts` | Added manual SQLite `DELETE FROM telemetry_events_seen` pruning note in Runbook §7, PowerShell fail-fast `$LASTEXITCODE` checks in §8 rollback, and reused `parseIntFlag` for `output restore --limit` (rejecting trailing junk like `10abc`). |

**Pass 1 Verification (`2026-12-24`):**
```text
npm run verify          -> exit 0 (36/36 suites, 150/150 tests, ctx read=390ms < 500ms, mcp serve=428ms, stderr='')
npm run verify:pack     -> exit 0 (259 files, 14 schemas, 6 .wasm + LICENSE, 0 .node, 13/13 CLI groups, 24 smokes, total=7159.7ms)
npm run changelog:check -> exit 0 (5 versão(ões) validada(s))
```

---

## Final Status

### Overall: ✅ SHIPPED (Chunks 1–3 ✅ Passed, Pass 1 Remediation `P3-1`+`P3-2` ✅ Passed, `46/46` tasks, `18/18` backlog items closed)

**Release:** **`v0.5.0-r3`** (`r3-ctx-data-plane`, `/validate` Pass 2 **`96.61/100 PASS`**).
