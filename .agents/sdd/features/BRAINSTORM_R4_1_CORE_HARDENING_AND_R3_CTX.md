# BRAINSTORM: R4.1 Core Hardening & Adaptive Context + R3 CTX Data Plane (`R4_1_CORE_HARDENING_AND_R3_CTX`)

> Sessão exploratória (Fase 0 do AgentSpec SDD) consolidando a auditoria empírica no HEAD `032a113` (`v0.4.0-r4`), decisões de escopo, abordagens arquiteturais, cortes YAGNI e requisitos de entrada para a trilha encadeada **`R4.1` → `R3`**.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R4_1_CORE_HARDENING_AND_R3_CTX` |
| **Date** | `2026-12-23` |
| **Author** | `brainstorm-agent` |
| **Baseline Commit** | `032a113` (`v0.4.0-r4`) |
| **Status** | `Ready for Define` |

---

## Initial Idea

**Raw Input:** Realizar auditoria técnica, arquitetural e funcional do Aether no HEAD atual (`032a113`, `v0.4.0-r4`), reproduzir e validar os achados `GAP-01..06` e a análise de `Context Enforcement & Lifecycle Adapters` (Seção 8), avaliar referências científicas/implementações (Seção 9) e evoluir o benchmark (Seção 10) preparando as fronteiras para `R3` e `R5`. Durante o brainstorm, o usuário optou por **trazer o `R3` na mesma trilha unificada**, encadeando **`R4.1` → `R3`**.

**Context Gathered (Auditoria Direta no HEAD `032a113`):**

| Frente | Prioridade | Status no HEAD | Evidência Verificada no Código |
| :--- | :---: | :---: | :--- |
| **GAP-01** Context Freshness & Invalidation | `P0` | **Confirmado** | [compose.ts](../../../src/application/compose.ts) (`L104-L121`) descarta qualquer candidato com `seenRefs.has(draft.ref)` sem comparar `source_revision` ou `digest`; [discover.ts](../../../src/application/discover.ts) (`L81-L88`) emite omissão para `revoked`, mas não invalida itens previamente persistidos; [sqlite-store.ts](../../../src/adapters/sqlite/sqlite-store.ts) (`L448-L484`) em `commitAdmission` executa apenas `INSERT` de `newItems` — itens omitidos ou invalidados permanecem armazenados em `context_items` sob o índice único `ux_context_items_session_ref`. |
| **GAP-02** TCP/AIMD Enforcement | `P1` | **Confirmado (+ causa-raiz extra)** | [admit.ts](../../../src/application/admit.ts) (`L206-L219`) lê `storedWindow`, mas não repassa `cwnd_l3` a `composeProjection`; [compose.ts](../../../src/application/compose.ts) (`L233-L250`) limita `L3` apenas por `limits.soft_ceiling`; **causa-raiz extra** em [micro-fold.ts](../../../src/application/micro-fold.ts) (`L266-L310`): após o fold reduzir `total <= soft_ceiling`, `finalStep` cai em `hold` e descarta `cwnd_l3`/`ssthresh_l3` reduzidos em `initialStep`; [benchmark.ts](../../../src/application/benchmark.ts) (`L154`) apenas faz `readJsonFixture` de `session-pressure-01.json` sem replay dos seus 5 turnos (`BL-R4-01`). |
| **GAP-03** TokenCounter Calibration | `P1` | **Confirmado** | [calibrated-lexical.ts](../../../src/adapters/token-counter/calibrated-lexical.ts) (`L1-L50`) utiliza segmentação regex + multiplicadores fixos por família (`1.05–1.15`) + `ITEM_FRAMING_TOKENS = 4`, sem corpus experimental nem tokenizador de referência validando erro médio/P95/P99 ou a margem conservadora afirmada em [ADR-003](../../../design/ADR-003-deterministic-token-counter.md). |
| **GAP-04** KV Cache & Payload Stability | `P1` | **Confirmado** | [prefix-stability.ts](../../../src/domain/prefix-stability.ts) (`L29-L56`) cobre apenas **Internal Prefix Stability** (`L0+L1`). [benchmark.ts](../../../src/application/benchmark.ts) (`L323-L324`) mantém corretamente `cache_read: 'UNKNOWN'` e `cache_write: 'UNKNOWN'`, mas faltam a separação formal dos 3 níveis (`Internal`, `Materialized`, `Provider Cache Effectiveness`), fingerprint do payload materializado e fixtures de drift (instruções dinâmicas, schemas de tools, reordenação, mudança de modelo). |
| **GAP-05** CLI Distribution & Runtime Fixtures | `P2` | **Confirmado** | [package.json](../../../package.json) (`L12-L16`) empacota apenas `dist`, `contracts` e `manifest.yaml`, enquanto [src/cli/commands/benchmark.ts](../../../src/cli/commands/benchmark.ts) (`L91`) e [src/cli/commands/context-admit.ts](../../../src/cli/commands/context-admit.ts) (`L127-L129`) usam `tests/fixtures` como caminho padrão; [.github/workflows/ci.yml](../../../.github/workflows/ci.yml) não possui gate de `npm pack` + instalação isolada. |
| **GAP-06 & Seção 8** Adaptive Context & Materialization/Adapters | Evolução | **Lacuna estrutural confirmada** | [token-budget.ts](../../../src/domain/token-budget.ts) e [lacuna-policy.ts](../../../src/domain/lacuna-policy.ts) já operam com `lacuna_ratio` e `0.85` proporcionais, mas não existem `pressureRatio`/`layerRatio` (32k–1M) com overhead de framing sem dupla contagem, ranking determinístico de relevância com justificativa, política `FULL/SELECTIVE/SEQUENTIAL/BLOCKED` para artefatos extensos, contrato de chunking estrutural com proveniência, fronteira/simulador de `Context Materialization` nem `Capability Matrix` formal de hosts. |
| **Higiene Git (`dist/` e `node_modules/`)** | Info | **Verificado / Limpo** | `.gitignore` (`L1-L2`) já ignora `node_modules/` e `dist/`; `git ls-files dist node_modules` retornou **0 arquivos rastreados**. As pastas existem apenas localmente após `npm ci` / `npm run build` (`dist/` entra no tarball via `package.json#files`). |
| **Backlog R4 / R2 Conectado** | LOW | **Mapeado** | `BL-R4-01..15` ([SHIPPED_2026-12-23.md](../archive/R4-CONTINUITY-TELEMETRY/SHIPPED_2026-12-23.md)) e `BL-R2-06, 11..15` conectam diretamente com `R4.1` (`BL-R4-01` replay de pressão, `BL-R4-02` lockKey unificado, `BL-R4-12` persistência de `available_b`) e com `R3` (saldo residual). |

