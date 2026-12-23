# RUNBOOK: `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`

> Guia operacional de endurecimento do núcleo determinístico (`D3`), reconciliação transacional de 7 estados (`GAP-01`), imposição real `TCP/AIMD` + replay de 5 turnos (`GAP-02`), calibração empírica offline de tokenização (`GAP-03`), materialização/estabilidade de prefixo em 3 níveis (`GAP-04`), empacotamento limpo `npm pack` (`GAP-05`), motor adaptativo de contexto proporcional + relevância `D3` + artefatos extensos (`GAP-06`) e benchmark comparativo 4×12 da CLI **`@olimpo/aether`** — Round 4.1.

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (Core Hardening + Adaptive Context Engine, 100% `D3`) |
| **Generated At** | `2026-12-23` |
| **Status** | `✅ Shipped (v0.4.1-r4.1)` |
| **Release Tag (Target)** | `v0.4.1-r4.1` (branch `master`) |
| **Release Owner** | `ship-agent` |
| **Rollback Baseline** | `v0.4.0-r4` (`r4-continuity-telemetry`, commit `032a113`) |
| **Operations Owner** | Mantenedor local (`olimpo/aether`) |
| **Related Define** | [DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](../features/DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) |
| **Related Design** | [DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](../features/DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) |
| **Related Build Report** | [BUILD_REPORT_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](./BUILD_REPORT_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) |
| **Related ADRs & Matrices** | [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md), [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md), [CAPABILITY_MATRIX_HOSTS.md](../../../design/CAPABILITY_MATRIX_HOSTS.md), [SCIENTIFIC_REFERENCES_ASSESSMENT.md](../../../design/SCIENTIFIC_REFERENCES_ASSESSMENT.md) |

---

## Release Summary

O Round **4.1** endurece o núcleo `D3` do `@olimpo/aether` antes da entrada do plano de dados `CTX` (`R3`) e de hosts reais (`R5`), preservando `9/9` schemas congelados `v1` de R0 byte-a-byte:

