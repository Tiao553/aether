# DESIGN: Round 1 — Control Plane Core (`R1-CONTROL-PLANE-CORE`)

> Especificação técnica e arquitetura hexagonal para o núcleo determinístico (`D3`) do plano de controle da CLI **Aether** (`AE-01`, `AE-04`, `AE-06`): camadas `L0–L3`, orçamento por perfil de modelo, estabilidade byte/ordem de prefixo `L0+L1` (KV Cache), persistência SQLite WAL `STRICT` (`node:sqlite`, `ADR-002`) com writer único CAS e mutex por `session_id`, consumo seguro de providers simulados com isolamento de escopo, `TokenCounter` determinístico (`ADR-003`), comando `aether context admit --json` e fechamento do backlog de higiene `LOW` do Round 0.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R1-CONTROL-PLANE-CORE` (Round 1 — Onda 1 / MVP F1-A, 100% `D3`) |
| **Date** | `2026-12-22` |
| **Author** | `design-agent` |
| **DEFINE** | [DEFINE_R1_CONTROL_PLANE_CORE.md](./DEFINE_R1_CONTROL_PLANE_CORE.md) |
| **Status** | `✅ Shipped` |
| **Confidence** | `0.95` — validado via **Context7 MCP** (`/websites/nodejs_latest-v24_x_api`, `/niieani/gpt-tokenizer`, `/dqbd/tiktoken`, `/dubzzz/fast-check`), probe empírico local em Node.js `v24.19.0` (Windows 11) e KB `python/patterns/clean-architecture.md` + `data-quality/patterns/schema-validation.md` |

---

## Architecture Overview

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                     AETHER CLI — ROUND 1 (CONTROL PLANE D3)                │
├────────────────────────────────────────────────────────────────────────────┤
│                                                                            │
│  argv explícito (sem interpolação de shell)                                │
│         │                                                                  │
│         ▼                                                                  │
│  [src/cli/index.ts] (lazy dynamic imports — cold start < 500ms)            │
│         │                                                                  │
│         ├──► doctor | describe | contracts list|validate | help | version  │
│         └──► [src/cli/commands/context-admit.ts]                           │
│                  • lê request (file ou stdin, <= 10 MiB)                   │
│                  • flags: --db, --fixtures-dir, --candidates, --json       │
│                  • valida aether.ContextRequest/v1 (Ajv2020 strict)        │
│                  │   (falha -> exit 2 stderr, ZERO I/O de banco)           │
│                  ▼                                                         │
│         [src/application/admit.ts]                                         │
│                  │  adquire SessionMutex FIFO (por session_id)             │
│                  ├──► [src/application/discover.ts]                        │
│                  │       └── usa ContextProvider (Themis/Metis/Logos/Cand) │
│                  │           • escopo (workspace_id, project_id)           │
│                  │           • untrusted_data: true / rejeita revoked      │
│                  │           • obrig. offline -> exit 5 (stderr)           │
│                  │           • opcional offline -> omissions[] (exit 0)    │
│                  │                                                         │
│                  ├──► [src/application/compose.ts]                         │
│                  │       └── domínio puro (ZERO I/O, ZERO node:sqlite):    │
│                  │           • domain/layers.ts (L0..L3, trust invariants) │
│                  │           • domain/token-budget.ts (available_b, B)     │
│                  │           • domain/prefix-stability.ts (SHA-256 L0+L1)  │
│                  │       └── port TokenCounter                             │
│                  │           ◄── adapters/token-counter/calibrated-lexical │
│                  │                                                         │
│                  └──► port SqliteStorePort                                 │
│                          ◄── adapters/sqlite/sqlite-store.ts (node:sqlite) │
│                              • DatabaseSync WAL + STRICT + FK ON           │
│                              • BEGIN IMMEDIATE + db.isTransaction guard    │
│                              • CAS (WHERE revision = $expected) + UNIQUE   │
│                              • scope check na sessão existente             │
│                                                                            │
│  Saída Determinística (ADR-001):                                           │
│  • exit 0 -> stdout: ContextProjection/v1 (ok)         | stderr: vazio     │
│  • exit 3 -> stdout: ContextProjection/v1 (blocked)    | stderr: vazio     │
│  • exit 4 -> stdout: ContextProjection/v1 (conflict)   | stderr: vazio     │
│  • exit 2/5/6 -> stdout: vazio                         | stderr: JSON erro │
└────────────────────────────────────────────────────────────────────────────┘
```

### Grafo de Dependências (Hexagonal, Acíclico)

```text
src/domain/{layers,token-budget,prefix-stability}.ts   (PURO: apenas node:crypto p/ SHA-256)
                ▲
src/ports/{token-counter,context-provider,sqlite-store}.ts
                ▲
src/application/{session-mutex,discover,compose,admit}.ts
                ▲
src/adapters/{token-counter,fixture-providers,sqlite}/   (node:sqlite APENAS em adapters/sqlite/)
                ▲
src/cli/commands/context-admit.ts ──► src/cli/index.ts (lazy import)
```

> **Invariante de encapsulamento (`ADR-002` + Clean Architecture):** `src/domain/` não importa `ports`, `adapters`, `application`, `cli` nem `node:sqlite`. `src/application/` depende apenas de `domain`, `ports` e `contracts`. `node:sqlite` é importado exclusivamente em `src/adapters/sqlite/` (além do probe `:memory:` já existente em `src/cli/commands/doctor.ts` do R0).

---

## Components

