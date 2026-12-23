# DESIGN: Round 4 — Continuity, Telemetry & Benchmark (`R4-CONTINUITY-TELEMETRY`)

> Especificação arquitetural e técnica completa para implementar `AE-07` (continuidade determinística `checkpoint` + `restore` com revalidação obrigatória de `themis.TaskAuthorization/v3`, revisão e escopo, sem repetir side effects), `AE-08` (telemetria append-only `aether.MetricEvent/v1` NDJSON alinhada semanticamente a OpenTelemetry, deduplicada por `event_id`, com *redaction* SSOT e `"UNKNOWN"` explícito para métricas não observáveis, além do runner reproduzível `aether benchmark run --json`), os comandos CLI *lazy* `aether session checkpoint|restore --json` e `aether benchmark run --json`, e os **`6` itens selecionados do backlog `BL-R2-*`** (`BL-R2-01`, `BL-R2-04`, `BL-R2-05`, `BL-R2-07`, `BL-R2-09`, `BL-R2-10`), fechando formalmente a **Onda 1 (MVP F1-A)** em modo **100% `D3`**.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R4-CONTINUITY-TELEMETRY` (Round 4 — Onda 1 / **Fechamento Formal do MVP F1-A**, 100% `D3`) |
| **Date** | `2026-12-23` |
| **Author** | `design-agent` |
| **Status** | `✅ Shipped` *(2026-12-23, `v0.4.0-r4`)* |
| **DEFINE Source** | [DEFINE_R4_CONTINUITY_TELEMETRY.md](./DEFINE_R4_CONTINUITY_TELEMETRY.md) (Clarity `15/15`, `AT-401..AT-414`) |
| **Baseline** | Branch `master`, commit `61ec81a` (`v0.3.0-r2` / `62/62` testes em `16/16` suítes, `97.08/100 PASS`) |
| **Runtime Probe** | Node.js `v24.19.0`, SQLite `3.53.3` (FTS5 ativo, `StatementSync.prototype.close === "undefined"`, `fs.constants.O_NOFOLLOW === "undefined"`, `fs.constants.O_APPEND === "number"`, `performance.now()` e `process.memoryUsage()` disponíveis) |
| **External Validation** | **Context7 MCP** (`/websites/nodejs_latest-v24_x_api`, `/open-telemetry/semantic-conventions-genai`) |
| **ADRs Reused** | [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md), [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md) |
| **Contract Freeze** | Os **9 schemas** em `contracts/` permanecem **intactos** (`additionalProperties: false`; `tests/conformance/schemas.test.ts` exige `registry.list().length === 9`) |

---

## 1. Architecture Overview (Hexagonal Estrita)

Zero imports de `../adapters/` ou `node:sqlite` em `src/application/`; zero I/O em `src/domain/`; injeção de dependência exclusivamente na borda CLI (`src/cli/commands/`).

```text
+---------------------------------------------------------------------------------+
|                              CLI Border (Lazy Routing)                          |
|  src/cli/index.ts  +  src/cli/shared.ts (BL-R2-04)                              |
|  - session checkpoint|restore --json   -> src/cli/commands/session.ts           |
|  - benchmark run --json                -> src/cli/commands/benchmark.ts         |
|  - context admit / contracts validate  -> lstatSync parity (BL-R2-07)           |
|  - DI: SqliteStoreAdapter, AtomicBlobStore, TelemetryNdjsonSink,                |
|        CalibratedLexicalTokenCounter, ContractValidator, SessionMutex           |
+--------------------------------------+------------------------------------------+
                                       |
                                       v
+---------------------------------------------------------------------------------+
|                          Application Layer (Ports Only)                         |
|  ZERO imports '../adapters/' | ZERO 'node:sqlite'                               |
|  - src/application/checkpoint.ts      (CAS + auth check + immutable snapshot)   |
|  - src/application/restore.ts         (auth/scope/rev/digest reval, 0 replay)   |
|  - src/application/benchmark.ts       (reproducible F1-A workload runner)       |
|  - src/application/admit.ts           (BL-R2-05: persist window_states)         |
|  - src/application/window-control.ts  (BL-R2-09: exit 6 non-leaking lookup)     |
|  - src/application/r4-schemas.ts      (Ajv2020 strict p/ Checkpoint/Benchmark)  |
+------------------+----------------------------------+---------------------------+
                   |                                  |
                   v                                  v
+---------------------------------+  +--------------------------------------------+
|      Domain Layer (Pure D3)     |  |              Ports (Interfaces)           |
|  - domain/authorization.ts      |  |  - ports/telemetry-sink.ts                 |
|    (revalidation, digest,       |  |  - ports/sqlite-store.ts (+ checkpoints,   |
|     side-effect idempotency)    |  |    telemetry_events_seen, window_states)   |
|  - domain/state-machine.ts      |  |  - ports/blob-store.ts (+ getStats()       |
|    (BL-R2-01: keep reason)      |  |    for BL-R2-10 retry/dedup counters)      |
|  - domain/prefix-stability.ts   |  |  - ports/token-counter.ts                  |
|  - domain/layers.ts             |  |  - ports/output-filter.ts                  |
+---------------------------------+  +----------------------+---------------------+
                                                            |
                                                            v
+---------------------------------------------------------------------------------+
|                              Adapters Layer (I/O)                               |
|  - adapters/sqlite/{schema,sqlite-store}.ts                                     |
|      * STRICT tables: checkpoints, telemetry_events_seen (additive!)            |
|      * zero stmt.close(); BEGIN IMMEDIATE; foreign_keys=1; defensive=true       |
|  - adapters/telemetry/redactor.ts                                               |
|      * SSOT reusing redactMessage/redactValue from src/contracts/exit-codes.ts  |
|  - adapters/telemetry/telemetry-ndjson.ts                                       |
|      * append-only NDJSON (LF), O_APPEND + fsyncSync + ftruncateSync rollback   |
|      * idempotent event_id dedup via SqliteStorePort                            |
|  - adapters/blob/atomic-blob-store.ts                                           |
|      * BL-R2-10: ntfs_retry_count, put_total, put_dedup_hits                    |
+---------------------------------------------------------------------------------+
```

### Data Flow — `checkpoint` & `restore` (`AE-07`)

```text
[session checkpoint --json]
  1. Parse args + read JSON (lstatSync, <= 10 MiB, reject symlink/UNC) [exit 2]
  2. Ajv2020 strict validate themis.TaskAuthorization/v3 [exit 2 if invalid/v2]
  3. Validate injectable --now (ISO-8601 UTC) [exit 2 if malformed]
  4. mutex.runExclusive(session_id):
     a. Load session (missing OR scope != req.scope -> exit 6, no leak) [BL-R2-09]
     b. Revalidate authorization: active + not expired + scope == session.scope [exit 3]
     c. Check CAS: expected_revision === session.revision [exit 4]
     d. Read context_items + window_states (default initial if absent)
     e. Compute canonical context_items_digest + checkpoint_digest (sha256)
     f. Redact snapshot metadata (zero raw secrets persisted)
     g. BEGIN IMMEDIATE -> INSERT INTO checkpoints (+ optional MetricEvent) -> COMMIT
  5. Emit CheckpointResult JSON on stdout (exit 0, stderr='')

