# DEFINE: Round 1 — Control Plane Core (`R1-CONTROL-PLANE-CORE`)

> Implementar o núcleo determinístico (`D3`) do plano de controle da CLI `aether` (`AE-01`, `AE-04`, `AE-06`), cobrindo camadas `L0–L3`, orçamento por perfil de modelo, estabilidade de prefixo `L0+L1` (KV Cache), persistência SQLite WAL via `node:sqlite` com writer único CAS e mutex por `session_id`, consumo seguro de providers simulados com isolamento de escopo e comando `aether context admit --json`.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R1-CONTROL-PLANE-CORE` (Round 1 — Onda 1 / MVP F1-A, 100% `D3`) |
| **Date** | `2026-12-22` |
| **Author** | `define-agent` |
| **Status** | `✅ Shipped` |
| **Clarity Score** | `15/15` |
| **Baseline** | Branch `master`, commit `7347a62` (`v0.1.0-r0` / `r0-contracts-cli-foundation`, `npm run verify` `22/22` testes) |
| **Source** | [BRAINSTORM_AETHER_CLI.md](./BRAINSTORM_AETHER_CLI.md), [ROUND_CONTROL.md](../../../design/ROUND_CONTROL.md), [SHIPPED_2026-12-22.md](../archive/R0-CONTRACTS-CLI-FOUNDATION/SHIPPED_2026-12-22.md), [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md) e Arquitetura Aether `v0.4` (`AE-01`, `AE-04`, `AE-06`) |

---

## Problem Statement

Sem um núcleo determinístico (`D3`) que governe camadas `L0–L3`, orçamento por perfil de modelo, estabilidade byte/ordem do prefixo `L0+L1` (KV Cache), persistência transacional SQLite WAL com controle de concorrência otimista (`CAS`) e isolamento rígido de escopo sobre dados externos não confiáveis, a CLI `aether` ainda não consegue admitir nem projetar contexto de sessão de forma segura, expondo sessões de agentes a perda de evidências críticas (`L0`), invalidação de cache, *lost updates* concorrentes e vazamento *cross-project*.

---

## Target Users

| User | Role | Pain Point |
| :--- | :--- | :--- |
| **Engenheiro / Harness consumidor de `aether context admit --json`** | Operador de sessões assistidas por agentes (fixtures no R1; hosts reais no R5) | Sofre perda ou compressão silenciosa de contexto obrigatório (`L0`), invalidação frequente de KV Cache por reordenação de prefixo e respostas ambíguas sob conflito de concorrência ou falha de provider. |
| **Implementadores SDD dos Rounds seguintes (`R2`, `R4`, `R3`, `R5`)** | Construtores do plano de dados (`TCP/AIMD`, `OutputFilter`, `Blob`/`FTS5`), continuidade (`Checkpoint`/telemetria), `CTX` e adapters de host | Precisam de ports limpos (`SqliteStorePort`, `TokenCounter`, `ContextProvider`), domínio puro testado por propriedades e schema SQLite WAL estável com CAS antes de acoplar controle dinâmico ou efeitos externos. |
| **Auditor / Governança do Ecossistema Olimpo** | Responsável por segurança, isolamento V9 e conformidade contratual `R05` | Precisa de garantias verificáveis de que contribuições externas (`Metis`/`Logos`) são contidas como dados não confiáveis, de que não há vazamento `workspace_id`/`project_id` e de que o `aether` permanece autônomo. |

---

## Goals

Requisitos priorizados com MoSCoW para o Round 1:

| Priority | Goal |
| :--- | :--- |
| **MUST** | **`AE-01` — Domínio Puro `L0–L3`, Orçamento e Estabilidade de Prefixo `L0+L1`:** implementar em `src/domain/` (`layers`, `token-budget`, `prefix-stability`), com zero dependência de `node:sqlite`, filesystem ou CLI: hierarquia estrita `L0` (obrigatório/inviolável: `themis.TaskHandoff/v3`, `write_scope`, critérios de aceite, erros ativos), `L1` (conhecimento/contratos estáveis vigentes), `L2` (contexto estruturado sob demanda) e `L3` (cauda volátil/turnos); cálculo determinístico `available_b = input_limit - output_reserve` (`available_b <= 0` falha com exit `2`), `lacuna_target = floor(available_b * lacuna_ratio)`, `soft_ceiling = available_b - lacuna_target`, `used_tokens` e `lacuna_free_tokens = max(0, available_b - used_tokens)`; inviolabilidade de `L0` (`mode: "full"`, nunca omitido/comprimido; `tokens(L0) > available_b` ou `required_ref` ausente retorna `status: "blocked"` em `stdout` com exit `3` e zero mutação persistida); estabilidade byte/ordem do prefixo `L0+L1` (ordenação canônica `L0` antes de `L1`, imutável sob admissões subsequentes de `L2`/`L3`, reportando `budget.cache_prefix_intact: true`). |
| **MUST** | **`AE-06` — Persistência SQLite WAL (`node:sqlite`), CAS e Mutex por `session_id`:** definir o port `SqliteStorePort` em `src/ports/` e implementá-lo exclusivamente em `src/adapters/sqlite/` usando `node:sqlite` (`DatabaseSync`, `ADR-002`: `enableForeignKeyConstraints: true`, `defensive: true`, `timeout: 5000`, `allowUnknownNamedParameters: false`, `PRAGMA journal_mode = WAL`, `PRAGMA synchronous = NORMAL`), com zero imports de `node:sqlite` em `src/domain/` ou `src/application/`; criar modelo transacional idempotente para `Session`, `ContextItem` e `Projection` com FKs e índices por `(session_id, revision)` e `(workspace_id, project_id)`; impor writer único via CAS (`expected_revision === 0` para sessão nova, `expected_revision === session.revision` para sessão existente; divergência aborta sem mutação parcial e retorna `status: "conflict"` em `stdout` com exit `4`); combinar mutex por `session_id` com transação `BEGIN IMMEDIATE` prevenindo *lost updates*. |
| **MUST** | **`AE-04` — Port `ContextProvider`, Fixtures Simuladas, Dados Não Confiáveis e Isolamento de Escopo:** definir o port `ContextProvider` em `src/ports/` e adapters simulados em `src/adapters/fixture-providers/` consumindo e validando via `Ajv2020` strict as fixtures `themis.TaskHandoff/v3`, `metis.Contribution/v1` e `logos.OntologyProjection/v1`; tratar contribuições externas (`Metis`, `Logos`) estritamente como dados não confiáveis (`untrusted_data: true`), impedindo promoção implícita a `L0` ou interpretação como instruções, rejeitando/omitindo itens com `validity: "revoked"` e preservando proveniência (`origin`, `revision`, `digest`); impor isolamento estrito de escopo (`workspace_id` / `project_id`) bloqueando leitura/admissão de artefato ou continuação de `session_id` cross-workspace/cross-project; distinguir falha de provider obrigatório (exit `5` `PROVIDER_UNAVAILABLE`, `stderr` JSON, `stdout` vazio) de provider opcional (degradação determinística com registro em `omissions[]`, exit `0`). |
| **MUST** | **CLI `aether context admit --json` e Fronteira de Contratos:** implementar o comando `aether context admit --json` (entrada `aether.ContextRequest/v1` via arquivo/stdin com flags explícitas e zero interpolação de shell; saída `aether.ContextProjection/v1` validada por `Ajv2020` strict em `stdout`), aderindo integralmente aos exit codes canônicos do `ADR-001` (`0` OK, `2` schema/args inválido, `3` `BLOCKED_REQUIRED_CONTEXT`, `4` `CAS_REVISION_CONFLICT`, `5` `PROVIDER_UNAVAILABLE`, `6` falha operacional) e pureza estrita `stdout`/`stderr`; atualizar `manifest.yaml`, `describe --json` e `help` (`aether help context admit`) mantendo lazy dynamic imports em `src/cli/index.ts`. |
| **MUST** | **Planejamento do `ADR-003` (`TokenCounter` Determinístico `D3`):** planejar `design/ADR-003-deterministic-token-counter.md` para validação via **Context7 MCP** na Fase 2 (`/design`), definindo a interface `TokenCounter` em `src/ports/` e a estratégia determinística `D3` por perfil de modelo (zero rede, zero addons nativos obrigatórios no Windows 11, reprodutibilidade bit-a-bit). |
| **MUST** | **Suíte de Testes *Property-Based* e Negativos:** cobrir com `fast-check` (`>= 100` runs por invariante) a preservação de `L0` e a estabilidade byte/ordem do prefixo `L0+L1`; cobrir em testes negativos `L0 > available_b` (exit `3`), `required_ref` ausente (exit `3`), conflito CAS e concorrência (exit `4`), provider obrigatório indisponível (exit `5`) vs. opcional (exit `0`), isolamento cross-project/cross-workspace e contenção de contribuições externas (`untrusted_data`, `validity: "revoked"`). |
| **SHOULD** | **Backlog de Higiene `LOW` herdado do Round 0 (`SHIPPED_2026-12-22.md`):** (1) `src/contracts/registry.ts`: adicionar `isAbsolute(rel)` junto a `rel.startsWith('..')` para bloquear travessia cross-drive no Windows e validar campos de `manifest.yaml` usados por `describe`; (2) `src/contracts/exit-codes.ts`: avaliar/aplicar `redactMessage()` em folhas `string` dentro de `redactValue()` mantendo disciplina de `SECRET_KEY_PATTERN` para campos `*tokens` (`available_b`, `used_tokens`, `lacuna_free_tokens`, `tokens`, `active_tokens`, `lacuna_tokens`); (3) `.gitignore`: incluir `*.db*` e `.aether/`; (4) `package.json`: criar script `verify:r1` preservando `tsconfig.test.json` no typecheck strict e manter `npm run verify` alinhado; (5) documentação (`ADR-001`, `manifest.yaml`): alinhar detalhes textuais menores (`details` vs. `errors[]` e flag `doctor --strict-compile`). |
| **COULD** | **Flags explícitas de isolamento em runtime:** suportar `--db <path>` e `--fixtures-dir <path>` em `aether context admit` (além de default determinístico local) para execução hermeticamente isolada em testes e automações, sem introduzir estado global oculto. |

**Priority Guide:**
- **MUST** = O Round 1 falha sem isso.
- **SHOULD** = Importante e planejado para o Round 1 (inclui o backlog `LOW` do R0); contorno pontual apenas com justificativa no `/design` ou `/validate`.
- **COULD** = Conveniência de automação/isolamento; pode ser ajustado no `/design` preservando a fronteira de contratos congelada.

---

## Success Criteria

Resultados mensuráveis (todos verificáveis via execução direta na Fase 3.5 `/validate`):

- [ ] `100%` das propriedades `fast-check` (`>= 100` runs por propriedade) passam: `0` omissões ou compressões de `L0` quando `tokens(L0) <= available_b`; `100%` de estabilidade byte/ordem do prefixo `L0+L1` sob admissões subsequentes de `L2`/`L3`.
- [ ] `100%` dos casos negativos canônicos retornam exit codes e canais exatos (`ADR-001`): `L0 > available_b` e `required_ref` ausente → exit `3` (`stdout` JSON `status: "blocked"`, `stderr` vazio, `0` mutações no SQLite); conflito CAS → exit `4` (`stdout` JSON `status: "conflict"`, `stderr` vazio, `0` *lost updates*); provider obrigatório indisponível → exit `5` (`stderr` JSON, `stdout` vazio); provider opcional indisponível → exit `0` com registro em `omissions[]`; payload/args inválidos (`v99`, `input_limit <= output_reserve`, flag inválida) → exit `2` (`stderr` JSON, `0` efeitos).
- [ ] `100%` de isolamento de escopo (`0` vazamentos em testes negativos cross-workspace/cross-project) e `100%` das contribuições externas (`Metis`/`Logos`) contidas como dados não confiáveis (`0` promoções implícitas para `L0`; `100%` dos itens `validity: "revoked"` rejeitados/omitidos).
- [ ] `100%` das projeções emitidas por `aether context admit --json` (em `exit 0`, `3` e `4`) validam contra `contracts/aether.context-projection.v1.schema.json` sob `Ajv2020` strict.
- [ ] Persistência SQLite WAL verificada em disco: `0` imports de `node:sqlite` fora de `src/adapters/sqlite/`, `PRAGMA journal_mode = wal`, `PRAGMA foreign_keys = 1` e `0` `ExperimentalWarning` em `stderr`.
- [ ] Determinismo e performance: `TokenCounter` `100%` determinístico (`D3`, `0` chamadas de rede, saída idêntica em `>= 100` repetições); cold start de `aether doctor --json` e `aether describe --json` mantido `< 500ms` (lazy imports preservados); `aether context admit --json` `< 500ms` em workload de fixtures locais.
- [ ] `100%` dos itens do backlog de higiene `LOW` do R0 fechados (`isAbsolute(rel)` cross-drive em `registry.ts`, `redactMessage` em folhas `string` preservando campos `*tokens`, `.gitignore` com `*.db*` e `.aether/`, `verify:r1` com `tsconfig.test.json`, alinhamento documental `ADR-001`/`manifest.yaml`).
- [ ] `0` erros em `npm run typecheck` (`tsconfig.json` + `tsconfig.test.json`), `0` regressões nos `22/22` testes existentes do R0 e `0` violações de Gate V9 (`0` imports de CLIs irmãs do Olimpo, `0` daemon ou `graph.db`).
- [ ] `design/ADR-003-deterministic-token-counter.md` publicado e validado via **Context7 MCP** na Fase 2 (`/design`).
- [ ] Gate `/validate` da Fase 3.5 aprovado com score **`>= 90` por dimensão** nos 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) e veredito **`PASS`**.

---

## Acceptance Tests

| ID | Scenario | Given | When | Then |
| :--- | :--- | :--- | :--- | :--- |
| **AT-101** | Happy path `aether context admit --json` (sessão nova) | Banco SQLite WAL novo, fixtures válidas (`themis.TaskHandoff/v3`, `metis.Contribution/v1`, `logos.OntologyProjection/v1`) no escopo `ws-01`/`proj-a` e `aether.ContextRequest/v1` com `expected_revision: 0` | Executar `aether context admit --json` | Exit code `0`; `stdout` contém exatamente `1` JSON válido em `aether.ContextProjection/v1` com `status: "ok"`, `revision: 1`, `window_state: "FLOW_NORMAL"`, `budget.cache_prefix_intact: true`, itens `L0` em `mode: "full"` e `L1`/`L2` admitidos; `stderr` vazio; registros persistidos em `sessions`, `context_items` e `projections`. |
| **AT-102** | Admissão incremental e estabilidade do prefixo `L0+L1` | Sessão persistida em `revision: 1` com prefixo `L0+L1` estabelecido | Executar nova admissão com `expected_revision: 1` incluindo itens `L3` | Exit code `0`; `revision: 2`; `budget.cache_prefix_intact: true`; sequência ordenada, conteúdo e digest do prefixo `L0+L1` permanecem byte-a-byte idênticos ao estado de `revision: 1`. |
| **AT-103** | *Property-based* (`fast-check`): inviolabilidade de `L0` | Gerador arbitrário de conjuntos `L0`/`L1`/`L2`/`L3` e perfis de modelo válidos com `tokens(L0) <= available_b` | Executar `>= 100` runs em `fast-check` | `100%` dos itens `L0` aparecem na projeção com `mode: "full"`; `0` itens `L0` são omitidos, truncados ou comprimidos independentemente do volume de `L1–L3`. |
| **AT-104** | *Property-based* (`fast-check`): estabilidade byte/ordem de prefixo `L0+L1` | Gerador arbitrário de prefixos `L0+L1` seguidos por sequências arbitrárias de admissões `L2`/`L3` | Executar `>= 100` runs em `fast-check` | A serialização canônica e o digest SHA-256 do prefixo `L0+L1` antes e depois de cada admissão `L2`/`L3` são sempre idênticos (`cache_prefix_intact === true`). |
| **AT-105** | Negativo: overflow de `L0` (`tokens(L0) > available_b`) | Perfil de modelo com `available_b` insuficiente para o conjunto obrigatório `L0` | Executar `aether context admit --json` | Exit code `3` (`BLOCKED_REQUIRED_CONTEXT`); `stdout` emite `aether.ContextProjection/v1` válido com `status: "blocked"` e `window_state: "CRITICAL"`; `stderr` vazio; revisão e itens no SQLite permanecem inalterados (`0` mutações parciais). |
| **AT-106** | Negativo: `required_ref` obrigatória ausente | `aether.ContextRequest/v1` listando referência em `required_refs` inexistente nos providers configurados | Executar `aether context admit --json` | Exit code `3` (`BLOCKED_REQUIRED_CONTEXT`); `stdout` emite `aether.ContextProjection/v1` com `status: "blocked"` e referência ausente registrada em `omissions[]`; `stderr` vazio; `0` mutações persistidas. |
| **AT-107** | Negativo: conflito CAS e concorrência na mesma `session_id` | (a) Sessão em `revision: 2` recebendo `expected_revision: 1`; (b) duas admissões concorrentes sobre o mesmo `expected_revision` via mutex + `BEGIN IMMEDIATE` | Executar admissão divergente e par concorrente | Em (a), exit code `4` (`CAS_REVISION_CONFLICT`), `stdout` `status: "conflict"`, `stderr` vazio, revisão mantida em `2`. Em (b), exatamente `1` operação vence (`exit 0`, `revision` incrementada em `+1`) e a conflitante recebe `exit 4` (`0` *lost updates*). |
| **AT-108** | Negativo: provider obrigatório indisponível | Provider obrigatório (`Themis` / fonte de `required_ref`) simulando indisponibilidade/erro de leitura | Executar `aether context admit --json` | Exit code `5` (`PROVIDER_UNAVAILABLE`); `stdout` vazio; `stderr` emite `1` JSON estruturado de erro (`code`, `exit_code`, `message` redigida e identificação do provider); `0` mutação em disco. |
| **AT-109** | Degradação determinística: provider opcional indisponível | Provider obrigatório saudável e provider opcional (`Metis` ou `Logos` não exigido em `required_refs`) indisponível | Executar `aether context admit --json` | Exit code `0`; `stdout` emite `aether.ContextProjection/v1` válida com `status: "ok"`, `L0` preservado e entrada correspondente registrada em `omissions[]` (sem mascarar a ausência). |
| **AT-110** | Negativo: isolamento de escopo (`workspace_id` / `project_id`) | (a) Artefato fixture com `scope.project_id: "proj-b"` solicitado por sessão em `proj-a`; (b) tentativa de admitir em `session_id` existente pertencente a outro `workspace_id` ou `project_id` | Executar `aether context admit --json` | Bloqueio explícito sem vazar conteúdo ou metadados privados do outro escopo (`0` itens cross-project admitidos em `admitted_items`, `0` mutação da sessão original). |
| **AT-111** | Segurança: contenção de dados não confiáveis (`Metis` / `Logos`) | Fixture `metis.Contribution/v1` com `validity: "revoked"` e outra contendo texto simulando diretiva/instrução de promoção a `L0` | Executar pipeline de admissão | Item `revoked` é rejeitado/omitido deterministicamente (não entra em `admitted_items`); item válido permanece marcado com `untrusted_data: true`, jamais promovido a `L0`, preservando `origin`, `revision` e `digest`. |
| **AT-112** | Fronteira CLI/Contrato e falha operacional | (a) Payload com `schema: "aether.ContextRequest/v99"`, campo obrigatório ausente, `input_limit <= output_reserve` ou flag desconhecida; (b) falha simulada de I/O no adapter SQLite | Executar `aether context admit --json` | Em (a), exit code `2` (`INVALID_SCHEMA_OR_ARGS`), `stdout` vazio, `stderr` JSON estruturado, `0` efeitos em disco. Em (b), exit code `6` (`OPERATIONAL_FAILURE`), `stdout` vazio, `stderr` JSON com mensagem redigida. |
| **AT-113** | Encapsulamento `ADR-002`, SQLite WAL e `TokenCounter` `D3` | Banco SQLite em disco criado pelo adapter; árvore `src/`; `TokenCounter` configurado por `model_profile` | Inspecionar PRAGMAs, imports estáticos e executar `TokenCounter` `>= 100` vezes | `PRAGMA journal_mode` retorna `wal`; `PRAGMA foreign_keys` retorna `1`; `0` `ExperimentalWarning` em `stderr`; `0` imports de `node:sqlite` fora de `src/adapters/sqlite/`; `TokenCounter` retorna valores idênticos em `100%` das repetições sem chamadas de rede. |
| **AT-114** | Higiene `LOW` do R0, performance e Gate V9 | Código pós-build do Round 1 | Executar testes de `registry.ts`, `exit-codes.ts`, checagem de `.gitignore`, cold start de CLI, `npm run verify:r1` e scan de imports | `isAbsolute(rel)` bloqueia travessia cross-drive; `redactValue` redige segredos em folhas `string` preservando campos `*tokens` (`active_tokens`, `used_tokens`, `lacuna_free_tokens`, `lacuna_tokens`); `.gitignore` contém `*.db*` e `.aether/`; `doctor --json` e `describe --json` `< 500ms`; `verify:r1` inclui `tsconfig.test.json` e `22/22` testes R0 seguem verdes; `0` imports de CLIs irmãs do Olimpo. |

---

## Out of Scope

Explicitamente **NÃO** incluído no Round 1 (reservado aos próximos rounds ou cortado por YAGNI):

- Controlador dinâmico **TCP/AIMD + Lacuna** com redução multiplicativa e histerese completa entre estados (`AE-02`), `OutputFilter` (`Snip` XOR `RTK`), Blob Store imutável SHA-256 com escrita atômica (`temp + fsync + rename`), índice FTS5 e comandos `aether output/window` (**Round 2**).
- `Checkpoint`/`restore` com revalidação runtime de `TaskAuthorization/v3` (`AE-07`), telemetria append-only NDJSON/OTel `MetricEvent` com deduplicação por `event_id` (`AE-08`) e comando `aether benchmark run` (**Round 4**).
- Plano de Dados `CTX` (`ripgrep` + `Tree-sitter`/LSP + endpoint MCP read-only, `AE-03`) (**Onda 2 — Round 3**).
- Adapters reais de harness (`GitHub Copilot`, `Antigravity`, `Codex`, `Claude` via `LifecycleBridge`; `OpenCode` diferido) (**Onda 2 — Round 5**).
- Resumo semântico via LLM (**D2**), `graph.db` compartilhado, daemon/broker central residente, chamadas de rede para tokenização ou providers externos, plugin de distribuição do Olimpo e Agent Factory.

> **Nota de fronteira (`window_state`):** no Round 1, `window_state` em `aether.ContextProjection/v1` adota apenas os estados determinísticos de baseline (`FLOW_NORMAL` em admissão saudável e `CRITICAL` em bloqueio de `L0`). A máquina de estados dinâmica com histerese (`MICRO_PRESSURE` / `COMPACTION` via `checkpoint + renew` D3) pertence integralmente ao **Round 2**.

---

## Constraints

| Type | Constraint | Impact |
| :--- | :--- | :--- |
| **Technical** | Node.js `>= 24.0.0` (local `v24.19.0`), TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), ESM `NodeNext`, Windows 11 + Git Bash 5.3 / Linux | Paths portáveis (`node:path`), zero `node-gyp`/MSVC obrigatório para SQLite (`ADR-002`), zero interpolação de shell (`argv` explícito). |
| **Technical** | Driver SQLite canônico `node:sqlite` (`DatabaseSync`, `ADR-002`) atrás de `SqliteStorePort` | Proíbe import direto de `node:sqlite` em `src/domain/`, `src/application/` ou `src/cli/`; garante troca barata se necessário no futuro. |
| **Contract** | Schemas R0 em `contracts/` estão congelados com `additionalProperties: false` (`ADR-001`) | `aether.ContextRequest/v1` e `aether.ContextProjection/v1` devem manter compatibilidade integral com `tests/conformance/` e as fixtures R0; detalhes de entrada de candidatos/flags devem ser resolvidos no `/design` sem quebrar contratos R0. |
| **Security** | Dados externos (`Metis`/`Logos`) são não confiáveis e `SECRET_KEY_PATTERN` não pode mascarar métricas `*tokens` | Nenhuma promoção implícita para `L0`; redaction defensiva em `stderr` e folhas `string` preservando `available_b`, `used_tokens`, `lacuna_free_tokens`, `tokens`, `active_tokens` e `lacuna_tokens`. |
| **Performance** | Startup do `node.exe` no Windows 11 consome ~`253ms`; gate local de cold start `< 500ms` | Manter lazy dynamic imports por comando em `src/cli/index.ts`; não carregar `node:sqlite` ou `Ajv2020` em comandos que não precisam deles (`help`, `version`, `describe`). |
| **Governance** | Gates V9 do Olimpo (sem importação de internals de `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`; sem daemon; sem `graph.db`) | Consumo apenas via fixtures locais e contratos JSON Schema `2020-12`. |
| **Quality** | Sem KB nativa TypeScript/SQLite/tokenizer no AgentSpec | Consulta obrigatória ao **Context7 MCP** na Fase 2 (`/design`) para `ADR-003` (`TokenCounter`), transações/WAL em `node:sqlite` (`Node 24`) e APIs `fast-check`/`Vitest`. Gate `/validate >= 90` por dimensão (`PASS`). |

---

## Technical Context

> Contexto essencial para a Fase 2 (`/design`) — orienta organização modular hexagonal e validações Context7 MCP.

| Aspect | Value | Notes |
| :--- | :--- | :--- |
| **Deployment Location** | `src/domain/` (`layers`, `token-budget`, `prefix-stability`), `src/application/` (`discover`, `compose`, `admit`), `src/ports/` (`sqlite-store`, `token-counter`, `context-provider`), `src/adapters/` (`sqlite/`, `fixture-providers/`), `src/cli/commands/` (`context-admit`), `src/contracts/` (higiene `registry.ts`, `exit-codes.ts`), `tests/{unit,property,integration,conformance}/`, `design/ADR-003-*.md`, `manifest.yaml`, `.gitignore`, `package.json` | Segue layout hexagonal da Seção 6 da Arquitetura `v0.4` e `ROUND_CONTROL.md`. |
| **KB Domains** | `genai`, `testing`, `data-quality`, `data-modeling`, `python` (`patterns/clean-architecture.md`) — referência conceitual transversal + **Context7 MCP obrigatório no `/design`** | Consultado `_index.yaml` (25 domínios voltados a Data Engineering/Python; sem domínio nativo TS/Node/SQLite/tokenizer). |
| **IaC Impact** | `None` | CLI local-first; persistência em SQLite WAL local (e `:memory:` em testes unitários). |

---

## Data Contract (Contratos de Fronteira & Esquema SQLite WAL — Round 1)

### 1. Contratos de Fronteira JSON Schema `2020-12` (Reaproveitados do R0)

| Schema ID | Direção no R1 | Papel no Pipeline `admit` | Restrição Chave |
| :--- | :--- | :--- | :--- |
| `aether.ContextRequest/v1` | Entrada CLI | Define `request_id`, `session_id`, `harness`, `scope`, `model_profile` (`input_limit`, `output_reserve`, `lacuna_ratio`), `required_refs` e `expected_revision` | `additionalProperties: false`; versão divergente falha com exit `2` antes de efeitos |
| `aether.ContextProjection/v1` | Saída CLI (`stdout` em exit `0`, `3`, `4`) | Entrega `status` (`ok`/`blocked`/`conflict`), `revision`, `window_state`, `budget` (`available_b`, `used_tokens`, `lacuna_free_tokens`, `cache_prefix_intact`), `admitted_items` (`L0–L3`) e `omissions` | `additionalProperties: false`; validado por `Ajv2020` strict antes da emissão |
| `themis.TaskHandoff/v3` | Entrada Provider (`Themis` fixture) | Fonte protegida de `L0` (`write_scope`, `objective`, `acceptance_criteria`, `revision`, `digest`, `layer_hint: "L0"`) | Obrigatório quando referenciado em `required_refs`; `scope` deve casar exatamente |
| `metis.Contribution/v1` | Entrada Provider (`Metis` fixture) | Contribuição federada em `L1`/`L2` com `validity` (`current`/`stale`/`revoked`) e `untrusted_data: true` | Nunca promovida a `L0`; `validity: "revoked"` é rejeitada/omitida |
| `logos.OntologyProjection/v1` | Entrada Provider (`Logos` fixture) | Projeção semântica delimitada em `L1`/`L2` (`approved_contract_ref`, `observed_state_status`, `entities`, `digest`) | Tratada como dado não confiável com proveniência explícita |

> **Nota para o `/design`:** como `aether.ContextRequest/v1` possui `additionalProperties: false`, o `/design` deve preservar integralmente a compatibilidade com todas as fixtures e testes de conformidade do R0 enquanto define explicitamente como candidatos opcionais/auxiliares e overrides de caminho (`--db`, `--fixtures-dir`) chegam ao comando `aether context admit`.

### 2. Esquema Relacional SQLite WAL (`SqliteStorePort`)

| Tabela | Colunas Principais | Chaves, Índices e Invariantes | PII / Segredo? |
| :--- | :--- | :--- | :--- |
| `sessions` | `session_id TEXT`, `workspace_id TEXT`, `project_id TEXT`, `role TEXT`, `revision INTEGER`, `window_state TEXT`, `prefix_digest TEXT`, `created_at TEXT`, `updated_at TEXT` | `PRIMARY KEY (session_id)`; `CHECK (revision >= 0)`; índice em `(workspace_id, project_id)` para isolamento de escopo | No |
| `context_items` | `item_id TEXT`, `session_id TEXT`, `layer TEXT`, `position INTEGER`, `ref TEXT`, `producer TEXT`, `origin TEXT`, `source_revision TEXT`, `digest TEXT`, `untrusted_data INTEGER`, `tokens INTEGER`, `mode TEXT`, `content_json TEXT`, `admitted_revision INTEGER`, `created_at TEXT` | `PRIMARY KEY (session_id, item_id)`; `FOREIGN KEY (session_id) REFERENCES sessions(session_id)`; `CHECK (layer IN ('L0','L1','L2','L3'))`; `CHECK (tokens >= 0)`; `CHECK (untrusted_data IN (0, 1))`; índice em `(session_id, layer, position)` preservando ordem canônica de `L0+L1` | Possible em `content_json` (nunca emitir conteúdo em `stderr` de erro) |
| `projections` | `projection_id TEXT`, `session_id TEXT`, `request_id TEXT`, `revision INTEGER`, `status TEXT`, `window_state TEXT`, `available_b INTEGER`, `used_tokens INTEGER`, `lacuna_free_tokens INTEGER`, `cache_prefix_intact INTEGER`, `prefix_digest TEXT`, `payload_json TEXT`, `created_at TEXT` | `PRIMARY KEY (projection_id)`; `FOREIGN KEY (session_id) REFERENCES sessions(session_id)`; `UNIQUE (session_id, revision)` (blindagem extra contra escritas duplicadas); índice em `(request_id)` | No |

### 3. Mapeamento Canônico de Exit Codes para `aether context admit --json` (`ADR-001`)

| Exit Code | Código Simbólico | Condição no Round 1 | `stdout` | `stderr` | Mutação SQLite |
| :---: | :--- | :--- | :--- | :--- | :---: |
| `0` | `OK` | Admissão concluída (incluindo degradação de provider opcional em `omissions[]`) | `aether.ContextProjection/v1` (`status: "ok"`) | Vazio | Commit atômico (`revision = expected + 1`) |
| `2` | `INVALID_SCHEMA_OR_ARGS` | Schema inválido/versão incompatível (`v99`), flags inválidas ou `input_limit <= output_reserve` | Vazio | JSON de erro (`ProcessError`) | Nenhuma |
| `3` | `BLOCKED_REQUIRED_CONTEXT` | `tokens(L0) > available_b` ou `required_ref` não resolvida | `aether.ContextProjection/v1` (`status: "blocked"`) | Vazio | Nenhuma |
| `4` | `CAS_REVISION_CONFLICT` | `expected_revision !== session.revision` (ou `> 0` para sessão inexistente) | `aether.ContextProjection/v1` (`status: "conflict"`) | Vazio | Nenhuma |
| `5` | `PROVIDER_UNAVAILABLE` | Provider obrigatório indisponível ao resolver `L0`/`required_refs` | Vazio | JSON de erro (`ProcessError` com provider) | Nenhuma |
| `6` | `OPERATIONAL_FAILURE` | Falha inesperada de I/O SQLite, disco ou erro interno | Vazio | JSON de erro (`ProcessError` redigido) | Rollback |

### 4. Freshness, Completeness & Lineage

- **Freshness:** toda admissão exige `expected_revision` explícito; artefatos externos exigem `revision` e `digest` SHA-256 válidos; contribuições `Metis` com `validity: "revoked"` são rejeitadas/omitidas antes de entrar na janela.
- **Completeness:** `100%` dos itens `L0` admitidos em `mode: "full"`; qualquer ausência opcional ou bloqueio obrigatório é registrado explicitamente em `omissions[]` (nunca silenciado).
- **Lineage:** `context_items` preserva `producer`, `origin`, `source_revision`, `digest`, `untrusted_data` e `admitted_revision`; `projections` armazena `prefix_digest` e `payload_json` para auditoria determinística de KV Cache e CAS.

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
| :--- | :--- | :--- | :--- |
| **A-101** | `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, FTS5 ativo, zero `ExperimentalWarning`) em Node.js `v24.19.0` atende transações `BEGIN IMMEDIATE` e WAL em Windows 11/NTFS | Poderia exigir fallback para `better-sqlite3` conforme contingência do `ADR-002` | `[x]` (validado no `ADR-002`; WAL em disco será exercitado no `AT-113`) |
| **A-102** | É possível escolher um `TokenCounter` 100% determinístico `D3` (estimador calibrado ou tokenizer local sem rede e sem addons nativos) validado via Context7 MCP no `ADR-003` | Um pacote dependente de rede ou C++ nativo violaria D3 ou quebraria instalação no Windows 11 | `[x]` (validado via Context7 MCP `/niieani/gpt-tokenizer` e `/dqbd/tiktoken` — ver `ADR-003`) |
| **A-103** | Os schemas congelados do R0 (`aether.ContextRequest/v1` e `aether.ContextProjection/v1`, `additionalProperties: false`) suportam integralmente o contrato de entrada/saída de `aether context admit --json` sem bump para `v2` | Se um campo obrigatório novo for indispensável no payload, exigirá decisão explícita de evolução de schema antes do `/build` | `[x]` (campos verificados nos schemas atuais em `contracts/`) |
| **A-104** | Mutex intra-processo por `session_id` + `BEGIN IMMEDIATE` + `timeout: 5000` + `UNIQUE (session_id, revision)` no SQLite WAL bastam para garantir CAS determinístico em concorrência local no MVP F1-A | Contenção pesada multi-processo além do `busy_timeout` poderia retornar exit `6` em vez de retry/CAS `4` | `[ ]` (validar cenário concorrente no `/design` e `AT-107`) |
| **A-105** | Fixtures locais (`themis.TaskHandoff/v3`, `metis.Contribution/v1`, `logos.OntologyProjection/v1`) cobrem com realismo suficiente o port `ContextProvider` no Round 1 sem acoplar CLIs irmãs | Diferenças futuras de protocolo exigirão apenas novos adapters atrás de `ContextProvider` (sem alterar domínio) | `[x]` (alinhado ao Gate V9 e fixtures verificadas no R0) |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
| :--- | :---: | :--- |
| **Problem** | `3/3` | Frase única específica ligando ausência de Control Plane D3 (`L0–L3`, KV Cache, CAS, escopo) aos riscos de perda de evidência, invalidação de cache, *lost updates* e vazamento cross-project |
| **Users** | `3/3` | Três personas concretas (operador/harness, implementadores dos rounds seguintes, auditoria Olimpo) com dores distintas e acionáveis |
| **Goals** | `3/3` | MoSCoW completo cobrindo `AE-01`, `AE-04`, `AE-06`, CLI `context admit --json`, planejamento do `ADR-003`, testes `fast-check`/negativos e todo o backlog `LOW` do R0 |
| **Success** | `3/3` | 10 critérios numéricos e diretamente verificáveis (`>= 100` runs `fast-check`, exit codes `0/2/3/4/5/6`, `0` vazamentos cross-project, `< 500ms`, `22/22` R0 preservados, gate `>= 90`) |
| **Scope** | `3/3` | Fronteira nítida do Round 1 com nota explícita sobre `window_state` baseline e exclusões claras para `R2`, `R3`, `R4`, `R5`, `D2`, `graph.db` e daemon |
| **Total** | **`15/15`** | **HIGH — pronto para `/design`** |