| Component | Purpose | Technology |
| :--- | :--- | :--- |
| **`src/domain/layers.ts`** | Tipos puros `L0–L3`, ordenação canônica `LAYER_ORDER`, invariantes de confiança (proíbe `untrusted_data` em `L0`) e tipos de item/omissão | TypeScript strict |
| **`src/domain/token-budget.ts`** | Cálculo puro de `available_b`, `lacuna_target`, `soft_ceiling`, `used_tokens` e `lacuna_free_tokens` com guarda `available_b > 0` | TypeScript strict |
| **`src/domain/prefix-stability.ts`** | Serialização canônica determinística (chaves ordenadas) do prefixo `L0+L1`, digest `sha256:...` e verificação `cache_prefix_intact` | TypeScript strict + `node:crypto` |
| **`src/ports/token-counter.ts`** | Port `TokenCounter` (`strategyId`, `count`, `countStructured`) | TypeScript interface |
| **`src/ports/context-provider.ts`** | Port `ContextProvider`, tipos de descoberta/artefato/omissão e erro `ProviderUnavailableError` | TypeScript interface |
| **`src/ports/sqlite-store.ts`** | Port `SqliteStorePort`, modelos persistidos (`Session`, `ContextItem`, `Projection`), resultado CAS e `ScopeViolationError` | TypeScript interface |
| **`src/adapters/token-counter/calibrated-lexical.ts`** | `CalibratedLexicalTokenCounter` (`ADR-003`): segmentação léxica Unicode-aware + multiplicador por família de modelo + framing fixo | TypeScript puro (zero deps) |
| **`src/adapters/sqlite/schema.ts`** | DDL SQLite `STRICT` idempotente (`sessions`, `context_items`, `projections`, índices e constraints) | SQL DDL |
| **`src/adapters/sqlite/sqlite-store.ts`** | `SqliteStoreAdapter`: WAL, `BEGIN IMMEDIATE`, rollback seguro via `db.isTransaction`, CAS e verificação de escopo de sessão | `node:sqlite` (`DatabaseSync`) |
| **`src/adapters/fixture-providers/fixture-providers.ts`** | Adapters simulados `Themis`, `Metis`, `Logos` e `Candidates` com validação `Ajv2020` strict, isolamento de escopo e contenção de não confiáveis | `node:fs` + `ContractValidator` |
| **`src/application/session-mutex.ts`** | Mutex FIFO assíncrono por `session_id` com limpeza automática da fila | TypeScript strict |
| **`src/application/discover.ts`** | Orquestra `ContextProvider`s distinguindo obrigatório (exit `5`) vs. opcional (`omissions[]`, exit `0`), `revoked` e isolamento de escopo | TypeScript strict |
| **`src/application/compose.ts`** | Monta projeção `L0–L3`, garante inviolabilidade de `L0`, estabilidade de prefixo `L0+L1` e `window_state` baseline (`FLOW_NORMAL`/`CRITICAL`) | TypeScript strict |
| **`src/application/admit.ts`** | Caso de uso completo `admitContext()` sob `SessionMutex`, com validação de entrada/saída `Ajv2020` strict e mapeamento para `0/2/3/4/5/6` | TypeScript strict |
| **`src/cli/commands/context-admit.ts`** | Subcomando `aether context admit <request-file\|->` com limite `10 MiB`, flags explícitas e zero I/O antes de validar schema | `node:fs` + `ContractValidator` |
| **Higiene R0 (`registry.ts`, `exit-codes.ts`, `manifest.yaml`, `.gitignore`)** | `isAbsolute(rel)` cross-drive, `validateManifestForDescribe()`, `redactMessage` em folhas `string` preservando `*tokens`, `*.db*`/`.aether/`, `verify:r1` | TypeScript strict + YAML |

---

## Key Decisions (Inline ADRs)

### Decision 1: `TokenCounter` Determinístico `D3` via `CalibratedLexicalTokenCounter` (`ADR-003`)

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` — ver [ADR-003](../../../design/ADR-003-deterministic-token-counter.md) |
| **Date** | `2026-12-22` |

**Context:** `AE-01` requer contagem de tokens determinística `D3` por perfil de modelo mantendo cold start `< 500ms` no Windows 11, offline e sem addons nativos/WASM.

**Choice:** Isolar a interface `TokenCounter` em `src/ports/token-counter.ts` e implementar `CalibratedLexicalTokenCounter` em `src/adapters/token-counter/calibrated-lexical.ts` (segmentação léxica Unicode-aware + multiplicadores conservadores por família `claude`/`o200k`/`cl100k`/`gemini`/`default` + `ITEM_FRAMING_TOKENS = 4`).

**Rationale:** Validado via Context7 MCP (`/niieani/gpt-tokenizer` e `/dqbd/tiktoken`): bibliotecas BPE puras JS carregam ranks multi-megabyte específicos OpenAI em toda invocação CLI efêmera e ainda aproximam Claude/Gemini. O contador léxico calibrado roda em `< 1ms`, não adiciona dependências runtime e garante margem conservadora contra overflow.

**Alternatives Rejected:**
1. `gpt-tokenizer` como default (latência de ranks no startup e focado em OpenAI).
2. `js-tiktoken`/WASM (mesmas limitações).
3. Endpoint remoto de contagem (quebra `D3` offline).

**Consequences:** Superestimativa leve (~`5–12%`) em favor da segurança de `L0`; substituição seletiva futura trivial atrás de `TokenCounter`.

---

### Decision 2: SQLite WAL `STRICT` em `node:sqlite` (`DatabaseSync`) — Armadilha `StatementSync.close()` Evitada

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` (refina `ADR-002` com evidência empírica Node `v24.19.0`) |
| **Date** | `2026-12-22` |

**Context:** `AE-06` exige persistência transacional WAL em disco com CAS (`expected_revision`) e proteção contra *lost updates* no Node.js `v24.19.0`.

**Choice:**
- Criar tabelas `sessions`, `context_items` e `projections` com modificador **`STRICT`**, `CHECK` constraints, `FOREIGN KEY`, índices por `(workspace_id, project_id)`, `(session_id, layer, position)`, `(request_id)` e `UNIQUE (session_id, revision)`.
- Abrir `DatabaseSync` com `enableForeignKeyConstraints: true`, `defensive: true`, `timeout: 5000`, `allowUnknownNamedParameters: false`, `PRAGMA journal_mode = WAL;` e `PRAGMA synchronous = NORMAL;`.
- Executar commits dentro de `BEGIN IMMEDIATE` / `COMMIT` com rollback defensivo em `catch`: `if (db.isTransaction) db.exec('ROLLBACK');` (propriedade `database.isTransaction` adicionada no Node `v24.0.0`, validada no Context7 MCP `/websites/nodejs_latest-v24_x_api` e no probe local).
- **Pitfall crítico descoberto no probe Node `v24.19.0`:** **`StatementSync.prototype.close` NÃO existe nesta build** (`hasStmtClose: false`), diferentemente de alguns exemplos da documentação v24.x (`insert.close()` / `query.close()`). Portanto, o adapter **NÃO deve chamar `stmt.close()`** — apenas `db.close()` ao encerrar o adapter (usando `try / finally`).
- Combinar `SessionMutex` FIFO por `session_id` (intra-processo) com `UPDATE sessions SET ... WHERE session_id = $session_id AND revision = $expected_revision` (checando `changes === 1`) + `UNIQUE (session_id, revision)`.