[session restore --json]
  1. Parse args + read JSON (lstatSync, <= 10 MiB, reject symlink/UNC) [exit 2]
  2. Ajv2020 strict validate themis.TaskAuthorization/v3 [exit 2 if invalid/v2]
  3. Validate injectable --now & allow_side_effects (default false) [exit 2]
  4. mutex.runExclusive(checkpoint_id | session_id):
     a. Load checkpoint (missing OR requester.scope != cp.scope -> exit 6, no leak)
     b. Verify checkpoint_digest integrity (mismatch -> exit 3, corrupted)
     c. Revalidate auth:
        - status === 'revoked' -> exit 3 (authorization_revoked)
        - status === 'expired' OR issued_at > expires_at OR expires_at <= now -> exit 3 (authorization_expired)
        - auth.scope !== cp.scope -> exit 3 (scope_mismatch)
     d. Check material revision change:
        - auth.task_revision_digest !== cp.task_revision_digest -> exit 3 (revision_mismatch)
        - expected_revision !== undefined && expected_revision !== cp.revision -> exit 4 (CAS)
        - live session items digest !== cp.context_items_digest OR live prefix_digest !== cp.prefix_digest -> exit 3 (revision_mismatch)
     e. Side-effect guard: allow_side_effects === false -> skipped_side_effect_ids = cp.completed_side_effect_ids, side_effects_replayed = 0
     f. Restore atomically (no-op / state verify only; ZERO replay, ZERO mutation on any failure)
  5. Emit RestoreResult JSON on stdout (exit 0, stderr='')
