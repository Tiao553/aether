# BRAINSTORM: Aether CLI (`AETHER_CLI`)

> Sessão exploratória (Fase 0 do AgentSpec SDD) para alinhar intenção, fronteiras, estratégia de rounds e cortes YAGNI antes da captura formal de requisitos (`/define`).

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `AETHER_CLI` (Construção da CLI Aether — Ecossistema Olimpo) |
| **Date** | `2026-12-22` |
| **Author** | `brainstorm-agent` |
| **Status** | `Ready for Define` |

---

## Initial Idea

**Raw Input:** Acessar o Notion em `Projects → Olimpo` e `Aether` para explorar como construir a CLI `aether` e em quantos rounds SDD garantir qualidade e profundidade usando o AgentSpec; criar `design/ROUND_CONTROL.md` para rastrear os rounds e conduzir o brainstorm de forma interativa.

**Context Gathered:**
- **Ecossistema Olimpo (`v0.2`, ID `4396da43-5be4-8175-9459-cc51f8e55782`):** decisões arquiteturais `R01–R04` aprovadas (integração híbrida por contratos/providers substituíveis, file-first com `graph.db` opcional, navegação federada por Aether, contratos federados sem SDK obrigatório, distribuição global declarativa). O roadmap integrado posiciona `F0` (protocolos mínimos, pendente de `R05`) e **`F1-A` (Aether autônomo com providers simulados)** como frente prioritária sem exigir host real, `graph.db` ou plugin do Olimpo.
- **Arquitetura Aether (`Arquitetura — Intenção e Design de Solução` `v0.4`, ID `4386da43-5be4-81fd-86d7-e8d585a2a03f`):** pós-auditoria de 7 ciclos. Define CLI determinística (`D3`) em TypeScript/Node.js LTS (Windows 11 + Git Bash 5.3 / Linux), JSON Schema 2020-12 + Ajv, SQLite WAL + FTS5 + Blob Store SHA-256, Plano de Dados `CTX` (`ripgrep` + `Tree-sitter`/LSP isolado) e Vitest + `fast-check`, cobrindo `AE-01` a `AE-08`.
- **Divergência documental detectada:** a página-mãe `Aether` ainda exibe *"v0.1 para revisão; não autoriza implementação"* (desatualizada frente à `v0.4`), e `02 — Roadmap` está marcado como **rascunho histórico não vigente**.
- **Workspace local:** `c:\Users\sebas\Documents\projetos\olimpo\aether` estava vazio, sem código nem `.agents/sdd/` inicializado; irmãos `atlas`, `logos`, `metis` e `themis` existem como pastas separadas em `olimpo/`.
- **Cobertura da KB do AgentSpec:** `_index.yaml` lista 25 domínios voltados a Data Engineering/Python e **não possui domínio dedicado a TypeScript/Node LTS, SQLite WAL/FTS5 ou Tree-sitter**.

**Technical Context Observed (for Define):**

| Aspect | Observation | Implication |
| :--- | :--- | :--- |
| Likely Location | `contracts/`, `src/` (`domain/`, `application/`, `ports/`, `adapters/`, `cli/`), `tests/`, `design/` | Estrutura modular hexagonal alinhada à Seção 6 da arquitetura v0.4 |
| Relevant KB Domains | `genai`, `testing`, `data-quality`, `security` (apoio parcial) + **Context7 MCP** e ADRs locais em `design/` | Sem KB nativa de TS/Node/SQLite; Context7 MCP é obrigatório na fase `/design` para manter confiança `>= 0.85–0.90` |
| IaC Patterns | N/A — CLI local-first, zero daemon ou infra remota | Foco em empacotamento local, contratos JSON Schema 2020-12, SQLite WAL e compatibilidade Windows 11/Linux |

---

## Discovery Questions & Answers