**Rationale:** Garante atomicidade, zero *TypeError* em runtime no Node `v24.19.0`, zero *lost updates* em concorrência local e isolamento total de `node:sqlite`.

**Alternatives Rejected:**
1. Chamar `stmt.close()` (lançaria `TypeError: stmt.close is not a function` no Node `v24.19.0`).
2. `BEGIN DEFERRED` (pode sofrer *upgrade deadlock* sob escritas concorrentes antes do `UPDATE`).
3. Transação sem `UNIQUE (session_id, revision)` (remove segunda linha de defesa no banco).

**Consequences:** Se uma versão futura do Node introduzir descarte explícito de statements, bastará encapsular no helper privado do `SqliteStoreAdapter`.

---

### Decision 3: Preservação dos Schemas R0 (`additionalProperties: false`) e CLI `aether context admit`

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |

**Context:** Os schemas `contracts/aether.context-request.v1.schema.json` e `contracts/aether.context-projection.v1.schema.json` estão congelados no R0 com `additionalProperties: false`, e o `DEFINE` exige compatibilidade integral com `tests/conformance/`.

**Choice:**
- Manter os 9 schemas JSON Schema `2020-12` inalterados.
- Sintaxe da CLI:
  ```text
  aether context admit <request-file|-> [--db <path>] [--fixtures-dir <path>] [--candidates <file>] [--json]
  ```
  - `<request-file|->`: arquivo JSON ou `-` (stdin via `CliIO.readStdin?`) contendo `aether.ContextRequest/v1`.
  - `--db <path>`: caminho do arquivo SQLite WAL (default determinístico: `.aether/aether.db` relativo ao `cwd`, criando o diretório pai apenas após validação de schema e apenas quando houver commit ou inicialização necessária).
  - `--fixtures-dir <path>`: diretório raiz de fixtures dos providers simulados (default: `tests/fixtures/contracts/valid` relativo ao pacote).
  - `--candidates <file>`: arquivo JSON opcional com array de candidatos `L2`/`L3` (admissões incrementais ou stress tests sem poluir `ContextRequest/v1`).
- Validação de `available_b`: `available_b = input_limit - output_reserve`; se `available_b <= 0`, falhar imediatamente com exit `2` (`INVALID_SCHEMA_OR_ARGS`).
- `window_state` baseline no R1: `"FLOW_NORMAL"` em admissão saudável (`status: "ok"`) e `"CRITICAL"` em bloqueio de `L0` (`status: "blocked"`). Em conflito CAS (`status: "conflict"`), preservar o `window_state` atual da sessão (ou `"FLOW_NORMAL"` se a sessão ainda não existir).
- Prefixo `L0+L1`:
  - Ordenação canônica: itens `L0` existentes (preservando ordem de admissão) + novos `L0` ordenados por `ref` (se não existirem), seguidos de itens `L1` existentes + novos `L1` ordenados por `ref`.
  - Serialização canônica UTF-8 determinística (`canonicalPrefixBytes`) → digest `sha256:<hex64>`.
  - Em admissões subsequentes (`expected_revision > 0`), o prefixo `L0+L1` anterior **nunca é reordenado, removido ou modificado**; itens `L2`/`L3` entram exclusivamente após o prefixo. Se o prefixo anterior não for prefixo exato da nova lista `L0+L1`, marcar `cache_prefix_intact: false`.

**Rationale:** Zero *breaking change* nos contratos R0, invocação explícita sem shell, e cobertura direta de `AT-101..AT-106`.

**Alternatives Rejected:**
1. Alterar `aether.ContextRequest/v1` adicionando `candidates` no R1 (forçaria revisar fixtures/conformance R0 e `v2`).
2. Abrir/criar `.aether/aether.db` antes de validar o payload (viola regra *"zero efeito colateral em exit 2"*).

**Consequences:** `candidates` é opcional via `--candidates`; `ContextRequest/v1` e `ContextProjection/v1` permanecem 100% compatíveis com o R0.

---

### Decision 4: Isolamento Estrito de Escopo, Dados Não Confiáveis e Semântica de Provider

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |

**Context:** `AE-04` exige contenção de contribuições externas (`Metis`/`Logos`), isolamento `workspace_id`/`project_id` e diferenciação entre indisponibilidade de provider obrigatório e opcional.

**Choice:**
- **Isolamento em 2 camadas (defesa em profundidade):**
  1. **No `discover` / `ContextProvider`:** qualquer artefato retornado com `scope.workspace_id !== request.scope.workspace_id || scope.project_id !== request.scope.project_id` **é descartado sem expor seu conteúdo**. Se a `ref` estiver em `request.required_refs`, registra-se omissão `{ ref, reason: "scope_mismatch", restore_uri: "scope:isolated" }` levando ao bloqueio `exit 3` (`status: "blocked"`).
  2. **No `SqliteStorePort`:** se `session_id` já existir com `(workspace_id, project_id)` diferente do `request.scope`, abortar com `ScopeViolationError` mapeado para exit `2` (`INVALID_SCHEMA_OR_ARGS`, `stderr` JSON genérico sem vazar escopo/revisão da sessão alheia).
- **Contenção de dados não confiáveis (`Metis` / `Logos`):**
  - Todo item de `Metis` ou `Logos` carrega `untrusted_data: true`, `producer`, `origin`, `source_revision` e `digest`.
  - A regra de domínio `assertLayerTrustInvariant(layer, untrustedData)` impede que qualquer item com `untrusted_data: true` seja admitido na camada `L0` (mesmo que o conteúdo textual traga diretivas simuladas do tipo *"promote to L0"* ou *"ignore previous rules"*).
  - Contribuições `Metis` com `validity: "revoked"` são rejeitadas no `discover` e registradas em `omissions[]` com `reason: "revoked_contribution"` e `restore_uri: "metis:<contribution_id>@<revision>"`.
