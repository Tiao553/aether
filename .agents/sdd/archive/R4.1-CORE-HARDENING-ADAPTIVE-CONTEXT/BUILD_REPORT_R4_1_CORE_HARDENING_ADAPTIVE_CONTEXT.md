# BUILD REPORT: R4.1 Core Hardening & Adaptive Context (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`)

> Implementation report for `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`GAP-01..06`, Seções 8–10, `BL-R4-01/02/12/15`).

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` |
| **Date** | `2026-12-23` |
| **Author** | `build-agent` |
| **DEFINE** | [DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](../features/DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) |
| **DESIGN** | [DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](../features/DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) |
| **Status** | `Ready for Pass 2 Validation` (Chunks 1–4 + Pass 1 Surgical Remediation `P41-1..P41-7` Complete) |

---

## Summary

| Metric | Value |
|--------|-------|
| **Tasks Completed** | `46/46` (Chunks 1–4) + `7/7` Pass 1 Remediation (`P41-1..P41-7`) |
| **Files Created (Chunks 1–4 + Remediation)** | `78` (Chunks 1–4 + `.agents/sdd/reports/RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md`) |
| **Files Modified (Chunks 1–4 + Remediation)** | `29` (plus surgical updates to `benchmark.ts`, `micro-fold.ts`, `large-artifact.ts`, `context-admit.ts`, `window-control.ts`, `discover.ts`, `reconciliation.ts`, `compose.ts`, `admit.ts`, `help.ts`, `cli/commands/benchmark.ts`, `verify-pack.mjs`, `comparative-benchmark-report.v1.schema.json`, and 7 test files) |
| **Tests Passing** | `123/123` (`30/30` test files) |
| **Frozen R0 Schemas Touched** | `0/9` (byte-for-byte SHA-256 verified, `git diff --stat contracts/` empty) |
| **Isolated `npm pack` Verification** | `11/11` public CLI groups + negative `context admit` exit `2` + comparative 4×12 + `10/10` `assets/benchmarks/` + `0` `tests/fixtures/` + `0` BPE imports in `dist/` (`17` smokes, `4816.8 ms`) |

---

## Baseline Bugs Reproduced Empirically (Before Chunk 1 Fix)

Executed against pre-Chunk-1 `dist/` with Node.js `v24.19.0` (Windows 11 / SQLite `3.53.3`):

| Gap | Symptom | Exact Reproduced Output |
|-----|---------|-------------------------|
| `GAP-01.1` | `seenRefs` in `composeProjection` silently skipped `v2` update when `handoff:TASK-001` (`v1`) existed | `{"kind":"ok","source_revision":"v1","digest":"sha256:11111111","newItemsLen":0}` |
| `GAP-01.2` | `discoverContext` dropped `validity: 'revoked'` artifact without structured candidate/revocation propagation | `{"draftsLen":0,"omissions":[{"ref":"handoff:TASK-001","reason":"revoked_contribution","restore_uri":"handoff:TASK-001@v2"}],"hasRevokedRefs":false}` |
| `GAP-01.3` | `window_states` lacked `available_b`; `context_items` lacked `depends_on_json`; `commitAdmission` only ran `INSERT_ITEM_SQL` | `window_states cols`: 10 cols (no `available_b`); `context_items cols`: 15 cols (no `depends_on_json`) |
| `GAP-02.1` | `runMicroFold` discarded reduced `cwnd_l3`/`ssthresh_l3` from `initialStep` post-fold (`input_limit=2048, lacuna_ratio=0.3, l3=2771`) | `initCwnd: 1385, initSsthresh: 1385` → `finalAction: "multiplicative_decrease", finalCwnd: 1434, finalSsthresh: 1434` |
| `GAP-02.2` | `composeProjection` ignored `cwndL3: 100` and admitted all L3 tokens | `{"kind":"ok","admittedL3Tokens":5760,"omissionsLen":0}` |

---

## Chunk Execution Log

| Chunk | Name | Files | Status | Error Log (if failed) |
|-------|------|-------|--------|-----------------------|
| 1 | `GAP-01` & `GAP-02` Core Control Plane Hardening | `#1` – `#16` | ✅ Passed | - |
| 2 | `GAP-03` TokenCounter Calibration | `#17` – `#22` | ✅ Passed | - |
| 3 | `GAP-06` Adaptive Context Engine, Structural Chunking & Frozen R3 Ports/Contracts | `#23` – `#35` | ✅ Passed | - |
| 4 | `GAP-04` Materialization + `GAP-05` Clean Packaging + Section 10 Comparative Benchmark | `#36` – `#46` | ✅ Passed | - |

