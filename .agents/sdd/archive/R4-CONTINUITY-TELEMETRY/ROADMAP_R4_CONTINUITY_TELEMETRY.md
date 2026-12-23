# REMEDIATION ROADMAP: `R4-CONTINUITY-TELEMETRY` (Pass 1 → Pass 2)

> Plano cirúrgico mínimo derivado de [VALIDATION_REPORT_R4_CONTINUITY_TELEMETRY.md](./VALIDATION_REPORT_R4_CONTINUITY_TELEMETRY.md) para zerar os **`2 MEDIUM`** bloqueantes do gate local (`0 CRITICAL`, `0 HIGH`, `0 MEDIUM`), aplicar **`2` quick-wins trivialmente seguros** e registrar o backlog **`BL-R4-*`** para a **Onda 2 (`R3` / `R5`)**.

## Target Exit Gate (Pass 2 Delta)

- **Composite Score:** `>= 95.5/100` *(todas as dimensões `>= 94.0`)*
- **Defects:** `CRITICAL: 0` | `HIGH: 0` | **`MEDIUM: 0`**
- **Proof:** `npm run verify:r4; npm run verify` exit `0` + testes específicos para `P4-1..P4-4` + `check-secrets.mjs` exit `0`.
- **Contratos Congelados:** **zero** alteração em `contracts/` (`9/9` schemas R0 intactos; `aether.MetricEvent/v1` exige `lacuna_tokens: integer >= 0`).

---

## 1. Surgical Remediation Plan (`P4-1..P4-4` — Pass 1.5)

### `P4-1` — Fechar `GAP-01` (`MEDIUM`, consolida `CODE-M01` + `SPEC-L03` + `DELIV-L02`)
- **Problema:** `DEFAULT_FALLBACK_AVAILABLE_B` está duplicado em `src/application/checkpoint.ts:63-68,278` e `src/application/restore.ts:65-70,303`, e `checkpoint`/`restore` não aceitam o `available_b` real conhecido pelo caller (ex.: `benchmark.ts`).
- **Mudança mínima:**
  1. Extrair um único SSOT em `src/domain/authorization.ts` (ou `src/application/session-budget.ts`): constante `DEFAULT_FALLBACK_AVAILABLE_B` (documentada como fallback exigido porque `aether.MetricEvent/v1` R0 congelado requer `lacuna_tokens: integer >= 0`) e helper `resolveSessionLacunaTokens(activeTokens, availableB?)`.
  2. Adicionar campo opcional `readonly availableB?: number | undefined` em `CreateCheckpointInput` (`checkpoint.ts`) e `RestoreSessionInput` (`restore.ts`), validando `>= 0` e inteiro finito (rejeitar inválido com `exit 2` ou usar fallback apenas quando `undefined`).
  3. Passar `availableB: projection.budget.available_b` nas chamadas de `createCheckpoint` e `restoreSession` dentro de `src/application/benchmark.ts:230-260`.
  4. Remover a duplicação local em `checkpoint.ts` e `restore.ts` e manter nota explícita de que evolução para `lacuna_tokens: ObservableInt` ou persistência de `available_b` em `window_states` fica no `BL-R4-12` (`R3`/`R5`).
- **Arquivos tocados:** `src/domain/authorization.ts` (ou helper em `src/application/`), `src/application/checkpoint.ts`, `src/application/restore.ts`, `src/application/benchmark.ts`, `tests/unit/authorization-domain.test.ts` (ou `tests/integration/session-continuity.test.ts`).
- **Critério de aceite:** Zero duplicação de `DEFAULT_FALLBACK_AVAILABLE_B` no `src/`; `availableB` explícito reflete exatamente `Math.max(0, availableB - activeTokens)` no `MetricEvent/v1` emitido; fallback preservado apenas quando `availableB === undefined`.