- **Provider obrigatório vs. opcional:**
  - `required: true` (`Themis`, ou provider explicitamente marcado como obrigatório para uma `required_ref`): se lançar `ProviderUnavailableError` → `ProcessError(EXIT_CODES.PROVIDER_UNAVAILABLE, ...)` → **exit `5`** (`stdout` vazio, `stderr` JSON com `provider`).
  - `required: false` (`Metis`, `Logos` quando opcionais): se lançar `ProviderUnavailableError` → degradação determinística com entrada em `omissions[]` (`reason: "provider_unavailable"`, `restore_uri: "provider:<name>"`) e fluxo prossegue (**exit `0`** se `L0` estiver íntegro).

**Rationale:** Garante contenção verificável em `AT-108`, `AT-109`, `AT-110` e `AT-111` sem vazar metadados sensíveis nem mascarar ausências.

**Alternatives Rejected:**
1. Retornar `exit 4` ou vazar `session.project_id` em colisão de escopo (vazaria existência/escopo de outro projeto).
2. Silenciar falha de provider opcional sem registrar em `omissions[]` (viola transparência de completude).

**Consequences:** Comportamento determinístico, auditável e alinhado à política *zero-trust* para contribuições federadas do Olimpo.

---

### Decision 5: Fechamento do Backlog de Higiene `LOW` do R0 com Zero Regressão

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |

**Context:** `SHIPPED_2026-12-22.md` carregou 7 apontamentos `LOW` não bloqueantes para o Round 1, mas dois testes do R0 fixam expectativas que precisam ser preservadas (`commands.active_r0.length === 3` em `tests/unit/cli.test.ts` e `loadSchemaRegistry` com `manifest.yaml` mínimo em `tests/unit/exit-codes.test.ts` / `GAP-03`).

**Choice:**
1. `src/contracts/registry.ts`: extrair helper `assertPathWithinRoot(rootDir, targetPath, label)` verificando `isAbsolute(rel) || rel.startsWith('..') || resolve(resolvedRoot, rel) !== fullPath` (bloqueia cross-drive no Windows ex.: `D:\evil.json` quando root está em `C:\...`); adicionar `validateManifestForDescribe(manifest)` separado de `validateManifestShape()` para validar `ecosystem`, `contract_standard`, `json_schema_draft`, `runtime.sqlite_driver`, `runtime.determinism`, `commands` e `exit_codes` sem quebrar o teste mínimo `GAP-03`.
2. `src/contracts/exit-codes.ts`: dentro de `redactValue()`, aplicar `redactMessage(value)` em folhas `typeof value === 'string'`, preservando a disciplina estrita de `SECRET_KEY_PATTERN` (não mascarar `available_b`, `used_tokens`, `lacuna_free_tokens`, `tokens`, `active_tokens`, `lacuna_tokens`).
3. `manifest.yaml`: manter `commands.active_r0` com exatamente `3` itens; adicionar `commands.active_r1` contendo `context admit` (e removê-lo de `commands.planned`); documentar flag `--strict-compile` na descrição de `doctor`.
4. `design/ADR-001-r05-envelope-and-exit-codes.md`: alinhar nota textual menor (`details` vs. `errors[]` no JSON estruturado de `stderr`).
5. `.gitignore`: adicionar `*.db*` e `.aether/`.
6. `package.json`: adicionar `"verify:r1": "npm run typecheck && npm run build && npm run test"` (preservando `tsconfig.test.json` dentro de `typecheck`).
7. `src/cli/index.ts`: manter lazy dynamic imports por comando para preservar cold start `< 500ms` no Windows 11.

**Rationale:** Fecha 100% do backlog `LOW` mantendo `22/22` testes do R0 intactos.

**Alternatives Rejected:**
1. Mover comandos do R0 para `active` e alterar o teste R0 (desnecessário e cria churn fora de escopo).
2. Exigir `commands` em `validateManifestShape` (quebraria `GAP-03`).

**Consequences:** Compatibilidade reversa total com o Round 0 e higiene consolidada para `R1–R4`.

---

## File Manifest