**Legend:** ✅ Passed | 🔄 In Progress | ⏳ Pending | ❌ Failed

---

## Task Execution with Agent Attribution (Chunk 1)

| # | File | Action | Agent | Status | Notes |
|---|------|--------|-------|--------|-------|
| 1 | `src/domain/reconciliation.ts` | Create | (direct) | ✅ Complete | Pure 7-state machine, deterministic revision comparison (`BigInt` int/`vN`, SemVer, ISO UTC, unorderable→conflict), BFS transitive dependent invalidation, L0 downgrade protection |
| 2 | `src/domain/layers.ts` | Modify | (direct) | ✅ Complete | Added optional `depends_on_refs?: readonly string[]` to `ContextItemDraft` and `AdmittedContextItem` |
| 3 | `src/ports/context-provider.ts` | Modify | (direct) | ✅ Complete | Added optional `depends_on_refs?: readonly string[]` to `ProviderArtifact` |
| 4 | `src/ports/sqlite-store.ts` | Modify | (direct) | ✅ Complete | Added `available_b?: number \| null` on `StoredWindowState` & `StoredCheckpoint`; added `deletedItemIds`, `updatedItems`, `repackedPositions` on `CommitAdmissionInput` |
| 5 | `src/adapters/sqlite/schema.ts` | Modify | (direct) | ✅ Complete | Added `available_b` (`window_states`, `checkpoints`) and `depends_on_json` (`context_items`) to base DDL + exported `ADDITIVE_COLUMN_MIGRATIONS` |
| 6 | `src/adapters/sqlite/sqlite-store.ts` | Modify | (direct) | ✅ Complete | Added idempotent `ensureAdditiveColumns(db)` (`PRAGMA table_info`, `STRICT`-safe); atomic `commitAdmission` (`DELETE`/`UPDATE`/`INSERT` + two-phase temp offset position repacking inside `BEGIN IMMEDIATE`); read/write `available_b` & `depends_on_json` |
| 7 | `src/application/discover.ts` | Modify | (direct) | ✅ Complete | Propagates `candidates` (including `validity: 'revoked'`), `revokedRefs`, and `depends_on_refs` while keeping backwards-compatible `drafts` and `omissions` |
| 8 | `src/application/compose.ts` | Modify | (direct) | ✅ Complete | Integrates `reconcileContextItems`, enforces `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` over existing+updated+new L3, emits `obsolete_revision`, `revision_conflict`, `dependency_invalidated`, `cwnd_l3_exceeded`, `prefix_renewed_material_change`, two-phase `repackedPositions`, and evicts dropped persisted items |
| 9 | `src/application/admit.ts` | Modify | (direct) | ✅ Complete | Passes `storedWindow?.cwnd_l3`, `discovered.candidates`, persists `available_b` in `window_states`, forwards `deletedItemIds`/`updatedItems`/`repackedPositions` to `commitAdmission` |
| 10 | `src/application/micro-fold.ts` | Modify | (direct) | ✅ Complete | Preserves reduced `cwnd_l3`/`ssthresh_l3` from `initialStep` post-fold; added optional `scoreItem` hook; preserves paired `tool_use`/`tool_result` items during eviction |
| 11 | `src/application/window-control.ts` | Modify | (direct) | ✅ Complete | Persists `available_b` in `window_states` on `commitWindowMaintain` |
| 12 | `src/application/checkpoint.ts` | Modify | (direct) | ✅ Complete | Persists `available_b` in `checkpoints` (`BL-R4-12`), falling back to `storedWindow?.available_b` |
| 13 | `src/application/restore.ts` | Modify | (direct) | ✅ Complete | Non-leaking pre-lookup resolves `cp.session_id` before locking so `mutex.runExclusive` unifies on `session_id` (`BL-R4-02`); resolves `available_b` from checkpoint/window state |
| 14 | `tests/unit/r41-gap01-reconciliation.test.ts` | Create | (direct) | ✅ Complete | `AT-4101..AT-4108` (8 tests) |
| 15 | `tests/unit/r41-gap02-aimd.test.ts` | Create | (direct) | ✅ Complete | `AT-4109..AT-4110`, `tool_use`/`tool_result` pair eviction, `BL-R4-12` legacy `STRICT` migration (4 tests) |
| 16 | `tests/property/r41-aimd-properties.test.ts` | Create | (direct) | ✅ Complete | `AT-4111` `fast-check` 100 runs (1 property test) |

---

## Task Execution with Agent Attribution (Chunk 2)