**Technical Context Observed (for Define):**

| Aspect | Observation | Implication |
| :--- | :--- | :--- |
| Likely Location | `src/domain/`, `src/ports/`, `src/adapters/`, `src/application/`, `src/cli/`, `contracts/`, `assets/benchmarks/`, `tests/`, `design/` | Evolução aditiva mantendo arquitetura hexagonal estrita (zero `../adapters/` ou `node:sqlite` em `src/application/`). |
| Relevant KB Domains | `genai`, `testing`, `data-quality`, `security` (apoio parcial) + **Context7 MCP** e ADRs locais em `design/` | Sem KB nativa de TS/Node 24/SQLite/`web-tree-sitter`; validar APIs reais via Context7 MCP durante o `/design` de `R4.1` e `R3`. |
| Runtime & Determinism | Node.js `>= 24.0.0`, `node:sqlite` (SQLite `3.53.3` + FTS5), `D3` puro, SLA interativo `< 500ms` (Windows 11) | Novas libs de calibração (`js-tiktoken`/`gpt-tokenizer`) ficam em `devDependencies`; `web-tree-sitter` no `R3` é carregado *on-demand* (zero `node-gyp`). |

---

## Discovery Questions & Answers

| # | Question | Answer | Impact |
| :--- | :--- | :--- | :--- |
| 1 | **[Corte de Escopo GAP-06 & Seção 8]** Qual profundidade de implementação adotar na `R4.1` vs. `R3`/`R5`? | **Opção A:** Core Hardening (`GAP-01..05`) + políticas determinísticas verificáveis de `GAP-06` + materializador/adapter simulado na `R4.1`; indexação/AST no `R3`; adapters reais e telemetria de provider no `R5`. | Mantém `R4.1` verificável em `D3` puro e prepara fronteiras limpas para `R3` e `R5`. |
| 2 | **[Evolução de Contratos `contracts/`]** Como evoluir os schemas JSON Schema `2020-12`? | **Opção A:** Preservar os `9` schemas `v1` congelados 100% intactos + criar contratos versionados aditivos/opt-in. | Zero quebra de compatibilidade para consumidores R0–R4; novas razões em `omissions[].reason` já são aceitas em `v1`. |
| 3 | **[Sinergia com `R3`]** Como estruturar a inclusão do `R3` solicitada pelo usuário? | **Opção A:** Plano unificado com **2 entregas SDD encadeadas** (`R4.1` → `R3` imediatamente na sequência), congelando ports/contratos de `R3` já na `R4.1` sem retrabalho. | Combina a sinergia de freshness/relevância/chunking com isolamento de risco (hardening P0 antes de `web-tree-sitter`/MCP). |
| 4 | **[Distribuição npm `GAP-05`]** Como `context admit` e `benchmark run` devem se comportar em instalação limpa? | **Opção A:** Separação estrita entre runtime, `assets/benchmarks/` empacotado em `package.json#files` para `benchmark run`, e `tests/fixtures` apenas em testes; `context admit` sem fallback silencioso para `tests/fixtures`; gate de `npm pack` + instalação isolada no CI. | Elimina dependência oculta de `tests/fixtures` fora do repositório e valida a CLI distribuída de ponta a ponta. |
| 5 | **[Amostras & Ground Truth]** Há amostras reais disponíveis para calibração e testes? | **Opção A:** Sintetizar corpus determinístico reproduzível no repositório + calibrar offline contra tokenizadores de referência (`js-tiktoken`/`gpt-tokenizer`) exclusivamente em `devDependencies`, mantendo `UNKNOWN` para contagens online indisponíveis. | Zero novas deps de runtime `D3`, zero rede obrigatória e evidência experimental auditável para `ADR-003`. |
| 6 | **[Motor Técnico do `R3`]** Qual stack adotar para `Tree-sitter`, `ripgrep`, frescor Git e MCP read-only no `R3`? | **Opção A:** `web-tree-sitter` (WASM *lazy-loaded*, zero `node-gyp` no Windows 11) cobrindo inicialmente **TS/JS, Python, SQL e Rust** (+ chunker estrutural puro para Markdown/JSON/YAML/logs), `rg` se presente no `PATH` com fallback determinístico em Node puro, frescor Git integrado a `reconciliation.ts` e MCP read-only *opt-in* via `stdio` sem daemon residente. | Preserva portabilidade Windows 11/Linux, `cold start < 500ms`, tamanho enxuto de tarball e independência do controlador AIMD. |

