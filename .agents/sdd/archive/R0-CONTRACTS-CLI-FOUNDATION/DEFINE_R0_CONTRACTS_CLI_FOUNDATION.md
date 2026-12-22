# DEFINE: Round 0 — Contracts & CLI Foundation (`R0-CONTRACTS-CLI-FOUNDATION`)

> Estabelecer a fundação reproduzível, os contratos JSON Schema 2020-12 aderentes ao envelope `R05`, o entrypoint determinístico da CLI `aether` (`doctor`/`describe`/exit codes `0/2/3/4/5/6`) e a suíte canônica de fixtures que ancoram todo o MVP F1-A.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R0-CONTRACTS-CLI-FOUNDATION` (Round 0 — Onda 1 / MVP F1-A) |
| **Date** | `2026-12-22` |
| **Author** | `define-agent` |
| **Status** | `✅ Shipped` |
| **Clarity Score** | `15/15` |
| **Source** | [BRAINSTORM_AETHER_CLI.md](../../features/BRAINSTORM_AETHER_CLI.md), [ROUND_CONTROL.md](../../../../design/ROUND_CONTROL.md), Notion `Olimpo v0.2` (`4396da43-5be4-8175-9459-cc51f8e55782`) e `Aether Arquitetura v0.4` (`4386da43-5be4-81fd-86d7-e8d585a2a03f`) |

---

## Problem Statement

Sem contratos JSON Schema 2020-12 versionados (aderentes ao envelope comum `R05` do Olimpo), sem um contrato determinístico de CLI (`argv` explícito, `stdout` JSON puro, diagnósticos em `stderr`, exit codes `0/2/3/4/5/6`) e sem fixtures determinísticas positivas/negativas, os rounds do motor (`R1`, `R2` e `R4`) carecem de fronteira verificável, expondo o **Aether** a regressões de schema, falhas silenciosas e acoplamento indevido com repositórios irmãos do Olimpo.

---

## Target Users

| User | Role | Pain Point |
| :--- | :--- | :--- |
| **Engenheiro / Agentes SDD (R1, R2, R4)** | Implementadores e validadores do motor interno do Aether | Precisam de contratos validáveis, scaffold TypeScript strict, tooling de testes (`Vitest` + `fast-check`) e fixtures determinísticas antes de escrever o Control Plane, evitando retrabalho de schema. |
| **Integradores do Ecossistema Olimpo (`Themis`, `Atlas`, `Metis`, `Logos`, Harnesses)** | Consumidores e provedores externos via fronteira JSON/CLI | Precisam de interfaces públicas documentadas (`aether doctor --json`, `aether describe --json`), versionamento explícito de schema e distinção inequívoca entre erro de processo e decisão de domínio. |

---

## Goals

Requisitos priorizados com MoSCoW para o Round 0:

| Priority | Goal |
| :--- | :--- |
| **MUST** | Inicializar repositório Git independente (`git init`) em `c:\Users\sebas\Documents\projetos\olimpo\aether` e criar o scaffold TypeScript strict em Node.js LTS (`v24.19.0`, Windows 11 + Git Bash 5.3 / Linux) com `package.json`, `tsconfig.json`, `manifest.yaml`, `Vitest`, `fast-check` e `Ajv` (JSON Schema 2020-12). |
| **MUST** | Publicar contratos JSON Schema 2020-12 auto-contidos em `contracts/`, aderentes ao envelope comum `R05` proposto no Olimpo (identidade, escopo, referência, provider, versão da CLI, versão do schema, revisão/digest, separação erro de processo vs. decisão de domínio): `r05.Envelope/v1`, `aether.ContextRequest/v1`, `aether.ContextProjection/v1`, `aether.HookEnvelope/v1`, `aether.MetricEvent/v1` e schemas de fronteira para fixtures externas (`themis.TaskHandoff/v3`, `themis.TaskAuthorization/v3`, `metis.Contribution/v1`, `logos.OntologyProjection/v1`). |
| **MUST** | Implementar entrypoint CLI `aether` com invocação via `argv` explícito (zero interpolação de shell), modo `--json` emitindo exatamente 1 documento JSON válido em `stdout`, diagnósticos exclusivamente em `stderr`, tabela canônica de exit codes (`0/2/3/4/5/6`) e comandos `aether doctor --json` e `aether describe --json`. |
| **MUST** | Sintetizar suíte canônica de fixtures determinísticas em `tests/fixtures/` (positivas e negativas para todos os contratos + `>= 3` logs extensos `>= 25.000` tokens de `pytest`/`tsc`/`git` + `>= 2` traces de sessão) e implementar suíte de conformidade Ajv strict + testes *property-based* (`fast-check`). |
| **MUST** | Produzir `design/ADR-001-r05-envelope-and-exit-codes.md` e `design/ADR-002-sqlite-driver-windows-node-lts.md` na fase `/design` (validados via Context7 MCP) para destravar `R0` e `R1` sem risco nativo no Windows 11. |
| **SHOULD** | Implementar `aether contracts validate <file> --schema <id> --json` para validação standalone de payloads e fixtures sem acoplamento a internals. |
| **COULD** | Disponibilizar script `npm run verify:r0` executando em sequência `tsc --noEmit`, conformance Ajv, Vitest (`unit` + `property`) e smoke test de `aether doctor --json` / `aether describe --json`. |

**Priority Guide:**
- **MUST** = O Round 0 falha sem isso.
- **SHOULD** = Importante, com contorno temporário via runner de testes caso adiado.
- **COULD** = Desejável; conveniência de automação local/CI.

---

## Success Criteria

Resultados mensuráveis (todos verificáveis via execução direta na Fase 3.5 `/validate`):

- [x] `100%` dos **9 schemas** em `contracts/` compilam sob `Ajv` JSON Schema draft `2020-12` em modo strict com `0` erros e `0` warnings.
- [x] `100%` das fixtures positivas passam e `100%` das fixtures negativas falham com exit code `2` e diagnóstico exclusivo em `stderr` (`>= 2` casos negativos por schema: campo obrigatório ausente, incompatibilidade de versão/tipo ou propriedade adicional proibida).
- [x] `aether doctor --json` e `aether describe --json` executam em `< 500ms` (cold start local em Windows 11 / Node.js `v24.19.0`), emitem exatamente `1` documento JSON válido em `stdout` (`0` linhas de log em `stdout`) e retornam exit code `0`.
- [x] `0` erros sob `tsc --noEmit` com `strict: true`, `noUncheckedIndexedAccess: true` e `exactOptionalPropertyTypes: true`.
- [x] `>= 10` fixtures determinísticas versionadas em `tests/fixtures/` cobrindo as 4 famílias de providers (`TaskHandoff/v3`, `TaskAuthorization/v3`, `Contribution/v1`, `OntologyProjection/v1`), `>= 3` logs `>= 25.000` tokens estimados (`pytest`, `tsc`, `git`) e `>= 2` traces de sessão.
- [x] `100%` dos 6 exit codes (`0`, `2`, `3`, `4`, `5`, `6`) cobertos por testes unitários + testes *property-based* (`fast-check`, `>= 100` iterações por invariante de envelope/roteamento).
- [x] `0` importações ou dependências de implementação apontando para `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`.
- [x] `ADR-001` e `ADR-002` publicados em `design/` com evidência de consulta via **Context7 MCP**.
- [x] Gate `/validate` da Fase 3.5 aprovado com score `>= 90` nos 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) e veredito `PASS`.

---

## Acceptance Tests

| ID | Scenario | Given | When | Then |
| :--- | :--- | :--- | :--- | :--- |
| **AT-001** | `aether doctor --json` (happy path) | Ambiente Node.js `v24.19.0`, `contracts/` íntegro | Executar `aether doctor --json` | Exit code `0`; `stdout` contém exatamente 1 JSON válido reportando `cli_version`, `node_version`, plataforma, status e contagem dos schemas carregados; `stderr` vazio; tempo `< 500ms`. |
| **AT-002** | `aether describe --json` (happy path) | CLI compilada e manifest de contratos carregado | Executar `aether describe --json` | Exit code `0`; `stdout` contém exatamente 1 JSON válido listando comandos, IDs/versões de schema e tabela canônica de exit codes (`0/2/3/4/5/6`). |
| **AT-003** | Conformidade positiva Ajv 2020-12 strict | Todos os 9 schemas em `contracts/` e fixtures positivas correspondentes | Executar suíte de conformidade | `100%` dos schemas compilam sem erros/warnings em modo strict e `100%` das fixtures positivas são aceitas. |
| **AT-004** | Rejeição de campo obrigatório ausente / tipo inválido | Payload baseado em qualquer schema com campo obrigatório removido ou tipo incorreto | Validar payload via validator ou CLI `contracts validate` | Exit code `2`; erro estruturado emitido somente em `stderr` (ou envelope de erro conforme contrato CLI); `0` efeitos colaterais em disco. |
| **AT-005** | Rejeição de incompatibilidade de versão de schema | Payload com `schema: "aether.ContextRequest/v99"` (ou versão não registrada) | Submeter ao validator / CLI | Rejeição explícita antes de qualquer operação de domínio com exit code `2` e diagnóstico identificando versão recebida vs. suportada. |
| **AT-006** | Pureza de `stdout` sob erro de argumento / operacional | Argumento desconhecido ou exceção simulada no handler CLI | Executar comando CLI em modo `--json` | Diagnósticos de depuração/texto livre vão apenas para `stderr`; nenhum log solto polui `stdout`; exit code `2` (uso/schema inválido) ou `6` (falha operacional). |
| **AT-007** | Mapeamento canônico dos 6 exit codes | Erros tipados de domínio e de processo injetados no dispatcher | Executar suíte unitária de exit codes | `0` sucesso, `2` schema/argumento inválido, `3` `BLOCKED_REQUIRED_CONTEXT`, `4` conflito CAS, `5` provider indisponível, `6` falha operacional; erro de processo claramente distinto de decisão de domínio. |
| **AT-008** | Integridade das fixtures de logs e traces | Fixtures geradas em `tests/fixtures/outputs/` e `tests/fixtures/sessions/` | Executar teste de integridade de fixtures | `>= 3` logs (`pytest`, `tsc`, `git`) possuem `>= 25.000` tokens estimados, traceback/mensagem de erro, paths e exit code explícito; `>= 2` traces de sessão são JSON válidos e determinísticos. |
| **AT-009** | Propriedades `fast-check` do envelope `r05.Envelope/v1` | Gerador arbitrário de envelopes válidos e mutações de remoção de campo | Executar `fast-check` (`>= 100` runs por propriedade) | Toda remoção de campo obrigatório é rejeitada pelo validador; round-trip `JSON.parse(JSON.stringify(env))` preserva validação e igualdade estrutural profunda. |
| **AT-010** | Isolamento de repositório (Gate V9 do Olimpo) | Árvore completa `package.json`, `src/`, `contracts/`, `tests/` | Executar verificação estática de imports e dependências | `0` referências a caminhos relativos/pacotes internos de `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`; repositório possui `.git` próprio independente. |

---

## Out of Scope

Explicitamente **NÃO** incluído no Round 0 (endereçado em rounds posteriores ou excluído por YAGNI):

- Persistência SQLite WAL em runtime, tabelas `Session`/`ContextItem`/`Projection`, camadas `L0–L3`, `TokenCounter` e comando `aether context admit` (**Round 1**).
- Blob Store SHA-256 atômico, índice FTS5, `OutputFilter` (`Snip` XOR `RTK`), controlador `TCP/AIMD + Lacuna` e comandos `aether output/window` (**Round 2**).
- `Checkpoint`/`restore`, revalidação `TaskAuthorization/v3` em runtime, telemetria NDJSON/OTel e `aether benchmark run` (**Round 4**).
- Plano de Dados `CTX` (`ripgrep` + `Tree-sitter` + MCP read-only) (**Onda 2 — Round 3**).
- Adapters reais de harness (`OpenCode`, `Antigravity`, `Copilot`) (**Onda 2 — Round 5**).
- Resumo semântico LLM (**D2**), `graph.db` compartilhado, daemon/broker central, plugin de distribuição do Olimpo e Agent Factory.

---

## Constraints

| Type | Constraint | Impact |
| :--- | :--- | :--- |
| **Technical** | Node.js `v24.19.0` (LTS), npm `11.17.0`, Git `2.55.0.windows.3` em Windows 11 + Git Bash 5.3 (compatível com Linux) | Scripts npm, paths (`path.join`/`fileURLToPath`) e line endings devem ser portáveis Windows/POSIX; `git init` obrigatório no `/build`. |
| **Technical** | TypeScript strict (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`), zero interpolação de shell (`argv` explícito) | Elimina classes de bug de tipo e comando; aumenta rigor no `CodeCrew`. |
| **Governance** | Olimpo `R01–R04` e Gates contra V9 (independência total entre CLIs, sem daemon, sem `graph.db`, sem SDK obrigatório) | Contratos `R05` permanecem locais e auto-contidos em `contracts/`; zero imports cruzados. |
| **Governance** | Divergência documental no Notion: página-mãe `Aether` (`v0.1`) vs. subpágina `Arquitetura` (`v0.4`) e `02 — Roadmap` não vigente | Especificações locais seguem estritamente a `Arquitetura v0.4` e `design/ROUND_CONTROL.md`. |
| **Quality** | Sem domínio KB nativo de TypeScript/SQLite no AgentSpec | Consulta obrigatória ao **Context7 MCP** na fase `/design` para APIs Node 24 LTS, Ajv 2020-12, Vitest, `fast-check` e driver SQLite (`ADR-002`). |
| **Quality** | Gate Fase 3.5 `/validate` exige score `>= 90` nos 4 crews (`PASS`) | Exige provas `[direct/pass]` executadas antes de avançar para o Round 1. |