```

---

## 2. External Validation (Context7 MCP + Node `v24.19.0` Probe)

### 2.1 Context7 MCP Findings

| Source | Finding | Design Impact |
| :--- | :--- | :--- |
| `/websites/nodejs_latest-v24_x_api` (`fs`) | On Windows, only `O_APPEND`, `O_CREAT`, `O_EXCL`, `O_RDONLY`, `O_RDWR`, `O_TRUNC`, `O_WRONLY` and `UV_FS_O_*` are supported (`O_NOFOLLOW` absent). | Guard `O_NOFOLLOW` conditionally (`typeof fsConstants.O_NOFOLLOW === 'number' ? fsConstants.O_NOFOLLOW : 0`) and enforce `lstatSync` + `realpathSync` containment on every path. |
| `/websites/nodejs_latest-v24_x_api` (`fs`) | `fs.fstatSync(fd)`, `fs.writeSync(fd, buf, offset, len)`, `fs.fsyncSync(fd)`, `fs.ftruncateSync(fd, len)` are all synchronous and available in Node 24. | Safe append-only NDJSON transaction: open `O_APPEND`, capture `prevSize = fstatSync(fd).size`, loop `writeSync` handling short writes, `fsyncSync(fd)`, commit SQLite `telemetry_events_seen`, and rollback with `ftruncateSync(fd, prevSize)` if SQLite commit fails. |
| `/websites/nodejs_latest-v24_x_api` (`process`, `perf_hooks`) | `process.memoryUsage()` returns `{ rss, heapTotal, heapUsed, external, arrayBuffers }` integers in bytes; `performance.now()` requires `performance` receiver and returns high-resolution ms. | Benchmark runner collects real `rss_bytes` / `heap_used_bytes` and `latency_ms` via `performance.now()` (or `"UNKNOWN"` when explicitly suppressed or unobservable). |
| `/open-telemetry/semantic-conventions-genai` | Official GenAI attribute/metric names include `gen_ai.usage.input_tokens`, `gen_ai.usage.cache_read.input_tokens`, `gen_ai.client.inference.operation.{input,output}_tokens`. **Note:** OTel `v0.1.0` suggests `0` when token usage is missing — **Aether `AE-08` explicitly overrides this with `"UNKNOWN"`** (never fabricated `0`). | Expose OTel semantic mapping strictly as documentation and an additive `otel_mapping` block in `aether.BenchmarkReport/v1` — **never** pollute the frozen `aether.MetricEvent/v1` schema. |

### 2.2 Node.js `v24.19.0` Live Probe (Windows 11)

Executed read-only probe against `:memory:` with `enableForeignKeyConstraints: true, defensive: true, allowUnknownNamedParameters: false`:
- `node`: `v24.19.0`, `sqlite`: `3.53.3`
- `stmtCloseType`: `"undefined"` (rule maintained: **zero** `stmt.close()`)
- `oNoFollowType`: `"undefined"` (conditional guard mandatory)
- `oAppendType`: `"number"`, `perfNow`: `"number"`, `rssBytes`/`heapUsedBytes`: integers
- `ddlOk`: `true` for both `checkpoints` and `telemetry_events_seen` `STRICT` tables and indexes.

---

## 3. Inline Architectural Decisions (ADRs)

### Decision 1: Keep `contracts/` Frozen at 9 Schemas; Validate Additive R4 Shapes in `src/application/r4-schemas.ts`

| Attribute | Value |
| :--- | :--- |
| **Status** | Accepted |
| **Date** | `2026-12-23` |

**Context:** `tests/conformance/schemas.test.ts` asserts `expect(registry.list()).toHaveLength(9)` and `expect(validFiles).toHaveLength(9)`. All 9 schemas in `contracts/` have `additionalProperties: false`.

**Choice:** Do **not** modify any of the 9 frozen schemas in `contracts/` and do **not** add entries to `manifest.yaml`'s `contracts:` array. Validate `aether.MetricEvent/v1` and `themis.TaskAuthorization/v3` through the existing `ContractValidator` + `SchemaRegistry`. Define additive Draft 2020-12 JSON schemas for `aether.CheckpointResult/v1`, `aether.RestoreResult/v1`, and `aether.BenchmarkReport/v1` inside `src/application/r4-schemas.ts` (compiled lazily with `Ajv2020` strict mode, mirroring how R2 handles `aether.OutputOffloadResult/v1` and `aether.WindowInspectReport/v1`).

**Rationale:** Zero regression risk to R0 conformance tests or `doctor --strict-compile`, while still delivering strict Draft 2020-12 validation on every R4 output and preserving `additionalProperties: false` on `aether.MetricEvent/v1`.

**Alternatives Rejected:**
1. Adding new files to `contracts/` and `manifest.yaml` — rejected because it breaks `tests/conformance/schemas.test.ts` (`toHaveLength(9)`) and adds cold-start schema parsing overhead to non-R4 commands.
2. Adding `otel` / `ntfs_retry_count` fields inside `aether.MetricEvent/v1` — rejected because it violates `additionalProperties: false` and the R0 contract freeze.

**Consequences:** R0/R1/R2 contracts remain byte-identical; additive R4 reports are strictly typed and Ajv-validated without polluting `contracts/`.

---

### Decision 2: Unified Non-Leaking Exit Code Matrix (`BL-R2-09`)

| Condition | Exit Code | Symbol | `stdout` | `stderr` | Mutates State? |
| :--- | :---: | :--- | :--- | :--- | :---: |
| Invalid schema / version (`TaskAuthorization/v2`), malformed JSON, unknown flag, bad `--now`, file > 10 MiB / symlink | `2` | `INVALID_SCHEMA_OR_ARGS` | Empty | JSON (redacted) | No |
| Missing `session_id`/`checkpoint_id` **OR** requester `scope !== resource.scope` (`window`, `session checkpoint`, `session restore`) | `6` | `OPERATIONAL_FAILURE` | Empty | JSON (redacted, generic non-leaking msg) | No |
| `authorization.status === 'revoked'` (even with warm cache) | `3` | `BLOCKED_REQUIRED_CONTEXT` | JSON (`reason: "authorization_revoked"`, `side_effects_replayed: 0`) | Empty | No |
| `authorization.status === 'expired'` OR `issued_at > expires_at` OR `Date.parse(expires_at) <= Date.parse(now)` | `3` | `BLOCKED_REQUIRED_CONTEXT` | JSON (`reason: "authorization_expired"`, `side_effects_replayed: 0`) | Empty | No |
| `authorization.scope !== checkpoint.scope` (after requester owns checkpoint) | `3` | `BLOCKED_REQUIRED_CONTEXT` | JSON (`reason: "scope_mismatch"`, `side_effects_replayed: 0`) | Empty | No |
| Material revision change (`task_revision_digest` mismatch, live `context_items_digest`/`prefix_digest` mismatch, or tampered `checkpoint_digest`) | `3` | `BLOCKED_REQUIRED_CONTEXT` | JSON (`reason: "revision_mismatch" \| "prefix_digest_mismatch" \| "checkpoint_digest_corrupted"`, `side_effects_replayed: 0`) | Empty | No |
| `expected_revision !== current_revision` (CAS) | `4` | `CAS_REVISION_CONFLICT` | JSON (`status: "conflict"`, `side_effects_replayed: 0`) | Empty | No |
| SQLite / NDJSON / FS I/O error | `6` | `OPERATIONAL_FAILURE` | Empty | JSON (redacted) | No (rollback) |

**Rationale:** Aligns `window inspect|maintain` and `session checkpoint|restore` with `output-restore.ts`'s existing non-leaking **exit `6`** pattern, removing the `6` vs `2` existence oracle across scopes while keeping legitimate domain blocks (`authorization_revoked`, `authorization_expired`, `revision_mismatch`, `scope_mismatch`) auditable on `stdout` (`exit 3`).

---

### Decision 3: NDJSON Append Durability & Rollback on SQLite Dedup Failure

| Attribute | Value |
| :--- | :--- |
| **Status** | Accepted |
| **Date** | `2026-12-23` |

**Context:** Open Question in `DEFINE_R4` — what happens if NDJSON write succeeds and SQLite `telemetry_events_seen` insert fails (or vice versa)?

**Choice:**
1. Validate event against `aether.MetricEvent/v1` (strict Ajv 2020-12) and apply `redactMetricEvent()` (reusing `redactMessage` SSOT).
2. Compute canonical `event_digest = sha256(canonicalJson(event))`.
3. Fast-path check: `store.hasTelemetryEvent(event.event_id)`. If true, return `{ written: false, deduplicated: true, event_id, event_digest, line_bytes: 0 }`.
4. Ensure target directory and file safety (`assertNotUnc`, reject symlinks via `lstatSync`, verify `realpathSync` containment of parent dir; reject paths ending in `\`/`/` or existing non-regular files).
5. Open file with `O_WRONLY | O_CREAT | O_APPEND | noFollowFlag` (`0o600`), record `prevSize = fstatSync(fd).size`, write full UTF-8 line + `\n` (LF) via `writeAllSync`, call `fsyncSync(fd)`.
6. Record `event_id` in SQLite (`INSERT INTO telemetry_events_seen (...)` inside `BEGIN IMMEDIATE`, ignoring duplicate PK conflict by rolling back the appended bytes via `ftruncateSync(fd, prevSize)` + `fsyncSync(fd)` and returning `deduplicated: true`!).
7. On any I/O or SQLite error during step 6, best-effort `ftruncateSync(fd, prevSize)` + `fsyncSync(fd)` and close `fd` in `finally`.

**Rationale:** Zero dependencies, safe on Windows NTFS and POSIX, survives process crashes without duplicate rows or partial lines, and preserves cross-process idempotency.

**Consequences:** Slight cost of one `fsyncSync` per unique event (negligible for local CLI telemetry; repeated `event_id` hits SQLite fast path with zero FS write).

---

### Decision 4: `"UNKNOWN"` Explicit Semantics (Never Fabricated `0`)

All `ObservableInt` / `ObservableNumber` fields (`cache_read`, `cache_write`, `latency_ms`, `restore_count`) use a single pure helper:

```ts
export type ObservableValue = number | 'UNKNOWN';

export function toObservableInt(value: number | null | undefined): number | 'UNKNOWN' {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 'UNKNOWN';
  return Math.trunc(value);
}