**Minimum Questions:** 3 (6 perguntas respondidas e confirmadas).

---

## Sample Data & Corpus Inventory

> Amostras sintéticas determinísticas a criar/consolidar em `R4.1` e `R3` (zero dependência de rede ou segredos reais).

| Type | Location | Scope | Notes |
| :--- | :--- | :---: | :--- |
| Corpus de calibração `TokenCounter` (`GAP-03`) | `tests/fixtures/token-corpus/` (a criar na `R4.1`) | `R4.1` | Python, TypeScript, Rust, SQL; PT/EN; Markdown, JSON, YAML, XML; git diffs; stack traces; logs de compilação e Spark; identificadores extensos; números/especiais; Unicode, CJK e emojis; mensagens estruturadas e schemas de ferramentas. |
| Ground truth de tokenização (`GAP-03`) | `devDependencies` (`js-tiktoken` / `gpt-tokenizer`) | `R4.1` | Referências `o200k_base` / `cl100k_base` exclusivamente em testes/scripts de calibração; métricas de API remota marcadas como `UNKNOWN` quando indisponíveis. |
| Fixtures de estabilidade de payload (`GAP-04`) | `tests/fixtures/cache-stability/` (a criar na `R4.1`) | `R4.1` | Prefixo intacto com mudança na cauda; atualização legítima de L0/L1; inserção de instruções dinâmicas; alteração de schemas de tools; reordenação de mensagens; mudança de modelo; renovação pós-invalidação; interação com compactação do host; cadeia `tool_use`/`tool_result`. |
| Fixtures de artefatos extensos (`GAP-06`) | `tests/fixtures/large-artifacts/` (a criar na `R4.1`) | `R4.1` | Documentos ocupando 10%, 50%, 100% e >100% da janela; pergunta sobre capítulo específico; auditoria integral de 300 páginas; comparação multi-documento; revisão atualizada de documento pré-processado; documento contendo prompt injection. |
| Workload runtime de benchmark (`GAP-05`) | `assets/benchmarks/` (a criar na `R4.1`, incluso em `package.json#files`) | `R4.1` | Conjunto enxuto e versionado, desacoplado de `tests/fixtures/`, permitindo `aether benchmark run --json` em instalação limpa (incluindo replay real de `session-pressure-01`). |
| Repositório multi-linguagem fixture (`R3`) | `tests/fixtures/ctx-repo/` (a criar no `R3`) | `R3` | Mini-repositório com TS/JS, Python, SQL, Rust, Markdown, JSON, YAML e logs + histórico Git sintético para testar `ctx://path#symbol`, frescor por revisão e timeout/fallback. |