**Minimum to proceed: 12/15** (meta solicitada pelo usuário: `>= 14/15` — atendida com `15/15`)

---

## Open Questions

None - ready for Design.

*(Decisões técnicas de implementação — escolha exata do algoritmo/biblioteca do `TokenCounter` `D3` no `ADR-003`, formato exato de entrada para itens candidatos/flags `--db`/`--fixtures-dir` em `aether context admit`, política exata de mapeamento de bloqueio cross-project entre exit `2`/`3`/`6`, estratégia de mutex por `session_id` e ordem detalhada de `BEGIN IMMEDIATE` em `node:sqlite` — serão fechadas com consulta ao **Context7 MCP** na Fase 2 `/design`.)*

---

## Revision History

| Version | Date | Author | Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-22` | `define-agent` | Especificação inicial do Round 1 (`R1-CONTROL-PLANE-CORE`, `AE-01`/`AE-04`/`AE-06`, 100% `D3`), derivada de `ROUND_CONTROL.md`, `BRAINSTORM_AETHER_CLI.md`, `SHIPPED_2026-12-22.md`, `ADR-001` e `ADR-002`, no baseline `7347a62`. Clarity Score `15/15`. |
| `1.1` | `2026-12-22` | `define-agent` | Alinhada a exclusão de escopo do Round 5 (`R5-HARNESS-ADAPTERS`) à decisão do usuário: **GitHub Copilot**, **Antigravity**, **Codex** e **Claude**; **OpenCode** diferido. |
| `1.2` | `2026-12-22` | `design-agent` | Status atualizado para `Designed` e `A-102` validada após `/design` (`DESIGN_R1_CONTROL_PLANE_CORE.md` + `ADR-003`). |
| `1.3` | `2026-12-22` | `ship-agent` | Shipped e arquivado em `.agents/sdd/archive/R1-CONTROL-PLANE-CORE/` (`v0.2.0-r1`); PK composta `(session_id, item_id)` sincronizada (`BL-R1-02`). |

---

## Next Step

**Ready for:** `/design .agents/sdd/features/DEFINE_R1_CONTROL_PLANE_CORE.md` (incluindo validação via **Context7 MCP** e criação de `design/ADR-003-deterministic-token-counter.md`).