export function toObservableNumber(value: number | null | undefined): number | 'UNKNOWN' {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return 'UNKNOWN';
  return value;
}
```

- Observed `0` (e.g., `restore_count: 0` when zero restores happened) stays `0`.
- Absent / `undefined` / `null` / `NaN` / negative / unobservable value becomes literally `"UNKNOWN"`.
- In `aether.BenchmarkReport/v1`, `memory.rss_bytes` and `memory.heap_used_bytes` also use `ObservableInt` (real `process.memoryUsage()` integers or `"UNKNOWN"` if unavailable).

---

### Decision 5: OpenTelemetry GenAI Mapping (Outside `aether.MetricEvent/v1`)

| Aether Field (`MetricEvent/v1` / `BenchmarkReport/v1`) | OpenTelemetry Semantic Attribute / Metric | Policy When Unobservable |
| :--- | :--- | :--- |
| `session_id` | `gen_ai.conversation.id` / `session.id` | Required string |
| `active_tokens` | `gen_ai.usage.input_tokens` | Always observed (`int >= 0`, `D3`) |
| `lacuna_tokens` | `aether.window.lacuna_free_tokens` | Always observed (`int >= 0`, `D3`) |
| `cache_read` | `gen_ai.usage.cache_read.input_tokens` | `"UNKNOWN"` *(overrides OTel `0` default)* |
| `cache_write` | `gen_ai.usage.cache_creation.input_tokens` | `"UNKNOWN"` *(overrides OTel `0` default)* |
| `latency_ms` | `aether.operation.duration_ms` | `"UNKNOWN"` when unobservable |
| `restore_count` | `aether.output.restore_count` | `"UNKNOWN"` when unobservable |
| `scope.workspace_id` / `project_id` / `role` | `aether.scope.{workspace_id,project_id,role}` | Required strings |
| `ntfs_retry_count` *(BenchmarkReport only)* | `aether.blob.ntfs_retry_count` | Observed `int >= 0` (`BL-R2-10`) |
| `dedup_hit_rate` *(BenchmarkReport only)* | `aether.blob.dedup_hit_rate` | `number` in `[0, 1]` or `"UNKNOWN"` when `put_total === 0` |
| `memory.{rss_bytes,heap_used_bytes}` *(BenchmarkReport only)* | `process.memory.usage` | Observed `int >= 0` or `"UNKNOWN"` |

---

## 4. Additive SQLite `STRICT` DDL

Appended to `INIT_SCHEMA_SQL` in `src/adapters/sqlite/schema.ts` — **zero** alteration to `sessions`, `context_items`, `projections`, `window_states`, `artifacts`, or `artifacts_fts`:

```sql
-- Round 4: snapshots determinísticos de continuidade de sessão (AE-07)
CREATE TABLE IF NOT EXISTS checkpoints (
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

CREATE INDEX IF NOT EXISTS idx_checkpoints_scope_session_rev
  ON checkpoints (workspace_id, project_id, session_id, revision DESC);

-- Round 4: deduplicação idempotente durável de eventos aether.MetricEvent/v1 (AE-08)
CREATE TABLE IF NOT EXISTS telemetry_events_seen (
  event_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  event_digest TEXT NOT NULL CHECK (length(event_digest) = 71),
  recorded_at TEXT NOT NULL
) STRICT;

CREATE INDEX IF NOT EXISTS idx_telemetry_seen_scope_session
  ON telemetry_events_seen (workspace_id, project_id, session_id);
```

- All digest columns enforce `length(...) = 71` (`sha256:` + 64 lowercase hex chars).
- Validated empirically on Node.js `v24.19.0` / SQLite `3.53.3`.
- Zero `stmt.close()`; close solely via `db.close()`.

---

## 5. `BL-R2-*` Backlog Closure (12/12 Accounted For)

### Included in Round 4 (`6/6`)

| ID | File(s) | Exact Implementation |
| :--- | :--- | :--- |
| **`BL-R2-01`** | `src/domain/state-machine.ts`, `src/application/{window-control,compose}.ts` | Add optional `previousCompactionReason?: CompactionReason \| null` to `WindowStateEvaluationInput`. In branch 7 (staying in `COMPACTION`), return `previousCompactionReason ?? (l3Exhausted && usedTokens > thresholds.soft_ceiling ? 'l3_exhausted_at_safe_boundary' : 'l0_l1_prefix_saturated')` instead of hardcoded `'l0_l1_prefix_saturated'`. Thread `storedWindow?.compaction_reason ?? null` from callers. |
| **`BL-R2-04`** | `src/cli/shared.ts`, `src/cli/commands/{output,window,session,benchmark}.ts`, `src/cli/index.ts` | Extract `resolveDbPath`, `resolveBlobDir`, `buildScope`, `parseIntFlag`, `parseFloatFlag`, `readRegularFileOrStdin` (`lstatSync`, reject symlinks/UNC, size cap `<= 10 MiB`), `parseJsonFileOrStdin`, `emitJsonOutput`. Reuse across `output`, `window`, `session`, and `benchmark`. |
| **`BL-R2-05`** | `src/ports/sqlite-store.ts`, `src/adapters/sqlite/sqlite-store.ts`, `src/application/{compose,admit}.ts` | Add optional `storedWindowState?: Omit<StoredWindowState, 'updated_at'>` to `CommitAdmissionInput`. Return `stateEval` from `composeProjection` (`kind: 'ok'`). In `admitContext`, build `storedWindowState` preserving `cwnd_l3`/`ssthresh_l3` (initial from `createInitialTcpWindowState` if absent) and upsert `window_states` inside `commitAdmission`'s `BEGIN IMMEDIATE` transaction. |
| **`BL-R2-07`** | `src/cli/commands/{context-admit,contracts-validate}.ts` | Replace `statSync` with `lstatSync` and reject `stats.isSymbolicLink() \|\| !stats.isFile()` for parity with `output`, `window`, `session`, and `benchmark`. |
| **`BL-R2-09`** | `src/application/{window-control,checkpoint,restore}.ts` | Unify missing-resource and cross-scope-requester lookups to `ProcessError(EXIT_CODES.OPERATIONAL_FAILURE, 'OPERATIONAL_FAILURE', ...)` (exit `6`) with identical non-leaking message (zero existence oracle). Keep `authorization.scope !== checkpoint.scope` as `DomainDecisionError` exit `3` (`scope_mismatch`). |
| **`BL-R2-10`** | `src/ports/blob-store.ts`, `src/adapters/blob/atomic-blob-store.ts` | Add optional `getStats?(): BlobStoreStats` returning `{ put_total, put_dedup_hits, ntfs_retry_count, dedup_hit_rate }` (`dedup_hit_rate` is `number \| 'UNKNOWN'` when `put_total === 0`). Increment `ntfs_retry_count` on every `EPERM`/`EBUSY` retry, `put_total` on every `put()`, and `put_dedup_hits` on every deduplicated hit. |

### Explicitly Deferred to Round 3 / Wave 2 (`6/6`)

`BL-R2-06` (`fixture-providers.ts` ancestor `realpathSync`), `BL-R2-11` (`aether output gc`), `BL-R2-12` (programmatic `maxBytes` option), `BL-R2-13` (move `buildSafeFts5Query`/`ProcessError` out of `src/ports/`), `BL-R2-14` (lazy `AtomicBlobStore` instantiation & `engine`/`engines` cleanup in R2 commands), `BL-R2-15` (share `PY_PASSED_RE`/`HEADER_META_RE` in `output-filter/`).

---

## 6. Key Code Patterns (Copy-Paste Ready)

### 6.1 Domain Authorization & Canonical Digests (`src/domain/authorization.ts`)

```ts
import { createHash } from 'node:crypto';
import { isScopeEqual, type AdmittedContextItem, type ScopeRef } from './layers.js';
import { canonicalizeJson, compareCodeUnits } from './prefix-stability.js';

export type TaskAuthorizationStatus = 'active' | 'revoked' | 'expired';

export interface TaskAuthorizationPayload {
  readonly schema: 'themis.TaskAuthorization/v3';
  readonly authorization_id: string;
  readonly task_id: string;
  readonly task_revision_digest: string;
  readonly scope: ScopeRef;
  readonly status: TaskAuthorizationStatus;
  readonly issued_at: string;
  readonly expires_at: string;
}

export type AuthBlockReason =
  | 'authorization_revoked'
  | 'authorization_expired'
  | 'scope_mismatch'
  | 'revision_mismatch'
  | 'prefix_digest_mismatch'
  | 'checkpoint_digest_corrupted';

export type AuthRevalidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: AuthBlockReason; readonly message: string };

