# Aether CLI — Round Control (AgentSpec SDD)

> Documento operacional de rastreamento de rounds, gates de qualidade, ADRs e cortes de escopo para a construção da CLI **Aether** no ecossistema **Olimpo**, seguindo o ciclo Spec-Driven Development (SDD) do AgentSpec.

---

## 1. Metadados de Governança

| Atributo | Valor |
| :--- | :--- |
| **Projeto** | `Aether CLI` (Ecossistema `Olimpo`) |
| **Repositório Local** | `c:\Users\sebas\Documents\projetos\olimpo\aether` |
| **Estratégia Ativa** | Onda 1 (`R0 → R1 → R2 → R4`) concluída (`v0.4.0-r4`) + **trilha unificada encadeada `R4.1 → R3`** (com `R5` na sequência) |
| **Determinismo do MVP** | **100% D3** (sem resumo semântico LLM D2 no MVP; `COMPACTION` via `checkpoint + renew` determinístico) |
| **Fontes Canônicas (Notion)** | `Projects / Olimpo` (`v0.2`, ID `4396da43-5be4-8175-9459-cc51f8e55782`, atualizado em `2026-12-17`)<br>`Projects / Olimpo / Aether / Arquitetura — Intenção e Design de Solução` (`v0.4`, ID `4386da43-5be4-81fd-86d7-e8d585a2a03f`, atualizado em `2026-12-17`) |
| **Documento de Origem** | [.agents/sdd/features/BRAINSTORM_AETHER_CLI.md](../.agents/sdd/features/BRAINSTORM_AETHER_CLI.md)<br>[.agents/sdd/features/BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md](../.agents/sdd/features/BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md) |
| **Status Atual** | `Onda 1 + R4.1 + Onda 2 (R3 e R5) CONCLUÍDAS (v0.6.0-r5)` |
| **Próximo Passo** | `Nenhum round novo definido. Backlog de 9 LOW em .agents/sdd/archive/R5-HARNESS-ADAPTERS/SHIPPED_2026-12-24.md; OpenCode segue diferido` |
| **Última Atualização** | `2026-12-24` |

> [!WARNING]
> **Divergência documental registrada (Notion):** a página-mãe `Aether` (`4386da43-5be4-8116-934d-f339a153cfab`) ainda exibe o status *"arquitetura v0.1 para revisão; não autoriza implementação"*, enquanto sua subpágina ativa `Arquitetura — Intenção e Design de Solução` já está consolidada em **v0.4** (pós-auditoria de 7 ciclos). Além disso, `02 — Roadmap` (`4386da43-5be4-81dd-b29f-cdf03d1736eb`) está explicitamente marcado como **rascunho histórico não vigente**. Este `design/ROUND_CONTROL.md` atua como a trilha operacional local de SDD do repositório `aether`.

---

## 2. Estratégia de Ondas e Matriz Mestre de Rounds

A construção segue fatias verticais independentes e testáveis alinhadas aos *seams* da arquitetura v0.4 e ao roadmap integrado `F0–F4` do Olimpo:

- **Onda 1 — MVP F1-A Autônomo (4 Rounds SDD):** `R0` → `R1` → `R2` → `R4`. Entrega a CLI determinística completa operando com providers simulados (sem exigir `Tree-sitter`, daemon, `graph.db`, plugin do Olimpo ou adapter real de host).
- **Onda 2 — Expansão CTX & Harnesses Reais (2 Rounds SDD):** `R3` (Plano de Dados `CTX` com `ripgrep` + `Tree-sitter` + MCP opcional) e `R5` (Adapters reais de harness via `LifecycleBridge`). O `R3` pode iniciar em paralelo ao `R2`/`R4` após o aceite do `R1`.

```mermaid
flowchart LR
  B["Fase 0: /brainstorm (DONE)"] --> R0["R0: Contratos & CLI Base (Onda 1)"]
  R0 --> R1["R1: Control Plane L0-L3 & CAS (Onda 1)"]
  R1 --> R2["R2: TCP/AIMD & OutputFilter/Blob (Onda 1)"]
  R2 --> R4["R4: Checkpoint & Telemetria (Onda 1)"]
  R4 --> R41["R4.1: Core Hardening & Adaptive Context (Onda 1.5)"]
  R41 --> R3["R3: CTX Data Plane (Onda 2)"]
  R3 --> R5["R5: Harness Adapters (Onda 2)"]
```

### Matriz Mestre de Rastreamento

Legenda de status: `PENDING` | `READY_FOR_DEFINE` | `READY_FOR_DESIGN` | `READY_FOR_BUILD` | `READY_FOR_VALIDATE` | `READY_FOR_SHIP` | `IN_PROGRESS` | `OPEN` | `LOCKED` | `PASS` | `SHIPPED` | `BLOCKED` | `DEFERRED`.