- **Reconciliação Transacional & Invalidação (`GAP-01` + `BL-R4-02`):** máquina pura de 7 estados (`src/domain/reconciliation.ts`) com comparação determinística de revisão (`BigInt` int/`vN`, SemVer, ISO-8601 UTC), invalidação transitiva BFS de dependentes (`depends_on_json`), CAS atômico `BEGIN IMMEDIATE` (`DELETE`/`UPDATE`/`INSERT` + recompactação em duas fases com offset positivo) e mutex unificado em `cp.session_id` no `restore`.
- **Imposição Real `TCP/AIMD` & Replay de Pressão (`GAP-02` + `BL-R4-01` + `BL-R4-12`):** `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` em `compose`/`admit`, preservação pós-fold de `cwnd_l3`/`ssthresh_l3` e eviction pareada segura (`tool_use`/`tool_result`) em `micro-fold.ts`, persistência de `available_b` em `window_states`/`checkpoints` via migração aditiva `STRICT=1`, e replay real de 5 turnos de `session-pressure-01.json` atingindo `MICRO_PRESSURE` + `D3_TCP_MICRO_FOLD` no Turno 4.
- **Calibração Empírica Offline (`GAP-03`):** corpus determinístico de 18 domínios (`36` amostras), `scripts/calibrate-token-counter.mjs` com `9` métricas vs `js-tiktoken`/`gpt-tokenizer` estritamente em `devDependencies`, scanner UTF-16 `calibrated-lexical-v2` (`< 1 ms` para `100 KB`, `0/36` subestimações `> 15%`, `0` imports BPE em `src/`/`dist/`).
- **Estabilidade de Prefixo em 3 Níveis (`GAP-04` + Seção 8):** contrato `aether.MaterializedContext/v1`, `SimulatedContextMaterializer`, `9` cenários de drift (incluindo cadeia `tool_use`/`tool_result`), `provider_cache_effectiveness` estritamente `"UNKNOWN"`, e `CAPABILITY_MATRIX_HOSTS.md` (11 capacidades × 5 hosts).
- **Empacotamento Limpo & CLI Desacoplada (`GAP-05` + `BL-R4-15`):** `assets/benchmarks/` (`10` arquivos, `~64 KB < 500 KB`) em `package.json#files`, remoção definitiva de fallback implícito para `tests/fixtures/` em `context admit` (`--providers-dir` obrigatório, exit `2` com zero `.db` criado), validação UNC/symlink completa em `context admit`, e `scripts/verify-pack.mjs` em CI Linux + Windows.
- **Motor Adaptativo de Contexto (`GAP-06` + Seções 9–10):** orçamento proporcional (`32k`/`128k`/`200k`/`1M`, `per_item` XOR `global_envelope`), ranking `relevance-d3-v1` com pré-filtro obrigatório de segurança/`L0`, admissão de artefatos extensos (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`, `user_attachment != L0`, contenção de prompt injection), chunking estrutural zero-WASM (`aether.ChunkDescriptor/v1`), port `CodeProvider` congelado (`R3`), `scoreItem` em `maintainWindow`, e `aether benchmark run --comparative --json` (`aether.ComparativeBenchmarkReport/v1`, 4 estratégias × 12 dimensões).

---

## Configuration and Dependencies

| Item | Value / Location | Validation Method |
| :--- | :--- | :--- |
| **Runtime Node.js** | `>= 24.0.0` (testado `v24.19.0`, Windows 11 + Linux) | `node dist/cli/bin.js doctor --json --strict-compile` |
| **Driver SQLite** | `node:sqlite` (`DatabaseSync`, WAL + `STRICT=1`, zero `stmt.close()`) | `npm run verify` |
| **Contratos registrados** | `13` schemas Draft `2020-12` (`9` congelados R0 intactos + `4` aditivos R4.1 `additionalProperties: false`) | `npm run test:conformance` |
| **Workload empacotado** | `assets/benchmarks/` (`10/10` arquivos, `< 500 KB`, zero `tests/fixtures/` no tarball) | `npm run verify:pack` |
| **Dependências runtime** | Zero bibliotecas BPE (`js-tiktoken`/`gpt-tokenizer` estritamente em `devDependencies`) | `tests/unit/r41-gap03-calibration.test.ts` + `verify:pack` |
| **Segurança de caminhos** | `assertNotUncPath` + `resolveDbPath` + `lstatSync` + `isSymbolicLink()` (zero `O_NOFOLLOW` no Windows) | `tests/integration/r41-comparative-benchmark.test.ts` |

---

## 1. Migração Aditiva `STRICT=1` de Bancos SQLite Legados (`R0–R4 → R4.1`)

O `SqliteStoreAdapter` executa automaticamente, na abertura do banco (`ensureAdditiveColumns`), migrações estritamente aditivas e idempotentes baseadas em `PRAGMA table_info(...)`, preservando `STRICT=1` em todas as tabelas:

| Tabela | Coluna Adicionada | DDL Aditivo (`STRICT=1`) | Efeito em Registros Legados (`R0–R4`) |
| :--- | :--- | :--- | :--- |
| `window_states` | `available_b` | `ALTER TABLE window_states ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 1)` | Registros antigos retornam `available_b = NULL`; novos `admit`/`window maintain` persistem o inteiro real |
| `checkpoints` | `available_b` | `ALTER TABLE checkpoints ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 1)` | Checkpoints antigos mantêm `NULL` e continuam restauráveis; novos gravam `available_b` |
| `context_items` | `depends_on_json` | `ALTER TABLE context_items ADD COLUMN depends_on_json TEXT` | Itens antigos assumem lista de dependências vazia (`[]`) |

### Procedimento Seguro de Upgrade + Backup Prévio

1. Interrompa execuções concorrentes de `aether context`, `aether window`, `aether output` e `aether session`.
2. Execute `wal_checkpoint(TRUNCATE)` e crie backup físico de `.aether/aether.db` e `.aether/blobs/`:

   ```powershell
   # Windows PowerShell 5.1
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); db.close();"
   Copy-Item -Recurse .aether ".aether.bak-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
   ```

3. Execute um comando de leitura/inspeção (ex.: `node dist/cli/bin.js window inspect --session <id> --db .aether/aether.db --json`) ou `context admit` com `--providers-dir`: o adapter aplicará `ensureAdditiveColumns` automaticamente de forma idempotente.
4. Valide que `STRICT=1` foi preservado e as 3 colunas existem:

   ```powershell
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); console.log(db.prepare(\"SELECT name, strict FROM pragma_table_list WHERE name IN ('window_states','checkpoints','context_items')\").all()); db.close();"
   ```

   Critério esperado: `strict: 1` em todas as 3 tabelas; qualquer tentativa de gravar `available_b < 0` ou texto é rejeitada pelo SQLite `STRICT`.

---

## 2. Mudança Breaking: `--providers-dir` Obrigatório em `aether context admit`

Em **R4.1 (`GAP-05`)**, foi removido o fallback silencioso de `aether context admit` para `tests/fixtures/contracts/valid`:

- **Comportamento anterior (`v0.4.0-r4`):** omitir `--fixtures-dir` lia silenciosamente `tests/fixtures/` no repositório e falhava com erro confuso fora do repo.
- **Comportamento atual (`R4.1`):**
  - É obrigatório informar **`--providers-dir <path>`** (ou o alias de compatibilidade `--fixtures-dir <path>` ou `--candidates <file>`).
  - Omitir todas as fontes retorna **`exit 2`** (`INVALID_SCHEMA_OR_ARGS`), `stdout === ''`, orientação clara em `stderr` e **zero criação de arquivo `.db` em disco**.
  - Caminhos UNC (`\\server\share\...`) e symlinks em `request-file`, `--providers-dir`, `--fixtures-dir`, `--candidates` e `--db` são rejeitados antes de abrir SQLite com **`exit 2`** e **zero criação de `.db`**.

### Migração de Scripts / Pipelines de Chamada

```powershell
# ANTES (v0.4.0-r4 — agora falha com exit 2):
aether context admit request.json --db .aether/aether.db --json

# DEPOIS (R4.1 — explícito e portável fora do repositório):
aether context admit request.json --providers-dir ./providers --db .aether/aether.db --json
```

---

## 3. Playbook de Triagem: Reason Codes R4.1 e Exit Codes

### 3.1 Novos Reason Codes de Domínio (`R4.1`)

| Reason Code | Origem | Exit Code (quando bloqueante) | Significado | Ação Operacional |
| :--- | :--- | :---: | :--- | :--- |
| `obsolete_revision` | `reconciliation.ts` | `0` (omissão) | Candidato recebido possui `source_revision` estritamente inferior ao item já persistido (inclusive revogação obsoleta) | Nenhuma ação destrutiva; verificar se o provider está reenviando snapshots atrasados |
| `revision_conflict` | `reconciliation.ts` | `3` se `L0`/obrigatório; `0` (omissão) caso contrário | Mesma `source_revision` com `digest` diferente, revisões não ordenáveis ou tentativa de rebaixar item `L0` | Investigar divergência de fonte/adulteração; emitir revisão estritamente maior (`vN+1` / SemVer) após auditar integridade |
| `revoked_contribution` | `reconciliation.ts` | `3` se `L0`/obrigatório; `0` (omissão) caso contrário | Contribuição com `validity: "revoked"` removida atomicamente de `context_items` | Se bloqueou `L0`/obrigatório, substituir por artefato válido e não revogado antes de reexecutar |
| `dependency_invalidated` | `reconciliation.ts` | `3` se dependente `L0`/obrigatório; `0` (omissão) caso contrário | Item dependente (`depends_on_refs`) invalidado transitivamente via BFS por revogação ou atualização do pai | Reemitir artefatos derivados alinhados à nova revisão do pai |
| `prefix_renewed_material_change` | `reconciliation.ts` / `compose.ts` | `0` (omissão + `cache_prefix_intact: false`) | Atualização válida e autorizada em camada de prefixo (`L0`/`L1`) renovou o prefixo explicitamente | Esperado em mudanças materiais de tarefa/política; invalidar expectativa de cache hit quente para o turno seguinte |
| `cwnd_l3_exceeded` | `compose.ts` | `0` (omissão com `restore_uri`) | Soma `L3` excedeu `effectiveL3Budget = min(cwnd_l3, softCeiling - fixedTokens)` | Comportamento normal de proteção AIMD; recuperar detalhes sob demanda via `output restore <restore_uri>` |
| `exceeds_physical_window_indivisible` | `large-artifact.ts` | `BLOCKED` no plano | Artefato marcado `indivisibleRequired: true` possui `estimated_total_tokens >= available_b` | Quebrar a tarefa/artefato em partições lógicas ou usar modelo com janela maior (`128k`/`200k`/`1M`) |
| `exceeds_effective_budget_indivisible` | `large-artifact.ts` | `BLOCKED` no plano | Artefato `indivisibleRequired: true` excede `availableHeadroom` (`min(effective_l3_budget, soft_ceiling)`) | Liberar L3 via `window maintain` ou desabilitar `indivisibleRequired` para permitir `SEQUENTIAL` em batches |
| `scope_unauthorized` / `revoked_artifact` | `large-artifact.ts` | `BLOCKED` no plano | Escopo não autorizado ou artefato revogado no planejamento de artefato grande | Corrigir autorização `scope` ou fornecer revisão ativa válida |
| `*_untrusted_injection_contained` | `large-artifact.ts` | `0` (`assigned_layer: L2/L3`, `untrusted_data: true`, `injection_risk_detected: true`) | Heurística D3 detectou padrão de prompt injection em anexo/texto; contido fora de `L0`/`L1` | Revisar origem do anexo; nunca promover `user_attachment` ou `external` para `L0`/`L1` |
| `drift_causes` (`dynamic_system_instructions`, `tool_schema_changed`, `message_reordered`, `model_switched`, `prefix_renewed`, `host_compaction`, `tool_pair_orphaned`, `internal_prefix_changed`) | `context-materializer.ts` | `0` (`materialized_prefix_intact: false`) | Divergência detectada entre projeção interna e payload materializado para o modelo | Alinhar instruções de sistema, ordem de mensagens, schemas de ferramentas e integridade de pares `tool_use`/`tool_result` no host adapter |

### 3.2 Tabela de Exit Codes Canônicos

| Exit Code | Símbolo | Causas Principais em R4.1 | Ação |
| :---: | :--- | :--- | :--- |
| **`0`** | `OK` | Operação concluída (`stderr === ''`) | Registrar JSON de `stdout` |
| **`2`** | `INVALID_SCHEMA_OR_ARGS` | Falta de `--providers-dir`, caminho UNC/symlink, JSON/schema inválido, arquivo `> 10 MiB` (`stdout === ''`, zero `.db` criado) | Corrigir argumentos/payload conforme `stderr` |
| **`3`** | `BLOCKED_REQUIRED_CONTEXT` | `revoked_required_l0`, `revision_conflict_required`, `l0_budget_overflow`, `authorization_revoked`/`expired` (`stderr === ''`) | Auditar motivo em `stdout` JSON; `side_effects_replayed === 0` |
| **`4`** | `CAS_REVISION_CONFLICT` | `expected_revision` divergente da revisão atual (`stderr === ''`) | Re-inspecionar revisão atual antes de tentar novamente |
| **`5`** | `PROVIDER_UNAVAILABLE` | Provider obrigatório indisponível | Verificar disponibilidade do provider antes de nova admissão |
| **`6`** | `OPERATIONAL_FAILURE` | Sessão/checkpoint inexistente ou cross-scope (mensagem não-vazadora), erro I/O SQLite/NDJSON (`stdout === ''`) | Conferir `(workspace_id, project_id, role)` e permissões de disco |

---

## 4. Procedimentos Operacionais Padrão (SOPs R4.1)

### 4.1 Calibração Offline do TokenCounter (`npm run calibrate:tokens`)

Executa a calibração determinística nos `18` domínios (`36` amostras) comparando `CalibratedLexicalTokenCounter` (`calibrated-lexical-v2`) contra `js-tiktoken` e `gpt-tokenizer` (`o200k_base` / `cl100k_base`, apenas `devDependencies`):

```powershell
# Windows PowerShell 5.1
npm run build; if ($LASTEXITCODE -eq 0) { npm run calibrate:tokens }
```

Critérios de aceite:
- `0` divergências entre `js-tiktoken` e `gpt-tokenizer`.
- `0/36` amostras com subestimação `> 15%` em todos os perfis (`claude-*`, `gpt-4o`, `gpt-4/3.5`, `gemini-*`).
- Mediana `100 KB` `< 1.0 ms`; `observed: "UNKNOWN"` para contagens reais de API de provider.

### 4.2 Verificação de Empacotamento Limpo (`npm run verify:pack`)

Empacota o tarball real (`npm pack`), instala com `--omit=dev` em diretório temporário fora do repositório e valida todos os `11` grupos de comandos CLI + negativo exit `2`:

```powershell
# Windows PowerShell 5.1
npm run build; if ($LASTEXITCODE -eq 0) { npm run verify:pack }
```

Critérios de aceite:
- `0` arquivos `tests/fixtures/` no manifesto do tarball.
- `10/10` arquivos `assets/benchmarks/` presentes no tarball.
- `0` imports `js-tiktoken`/`gpt-tokenizer` em `dist/`.
- `11/11` grupos CLI com `stderr === ''` + `context admit` sem `--providers-dir` retornando `exit 2` + tempos de smoke registrados.

### 4.3 Benchmark Comparativo 4×12 (`aether benchmark run --comparative --json`)

Executa independentemente as 4 estratégias (`global_ceiling`, `aimd_enforced`, `proportional_budget`, `proportional_plus_relevance`) sobre as 12 dimensões e o replay de 5 turnos de `session-pressure-01.json`:

```powershell
# Windows PowerShell 5.1
node dist/cli/bin.js benchmark run --comparative --now 2026-12-23T12:00:00.000Z --json
```

Verifique no JSON retornado:
- `schema === "aether.ComparativeBenchmarkReport/v1"` e `strategies.length === 4`.
- `pressure_replay.peak_window_state === "MICRO_PRESSURE"`, `pressure_replay.final_window_state === "FLOW_NORMAL"`, `pressure_replay.micro_fold_count >= 1`, `pressure_replay.available_b_persisted === 191808`, `pressure_replay.prefix_intact === true`.
- `comparison_summary.cwnd_l3_violations_baseline >= 1` e `comparison_summary.cwnd_l3_violations_aimd === 0`.
- Em cada estratégia: `freshness_and_revocation.stale_items_reconciled >= 1`, `freshness_and_revocation.revocation_blocked === true`, `freshness_and_revocation.side_effects_replayed === 0`, e `provider_cache_effectiveness` estritamente `{ origin: "UNKNOWN", cache_read: "UNKNOWN", cache_write: "UNKNOWN" }`.
- `proportional_plus_relevance.dimensions.selection_quality.critical_recall` superior ao baseline posicional FIFO (`global_ceiling`).

---

## 5. Política de Honestidade de Métricas `"UNKNOWN"`

- **Separação explícita de origem:** todo indicador comparativo declara sua origem (`estimated` para contagens lexicais, `simulated` para materialização/seleção em fixture, `observed` para medições locais reais de execução/SQLite, e `UNKNOWN` para telemetria indisponível de provider remoto).
- **Cache de provider (`cache_read`, `cache_write`):** bloqueado por schema em literal `"UNKNOWN"` em `aether.MaterializedContext/v1`, `aether.ComparativeBenchmarkReport/v1` e `aether.BenchmarkReport/v1` até a integração com hosts/APIs reais no `R5`.
- **Proibição de coerção para `0`:** quando `observeRuntimeMetrics: false` é passado a `runBenchmark` ou `runComparativeBenchmark`, métricas de runtime (`cold_start_ms`, `total_latency_ms`, `p95_stage_latency_ms`, `rss_bytes`, `heap_used_bytes`) **devem permanecer literalmente `"UNKNOWN"`** — nunca substituir `"UNKNOWN"` por `0` em scripts, dashboards ou alertas.

---

## 6. Procedimento de Rollback Aditivo para `v0.4.0-r4`

Todas as alterações de persistência SQLite do R4.1 são **estritamente aditivas** (`ALTER TABLE ... ADD COLUMN` com default `NULL`, preservando `STRICT=1`). O código `v0.4.0-r4` continua lendo e gravando normalmente as tabelas existentes (`sessions`, `context_items`, `projections`, `window_states`, `artifacts`, `artifacts_fts`, `checkpoints`, `telemetry_events_seen`), ignorando as colunas aditivas (`available_b`, `depends_on_json`).

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Parar comandos R4.1 | Interromper `aether context/window/session/benchmark` | Operador | Zero escritas concorrentes |
| 2 | Backup coordenado (Seção 1) | `PRAGMA wal_checkpoint(TRUNCATE);` + cópia `.aether/` | Operador | Snapshot preservado |
| 3 | Reverter código para a baseline estável `v0.4.0-r4` | `git checkout v0.4.0-r4; npm ci; npm run verify` | `ship-agent` | Baseline R4 (`v0.4.0-r4`) restaurada e verde |
| 4 | Validar saúde do banco existente | `node dist/cli/bin.js doctor --json --strict-compile` | Operador | `status: "ok"`; colunas aditivas R4.1 ficam inertes com segurança |
| 5 | Reverter chamadas `--providers-dir` (se necessário) | Substituir `--providers-dir` por `--fixtures-dir` em scripts externos | Operador | Compatibilidade CLI R4 preservada |
| 6 | *(Somente em caso de corrupção física)* | Mover `.aether/` para `.aether.r41-bak-<timestamp>/` e restaurar backup da Seção 1 | Operador | Recuperação sem perda forense |

> [!CAUTION]
> **Nunca execute `ALTER TABLE ... DROP COLUMN` nem `DROP TABLE`** para realizar rollback para `v0.4.0-r4`. As colunas aditivas `available_b` e `depends_on_json` são inofensivas no SQLite `STRICT=1` sob `v0.4.0-r4` e preservam auditabilidade forense.

---

## Post-deployment Validation

| Validation | Command | Pass Criteria |
| :--- | :--- | :--- |
| Gate Completo (`typecheck` + `build` + Vitest + smokes R0–R4 + NTFS) | `npm run verify` | Exit `0`, `0` erros TS, `100%` testes verdes, `doctor --strict-compile` (`13` schemas), `stderr === ''` |
| Empacotamento Isolado `npm pack` | `npm run verify:pack` | Exit `0`, `0` `tests/fixtures/`, `10/10` `assets/benchmarks/`, `11/11` grupos CLI, `0` BPE em `dist/` |
| Calibração Offline TokenCounter | `npm run calibrate:tokens` | Exit `0`, `18/18` domínios (`36` amostras), `0/36` subestimações `> 15%`, `< 1 ms` em `100 KB` |
| Integridade Changelog | `npm run changelog:check` | Exit `0`, cabeçalhos e histórico consistentes |
| Secret Scan | `node scripts/check-secrets.mjs <arquivos>` | Exit `0`, zero segredos detectados |
| Imutabilidade dos 9 Schemas R0 | `git diff --stat contracts/` + `tests/conformance/r41-schemas.test.ts` | `0/9` schemas congelados R0 alterados (SHA-256 idêntico) |