export function sha256Prefixed(input: string): string {
  return `sha256:${createHash('sha256').update(input, 'utf8').digest('hex')}`;
}

export function computeContextItemsDigest(items: readonly AdmittedContextItem[]): string {
  const canonical = [...items]
    .sort((a, b) => compareCodeUnits(a.layer, b.layer) || a.position - b.position || compareCodeUnits(a.item_id, b.item_id))
    .map((item) => ({
      item_id: item.item_id,
      layer: item.layer,
      position: item.position,
      ref: item.ref,
      digest: item.digest,
      tokens: item.tokens,
      mode: item.mode,
    }));
  return sha256Prefixed(canonicalizeJson(canonical));
}

export function normalizeSideEffectIds(ids: readonly string[] | undefined): readonly string[] {
  if (!ids || ids.length === 0) return [];
  const unique = new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0));
  return [...unique].sort(compareCodeUnits);
}

export function revalidateAuthorization(params: {
  readonly authorization: TaskAuthorizationPayload;
  readonly expectedScope: ScopeRef;
  readonly expectedTaskRevisionDigest?: string;
  readonly nowIso: string;
}): AuthRevalidationResult {
  const { authorization, expectedScope, expectedTaskRevisionDigest, nowIso } = params;
  if (authorization.status === 'revoked') {
    return { ok: false, reason: 'authorization_revoked', message: 'TaskAuthorization/v3 revogada; restore bloqueado mesmo com cache quente.' };
  }
  if (authorization.status === 'expired') {
    return { ok: false, reason: 'authorization_expired', message: 'TaskAuthorization/v3 marcada como expirada.' };
  }
  const nowMs = Date.parse(nowIso);
  const issuedMs = Date.parse(authorization.issued_at);
  const expiresMs = Date.parse(authorization.expires_at);
  if (!Number.isFinite(nowMs) || !Number.isFinite(issuedMs) || !Number.isFinite(expiresMs)) {
    return { ok: false, reason: 'authorization_expired', message: 'Timestamps de autorização ou relógio inválidos.' };
  }
  if (issuedMs > expiresMs || expiresMs <= nowMs) {
    return { ok: false, reason: 'authorization_expired', message: 'TaskAuthorization/v3 expirada para o instante de revalidação.' };
  }
  if (!isScopeEqual(authorization.scope, expectedScope)) {
    return { ok: false, reason: 'scope_mismatch', message: 'Escopo da TaskAuthorization/v3 diverge do escopo do checkpoint/sessão.' };
  }
  if (
    expectedTaskRevisionDigest !== undefined &&
    authorization.task_revision_digest !== expectedTaskRevisionDigest
  ) {
    return { ok: false, reason: 'revision_mismatch', message: 'Mudança material de task_revision_digest entre checkpoint e restore; revalidação obrigatória.' };
  }
  return { ok: true };
}
```

### 6.2 `TelemetrySink` Port (`src/ports/telemetry-sink.ts`)

```ts
import type { ScopeRef } from '../domain/layers.js';

export type ObservableInt = number | 'UNKNOWN';
export type ObservableNumber = number | 'UNKNOWN';

export interface MetricEventV1 {
  readonly schema: 'aether.MetricEvent/v1';
  readonly event_id: string;
  readonly session_id: string;
  readonly timestamp: string;
  readonly active_tokens: number;
  readonly lacuna_tokens: number;
  readonly cache_read: ObservableInt;
  readonly cache_write: ObservableInt;
  readonly latency_ms: ObservableNumber;
  readonly restore_count?: ObservableInt;
  readonly scope: ScopeRef;
}

export interface TelemetryEmitResult {
  readonly event_id: string;
  readonly event_digest: string;
  readonly written: boolean;
  readonly deduplicated: boolean;
  readonly line_bytes: number;
  readonly path: string;
}