| # | Question | Answer | Impact |
| :--- | :--- | :--- | :--- |
| 1 | **[Escopo dos Rounds]** Qual alvo de entrega adotar no `design/ROUND_CONTROL.md` e no brainstorm da CLI Aether? | `(Recommended) MVP F1-A primeiro (4 rounds: R0 Contratos -> R1 Control Plane L0-L3/CAS -> R2 TCP/AIMD + OutputFilter -> R4 Checkpoint/Telemetria) com Onda 2 mapeada (R3 CTX + R5 Adapters)` | Define 4 rounds obrigatórios para o MVP (`Onda 1`) e 2 rounds diferidos (`Onda 2`), evitando escopo inchado no primeiro ciclo |
| 2 | **[Contratos R05 & Desacoplamento]** Como tratar os contratos comuns do Olimpo (`R05`) e provedores externos (Themis/Metis/Logos) no Round 0? | `(Recommended) Contratos locais auto-contidos em contracts/ (JSON Schema 2020-12) ja aderentes ao envelope R05, com fixtures simuladas de Themis/Metis/Logos — sem bloquear F1-A e prontos para promover ao Olimpo depois` | Destrava `F1-A` imediatamente mantendo compatibilidade futura com promoção para o repositório de protocolos do Olimpo |
| 3 | **[Profundidade & Qualidade no AgentSpec]** Como garantir alto rigor técnico no `/design` e `/validate` sem KB nativa de TS/SQLite? | `(Recommended) Validar APIs TS/Node LTS/SQLite/Ajv/Vitest via Context7 MCP no /design + registrar ADRs em design/ + gates rigidos no /validate (Vitest + fast-check + testes negativos + conformance em cada round)` | Fecha a lacuna de KB sem travar o início do Round 0 com criação prévia de domínio `/create-kb`; impõe gate `>= 90` (`PASS`) nos 4 crews |
| 4 | **[Amostras & Ground Truth]** Há amostras reais de entrada, saída esperada ou ground truth disponíveis? | `(Recommended) Ainda nao — sintetizar fixtures deterministicas realistas no Round 0 (TaskHandoff/v3, TaskAuthorization/v3, Contribution/v1, logs longos de pytest/tsc e traces de sessao)` | O Round 0 assume explicitamente a criação da suíte canônica de fixtures em `tests/fixtures/` para conformance e testes negativos |

**Minimum Questions:** 3 (4 respondidas via `ask_question`).

---

## Sample Data Inventory

> Amostras determinísticas serão sintetizadas no Round 0 para ancorar validação de schemas, testes *property-based* e benchmarks reproduzíveis.

| Type | Location | Count | Notes |
| :--- | :--- | :--- | :--- |
| Input files (contratos simulados) | `tests/fixtures/providers/` (a criar no `R0`) | 4 famílias | `TaskHandoff/v3` (Themis), `TaskAuthorization/v3` (Themis), `Contribution/v1` (Metis), `OntologyProjection/v1` (Logos) + casos inválidos/revogados |
| Input files (logs/tool outputs) | `tests/fixtures/outputs/` (a criar no `R0`) | 3+ | Logs extensos (`25k+` tokens) simulando `pytest`, `tsc` e `git` com tracebacks, paths e exit codes variados |
| Output examples | `tests/fixtures/projections/` (a criar no `R0`) | 4+ | Exemplos válidos de `aether.ContextProjection/v1`, `HookEnvelope` e `MetricEvent` (com campos `UNKNOWN` explícitos) |
| Ground truth | `tests/fixtures/sessions/` (a criar no `R0`) | 2+ | Traces de sessão com pressão progressiva de janela para validar manutenção de Lacuna, CAS e estabilidade de prefixo `L0+L1` |
| Related code | N/A (greenfield) | 0 | Repositório inicialmente vazio |

**How samples will be used:**
- Conformance suite Ajv 2020-12 strict (positivos e negativos de schema/versão) no `R0`.
- Testes *property-based* (`fast-check`) de preservação de `L0`, estabilidade de prefixo `L0+L1` e invariante da Lacuna em `R1`/`R2`.
- Testes negativos de conflito CAS (`exit 4`), `L0` overflow (`exit 3`), revogação de autorização com cache quente e *redaction* de segredos em `R1`/`R4`.
- Baseline reproduzível do comando `aether benchmark run --json` ao fechar o MVP (`R4`).