### `P4-2` — Fechar `GAP-02` (`MEDIUM`, `CODE-M02`)
- **Problema:** `benchmark run --telemetry-path <arquivo.ndjson>` cria `bench.db` efêmero (`src/cli/commands/benchmark.ts:42-43`) e emite `event_id` fixos (`met-bench-cp-${session_id}`, `met-bench-rs-${session_id}` em `src/application/benchmark.ts:241,258`), gerando duplicatas de `event_id` em execuções repetidas sobre o mesmo arquivo NDJSON.
- **Mudança mínima (sem quebrar CLI nem criar arquivo `.db` extra por padrão):**
  1. Em `src/application/benchmark.ts:241,258`, incluir um sufixo determinístico derivado de `runTimestamp` nos `event_id` do benchmark (ex.: `met-bench-cp-${requestValid.session_id}-${runTimestamp}` e `met-bench-rs-${requestValid.session_id}-${runTimestamp}`), para que execuções com `--now` distintos produzam eventos distintos.
  2. Em `src/cli/commands/benchmark.ts:53-59`, quando `safeTelemetryPath` já existir no disco antes de rodar o benchmark, ler apenas os `event_id` válidos das linhas NDJSON existentes e pré-semear `store.markTelemetryEventSeen(eventId, timestamp)` (via método existente do `SqliteStorePort` ou helper interno seguro), garantindo deduplicação real cross-run **mesmo quando `--now` for idêntico**, mantendo `bench.db` isolado no `tempDir` e sem exigir nova flag CLI obrigatória. *(Alternativa aceitável: flag opcional `--db <path>` documentada no `help.ts`, porém a pré-semeadura a partir do NDJSON existente é menor e zero-breakage.)*
- **Arquivos tocados:** `src/application/benchmark.ts`, `src/cli/commands/benchmark.ts`, `tests/integration/benchmark-run.test.ts`.
- **Critério de aceite:**
  - Duas execuções de `benchmark run --telemetry-path out.ndjson --now T1` produzem exatamente **`2`** linhas (zero `event_id` duplicado).
  - Uma terceira execução com `--now T2` acrescenta exatamente **`2`** linhas distintas (total **`4`** linhas, zero `event_id` duplicado).

### `P4-3` — Quick-win `GAP-03` (`LOW`, `SPEC-L02` + `CODE-L04` parcial)
- **Problema:** `restore_count: 1` e `restore_rate: 0.5` estão literais em `src/application/benchmark.ts:315-316`.
- **Mudança mínima:** Rastrear `let restoreAttempts = 0; let successfulRestores = 0;` ao redor das duas chamadas `restoreSession` (válida e revogada) em `src/application/benchmark.ts:248-298` e calcular `restore_count: successfulRestores` e `restore_rate: restoreAttempts > 0 ? Number((successfulRestores / restoreAttempts).toFixed(4)) : 'UNKNOWN'`.
- **Critério de aceite:** Comportamento numérico preservado (`restore_count === 1`, `restore_rate === 0.5`) sem literais mágicos.

### `P4-4` — Quick-win `GAP-04` (`LOW`, `DELIV-L03`)
- **Problema:** `new SqliteStoreAdapter(...)` e `new AtomicBlobStore(...)` são criados antes do `try { ... } finally { store.close(); rmSync(tempDir, ...); }` em `src/cli/commands/benchmark.ts:43-46`.
- **Mudança mínima:** Declarar `let store: SqliteStoreAdapter | undefined;` antes do `try`, mover a instanciação de `store` e `blobStore` para dentro do `try` e usar `store?.close();` no `finally` antes de `rmSync(tempDir, { recursive: true, force: true })`.
- **Critério de aceite:** Se a abertura de `bench.db` lançar exceção, `tempDir` continua sendo removido sem leak em `tmpdir()`.

---

## 2. Deferral Backlog (`BL-R4-*` — Onda 2 / `R3` & `R5`)