**How samples will be used:**
- Provar ou refutar experimentalmente a margem conservadora de `CalibratedLexicalTokenCounter` (erro médio, MAE, percentual, P95, P99, pior sub/superestimação, latência e cold start).
- Validar os 3 níveis de estabilidade de KV Cache e demonstrar em testes de contrato a diferença entre `ContextProjection` e payload materializado.
- Exercitar estratégias `FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED` e invariantes de proveniência/cobertura documental.
- Executar benchmark comparativo (limite global vs. AIMD efetivo vs. proporcional vs. proporcional + relevância).

---

## Approaches Explored

### Approach A: Trilha Hexagonal Unificada em 2 Entregas Encadeadas (`R4.1` → `R3`) ⭐ Recommended

**Description:** Executar **`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`** primeiro (corrigindo `GAP-01..05`, implementando o núcleo adaptativo `GAP-06`, o materializador/adapter simulado, `Capability Matrix`, avaliação científica, benchmark comparativo e já publicando os ports/contratos que o `R3` consumirá) e, imediatamente após o `/ship` da `R4.1`, executar **`R3-CTX-DATA-PLANE`** plugando nos contratos prontos (`web-tree-sitter` WASM *lazy-loaded*, `ripgrep`/fallback Node, `ctx://path#symbol` com frescor Git, `aether ctx read --json`, MCP read-only *opt-in* via `stdio` e saldo do backlog `BL-R2-*`/`BL-R4-*`).

**Pros:**
- Corrige rapidamente bugs `P0`/`P1` de frescor, invalidação e AIMD sem risco de dependências WASM/externas atrasarem o hardening.
- Elimina retrabalho entre `R4.1` e `R3` (reconciliação, relevância/BM25, `CodeProvider` e `ChunkDescriptor/v1` já nascem alinhados).
- Preserva o SLA `< 500ms` no Windows 11 e permite gates `/validate >= 90` focados e profundos em cada entrega.

**Cons:**
- Exige dois ciclos SDD completos (`DEFINE → DESIGN → BUILD → VALIDATE → SHIP`), mitigado pelo reaproveitamento direto dos contratos congelados na `R4.1`.

**Why Recommended:** Alinha-se à arquitetura hexagonal comprovada em `R0–R4`, aproveita integralmente a sinergia `R4.1 + R3` e protege o determinismo `D3` e a distribuição npm.

---

### Approach B: `R4.1` Puramente Isolada (sem preparar ports/chunking do `R3`)

**Description:** Corrigir apenas `GAP-01..05` e deixar relevância, chunking estrutural e `CodeProvider` inteiramente para um futuro `R3`.

**Pros:**
- Menor escopo imediato.

**Cons:**
- Obriga a redesenhar `discover`/`compose`, relevância e proveniência ao abrir o `R3`, gerando retrabalho direto.

---

### Approach C: Round Único Monolítico (`R4.1 + R3` juntos)

**Description:** Entregar hardening `GAP-01..06`, calibração, benchmark comparativo, `web-tree-sitter`, `ripgrep`, `ctx read` e MCP read-only em um único ciclo SDD.