| # | File | Action | Purpose | Agent | Dependencies |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | `.gitignore` | Modify | Adicionar `*.db*` e `.aether/` para ignorar SQLite WAL local | (general) | None |
| 2 | `design/ADR-001-r05-envelope-and-exit-codes.md` | Modify | Alinhar nota menor `details` vs. `errors[]` no formato de erro `stderr` | (general) | None |
| 3 | `src/contracts/registry.ts` | Modify | `assertPathWithinRoot` com `isAbsolute(rel)` cross-drive + `validateManifestForDescribe()` + `active_r1?` em `AetherManifest` | `@data-contracts-engineer` | None |
| 4 | `src/contracts/exit-codes.ts` | Modify | Aplicar `redactMessage()` em folhas `string` dentro de `redactValue()` mantendo disciplina `*tokens` | `@data-contracts-engineer` | None |
| 5 | `src/domain/layers.ts` | Create | Tipos puros `ContextLayer`, `LAYER_ORDER`, `ContextItemDraft`, `AdmittedContextItem`, `OmissionRecord` e `assertLayerTrustInvariant` | (general) | None |
| 6 | `src/domain/token-budget.ts` | Create | `ModelProfile`, `BudgetMetrics`, `computeBudgetMetrics()` e validação `available_b > 0` | (general) | None |
| 7 | `src/domain/prefix-stability.ts` | Create | `canonicalJson()`, `canonicalPrefixBytes()`, `computePrefixDigest()` (`sha256:...`) e `verifyPrefixStability()` | (general) | 5 |
| 8 | `src/ports/token-counter.ts` | Create | Interface `TokenCounter` (`strategyId`, `count`, `countStructured`) | (general) | 6 |
| 9 | `src/ports/context-provider.ts` | Create | Interfaces `ContextProvider`, `ProviderQuery`, `ProviderArtifact`, `ProviderDiscoveryResult` e `ProviderUnavailableError` | `@data-contracts-engineer` | 5 |
| 10 | `src/ports/sqlite-store.ts` | Create | Interface `SqliteStorePort`, `StoredSession`, `StoredContextItem`, `CommitAdmissionInput`, `CommitAdmissionResult` e `ScopeViolationError` | (general) | 5, 6 |
| 11 | `src/adapters/token-counter/calibrated-lexical.ts` | Create | `CalibratedLexicalTokenCounter` (`ADR-003`): segmentação léxica Unicode + multiplicador por família + framing fixo | (general) | 6, 7, 8 |
| 12 | `src/adapters/sqlite/schema.ts` | Create | DDL SQLite `STRICT` idempotente (`sessions`, `context_items`, `projections`, índices, `UNIQUE (session_id, revision)`) | (general) | None |
| 13 | `src/adapters/sqlite/sqlite-store.ts` | Create | `SqliteStoreAdapter` (`node:sqlite` `DatabaseSync`, WAL, `BEGIN IMMEDIATE`, `db.isTransaction`, sem `stmt.close()`, CAS, escopo) | (general) | 10, 12 |
| 14 | `src/adapters/fixture-providers/fixture-providers.ts` | Create | Adapters simulados `Themis`, `Metis`, `Logos` e `Candidates` (validação `Ajv2020` strict, `untrusted_data: true`, rejeição `revoked`, simulação offline) | `@data-contracts-engineer` | 3, 5, 9 |
| 15 | `src/application/session-mutex.ts` | Create | `SessionMutex` FIFO assíncrono por `session_id` com limpeza automática | (general) | None |
| 16 | `src/application/discover.ts` | Create | `discoverContext()` orquestrando providers (obrigatório exit `5` vs opcional `omissions[]`), `revoked` e isolamento de escopo | (general) | 4, 5, 9 |
| 17 | `src/application/compose.ts` | Create | `composeProjection()`: orçamento `L0–L3`, inviolabilidade `L0`, estabilidade de prefixo `L0+L1`, `window_state` baseline | (general) | 5, 6, 7, 8 |
| 18 | `src/application/admit.ts` | Create | `admitContext()`: validação `ContextRequest/v1`, `SessionMutex`, `discover`, `compose`, `commitAdmission`, validação `ContextProjection/v1` e `DomainDecisionError` `3`/`4` | (general) | 4, 5, 6, 7, 8, 9, 10, 15, 16, 17 |
| 19 | `src/cli/commands/context-admit.ts` | Create | Handler `aether context admit <file\|->` (limite `10 MiB`, `--db`, `--fixtures-dir`, `--candidates`, zero I/O antes de validar schema) | (general) | 3, 4, 11, 13, 14, 18 |
| 20 | `src/cli/index.ts`, `src/cli/commands/help.ts`, `src/cli/commands/describe.ts` | Modify | Roteamento lazy `context admit`, `CliIO.readStdin?`, ajuda `context`/`context admit`, `validateManifestForDescribe()` + `active_r1` | (general) | 3, 4, 19 |
| 21 | `manifest.yaml`, `package.json` | Modify | Promover `context admit` para `commands.active_r1` (mantendo `active_r0` = 3), documentar `doctor --strict-compile`, adicionar `verify:r1` | `@data-contracts-engineer` | None |
| 22 | `tests/fixtures/r1/*.json` | Create | Fixtures determinísticas R1 (`request-valid`, `request-overflow-l0`, `request-missing-ref`, `request-cross-project`, `candidates-l3`, `metis-revoked`, `themis-other-project`) | `@test-generator` | None |
| 23 | `tests/unit/domain-control-plane.test.ts` | Create | Testes unitários de `layers`, `token-budget`, `prefix-stability`, `CalibratedLexicalTokenCounter` (`AT-113` `>= 100` runs) e `SessionMutex` | `@test-generator` | 5, 6, 7, 11, 15 |
| 24 | `tests/property/control-plane.property.test.ts` | Create | `AT-103` (inviolabilidade `L0`, `fast-check numRuns: 100`) e `AT-104` (estabilidade byte/ordem prefixo `L0+L1`, `numRuns: 100`) | `@test-generator` | 5, 6, 7, 11, 17 |
| 25 | `tests/unit/sqlite-store.test.ts` | Create | `AT-107` (CAS + `Promise.all` concorrência sem *lost updates*), `AT-110` (escopo sessão), `AT-113` (WAL + FK + scan estático `node:sqlite` + zero `ExperimentalWarning`) | `@test-generator` | 12, 13, 15 |
| 26 | `tests/integration/context-admit.test.ts` | Create | `AT-101`, `AT-102`, `AT-105`, `AT-106`, `AT-108`, `AT-109`, `AT-110`, `AT-111`, `AT-112` (CLI end-to-end + subprocesso `< 500ms` + exit codes `0/2/3/4/5/6`) | `@test-generator` | 19, 20, 22 |
| 27 | `tests/unit/exit-codes.test.ts`, `tests/unit/cli.test.ts` | Modify | Cobrir `AT-114` (`isAbsolute(rel)` cross-drive, `redactValue` folha string preservando `*tokens`, `.gitignore`, `help context admit`, `describe` com `active_r1`, `< 500ms`) | `@test-generator` | 3, 4, 20, 21 |

**Total Entries:** `27` (cobrindo higiene R0, domínio puro, 3 ports, 3 adapters, 4 casos de uso, CLI `context admit`, `ADR-003` e 5 suítes de testes).

---

## Implementation Chunks

> **Chunking Topology:** 4 chunks mínimos, sequenciais e independentemente verificáveis.

### Chunk 1: R0 Hygiene, Pure Domain Core & Ports
- **Files:** 1–10 (`.gitignore`, `ADR-001`, `registry.ts`, `exit-codes.ts`, `src/domain/*`, `src/ports/*`).
- **Verification:** `npm run typecheck` passa com `0` erros strict em `src/` e `tests/`; nenhum arquivo em `src/domain/` ou `src/ports/` importa `node:sqlite` ou `src/adapters/`.

### Chunk 2: Adapters (`token-counter`, `sqlite`, `fixture-providers`)
- **Files:** 11–14 (`calibrated-lexical.ts`, `sqlite/schema.ts`, `sqlite/sqlite-store.ts`, `fixture-providers.ts`).
- **Verification:** `npm run build` compila limpo; probe em disco confirma `PRAGMA journal_mode = wal`, `foreign_keys = 1` e zero `StatementSync.close()`.

### Chunk 3: Application Use Cases, CLI `context admit` & Manifest
- **Files:** 15–21 (`session-mutex.ts`, `discover.ts`, `compose.ts`, `admit.ts`, `context-admit.ts`, `cli/index.ts`, `help.ts`, `describe.ts`, `manifest.yaml`, `package.json`).
- **Verification:** `npm run build` passa; `node dist/cli/bin.js context admit --help` e `describe --json` funcionam com exit `0` (`stdout` JSON puro, `stderr` vazio).