export interface TelemetrySinkPort {
  emit(event: MetricEventV1): TelemetryEmitResult;
}
```

### 6.3 `redactor.ts` (`src/adapters/telemetry/redactor.ts`)

Reuses `redactMessage`, `redactValue`, and `SECRET_KEY_PATTERN` from `src/contracts/exit-codes.ts` (**SSOT — zero divergent regex copies**):

```ts
import { SECRET_KEY_PATTERN, redactMessage, redactValue } from '../../contracts/exit-codes.js';
import type { MetricEventV1 } from '../../ports/telemetry-sink.js';

export { SECRET_KEY_PATTERN, redactMessage, redactValue };

export function redactMetricEvent(event: MetricEventV1): MetricEventV1 {
  const base: MetricEventV1 = {
    schema: 'aether.MetricEvent/v1',
    event_id: redactMessage(event.event_id),
    session_id: redactMessage(event.session_id),
    timestamp: event.timestamp,
    active_tokens: event.active_tokens,
    lacuna_tokens: event.lacuna_tokens,
    cache_read: event.cache_read,
    cache_write: event.cache_write,
    latency_ms: event.latency_ms,
    scope: {
      workspace_id: redactMessage(event.scope.workspace_id),
      project_id: redactMessage(event.scope.project_id),
      role: redactMessage(event.scope.role),
    },
  };
  if (event.restore_count !== undefined) {
    return { ...base, restore_count: event.restore_count };
  }
  return base;
}
```

> **Note on `exit-codes.ts` vs `scripts/check-secrets.mjs`:** All 7 rules from `check-secrets.mjs` (`private-key-header`, `aws-access-key-id`, `github-classic-token`, `github-fine-grained-token`, `slack-token`, `google-api-key`, `openai-style-key`) plus `Authorization`/`Proxy-Authorization` (`Basic`/`Digest`/`Token`/`Bearer`), `cookie`/`set-cookie`, `x-api-key`, `SECRET_KEY_PATTERN`, and `://user:pass@` are already covered in `src/contracts/exit-codes.ts`.

### 6.4 Benchmark Report Contract (`aether.BenchmarkReport/v1`)

Fields validated strictly via `Ajv2020` in `src/application/r4-schemas.ts` (`additionalProperties: false`):
- `schema`: `"aether.BenchmarkReport/v1"`
- `run_timestamp`: ISO-8601 UTC (`--now` injectable)
- `determinism`: `"D3"`
- `workload_fixtures`: list of fixture basenames processed (`pytest-fail.log`, `tsc-fail.log`, `git-diff.log`, `session-pressure-01.json`, `session-revocation-02.json`)
- `metrics`:
  - `active_tokens`: `int >= 0`
  - `lacuna_tokens`: `int >= 0`
  - `cache_read`: `ObservableInt` (defaults to `"UNKNOWN"` in D3 fixture run)
  - `cache_write`: `ObservableInt` (defaults to `"UNKNOWN"` in D3 fixture run)
  - `restore_count`: `ObservableInt` (`int >= 0` observed or `"UNKNOWN"`)
  - `restore_rate`: `ObservableNumber` (`[0, 1]` or `"UNKNOWN"`)
  - `latency_ms`: `ObservableNumber` (total `performance.now()` delta or `"UNKNOWN"`)
  - `stage_latency_ms`: `{ admit, filter_snip, filter_rtk, checkpoint, restore }` (each `ObservableNumber`)
  - `memory`: `{ rss_bytes: ObservableInt, heap_used_bytes: ObservableInt }`
  - `output_reduction`: `{ snip: { raw_tokens, filtered_tokens, reduction_ratio }, rtk: { raw_tokens, filtered_tokens, reduction_ratio } }`
  - `dedup_hit_rate`: `ObservableNumber` (from `AtomicBlobStore.getStats()`)
  - `ntfs_retry_count`: `int >= 0` (from `AtomicBlobStore.getStats()`)
  - `revocation_blocked`: `boolean` (must be `true` on `session-revocation-02.json`)
  - `side_effects_replayed`: `0`
- `otel_mapping`: compact dictionary mapping Aether fields to OTel semantic convention names (Section 3, Decision 5).
- `telemetry_events_emitted`: `int >= 0` (when `--telemetry-path` is passed, NDJSON validated against `aether.MetricEvent/v1`).

---

## 7. CLI Interface & Lazy Routing (`< 500ms`)

New commands wired via dynamic `await import(...)` in `src/cli/index.ts` (zero eager imports of `node:sqlite`, `Ajv2020`, `telemetry-ndjson`, `AtomicBlobStore`, or `benchmark`):

| Command | Flags | Output | Exit Codes |
| :--- | :--- | :--- | :--- |
| `aether session checkpoint <payload-file\|->` | `--db <path>`, `--now <iso>`, `--telemetry-path <path>`, `--json` | `aether.CheckpointResult/v1` | `0`, `2`, `3`, `4`, `6` |
| `aether session restore <payload-file\|->` | `--db <path>`, `--now <iso>`, `--telemetry-path <path>`, `--json` | `aether.RestoreResult/v1` | `0`, `2`, `3`, `4`, `6` |
| `aether benchmark run` | `--fixtures-dir <path>`, `--now <iso>`, `--telemetry-path <path>`, `--output <path>`, `--json` | `aether.BenchmarkReport/v1` | `0`, `2`, `6` |

- `manifest.yaml`: bump `cli_version` only on `/ship` (keep `0.3.0` during `/build`, matching R2 pattern) and add `active_r4:` with `"session checkpoint|restore"` and `"benchmark run"`, removing them from `planned:` (leaving only `"ctx read"` for `R3`).
- `src/cli/commands/describe.ts` & `src/contracts/registry.ts`: add optional `active_r4?: readonly ManifestCommandEntry[]` to `commands`.
- `src/cli/commands/help.ts`: add topics `'session'`, `'session checkpoint'`, `'session restore'`, `'benchmark'`, `'benchmark run'`.
- `package.json`: add `"verify:r4": "npm run typecheck && npm run build && npm run test"`.
- `scripts/run-gate.mjs`: add `runR4Smokes()` covering `session checkpoint --json`, `session restore --json`, and `benchmark run --json` with SLA `< 500ms` (or sequential budget check for benchmark full workload — benchmark executes in isolated tempdir; keep SLA `< 500ms` strictly on `session checkpoint --json` and `session restore --json` plus startup check for `benchmark --help --json`, and validate `benchmark run --json` exit `0` + `stderr === ''` + determinism!).
- `.github/workflows/ci.yml`: run `npm run verify:r4` + `npm run verify` on both Linux and Windows Node 24 jobs.