**Pros:**
- Um único ciclo formal `/define` → `/ship`.

**Cons:**
- Mistura correções `P0` de SQLite/CAS/AIMD com integração WASM/CLI externa/MCP, ampliando significativamente o raio de impacto e o risco de regressão/cold start no Windows 11.

---

## Selected Approach

| Attribute | Value |
| :--- | :--- |
| **Chosen** | **Approach A** — Trilha hexagonal unificada em 2 entregas encadeadas (`R4.1` → `R3`) |
| **User Confirmation** | `2026-12-23` (Q1–Q6, Checkpoints 1 e 2, confirmação técnica do `R3`) |
| **Reasoning** | Maximiza sinergia arquitetural (`reconciliation`, relevância/BM25, chunking estrutural, `CodeProvider`) sem misturar riscos de `P0` SQLite/CAS/AIMD com parsing AST/WASM/MCP no mesmo gate |

---

## Key Decisions Made

| # | Decision | Rationale | Alternative Rejected |
| :--- | :--- | :--- | :--- |
| 1 | Trilha unificada encadeada `R4.1` → `R3` | Corrige `P0`/`P1` imediatamente e zera retrabalho ao iniciar `R3` | `R4.1` isolada ou round único monolítico |
| 2 | `9` schemas `v1` em `contracts/` 100% congelados + contratos aditivos versionados | Retrocompatibilidade total com R0–R4; novas razões de omissão funcionam em `v1` | Editar `v1` *in-place* ou forçar `v2` global já na `R4.1` |
| 3 | `assets/benchmarks/` empacotado + `context admit` sem fallback silencioso para `tests/fixtures` + gate `npm pack` no CI | Corrige `GAP-05` separando runtime, benchmark e testes | Deixar `benchmark run` quebrado fora do repo ou empacotar `tests/fixtures` |
| 4 | Calibração offline de `TokenCounter` via `js-tiktoken`/`gpt-tokenizer` em `devDependencies` | Comprova ou ajusta `ADR-003` sem adicionar deps/rede ao runtime `D3` | Adicionar tokenizer BPE pesado ao runtime antes de evidência |
| 5 | `web-tree-sitter` WASM *lazy-loaded* (TS/JS, Python, SQL, Rust) + `rg` com fallback Node puro + MCP read-only *opt-in* via `stdio` no `R3` | Zero `node-gyp` no Windows 11, cold start `< 500ms`, zero daemon residente | `tree-sitter` nativo/binários empacotados ou ausência total de AST |
| 6 | Preservar `UNKNOWN` explícito para métricas de cache/custo/API indisponíveis | Honestidade operacional até integração real no `R5` | Estimar ou fabricar `cache_read`/`cache_write` |

---

## Features Removed / Deferred (YAGNI)

| Feature Suggested | Reason Removed / Deferred | Can Add Later? |
| :--- | :--- | :---: |
| Adapters reais de hosts (`GitHub Copilot`, `Claude Code`, `Codex`, `Antigravity`) e telemetria real de KV Cache/custo | Exigem integração com runtimes externos de host/provider; `R4.1` valida a fronteira via materializador/adapter simulado | Sim (**R5**) |
| Compactação semântica via LLM (`D2`) | Core permanece 100% `D3` determinístico sem dependência obrigatória de LLM ou rede | Sim (seam `CompactionStrategy` / `ADR-005`) |
| `tree-sitter` nativo (`node-gyp`) e binário `ripgrep` embutido no tarball | Alto risco de build/portabilidade no Windows 11 e aumento desnecessário do pacote npm | Sim (apenas se WASM/fallback falharem em benchmark) |
| Embeddings / banco vetorial / daemon residente | Relevância `D3` usa lexical/BM25/FTS5, entidades, dependências e validade; CLI permanece *local-first* sem daemon | Não sem ADR explícito |
| Edição *in-place* dos `9` schemas `v1` em `contracts/` | Viola imutabilidade de contratos versionados | Não |

---

## Incremental Validations