| Round | Feature SDD | Onda | Requisitos (AE / Olimpo) | Dependências | Define | Design | Build | Validate (`Spec/Code/Deliv/Council`) | Ship | Gate | Commit / Tag |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **R0** | `R0-CONTRACTS-CLI-FOUNDATION` | Onda 1 (MVP) | Olimpo `F0` / `R05` (local), CLI base | Brainstorm `DONE` | `PASS (15/15)` | `PASS` | `PASS` | `98.2 / 96.4 / 96.2 / 96.9 (PASS)` | `PASS` | `SHIPPED` | `r0-contracts-cli-foundation` / `v0.1.0-r0` (`master`) |
| **R1** | `R1-CONTROL-PLANE-CORE` | Onda 1 (MVP) | `AE-01`, `AE-04`, `AE-06` | `R0` `PASS` | `PASS (15/15)` | `PASS` | `PASS` | `96.0 / 95.3 / 97.2 / 96.0 (PASS)` | `PASS` | `SHIPPED` | `r1-control-plane-core` / `v0.2.0-r1` (`master`) |
| **R2** | `R2-TCP-AIMD-OUTPUT-PLANE` | Onda 1 (MVP) | `AE-02`, `AE-05` | `R1` `PASS` | `PASS (15/15)` | `PASS` | `PASS` | `97.10 / 96.94 / 97.30 / 97.08 (PASS)` | `PASS` | `SHIPPED` | `r2-tcp-aimd-output-plane` / `v0.3.0-r2` (`master`) |
| **R4** | `R4-CONTINUITY-TELEMETRY` | Onda 1 (MVP) | `AE-07`, `AE-08` | `R2` `PASS` | `PASS (15/15)` | `PASS` | `PASS` | `97.55 / 97.02 / 96.00 / 96.93 (PASS)` | `PASS` | `SHIPPED` | `r4-continuity-telemetry` / `v0.4.0-r4` (`master`) |
| **R4.1** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` | Onda 1.5 (Hardening) | `GAP-01..06`, Seções 8–10, `BL-R4-01/02/12/15` | `R4` `PASS` | `PASS (15/15)` | `PASS` | `PASS` | `97.53 / 99.50 / 98.00 / 98.63 (PASS)` | `PASS` | `SHIPPED` | `r4.1-core-hardening-adaptive-context` / `v0.4.1-r4.1` (`master`) |
| **R3** | `R3-CTX-DATA-PLANE` | Onda 2 | `AE-03`, saldo `BL-R2-*` / `BL-R4-*` / `BL-R41-01` | `R4.1` `PASS` | `PASS (15/15)` | `PASS` | `PASS` | `96.90 / 96.50 / 95.00 / 96.61 (PASS)` | `PASS` | `SHIPPED` | `r3-ctx-data-plane` / `v0.5.0-r3` (`master`) |
| **R5** | `R5-HARNESS-ADAPTERS` | Onda 2 | Olimpo `F2` / `F4`, Seção 8 v0.4 | `R4` `PASS` + `R3` `PASS` | `PASS (14/15)` | `PASS` | `PASS` | `98 / 93 / 98 / 96.48 (PASS, conferência extra)` | `PASS` | `SHIPPED` | `r5-harness-adapters` / `v0.6.0-r5` (`master`) |

---

## 3. Especificação Operacional de Cada Round

### Round 0 — `R0-CONTRACTS-CLI-FOUNDATION` (Onda 1 — MVP)

- **Objetivo e Seams:**
  - Estabelecer o scaffold TypeScript strict em Node.js LTS (compatível com Windows 11 + Git Bash 5.3 / Linux), tooling de build/lint/test (`Vitest` + `fast-check`) e validação de contratos (`Ajv` JSON Schema 2020-12).
  - Publicar contratos locais auto-contidos em `contracts/`, já aderentes ao envelope comum `R05` proposto no Olimpo (identidade, escopo, referência, provider, versão, resposta, separação entre erro de processo e decisão de domínio).
  - Sintetizar fixtures determinísticas realistas para ancorar os próximos rounds (`TaskHandoff/v3`, `TaskAuthorization/v3`, `Contribution/v1`, `OntologyProjection/v1`, logs extensos `25k+` tokens de `pytest`/`tsc`/`git` e traces de sessão).
  - Módulos/pastas: `manifest.yaml`, `contracts/`, `src/cli/`, `tests/fixtures/`, `tests/conformance/`, `design/ADR-001*.md`, `design/ADR-002*.md`.
- **Comandos CLI & Contratos:**
  - Comandos: `aether doctor --json`, `aether describe --json` (skeleton `argv` explícito, `stdout` JSON puro em modo máquina, diagnósticos exclusivamente em `stderr`).
  - Contratos: `ContextRequest/v1`, `ContextProjection/v1`, `HookEnvelope`, `MetricEvent`, envelope `R05` local e tabela canônica de exit codes (`0` sucesso, `2` schema inválido, `3` `BLOCKED_REQUIRED_CONTEXT`, `4` conflito CAS, `5` provider indisponível, `6` falha operacional).
- **Definition of Ready (DoR):**
  - `BRAINSTORM_AETHER_CLI.md` finalizado e aprovado (✅).
  - Estrutura `.agents/sdd/` inicializada (✅).
  - Ambiente Node.js LTS e versão alvo verificados via terminal e documentação consultada via Context7 MCP durante o `/design`.
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Suite de conformidade Ajv 2020-12 strict passando com fixtures positivas e negativas (incluindo incompatibilidade de versão de schema falhando antes de efeitos).
  - `aether doctor --json` retorna JSON válido em `stdout` e código `0` em Windows 11 / Node LTS; payloads inválidos retornam exit code `2` com diagnóstico apenas em `stderr`.
  - Fixtures de Themis/Metis/Logos/logs/traces criadas e versionadas em `tests/fixtures/` sem depender de repositórios externos.
  - `ADR-001` (envelope `R05` local) e `ADR-002` (driver SQLite WAL+FTS5 em Windows/Node LTS) registrados em `design/`.
  - `/validate` com scores `>= 90` nos 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) e veredito `PASS`.

---

### Round 1 — `R1-CONTROL-PLANE-CORE` (Onda 1 — MVP)

- **Objetivo e Seams:**
  - Implementar o núcleo puro de domínio para camadas `L0–L3`, orçamento de tokens por perfil de modelo (`B`, reserva de saída, `lacuna_ratio`) e estabilidade de prefixo `L0+L1` (KV Cache).
  - Implementar persistência local transacional em SQLite WAL (`Session`, `ContextItem`, `Projection`) com **writer único via CAS (`expected_revision`)** e mutex por `session_id`.
  - Consumir provedores simulados (Themis `TaskHandoff/v3`, Metis `Contribution/v1`, Logos `OntologyProjection/v1`) via port `ContextProvider`, tratando contribuições externas como dados não confiáveis.
  - Módulos/pastas: `src/domain/` (`layers`, `token_budget`, `prefix_stability`), `src/application/` (`discover`, `compose`, `admit`), `src/ports/` (`token_counter`, `context_provider`), `src/adapters/` (`sqlite`, `fixture_providers`), `tests/property/`, `tests/unit/`.
- **Comandos CLI & Contratos:**
  - Comando: `aether context admit --json` (entrada `aether.ContextRequest/v1`, saída `aether.ContextProjection/v1`).
  - Contratos: `ContextRequest/v1`, `ContextProjection/v1`, invariantes de `Session`, `ContextItem`, `Projection`.
- **Definition of Ready (DoR):**
  - Round 0 `PASS` e `SHIPPED`.
  - `ADR-002` (driver SQLite) e `ADR-003` (`TokenCounter` determinístico) aprovados no `/design` do R1.
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Testes *property-based* (`fast-check`): `L0` nunca é omitido ou comprimido em nenhuma sequência válida; prefixo `L0+L1` permanece byte/ordem-estável em admissões subsequentes de `L3`.
  - Testes negativos: overflow de `L0` (`count_tokens(L0) > B`) retorna exit code `3` (`BLOCKED_REQUIRED_CONTEXT`); conflito de `expected_revision` (CAS) retorna exit code `4`; provider obrigatório indisponível retorna exit code `5` (opcional não bloqueia).
  - Isolamento de escopo (`workspace_id` / `project_id`) validado em testes negativos contra vazamento cross-project.
  - `/validate` `>= 90` (`PASS`).

---

### Round 2 — `R2-TCP-AIMD-OUTPUT-PLANE` (Onda 1 — MVP)

- **Objetivo e Seams:**
  - Implementar Blob Store imutável SHA-256 com **escrita atômica** (`temp + fsync + rename`) e índice FTS5 local para busca/recuperação determinística de outputs.
  - Implementar o port único `OutputFilter` (`Snip` XOR `RTK`, evitando rewrites concorrentes) preservando `cwd`, exit code, traceback, paths e `artifact_uri` recuperável.
  - Implementar o controlador de janela **TCP/AIMD + Lacuna** (`tcp_window_step`) e a máquina de estados com histerese (`FLOW_NORMAL` → `MICRO_PRESSURE` → `COMPACTION` → `CRITICAL`), com `COMPACTION` no MVP operando em modo **100% D3** (`checkpoint + renew`, sem resumo LLM D2).
  - Módulos/pastas: `src/domain/` (`tcp_aimd_window`, `lacuna_policy`, `state_machine`), `src/application/` (`micro_fold`, `output_offload`, `output_restore`), `src/ports/` (`output_filter`), `src/adapters/` (`blob`, `fts5`, `snip_rtk`).
- **Comandos CLI & Contratos:**
  - Comandos: `aether output filter|offload|restore --json` e `aether window inspect|maintain --json`.
  - Contratos: tabela `Artifact`, linhagem de transformação `D3_TCP_MICRO_FOLD`, `omissions[].restore_uri` em `ContextProjection/v1`.
- **Definition of Ready (DoR):**
  - Round 1 `PASS` e `SHIPPED`.
  - `ADR-004` (`OutputFilter` `Snip` XOR `RTK` + escrita atômica NTFS/POSIX) e `ADR-005` (`COMPACTION` D3 puro no MVP) registrados em `design/`.
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Stress test com fixture `post.tool` de `25k+` tokens (`pytest`/`tsc`): zero perda de traceback, exit code ou path; `artifact_uri` restaurado byte-a-byte (`SHA-256` idêntico).
  - Testes *property-based* (`fast-check`): respeito à Lacuna alvo (`soft_ceiling = B - floor(B * lacuna_ratio)`), redução multiplicativa restrita à cauda `L3` sem tocar `L0+L1`, histerese evitando oscilação entre `FLOW_NORMAL` e `MICRO_PRESSURE`.
  - Falha de `L0+L1 >= 85%` ou esgotamento de `L3` em `safe_boundary` transita corretamente para `COMPACTION` / `CRITICAL` com sinalização D3 determinística.
  - `/validate` `>= 90` (`PASS`).

---

### Round 4 — `R4-CONTINUITY-TELEMETRY` (Onda 1 — Fechamento do MVP F1-A)

- **Objetivo e Seams:**
  - Implementar `Checkpoint` e `restore` com revalidação determinística de revisão, escopo e `TaskAuthorization/v3` (sem repetir side effects).
  - Implementar log append-only `MetricEvent` (deduplicado por `event_id`, formato NDJSON alinhado a OpenTelemetry) com *redaction* automática de segredos e valor explícito `UNKNOWN` para métricas não observáveis.
  - Implementar runner de benchmark reproduzível medindo custo líquido completo (tokens ativos, lacuna livre, cache read/write, taxa de restore, latência e memória).
  - Módulos/pastas: `src/application/` (`checkpoint`, `restore`, `benchmark`), `src/adapters/` (`telemetry_ndjson`, `redactor`), `tests/integration/`, `tests/negative/`.
- **Comandos CLI & Contratos:**
  - Comandos: `aether session checkpoint|restore --json` e `aether benchmark run --json`.
  - Contratos: `Checkpoint`, `MetricEvent`, revalidação `TaskAuthorization/v3`.
- **Definition of Ready (DoR):**
  - Round 2 `PASS` e `SHIPPED`.
  - Casos de teste negativos de revogação e mudança de revisão especificados no `/define`.
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Testes negativos obrigatórios: revogação de autorização com cache quente falha explicitamente antes de restaurar sessão; mudança material de revisão entre checkpoint e restore exige revalidação; redaction impede vazamento de segredos sintéticos no NDJSON.
  - Métricas ausentes/não observáveis são emitidas explicitamente como `UNKNOWN` (nunca `0` fabricado).
  - `aether benchmark run --json` executa de ponta a ponta sobre o workload de fixtures do MVP F1-A e produz baseline reproduzível.
  - `/validate` `>= 90` (`PASS`), fechando formalmente o **MVP F1-A** do Olimpo.

---

### Round 4.1 — `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (Onda 1.5 — Hardening & Evolução `D3`)