---

## 8. File Manifest (Ordered Build Chunks)

### Chunk 1 — Domain, Ports & Additive SQLite DDL (`BL-R2-01`, `BL-R2-05`, `BL-R2-10`)

| # | File | Action | Purpose | Dependencies |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `src/domain/state-machine.ts` | Modify | `BL-R2-01`: preserve `previousCompactionReason` when staying in `COMPACTION` | None |
| 2 | `src/domain/authorization.ts` | Create | Pure `D3` `TaskAuthorization/v3` revalidation, `computeContextItemsDigest`, `sha256Prefixed`, `normalizeSideEffectIds`, `toObservableInt`/`toObservableNumber` | `layers.ts`, `prefix-stability.ts` |
| 3 | `src/ports/telemetry-sink.ts` | Create | `TelemetrySinkPort`, `MetricEventV1`, `ObservableInt`/`ObservableNumber`, `TelemetryEmitResult` | `layers.ts` |
| 4 | `src/ports/blob-store.ts` | Modify | `BL-R2-10`: `BlobStoreStats` + optional `getStats?()` on `BlobStorePort` | None |
| 5 | `src/ports/sqlite-store.ts` | Modify | `StoredCheckpoint`, `StoredTelemetryEventSeen`, `saveCheckpoint?`, `getCheckpoint?`, `getLatestCheckpointForSession?`, `hasTelemetryEvent?`, `recordTelemetryEvent?`, optional `storedWindowState` on `CommitAdmissionInput` (`BL-R2-05`) | `layers.ts`, `state-machine.ts` |
| 6 | `src/adapters/sqlite/schema.ts` | Modify | Additive `STRICT` tables `checkpoints` + `telemetry_events_seen` and indexes | None |
| 7 | `src/adapters/sqlite/sqlite-store.ts` | Modify | Implement checkpoint & telemetry dedup methods + `window_states` upsert inside `commitAdmission` (`BL-R2-05`), zero `stmt.close()` | 5, 6 |
| 8 | `src/adapters/blob/atomic-blob-store.ts` | Modify | `BL-R2-10`: track `put_total`, `put_dedup_hits`, `ntfs_retry_count` and expose `getStats()` | 4 |

### Chunk 2 — Telemetry Adapter, Redactor & Application Use Cases (`BL-R2-05`, `BL-R2-09`)

| # | File | Action | Purpose | Dependencies |
| :--- | :--- | :--- | :--- | :--- |
| 9 | `src/adapters/telemetry/redactor.ts` | Create | Reuse `redactMessage`/`redactValue`/`SECRET_KEY_PATTERN` SSOT + `redactMetricEvent()` | `exit-codes.ts`, 3 |
| 10 | `src/adapters/telemetry/telemetry-ndjson.ts` | Create | Append-only LF NDJSON writer (`O_APPEND` + `fsyncSync` + `ftruncateSync` rollback + conditional `O_NOFOLLOW` + `lstatSync`/`realpathSync`), Ajv strict validation, durable SQLite dedup by `event_id` | 3, 5, 9, `validator.ts` |
| 11 | `src/application/r4-schemas.ts` | Create | Strict Draft 2020-12 Ajv validators for additive `CheckpointResult/v1`, `RestoreResult/v1`, `BenchmarkReport/v1` (zero mutation to `contracts/`) | `ajv/dist/2020.js`, `ajv-formats` |
| 12 | `src/application/compose.ts` | Modify | Thread `previousCompactionReason` (`BL-R2-01`) and return `stateEval` for `window_states` persistence (`BL-R2-05`) | 1 |
| 13 | `src/application/admit.ts` | Modify | Persist `storedWindowState` in `commitAdmission` (`BL-R2-05`) | 5, 12 |
| 14 | `src/application/window-control.ts` | Modify | Thread `previousCompactionReason` (`BL-R2-01`) + unify cross-scope lookup to exit `6` (`BL-R2-09`) | 1, 5 |
| 15 | `src/application/checkpoint.ts` | Create | Deterministic `AE-07` checkpoint use case (CAS + auth check + digest + optional telemetry) | 2, 3, 5, 11, `session-mutex.ts` |
| 16 | `src/application/restore.ts` | Create | Deterministic `AE-07` restore use case (auth/revocation/expiry/scope/revision/digest reval, `allow_side_effects: false`, zero replay, zero mutation on failure) | 2, 3, 5, 11, `session-mutex.ts` |
| 17 | `src/application/benchmark.ts` | Create | Reproducible `AE-08` benchmark runner over F1-A fixtures (tokens, lacuna, `UNKNOWN` cache read/write, restore rate, latency, memory, `Snip`/`RTK`, dedup/retry, revocation check) | 2, 3, 4, 11, `admit.ts`, `checkpoint.ts`, `restore.ts` |

### Chunk 3 — CLI Shared Helpers, Commands, Governance & Docs (`BL-R2-04`, `BL-R2-07`)

| # | File | Action | Purpose | Dependencies |
| :--- | :--- | :--- | :--- | :--- |
| 18 | `src/cli/shared.ts` | Create | `BL-R2-04`: shared `lstatSync` file/stdin reader, JSON parser, `buildScope`, `parseIntFlag`, `parseFloatFlag`, `resolveDbPath`, `resolveBlobDir`, `validateNowIso`, `assertSafeOutputPath` | `exit-codes.ts` |
| 19 | `src/cli/commands/context-admit.ts` | Modify | `BL-R2-07`: `statSync` → `lstatSync` (reject symlink/non-regular file) | 18 |
| 20 | `src/cli/commands/contracts-validate.ts` | Modify | `BL-R2-07`: `statSync` → `lstatSync` (reject symlink/non-regular file) | 18 |
| 21 | `src/cli/commands/output.ts` | Modify | Reuse helpers from `src/cli/shared.ts` (`BL-R2-04`) | 18 |
| 22 | `src/cli/commands/window.ts` | Modify | Reuse helpers from `src/cli/shared.ts` (`BL-R2-04`) | 18 |
| 23 | `src/cli/commands/session.ts` | Create | DI wiring for `aether session checkpoint\|restore --json` | 7, 10, 15, 16, 18 |
| 24 | `src/cli/commands/benchmark.ts` | Create | DI wiring for `aether benchmark run --json` (ephemeral tempdir + optional `--output`/`--telemetry-path`) | 7, 8, 10, 17, 18 |
| 25 | `src/contracts/registry.ts` | Modify | Add optional `active_r4?: readonly ManifestCommandEntry[]` | None |
| 26 | `src/cli/commands/describe.ts` | Modify | Surface `active_r4` from `manifest.yaml` | 25 |
| 27 | `src/cli/commands/help.ts` | Modify | Add help topics for `session`, `session checkpoint`, `session restore`, `benchmark`, `benchmark run` | None |
| 28 | `src/cli/index.ts` | Modify | Lazy routing for `session` and `benchmark` (`< 500ms`) | 23, 24, 27 |
| 29 | `manifest.yaml` | Modify | Move `session checkpoint\|restore` & `benchmark run` into `active_r4` | None |
| 30 | `package.json` | Modify | Add `verify:r4` script | None |
| 31 | `scripts/run-gate.mjs` | Modify | Add `runR4Smokes()` (checkpoint/restore SLA `< 500ms` + benchmark determinism check) | 28 |
| 32 | `.github/workflows/ci.yml` | Modify | Run `verify:r4` + `verify` on Linux and Windows Node 24 | 30, 31 |
| 33 | `RUNBOOK_R4_CONTINUITY_TELEMETRY.md` | Create | Operational runbook for checkpoint/restore, revocation triage, NDJSON telemetry & benchmark baseline | All |