| Section | Presented | User Feedback | Adjusted? |
| :--- | :---: | :--- | :---: |
| Checkpoint 1: Abordagem A (`R4.1` → `R3`) + cortes YAGNI | ✅ | Confirmado (`"quero R4.1 + R3"`) | Sim (incorporou `R3` na mesma trilha após Q3) |
| Checkpoint 2: Arquitetura unificada em 2 entregas + invariantes + artefatos de saída | ✅ | Solicitou confirmar decisão técnica do `R3` antes de fechar | Sim (adicionada Q6 do motor técnico do `R3`) |
| Confirmação técnica `R3`: `web-tree-sitter` WASM + `rg`/Node fallback + Git freshness + MCP read-only `stdio` | ✅ | Confirmado (`"A"`) | No |

**Minimum Validations:** 2 (3 checkpoints concluídos e aprovados).

---

## Suggested Requirements for `/define`

### Problem Statement (Draft)
No HEAD `032a113` (`v0.4.0-r4`), o Aether descarta atualizações de revisões válidas e não invalida itens revogados persistidos (`GAP-01`), não aplica `cwnd_l3` na admissão `L3` nem preserva a redução pós-fold (`GAP-02`), carece de calibração empírica do `TokenCounter` (`GAP-03`), não separa formalmente estabilidade de prefixo interna vs. materializada (`GAP-04`) e depende de `tests/fixtures` no pacote distribuído (`GAP-05`); além disso, precisa evoluir para orçamento proporcional, relevância determinística, política de artefatos extensos e chunking estrutural (`GAP-06`), conectando diretamente ao Plano de Dados `CTX` (`R3`) e preparando fronteiras limpas para adapters reais (`R5`).

### Entrega 1 — `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (Hardening + Núcleo Adaptativo `D3`)