- **Objetivo e Seams:**
  - Corrigir empiricamente os achados confirmados no HEAD `032a113` (`v0.4.0-r4`): `GAP-01` (reconciliação, invalidação transacional em SQLite sob CAS, propagação de revogação e unificação de `lockKey` `BL-R4-02`), `GAP-02` (`effectiveL3Budget` respeitando `cwnd_l3`, preservação pós-fold em `micro-fold.ts`, replay real de `session-pressure-01.json` `BL-R4-01` e `available_b` `BL-R4-12`), `GAP-03` (corpus multi-domínio e calibração offline do `TokenCounter` via `js-tiktoken`/`gpt-tokenizer` em `devDependencies`, revisando `ADR-003`), `GAP-04` (3 níveis de estabilidade de KV Cache + fingerprint materializado + materializador/adapter simulado + `Capability Matrix` com fontes primárias) e `GAP-05` (`assets/benchmarks/` desacoplado de `tests/fixtures/`, `context admit` exigindo providers explícitos e gate `npm pack` + instalação limpa no CI).
  - Implementar o núcleo adaptativo puro `D3` de `GAP-06`: orçamento proporcional (`32k–1M` sem dupla contagem), relevância determinística configurável com justificativa e desempate, política de artefatos extensos (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`), chunking estrutural leve puro com proveniência/cobertura e manutenção adaptativa integrada a pressão + AIMD.
  - Consolidar avaliação crítica das referências científicas/implementações (Seção 9) e benchmark comparativo multidimensional (Seção 10), já publicando e congelando os contratos e ports que o `R3` consumirá.
- **Comandos CLI & Contratos:**
  - Preserva os `9` schemas `v1` em `contracts/` 100% intactos; adiciona contratos versionados aditivos: `aether.ChunkDescriptor/v1`, `aether.ArtifactAdmissionPlan/v1`, `aether.MaterializedContext/v1` e port `CodeProvider`.
  - Comandos públicos existentes validados em instalação limpa (`npm pack`), com `benchmark run` usando `assets/benchmarks/` e `context admit` exigindo providers explícitos (`--providers-dir` / `--candidates`, preservando `--fixtures-dir` como alias de compatibilidade/dev).
- **Definition of Ready (DoR):**
  - `R4-CONTINUITY-TELEMETRY` `SHIPPED` (`v0.4.0-r4`).
  - `BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md` aprovado (✅).
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Testes de regressão comprovando `GAP-01` (reconciliação v1→v2, digest modificado, revogação invalidando estado persistido, consistência transacional CAS), `GAP-02` (`effectiveL3Budget` limitado por `cwnd_l3`, preservação pós-fold e replay de `session-pressure-01.json`) e `GAP-04` (3 níveis de estabilidade + fixtures de drift + adapter simulado).
  - Relatório experimental de calibração do `TokenCounter` (`GAP-03`: erro médio, MAE, percentual, P95, P99, pior sub/superestimação, latência, cold start) e `ADR-003` revisado.
  - Gate de `npm pack` + instalação isolada executando todos os comandos públicos sem acesso ao repositório (`GAP-05`) no CI (Linux e Windows).
  - Benchmark comparativo (limite global vs. AIMD efetivo vs. proporcional vs. proporcional + relevância) com `cache_read`/`cache_write` mantidos como `"UNKNOWN"`.
  - `ADR-007` e `ADR-008` registrados em `design/`, `npm run verify` `[direct/pass]` e `/validate >= 90` (`PASS`).

---

### Round 3 — `R3-CTX-DATA-PLANE` (Onda 2 — Plano de Dados `CTX`, encadeado após `R4.1`)

- **Objetivo e Seams:**
  - Implementar o adapter isolado `ctx_treesitter` atrás do port `CodeProvider` congelado na `R4.1`: **`web-tree-sitter` (WASM *lazy-loaded*, zero `node-gyp` no Windows 11)** cobrindo inicialmente **TS/JS, Python, SQL e Rust** (+ chunker estrutural puro para Markdown/JSON/YAML/logs), com timeout rígido e fallback determinístico.
  - Busca lexical via **`ripgrep` (`rg` no `PATH`)** com timeout rígido, *path containment* e fallback determinístico em Node puro quando `rg` não estiver disponível.
  - Resolver handles `ctx://path#symbol` com verificação de frescor por revisão Git integrada a `src/domain/reconciliation.ts`, mantendo índices AST estritamente fora da janela ativa `L0–L3`.
  - Expor interface **MCP read-only *opt-in* sobre `stdio`** (sem daemon residente; controlador AIMD nunca depende de chamada voluntária da LLM) e fechar o saldo residual de `BL-R2-06, 11..15` e `BL-R4-03..11, 13..15`.
  - Módulos/pastas: `src/adapters/` (`ctx_treesitter`, `mcp_readonly`), `src/cli/commands/ctx.ts`, reaproveitando `src/ports/code-provider.ts` e `src/domain/reconciliation.ts` da `R4.1`.
- **Comandos CLI & Contratos:**
  - Comandos: `aether ctx read <uri> --json` (+ endpoint MCP read-only *opt-in* via `stdio`).
- **Definition of Ready (DoR):**
  - `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` `PASS` e `SHIPPED` (contratos `CodeProvider` e `ChunkDescriptor/v1` congelados).
  - Versões de `web-tree-sitter` e gramáticas WASM validadas via Context7 MCP no `/design` do `R3`.
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Benchmark de latência e frescor por revisão Git em repositório fixture multi-linguagem (`TS/JS`, `Python`, `SQL`, `Rust`, `Markdown`, `JSON`, `YAML`, logs).
  - Prova de que índices/AST não entram na janela `L0–L3` (apenas o recorte exato solicitado entra como item limitado).
  - Testes negativos de timeout, ausência de `rg`/gramática WASM (acionando fallback determinístico) e referência `ctx://` quebrada ou obsoleta.
  - `ADR-009` registrado em `design/`, `npm run verify` + gate `npm pack` `[direct/pass]` e `/validate >= 90` (`PASS`).

---

### Round 5 — `R5-HARNESS-ADAPTERS` (Onda 2 — Integração com Hosts Reais)

- **Objetivo e Seams:**
  - Implementar o port `LifecycleBridge` e o **1º adapter piloto** (alinhado ao Olimpo `F2`: escopo inicial para **GitHub Copilot**, **Antigravity**, **Codex** e **Claude**, com **OpenCode** fora/adiado no momento; seleção do 1º piloto definida no `ADR-006`).
  - Mapear os eventos lógicos (`session.start`, `pre.prompt`, `pre.tool`, `post.tool`, `pre.model`, `compaction`) com instalação, diff de configuração e rollback idempotentes, preservando configurações alheias do host.
  - Validar capacidade real do host por versão/modalidade (um hook ausente ou não confiável não pode ser apresentado como controle de segurança).
  - Módulos/pastas: `src/ports/` (`host_bridge`), `src/adapters/` (`copilot` | `antigravity` | `codex` | `claude`), `tests/e2e/`.
- **Comandos CLI & Contratos:**
  - Contratos: `HookEnvelope`, `ContextProjection/v1`, manifesto de integração do host.
- **Definition of Ready (DoR):**
  - Round 4 `PASS` (MVP F1-A concluído); `R3` recomendado antes do E2E completo.
  - `ADR-006` definindo o 1º host piloto e evidência das APIs de hook da versão instalada.
- **Definition of Done (DoD) & Provas Obrigatórias:**
  - Instalação, atualização e rollback idempotentes sem sobrescrever configurações preexistentes do host.
  - Teste E2E comprovando writer único (sem interferência de plugins legados) e compatibilidade com Windows 11 + Git Bash 5.3.
  - Expansão para os demais hosts do conjunto inicial (`GitHub Copilot`, `Antigravity`, `Codex`, `Claude`) apenas após aceite formal do piloto (`OpenCode` permanece diferido).
  - `/validate` `>= 90` (`PASS`).

---

## 4. Protocolo de Qualidade & Regras de Avanço

### Ciclo Obrigatório por Round (AgentSpec SDD)

1. **`/define` (Fase 1):** Extrai requisitos, contratos de entrada/saída, invariantes, casos negativos e critérios de aceite testáveis em `.agents/sdd/features/DEFINE_{FEATURE}.md`.
2. **`/design` (Fase 2):** Consulta **Context7 MCP** para validar APIs reais da stack (TypeScript, Node.js LTS, SQLite, Ajv 2020-12, Vitest, `fast-check`), registra ADRs em `design/` e gera `.agents/sdd/features/DESIGN_{FEATURE}.md`. *(Compensa a ausência de KB nativa TS/SQLite no AgentSpec.)*
3. **`/build` (Fase 3):** Implementa estritamente os *seams* do round e gera `.agents/sdd/reports/BUILD_REPORT_{FEATURE}.md`.
4. **`/validate` (Fase 3.5):** Executa os 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) e grava `.agents/sdd/reports/VALIDATION_REPORT_{FEATURE}.md`. **Critério de aprovação:** score mínimo **`>= 90`** por dimensão e veredito final **`PASS`** com provas `[direct/pass]` (Vitest, `fast-check`, conformance Ajv e testes negativos).
5. **`/ship` (Fase 4):** Arquiva o round em `.agents/sdd/archive/{FEATURE}/SHIPPED_{DATE}.md`, cria tag/commit de checkpoint e atualiza este `design/ROUND_CONTROL.md`.