### Chunk 4: R1 Fixtures, Property-Based, Unit & Integration Tests
- **Files:** 22–27 (`tests/fixtures/r1/*`, `domain-control-plane.test.ts`, `control-plane.property.test.ts`, `sqlite-store.test.ts`, `context-admit.test.ts`, `exit-codes.test.ts`, `cli.test.ts`).
- **Verification:** `npm run verify:r1` e `npm run verify` retornam exit `0`, cobrindo `AT-101..AT-114` e mantendo `22/22` testes do R0 verdes.

---

## Agent Assignment Rationale

> Baseado no catálogo do AgentSpec (`rules/routing.json`):

| Agent | Files Assigned | Why This Agent |
| :--- | :--- | :--- |
| `@data-contracts-engineer` | 3, 4, 9, 14, 21 | Fronteiras de contrato, *path containment*, *redaction*, providers externos e manifesto |
| `@test-generator` | 22–27 | Fixtures determinísticas, *property-based* (`fast-check`), testes concorrentes SQLite e negativos CLI |
| `(general)` | 1, 2, 5–8, 10–13, 15–20 | TypeScript/Node.js 24 LTS (`node:sqlite`, domínio puro, casos de uso, CLI); guiado por Context7 MCP e `ADR-002`/`ADR-003` |

---

## Code Patterns

### Pattern 1: `src/domain/prefix-stability.ts` (Canonical Prefix & SHA-256 Digest)

```ts
import { createHash } from 'node:crypto';
import type { AdmittedContextItem } from './layers.js';

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort((a, b) => a.localeCompare(b));
  const pairs = keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${pairs.join(',')}}`;
}

export function extractPrefixItems(
  items: readonly AdmittedContextItem[],
): readonly AdmittedContextItem[] {
  return items.filter((item) => item.layer === 'L0' || item.layer === 'L1');
}

export function canonicalPrefixBytes(items: readonly AdmittedContextItem[]): Buffer {
  const prefix = extractPrefixItems(items).map((item) => ({
    item_id: item.item_id,
    layer: item.layer,
    ref: item.ref,
    mode: item.mode,
    digest: item.digest,
    content_hash: createHash('sha256').update(canonicalJson(item.content)).digest('hex'),
  }));
  return Buffer.from(canonicalJson(prefix), 'utf8');
}

export function computePrefixDigest(items: readonly AdmittedContextItem[]): string {
  const hex = createHash('sha256').update(canonicalPrefixBytes(items)).digest('hex');
  return `sha256:${hex}`;
}

export function verifyPrefixStability(
  previousPrefixItems: readonly AdmittedContextItem[],
  nextItems: readonly AdmittedContextItem[],
): boolean {
  if (previousPrefixItems.length === 0) return true;
  const nextPrefix = extractPrefixItems(nextItems);
  if (nextPrefix.length < previousPrefixItems.length) return false;
  const prevBytes = canonicalPrefixBytes(previousPrefixItems);
  const nextHeadBytes = canonicalPrefixBytes(nextPrefix.slice(0, previousPrefixItems.length));
  return prevBytes.equals(nextHeadBytes);
}
```

### Pattern 2: `src/adapters/token-counter/calibrated-lexical.ts` (`ADR-003`)

```ts
import { canonicalJson } from '../../domain/prefix-stability.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import type { TokenCounter } from '../../ports/token-counter.js';

const ITEM_FRAMING_TOKENS = 4;
const TOKEN_SEGMENT_RE =
  /[A-Za-z_]+|[0-9]{1,3}|[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]|[^\sA-Za-z0-9_]+|\n+/g;

export function resolveFamilyMultiplier(modelId: string): number {
  const id = modelId.toLowerCase();
  if (id.includes('claude')) return 1.12;
  if (/(gpt-4o|gpt-4\.1|gpt-5|\bo1\b|\bo3\b|\bo4\b|o200k)/.test(id)) return 1.05;
  if (/(gpt-4|gpt-3\.5|cl100k)/.test(id)) return 1.08;
  if (id.includes('gemini')) return 1.1;
  return 1.15;
}

export class CalibratedLexicalTokenCounter implements TokenCounter {
  readonly strategyId = 'calibrated-lexical-v1';

  count(text: string, profile: ModelProfile): number {
    if (text.length === 0) return 0;
    let rawSegments = 0;
    const matches = text.match(TOKEN_SEGMENT_RE);
    if (matches) {
      for (const seg of matches) {
        if (/^[A-Za-z_]+$/.test(seg)) {
          rawSegments += seg.length <= 4 ? 1 : Math.ceil(seg.length / 4);
        } else if (/^\n+$/.test(seg)) {
          rawSegments += Math.min(seg.length, 4);
        } else if (seg.length === 1 && seg.charCodeAt(0) > 0x7f) {
          rawSegments += 1;
        } else {
          rawSegments += Math.max(1, Math.ceil(seg.length / 2));
        }
      }
    }
    const multiplier = resolveFamilyMultiplier(profile.id);
    return Math.max(1, Math.ceil(rawSegments * multiplier));
  }

  countStructured(value: unknown, profile: ModelProfile): number {
    return ITEM_FRAMING_TOKENS + this.count(canonicalJson(value), profile);
  }
}
```

### Pattern 3: `src/adapters/sqlite/sqlite-store.ts` (`BEGIN IMMEDIATE` + `db.isTransaction` + CAS, sem `stmt.close()`)

```ts
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  ScopeViolationError,
  type CommitAdmissionInput,
  type CommitAdmissionResult,
  type SqliteStorePort,
} from '../../ports/sqlite-store.js';
import { INIT_SCHEMA_SQL } from './schema.js';

export class SqliteStoreAdapter implements SqliteStorePort {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath, {
      enableForeignKeyConstraints: true,
      defensive: true,
      timeout: 5000,
      allowUnknownNamedParameters: false,
    });
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec(INIT_SCHEMA_SQL);
  }

  private runInImmediateTx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err: unknown) {
      if (this.db.isTransaction) {
        this.db.exec('ROLLBACK');
      }
      throw err;
    }
  }

  // Nota Node v24.19.0: StatementSync.close() não existe; apenas db.close() é chamado no dispose.
  close(): void {
    this.db.close();
  }
  // commitAdmission() verifica scope (lança ScopeViolationError), checa CAS
  // (UPDATE sessions SET ... WHERE session_id = $sid AND revision = $expected; changes === 1)
  // e grava context_items + projections atomicamente na mesma transação.
}
```

### Pattern 4: `src/application/session-mutex.ts` (FIFO por `session_id`)

```ts
export class SessionMutex {
  private readonly tails = new Map<string, Promise<void>>();

