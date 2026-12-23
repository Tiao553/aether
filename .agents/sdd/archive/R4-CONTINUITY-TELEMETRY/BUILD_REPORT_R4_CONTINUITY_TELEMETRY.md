# BUILD REPORT: `R4-CONTINUITY-TELEMETRY`

> Relatório de execução da Fase 3 (`/build`) do **Round 4 (`R4-CONTINUITY-TELEMETRY`)** — Onda 1 / **Fechamento Formal do MVP F1-A** (`100% D3`), cobrindo continuidade determinística (`checkpoint` + `restore` com revalidação `themis.TaskAuthorization/v3`, `AE-07`), telemetria append-only `aether.MetricEvent/v1` NDJSON deduplicada com *redaction* SSOT e `"UNKNOWN"` explícito, runner reproduzível `aether benchmark run --json` (`AE-08`), e fechamento dos `6` itens selecionados de backlog `BL-R2-*`.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R4-CONTINUITY-TELEMETRY` |
| **Date** | `2026-12-23` |
| **Author** | `build-agent` |
| **Status** | `✅ Shipped` *(2026-12-23, `v0.4.0-r4`)* |
| **DEFINE Source** | [DEFINE_R4_CONTINUITY_TELEMETRY.md](../features/DEFINE_R4_CONTINUITY_TELEMETRY.md) |
| **DESIGN Source** | [DESIGN_R4_CONTINUITY_TELEMETRY.md](../features/DESIGN_R4_CONTINUITY_TELEMETRY.md) |
| **Runbook** | [RUNBOOK_R4_CONTINUITY_TELEMETRY.md](./RUNBOOK_R4_CONTINUITY_TELEMETRY.md) |
| **Runtime** | Node.js `v24.19.0`, SQLite `3.53.3` (FTS5 nativo), Windows 11 / PowerShell 5.1 |

---

## Chunk Execution Log

| Chunk | Scope | Entries | Status |
| :--- | :--- | :---: | :---: |
| **Chunk 1** | Domain, Ports & Additive SQLite DDL (`state-machine.ts`, `authorization.ts`, `telemetry-sink.ts`, `blob-store.ts`, `sqlite-store.ts`, `schema.ts`, `sqlite-store.ts` adapter, `atomic-blob-store.ts`) | 8/8 | ✅ Passed |
| **Chunk 2** | Telemetry Adapter, Redactor, Additive R4 Schemas & Application Use Cases (`redactor.ts`, `telemetry-ndjson.ts`, `r4-schemas.ts`, `compose.ts`, `admit.ts`, `window-control.ts`, `checkpoint.ts`, `restore.ts`, `benchmark.ts`, + `tcp-aimd-window.ts`/`micro-fold.ts` para propagação `BL-R2-01`) | 9/9 (+2 propagação) | ✅ Passed |
| **Chunk 3** | CLI Shared Helpers, Commands, Routing, Manifest, CI & Runbook (`shared.ts`, `context-admit.ts`, `contracts-validate.ts`, `output.ts`, `window.ts`, `session.ts`, `benchmark.ts`, `registry.ts`, `describe.ts`, `help.ts`, `index.ts`, `manifest.yaml`, `package.json`, `scripts/run-gate.mjs`, `.github/workflows/ci.yml`, `RUNBOOK_R4_CONTINUITY_TELEMETRY.md`) | 16/16 | ✅ Passed |
| **Chunk 4** | Tests — Unit, Property (`fast-check >= 100`), Integration & 4 Mandatory Negative Tests (`authorization-domain.test.ts`, `telemetry-ndjson.test.ts`, `continuity-telemetry.property.test.ts`, `session-continuity.test.ts`, `benchmark-run.test.ts`, `r4-mandatory-negatives.test.ts`) | 6/6 | ✅ Passed |

---

## Deviations & Fixes Discovered During Build

1. **Bug real Windows (`O_APPEND` + `ftruncateSync`):** em Node.js `v24.19.0` no Windows 11, `fs.ftruncateSync(fd, prevSize)` sobre descritor aberto com `O_APPEND` retorna `EPERM`. Corrigido em `src/adapters/telemetry/telemetry-ndjson.ts` com método `rollbackAppend()` que tenta `ftruncateSync` + `fsyncSync` + `closeSync` (POSIX TOCTOU-free) e realiza fallback seguro para `closeSync` + `truncateSync(safeTarget, prevSize)` no Windows.
2. **Validação estrita antes da redação (`additionalProperties: false`):** em `TelemetryNdjsonSink.emit()`, movida a validação `aether.MetricEvent/v1` (Ajv 2020-12 strict) para **antes** de `redactMetricEvent()` (além de revalidar após redação), evitando que campos extras proibidos fossem silenciosamente descartados em vez de rejeitados com exit `2`.
3. **Propagação `BL-R2-01`:** além de `state-machine.ts`, `compose.ts` e `window-control.ts`, `previous_compaction_reason` foi propagado em `src/domain/tcp-aimd-window.ts` e `src/application/micro-fold.ts` para manter integridade do fluxo `window maintain`/`window inspect`.
4. **Escopo exato (`role`) em `AE-07`:** `src/domain/layers.ts::isScopeEqual` compara apenas `(workspace_id, project_id)` (preservado para compatibilidade R1/R2); `src/domain/authorization.ts::isExactScopeEqual` compara `(workspace_id, project_id, role)` conforme `AT-405`.
5. **Ajuste de fixture de teste:** `tests/unit/authorization-domain.test.ts` ajustou `input_limit` de `1000` para `2048` (mínimo válido de `computeBudgetLimits` é `1024`).

---

## `BL-R2-*` Backlog Status

| ID | Status | Implementation Evidence |
| :--- | :---: | :--- |
| **`BL-R2-01`** | ✅ Closed | `src/domain/state-machine.ts`, `src/domain/tcp-aimd-window.ts`, `src/application/{compose,micro-fold,window-control}.ts` + teste unitário em `tests/unit/authorization-domain.test.ts` |
| **`BL-R2-04`** | ✅ Closed | `src/cli/shared.ts` extraído e reutilizado em `output.ts`, `window.ts`, `session.ts` e `benchmark.ts` |
| **`BL-R2-05`** | ✅ Closed | `window_states` persistido na transação `BEGIN IMMEDIATE` de `commitAdmission` (`src/application/admit.ts`, `src/adapters/sqlite/sqlite-store.ts`) + verificado em `tests/integration/session-continuity.test.ts` |
| **`BL-R2-07`** | ✅ Closed | `statSync` → `lstatSync` + rejeição de symlinks em `src/cli/commands/{context-admit,contracts-validate}.ts` + `tests/integration/session-continuity.test.ts` |
| **`BL-R2-09`** | ✅ Closed | Lookup ausente/cross-scope unificado em exit `6` não-vazador em `window-control.ts`, `checkpoint.ts`, `restore.ts` + `tests/integration/session-continuity.test.ts` |
| **`BL-R2-10`** | ✅ Closed | `BlobStoreStats` (`put_total`, `put_dedup_hits`, `ntfs_retry_count`, `dedup_hit_rate`) em `src/ports/blob-store.ts` e `src/adapters/blob/atomic-blob-store.ts` + `tests/integration/benchmark-run.test.ts` |
| **`BL-R2-06, 11..15`** | ⏸ Deferred (R3) | Mantidos explicitamente fora do escopo do Round 4 conforme `DEFINE_R4` / `DESIGN_R4` |

---

## Verification Evidence (`[direct/pass]`)

### 1. `npm run verify:r4`
- `tsc --noEmit` (`src/`) — **0 erros**
- `tsc -p tsconfig.test.json --noEmit` (`tests/`) — **0 erros**
- `tsc` build (`dist/`) — **0 erros**
- `vitest run` — **`22/22` suítes, `86/86` testes PASS** (`62` R0/R1/R2 + `24` novos R4 em `3.50s`)

### 2. `npm run verify` (`scripts/run-gate.mjs verify`)
- `doctor --json --strict-compile OK` (`stderr=''`, `node=v24.19.0`, `sqlite=3.53.3`, `contracts=9`)
- `context admit --json OK` (`stderr=''`, `elapsed=336ms < 500ms`)
- `output offload --json OK` (`stderr=''`, `elapsed=172ms < 500ms`)
- `output filter --json OK` (`stderr=''`, `elapsed=163ms < 500ms`)
- `output restore --json OK` (`stderr=''`, `elapsed=149ms < 500ms`)
- `window inspect --json OK` (`stderr=''`, `elapsed=145ms < 500ms`)
- `window maintain --json OK` (`stderr=''`, `elapsed=150ms < 500ms`)
- `session checkpoint --json OK` (`stderr=''`, `elapsed=338ms < 500ms`)
- `session restore --json OK` (`stderr=''`, `elapsed=337ms < 500ms`)
- `benchmark run --json OK` (`stderr=''`, `elapsed=509ms`, `revocation_blocked=true`)

### 3. Security, Hygiene & Architectural Scans
- `node scripts/check-secrets.mjs` (todos os **44** arquivos criados/modificados, incluindo subdiretórios untracked): **exit `0`**
- CRLF: **`0`** | Missing trailing LF: **`0`** | Files `> 500 KB`: **`0`** | Runtime junk (`.db`, `.ndjson`, `.tmp`): **`0`**
- Imports proibidos em `src/application/` (`../adapters/` ou `node:sqlite`): **`0`**
- Chamadas `stmt.close()`: **`0`** | `localeCompare()`: **`0`** | `TODO`/`FIXME` em `src/`: **`0`**
- `O_NOFOLLOW`: **100% protegido** com guarda condicional (`typeof fsConstants.O_NOFOLLOW === 'number'`)
- Gate V9 (imports de CLIs irmãs do Olimpo): **`0`**
- Contratos congelados R0 em `contracts/`: **9/9 intactos** (`additionalProperties: false`)

---

## Remediação Pass 1 (`P4-1..P4-4`)

> Remediação cirúrgica derivada de [ROADMAP_R4_CONTINUITY_TELEMETRY.md](./ROADMAP_R4_CONTINUITY_TELEMETRY.md) fechando os `2 MEDIUM` bloqueantes (`GAP-01`, `GAP-02`) e os `2` quick-wins `LOW` (`GAP-03`, `GAP-04`), mantendo **9/9** contratos R0 congelados intactos (`aether.MetricEvent/v1` exige `lacuna_tokens: integer >= 0`).

| ID | Gap (Sev) | Alterações Aplicadas | Prova / Status |
| :--- | :---: | :--- | :---: |
| **`P4-1`** | `GAP-01` (MEDIUM) | Extraído SSOT `DEFAULT_FALLBACK_AVAILABLE_B` e helper `resolveSessionLacunaTokens(activeTokens, availableB?)` em `src/domain/authorization.ts` (nota explícita p/ `BL-R4-12`). Adicionado `availableB?: number` validado (`assertValidAvailableB`, exit `2`) em `src/application/checkpoint.ts` e `src/application/restore.ts`, removendo duplicação local e `computeBudgetLimits` não utilizado. Propagado `availableB: projection.budget.available_b` nas chamadas de `createCheckpoint` e `restoreSession` em `src/application/benchmark.ts`. | ✅ Closed (`tests/unit/authorization-domain.test.ts` + `tests/integration/session-continuity.test.ts` + `tests/integration/benchmark-run.test.ts`) |
| **`P4-2`** | `GAP-02` (MEDIUM) | Incluído sufixo determinístico `-${runTimestamp}` nos `event_id` de `benchmark.ts` (`met-bench-cp-<session_id>-<runTimestamp>`, `met-bench-rs-<session_id>-<runTimestamp>`). Em `src/cli/commands/benchmark.ts`, adicionada pré-semeadura `seedSeenTelemetryEvents` com `lstatSync` (rejeitando symlinks/diretórios) e `store.recordTelemetryEvent(...)` para deduplicação real cross-run mesmo com `--now` idêntico, sem nova flag CLI nem `.db` extra. | ✅ Closed (`2` linhas após 2× `--now T1`, `4` linhas após `--now T2`, `0` duplicatas em `tests/integration/benchmark-run.test.ts`) |
| **`P4-3`** | `GAP-03` (LOW) | Substituídos literais `restore_count: 1` e `restore_rate: 0.5` pelos contadores reais `restoreAttempts` e `successfulRestores` em `src/application/benchmark.ts`. | ✅ Closed (`restore_count=1`, `restore_rate=0.5` preservados sem literais) |
| **`P4-4`** | `GAP-04` (LOW) | Movidas as instanciações `new SqliteStoreAdapter(...)` e `new AtomicBlobStore(...)` para dentro de `try { ... } finally { store?.close(); rmSync(tempDir, ...); }` em `src/cli/commands/benchmark.ts`, evitando leak de `aether-bench-*` em falha de abertura. | ✅ Closed |

### Evidências Pós-Remediação (`[direct/pass]`)
- **`npm run verify:r4`:** exit `0` — `tsc --noEmit` (`src/` e `tests/`) 0 erros, `tsc` build 0 erros, **`22/22` suítes, `89/89` testes PASS** (`+3` testes: `authorization-domain` `5→6`, `session-continuity` `4→5`, `benchmark-run` `2→3`) em `3.37s`.
- **`npm run verify`:** exit `0` — `doctor --json --strict-compile OK` (`node=v24.19.0`, `sqlite=3.53.3`, `contracts=9`), smokes `143ms–339ms < 500ms` (`context admit 335ms`, `output offload 169ms`, `output filter 178ms`, `output restore 149ms`, `window inspect 143ms`, `window maintain 151ms`, `session checkpoint 339ms`, `session restore 326ms`), `benchmark run 503ms revocation_blocked=true`, `stderr=''`.
- **`node scripts/check-secrets.mjs`** nos 8 arquivos alterados: **exit `0`**.
- **Varredura de higiene/invariantes:** `CRLF_COUNT=0`, `NO_TRAILING_LF=0`, `DEFAULT_FALLBACK_AVAILABLE_B` definido exclusivamente em `src/domain/authorization.ts`, `APP_FORBIDDEN_IMPORTS=0` (`../adapters/` / `node:sqlite`), `STMT_CLOSE=0`, `TODO`/`FIXME` reais `= 0` (4 ocorrências da palavra portuguesa "todos").

---

## Next Step

- Executar delta `/validate R4-CONTINUITY-TELEMETRY` (**Pass 2**) confirmando `0 CRITICAL / 0 HIGH / 0 MEDIUM` e veredito `PASS` para liberar `/ship R4-CONTINUITY-TELEMETRY` (`v0.4.0-r4`).
- Não foi executado `git commit` nem `git push`.