### Gates Contra Regressão (Olimpo V9)

- Zero avanço de round sem evidência direta executada (`[direct/pass]`) e sem falha aberta.
- Zero dependência de implementação entre CLIs do Olimpo (Aether não importa internals de Atlas, Themis, Metis ou Logos).
- Zero exigência de `graph.db`, daemon residente, plugin do Olimpo ou host real para concluir a Onda 1 (MVP F1-A).
- Incompatibilidade de versão de schema deve falhar explicitamente (exit code `2`) antes de qualquer efeito colateral.
- `L0` (`TaskHandoff/v3`, `write_scope`, erros ativos) nunca pode ser omitido ou comprimido; `OutputFilter` nunca mascara exit codes.
- Métricas não observáveis permanecem explicitamente como `UNKNOWN`.

### Checklist de Atualização deste Documento

Ao concluir qualquer fase ou round:
- [ ] Atualizar coluna da fase e scores `Spec/Code/Deliv/Council` na Matriz Mestre (Seção 2).
- [ ] Atualizar status de `Gate` (`OPEN`, `LOCKED`, `PASS`, `BLOCKED`, `DEFERRED`) e registrar `Commit / Tag`.
- [ ] Atualizar status dos ADRs impactados na Seção 5.
- [ ] Adicionar linha cronológica no Changelog (Seção 7, *append-only*).

---

## 5. Registro de ADRs Planejados (`design/ADR-*.md`)

| ADR | Título | Round Alvo | Decisão Chave a Validar (via Context7 MCP no `/design`) | Status |
| :--- | :--- | :--- | :--- | :--- |
| **ADR-001** | Envelope comum `R05` local e tabela de exit codes | `R0` | Estrutura JSON Schema 2020-12 de identidade/escopo/referência/versão/erro vs. decisão de domínio e códigos `0/2/3/4/5/6` ([ADR-001-r05-envelope-and-exit-codes.md](ADR-001-r05-envelope-and-exit-codes.md)) | `ACCEPTED` |
| **ADR-002** | Driver SQLite WAL + FTS5 em Windows 11 + Node LTS | `R0` / `R1` | `node:sqlite` (`DatabaseSync`) escolhido: SQLite `3.53.3`, FTS5 ativo, zero `ExperimentalWarning` em Node `v24.19.0` ([ADR-002-sqlite-driver-windows-node-lts.md](ADR-002-sqlite-driver-windows-node-lts.md)) | `ACCEPTED` |
| **ADR-003** | `TokenCounter` determinístico por perfil de modelo | `R1` (calibrado `R4.1`) | `CalibratedLexicalTokenCounter` (`calibrated-lexical-v2` single-pass UTF-16) calibrado offline em 18 domínios × 9 métricas vs `js-tiktoken`/`gpt-tokenizer` (`devDependencies`, `0/36` subestimações `> 15%`, `0.65 ms` em `100 KB`, zero BPE em `dist/`) ([ADR-003-deterministic-token-counter.md](ADR-003-deterministic-token-counter.md)) | `ACCEPTED (Calibrated R4.1)` |
| **ADR-004** | `OutputFilter` (`Snip` XOR `RTK`) e escrita atômica NTFS/POSIX | `R2` | Port único `OutputFilter` (`Snip` XOR `RTK`), Blob Store SHA-256 same-volume `temp + fsync + rename` (retry bounded `EPERM`/`EBUSY`) e `artifacts` `STRICT` + FTS5 ([ADR-004-output-filter-and-atomic-blob-store.md](ADR-004-output-filter-and-atomic-blob-store.md)) | `ACCEPTED` |
| **ADR-005** | `COMPACTION` D3 puro no MVP vs. extensão D2 futura | `R2` / `R4` | `COMPACTION` 100% `D3` puro (`checkpoint + renew`) no MVP F1-A + seam `CompactionStrategy` sem acoplamento LLM ([ADR-005-d3-compaction-seam.md](ADR-005-d3-compaction-seam.md)) | `ACCEPTED` |
| **ADR-006** | Seleção do 1º host piloto e estratégia de hooks | `R5` | Avaliar GitHub Copilot, Antigravity, Codex e Claude pela capacidade real comprovada de hooks/imposição e reversibilidade (`OpenCode` fora do escopo inicial). Decisão: piloto Claude Code, um handler (`aether hook run`) e quatro tradutores ([ADR-006-host-adapters-and-lifecycle-hooks.md](ADR-006-host-adapters-and-lifecycle-hooks.md)) | `ACCEPTED` |
| **ADR-007** | Reconciliação, Invalidação Transacional e Estabilidade Materializada | `R4.1` | Formalizar máquina de estados de frescor (`reconciliation.ts`), mutação atômica SQLite CAS, `available_b` (`PRAGMA table_info` `STRICT`-safe) e separação dos 3 níveis de estabilidade de KV Cache (`MaterializedContext/v1`) ([ADR-007-reconciliation-invalidation-and-materialized-stability.md](ADR-007-reconciliation-invalidation-and-materialized-stability.md)) | `ACCEPTED` |
| **ADR-008** | Orçamento Proporcional, Relevância Determinística e Política de Artefatos Extensos | `R4.1` | Formalizar `pressureRatio`/`layerRatio` (`32k–1M`, zero dupla contagem), scoring `relevance-d3-v1` pré-filtrado por segurança/`L0`, estratégias `FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`, `ChunkDescriptor/v1` e `CodeProvider` congelado ([ADR-008-proportional-budget-relevance-and-large-artifacts.md](ADR-008-proportional-budget-relevance-and-large-artifacts.md)) | `ACCEPTED` |
| **ADR-009** | Plano de Dados `CTX` Zero-`node-gyp` (`web-tree-sitter` WASM + `rg`/Node fallback + MCP read-only) | `R3` | `web-tree-sitter@0.27.3` (`MIT`, `0` deps) *lazy-loaded* + 6 gramáticas ABI-15 `MIT` (`tree-sitter-wasm@2.0.5` em `devDependencies` → `dist/grammars/*.wasm`, `1.43 MB` gz, zero `node-gyp`), `rg` + fallback Node puro, frescor Git + `reconciliation.ts` e servidor MCP read-only `stdio` zero-deps ([ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md](ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md)) | `ACCEPTED` |

---

## 6. Cortes YAGNI (Fora do MVP F1-A)

| Item | Destino | Justificativa (YAGNI) | Pode Entrar Depois? |
| :--- | :--- | :--- | :--- |
| Resumo semântico LLM (**D2**) em `COMPACTION` | Pós-MVP | No MVP, `checkpoint + renew` determinístico D3 preserva `L0`, elimina custo/latência/variância de LLM e permite medir baseline puro | Sim (atrás do seam definido no `ADR-005`) |
| **R3 — `CTX` (`ripgrep` + `Tree-sitter` + MCP read-only)** | Onda 2 | O núcleo de controle de janela (`TCP/AIMD + Lacuna + CAS + OutputFilter`) é verificável sem parsing AST nem dependências nativas adicionais | Sim (Round 3, paralelo após R1) |
| **R5 — Adapters reais de harness** (`GitHub Copilot`, `Antigravity`, `Codex`, `Claude`; `OpenCode` diferido) | Onda 2 | Gate V9 do Olimpo exige que o MVP F1-A prove seu valor com fixtures/providers simulados antes de acoplar hosts reais | Sim (Round 5, piloto único primeiro) |
| **`graph.db` compartilhado** | Fora de escopo | Olimpo `R02.1` define modelo *file-first*; projeção em grafo é opcional e reconstruível apenas quando consultas justificarem | Sim (projeto/decisão futura) |
| **Daemon central / broker / servidor residente** | Fora de escopo | Arquitetura v0.4 exige CLI local-first sem daemon obrigatório | Não sem ADR explícito |
| **Plugin de distribuição do Olimpo** | Fora de escopo (repo Olimpo) | Olimpo `R04` separa instalação/configuração de hosts da lógica de domínio da CLI Aether | Sim (repositório `olympo-distribution`) |
| **Agent Factory** | Fora de escopo | Explicitamente excluído na página `Aether` do Notion | Não |

---

## 7. Changelog de Rounds (Append-Only)