---

## Technical Context

> Contexto essencial para a Fase 2 (`/design`) — evita arquivos fora de lugar e escolhas não validadas.

| Aspect | Value | Notes |
| :--- | :--- | :--- |
| **Deployment Location** | `manifest.yaml`, `contracts/`, `src/cli/`, `src/contracts/`, `tests/fixtures/`, `tests/conformance/`, `tests/unit/`, `tests/property/`, `design/` | Segue layout hexagonal da Seção 6 da Arquitetura v0.4; nenhum artefato em `tmp/` ou fora de `aether/`. |
| **KB Domains** | `genai`, `testing`, `data-quality`, `security` (referência transversal) + **Context7 MCP** + ADRs locais em `design/` | Sem KB nativa para TS/Node/SQLite/Ajv; validar todas as APIs externas via Context7 MCP no `/design`. |
| **IaC Impact** | `None` | CLI local-first; zero provisionamento cloud, containers ou daemons. |

---

## Data Contract (Contract & Schema Inventory — Round 0)

> Como o Round 0 define a fronteira de contratos do Aether com o ecossistema Olimpo, esta seção especifica os schemas JSON Schema `2020-12` e o contrato de exit codes.

### Inventário de Schemas (`contracts/`)

| Schema ID | Arquivo sugerido | Produtor | Consumidor | Finalidade |
| :--- | :--- | :--- | :--- | :--- |
| `r05.Envelope/v1` | `contracts/r05.envelope.v1.schema.json` | Qualquer CLI / fixture | Aether / Olimpo | Envelope comum com identidade, escopo, revisão/digest, versão CLI/schema e distinção erro de processo vs. decisão de domínio |
| `aether.ContextRequest/v1` | `contracts/aether.context-request.v1.schema.json` | Harness / CLI | Aether (`R1`) | Requisição de admissão/projeção com `scope`, `model_profile`, `required_refs` e `expected_revision` |
| `aether.ContextProjection/v1` | `contracts/aether.context-projection.v1.schema.json` | Aether (`R1`/`R2`) | Harness / CLI | Projeção resultante com `window_state`, `budget`, `admitted_items` (`L0–L3`), `omissions` e `cache_prefix_intact` |
| `aether.HookEnvelope/v1` | `contracts/aether.hook-envelope.v1.schema.json` | Harness (`R5`) | Aether | Transporte padronizado de eventos lógicos (`session.start`, `pre.prompt`, `pre.tool`, `post.tool`, `pre.model`, `compaction`) |
| `aether.MetricEvent/v1` | `contracts/aether.metric-event.v1.schema.json` | Aether (`R4`) | Telemetria local | Log append-only deduplicado por `event_id` com suporte explícito a `"UNKNOWN"` |
| `themis.TaskHandoff/v3` | `contracts/external/themis.task-handoff.v3.schema.json` | Themis (fixture) | Aether (`L0`) | Contrato mínimo de handoff protegido em `L0` (`write_scope`, critérios, revisão) |
| `themis.TaskAuthorization/v3` | `contracts/external/themis.task-authorization.v3.schema.json` | Themis (fixture) | Aether (`R4`) | Contrato mínimo de autorização vinculada à revisão e escopo |
| `metis.Contribution/v1` | `contracts/external/metis.contribution.v1.schema.json` | Metis (fixture) | Aether (`L1`) | Contribuição externa federada tratada como dado não confiável (origem, vigência, revisão) |
| `logos.OntologyProjection/v1` | `contracts/external/logos.ontology-projection.v1.schema.json` | Logos (fixture) | Aether (`L1/L2`) | Projeção semântica delimitada (contrato aprovado vs. estado observado) |