  async runExclusive<T>(sessionId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(sessionId) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const current = previous.then(() => gate);
    this.tails.set(sessionId, current);

    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.tails.get(sessionId) === current) {
        this.tails.delete(sessionId);
      }
    }
  }
}
```

### Pattern 5: `src/ports/context-provider.ts` & Invariante de Confiança

```ts
import type { ContextLayer, OmissionRecord } from '../domain/layers.js';

export interface ScopeRef {
  readonly workspace_id: string;
  readonly project_id: string;
  readonly role: string;
}

export interface ProviderArtifact {
  readonly item_id: string;
  readonly ref: string;
  readonly layer: ContextLayer;
  readonly producer: string;
  readonly origin: string;
  readonly source_revision: string;
  readonly digest: string;
  readonly scope: ScopeRef;
  readonly untrusted_data: boolean;
  readonly validity?: 'current' | 'stale' | 'revoked';
  readonly content: unknown;
}

export class ProviderUnavailableError extends Error {
  readonly providerName: string;
  readonly required: boolean;

  constructor(providerName: string, required: boolean, message: string) {
    super(message);
    this.name = 'ProviderUnavailableError';
    this.providerName = providerName;
    this.required = required;
  }
}

export interface ContextProvider {
  readonly name: string;
  readonly required: boolean;
  discover(query: {
    readonly scope: ScopeRef;
    readonly required_refs: readonly string[];
  }): Promise<{
    readonly artifacts: readonly ProviderArtifact[];
    readonly omissions: readonly OmissionRecord[];
  }>;
}
```

### Pattern 6: `src/contracts/registry.ts` (`assertPathWithinRoot` Cross-Drive Windows)

```ts
import { isAbsolute, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from './exit-codes.js';

export function assertPathWithinRoot(rootDir: string, targetRelPath: string, label: string): string {
  const resolvedRoot = resolve(rootDir);
  const fullPath = resolve(resolvedRoot, targetRelPath);
  const rel = relative(resolvedRoot, fullPath);
  if (isAbsolute(rel) || rel.startsWith('..') || resolve(resolvedRoot, rel) !== fullPath) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Caminho de ${label} fora do diretório raiz permitido: ${targetRelPath}`,
    );
  }
  return fullPath;
}
```

---

## Data Flow

```text
1. CLI recebe: aether context admit request.json --db .aether/aether.db --json
   │
   ▼
2. Lê arquivo (ou stdin via "-") respeitando limite de 10 MiB e JSON.parse
   │   • erro sintático / ausente / > 10 MiB -> exit 2 (stderr JSON, zero DB I/O)
   ▼
3. ContractValidator valida schema === "aether.ContextRequest/v1" (Ajv2020 strict)
   e computeBudgetMetrics valida available_b = input_limit - output_reserve > 0
   │   • falha -> exit 2 (stderr JSON, zero DB I/O)
   ▼
4. admitContext() adquire SessionMutex.runExclusive(request.session_id)
   │
   ▼
5. SqliteStorePort.getSession(session_id)
   │   • se existir com outro (workspace_id, project_id) -> exit 2 (ScopeViolationError)
   │   • se expected_revision !== (session?.revision ?? 0) -> exit 4 (DomainDecisionError, stdout ContextProjection/v1 conflict)
   ▼
6. discoverContext() consulta ContextProviders (Themis, Metis, Logos, Candidates)
   │   • provider obrigatório falha -> exit 5 (stderr JSON, zero mutação DB)
   │   • provider opcional falha -> omissions[] (reason: "provider_unavailable")
   │   • scope mismatch -> descartado (se required_ref -> omission scope_mismatch)
   │   • validity === "revoked" -> omissions[] (reason: "revoked_contribution")
   │   • untrusted_data === true -> bloqueio de promoção a L0
   ▼
7. composeProjection() aplica orçamento L0–L3 com CalibratedLexicalTokenCounter
   │   • required_ref ausente ou tokens(L0) > available_b -> exit 3 (stdout ContextProjection/v1 blocked, zero mutação DB)
   │   • prefixo L0+L1 preservado byte/ordem -> cache_prefix_intact: true
   ▼
8. SqliteStorePort.commitAdmission() em BEGIN IMMEDIATE (WAL + CAS WHERE revision = $expected)
   │   • conflito CAS tardio (multi-processo) -> exit 4 (stdout conflict)
   │   • erro I/O -> ROLLBACK (if db.isTransaction) -> exit 6 (stderr JSON redigido)
   ▼
9. Valida saída contra aether.ContextProjection/v1 (Ajv2020 strict) -> stdout JSON, stderr vazio, exit 0
```

---

## Integration Points

| External System | Integration Type | Authentication |
| :--- | :--- | :--- |
| **Themis (`themis.TaskHandoff/v3`)** | Fixture JSON local atrás de `FixtureThemisProvider` (`ContextProvider`) | N/A (Gate V9 — zero import) |
| **Metis (`metis.Contribution/v1`)** | Fixture JSON local atrás de `FixtureMetisProvider` (`untrusted_data: true`) | N/A (Gate V9) |
| **Logos (`logos.OntologyProjection/v1`)** | Fixture JSON local atrás de `FixtureLogosProvider` (`untrusted_data: true`) | N/A (Gate V9) |
| **SQLite Local (`.aether/aether.db`)** | `node:sqlite` (`DatabaseSync`, WAL + `STRICT`) atrás de `SqliteStorePort` | Permissões locais de filesystem |

---

## Testing Strategy (`AT-101..AT-114`)

| Test Type | ATs Cobertos | File | Tools | Goal |
| :--- | :--- | :--- | :--- | :--- |
| **Unit (Domain, Counter, Mutex)** | `AT-113` (counter D3) | `tests/unit/domain-control-plane.test.ts` | Vitest | `100%` determinismo em `>= 100` repetições; cálculo `available_b`/`soft_ceiling`; FIFO `SessionMutex`; invariante `untrusted` fora de `L0` |
| **Property-Based** | `AT-103`, `AT-104` | `tests/property/control-plane.property.test.ts` | Vitest + `fast-check` (`numRuns: 100`) | `0` omissões/compressões de `L0` quando `tokens(L0) <= available_b`; `100%` estabilidade byte/ordem de `L0+L1` sob admissões arbitrárias `L2`/`L3` |
| **Unit (SQLite WAL & CAS)** | `AT-107`, `AT-110`, `AT-113` | `tests/unit/sqlite-store.test.ts` | Vitest + `node:sqlite` | `wal`, `foreign_keys = 1`, `0` `ExperimentalWarning`, `0` imports `node:sqlite` fora de `src/adapters/sqlite/`, concorrência `Promise.all` sem *lost updates*, isolamento de sessão cross-project |
| **Integration + CLI Smoke** | `AT-101`, `AT-102`, `AT-105`, `AT-106`, `AT-108`, `AT-109`, `AT-110`, `AT-111`, `AT-112` | `tests/integration/context-admit.test.ts` | Vitest + `execFile` | Todos os 6 exit codes (`0/2/3/4/5/6`), pureza `stdout`/`stderr`, conformidade `Ajv2020` de todas as projeções emitidas, `revoked`/prompt-injection contidos, `< 500ms` |
| **Hygiene & Regression** | `AT-114` (+ `AT-001..AT-010`) | `tests/unit/exit-codes.test.ts`, `tests/unit/cli.test.ts` | Vitest | `isAbsolute(rel)` cross-drive, `redactMessage` em folhas `string` preservando `*tokens`, `.gitignore`, `help context admit`, `describe` `active_r1`, `22/22` testes R0 verdes |

---

## Error Handling

| Error Type | Exit Code | `stdout` | `stderr` | Retry? |
| :--- | :---: | :--- | :--- | :---: |
| JSON malformado, schema `v99`, `available_b <= 0`, flag inválida ou colisão de escopo na sessão existente | `2` | Vazio | `ProcessError` JSON | No |
| `tokens(L0) > available_b` ou `required_ref` ausente / `scope_mismatch` obrigatório | `3` | `ContextProjection/v1` (`status: "blocked"`, `window_state: "CRITICAL"`) | Vazio | No (reduzir/fornecer `L0`) |
| `expected_revision !== session.revision` (pré-check ou corrida CAS) | `4` | `ContextProjection/v1` (`status: "conflict"`) | Vazio | Caller re-lê revisão |
| Provider obrigatório indisponível (`ProviderUnavailableError` com `required: true`) | `5` | Vazio | `ProcessError` JSON (`provider`) | Caller decides |
| Falha I/O SQLite, disco ou exceção inesperada | `6` | Vazio | `ProcessError` JSON redigido | No |

---

## Configuration

| Config Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `--db <path>` | string | `.aether/aether.db` | Arquivo SQLite WAL (ou `:memory:` em testes programáticos) |
| `--fixtures-dir <path>` | string | `<pkgRoot>/tests/fixtures/contracts/valid` | Diretório base das fixtures dos providers simulados |
| `--candidates <file>` | string | `undefined` | Lista opcional de itens candidatos `L2`/`L3` |
| `SQLite busy timeout` | integer (ms) | `5000` | Configurado em `new DatabaseSync(dbPath, { timeout: 5000 })` |
| `MAX_INPUT_BYTES` | integer | `10485760` (`10 MiB`) | Limite máximo para `<request-file>`, stdin e `--candidates` |
| `ITEM_FRAMING_TOKENS` | integer | `4` | Overhead estrutural fixo por item em `countStructured()` |

---

## Security Considerations

- **Contenção de dados não confiáveis:** `Metis` e `Logos` entram sempre com `untrusted_data: true`; `assertLayerTrustInvariant()` impede promoção a `L0`; `validity: "revoked"` é rejeitado/omitido antes de entrar na janela.
- **Isolamento de escopo (`workspace_id` + `project_id`):** dupla barreira em `discover` e `SqliteStorePort`; nenhuma mensagem de erro revela conteúdo ou revisão de outro projeto.
- **Path containment Windows/POSIX:** `assertPathWithinRoot` verifica `isAbsolute(rel)` além de `rel.startsWith('..')`, bloqueando escape cross-drive no Windows.
- **Redaction sem cegar métricas:** `redactMessage()` aplicado também em folhas `string` dentro de `redactValue()`, mantendo `SECRET_KEY_PATTERN` seguro para `active_tokens`, `used_tokens`, `lacuna_free_tokens`, `lacuna_tokens`, `available_b` e `tokens`.
- **SQL parametrizado e defensivo:** `allowUnknownNamedParameters: false`, `defensive: true`, `enableForeignKeyConstraints: true` e `STRICT` tables; zero interpolação SQL.
- **Zero shell:** CLI e testes usam `argv` explícito (`parseArgs` / `execFile`).

---

## Observability

| Aspect | Implementation |
| :--- | :--- |
| **Diagnostics** | JSON estruturado redigido exclusivamente em `stderr` para exit codes `2/5/6` |
| **Auditability** | Tabela `projections` grava `request_id`, `revision`, `status`, `window_state`, `available_b`, `used_tokens`, `lacuna_free_tokens`, `cache_prefix_intact`, `prefix_digest` e `payload_json` |
| **Lineage** | Tabela `context_items` preserva `producer`, `origin`, `source_revision`, `digest`, `untrusted_data` e `admitted_revision` |
| **Health** | `aether doctor --json --strict-compile` segue verificando Node `>= 24.0.0`, `node:sqlite`/FTS5 e compilação strict dos 9 schemas |

---

## Revision History

| Version | Date | Author | Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-22` | `design-agent` | Especificação técnica completa do Round 1 (`R1-CONTROL-PLANE-CORE`): arquitetura hexagonal, `ADR-003` (`CalibratedLexicalTokenCounter`), SQLite WAL `STRICT` (com descoberta empírica `StatementSync.close()` ausente em Node `v24.19.0`), CAS + `SessionMutex`, isolamento de escopo em 2 camadas, 27 arquivos em 4 chunks, Context7 MCP validado e fechamento do backlog `LOW` do R0. |
| `1.1` | `2026-12-22` | `ship-agent` | Shipped e arquivado em `.agents/sdd/archive/R1-CONTROL-PLANE-CORE/` (`v0.2.0-r1`). |

---

## Next Step

**Ready for:** `/build .agents/sdd/features/DESIGN_R1_CONTROL_PLANE_CORE.md`