| Data | Evento | Autor / Agente | Detalhes e Artefatos |
| :--- | :--- | :--- | :--- |
| `2026-12-22` | `PHASE_0_COMPLETE` | `brainstorm-agent` + usuário | Brainstorm concluído via diálogo estruturado (4 perguntas + 2 validações). Aprovados: Abordagem A (MVP F1-A em 4 rounds `R0→R1→R2→R4` + Onda 2 `R3`/`R5`), contratos locais `R05` em `contracts/`, Context7 MCP + ADRs + gates `>= 90` e cortes YAGNI D3. Criados `.agents/sdd/` (8 templates), `design/ROUND_CONTROL.md` e `.agents/sdd/features/BRAINSTORM_AETHER_CLI.md`. `R0` marcado `READY_FOR_DEFINE`. |
| `2026-12-22` | `R0_DEFINE_COMPLETE` | `define-agent` | Criado `.agents/sdd/features/DEFINE_R0_CONTRACTS_CLI_FOUNDATION.md` (Clarity Score `15/15`, 10 testes de aceite `AT-001..AT-010`, inventário de 9 schemas JSON Schema 2020-12/R05, exit codes `0/2/3/4/5/6` e requisitos de fixtures/CLI/`git init`). `R0` avançou para `READY_FOR_DESIGN`. |
| `2026-12-22` | `R0_DESIGN_COMPLETE` | `design-agent` | Criados `DESIGN_R0_CONTRACTS_CLI_FOUNDATION.md` (31 arquivos em 4 chunks, Context7 MCP validado), `ADR-001` (`r05.Envelope/v1` + `Ajv2020` + exit codes) e `ADR-002` (`node:sqlite` em Node 24 LTS com SQLite `3.53.3` e FTS5). `R0` avançou para `READY_FOR_BUILD`. |
| `2026-12-22` | `R0_BUILD_COMPLETE` | `build-agent` | 4/4 chunks implementados (`git init`, configs TS strict ESM, 9 schemas Draft 2020-12, 8 módulos `src/`, 9 fixtures válidas, 18 inválidas, 3 logs `>= 31k` tokens, 2 traces e 5 suítes Vitest/`fast-check`). `npm run verify:r0` exit `0` (`17/17` testes), `doctor --json` `315ms` e `describe --json` `320ms`. Criado `BUILD_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md`. `R0` avançou para `READY_FOR_VALIDATE`. |
| `2026-12-22` | `R0_VALIDATE_CONDITIONAL` | `council-crew` | Auditoria 4-crew concluída: `SpecCrew` `93.3`, `CodeCrew` `88.0` (`Arch 92.0`), `DeliveryCrew` `90.0` (`Sec 90.0`), Composite `90.89/100` (3-crew `91.24`). `0` Critical/High; desvio `--strict-compile` aceito; veredito `CONDITIONAL` pelo gate local `>= 90/dimensão` (`Code Quality 88.0`). Gerados `VALIDATION_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md` e `ROADMAP_R0_CONTRACTS_CLI_FOUNDATION.md` (`GAP-01..GAP-07`). |
| `2026-12-22` | `R0_VALIDATE_PASS` | `council-crew` | Remediação cirúrgica `P2-1..P2-7` concluída (`GAP-01..GAP-07` fechados; `verify:r0` exit `0`, `src/`+`tests/` typechecked, `21/21` testes, `doctor` `327ms`, `describe` `355ms`). Delta `/validate` unânime: `Spec 98.2`, `Code 96.0` (`Arch 97.0`), `Delivery 95.0` (`Sec 97.0`), Composite **`96.91/100`** (3-crew **`97.09`**), `0` Critical/High/Medium. Veredito **`PASS`** incondicional; gerados `VALIDATION_REPORT` v2 e `RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md`. `R0` avançou para `READY_FOR_SHIP`. |
| `2026-12-22` | `R0_SHIPPED` | `ship-agent` | Criado `README.md` raiz (`GAP-09`), arquivados os 6 artefatos do Round 0 + `SHIPPED_2026-12-22.md` em `.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/`, limpos `features/` (mantido `BRAINSTORM_AETHER_CLI.md`) e `reports/`, realizados commit inicial e tags anotadas `r0-contracts-cli-foundation` e `v0.1.0-r0` na branch `master` (`GAP-08`). `R0` marcado `SHIPPED`; `R1-CONTROL-PLANE-CORE` liberado (`READY_FOR_DEFINE` / `OPEN`). |
| `2026-12-22` | `FRAMEWORK_SETUP` | `Orchestrator (Direct)` | Configurado framework de qualidade do repositório: `pre-commit.com` (`.pre-commit-config.yaml`, hooks `pre-commit`/`commit-msg`/`pre-push` instalados via `uv`), `CHANGELOG.md` (Keep a Changelog 1.1.0 + SemVer 2.0.0) com `scripts/changelog.mjs`, scripts portáveis `scripts/run-gate.mjs` e `scripts/check-secrets.mjs`, `.editorconfig`, `.gitattributes` e atualização de `package.json`/`README.md`. |
| `2026-12-22` | `R1_DEFINE_COMPLETE` | `define-agent` | Criado `.agents/sdd/features/DEFINE_R1_CONTROL_PLANE_CORE.md` (Clarity Score `15/15`, `14` testes de aceite `AT-101..AT-114`, escopo `AE-01`/`AE-04`/`AE-06` 100% D3, `SqliteStorePort` WAL/CAS/mutex, `ContextProvider` com contenção de dados não confiáveis e isolamento de escopo, `aether context admit --json`, planejamento do `ADR-003` e incorporação do backlog de higiene `LOW` do R0). `R1` avançou para `READY_FOR_DESIGN`. |
| `2026-12-22` | `R5_SCOPE_UPDATE` | `define-agent` + usuário | Escopo de hosts alvo do Round 5 (`R5-HARNESS-ADAPTERS`) e do `ADR-006` atualizado para **GitHub Copilot**, **Antigravity**, **Codex** e **Claude** (começando pelo piloto único), com **OpenCode** explicitamente diferido no momento. |
| `2026-12-22` | `R1_DESIGN_COMPLETE` | `design-agent` | Criados `.agents/sdd/features/DESIGN_R1_CONTROL_PLANE_CORE.md` (27 entradas em 4 chunks, arquitetura hexagonal, Context7 MCP validado, probe Node `v24.19.0` registrando ausência de `StatementSync.close()`, isolamento em 2 camadas e backlog `LOW` do R0 com compatibilidade reversa) e `design/ADR-003-deterministic-token-counter.md` (`ACCEPTED`). `R1` avançou para `READY_FOR_BUILD`. |
| `2026-12-22` | `R1_BUILD_COMPLETE` | `build-agent` | 4/4 chunks e 27/27 entradas implementados (`src/domain/`, `src/ports/`, `src/adapters/{token-counter,sqlite,fixture-providers}/`, `src/application/`, `aether context admit --json`, higiene `LOW` R0 e `verify:r1`). `npm run verify:r1` exit `0` (`9/9` suítes, `38/38` testes, `0` TODOs); cold starts `doctor` `321ms`, `describe` `287ms`, `context admit` `402ms`. Criado `BUILD_REPORT_R1_CONTROL_PLANE_CORE.md`. `R1` avançou para `READY_FOR_VALIDATE`. |
| `2026-12-22` | `R1_VALIDATE_BLOCKED` | `council-crew` | Auditoria independente 4-crew (Pass 1): `SpecCrew` `86.2`, `CodeCrew` `84.0` (`Arch 93.0`), `DeliveryCrew` `94.0` Sec / `92.0` Ops, Composite **`88.76/100`** (3-crew **`88.58`**). `0` Critical, **`2` High** (`GAP-01` `item_id`/`prefix_digest` entre turnos; `GAP-02` `existingByLayer.L1` sem teto `available_b`), **`7` Medium** (`GAP-03..GAP-09`), **`4` Low** (`GAP-10..GAP-13`) + `1` Lifecycle (`GAP-14` `RUNBOOK_R1`). Gate V9 `PASS`, `7/7` backlog R0 `LOW` fechados. Veredito **`BLOCKED`**; gerados `VALIDATION_REPORT` v1 e `ROADMAP_R1_CONTROL_PLANE_CORE.md` (`P1-1..P1-10`). |
| `2026-12-22` | `R1_VALIDATE_PASS` | `council-crew` | Remediação cirúrgica `P1-1..P1-10` concluída (`GAP-01..GAP-13` fechados; `verify:r1` e `verify` exit `0`, `9/9` suítes, `40/40` testes, `TODO_COUNT=0`, `doctor --strict-compile OK`, `context admit` `396ms < 500ms` em `run-gate.mjs`). Delta `/validate` (Pass 2) unânime: `Spec 96.0` (`+9.8`), `Code 94.0` (`+10.0`) / `Arch 97.0` (`+4.0`), `Sec 98.0` (`+4.0`) / `Ops 96.0` (`+4.0`), Composite **`96.00/100`** (`+7.24`; 3-crew **`96.07`**), `0` Critical/High/Medium. Veredito **`PASS`** incondicional; gerados `VALIDATION_REPORT` v2 e `RUNBOOK_R1_CONTROL_PLANE_CORE.md` (`GAP-14` fechado). `R1` avançou para `READY_FOR_SHIP`. |
| `2026-12-22` | `R1_SHIPPED` | `ship-agent` | Atualizados `README.md`, `CHANGELOG.md` (`[0.2.0-r1]`), versão `0.2.0` (`package.json`, `package-lock.json`, `manifest.yaml`) e `DEFINE_R1` (`BL-R1-02` PK composta sincronizada). Arquivados os 6 artefatos do Round 1 + `SHIPPED_2026-12-22.md` em `.agents/sdd/archive/R1-CONTROL-PLANE-CORE/`, limpos `features/` (mantido `BRAINSTORM_AETHER_CLI.md`) e `reports/`, realizados commit e tags anotadas `r1-control-plane-core` e `v0.2.0-r1` na branch `master`. `R1` marcado `SHIPPED`; `R2-TCP-AIMD-OUTPUT-PLANE` liberado (`READY_FOR_DEFINE` / `OPEN`). |
| `2026-12-23` | `R2_DEFINE_COMPLETE` | `define-agent` | Criado `.agents/sdd/features/DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md` (Clarity Score `15/15`, `14` testes de aceite `AT-201..AT-214`, escopo `AE-02`/`AE-05` 100% `D3`, Blob Store imutável SHA-256 com escrita atômica NTFS/POSIX + SQLite FTS5 `artifacts`/`D3_TCP_MICRO_FOLD`, `OutputFilter` `Snip` XOR `RTK`, controlador `TCP/AIMD + Lacuna` com histerese e `COMPACTION` `D3` puro, comandos `aether output filter|offload|restore --json` e `aether window inspect|maintain --json`, planejamento de `ADR-004`/`ADR-005` e incorporação dos `11` itens `LOW` do R1 `BL-R1-01`, `BL-R1-03..BL-R1-12`). `R2` avançou para `READY_FOR_DESIGN`. |
| `2026-12-23` | `R2_DESIGN_COMPLETE` | `design-agent` | Criados `.agents/sdd/features/DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md` (37 entradas em 4 chunks, arquitetura hexagonal, Context7 MCP validado p/ `node:fs`/`node:sqlite`/FTS5/`fast-check`, probes Node `v24.19.0` confirmando SQLite `3.53.3`, `stmt.close` e `O_NOFOLLOW` ausentes no Windows e DDL `STRICT`+FTS5+triggers validado, `window_states` isolada de `sessions`, 9 schemas R0 intactos e 11/11 itens `BL-R1-*` mapeados), `design/ADR-004-output-filter-and-atomic-blob-store.md` (`ACCEPTED`) e `design/ADR-005-d3-compaction-seam.md` (`ACCEPTED`). `R2` avançou para `READY_FOR_BUILD`. |
| `2026-12-23` | `R2_BUILD_COMPLETE` | `build-agent` | 4/4 chunks e 37/37 entradas (+ `admit.ts`/`describe.ts`) implementados (`domain/{lacuna-policy,state-machine,tcp-aimd-window}`, `ports/{output-filter,blob-store,compaction-strategy}`, `adapters/{blob,output-filter,sqlite}`, `application/{output-offload,output-restore,micro-fold,window-control}`, CLI lazy `output`/`window`, `manifest.yaml` `active_r2`, `verify:r2`, `run-gate.mjs` `spawnSync`, `README.md` e fechamento `11/11` `BL-R1-*`). `verify:r2` e `verify` exit `0` (`15/15` suítes, `57/57` testes, `0` erros TS, `0` TODOs, `0` `localeCompare`, `0` `stmt.close()`, Gate V9 `PASS`, restore SHA-256 idêntico nas 3 fixtures `25k+`, cold starts `131ms–305ms < 500ms` com `stderr === ''`). Criado `BUILD_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md`. `R2` avançou para `READY_FOR_VALIDATE`. |
| `2026-12-23` | `R2_VALIDATE_CONDITIONAL` | `council-crew` | Auditoria 4-crew (Pass 1): `SpecCrew` `91.55` (`Edge Cases 88.0`), `CodeCrew` `90.44` (`Code 90.0`, `Arch 91.0`), `DeliveryCrew` `89.80` (`Sec 91.0`, `Ops 88.0`), Composite **`90.62/100`** (3-crew **`90.73`**). `0` Critical, `0` High, **`9` Medium** (`GAP-01..GAP-09`), `17` Low (`GAP-10..GAP-26`). Gate V9 `PASS`. Veredito **`CONDITIONAL`** (promoção para `/ship` bloqueada pelo gate local); gerados `VALIDATION_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md` e `ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md` (`P2-1..P2-10`). |
| `2026-12-23` | `R2_REMEDIATION_PASS1` | `remediation-agent` | Plano cirúrgico `P2-1..P2-10` concluído (`GAP-01..GAP-09`, `GAP-10..GAP-12`, `GAP-19`, `GAP-21`, `GAP-26a` + quick-wins `GAP-14`, `GAP-15`, `GAP-22` fechados). Zero imports `../adapters/` ou `node:sqlite` transitivo em `src/application/`; `.github/workflows/ci.yml` atualizado (`verify:r2` Linux + `verify` Windows); `RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md` publicado; `README.md` sincronizado (`ADR-004`/`ADR-005`). `npm run verify:r2; npm run verify` exit `0` (`16/16` suítes, `62/62` testes, `doctor --strict-compile OK`, smokes `142ms–333ms < 500ms`, `stderr === ''`). Pronto para delta `/validate` (Pass 2). |
| `2026-12-23` | `R2_VALIDATE_PASS` | `council-crew` | Delta `/validate` (Pass 2) unânime pós-remediação `P2-1..P2-10`: `SpecCrew` **`97.10`** (`+5.55`, `Edge Cases 96.0`, `0/0/0/0`), `CodeCrew` **`96.94`** (`Code 96.5`, `Arch 97.5`, `+6.50`, `0/0/0`, `3 LOW`), `DeliveryCrew` **`97.30`** (`Sec 97.5`, `Ops 97.0`, `+7.50`, `0/0/0`, `6 LOW`, `RUNBOOK_R2` presente), Composite **`97.08/100`** (5-dim, `+6.46`; 3-crew ponderada **`97.10/100`**). `0` Critical/High/Medium; `GAP-01..GAP-09` fechados; `npm run verify` `[direct/pass]` (`16/16` suítes, `62/62` testes, `doctor --strict-compile OK`, smokes `168ms–341ms < 500ms`, `stderr === ''`). Veredito **`PASS`** incondicional; atualizado `VALIDATION_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md` (v2) com backlog `BL-R2-*` (`R3/R4`). `R2` avançou para `READY_FOR_SHIP` (`v0.3.0-r2`). |
| `2026-12-23` | `R2_SHIPPED` | `ship-agent` | Versão elevada para `0.3.0` (`package.json`, `package-lock.json`, `manifest.yaml`, `tests/unit/cli.test.ts`), atualizados `README.md` (`0.3.0-r2`, `62/62`, `16/16 suítes`, `R2 SHIPPED`, `R4 OPEN (/define)`), `CHANGELOG.md` (`[0.3.0-r2]`) e `RUNBOOK_R2` (`v0.3.0-r2`). Arquivados os 6 artefatos do Round 2 + `SHIPPED_2026-12-23.md` (com backlog `BL-R2-01, 04..07, 09..15`) em `.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE/`, limpos `features/` (mantido `BRAINSTORM_AETHER_CLI.md`) e `reports/` (removidos `CREW_*_R2.md`), realizados commit convencional e tags anotadas locais `r2-tcp-aimd-output-plane` e `v0.3.0-r2` na branch `master` (sem push). `R2` marcado `SHIPPED`; `R4-CONTINUITY-TELEMETRY` liberado (`READY_FOR_DEFINE` / `OPEN`). |
| `2026-12-23` | `R4_DEFINE_COMPLETE` | `define-agent` | Criado `.agents/sdd/features/DEFINE_R4_CONTINUITY_TELEMETRY.md` (Clarity Score `15/15`, `14` testes de aceite `AT-401..AT-414` incluindo os `4` testes negativos obrigatórios: revogação `TaskAuthorization/v3` com cache quente, mudança material de revisão, *redaction* com segredos sintéticos dinâmicos e `"UNKNOWN"` explícito; escopo `AE-07`/`AE-08` 100% `D3` para fechamento formal do MVP F1-A; conformidade estrita de `aether.metric-event.v1.schema.json` e `themis.task-authorization.v3.schema.json` com `additionalProperties: false`; comandos `aether session checkpoint|restore --json` e `aether benchmark run --json`; e triagem completa `12/12` `BL-R2-*` — `6` entram no R4: `BL-R2-01, 04, 05, 07, 09, 10`; `6` deferidos para R3: `BL-R2-06, 11, 12, 13, 14, 15`). `R4` avançou para `READY_FOR_DESIGN`. |
| `2026-12-23` | `R4_DESIGN_COMPLETE` | `design-agent` | Criado `.agents/sdd/features/DESIGN_R4_CONTINUITY_TELEMETRY.md` (arquitetura hexagonal estrita sem `../adapters/` ou `node:sqlite` em `src/application/`, `39` entradas em `4` chunks; Context7 MCP validado p/ Node `v24` `fs`/`process`/`perf_hooks` e OpenTelemetry GenAI Semantic Conventions; probe Node `v24.19.0` / SQLite `3.53.3` confirmando DDL `STRICT` de `checkpoints` e `telemetry_events_seen`, ausência de `stmt.close()` e `O_NOFOLLOW`; `9` schemas em `contracts/` preservados intactos com validadores Ajv 2020-12 aditivos em `src/application/r4-schemas.ts`; matriz unificada de exit codes `BL-R2-09` com lookup não-vazador exit `6`; rollback `ftruncateSync` no append NDJSON; `6/6` `BL-R2-*` mapeados e `6/6` deferidos para `R3`). `R4` avançou para `READY_FOR_BUILD`. |
| `2026-12-23` | `R4_BUILD_COMPLETE` | `build-agent` | 4/4 chunks e 39/39 entradas implementados (+ propagação `BL-R2-01` em `tcp-aimd-window.ts`/`micro-fold.ts`, `RUNBOOK_R4_CONTINUITY_TELEMETRY.md` e `BUILD_REPORT_R4_CONTINUITY_TELEMETRY.md`). Fechados `6/6` `BL-R2-*` (`01, 04, 05, 07, 09, 10`). Corrigidos 2 bugs reais detectados pelos testes (`EPERM` em `ftruncateSync` com `O_APPEND` no Windows → fallback `truncateSync`; validação strict Ajv `MetricEvent/v1` antes da redação). `npm run verify:r4` e `npm run verify` exit `0` (`22/22` suítes, `86/86` testes, `doctor --strict-compile OK`, `session checkpoint` `338ms`, `session restore` `337ms < 500ms`, `benchmark run` `509ms` `revocation_blocked=true`, `stderr === ''`). `check-secrets.mjs` exit `0` nos `44` arquivos, `0` CRLF, `0` `stmt.close()`, `0` `../adapters/` em `src/application/`, Gate V9 `PASS`. `R4` avançou para `READY_FOR_VALIDATE` (sem commit/push). |
| `2026-12-23` | `R4_VALIDATE_CONDITIONAL` | `council-crew` | Auditoria independente 4-crew (Pass 1): `SpecCrew` `96.25` (`0/0/0/5`, `14/14` `AT-401..414`, `6/6` `BL-R2-*`), `CodeCrew` `95.20` (`Code 94.0`, `Arch 96.7`, rubrica 4-dim `95.5`, **`0/0/2/5`**), `DeliveryCrew` `94.60` (`Sec 95.0`, `Ops 94.0`, `0/0/0/7`, `RUNBOOK_R4` presente), Composite **`95.37/100`** (5-dim; 3-crew **`95.47`** / **`95.58`**). `npm run verify:r4; npm run verify` `[direct/pass]` (`22/22` suítes, `86/86` testes, `doctor --strict-compile OK`, smokes `142ms–341ms`, `benchmark run 502ms revocation_blocked=true`, `stderr === ''`). Deduplicação: `19` raw → **`15`** (`0/0/2/13`). Gate V9 `PASS`. Veredito **`CONDITIONAL`** (sem waivers: **`GAP-01`** / `CODE-M01` e **`GAP-02`** / `CODE-M02` bloqueiam gate local `0 MEDIUM`); gerados `VALIDATION_REPORT_R4_CONTINUITY_TELEMETRY.md` e `ROADMAP_R4_CONTINUITY_TELEMETRY.md` (`P4-1..P4-4` + `BL-R4-01..12`). |
| `2026-12-23` | `R4_VALIDATE_PASS` | `council-crew` | Delta `/validate` (Pass 2) unânime pós-remediação `P4-1..P4-4` (`GAP-01..GAP-04` fechados): `SpecCrew` **`97.55`** (`+1.30`, `0/0/0/3`, `2 INFO`), `CodeCrew` **`97.02`** (`Code 96.0`, `Arch 98.3`, rubrica 4-dim `97.5`, `0/0/0/2` ativos), `DeliveryCrew` **`96.00`** (`Sec 96.0`, `Ops 96.0`, `0/0/0/6`, `RUNBOOK_R4` presente), Composite **`96.93/100`** (5-dim, `+1.56`; 3-crew **`96.98`** / **`97.15`**). `npm run verify` `[direct/pass]` (`22/22` suítes, `89/89` testes, `doctor --strict-compile OK`, smokes `148ms–341ms`, `benchmark run 503ms revocation_blocked=true`, `stderr === ''`). Veredito **`PASS`** incondicional (`0 CRITICAL / 0 HIGH / 0 MEDIUM`); atualizado `VALIDATION_REPORT_R4_CONTINUITY_TELEMETRY.md` (v2) com backlog `BL-R4-01..15` (`R3`/`R5`). `R4` avançou para `READY_FOR_SHIP` (`v0.4.0-r4`). |
| `2026-12-23` | `R4_SHIPPED` | `ship-agent` | **Fechamento formal da Onda 1 (MVP F1-A, `100% D3`)!** Versão elevada para `0.4.0` (`package.json`, `package-lock.json`, `manifest.yaml`, `tests/unit/cli.test.ts`), atualizados `README.md` (`0.4.0-r4`, `89/89`, `22/22 suítes`, **MVP F1-A concluído**, Onda 2 `R3`/`R5` mapeada), `CHANGELOG.md` (`[0.4.0-r4]`) e `RUNBOOK_R4` (`v0.4.0-r4`). Arquivados os 6 artefatos do Round 4 + `SHIPPED_2026-12-23.md` (com backlog `BL-R4-01..15`) em `.agents/sdd/archive/R4-CONTINUITY-TELEMETRY/`, limpos `features/` (mantido `BRAINSTORM_AETHER_CLI.md`) e `reports/` (removidos `CREW_*_R4.md`), realizados commit convencional e tags anotadas locais `r4-continuity-telemetry` e `v0.4.0-r4` na branch `master` (sem push). `R4` marcado `SHIPPED`; `R3` e `R5` permanecem `DEFERRED` (Onda 2). |
| `2026-12-23` | `R4_1_R3_BRAINSTORM_COMPLETE` | `brainstorm-agent + usuário` | Fase 0 (`/brainstorm`) concluída sobre o HEAD `032a113` (`v0.4.0-r4`) com auditoria empírica confirmando `GAP-01..06` e Seção 8 (+ causa-raiz extra em `micro-fold.ts` descartando `cwnd_l3`/`ssthresh_l3` pós-fold; `dist/` e `node_modules/` confirmados ignorados no Git). Aprovada **Abordagem A** — trilha hexagonal unificada em 2 entregas encadeadas **`R4.1` → `R3`**: `9` schemas `v1` preservados intactos + contratos aditivos; `assets/benchmarks/` separado de `tests/fixtures/` + gate `npm pack`; calibração offline `TokenCounter` via `js-tiktoken`/`gpt-tokenizer` em `devDependencies`; no `R3`, `web-tree-sitter` WASM *lazy-loaded* zero-`node-gyp` (`TS/JS`, `Python`, `SQL`, `Rust`), `rg` com fallback Node puro, frescor Git integrado a `reconciliation.ts` e MCP read-only *opt-in* via `stdio`. Criado `.agents/sdd/features/BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md`, planejados `ADR-007..009`, `R4.1` marcado `READY_FOR_DEFINE` e `R3` marcado `QUEUED` (encadeado após `R4.1`). |
| `2026-12-23` | `R4_1_DEFINE_COMPLETE` | `define-agent` | Criado `.agents/sdd/features/DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md` (Clarity Score `15/15`, `26` testes de aceite `AT-4101..AT-4126`, `GAP-01..06` com todos os 7 estados de `reconciliation.ts`, `effectiveL3Budget` + correção pós-fold `micro-fold.ts`, corpus de calibração `18` domínios × `9` métricas offline `devDependencies`, 3 níveis de estabilidade KV Cache + `aether.MaterializedContext/v1` + 9 cenários de drift + `Capability Matrix` oficial com fontes primárias, `assets/benchmarks/` + `npm pack` gate para `11/11` comandos públicos, núcleo adaptativo `GAP-06` + `aether.ChunkDescriptor/v1` + `aether.ArtifactAdmissionPlan/v1` + port `CodeProvider` congelado para `R3`, avaliação científica Seção 9 com licenças explícitas, benchmark comparativo `4` estratégias × `12` dimensões Seção 10 e triagem `21/21` de backlog: `BL-R4-01, 02, 12, 15` entram na `R4.1`, `17` deferidos para `R3`/`R5`). `R4.1` avançou para `READY_FOR_DESIGN`. |
| `2026-12-23` | `R4_1_DESIGN_COMPLETE` | `design-agent` | Criados `.agents/sdd/features/DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md` (`46` entradas em `4` chunks independentes, arquitetura hexagonal estrita, migração idempotente `PRAGMA table_info` validada em probe Node `v24.19.0`/SQLite `3.53.3` `STRICT`, `4` contratos aditivos Draft `2020-12` preservando os `9` R0 `v1` intactos, `CodeProvider` congelado para `R3`, matriz `AT-4101..AT-4126` completa e Context7 MCP validado p/ `js-tiktoken`/`gpt-tokenizer`/`Ajv2020`/SQLite), `design/ADR-007-reconciliation-invalidation-and-materialized-stability.md` (`ACCEPTED`), `design/ADR-008-proportional-budget-relevance-and-large-artifacts.md` (`ACCEPTED`), `design/CAPABILITY_MATRIX_HOSTS.md` (Seção 8 — `11` capacidades × `5` hosts com fontes primárias oficiais) e `design/SCIENTIFIC_REFERENCES_ASSESSMENT.md` (Seção 9 — `5` papers + `7` docs + `4` impls com licenças verificadas, incluindo `microsoft/acon` `MIT`). Atualizado `design/ADR-003-deterministic-token-counter.md` com protocolo experimental pendente do Chunk 2 (zero números inventados). `R4.1` avançou para `READY_FOR_BUILD`. |
| `2026-12-23` | `R4_1_SHIPPED` | `ship-agent` | **Onda 1.5 (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`) SHIPPED (`v0.4.1-r4.1`)!** Implementados `4/4` chunks (`46/46` tarefas) + remediação cirúrgica `P41-1..P41-7` fechando `GAP-01..06`, Seções 8–10 e `BL-R4-01/02/12/15`; Pass 2 `/validate` aprovado incondicionalmente com **`97.53 / 99.50 / 98.00 / 98.63 (PASS)`** (`98.34/100` 3-crew, `0` Critical/High/Medium, zero waivers). Versão elevada para `0.4.1` (`package.json`, `package-lock.json`, `manifest.yaml`, `tests/unit/cli.test.ts`), `README.md` e `CHANGELOG.md` (`[0.4.1-r4.1]`) sincronizados, `0/9` schemas congelados R0 alterados (`+4` aditivos = `13`), `npm run verify` (`30/30` suítes, `123/123` testes) e `npm run verify:pack` (`11/11` grupos CLI, `10/10` assets, `0` `tests/fixtures/`, `0` BPE em `dist/`) aprovados. Arquivados todos os artefatos + `SHIPPED_2026-12-23.md` + `CONSOLIDATED_REPORT_R4_1.md` em `.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT/`, limpos working files de `features/` (preservados ambos `BRAINSTORM_*.md`) e `reports/`, commit convencional e tags anotadas locais `r4.1-core-hardening-adaptive-context` e `v0.4.1-r4.1` em `master` (sem push). **`R3-CTX-DATA-PLANE` destravado (`READY_FOR_DEFINE`)!** |
| `2026-12-23` | `R3_DEFINE_COMPLETE` | `define-agent` | Criado `.agents/sdd/features/DEFINE_R3_CTX_DATA_PLANE.md` (Clarity Score `15/15`, `20` testes de aceite `AT-301..AT-320`, adapter `ctx_treesitter` sobre `src/ports/code-provider.ts` com `web-tree-sitter` WASM *lazy-loaded* zero-`node-gyp` p/ TS/JS, Python, SQL e Rust + fallback `structural-chunker.ts`, `ripgrep` com timeout/contenção + fallback Node puro, isolamento AST fora de `L0–L3`, handles `ctx://path#symbol` / `#Lstart-Lend` com frescor Git integrado a `reconciliation.ts`, CLI `aether ctx read <uri> --json` + contrato aditivo `aether.CtxReadResult/v1` preservando `13/13` schemas existentes, MCP read-only *opt-in* `aether mcp serve --read-only` via `stdio` expondo `ctx_read`/`output_restore`, e triagem completa `18/18` do saldo de backlog `BL-R2-06, 11..15`, `BL-R4-03..11, 13..14` e `BL-R41-01`). `R3` avançou para `READY_FOR_DESIGN`. |
| `2026-12-23` | `R3_DESIGN_COMPLETE` | `design-agent` | Criados `.agents/sdd/features/DESIGN_R3_CTX_DATA_PLANE.md` (`46` entradas em `3` chunks independentes, arquitetura hexagonal estrita, isolamento AST fora de `L0–L3`, matriz completa `AT-301..AT-320` e mapeamento cirúrgico de arquivo/linha para `18/18` itens de backlog `BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`) e `design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md` (`ACCEPTED`). Validação Context7 MCP + probes reais Node `v24.19.0` Windows 11 confirmando `web-tree-sitter@0.27.3` (`MIT`, `0` deps, `Parser.init()` `7.9 ms`) + `tree-sitter-wasm@2.0.5` (`devDependencies`, `MIT`, `6/6` gramáticas ABI-15 incluindo SQL `hasError=false`, `1.43 MB` gzipped copiadas para `dist/grammars/` no build, zero `node-gyp`) e servidor MCP read-only `stdio` zero-deps (`5` métodos JSON-RPC 2.0, `2` ferramentas `ctx_read`/`output_restore`, `1 MiB` frame cap). `R3` avançou para `READY_FOR_BUILD`. |
| `2026-12-24` | `R3_SHIPPED` | `ship-agent` | **Onda 2 — `R3-CTX-DATA-PLANE` (`AE-03`) SHIPPED (`v0.5.0-r3`)!** Implementados `3/3` chunks (`46/46` tarefas) + remediação cirúrgica Pass 1 (`P3-1` + `P3-2`) fechando `DEL-R3-01` [MEDIUM], `DEL-R3-04`, `DEL-R3-06`, `SPEC-01`, `CODE-R3-01`, `CODE-R3-03`, `CODE-R3-05` e `18/18` itens residuais de backlog (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`). Pass 2 `/validate` aprovado incondicionalmente com **`96.90 / 96.50 / 95.00 / 96.61 (PASS)`** (`96.29/100` 3-crew, `0` Critical/High/Medium, zero waivers). Versão elevada para `0.5.0` (`package.json`, `package-lock.json`, `manifest.yaml`, `mcp-readonly-server.ts`, `tests/unit/cli.test.ts`), `README.md` e `CHANGELOG.md` (`[0.5.0-r3]`) sincronizados, `0/13` schemas anteriores alterados (`+1` aditivo `aether.CtxReadResult/v1` = `14`), `npm run verify` (`36/36` suítes, `150/150` testes) e `npm run verify:pack` (`13/13` grupos CLI, `24` smokes, `6` `.wasm`, `0` `.node`, `0` BPE/`tree-sitter-wasm` em `dist/`) aprovados. Arquivados todos os artefatos + `SHIPPED_2026-12-24.md` em `.agents/sdd/archive/R3-CTX-DATA-PLANE/`, limpos working files de `features/` (preservados ambos `BRAINSTORM_*.md`) e `reports/` (removidos `CREW_*_R3.md`), commit convencional e tags anotadas locais `r3-ctx-data-plane` e `v0.5.0-r3` em `master` (sem push). Próximo opcional: **`R5-HARNESS-ADAPTERS` (`READY_FOR_DEFINE`)**. |
| `2026-12-24` | `R5_SHIPPED` | `ship-agent` | **Onda 2 — `R5-HARNESS-ADAPTERS` SHIPPED (`v0.6.0-r5`).** Hooks para Claude Code `2.1.358`, Codex `0.172.0`, Copilot CLI `1.0.129` e Antigravity `1.6.4` (Windows 11, headless), `aether host` e `aether hook run`, 15º contrato `aether.HostIntegrationManifest/v1`. A validação **não** passou nas 3 rodadas do plano (rodada 3 `CONDITIONAL`, 96.58); o `PASS` (Spec `98` / Code `93` / Delivery `98` / `96.48`) veio de uma conferência extra autorizada pelo usuário em `d42f2db`, sem a SpecCrew. `9` LOW no backlog. `ADR-006` `ACCEPTED`. Artefatos em `.agents/sdd/archive/R5-HARNESS-ADAPTERS/`. |