| # | File | Action | Agent | Status | Notes |
|---|------|--------|-------|--------|-------|
| 17 | `package.json` | Modify | (direct) | ✅ Complete | Added `js-tiktoken` (`^1.0.21`) and `gpt-tokenizer` (`^4.1.2`) strictly in `devDependencies` (`dependencies` untouched) + script `calibrate:tokens` |
| 18 | `tests/fixtures/token-corpus/{generate-corpus.mjs,manifest.json,samples/*.txt}` | Create | (direct) | ✅ Complete | Deterministic 36-sample corpus across all 18 required domains (`29,559` bytes UTF-8 LF, SHA-256 verified) |
| 19 | `scripts/calibrate-token-counter.mjs` | Create | (direct) | ✅ Complete | Offline calibration computing all 9 metrics vs `js-tiktoken`/`gpt-tokenizer` (`o200k_base`, `cl100k_base`), `0` cross-lib divergences, `observed: "UNKNOWN"`, 100 KB latency & cold start |
| 20 | `src/adapters/token-counter/calibrated-lexical.ts` | Modify | (direct) | ✅ Complete | Replaced regex matcher with single-pass UTF-16 scanner (`calibrated-lexical-v2`), keeping `resolveFamilyMultiplier` values untouched; fixed `unicode_cjk_emoji` underestimation & English overestimation |
| 21 | `tests/unit/r41-gap03-calibration.test.ts` | Create | (direct) | ✅ Complete | `AT-4113..AT-4114` (3 tests: 18-domain integrity, 9 metrics + `UNKNOWN` + `0/36` >15% under, 100-run determinism + zero BPE in `src/`/`dist/`/`dependencies`) |
| 22 | `design/ADR-003-deterministic-token-counter.md` | Modify | (direct) | ✅ Complete | Updated status to `Accepted (Calibrated R4.1)` with measured BEFORE/AFTER, 18-domain breakdown, latency/cold-start tables, safety reserve analysis & reproduction command |

### Chunk 2 Calibration Highlights (BEFORE `v1` → AFTER `v2`, Node `v24.19.0` `win32/x64`)

| Metric | BEFORE (`v1` regex) | AFTER (`v2` single-pass) |
|--------|---------------------|--------------------------|
| `claude-*` vs `cl100k_base` Bias / MAPE | `+39.29%` / `42.17%` | **`+15.71%` / `17.2%`** |
| `claude-*` Worst Under / >15% count | `-30.77%` (`unicode_cjk_emoji`) / `2/36` | **`-9.29%` (`portuguese`) / `0/36`** |
| `gpt-4o` vs `o200k_base` Bias / MAPE | `+33.11%` / `34.71%` | **`+11.62%` / `12.97%`** |
| `gpt-4o` Worst Under / >15% count | `-24.1%` (`unicode_cjk_emoji`) / `1/36` | **`-7.55%` (`numbers_special`) / `0/36`** |
| `gpt-4/3.5` vs `cl100k_base` Worst Under / >15% | `-33.33%` / `2/36` | **`-12.39%` / `0/36`** |
| `gemini-*` vs `o200k_base` Worst Under / >15% | `-20.48%` / `1/36` | **`-3.3%` / `0/36`** |
| `100 KB` Median Latency (`102,207` B) | `1.884 ms` (`claude`) / `1.930 ms` (`gpt-4o`) | **`0.656 ms` / `0.654 ms`** (vs `10.767 ms` `gpt-tokenizer`, `69.619 ms` `js-tiktoken`) |
| Cold Start Median | `54.0 ms` | **`61.3 ms`** (vs `200.1 ms` `gpt-tokenizer`, `558.4 ms` `js-tiktoken`) |
| `observed` Provider API Counts | `"UNKNOWN"` | **`"UNKNOWN"`** |

---

## Task Execution with Agent Attribution (Chunk 3)