### Campos Essenciais do `r05.Envelope/v1`

| Campo | Tipo | Restrições | Sensível / PII? |
| :--- | :--- | :--- | :--- |
| `schema` | `string` | `NOT NULL`, padrão `<ns>.<Name>/v<major>` | No |
| `cli_version` | `string` | `NOT NULL`, SemVer | No |
| `request_id` | `string` | `NOT NULL`, não vazio | No |
| `producer` | `string` | `NOT NULL` (ex.: `aether`, `themis`, `metis`, `logos`, `fixture`) | No |
| `scope` | `object` | `NOT NULL`: `workspace_id`, `project_id`, `role` (`additionalProperties: false`) | No |
| `artifact_ref` / `digest` | `object` / `string` | Revisão explícita e hash `sha256:...` quando aplicável | No |
| `outcome` | `object` | `NOT NULL`: discrimina `ok` vs. `domain_decision` vs. `process_error` (nunca mistura os dois) | Possible (requer *redaction* em diagnósticos) |
| `timestamp` | `string` | `NOT NULL`, ISO-8601 UTC | No |

### Tabela Canônica de Exit Codes (`argv` / `--json`)

| Exit Code | Categoria | Código Simbólico | Semântica |
| :---: | :--- | :--- | :--- |
| `0` | Sucesso | `OK` | Operação concluída; resultado único JSON em `stdout` |
| `2` | Erro de contrato/uso | `INVALID_SCHEMA_OR_ARGS` | Payload inválido, versão de schema incompatível ou argumentos inválidos (zero efeito) |
| `3` | Decisão de domínio | `BLOCKED_REQUIRED_CONTEXT` | Contexto obrigatório (`L0`) excede orçamento `B` ou referência obrigatória ausente |
| `4` | Decisão de domínio | `CAS_REVISION_CONFLICT` | Conflito de concorrência (`expected_revision` divergente) |
| `5` | Erro de dependência | `PROVIDER_UNAVAILABLE` | Provider obrigatório indisponível (provider opcional não bloqueia) |
| `6` | Erro operacional | `OPERATIONAL_FAILURE` | Falha inesperada de I/O, ambiente ou erro interno |