---

## Approaches Explored

### Approach A: MVP F1-A Vertical em 4 Rounds (`R0 → R1 → R2 → R4`) + Onda 2 (`R3`, `R5`) ⭐ Recommended

**Description:** Construir primeiro o núcleo 100% determinístico (**D3**) do Aether em 4 rounds SDD completos (`R0` Contratos/CLI base → `R1` Control Plane L0–L3/CAS → `R2` TCP/AIMD + OutputFilter/Blob → `R4` Checkpoint/Telemetria/Benchmark), com contratos locais `R05` em `contracts/`, validação via Context7 MCP + ADRs em `design/` e gates `>= 90` (`PASS`). `R3` (`CTX`/Tree-sitter/MCP) e `R5` (Adapters reais de harness) ficam rastreados como Onda 2.

**Pros:**
- Entrega valor mensurável e verificável (baseline de custo líquido, preservação de `L0`, KV Cache e `OutputFilter`) em menos ciclos.
- Respeita rigorosamente os Gates contra a V9 do Olimpo (sem exigir host real, `graph.db` ou plugin de distribuição para o MVP).
- Reduz risco de dependências nativas (`Tree-sitter`) e variabilidade de hooks antes de o Control Plane estar provado.
- Mantém cada round dentro do tamanho ideal para validação profunda dos 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`).

**Cons:**
- `aether ctx read` e integração real com OpenCode/Antigravity/Copilot ficam para a Onda 2.
- Contratos `R05` nascem locais e precisarão de uma etapa futura de reconciliação/promoção para o repositório do Olimpo.

**Why Recommended:** Equilibra profundidade técnica real (testes `fast-check`, CAS SQLite WAL, escrita atômica e conformance Ajv) com entrega incremental segura e 100% alinhada à estratégia `F0`/`F1-A` do Olimpo.

---

### Approach B: Trilha Completa Contínua de 6 Rounds (`R0–R5`)

**Description:** Executar todos os 6 rounds (`R0` a `R5`) como um único plano de entrega antes de considerar a primeira versão utilizável, já incluindo `CTX` (`ripgrep` + `Tree-sitter` + MCP) e integração com pelo menos um host real.

**Pros:**
- Fecha a arquitetura v0.4 inteira em um único marco.

**Cons:**
- Atrasa a primeira validação empírica do controlador `TCP/AIMD + Lacuna` e do `OutputFilter`.
- Acopla riscos de dependências nativas Windows e de hooks específicos de host ao fechamento do núcleo.

---

### Approach C: Protótipo Monolítico em Memória (Single Round)

**Description:** Implementar um protótipo único em memória sem SQLite WAL/CAS, sem Blob Store atômico e sem separação rigorosa de ports/adapters.

**Pros:**
- Menor esforço inicial de código.

**Cons:**
- Quebra invariantes essenciais da v0.4 (`AE-05` durabilidade atômica, `AE-06` CAS/writer único, `AE-07` checkpoint/restore).
- Dilui o gate `/validate` em um round grande e superficial, gerando retrabalho para virar produto real.

---

## Selected Approach

| Attribute | Value |
| :--- | :--- |
| **Chosen** | **Approach A** — MVP F1-A em 4 rounds (`R0 → R1 → R2 → R4`) + Onda 2 (`R3`, `R5`) |
| **User Confirmation** | `2026-12-22` (via `ask_question` — Q1 e Validação 1/2) |
| **Reasoning** | Maximiza profundidade técnica por round, respeita os Gates V9 do Olimpo e evita acoplar `Tree-sitter`, LLM D2 e adapters reais de host antes da prova determinística D3 do Control Plane |

---

## Key Decisions Made

| # | Decision | Rationale | Alternative Rejected |
| :--- | :--- | :--- | :--- |
| 1 | Fatiar MVP F1-A em 4 rounds (`R0`, `R1`, `R2`, `R4`) e deixar `R3`/`R5` na Onda 2 | Mantém escopo enxuto e profundidade máxima no `/validate` de cada seam | Trilha única de 6 rounds ou protótipo monolítico |
| 2 | Contratos locais auto-contidos em `contracts/` (JSON Schema 2020-12) aderentes ao `R05` proposto | Evita bloqueio esperando fechamento formal do `R05` no Olimpo, mantendo compatibilidade de promoção | Congelar `R05` compartilhado antes do `R0` ou criar schemas apenas internos |
| 3 | Compensar lacuna de KB TS/SQLite com **Context7 MCP** no `/design` + ADRs em `design/` | Garante APIs reais e rigor técnico imediato sem atrasar o início com `/create-kb` | Criar domínio KB antes do `R0` ou confiar apenas no texto v0.4 |
| 4 | Sintetizar fixtures determinísticas no `R0` | Nenhuma amostra real disponível; garante repetibilidade em CI/local | Esperar amostras externas ou adiar testes negativos |
| 5 | MVP **100% determinístico D3** (`COMPACTION` via `checkpoint + renew` D3) | Elimina custo/não-determinismo de LLM no núcleo e permite medir baseline puro | Incluir resumo semântico D2 no MVP |
| 6 | Inicializar `.agents/sdd/` completo + `design/ROUND_CONTROL.md` + `BRAINSTORM_AETHER_CLI.md` | Rastreabilidade única de fases, scores `/validate`, DoR/DoD, ADRs e changelog | Criar somente `ROUND_CONTROL.md` sem estrutura SDD |

---

## Features Removed (YAGNI)

| Feature Suggested | Reason Removed | Can Add Later? |
| :--- | :--- | :--- |
| Resumo semântico LLM (**D2**) em `COMPACTION` | Não é necessário para provar preservação de `L0`, Lacuna ou KV Cache no MVP; adiciona variância e custo | Yes (`ADR-005`, pós-MVP) |
| **`R3 — CTX` (`ripgrep` + `Tree-sitter` + MCP read-only)** no MVP | Adiciona dependências nativas/parsing AST antes do núcleo de janela estar validado | Yes (Onda 2 — Round 3) |
| **`R5 — Adapters reais de harness`** no MVP | Gate V9 do Olimpo exige prova isolada com fixtures antes de acoplar hosts reais | Yes (Onda 2 — Round 5) |
| `graph.db` compartilhado | Olimpo `R02.1` define file-first; projeção de grafo é opcional sob demanda real | Yes (decisão futura) |
| Daemon residente / broker / servidor central | Arquitetura v0.4 exige CLI local-first sem daemon obrigatório | No (sem ADR explícito) |
| Plugin de distribuição do Olimpo | Responsabilidade do repositório `olympo-distribution` (`R04`), não da CLI Aether | Yes (repositório irmão) |
| Agent Factory | Explicitamente fora de escopo na página `Aether` do Notion | No |

---

## Incremental Validations

| Section | Presented | User Feedback | Adjusted? |
| :--- | :--- | :--- | :--- |
| Abordagem A (MVP F1-A em 4 rounds) + cortes YAGNI (D3 puro, sem D2/CTX/Adapters no MVP, sem daemon/`graph.db`) | ✅ | Aprovada integralmente via `ask_question` (Validação 1/2) | No |
| Artefatos (`design/ROUND_CONTROL.md` + `BRAINSTORM_AETHER_CLI.md` + bootstrap `.agents/sdd/`) | ✅ | Aprovado integralmente via `ask_question` (Validação 2/2) | No |

**Minimum Validations:** 2 (2 concluídas e aprovadas).

---

## Suggested Requirements for /define

Com base nesta sessão, o `/define` do **Round 0 (`R0-CONTRACTS-CLI-FOUNDATION`)** e dos rounds subsequentes deve capturar:

### Problem Statement (Draft)
Sessões assistidas por agentes acumulam contexto e outputs extensos até sofrer compactações reativas que destroem evidências críticas, invalidam prefixos de cache (KV Cache) e vazam escopo entre projetos; a CLI determinística **Aether** resolve esse gargalo governando a janela ativa em modo D3 com `L0` inviolável, controle `TCP/AIMD + Lacuna`, offload atômico recuperável e writer único via CAS.

### Target Users (Draft)
| User | Pain Point |
| :--- | :--- |
| Engenheiro operando harnesses (OpenCode, Antigravity, Copilot) | Perda de tracebacks/exit codes, retrabalho após compactação tardia e custo inflado de tokens |
| Ecossistema Olimpo (`Themis`, `Atlas`, `Metis`, `Logos`) | Falta de um governador único e determinístico de contexto desacoplado por contratos JSON |

### Success Criteria (Draft)
- [ ] **R0:** Conformance suite Ajv 2020-12 strict passando com fixtures positivas/negativas; `aether doctor --json` e exit codes `0/2/3/4/5/6` operando com `stdout` JSON limpo em Windows 11 + Node LTS.
- [ ] **R1:** Testes *property-based* (`fast-check`) provam que `L0` nunca é omitido/comprimido, prefixo `L0+L1` permanece estável, overflow `L0` retorna exit `3` e conflito CAS retorna exit `4`.
- [ ] **R2:** Outputs de `25k+` tokens são reduzidos mantendo traceback, `cwd`, exit code e restore SHA-256 exato; controlador `TCP/AIMD + Lacuna` mantém `soft_ceiling` dobrando apenas `L3` com histerese determinística.
- [ ] **R4:** Restore revalida revisão e `TaskAuthorization/v3` (bloqueando cache quente revogado); telemetria NDJSON/OTel aplica *redaction* de segredos, marca campos não observáveis como `UNKNOWN` e gera baseline via `aether benchmark run --json`.
- [ ] Todos os 4 rounds da Onda 1 atingem score `>= 90` (`PASS`) nos 4 crews do `/validate`.

### Constraints Identified
- Plataforma alvo: Windows 11 + Git Bash 5.3 + Node.js LTS (compatível com Linux).
- Stack alvo: TypeScript strict, JSON Schema 2020-12 + Ajv, SQLite WAL + FTS5, Blob Store SHA-256 (`temp + fsync + rename`), Vitest + `fast-check`.
- Determinismo **D3** no MVP; invocação via `argv` explícito sem interpolação de shell; `stdout` reservado a JSON em modo máquina e `stderr` para diagnósticos.
- Aderência aos Gates V9 do Olimpo (sem importação de internals de outras CLIs, sem daemon, sem `graph.db` obrigatório).
- Validação de APIs via **Context7 MCP** obrigatória durante o `/design` de cada round e registro de ADRs em `design/`.
- Reconciliar oportunamente a divergência documental da página-mãe `Aether` no Notion (`v0.1` vs `v0.4`).

### Out of Scope (Confirmed)
- Resumo semântico LLM (**D2**) em `COMPACTION` (pós-MVP).
- `CTX` (`ripgrep` + `Tree-sitter` + MCP read-only) e adapters reais de harness no MVP (diferidos para Onda 2: `R3` e `R5`).
- `graph.db` compartilhado, daemon/broker central, plugin de distribuição do Olimpo e Agent Factory.

---

## Session Summary

| Metric | Value |
| :--- | :--- |
| Questions Asked | 4 (via `ask_question`) |
| Approaches Explored | 3 (A, B, C) |
| Features Removed (YAGNI) | 7 |
| Validations Completed | 2 |
| Duration | ~11 min |

---

## Next Step

**Ready for:** `/define .agents/sdd/features/BRAINSTORM_AETHER_CLI.md` (iniciar o Round 0: `R0-CONTRACTS-CLI-FOUNDATION`, rastreado em [design/ROUND_CONTROL.md](../../../design/ROUND_CONTROL.md)).