| Backlog ID | Gap | Sev | Alvo | Escopo Resumido |
| :--- | :---: | :---: | :---: | :--- |
| **`BL-R4-01`** | `GAP-05` | LOW | `R3` | Reexecutar passos de `session-pressure-01.json` via `window maintain` no runner de benchmark para telemetria de transições `MICRO_PRESSURE`/`COMPACTION`. |
| **`BL-R4-02`** | `GAP-06` | LOW | `R5` | Unificar chave de mutex entre `restore` (`checkpoint_id` → `cp.session_id`) e `admit`/`checkpoint` (`session_id`) caso uso programático concorrente seja adotado. |
| **`BL-R4-03`** | `GAP-07` | LOW | `R3` | Tornar `getStats()` obrigatório em `BlobStorePort` ou permitir `ObservableInt` em `aether.BenchmarkReport/v2` para `ntfs_retry_count`. |
| **`BL-R4-04`** | `GAP-08` | LOW | `R3` | Injetar loader `loadBenchmarkFixtures` em `RunBenchmarkInput` para remover `node:fs`/`node:path` diretos de `src/application/benchmark.ts`. |
| **`BL-R4-05`** | `GAP-09` | LOW | `R3` | Escrita atômica (`temp` + `renameSync`) em `benchmark --output` e avaliar lockfile cooperativo para fallback Windows `truncateSync` em `TelemetryNdjsonSink`. |
| **`BL-R4-06`** | `GAP-10` | LOW | `R3` | Avaliar migração de `window inspect\|maintain` (`isScopeEqual`) para `isExactScopeEqual` (incluindo `role`, alinhado a `checkpoint`/`restore`). |
| **`BL-R4-07`** | `GAP-11` | LOW | `R3` | Consolidar helpers duplicados (`installFormats` em `r4-schemas.ts` vs `validator.ts`, `readFile`/flags em `context-admit.ts`/`contracts-validate.ts`/`window.ts` vs `shared.ts`) e remover cast `as ReturnType<...>` em `restore.ts:251`. |
| **`BL-R4-08`** | `GAP-12` | LOW | `R3` | Expandir `tests/negative/r4-mandatory-negatives.test.ts` com seed multi-turno `revision: 5 -> 6` e asserção E2E `runCli` de redaction de segredo dinâmico em `stderr`. |
| **`BL-R4-09`** | `GAP-13` | LOW | `R3` | Caminhar até ancestral existente mais próximo e validar `lstatSync` + `realpathSync` antes de `mkdirSync` em `assertSafeOutputPath` e `TelemetryNdjsonSink` (alinhado a `BL-R2-06`). |
| **`BL-R4-10`** | `GAP-14` | LOW | `R3` | Ampliar boundary regex em `redactMessage` (`src/contracts/exit-codes.ts:138`) para casar chaves prefixadas (`client_secret=`, `db_password=`). |
| **`BL-R4-11`** | `GAP-15` | LOW | `R3` | Remover execução redundante `verify:r4`+`verify` em `verify-linux`, adicionar teto soft `benchmark run` (`< 2000ms`) em `run-gate.mjs`, documentar retenção/escalonamento de `telemetry_events_seen` no Runbook e harmonizar exit code de escopo em `admit.ts`. |
| **`BL-R4-12`** | *(ext. `GAP-01`)* | LOW | `R3`/`R5` | Persistir `available_b` em `window_states`/`checkpoints` (ou `model_profile`) e considerar `aether.MetricEvent/v2` permitindo `lacuna_tokens: ObservableInt` em cenários multi-modelo. |

---

## 3. Execution Sequence

1. Aplicar `P4-1..P4-4` (diff mínimo e focado em 4 arquivos `src/` + testes).
2. Executar `npm run verify:r4; npm run verify` e `node scripts/check-secrets.mjs` nos arquivos modificados.
3. Reexecutar delta `/validate` (**Pass 2**) confirmando `0 CRITICAL / 0 HIGH / 0 MEDIUM` e veredito **`PASS`**.
4. Acionar `/ship R4-CONTINUITY-TELEMETRY` (`v0.4.0-r4`) para encerrar formalmente a **Onda 1 (MVP F1-A)**.