### Freshness, Completeness & Lineage (N/A ETL — Adaptado a Contratos)

- **Freshness:** Versão e revisão/digest obrigatórios em toda fronteira externa; payloads sem revisão ou com versão não suportada são rejeitados antes de uso.
- **Completeness:** `100%` dos schemas com fixtures positivas e `>= 2` fixtures negativas cada; `additionalProperties: false` nos objetos de contrato fechado.
- **Lineage:** Fixtures em `tests/fixtures/` carregam `producer: "fixture"` e referência sintética explícita, impedindo confusão com evidência real de produção.

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
| :--- | :--- | :--- | :--- |
| **A-001** | Node.js `v24.19.0` (LTS), npm `11.17.0` e Git `2.55.0.windows.3` estão disponíveis no ambiente local | Bloquearia build/testes locais; exigiria ajustar runtime alvo | `[x]` (verificado via CLI em `2026-12-22`) |
| **A-002** | `Ajv` suporta JSON Schema draft `2020-12` em modo strict sob ESM/TypeScript no Node.js 24 LTS | Poderia exigir ajuste de imports/bundler ou biblioteca alternativa | `[x]` (validado via Context7 `/ajv-validator/ajv` — `Ajv2020` de `ajv/dist/2020.js`, ver `ADR-001`) |
| **A-003** | O envelope `R05` local definido em `ADR-001` será compatível com promoção futura ao repositório de protocolos do Olimpo sem *breaking change* de major version para o MVP F1-A | Poderia exigir camada de tradução ou bump para `v2` no `R5` | `[ ]` (reconciliar quando Olimpo fechar `R05`) |
| **A-004** | Avaliar `node:sqlite` vs. `better-sqlite3` já no `ADR-002` do Round 0 evita falhas de compilação nativa (C++/node-gyp) no Windows 11 durante o Round 1 | Poderia travar o `/build` do Round 1 em máquinas Windows sem MSVC Build Tools | `[x]` (validado via Context7 `/websites/nodejs_latest-v24_x_api` + probe local: SQLite `3.53.3`, FTS5 ativo, zero `ExperimentalWarning`, ver `ADR-002`) |
| **A-005** | O repositório `aether` será inicializado com `git init` independente no início do `/build` do Round 0 | Sem `.git`, não há tag/checkpoint por round nem validação de frescor Git futura (`R3`) | `[x]` (confirmado `not a git repository` em `2026-12-22`; `git init` incluído no MUST) |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
| :--- | :---: | :--- |
| **Problem** | `3/3` | Frase única específica ligando ausência de contratos/CLI/fixtures aos riscos de R1/R2/R4 e acoplamento com o Olimpo |
| **Users** | `3/3` | Duas personas concretas (implementadores SDD internos e integradores do ecossistema Olimpo) com dores explícitas |
| **Goals** | `3/3` | Priorizados via MoSCoW (`MUST`/`SHOULD`/`COULD`) cobrindo repo Git, schemas, CLI, fixtures, ADRs e conformance |
| **Success** | `3/3` | 9 critérios numéricos e diretamente testáveis (`100%`, `< 500ms`, `>= 25.000` tokens, `>= 100` iterações `fast-check`, gate `>= 90`) |
| **Scope** | `3/3` | Fronteira nítida do Round 0 com exclusões explícitas para `R1`, `R2`, `R3`, `R4`, `R5` e itens fora de escopo |
| **Total** | **`15/15`** | **HIGH — pronto para `/design`** |

**Minimum to proceed: 12/15**

---

## Open Questions

None - ready for Design.

*(Decisões técnicas internas — escolha exata do pacote Ajv/ESM, `node:sqlite` vs. `better-sqlite3`, estrutura de `tsconfig` para Node 24 LTS e formatação exata do envelope de erro em `ADR-001`/`ADR-002` — serão fechadas com consulta ao **Context7 MCP** na Fase 2 `/design`.)*

---

## Revision History

| Version | Date | Author | Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-22` | `define-agent` | Especificação inicial do Round 0 (`R0-CONTRACTS-CLI-FOUNDATION`) extraída de `BRAINSTORM_AETHER_CLI.md`, `ROUND_CONTROL.md` e ambiente local (`Node v24.19.0`, `npm 11.17.0`, `Git 2.55.0`). Clarity Score `15/15`. |
| `1.1` | `2026-12-22` | `ship-agent` | Shipped e arquivado após `/validate` PASS (`96.91/100`); tags `r0-contracts-cli-foundation` e `v0.1.0-r0`. |

---

## Next Step

**Shipped & archived.** `R1-CONTROL-PLANE-CORE` liberado para `/define` (ver [ROUND_CONTROL.md](../../../../design/ROUND_CONTROL.md)).