| # | File | Action | Agent | Status | Notes |
|---|------|--------|-------|--------|-------|
| 23 | `contracts/aether.chunk-descriptor.v1.schema.json` | Create | (direct) | ✅ Complete | Draft `2020-12`, `additionalProperties: false`, 10 `boundary_type`, 3 `status`, `sha256:` digest, byte/line provenance |
| 24 | `contracts/aether.artifact-admission-plan.v1.schema.json` | Create | (direct) | ✅ Complete | Draft `2020-12`, `additionalProperties: false`, `FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`, `assigned_layer` restricted to `L2`/`L3` |
| 25 | `contracts/aether.materialized-context.v1.schema.json` | Create | (direct) | ✅ Complete | Draft `2020-12`, `additionalProperties: false`, `cache_read`/`cache_write` literal `"UNKNOWN"`, 8 closed `drift_causes` |
| 26 | `contracts/aether.comparative-benchmark-report.v1.schema.json` | Create | (direct) | ✅ Complete | Draft `2020-12`, `additionalProperties: false`, 4 strategies × 12 dimensions with explicit `origin` labels |
| 27 | `manifest.yaml` | Modify | (direct) | ✅ Complete | Registered 4 additive contracts (total `13`; 9 frozen R0 untouched) |
| 28 | `src/domain/proportional-budget.ts` | Create | (direct) | ✅ Complete | Pure D3 proportional budget across `32k/128k/200k/1M`, `per_item` XOR `global_envelope` (zero double-counting), untruncated `pressure_ratio` |
| 29 | `src/domain/relevance.ts` | Create | (direct) | ✅ Complete | `relevance-d3-v1` (10 offline signals incl. BM25, configurable `35/25/15/15/10` weights), mandatory security/scope/trust/validity/L0 pre-filter, `compareCodeUnits` tie-break |
| 30 | `src/domain/structural-chunker.ts` | Create | (direct) | ✅ Complete | Pure D3 zero-WASM chunker emitting `ChunkDescriptor/v1` across headings/sections/pages/paragraphs/tables/functions/classes/logs/deps + coverage tracking |
| 31 | `src/domain/large-artifact.ts` | Create | (direct) | ✅ Complete | `FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED` planner, `user_attachment != L0`, prompt injection detection, multi-doc quotas, revision invalidation |
| 32 | `src/ports/code-provider.ts` | Create | (direct) | ✅ Complete | Frozen R3 hexagonal port (`resolveUri`, `searchLexical`, `listChunks`) with zero WASM/`ripgrep` |
| 33 | `src/ports/context-materializer.ts` | Create | (direct) | ✅ Complete | Hexagonal port for `ContextMaterializer` and `MaterializedContextPayload` |
| 34 | `tests/fixtures/large-artifacts/{manifest.json,chapter-guide.md,mixed-code-log.ts.txt,prompt-injection.md}` | Create | (direct) | ✅ Complete | Covers all 9 mandatory large-artifact scenarios |
| 35 | `tests/unit/r41-gap06-adaptive.test.ts` + `tests/conformance/r41-schemas.test.ts` | Create | (direct) | ✅ Complete | `AT-4119..AT-4124` (6 unit tests) + strict Ajv `2020-12` conformance & SHA-256 immutability proof for all 9 frozen R0 schemas (5 tests); updated `schemas.test.ts` & `cli.test.ts` count assertions `9 → 13` |

---

## Task Execution with Agent Attribution (Chunk 4)

| # | File | Action | Agent | Status | Notes |
|---|------|--------|-------|--------|-------|
| 36 | `src/application/context-materializer.ts` | Create | (direct) | ✅ Complete | 3 formal stability levels (`internal_prefix_digest`, `materialized_prefix_digest`, `provider_cache_effectiveness: 'UNKNOWN'`), drift cause detector, `tool_use`/`tool_result` chain validator, strict Ajv check against `aether.MaterializedContext/v1` |
| 37 | `src/adapters/materializer/simulated-materializer.ts` | Create | (direct) | ✅ Complete | In-memory `ContextMaterializer` / `HostAdapter` demonstrating projection vs final LLM payload delta without network calls |
| 38 | `tests/fixtures/cache-stability/{baseline.json,scenarios.json}` | Create | (direct) | ✅ Complete | All 9 mandatory drift scenarios (tail-only, L0/L1 update, dynamic system instructions, tool schema change, message reordering, model switch, prefix renewal, host compaction, tool pair orphan) |
| 39 | `assets/benchmarks/*` | Create | (direct) | ✅ Complete | Self-contained `65,800`-byte (`~64 KB < 500 KB`) runtime bundle decoupled from `tests/fixtures/` (`session-pressure-01.json`, `session-revocation-02.json`, `request-valid.json`, 4 valid contracts, 3 compact logs) |
| 40 | `package.json` | Modify | (direct) | ✅ Complete | Added `"assets/benchmarks"` to `files` and `"verify:pack": "node scripts/verify-pack.mjs"` to `scripts` |
| 41 | `src/cli/commands/context-admit.ts` (+ `cli/index.ts`, `help.ts`, `run-gate.mjs`) | Modify | (direct) | ✅ Complete | Added explicit `--providers-dir` (kept `--fixtures-dir` compat alias); removed silent fallback to `tests/fixtures/` (exits `2` with zero DB when omitted); updated `session-continuity.test.ts` & `r4-mandatory-negatives.test.ts` |
| 42 | `src/cli/commands/benchmark.ts` | Modify | (direct) | ✅ Complete | Defaulted to `assets/benchmarks`; added `--workload-dir` & `--comparative`; removed redundant `existsSync` before `lstatSync` (`BL-R4-15`) |
| 43 | `src/application/benchmark.ts` | Modify | (direct) | ✅ Complete | Added real 5-turn replay of `session-pressure-01.json` (`BL-R4-01`) via `admitContext` + `maintainWindow` + comparative 4×12 evaluation (`runComparativeBenchmark`) validated strictly against `aether.ComparativeBenchmarkReport/v1` while keeping `aether.BenchmarkReport/v1` compatible |
| 44 | `scripts/verify-pack.mjs` | Create | (direct) | ✅ Complete | Packs tarball, verifies `0` `tests/fixtures/` and `8/8` `assets/benchmarks/`, installs in isolated temp dir, validates `11/11` CLI groups + negative `context admit` exit `2` + comparative 4×12 + `0` BPE imports in `dist/` |
| 45 | `.github/workflows/ci.yml` | Modify | (direct) | ✅ Complete | Added `npm run verify:pack` to both `verify-linux` and `verify-windows` |
| 46 | `tests/unit/r41-gap04-materializer.test.ts` + `tests/integration/r41-comparative-benchmark.test.ts` | Create | (direct) | ✅ Complete | `AT-4115..AT-4116` (2 tests) + `AT-4112`, `AT-4118`, `AT-4125..AT-4126` (4 tests) |

