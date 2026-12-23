# ADR-007: Reconciliação Determinística, Invalidação Transacional CAS e Estabilidade de Prefixo Materializado

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-007` |
| **Status** | `Accepted` |
| **Date** | `2026-12-23` |
| **Round** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`GAP-01`, `GAP-02`, `GAP-04`, Seção 8) |
| **Deciders** | `design-agent` |
| **Validação Externa** | Context7 MCP (`/websites/sqlite_docs`, `/ajv-validator/ajv`) + probe empírico local Node.js `v24.19.0` (Windows 11 / SQLite `3.53.3`) + documentação oficial OpenAI Prompt Caching / Anthropic Context Engineering |

---

## Contexto

A auditoria empírica sobre o HEAD `032a113` (`v0.4.0-r4`) confirmou três falhas estruturais no plano de controle e na camada de estabilidade de prefixo:

1. **Frescor e invalidação (`GAP-01`, `P0`):**
   - `src/application/compose.ts` descarta qualquer candidato com `seenRefs.has(draft.ref)` sem comparar `source_revision` ou `digest`.
   - `src/application/discover.ts` emite omissão `revoked_contribution` para `artifact.validity === 'revoked'`, mas não invalida registros já persistidos em `context_items`.
   - `src/adapters/sqlite/sqlite-store.ts` (`commitAdmission`) apenas executa `INSERT` de novos itens; itens substituídos, revogados ou dependentes permanecem ativos sob o índice único `ux_context_items_session_ref`.
   - `src/application/restore.ts` deriva a chave de `SessionMutex` de `checkpointId` quando presente, em vez de `cp.session_id` (`BL-R4-02`), permitindo corrida lógica com `admit`/`checkpoint`.
2. **Controle de janela `TCP/AIMD` (`GAP-02`, `P1`):**
   - `admit.ts` não propaga `cwnd_l3` para `composeProjection`, e `micro-fold.ts` recalcula `finalStep` pós-fold caindo em `hold` e descartando a redução multiplicativa de `cwnd_l3`/`ssthresh_l3`.
   - `window_states` e `checkpoints` não persistem `available_b` (`BL-R4-12`).
3. **Estabilidade de KV Cache (`GAP-04`, `P1`):**
   - `src/domain/prefix-stability.ts` prova apenas **estabilidade interna lógica** (`L0+L1` em `ContextProjection`), sem separar o payload **efetivamente materializado** enviado ao LLM (`system_instructions`, `tool_schemas`, ordenação de mensagens, `model_id`) nem isolar a efetividade real do provedor remoto (`cache_read`/`cache_write`).

---

## Evidência Externa e Empírica

### 1. SQLite `STRICT` + Migração Idempotente (Node.js `v24.19.0`, Windows 11)
Probe local executado via `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`):
- `PRAGMA table_info(window_states)` seguido de `ALTER TABLE window_states ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);` preserva `strict = 1`, deixa linhas legadas com `available_b = NULL`, rejeita negativos (`CHECK`) e rejeita texto (`STRICT`: `cannot store TEXT`).
- `StatementSync.prototype.close` continua `"undefined"` em Node `v24.19.0` — encerramento exclusivo via `db.close()`.
- Conforme `/websites/sqlite_docs`, `ALTER TABLE ADD COLUMN` com `CHECK` e `NULL` permitido é válido sem reconstruir tabelas legadas, permitindo migração idempotente na abertura de bancos R0–R4.

### 2. Ajv Draft `2020-12` (`strict: true`, `/ajv-validator/ajv`)
- `Ajv2020({ strict: true, allErrors: true, validateFormats: true })` suporta os novos contratos aditivos em `contracts/` com `additionalProperties: false` e `$id` únicos sem tocar nos 9 schemas `v1` congelados do R0.

### 3. Documentação de Prompt Caching (OpenAI / Anthropic)
- Qualquer alteração em `model_id`, `system_instructions`, `tool_schemas` ou reordenação de mensagens no prefixo invalida o prefixo de KV Cache remoto, mesmo quando o estado lógico interno do gerenciador permanece inalterado.

---

## Decisão

### 1. Máquina de Estados Pura `src/domain/reconciliation.ts` (`D3`)
Todas as decisões de frescor são tomadas por uma função pura determinística cobrindo os **7 estados obrigatórios**:

| Estado | Condição | Efeito em `context_items` (CAS) | Efeito em `L0+L1` |
| :--- | :--- | :--- | :--- |
| `admit` | `ref` ausente | `INSERT` sob `admitted_revision = nextRevision` | Append-only se `L0`/`L1`; overflow `L0` → `exit 3` |
| `deduplicate` | Mesmo `ref`, `source_revision` e `digest` | Sem mutação | Prefixo intacto |
| `reconcile_newer_revision` | `source_revision` estritamente maior e `validity !== 'revoked'` | `UPDATE` atômico + invalidação transitiva de dependentes | Em `L2`/`L3`: intacto. Em `L0`/`L1`: aciona `renew_prefix_material_change` |
| `reject_obsolete` | `source_revision` menor que a persistida | Sem mutação; omissão `obsolete_revision` | Prefixo intacto |
| `invalidate_revoked` | `validity === 'revoked'` | `DELETE` atômico do item e dependentes transitivos; omissões `revoked_contribution` / `dependency_invalidated` | Se `L0` obrigatório → `exit 3` (`BLOCKED_REQUIRED_CONTEXT`) |
| `block_or_reconcile_conflict` | Mesma `source_revision` com `digest` distinto ou empate não ordenável | Sem overwrite silencioso; omissão `revision_conflict` (ou `exit 3` se `L0`/`required_ref`) | Prefixo anterior preservado |
| `renew_prefix_material_change` | Mudança material em `L0`/`L1` (revisão válida mais recente ou invalidação) | Persiste nova revisão e novo `prefix_digest`; emite `prefix_renewed_material_change` | `cache_prefix_intact: false` explícito e auditável |

### 2. Comparação Determinística de Revisões (`source_revision`)
- Extração determinística sem `localeCompare`:
  1. Se ambas forem inteiros ou versões prefixadas `v<N>` (`/^v?(\d+)$/`), comparação numérica.
  2. Se ambas seguirem SemVer (`/^v?(\d+)\.(\d+)\.(\d+)$/`), comparação por tupla `(major, minor, patch)`.
  3. Caso contrário: se strings idênticas → igual; se diferentes e com timestamp ISO válido → ordem cronológica UTC; caso contrário → **não ordenável** (`block_or_reconcile_conflict` com `revision_conflict`, jamais chute léxico silencioso quando `digest` diverge).

### 3. Mutação Transacional Atômica em `SQLite CAS` (`commitAdmission`)
- `BEGIN IMMEDIATE` único envolvendo:
  1. Validação de escopo (`workspace_id`, `project_id`) e `expected_revision`.
  2. `DELETE` de itens invalidados/revogados e dependentes transitivos (evitando órfãos sob `ux_context_items_session_ref`).
  3. `UPDATE` de itens reconciliados (`reconcile_newer_revision`) mantendo integridade de `(session_id, layer, position)`.
  4. `INSERT` de itens admitidos.
  5. Recompactação determinística de `position` por camada se houver remoções/substituições (evitando colisões em `ux_context_items_session_layer_pos`), respeitando duas fases ou `UPDATE` temporário de offset positivo caso necessário.
  6. `INSERT` da projeção em `projections` e `UPSERT` em `window_states` (incluindo `available_b`).
- **Invariante pós-commit:** o conjunto de linhas ativas em `context_items` para `session_id` coincide exatamente com `projection.admitted_items`.

### 4. Migração Aditiva Idempotente `PRAGMA table_info` (`BL-R4-12` + Dependências)
- Na abertura do banco em `SqliteStoreAdapter.ensureOpen`, executar helper `ensureAdditiveColumns(db)` que consulta `PRAGMA table_info(<table>)` antes de emitir `ALTER TABLE`:
  - `window_states.available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0)`
  - `checkpoints.available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0)`
  - `context_items.depends_on_json TEXT NOT NULL DEFAULT '[]'`
- Zero perda de dados em bancos legados R0–R4; `STRICT` preservado (`strict === 1`).

### 5. Mutex Unificado por `session_id` (`BL-R4-02`)
- `restore.ts` executa um lookup read-only prévio (`getCheckpoint(checkpointId)`) fora da seção crítica apenas para resolver `session_id` (sem vazar existência/escopo), adquire `mutex.runExclusive(resolvedSessionId, ...)` e relê/revalida o checkpoint dentro do lock contra o estado vivo da sessão.

### 6. Separação Formal dos 3 Níveis de Estabilidade de KV Cache (`aether.MaterializedContext/v1`)
1. **`Internal Prefix Stability`**: `prefix_digest` canônico de `L0+L1` em `ContextProjection` (`src/domain/prefix-stability.ts`).
2. **`Materialized Prefix Stability`**: `materialized_prefix_digest` (SHA-256 sobre JSON canônico ordenado via `compareCodeUnits` de `{ model_id, system_instructions_digest, tool_schemas_digest, stable_prefix_messages }`), capturado pelo seam `ContextMaterializer` (`src/ports/context-materializer.ts`) e materializador simulado em memória. Qualquer divergência entre turnos com `internal_prefix_intact === true` expõe explicitamente `materialized_prefix_intact: false` e `drift_causes[]`.
3. **`Provider Cache Effectiveness`**: **literal `"UNKNOWN"`** para `cache_read` e `cache_write` na `R4.1` (somente telemetria real de provider no `R5` pode preenchê-lo).

### 7. Preservação dos 9 Schemas `v1` Congelados
- As novas razões (`obsolete_revision`, `revision_conflict`, `dependency_invalidated`, `cwnd_l3_exceeded`, `prefix_renewed_material_change`) trafegam em `omissions[].reason` (já `type: "string"` aberto em `aether.context-projection.v1.schema.json`).
- `aether.MaterializedContext/v1` é um contrato aditivo separado em `contracts/aether.materialized-context.v1.schema.json` (`Draft 2020-12`, `additionalProperties: false`).

---

## Alternativas Rejeitadas

1. **Overwrite silencioso ("last write wins") em `context_items`:** rejeitada porque permite que revisões obsoletas sobrescrevam revisões recentes e mascara conflitos de mesma revisão com digests divergentes.
2. **Soft-delete via coluna `active = 0` em `context_items`:** rejeitada para a `R4.1` porque conflitaria com `ux_context_items_session_ref` e `ux_context_items_session_layer_pos` sem reescrever índices legados; `DELETE` transacional + registro em `projections.omissions[]` preserva unicidade e trilha auditável.
3. **Executar `ALTER TABLE` cego ignorando exceções:** rejeitada por mascarar erros reais de I/O ou corrupção; `PRAGMA table_info` é explícito e idempotente.
4. **Anunciar `Internal Prefix Stability` como prova de hit de KV Cache:** rejeitada por desonestidade técnica — drift de `system_instructions`, `tool_schemas`, reordenação, `model_id` ou compactação do host quebra cache remoto mesmo com `L0+L1` intacto.

---

## Consequências

- **Benefícios:** eliminação de itens fantasma/revogados em SQLite; reconciliação `v1 → v2` e detecção de conflito deterministicamente auditáveis; fim da corrida lógica `restore` vs. `admit`; `cwnd_l3` efetivo e persistência de `available_b`; separação honesta entre estabilidade interna, materializada e efetividade de provedor.
- **Trade-offs aceitos:** `commitAdmission` executa mais statements na mesma transação `BEGIN IMMEDIATE` (impacto sub-milissegundo em sessões típicas); comparações de revisões não-numéricas/não-SemVer distintas exigem reconciliação explícita em vez de ordenação léxica heurística.
- **Ações decorrentes:** implementar Chunks 1 e 4 do [DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](../.agents/sdd/features/DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) cobrindo `AT-4101..AT-4112` e `AT-4115..AT-4116`.