### Chunk 4 — Tests (Unit, Property, Integration & 4 Mandatory Negative Tests)

| # | File | Action | Purpose |
| :--- | :--- | :--- | :--- |
| 34 | `tests/unit/authorization-domain.test.ts` | Create | Unit tests for `authorization.ts`, `state-machine.ts` (`BL-R2-01`), `toObservableInt`/`toObservableNumber` (`AT-410`) |
| 35 | `tests/unit/telemetry-ndjson.test.ts` | Create | Append-only LF, Ajv strict `MetricEvent/v1`, dedup across instances/reopens (`AT-407`, `AT-408`), rollback on SQLite failure, dynamic-secret redaction (`AT-409`) |
| 36 | `tests/property/continuity-telemetry.property.test.ts` | Create | `fast-check` (`>= 100` runs): `authorization` status/expiry invariants, `checkpoint_digest` determinism, `UNKNOWN` never coerced to `0`, `event_id` idempotency, `redactor` invariant |
| 37 | `tests/integration/session-continuity.test.ts` | Create | Full CLI E2E: `AT-401..AT-406`, `AT-412` (exit `0/2/3/4/6`, cold start), `BL-R2-05` (`admit → checkpoint`), `BL-R2-07` (symlink rejection on R0/R1), `BL-R2-09` (cross-scope exit `6` parity) |
| 38 | `tests/integration/benchmark-run.test.ts` | Create | Full CLI E2E: `AT-411`, `BL-R2-10` (`ntfs_retry_count` & `dedup_hit_rate`), determinism across two runs with fixed `--now`, zero residual temp files |
| 39 | `tests/negative/r4-mandatory-negatives.test.ts` | Create | Dedicated suite for the **4 mandatory negative tests**: (#1) revoked `TaskAuthorization/v3` with warm cache (`session-revocation-02.json`); (#2) material revision change; (#3) **dynamically concatenated** synthetic secrets zero-leak in NDJSON/`stdout`/`stderr`; (#4) explicit `"UNKNOWN"` (never fabricated `0`) |

---

## 9. Testing Strategy & Security Guardrails

| Test Layer | Scope | Requirement |
| :--- | :--- | :--- |
| **Unit** | `authorization.ts`, `state-machine.ts` (`BL-R2-01`), `redactor.ts`, `telemetry-ndjson.ts`, `r4-schemas.ts`, `atomic-blob-store.ts` (`BL-R2-10`) | 100% deterministic, zero network, LF output |
| **Property (`fast-check`)** | Auth revalidation, digest stability, `ObservableInt`/`ObservableNumber`, `event_id` dedup, redaction invariants | `numRuns >= 100` per property |
| **Integration** | `aether session checkpoint\|restore --json`, `aether benchmark run --json`, cross-process NDJSON dedup, `BL-R2-04/05/07/09/10` | Real `runCli` + real subprocess smoke (`stderr === ''` on exit `0/3/4`, `stdout === ''` on exit `2/5/6`) |
| **4 Mandatory Negatives** | Revocation w/ warm cache, material revision mismatch, dynamic-secret redaction, explicit `"UNKNOWN"` | **ZERO static secret literals** — build every synthetic secret dynamically (`['ghp', '_', 'x'.repeat(36)].join('')`, `['AKIA', '0123456789ABCDEF'].join('')`, `['-----BEGIN ', 'PRIVATE KEY-----'].join('')`, etc.) so `node scripts/check-secrets.mjs` exits `0` |
| **Regression & Gate V9** | `tests/conformance` (`9` schemas intact), `62/62` R0/R1/R2 tests, TS strict (`src/` + `tests/`), zero `stmt.close()`, zero `../adapters/` or `node:sqlite` in `src/application/`, zero sibling Olimpo CLI imports | `npm run verify:r4; npm run verify` exit `0` |

### Environment & Hygiene Checklist
- [ ] LF line endings + single trailing newline in every created/modified file.
- [ ] Windows PowerShell 5.1 commands use `;` and `$LASTEXITCODE` (never `&&`/`||`).
- [ ] Every file strictly `<= 500 KB`.
- [ ] Zero `R3`/`R5`/`D2`/`graph.db`/daemon/OTLP-remote scope.
- [ ] Zero `git push` commands.
- [ ] `node scripts/check-secrets.mjs` exits `0` across all modified/created files.

---

## 10. Quality Gate Verification

- [x] Hexagonal architecture diagram & zero `../adapters/` or `node:sqlite` in `src/application/`.
- [x] Context7 MCP + Node `v24.19.0` SQLite `STRICT` live probe executed and recorded.
- [x] All 9 frozen schemas in `contracts/` preserved (`additionalProperties: false`).
- [x] All 6 selected `BL-R2-*` mapped with exact files and 6 deferred items recorded.
- [x] Deterministic `checkpoint` + `restore` + `telemetry_ndjson` + `redactor` + `benchmark` contracts complete.
- [x] Ordered file manifest (39 entries across 4 chunks) ready for `/build`.
- [x] Testing strategy covers unit, `fast-check >= 100`, integration, and 4 mandatory negative tests.