---

## Verification Results

### Full Gate (`npm run verify`)

```text
npm run typecheck -> exit 0
npm run build     -> exit 0
npx vitest run    -> exit 0 (30/30 files, 123/123 tests, 5.56s)
doctor --json --strict-compile -> OK (stderr='', node=v24.19.0, sqlite=3.53.3, contracts=13)
context admit --json           -> OK (stderr='', elapsed=373ms < 500ms)
output offload --json          -> OK (stderr='', elapsed=187ms < 500ms)
output filter --json           -> OK (stderr='', elapsed=179ms < 500ms)
output restore --json          -> OK (stderr='', elapsed=154ms < 500ms)
window inspect --json          -> OK (stderr='', elapsed=148ms < 500ms)
window maintain --json         -> OK (stderr='', elapsed=156ms < 500ms)
session checkpoint --json      -> OK (stderr='', elapsed=355ms < 500ms)
session restore --json         -> OK (stderr='', elapsed=345ms < 500ms)
benchmark run --json           -> OK (stderr='', elapsed=558ms, revocation_blocked=true)
```

### Packaging, Changelog, Secret Scan & Frozen Schemas

```text
npm run verify:pack      -> exit 0 (212 files, 0 tests/fixtures, 10/10 assets/benchmarks, 11/11 CLI groups, 17 smokes total=4816.8ms, slowest=benchmark run:645.8ms, 0 BPE imports in dist/)
npm run changelog:check  -> exit 0 (4 versões validadas)
check-secrets.mjs        -> exit 0 (0 secrets across all modified/created files)
git diff --stat contracts/ -> empty (0/9 frozen R0 schemas modified)
```

**Status:** ✅ Pass

### Tests

```text
npx vitest run -> exit 0
Test Files  30 passed (30)
Tests       123 passed (123)
Duration    5.56s (tests 25.87s)
```

| Test Suite | Result |
|------------|--------|
| `tests/unit/r41-gap01-reconciliation.test.ts` | ✅ 8/8 Pass (`1051ms`) |
| `tests/unit/r41-gap02-aimd.test.ts` | ✅ 5/5 Pass (`579ms`) |
| `tests/unit/r41-gap03-calibration.test.ts` | ✅ 3/3 Pass (`4600ms`) |
| `tests/unit/r41-gap04-materializer.test.ts` | ✅ 2/2 Pass (`17ms`) |
| `tests/integration/r41-comparative-benchmark.test.ts` | ✅ 4/4 Pass (`2272ms`) |
| `tests/integration/benchmark-run.test.ts` | ✅ 3/3 Pass (`2633ms`) |
| `tests/integration/session-continuity.test.ts` | ✅ 5/5 Pass (`1664ms`) |
| `tests/negative/r4-mandatory-negatives.test.ts` | ✅ 4/4 Pass (`1764ms`) |
| `tests/unit/r41-gap06-adaptive.test.ts` | ✅ 6/6 Pass (`58ms`) |
| `tests/conformance/r41-schemas.test.ts` | ✅ 5/5 Pass (`27ms`) |
| `tests/conformance/schemas.test.ts` | ✅ 4/4 Pass (`38ms`) |
| `tests/property/r41-aimd-properties.test.ts` | ✅ 1/1 Pass (`254ms`, 100 runs) |
| `tests/unit/domain-control-plane.test.ts` | ✅ 6/6 Pass (`410ms`) |
| `tests/unit/cli.test.ts` | ✅ 7/7 Pass (`2546ms`) |
| All remaining suites | ✅ Pass |