- **GAP-01 (P0):** criar `src/domain/reconciliation.ts` (admitir, deduplicar, reconciliar revisão mais recente, rejeitar obsoleta, invalidar revogada, bloquear/reconciliar conflitante, renovação explícita de prefixo em mudança material `L0`/`L1`); mutação atômica transacional SQLite em `commitAdmission` (UPDATE/DELETE/UPSERT sob CAS, consistência projeção vs. itens persistidos, invalidação por dependência e propagação de revogação Themis/Metis/Logos); consistência após checkpoint/restore e unificação de `lockKey` por `session_id` (`BL-R4-02`).
- **GAP-02 (P1):** impor `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` considerando soma de L3 existentes + novos em `compose`/`admit`; corrigir descarte de `cwnd_l3`/`ssthresh_l3` pós-fold em `micro-fold.ts`; executar replay real dos 5 turnos de `session-pressure-01.json` no benchmark (`BL-R4-01`); persistir `available_b` (`BL-R4-12`).
- **GAP-03 (P1):** construir corpus determinístico completo; medir erro médio, MAE, percentual, P95, P99, pior sub/superestimação, desvio por família/conteúdo, latência e cold start usando `js-tiktoken`/`gpt-tokenizer` em `devDependencies`; separar estimada / referência / observada; revisar `ADR-003` mantendo adapter lexical offline como default salvo evidência em contrário.
- **GAP-04 & Seção 8 (P1):** formalizar os 3 níveis (`Internal Prefix Stability`, `Materialized Prefix Stability`, `Provider Cache Effectiveness`), publicar `aether.MaterializedContext/v1` e estratégia de fingerprint materializado; construir adapter/materializador simulado em memória demonstrando projeção vs. payload final; testar todos os cenários de drift; produzir `Capability Matrix` com documentação oficial/fontes primárias (GitHub Copilot, Claude Code, Codex, Antigravity e OpenCode como referência); manter `cache_read`/`cache_write: 'UNKNOWN'`.
- **GAP-05 (P2):** criar `assets/benchmarks/` separado de `tests/fixtures/` e incluí-lo em `package.json#files`; remover fallback silencioso para `tests/fixtures` em `context admit` (exigir providers explícitos, mantendo `--fixtures-dir` como alias de compatibilidade/dev); adicionar gate de `npm pack` + instalação limpa + validação de todos os comandos públicos no CI (Linux e Windows).
- **GAP-06 (Evolução):** implementar módulos puros `D3` para orçamento proporcional (`pressureRatio`, `layerRatio` para 32k/128k/200k/1M sem dupla contagem mantendo teto físico absoluto), relevância determinística versionada (sinais configuráveis + desempate + justificativa; segurança/autorização/escopo/`L0` avaliados **antes** do ranking), política de artefatos extensos (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED` + cenários 10%/50%/100%/>100%/300 páginas/multi-doc/prompt injection), chunking estrutural leve puro com proveniência e controle de cobertura (`ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`), manutenção adaptativa integrada a relevância + pressão + AIMD, e port `CodeProvider` pronto para o `R3`.
- **Seções 9 & 10:** avaliar criticamente as 5 referências científicas (MemGPT, ACON, Context-Folding, Lost in the Middle, RFC 5681), documentação oficial (Anthropic Context Engineering / Context Editing / Token Counting, OpenAI Prompt Caching / Compaction, OpenCode V2, GitHub Copilot Hooks) e implementações (Tiktoken, ACON, DCP, RTK) quanto a problema, técnica, aplicabilidade, compatibilidade `D3`, benefícios/limitações, licença e round; evoluir o benchmark comparativo para as 12 dimensões exigidas (global vs. AIMD efetivo vs. proporcional vs. proporcional + relevância).
- **Contratos & ADRs:** preservar os `9` schemas `v1` intactos; adicionar contratos versionados aditivos (`ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`, `MaterializedContext/v1`); revisar `ADR-003` e registrar `ADR-007` e `ADR-008`.

### Entrega 2 — `R3-CTX-DATA-PLANE` (Plano de Dados `CTX` — `AE-03`)

- Plugar adapter `ctx_treesitter` atrás do port `CodeProvider` congelado na `R4.1`.
- `web-tree-sitter` (WASM *lazy-loaded*, zero `node-gyp`) para **TS/JS, Python, SQL e Rust** + chunker estrutural puro para Markdown/JSON/YAML/logs, com timeout rígido e fallback determinístico.
- `ripgrep` (`rg` no `PATH`) com timeout rígido, *path containment* e fallback determinístico em Node puro.
- Resolução de handles `ctx://path#symbol` com verificação de frescor por revisão Git integrada a `src/domain/reconciliation.ts`, mantendo índices AST estritamente fora da janela ativa `L0–L3`.
- Comando público `aether ctx read <uri> --json` e interface MCP read-only *opt-in* sobre `stdio` (sem daemon residente; controlador AIMD nunca depende de chamada voluntária da LLM).
- Fechamento do saldo residual de `BL-R2-06, 11..15` e `BL-R4-03..11, 13..15` + registro de `ADR-009`.

### Constraints & Invariants (Ambas as Entregas)

- Independência da CLI e arquitetura hexagonal estrita (Gate V9: zero imports de `atlas`, `themis`, `metis`, `logos`).
- Determinismo `D3`, ausência de dependência obrigatória de rede ou LLM, *local-first* sem daemon residente.
- `L0` inviolável (nunca omitido, comprimido ou substituído silenciosamente), isolamento `(workspace_id, project_id)` e contenção *untrusted*.
- SQLite WAL `STRICT` + CAS com consistência transacional e recuperabilidade das evidências.
- Retrocompatibilidade dos `9` contratos `v1` congelados em `contracts/`.
- Gates de qualidade: `npm run verify` + gate `npm pack` + `/validate >= 90` (`PASS`) em cada entrega.

### Out of Scope (Confirmed)

- Implementação dos adapters reais de hosts e medição real de KV Cache/custo de inferência (**R5**).
- Compactação semântica via LLM (`D2`), embeddings/banco vetorial e daemon residente.
- Quebra de compatibilidade dos `9` schemas `v1` congelados.

---

## Session Summary

| Metric | Value |
| :--- | :--- |
| Findings Verified on HEAD (`032a113`) | `GAP-01..06` + Seção 8 confirmados; `dist/`/`node_modules/` confirmados ignorados |
| Questions Asked | 6 (incluindo pivot `R3` e stack WASM do `R3`) |
| Approaches Explored | 3 (A, B, C) |
| Features Removed / Deferred (YAGNI) | 5 |
| Validations Completed | 3 |
| Target Track | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` → `R3-CTX-DATA-PLANE` |

---

## Next Step

**Ready for:** `/define .agents/sdd/features/BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md` (abrir Fase 1 da **Entrega 1: `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`**, rastreada em [design/ROUND_CONTROL.md](../../../design/ROUND_CONTROL.md)).