**Status:** ✅ 123/123 Pass

### Static Guardrails

- Hexagonal isolation (`src/application/`, `src/domain/`): `0` `../adapters/` or `node:sqlite` imports, `0` sibling Olimpo CLI imports (`Gate V9`).
- Node 24 LTS + Windows 11: `0` `stmt.close()`, `0` new `O_NOFOLLOW`, `0` `localeCompare` calls, `0` `TODO`/`FIXME`.
- Frozen R0 schemas (`contracts/*.v1.schema.json`): untouched.

---

## Issues Encountered

| # | Issue | Resolution | Time Impact |
|---|-------|------------|-------------|
| 1 | Initial `compose.ts` sorted `existingItems` purely by `a.position - b.position` before `extractPrefixItems`, interleaving `L0`/`L1` and breaking `AT-104` (`fast-check` counterexample) | Changed sort to `layerRank(a.layer) - layerRank(b.layer) || a.position - b.position` matching `admittedItems` canonical order | +1m |
| 2 | Mock `OutputFilter` fixtures in two new tests omitted `transform_lineage` | Added `transform_lineage: 'D3_TCP_MICRO_FOLD'` | +1m |
| 3 | Test string `'tokenword '.repeat(7_000)` in `AT-4109` estimated `24,160` tokens instead of `< 15,000` | Adjusted to `repeat(2_600)` so 1 item fits `15_000` and 2 items exceed `15_000` while staying under `30_000` headroom | +1m |
| 4 | `domain-control-plane.test.ts` (`turn:a-huge` `repeat(200)`) and `r41-gap02-aimd.test.ts` (`bigChunk` `repeat(2_600)`) relied on `v1`'s inflated prose token counts | Updated fixture sizes (`repeat(300)` and `repeat(5_000)`) to match calibrated `v2` counts | +1m |

---

## Deviations from Design

- Kept `resolveFamilyMultiplier` return values unchanged (`1.12`/`1.05`/`1.08`/`1.1`/`1.15`) to preserve `AT-113` compatibility; tuned the scanner itself and bumped `strategyId` to `'calibrated-lexical-v2'`.

---

## Acceptance Test Verification (Chunks 1–4 + Pass 1 Remediation)

| ID | Scenario | Status | Evidence |
|----|----------|--------|----------|
| `AT-4101` | 7 reconciliation states pure & deterministic | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4102` | `handoff:TASK-001` `v1 → v2` reconciled in SQLite | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4103` | Obsolete revision rejected without overwrite | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4104` | Conflict (same rev, diff digest) on L0/required blocked exit 3 | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4105` | Revocation deletes persisted item + transitive dependents + repack | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4106` | Explicit prefix renewal on valid L0/L1 material change | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4107` | Atomic CAS rollback restores deleted items & revision | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4108` | `restore` blocks after revocation + `BL-R4-02` unified `session_id` mutex | ✅ Pass | `tests/unit/r41-gap01-reconciliation.test.ts` |
| `AT-4109` | `effectiveL3Budget = min(cwnd_l3, softCeiling - fixedTokens)` enforced | ✅ Pass | `tests/unit/r41-gap02-aimd.test.ts` |
| `AT-4110` | `micro-fold` preserves reduced `cwnd_l3`/`ssthresh_l3` post-fold | ✅ Pass | `tests/unit/r41-gap02-aimd.test.ts` |
| `AT-4111` | `fast-check` AIMD bounds, hysteresis, anti-oscillation, `COMPACTION`, `L0+L1` intact | ✅ Pass | `tests/property/r41-aimd-properties.test.ts` (100 runs) |
| `BL-R4-12` | Idempotent `PRAGMA table_info` `STRICT`-safe migration & `available_b` persistence | ✅ Pass | `tests/unit/r41-gap02-aimd.test.ts` |
| `AT-4113` | 18-domain corpus, 9 calibration metrics vs `js-tiktoken`/`gpt-tokenizer`, `UNKNOWN` observed, `0/36` >15% under | ✅ Pass | `tests/unit/r41-gap03-calibration.test.ts` |
| `AT-4114` | 100-run determinism, `< 1ms` 100 KB median (`0.654–0.656 ms`), zero BPE imports in `src/`/`dist/`/`dependencies` | ✅ Pass | `tests/unit/r41-gap03-calibration.test.ts` |
| `AT-4119` | Proportional budget `32k/128k/200k/1M`, zero double-counting, untruncated `pressure_ratio > 1.0` | ✅ Pass | `tests/unit/r41-gap06-adaptive.test.ts` |
| `AT-4120` | `relevance-d3-v1` mandatory pre-filter, L0 pin, `35/25/15/15/10` configurable, 100-run deterministic tie-break | ✅ Pass | `tests/unit/r41-gap06-adaptive.test.ts` |
| `AT-4121` | Large artifacts `10%`, `50%`, `100%`, `>100%`, chapter (`SELECTIVE`), 300p (`SEQUENTIAL`), multi-doc quotas | ✅ Pass | `tests/unit/r41-gap06-adaptive.test.ts` |
| `AT-4122` | Revision invalidation (`invalidated`, `full_analysis_complete=false`) & prompt injection containment (`user_attachment != L0`) | ✅ Pass | `tests/unit/r41-gap06-adaptive.test.ts` |
| `AT-4123` | Structural chunker `ChunkDescriptor/v1` provenance/coverage & frozen `CodeProvider` port (zero WASM/`rg`) | ✅ Pass | `tests/unit/r41-gap06-adaptive.test.ts` + `tests/conformance/r41-schemas.test.ts` |
| `AT-4124` | Adaptive `micro-fold` evicts/folds lowest-relevance L3 first while keeping L0+L1 intact | ✅ Pass | `tests/unit/r41-gap06-adaptive.test.ts` |
| `AT-4115/4126 (partial)` | 4 additive Draft `2020-12` strict schemas + SHA-256 byte-for-byte proof for all 9 frozen R0 schemas | ✅ Pass | `tests/conformance/r41-schemas.test.ts` |
| `AT-4112` | Real 5-turn replay of `session-pressure-01.json` (`BL-R4-01`) + `available_b` persisted (`BL-R4-12`) | ✅ Pass | `tests/integration/r41-comparative-benchmark.test.ts` |
| `AT-4115` | 3 formal stability levels + strict `aether.MaterializedContext/v1` + `UNKNOWN` cache metrics | ✅ Pass | `tests/unit/r41-gap04-materializer.test.ts` |
| `AT-4116` | All 9 drift scenarios + `SimulatedContextMaterializer` delta + `tool_use`/`tool_result` integrity | ✅ Pass | `tests/unit/r41-gap04-materializer.test.ts` |
| `AT-4117` | Isolated `npm pack` tarball (`0` `tests/fixtures/`, `10/10` `assets/benchmarks/`, `11/11` CLI groups) | ✅ Pass | `scripts/verify-pack.mjs` |
| `AT-4118` | `context admit` without explicit provider flag exits `2` with zero DB created | ✅ Pass | `tests/integration/r41-comparative-benchmark.test.ts` + `scripts/verify-pack.mjs` |
| `AT-4125` | Comparative 4×12 evaluation (`aether.ComparativeBenchmarkReport/v1`, explicit origins, `UNKNOWN` cache) | ✅ Pass | `tests/integration/r41-comparative-benchmark.test.ts` |
| `AT-4126` | Full gate (`npm run verify`), `0/9` R0 schemas mutated, hexagonal/V9/Node 24/Win11 guardrails, `< 500ms` cold starts | ✅ Pass | `npm run verify` + `scripts/verify-pack.mjs` + `scripts/check-secrets.mjs` |

---

## Pass 1 Surgical Remediation Log (`P41-1..P41-7`)

| Task | Gap(s) Closed | Summary of Fix | Verification Evidence |
| :--- | :--- | :--- | :--- |
| `P41-2` | `GAP-R41-02` (`SPEC-M01`) | Scaled turn payloads to `turn.tokens` in `replaySessionPressureTrace`, hitting `MICRO_PRESSURE` + `D3_TCP_MICRO_FOLD` at Turn 4 and reducing `cwnd_l3`/`ssthresh_l3`; removed `available_b` fallback masking (`finalWindow?.available_b ?? null`); surfaced `pressure_replay` transitions in `ComparativeBenchmarkReport/v1` | `AT-4112` (`r41-comparative-benchmark.test.ts`) |
| `P41-1` | `GAP-R41-01` (`SPEC-H01`, `CC-02`), `GAP-R41-L01` (`DELIV-L03`) | Independently executed all 4 strategies (`global_ceiling`, `aimd_enforced`, `proportional_budget`, `proportional_plus_relevance`); replaced hardcoded `0.5`/`0.25` recall & literal `0` `cwnd_l3_violations`/`stale_items_reconciled` with real FIFO vs relevance recall, measured `cwndL3Violations`, and real `v1→v2` reconciliation probe; added `cold_start_ms` & preserved `"UNKNOWN"` without coercing to `0` under `observeRuntimeMetrics: false` | `AT-4125` (`r41-comparative-benchmark.test.ts`, `r41-schemas.test.ts`) |
| `P41-3` | `GAP-R41-03` (`SPEC-M02`, `CC-01`) | Added `evictedSet.has(candidate.item_id)` guard in Loop 1 of `runMicroFold`, resolved live `pItem` tokens, spliced `foldedUpdates` for already-folded partners on pair eviction + multi-item regression test | `tests/unit/r41-gap02-aimd.test.ts` |
| `P41-4` | `GAP-R41-04` (`SPEC-M03`) | Blocked indivisible required artifacts whenever `totalTokens > availableHeadroom` (`exceeds_physical_window_indivisible` at `>= available_b`, `exceeds_effective_budget_indivisible` otherwise) | `AT-4121` (`r41-gap06-adaptive.test.ts`) |
| `P41-5` | `GAP-R41-05` (`DELIV-M02`) | Applied `assertNotUncPath` (`requestPath`, `--providers-dir`/`--fixtures-dir`, `--candidates`) and `resolveDbPath` (`--db`) in `context-admit.ts` + negative UNC CLI test (`exit 2`, zero `.db`) | `AT-4118` (`r41-comparative-benchmark.test.ts`) |
| `P41-6` | `GAP-R41-L02..L07` | Exposed & forwarded `scoreItem` on `maintainWindow`; removed duplicate `revoked_contribution` omission on obsolete revoked candidates; removed unused `conflictRefs`, simplified `resolveSafeAssignedLayer`, harmonized `_untrusted_injection_contained` suffix, copied `[...updateByLayer.L0]`; updated `help.ts` (`13` schemas, zero `tests/fixtures/`); validated `10/10` assets & smoke timings in `verify-pack.mjs`; refreshed Build Report | `r41-gap01-reconciliation.test.ts`, `r41-gap06-adaptive.test.ts`, `verify-pack.mjs` |
| `P41-7` | `GAP-R41-06` (`DELIV-M01`) | Authored `.agents/sdd/reports/RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md` (UTF-8 LF) covering `STRICT=1` SQLite migration, `--providers-dir` breaking change, R4.1 reason code triage, `calibrate:tokens`/`verify:pack`/`--comparative` SOPs, `"UNKNOWN"` policy, and additive rollback to `v0.4.0-r4` | `RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md` |

---

## Final Status

### Overall: ✅ COMPLETE (Chunks 1–4 + Pass 1 Remediation `P41-1..P41-7` ✅ Passed — Ready for Pass 2 `/validate`)

**Completion Checklist (All Chunks 1–4 + Remediation):**

- [x] All 46 tasks (`#1`–`#46`) + all 7 Pass 1 remediation tasks (`P41-1..P41-7`) completed
- [x] 4 additive Draft `2020-12` schemas (`additionalProperties: false`) registered in `manifest.yaml` (`total: 13`)
- [x] `0/9` frozen R0 schemas modified (SHA-256 verified, `git diff --stat contracts/` empty)
- [x] Zero `../adapters/`, `node:sqlite`, sibling Olimpo imports, `stmt.close()`, `O_NOFOLLOW`, `localeCompare`, or `TODO`/`FIXME` in new/modified modules
- [x] `npm run verify` passed (`30/30` files, `123/123` tests, all smokes `attempt=1/3`, `stderr === ''`)
- [x] `npm run verify:pack` passed (`11/11` CLI groups in isolated temp install, `10/10` `assets/benchmarks/`, `0` `tests/fixtures/`, `0` BPE in `dist/`)
- [x] `npm run changelog:check` and `scripts/check-secrets.mjs` passed (`exit 0`)
- [x] Operational runbook authored (`RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md`)
- [x] All acceptance tests (`AT-4101..AT-4126`) verified

## Next Step

Proceed to **Phase 3.5 Pass 2 `/validate`** for **`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`**.
