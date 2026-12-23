# DEFINE: R4.1 Core Hardening & Adaptive Context (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`)

> Corrigir empiricamente os defeitos `GAP-01..05` confirmados no HEAD `032a113` (`v0.4.0-r4`), entregar o núcleo adaptativo determinístico `D3` de `GAP-06`, formalizar a estabilidade de prefixo materializado e a `Capability Matrix` de hosts (Seção 8), consolidar a avaliação científica (Seção 9) e o benchmark comparativo de 12 dimensões (Seção 10), e congelar os ports/contratos aditivos que alimentarão o `R3-CTX-DATA-PLANE`.

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` |
| **Date** | `2026-12-23` |
| **Author** | `define-agent` |
| **Baseline Commit / Tag** | `032a113` (`v0.4.0-r4`) |
| **Origin Brainstorm** | [BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md](BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md) |
| **Target Track** | `R4.1` (Entrega 1) → `R3-CTX-DATA-PLANE` (Entrega 2) → `R5-HARNESS-ADAPTERS` |
| **Status** | `✅ Shipped` |
| **Clarity Score** | `15/15` |

---

## Problem Statement

No HEAD `032a113` (`v0.4.0-r4`), o Aether apresenta cinco defeitos empíricos comprovados em código e uma lacuna arquitetural de evolução antes de integrar o plano de dados `CTX` (`R3`) e hosts reais (`R5`): (1) `compose.ts`, `discover.ts` e `sqlite-store.ts` descartam revisões mais recentes válidas e não invalidam itens revogados previamente persistidos, além de `restore.ts` usar chave de mutex inconsistente (`GAP-01`, `P0`); (2) `admit.ts` e `compose.ts` não aplicam `cwnd_l3` na admissão `L3`, `micro-fold.ts` descarta `cwnd_l3`/`ssthresh_l3` reduzidos após o fold e `benchmark.ts` não executa replay dos 5 turnos de `session-pressure-01.json` (`GAP-02`, `P1`); (3) `CalibratedLexicalTokenCounter` não possui calibração empírica multi-domínio nem evidência de erro/P95/P99 sustentando a margem declarada no `ADR-003` (`GAP-03`, `P1`); (4) `prefix-stability.ts` cobre apenas estabilidade interna `L0+L1` sem contrato de payload materializado, fingerprint pós-materialização, cenários de drift nem `Capability Matrix` oficial de hosts (`GAP-04` + Seção 8, `P1`); (5) o pacote npm omite `assets/benchmarks/`, acoplando `benchmark run` e `context admit` a `tests/fixtures/` sem gate de instalação limpa (`GAP-05`, `P2`); e (6) faltam orçamento proporcional (`32k–1M`), relevância determinística pré-filtrada por segurança/`L0`, política de artefatos extensos (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`), chunking estrutural com proveniência/cobertura e port `CodeProvider` congelado para o `R3` (`GAP-06`). Sem corrigir esses pontos na `R4.1`, agentes e consumidores operam com contexto potencialmente obsoleto/revogado, janela `L3` acima de `cwnd_l3`, CLI quebrada fora do repositório e retrabalho garantido ao iniciar o `R3`.

---

## Target Users

| User | Role | Pain Point |
|------|------|------------|
| **Operador / Engenheiro Olimpo** | Executa `aether` localmente (Windows 11 / Linux) em sessões de coding agent | Sofre com itens revogados/obsoletos persistindo no SQLite, `cwnd_l3` ignorado em picos `L3` e `aether benchmark run` falhando após `npm pack`/instalação limpa. |
| **Agente Orquestrador / Harness (`R5`)** | Consome `aether context admit`, `window maintain`, `session checkpoint|restore` e futuros adapters de host | Precisa saber com exatidão quais garantias de frescor, orçamento, relevância e estabilidade de KV Cache pertencem ao Aether vs. ao host real (`Internal` vs. `Materialized` vs. `Provider Cache Effectiveness`), com `UNKNOWN` honesto. |
| **Desenvolvedor do `R3-CTX-DATA-PLANE`** | Implementa `web-tree-sitter`, `ripgrep`, `ctx://path#symbol` e MCP read-only | Necessita de `reconciliation.ts`, `ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`, relevância/BM25 e `src/ports/code-provider.ts` congelados e estáveis na `R4.1` para evitar retrabalho estrutural. |
| **Auditor / Revisor Técnico (`CouncilCrew`)** | Valida determinismo `D3`, contratos `R05` e evidências experimentais | Precisa de corpus de calibração reproduzível (`TokenCounter`), fixtures de drift de KV Cache, benchmark comparativo multidimensional e triagem explícita de backlog (`BL-R4-*` e `BL-R2-*`). |

---

## Goals

| Priority | Goal |
|----------|------|
| **MUST** | **G1 — `GAP-01` (`P0`): Frescor, Reconciliação e Invalidação Transacional** — Criar máquina de estados pura `src/domain/reconciliation.ts` cobrindo todos os 7 estados obrigatórios, mutação transacional atômica em SQLite CAS (`INSERT`/`UPDATE`/`DELETE`/marcação de invalidação mantendo projeção e `context_items` consistentes), propagação de revogação Themis/Metis/Logos e invalidação por dependência, preservação inviolável de `L0` (nunca substituição silenciosa), consistência após `checkpoint`/`restore` e unificação de `lockKey` por `session_id` em `restore.ts` (`BL-R4-02`). |
| **MUST** | **G2 — `GAP-02` (`P1`): Imposição Real de `TCP/AIMD` e Replay de Pressão** — Impor `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` contabilizando L3 existentes + novos em `compose`/`admit`, corrigir o descarte pós-fold de `cwnd_l3`/`ssthresh_l3` em `micro-fold.ts`, validar AI/MD/histerese/persistência/convergência/anti-oscilação/pressão prolongada, executar replay real dos 5 turnos de `tests/fixtures/sessions/session-pressure-01.json` no benchmark (`BL-R4-01`) e persistir `available_b` (`BL-R4-12`). |
| **MUST** | **G3 — `GAP-03` (`P1`): Calibração Empírica do `TokenCounter`** — Construir corpus reproduzível multi-domínio (`tests/fixtures/token-corpus/`), medir todas as 9 métricas obrigatórias contra tokenizadores de referência offline (`js-tiktoken`/`gpt-tokenizer` exclusivamente em `devDependencies`), separar claramente estimada vs. referência vs. observada (`UNKNOWN`), avaliar margem de segurança e revisar `ADR-003` mantendo `CalibratedLexicalTokenCounter` como default `D3` salvo evidência empírica em contrário. |
| **MUST** | **G4 — `GAP-04` + Seção 8 (`P1`): Estabilidade de KV Cache Materializada & `Capability Matrix`** — Formalizar os 3 níveis (`Internal Prefix Stability`, `Materialized Prefix Stability`, `Provider Cache Effectiveness`), publicar contrato aditivo `aether.MaterializedContext/v1` e fingerprint pós-materialização, implementar materializador/adapter simulado em memória, testar os 9 cenários de drift/contrato, publicar `Capability Matrix` com fontes primárias oficiais (GitHub Copilot, Claude Code, Codex, Antigravity e OpenCode como referência) e manter `cache_read`/`cache_write` como literal `"UNKNOWN"`. |
| **MUST** | **G5 — `GAP-05` (`P2`): Distribuição npm & Gate de Instalação Limpa** — Criar `assets/benchmarks/` separado de `tests/fixtures/` e incluí-lo em `package.json#files`, remover fallback silencioso para `tests/fixtures` em `context admit` (exigir `--providers-dir`/`--candidates`, preservando `--fixtures-dir` como alias de compatibilidade/dev) e adicionar gate `npm pack` + instalação isolada executando todos os comandos públicos no CI (Linux e Windows). |
| **MUST** | **G6 — `GAP-06` (Evolução `D3`): Núcleo Adaptativo de Contexto** — Implementar orçamento proporcional (`pressureRatio`, `layerRatio`, `32k–1M`, sem dupla contagem e mantendo teto físico absoluto), relevância determinística configurável/versionada com justificativa e desempate pré-filtrada por segurança/`L0`, política de artefatos extensos (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`, 9 cenários), chunking estrutural leve com proveniência/cobertura (`aether.ChunkDescriptor/v1`, `aether.ArtifactAdmissionPlan/v1`), manutenção adaptativa integrada a relevância + pressão + AIMD e congelar `src/ports/code-provider.ts` para o `R3`. |
| **MUST** | **G7 — Seções 9 & 10: Avaliação Científica & Benchmark Comparativo 12 Dimensões** — Registrar avaliação crítica estruturada das 5 referências científicas, 7 documentações oficiais e 4 implementações de referência, e evoluir o benchmark comparativo para cobrir as 12 dimensões obrigatórias comparando `limite global` vs. `AIMD efetivo` vs. `proporcional` vs. `proporcional + relevância` com separação estrita entre métricas estimadas, simuladas e observadas. |
| **SHOULD** | **G8 — Governança de Contratos & ADRs** — Preservar os `9` schemas `v1` congelados em `contracts/` 100% intactos; publicar contratos aditivos Draft `2020-12` (`additionalProperties: false`); revisar `ADR-003` e publicar `ADR-007` e `ADR-008`. |
| **COULD** | **G9 — Preparação de Higiene para `R3`** — Fechar itens cirúrgicos de baixo risco conectados diretamente ao `R4.1` (`BL-R4-01`, `BL-R4-02`, `BL-R4-12` obrigatórios + `BL-R4-15` se trivial durante alteração de `cli/commands/benchmark.ts`), mantendo saldo residual explicitamente enfileirado para `R3`/`R5`. |

---

## Detailed Requirements

### 1. `GAP-01` (`P0`) — Context Freshness, Reconciliation & Transactional Invalidation

**Defeito comprovado no HEAD `032a113`:**
- [src/application/compose.ts](../../../src/application/compose.ts) (`L104-L121`) descarta qualquer candidato com `seenRefs.has(draft.ref)` sem inspecionar `source_revision` ou `digest`.
- [src/application/discover.ts](../../../src/application/discover.ts) (`L81-L88`) emite omissão `revoked_contribution` para `artifact.validity === 'revoked'`, mas não invalida itens previamente persistidos em SQLite.
- [src/adapters/sqlite/sqlite-store.ts](../../../src/adapters/sqlite/sqlite-store.ts) (`L448-L484`, `commitAdmission`) executa somente `INSERT` de `newItems` — itens omitidos, substituídos ou invalidados permanecem ativos em `context_items` sob o índice único `ux_context_items_session_ref`.
- [src/application/restore.ts](../../../src/application/restore.ts) deriva `lockKey` de `checkpointId` quando informado em vez de `cp.session_id` (`BL-R4-02`), permitindo corrida lógica entre `restore` e `admit`/`checkpoint` na mesma sessão.

**Cenário obrigatório de reprodução e regressão (`handoff:TASK-001`):**
1. Turno 1: `handoff:TASK-001` (`v1`, `Full Load`) é admitido e persistido em `context_items` + `projections` (`rev=1`).
2. Turno 2: CDC sinaliza `handoff:TASK-001` (`v2`, novo `source_revision` e/ou `digest`) → `aether context admit` reconcilia explicitamente (nunca descarta silenciosamente por `seenRefs`).
3. Turno 3: candidato com mesmo `ref` e `source_revision`, porém `digest` divergente → classificado como **conflito** (bloqueio ou reconciliação explícita; nunca overwrite silencioso).
4. Turno 4: revogação de `handoff:TASK-001` (ou contribuição Themis/Metis/Logos) com cache quente → item persistido é removido/marcado inválido atomicamente na transação CAS e não reaparece em projeções subsequentes nem em `restore`.

**Estados obrigatórios de `src/domain/reconciliation.ts` (função pura `D3`):**

| # | Estado / Condição | Ação Determinística | Efeito no Estado Persistido (`context_items`) | Efeito no Prefixo `L0+L1` |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Item novo (`ref` ausente) | **`admit`** | `INSERT` sob `admitted_revision = nextRevision` | Se `L0`/`L1`, anexa ao final (append-only) se couber; se `L0` estourar, `exit 3`. |
| 2 | Mesma identidade + `source_revision` + `digest` | **`deduplicate`** | Sem mutação (mantém item e `position`) | Prefixo intacto (`cache_prefix_intact: true`). |
| 3 | Revisão válida mais recente (`source_revision` maior e `validity !== 'revoked'`) | **`reconcile_newer_revision`** | Atualiza atomicamente (ou substitui registro sob CAS) e propaga invalidação para dependentes | Em `L2`/`L3`: prefixo intacto. Em `L0`/`L1`: aciona regra #7 (renovação explícita). |
| 4 | Revisão obsoleta (`source_revision` menor que a persistida) | **`reject_obsolete`** | Sem mutação no item vigente; emite omissão `obsolete_revision` | Prefixo intacto. |
| 5 | Item revogado (`validity === 'revoked'`) | **`invalidate_revoked`** | Remove/marca inválido atomicamente em `context_items` + propaga revogação a itens dependentes (Themis/Metis/Logos) + emite omissão `revoked_contribution` | Se `L0` obrigatório for revogado, retorna `BLOCKED_REQUIRED_CONTEXT` (`exit 3`); nunca substitui silenciosamente. |
| 6 | Revisão conflitante (mesma `source_revision` com `digest` distinto, ou empate não ordenável) | **`block_or_reconcile_conflict`** | Bloqueia admissão silenciosa; emite omissão `revision_conflict` (ou bloqueia `exit 3` se `L0`/`required_ref`) | Prefixo anterior preservado até resolução explícita. |
| 7 | Mudança material em `L0`/`L1` (revisão mais recente válida ou invalidação de `L0`/`L1`) | **`renew_prefix_material_change`** | Persiste nova revisão + novo `prefix_digest`, registra motivo explícito de renovação (`prefix_renewal_reason`) em estado interno (`window_states`/`omissions[]` com `reason: 'prefix_renewed_material_change'`, sem alterar o schema congelado `aether.ContextProjection/v1`) | `cache_prefix_intact: false` explícito e auditável (nunca mascarado como `true`, nunca substituição silenciosa de `L0`). |

**Invariantes transacionais e de integridade (`SQLite CAS`):**
- **Projeção === Estado Persistido:** ao final de `commitAdmission`, o conjunto de itens ativos em `context_items` para `session_id` DEVE coincidir exatamente com `projection.admitted_items` (zero itens fantasma omitidos/revogados/substituídos sob `ux_context_items_session_ref`).
- **Atomicidade `BEGIN IMMEDIATE`:** todas as mutações (`INSERT`, `UPDATE`, `DELETE`/invalidação por dependência, `projections`, `window_states`) ocorrem na mesma transação CAS condicionada a `expected_revision`; qualquer falha reverte tudo (`ROLLBACK`).
- **Propagação de Dependências & Revogação Externa:** cada item aceita metadados de dependência declarada (`depends_on_refs` / origem Themis, Metis ou Logos). Quando um item-raiz é revogado ou invalidado, todos os itens dependentes ativos na sessão são invalidados transitivamente na mesma transação (com omissão `dependency_invalidated` e `restore_uri` auditável).
- **Imutabilidade Semântica de Requisitos Selados (`L0`):** requisitos `L0` selados permanecem byte-e-ordem imutáveis enquanto sua `source_revision` permanecer válida (`current`) e com mesmo `digest`; qualquer alteração material exige transição explícita #3/#5/#7 — nunca substituição silenciosa nem compressão.
- **Consistência `checkpoint`/`restore`:** um checkpoint salvo antes de revogação/invalidação/reconciliação DEVE falhar explicitamente em `restore` (`exit 3`, `BLOCKED_REQUIRED_CONTEXT`) com cache quente quando `context_items_digest`, `prefix_digest`, `revision` ou `TaskAuthorization/v3` divergirem.
- **Unificação de Mutex (`BL-R4-02`):** `restore.ts` resolve `cp.session_id` (via lookup read-only ou lookup prévio por `checkpoint_id`) e adquire o mutex usando **exclusivamente `session_id`**, eliminando corrida lógica com `admit` e `checkpoint`.
- **Compatibilidade `v1`:** todas as novas razões (`obsolete_revision`, `revision_conflict`, `dependency_invalidated`, `prefix_renewed_material_change`) são emitidas como strings em `omissions[].reason`, já aceitas pelo schema congelado `aether.ContextProjection/v1`.

---

### 2. `GAP-02` (`P1`) — TCP/AIMD Enforcement & Replay de Pressão

**Defeitos comprovados no HEAD `032a113`:**
- [src/application/admit.ts](../../../src/application/admit.ts) (`L206-L219`) lê `storedWindow`, mas **não repassa `cwnd_l3`** para `composeProjection`.
- [src/application/compose.ts](../../../src/application/compose.ts) (`L233-L250`) limita `L3` apenas por `limits.soft_ceiling`, ignorando `cwnd_l3`.
- **Causa-raiz extra** em [src/application/micro-fold.ts](../../../src/application/micro-fold.ts) (`L266-L310`): após o fold reduzir `total <= soft_ceiling`, `finalStep` é recalculado com os tokens pós-fold, cai em `hold` e **descarta `cwnd_l3`/`ssthresh_l3` reduzidos em `initialStep`**.
- [src/application/benchmark.ts](../../../src/application/benchmark.ts) (`L154`) apenas faz `readJsonFixture` de `session-pressure-01.json` sem executar o replay real dos 5 turnos (`BL-R4-01`).
- `window_states` / `checkpoints` não persistem `available_b` (`BL-R4-12`).

**Cenário obrigatório de reprodução e regressão:**
- `soft_ceiling = 100_000`, `fixedTokens (L0 + L1 + L2) = 50_000`, demanda total `L3 = 40_000`, `cwnd_l3 = 15_000`.
- **Comportamento obrigatório:**
  ```text
  effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))
  // = Math.min(15_000, Math.max(0, 100_000 - 50_000)) = 15_000 tokens
  ```
- O orçamento efetivo de `L3` considera **soma de itens `L3` existentes + novos**. Logo, no cenário acima, no máximo `15_000` tokens de `L3` permanecem admitidos (o excedente de `25_000` tokens gera omissão explícita `cwnd_l3_exceeded` com `restore_uri`, nunca sendo admitido silenciosamente).

**Regras completas do controlador `TCP/AIMD`:**
- **Additive Increase (AI):** sob `FLOW_NORMAL` com margem de lacuna estável e após `minStableTurns` turnos sem pressão, incrementa `cwnd_l3` de forma aditiva limitada a `softCeiling - fixedTokens`.
- **Multiplicative Decrease (MD):** sob `MICRO_PRESSURE` ou acionamento de fold, reduz `ssthresh_l3` e `cwnd_l3` multiplicativamente (`cwnd_l3` nunca `< floor` mínimo configurado) e **preserva** os valores reduzidos pós-fold em `micro-fold.ts` (sem sobrescrever por `hold`).
- **Histerese & Persistência por Turno:** `stable_turns_under_exit`, `cwnd_l3`, `ssthresh_l3`, `window_state`, `compaction_reason` e **`available_b`** (`BL-R4-12`) persistem entre invocações em `window_states` (e `available_b` também em `checkpoints` quando aplicável) via transação SQLite CAS.
- **Convergência & Anti-Oscilação:** sob carga repetitiva próxima de `soft_ceiling`, a janela converge para valor estável sem alternar `FLOW_NORMAL ↔ MICRO_PRESSURE` a cada turno (validado por *property-based testing* `fast-check`).
- **Interação `context admit` vs. `window maintain`:** `context admit` impõe `effectiveL3Budget` na entrada (nunca excedendo `cwnd_l3`); `window maintain` realiza `micro_fold` exclusivo em `L3`, persiste a redução multiplicativa de `cwnd_l3`/`ssthresh_l3` e atualiza `window_states`.
- **Interação com `COMPACTION` & Pressão Prolongada:** quando `L0 + L1 >= 85%` de `available_b` ou `L3` esgota em `safe_boundary` sob pressão prolongada, escala para `COMPACTION` (`D3` `checkpoint + renew`) sem tocar em `L0` e sem reabrir `cwnd_l3` indevidamente.
- **Replay de `session-pressure-01.json` (`BL-R4-01`):** `runBenchmark` executa os **5 turnos** (`session.start` → `pre.prompt` → `post.tool` `pytest` → `post.tool` `tsc` → `pre.model`) via `admitContext` e `windowMaintain`, reportando `window_state`, `cwnd_l3`, `ssthresh_l3`, `cache_prefix_intact` e `micro_fold` reais no relatório.

---

### 3. `GAP-03` (`P1`) — Empirically Calibrated `TokenCounter`

**Defeito comprovado no HEAD `032a113`:**
- [src/adapters/token-counter/calibrated-lexical.ts](../../../src/adapters/token-counter/calibrated-lexical.ts) (`L1-L50`) aplica multiplicadores fixos (`1.05–1.15`) e `ITEM_FRAMING_TOKENS = 4` sem corpus experimental nem validação estatística contra tokenizadores de referência, enfraquecendo a afirmação de margem conservadora `~5–12%` do [ADR-003](../../../design/ADR-003-deterministic-token-counter.md).

**Corpus reproduzível obrigatório (`tests/fixtures/token-corpus/`):**
Deve conter amostras determinísticas versionadas (gerador reproduzível sem rede ou segredos reais) cobrindo **todos os 18 domínios/tipos**:
1. Python
2. TypeScript
3. Rust
4. SQL
5. Português (com acentuação UTF-8)
6. Inglês
7. Markdown
8. JSON (denso e formatado)
9. YAML
10. XML
11. Git diffs
12. Stack traces (`node`/`python`/`tsc`)
13. Logs de compilação / build
14. Logs Spark / distribuídos
15. Identificadores extensos (`camelCase`, `snake_case`, UUIDs, hashes SHA-256, URIs)
16. Números e caracteres especiais / operadores
17. Unicode, CJK (chinês/japonês/coreano) e emojis (surrogate pairs UTF-16)
18. Mensagens estruturadas (roles/content) e schemas JSON de ferramentas (`tools[]`)

**Tokenizadores de referência (estritamente offline em `devDependencies`):**
- `js-tiktoken` e/ou `gpt-tokenizer` (vocabulários `o200k_base` e `cl100k_base`) instalados **apenas em `devDependencies`**, jamais importados pelo bundle runtime `dist/` (preserva zero deps extras e cold start `< 500ms` no Windows 11).

**Todas as 9 métricas obrigatórias do relatório de calibração:**
1. Erro médio (`mean_error = mean(estimated - reference)`)
2. Erro absoluto médio (`MAE = mean(|estimated - reference|)`)
3. Erro percentual médio / absoluto (`MAPE` e viés `%` por amostra)
4. Percentil 95 do erro absoluto / subestimação (`P95`)
5. Percentil 99 do erro absoluto / subestimação (`P99`)
6. Pior subestimação (`min(estimated - reference)` e `%`, identificando amostra e domínio)
7. Pior superestimação (`max(estimated - reference)` e `%`, identificando amostra e domínio)
8. Quebra (breakdown) por **família de modelo** (`claude-*`, `gpt-4o/4.1/5/o*`, `gpt-4/3.5`, `gemini-*`, `default`) e por **tipo de conteúdo** (18 domínios)
9. **Latência por chamada** (mediana/P95 em ms para payload `100 KB`) e **cold start** CLI comparativo (lexical vs. referência BPE)

**Classificação honesta de origem das métricas:**
- **`estimated`**: saída do `CalibratedLexicalTokenCounter` (runtime `D3` offline).
- **`reference`**: saída offline de `js-tiktoken` / `gpt-tokenizer` (`o200k_base` / `cl100k_base`) em `devDependencies`.
- **`observed`**: contagem oficial retornada por API remota de provider — **explicitamente `"UNKNOWN"`** na `R4.1` (zero chamadas de rede obrigatórias em `D3`).

**Critério de decisão sobre o default e revisão do `ADR-003`:**
- Avaliar explicitamente a **reserva de segurança** (se `lacuna_ratio` + multiplicador cobrem `P95`/`P99`/pior subestimação em todos os 18 domínios).
- **Manter `CalibratedLexicalTokenCounter` como adapter padrão `D3`**, ajustando multiplicadores/heurística apenas se o corpus revelar subestimação material (ou documentar justificativa empírica caso seja mantido ou substituído).
- Revisar [design/ADR-003-deterministic-token-counter.md](../../../design/ADR-003-deterministic-token-counter.md) anexando tabela experimental reproduzível, comando de reexecução e status atualizado (`Accepted (Calibrated R4.1)`).

---

### 4. `GAP-04` (`P1`) & Seção 8 — KV Cache Stability, Context Materialization & Lifecycle Adapters

**Separação formal obrigatória dos 3 níveis de estabilidade:**

| Nível | Definição Formal | Escopo / Dono | Evidência Permitida |
| :---: | :--- | :--- | :--- |
| **1. `Internal Prefix Stability`** | Igualdade byte-a-byte da serialização canônica de `L0 + L1` em `ContextProjection` entre turnos consecutivos (`prefix_digest`). | Aether (`src/domain/prefix-stability.ts`) | Provada deterministicamente em `D3` (`boolean` + `sha256:...`). |
| **2. `Materialized Prefix Stability`** | Igualdade byte-a-byte do **prefixo efetivamente montado para envio ao LLM** (incluindo `system_instructions`, `tool_schemas`, ordenação de mensagens, framing e `model_id`), capturada por `materialized_prefix_digest` sobre o payload de `aether.MaterializedContext/v1`. | Seam `ContextMaterializer` + Adapter de Host (simulado na `R4.1`; real no `R5`) | Provada deterministicamente no materializador simulado (`boolean` + `sha256:...` + lista de `drift_causes[]`). |
| **3. `Provider Cache Effectiveness`** | Acerto/economia real de KV Cache no provedor remoto (`cache_read`, `cache_write`, TTL, custo líquido). | Provedor LLM remoto / Telemetria real (`R5`) | **Obrigatório literal `"UNKNOWN"`** na `R4.1` (proibido fabricar `0` ou estimativas como observadas). |

**Contrato aditivo `aether.MaterializedContext/v1` (`contracts/` Draft `2020-12`, `additionalProperties: false`):**
- Campos mínimos obrigatórios: `schema`, `materialization_id`, `session_id`, `request_id`, `projection_revision`, `model_id`, `system_instructions_digest`, `tool_schemas_digest`, `message_order_digest`, `internal_prefix_digest`, `materialized_prefix_digest`, `full_payload_digest`, `internal_prefix_intact` (`boolean`), `materialized_prefix_intact` (`boolean`), `drift_causes` (`string[]`), `provider_cache_effectiveness` (`{ cache_read: 'UNKNOWN', cache_write: 'UNKNOWN' }`), `messages[]` (preservando vínculo `tool_use_id` / `tool_result` e metadata de proveniência), `simulated` (`boolean`).
- **Estratégia de fingerprint materializado:** SHA-256 sobre JSON canônico ordenado por `compareCodeUnits` de `[model_id, system_instructions_digest, tool_schemas_digest, stable_prefix_messages]`, separado de `tail_messages_digest` e `full_payload_digest` para distinguir drift de prefixo de evolução normal da cauda.

**Materializador & Adapter de Host simulado em memória (`src/application/` + `src/adapters/`):**
- Demonstra explicitamente o **delta** entre `aether.ContextProjection/v1` (visão lógica do Aether) e o payload final materializado entregue ao LLM (onde instruções dinâmicas, schemas de tools ou reordenação de host quebram o KV Cache mesmo quando `Internal Prefix Stability === true`).

**Os 9 cenários obrigatórios de drift/contrato (`tests/fixtures/cache-stability/`):**
1. Prefixo inalterado com mudança apenas na cauda (`L3` / última mensagem) → `internal_prefix_intact: true`, `materialized_prefix_intact: true`.
2. Atualização legítima de `L0`/`L1` (`reconcile_newer_revision`) → ambos `false` com `drift_causes: ['l0_l1_revision_update']`.
3. Injeção de instruções dinâmicas (timestamp/UUID no `system prompt`) → `internal: true`, `materialized: false`, `drift_causes: ['dynamic_system_instructions']`.
4. Alteração/reordenação de `tool_schemas` → `internal: true`, `materialized: false`, `drift_causes: ['tool_schema_changed']`.
5. Reordenação de mensagens no prefixo pelo adapter → `internal: true`, `materialized: false`, `drift_causes: ['message_reordered']`.
6. Troca de `model_id` (`claude-*` → `gpt-*`) → `internal: true`, `materialized: false`, `drift_causes: ['model_switched']`.
7. Renovação explícita de prefixo pós-invalidação/revogação (`renew_prefix_material_change`) → novo baseline gravado e `prefix_renewal_reason` auditável.
8. Interação com compactação do host (host remove/resume mensagens do histórico antes de enviar ao modelo) → `internal: true`, `materialized: false`, `drift_causes: ['host_compaction_drift']`, acionando checagem de integridade/renovação.
9. Preservação da cadeia `tool_use` / `tool_result` → materializador e corte `L3` nunca deixam `tool_result` órfão sem seu `tool_use` correspondente (ou vice-versa sem marcador explícito).

**`Capability Matrix` oficial de hosts (fontes primárias verificadas em `2026-12-23`):**

> Legenda: **`OBS`** = Observação (read-only / audit) | **`INJ`** = Injeção (`additionalContext` / system msg) | **`TRF`** = Transformação / Reescrita / Bloqueio | **`N/D`** = Não documentado / Não suportado oficialmente | **`UNK`** = Não verificável sem runtime real (`R5`).

| Capacidade | GitHub Copilot (CLI/SDK/VS Code) | Claude Code (Hooks) | OpenAI Codex CLI (`hooks.json`) | Google Antigravity (`hooks.json`) | OpenCode V2 (Referência — diferido) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **1. `session.start`** | `OBS + INJ` (`sessionStart`, `additionalContext` até 10 MiB) | `OBS + INJ` (`SessionStart`: `startup`/`resume`/`clear`/`compact`/`fork`) | `OBS` (`SessionStart`) | `N/D` (inicia via `PreInvocation`) | `OBS + INJ` (`Plugin.define` / `setup(ctx)`) |
| **2. `pre.prompt` (`userPromptSubmit`)** | `OBS + TRF(block)` (`userPromptSubmitted`) | `OBS + INJ` (`UserPromptSubmit`) | `OBS + TRF(block)` (`UserPromptSubmit`) | `OBS + INJ` (`PreInvocation`) | `OBS + INJ/TRF` (plugin `ctx`) |
| **3. `pre.tool`** | `OBS + TRF(block/args)` (`preToolUse`) | `OBS + TRF(block exit 2)` (`PreToolUse`) | `OBS + TRF(block)` (`PreToolUse`) | `OBS + TRF(allow/deny/modified_args)` (`PreToolUse`) | `OBS + TRF` (`tool.execute.before`) |
| **4. `post.tool`** | `OBS + INJ + TRF` (`postToolUse`, `modifiedResult` + `additionalContext`) | `OBS + INJ` (`PostToolUse`) | `OBS + TRF` (`PostToolUse`, rewrite) | `OBS` (`PostToolUse`) | `OBS + TRF` (`tool.execute.after`) |
| **5. `pre.model` (payload final)** | `N/D` (controlado pelo runtime Copilot) | `N/D` (não expõe payload bruto final pré-API) | `OBS` (`PreModelRequest`) | `N/D` (somente `PreInvocation` no turno) | `OBS + TRF` (plugin server/HTTP hooks) |
| **6. `pre.compact` / compactação** | `N/D` | `OBS` (`PreCompact`, sem cancelar/reescrever resumo) | `OBS` (`PreCompact` / `PostCompact`) | `N/D` | `OBS + TRF` (plugin V2) |
| **7. Reescrita de `system prompt` / prefixo** | `N/D` (apenas `additionalContext`) | `N/D` (somente injeção adicional, não substitui base) | `N/D` | `N/D` | `TRF` (plugin server transforma agentes/mensagens) |
| **8. Inspeção / controle de `tool_schemas`** | `N/D` | `N/D` | `N/D` | `N/D` | `TRF` (registro/transformação de tools no `setup`) |
| **9. Detecção de `cache_read` / `cache_write`** | `UNK` (não exposto em hooks locais) | `UNK` (não exposto em hooks; API Messages expõe em usage) | `UNK` (API Responses/Dashboard expõe, hook local `N/D`) | `UNK` | `UNK` (depende do provider upstream) |
| **10. Interrupção / `Stop` / `Interrupt`** | `N/D` (via SDK) | `OBS` (`Stop` hook) | `OBS` (`Stop`, `Interrupt`, `SessionEnd`) | `OBS` (`PostInvocation`, `Stop`) | `OBS` (lifecycle/cleanup) |
| **11. Escopo / Matcher / Config declarativa** | `.github/hooks/*.json` + Copilot SDK | `~/.claude/settings.json` / `.claude/settings.json` (matcher) | `/etc/codex`, `~/.codex/hooks.json`, `.codex/hooks.json` | `.agents/hooks.json`, `~/.gemini/config/hooks.json` (matcher obrigatório em `PreToolUse`/`PostToolUse`) | `opencode.json(c)` + `.opencode/plugins/` |

*Fontes primárias oficiais (consultadas em `2026-12-23`):*
- **GitHub Copilot Hooks:** documentação oficial GitHub Copilot CLI/SDK & VS Code (`https://docs.github.com/en/copilot`, `code.visualstudio.com` hooks docs).
- **Claude Code Hooks:** documentação oficial Anthropic/Claude Code (`https://docs.anthropic.com` / `claude.com` hooks reference).
- **OpenAI Codex CLI Hooks:** documentação oficial OpenAI Codex (`hooks.json`, `https://developers.openai.com` / `platform.openai.com`).
- **Google Antigravity Hooks:** documentação oficial Google Antigravity (`https://antigravity.google`, `hooks.json`).
- **OpenCode V2 Plugins (referência — fora do escopo inicial `R5`):** `https://opencode.ai` (`@opencode/plugin`, `Plugin.define`).

> **Regra de honestidade operacional:** um hook marcado como `OBS` ou `N/D` **jamais** pode ser anunciado pelo Aether como controle de imposição (`TRF`) de segurança ou de KV Cache. A verificação por versão exata do host instalado pertence ao `R5`.

---

### 5. `GAP-05` (`P2`) — CLI Distribution, Runtime Assets & Clean Install Gate

**Defeito comprovado no HEAD `032a113`:**
- [package.json](../../../package.json) (`L12-L16`) inclui apenas `["dist", "contracts", "manifest.yaml"]`.
- [src/cli/commands/benchmark.ts](../../../src/cli/commands/benchmark.ts) (`L91`) aponta por padrão para `join(rootDir, 'tests', 'fixtures')`.
- [src/cli/commands/context-admit.ts](../../../src/cli/commands/context-admit.ts) (`L127-L129`) faz fallback silencioso para `join(rootDir, 'tests', 'fixtures', 'contracts', 'valid')`.
- [.github/workflows/ci.yml](../../../.github/workflows/ci.yml) não executa `npm pack` + instalação isolada.

**Requisitos obrigatórios:**
1. **Separação estrita `assets/benchmarks/` vs. `tests/fixtures/`:**
   - Criar `assets/benchmarks/` contendo apenas o workload enxuto, versionado e reproduzível exigido por `aether benchmark run` (incluindo `session-pressure-01.json`, `session-revocation-02.json`, `request-valid.json`, contratos válidos mínimos e logs de benchmark).
   - Adicionar `"assets/benchmarks"` a `package.json#files`. `tests/fixtures/` **não** entra no tarball npm.
2. **`context admit` sem fallback silencioso para `tests/fixtures/`:**
   - Introduzir `--providers-dir <path>` (preferencial) ao lado de `--candidates <file>`.
   - Manter `--fixtures-dir <path>` como alias explícito de compatibilidade/dev (nunca default oculto para `tests/fixtures/`).
   - Se nenhum provider explícito (`--providers-dir`, `--fixtures-dir` ou `--candidates`) for fornecido, `context admit` deve falhar explicitamente com `exit 2` (`INVALID_SCHEMA_OR_ARGS`) e mensagem orientativa clara em `stderr` (nunca ler `tests/fixtures/` silenciosamente).
3. **`benchmark run` em instalação limpa:**
   - Padrão resolve para `join(rootDir, 'assets', 'benchmarks')`, funcionando fora do repositório fonte; `--fixtures-dir` continua suportado como override explícito.
4. **Gate `npm pack` + instalação isolada no CI (Linux e Windows):**
   - Gerar tarball via `npm pack`, instalar em diretório temporário completamente isolado (fora do checkout git, sem acesso a `tests/`), e executar smoke tests de **todos os 11 grupos de comandos públicos**:
     1. `aether --help` (e `--help --json`)
     2. `aether --version`
     3. `aether doctor --json` (e `--strict-compile`)
     4. `aether describe --json`
     5. `aether contracts list --json`
     6. `aether contracts validate` (usando JSON validado contra schema empacotado em `contracts/`)
     7. `aether context admit` (com `--providers-dir` explícito — e validação negativa exit `2` sem provider explícito!)
     8. `aether output filter`, `output offload`, `output restore`
     9. `aether window inspect`, `window maintain`
     10. `aether session checkpoint`, `session restore`
     11. `aether benchmark run --json` (consumindo `assets/benchmarks/` empacotado)
   - Verificar `stderr === ''` em caminhos de sucesso e zero referência a `tests/fixtures/` no bundle `dist/`.

---

### 6. `GAP-06` (Evolução `D3`) — Adaptive Context Admission & Relevance

#### 6.1 Orçamento Proporcional (`pressureRatio`, `layerRatio`)
- Módulo puro `src/domain/` calculando:
  - `availableB = Math.max(1, inputLimit - outputReserve - framingOverheadTokens)` (**sem dupla contagem** de `outputReserve` nem `ITEM_FRAMING_TOKENS`/overhead de framing — o overhead global do envelope é descontado uma única vez ou atribuído por item, nunca ambos).
  - `pressureRatio = usedTokens / availableB` (mantido em `[0, +∞)`, reportado sem truncamento para detectar overflow `> 1.0`).
  - `layerRatio = { L0, L1, L2, L3 }` cada um sobre `availableB`.
  - Perfis de janela suportados e testados: **`32k` (`32_768`), `128k` (`131_072`), `200k` (`200_000`) e `1M` (`1_000_000`)**, preservando teto físico absoluto (`availableB <= inputLimit - outputReserve - framingOverheadTokens`) e invariante `softCeiling < availableB`.
  - Integração direta com `lacuna_ratio` e `cwnd_l3` (sem substituir o teto físico absoluto).

#### 6.2 Relevância Determinística Versionada (`D3`)
- Módulo puro versionado (`scoring_version: 'relevance-d3-v1'`), **100% offline/determinístico**:
  - **Pré-filtro de segurança OBRIGATÓRIO antes do ranking:** autorização (`TaskAuthorization/v3`), escopo (`workspace_id`/`project_id`/`role`), trust (`untrusted_data` jamais em `L0`), validade (`revoked`/`obsolete`/`conflict`) e preservação inviolável de `L0` são avaliados **ANTES** de qualquer cálculo de score. Nenhum score alto pode admitir item inseguro, revogado ou fora de escopo; nenhum score baixo pode remover `L0`.
  - **Sinais configuráveis e versionados suportados:**
    1. `task_relevance` (alinhamento com objetivo/tarefa ativa)
    2. `lexical_bm25` (BM25 determinístico / FTS5 quando disponível)
    3. `entity_ref_match` (entidades, paths, símbolos, IDs de tarefa)
    4. `task_spec_dependency` (dependência declarada da `TaskSpec`)
    5. `logos_relation` (relação ontológica declarada em `OntologyProjection/v1`)
    6. `novelty` (informação ainda não presente no contexto admitido)
    7. `redundancy_penalty` (penalidade determinística por sobreposição lexical/digest com itens já admitidos)
    8. `recency` (distância em turnos desde criação/uso, determinística por `turn_index`)
    9. `revision_validity` (frescor/estado da revisão)
    10. `estimated_cost` (eficiência por token / custo estimado)
  - **Pesos iniciais (experimento, não dogma):** os pesos padrão `35 / 25 / 15 / 15 / 10` (sobre as 5 macro-famílias: `task+deps`, `lexical+entities`, `novelty-redundancy`, `recency+validity`, `cost_efficiency`) são explicitamente registrados como **ponto de partida experimental configurável**, jamais como verdade absoluta, sujeitos a calibração no benchmark da Seção 10.
  - **Desempate determinístico:** `(score desc, layerRank asc, revision desc, estimated_tokens asc, compareCodeUnits(ref), compareCodeUnits(item_id))`.
  - **Justificativa auditável:** cada item rankeado produz breakdown por sinal (`signal_scores`), `total_score`, `scoring_version`, `tie_break_key` e `decision_reason`.

#### 6.3 Política de Admissão de Artefatos Extensos (`FULL`, `SELECTIVE`, `SEQUENTIAL`, `BLOCKED`)
- **Regra de segurança inviolável:** anexo fornecido pelo usuário (`user_attachment`) **NUNCA** é promovido automaticamente para `L0`; entra como `L2`/`L3` (e `untrusted_data: true` quando origem externa/não-selada).
- **4 modos de decisão (`ArtifactAdmissionPlan/v1`):**
  - `FULL`: artefato cabe integralmente no orçamento disponível sem violar `lacuna_ratio` nem `cwnd_l3`.
  - `SELECTIVE`: tarefa requer apenas recorte/capítulo/símbolo específico; admite chunks relevantes com aviso explícito de que **recuperação seletiva != análise integral**.
  - `SEQUENTIAL`: auditoria/análise integral necessária excede janela única; gera plano particionado em batches determinísticos com estado de cobertura (`processed_chunks`, `pending_chunks`, `invalidated_chunks`).
  - `BLOCKED`: artefato obrigatório excede limite físico mesmo isolado, é inválido/revogado, ou contém contenção/violação de escopo.

**Todos os 9 cenários obrigatórios (`tests/fixtures/large-artifacts/`):**
1. Artefato ocupando **10%** da janela → `FULL`.
2. Artefato ocupando **50%** da janela → `FULL` (ou `SELECTIVE` se pressão de `L0+L1+L2` impedir margem de lacuna).
3. Artefato ocupando **100%** de `availableB` → `SELECTIVE` ou `SEQUENTIAL` (nunca esmaga `lacuna_ratio` silenciosamente; `BLOCKED` se obrigatório indivisível).
4. Artefato **> 100%** de `availableB` → `SELECTIVE` (consulta focalizada) ou `SEQUENTIAL` (auditoria integral), jamais truncamento silencioso.
5. Pergunta sobre **capítulo específico** em documento extenso → `SELECTIVE` com `coverage_scope: 'partial'` e prova explícita `full_analysis_complete: false`.
6. **Auditoria integral de 300 páginas** → `SEQUENTIAL` com múltiplos batches determinísticos e rastreio completo de cobertura (`0% → 100%` ao processar todos os batches).
7. **Comparação multi-documento** → `SELECTIVE`/`SEQUENTIAL` balanceando cotas entre documentos sem deixar um único doc monopolizar `L3`.
8. **Nova revisão de documento pré-processado** → chunks dependentes da revisão anterior são marcados `invalidated` (`stale`) via integração com `reconciliation.ts`; cobertura regride explicitamente até reprocessamento.
9. **Contenção de prompt injection** em artefato extenso → conteúdo marcado `untrusted_data: true`, impedido de promoção a `L0` e isolado no plano de admissão (instruções imperativas no documento nunca alteram política/escopo/scoring).

#### 6.4 Chunking Estrutural Leve, Proveniência & Port `CodeProvider` (`R3`-ready)
- Chunker estrutural puro `D3` (zero WASM/dependências nativas na `R4.1`) respeitando limites naturais: headings/seções Markdown, páginas, parágrafos, tabelas, funções/classes (heurística estrutural leve para código), fronteiras de blocos AST (interface preparada para `R3`), blocos de log e fronteiras de dependência.
- **Contratos aditivos Draft `2020-12` (`additionalProperties: false`):**
  - `aether.ChunkDescriptor/v1`: `chunk_id`, `artifact_id`, `artifact_ref`, `source_revision`, `content_digest`, `chunk_index`, `boundary_type` (`heading|section|page|paragraph|table|function|class|ast_node|log_block|dependency`), `heading_path`, `byte_start`, `byte_end`, `line_start`, `line_end`, `estimated_tokens`, `untrusted_data`, `status` (`processed|pending|invalidated`), `depends_on_chunks[]`, `restore_uri`.
  - `aether.ArtifactAdmissionPlan/v1`: `plan_id`, `artifact_id`, `artifact_ref`, `source_revision`, `decision` (`FULL|SELECTIVE|SEQUENTIAL|BLOCKED`), `reason`, `full_analysis_complete` (`boolean`), `coverage` (`{ total_chunks, processed_count, pending_count, invalidated_count, processed_ids[], pending_ids[], invalidated_ids[] }`), `batches[]`, `estimated_total_tokens`, `budget_snapshot`, `untrusted_data`.
- **Rastreamento de cobertura:** distingue estritamente `processed` / `pending` / `invalidated`; `full_analysis_complete === true` **somente** quando `pending_count === 0 && invalidated_count === 0 && total_chunks > 0`.
- **Port congelado `src/ports/code-provider.ts` (pronto para `R3`):** interface hexagonal pura para resolução de handles `ctx://path#symbol`, busca lexical limitada por escopo e listagem de chunks/símbolos estruturais com `timeoutMs`, `source_revision` (Git no `R3`) e *path containment*, sem acoplar `web-tree-sitter` ou `ripgrep` na `R4.1`.

#### 6.5 Manutenção Adaptativa (`D3` Puro)
- Integra **relevância determinística** + **`pressureRatio`** + **`TCP/AIMD` (`effectiveL3Budget`)** para selecionar **quais** itens `L3` dobrar (`micro_fold`) ou evictar primeiro (menor relevância/maior redundância antes de itens de alto valor, preservando `L0+L1` byte-estáveis e respeitando cadeias `tool_use`/`tool_result`).
- `COMPACTION` permanece 100% `D3` (`checkpoint + renew`). Qualquer compactação semântica via LLM (`D2`) permanece exclusivamente atrás do seam `CompactionStrategy` (`ADR-005`).

---

### 7. Seções 9 & 10 — Avaliação Científica & Benchmark Comparativo de 12 Dimensões

#### 7.1 Avaliação Crítica de Referências (Seção 9)

**5 Artigos Científicos:**

| Referência | Problema | Técnica | Aplicabilidade ao Aether | Compat. `D3` | Benefícios / Limitações | Licença / Round |
| :--- | :--- | :--- | :--- | :---: | :--- | :--- |
| **MemGPT** (Packer et al., 2023, `arXiv:2310.08560`) | Janela fixa impede memória de longo prazo | Hierarquia inspirada em SO (main context vs. archival/recall storage) controlada por chamadas de função | Separação `L0–L3` ativa vs. Blob/FTS5/CTX externo | Parcial (conceito `D3`; autogerenciamento pela LLM não é confiável como único gate) | +Reduz bloat mantendo acesso sob demanda; −Depende de disciplina voluntária da LLM | Paper acadêmico / `R1–R4.1` (conceito), `R3` (MCP opt-in) |
| **ACON** (Kang et al., 2025, `arXiv:2510.00615`, `microsoft/acon`) | Acúmulo de observações e trajetórias em agentes de longo horizonte | Otimização iterativa em linguagem natural de guidelines de compressão + destilação de compressor | Inspira diretrizes estruturadas de sumarização/evicção; **não** entra no core `D3` | Não (`D2` — requer LLM para otimizar/resumir) | +26–54% redução de pico relatada; −Exige LLM/ciclo de otimização e pode perder detalhes exatos | Repo `UNKNOWN` (verificar `LICENSE` antes de reuso) / Pós-MVP (`CompactionStrategy` `D2`) |
| **Context-Folding** (Sun et al., 2025, `arXiv:2510.11967`) | Histórico linear polui janela em tarefas multi-etapas | Branching e folding procedural de sub-trajetórias em resumos concisos | Inspira `micro_fold` de sub-tarefas/outputs `L3` para handles restauráveis | Parcial (fold determinístico `D3` para outputs; resumo semântico exige `D2`/RL) | +Escala tarefas longas reduzindo saturação; −Folding semântico lossy sem âncora SHA-256 perde evidência | Paper acadêmico / `R2`/`R4.1` (fold `D3` c/ blob SHA-256) |
| **Lost in the Middle** (Liu et al., 2023, `arXiv:2307.03172`) | Degradação de atenção quando fatos críticos ficam no meio de contextos longos | Diagnóstico empírico de viés posicional (início/fim > meio) | Justifica `L0` estável no topo, orçamento proporcional (`lacuna_ratio`) e ranking `L3` com recência/relevância nas extremidades | Sim (`D3` puro) | +Fundamenta não despejar artefatos inteiros na janela; −Não define política de controle de janela | Paper acadêmico / `R1`/`R4.1` (`GAP-06`) |
| **RFC 5681** (Allman, Paxson & Blanton, 2009 — TCP Congestion Control) | Saturação e oscilação de canal sob demanda concorrente | AIMD (`Additive Increase`, `Multiplicative Decrease`), `cwnd` e `ssthresh` | Base formal do controlador `L3` (`cwnd_l3`/`ssthresh_l3`) e `effectiveL3Budget` | Sim (`D3` puro) | +Convergência matemática e anti-oscilação sem LLM; −Requer ajuste correto de enforcement (`GAP-02`) e histerese | IETF Standard Track (pública) / `R2`/`R4.1` (`GAP-02`) |

**7 Documentações Oficiais:**

| Documentação | Problema | Técnica | Aplicabilidade | Compat. `D3` | Benefícios / Limitações | Round |
| :--- | :--- | :--- | :--- | :---: | :--- | :---: |
| **Anthropic — Context Engineering** | *Context rot* em janelas longas | Tratar contexto como orçamento finito; menor conjunto de tokens de alto sinal | Alinha `L0–L3`, relevância `GAP-06` e seleção de chunks | Sim (princípios) | +Clareza arquitetural; −Agnóstica de implementação local | `R4.1` |
| **Anthropic — Context Editing** | Tool results antigos inflam sessões longas | Limpeza dinâmica de tool results/thinking blocks preservando cache | Alinha com `micro_fold` / `eviction` `L3` preservando cadeia `tool_use`/`tool_result` | Parcial (no API é server-side; local é `D3`) | +Reduz footprint; −Específico da API Anthropic beta | `R4.1` / `R5` |
| **Anthropic — Token Counting** | Evitar overflow antes de chamar API | Endpoint `POST /v1/messages/count_tokens` | Referência de `observed` real no `R5`; indisponível offline (`UNKNOWN` na `R4.1`) | Não (exige rede) | +Contagem exata por modelo Claude; −Requer chamada online | `R5` |
| **OpenAI — Prompt Caching** | Custo/latência de prefixos repetidos | Cache automático de prefixos >= 1024 tokens (incrementos de 128), `diagnostics` | Fundamenta separação `Internal` vs. `Materialized` vs. `Provider Cache` (`GAP-04`) | Sim (regras de ordenação) | +Até 50–95% desconto em hits; −Qualquer drift de tool/system/model quebra prefixo | `R4.1` / `R5` |
| **OpenAI — Compaction API** | Sessões multi-turno excedem janela | Compactação automática (`compact_threshold`) / endpoint explícito com item criptografado | Fronteira de compatibilidade no adapter `R5` (cenário drift #8 de compactação do host) | Não (server-side LLM) | +Mantém continuidade opaca; −Opaco para validação `D3` local | `R5` |
| **OpenCode V2 Plugins/Hooks** | Extensibilidade multi-superfície (TUI/Server/GUI) | `Plugin.define`, `setup(ctx)`, `tool.execute.before/after` | Referência de arquitetura de hooks mais expressiva na `Capability Matrix` | Sim (superfície) | +Controle real de payload/tools; −Fora do escopo inicial `R5` (diferido) | Referência (`R4.1`) |
| **GitHub Copilot Hooks** | Interceptação determinística de sessões de agente | `sessionStart`, `userPromptSubmitted`, `preToolUse`, `postToolUse` (`modifiedResult`, `additionalContext`) | Base principal de piloto candidato do `R5` + `Capability Matrix` | Sim (scripts locais) | +`modifiedResult` em `postToolUse` suporta `OutputFilter`; −Não expõe payload bruto final `pre.model` nem `cache_read` | `R4.1` (Matrix) / `R5` |

**4 Implementações de Referência:**

| Implementação | Problema | Técnica | Aplicabilidade | Compat. `D3` | Benefícios / Limitações | Licença | Round |
| :--- | :--- | :--- | :--- | :---: | :--- | :---: | :---: |
| **`tiktoken` / `js-tiktoken` / `gpt-tokenizer`** | Contagem exata BPE para OpenAI | Tabelas de ranks `o200k_base` / `cl100k_base` | Ground truth **offline** em `devDependencies` para calibrar `ADR-003` (`GAP-03`) | Sim (offline) | +Referência exata OpenAI; −Cold start/tamanho se no runtime e aproximação p/ Claude/Gemini | `MIT` | `R4.1` (`devDeps`) |
| **`microsoft/acon`** | Compressão de contexto para agentes | Otimização natural-language de guidelines + destilação | Apenas referência comparativa para futuro `CompactionStrategy` `D2` | Não (`D2`) | +Evidência empírica de ganho; −Dependência de LLM e licença a confirmar | `UNKNOWN` (verificar `LICENSE` antes de reuso) | Pós-MVP (`D2`) |
| **`opencode-dynamic-context-pruning` (DCP)** | Bloat de histórico e tool outputs | Poda dinâmica em plugins OpenCode | Estudo conceitual de estratégias de poda `L3` (**proibido copiar código**) | Parcial | +Experiência prática em coding agents; −Acoplado ao OpenCode + copyleft forte | **`AGPL-3.0-or-later`** (risco de contaminação — zero cópia!) | Referência apenas |
| **`rtk` (Rust Token Killer)** | Outputs verbose de CLI consomem tokens | Regras determinísticas de compressão de stdout | Inspira adapter `RTK` (`OutputFilter` já existente no Aether) | Sim (`D3`) | +Alta redução semântica em logs CLI; −Licença mista exige atenção | Dual **`Apache-2.0`** (core CLI) / **`BUSL-1.1`** (`engine/`/`proxy/`) — zero cópia de `BUSL-1.1` | Referência (`R2`/`R4.1`) |

#### 7.2 Benchmark Comparativo de 12 Dimensões (Seção 10)
O runner `benchmark run` (estendido de forma aditiva/retrocompatível) deve comparar **4 estratégias determinísticas** sobre o mesmo workload (`assets/benchmarks/` + cenários de pressão, drift e artefatos extensos):
1. **`global_ceiling`** (baseline legado pré-`GAP-02`, sem `cwnd_l3`)
2. **`aimd_enforced`** (`GAP-02` com `effectiveL3Budget` + preservação pós-fold)
3. **`proportional_budget`** (`GAP-06.1` `pressureRatio`/`layerRatio` sem dupla contagem)
4. **`proportional_plus_relevance`** (`GAP-06.1` + `GAP-06.2` + `GAP-06.5`)

**Todas as 12 dimensões obrigatórias (com coluna de origem: `estimated` | `simulated` | `observed` | `UNKNOWN`):**
1. Tokens ativos totais (`active_tokens` — `estimated`)
2. Tokens por camada (`L0`, `L1`, `L2`, `L3` — `estimated`)
3. Lacuna livre & `pressureRatio` (`lacuna_free_tokens`, `pressure_ratio` — `estimated`)
4. Taxa de redução de output (`Snip` vs. `RTK`, `reduction_ratio` — `estimated`)
5. Taxa de restauração (`restore_count`, `restore_rate` — `observed` local)
6. Taxa de stale/invalidados bloqueados & revogação bloqueada (`revocation_blocked`, `stale_items_reconciled`, `side_effects_replayed: 0` — `observed` local)
7. Estabilidade interna de prefixo (`internal_prefix_intact` — `observed` local `D3`)
8. Estabilidade materializada de prefixo (`materialized_prefix_intact` + `drift_causes` — `simulated`)
9. Efetividade de cache do provedor (`cache_read`, `cache_write` — **literal `"UNKNOWN"`**)
10. Qualidade de seleção / relevância (recall de itens/chunks críticos esperados nos cenários — `simulated` determinístico)
11. Cobertura de artefatos extensos (`processed`/`pending`/`invalidated`, `full_analysis_complete` — `observed` local)
12. Custo operacional local (latência por estágio, P95, cold start CLI, memória `rss`/`heap`, `ntfs_retry_count`, `dedup_hit_rate` — `observed` local)

---

### 8. Triagem Explícita de Backlog (`BL-R4-01..15` e `BL-R2-06, 11..15`)

| Backlog ID | Origem | Alvo Confirmado | Decisão na `R4.1` | Justificativa |
| :--- | :--- | :---: | :---: | :--- |
| **`BL-R4-01`** | R4 Pass 2 (`SPEC-L01`) | **`R4.1`** | **ENTRA** | Replay real dos 5 turnos de `session-pressure-01.json` em `benchmark.ts` (exigido por `GAP-02`). |
| **`BL-R4-02`** | R4 Pass 2 (`SPEC-L04`) | **`R4.1`** | **ENTRA** | Unificar `lockKey` de `restore.ts` em `session_id` (exigido por `GAP-01`). |
| **`BL-R4-12`** | R4 Pass 2 (ext. `GAP-01`) | **`R4.1`** | **ENTRA** | Persistir `available_b` em `window_states`/`checkpoints` (exigido por `GAP-02`). `MetricEvent/v2` fica opt-in/pós-`R4.1` (`v1` permanece congelado). |
| **`BL-R4-15`** | R4 Pass 2 (`CODE-L-N02`) | **`R4.1`** | **ENTRA (`COULD`)** | Remover `existsSync` redundante antes de `lstatSync` ao tocar `src/cli/commands/benchmark.ts`. |
| **`BL-R4-03`** | R4 Pass 2 (`SPEC-L05`) | `R3` | DEFERIDO | `getStats()` obrigatório em `BlobStorePort` / `BenchmarkReport/v2`. |
| **`BL-R4-04`** | R4 Pass 2 (`CODE-L01`) | `R3` | DEFERIDO | Injetar loader `loadBenchmarkFixtures` para remover `node:fs`/`node:path` de `benchmark.ts`. |
| **`BL-R4-05`** | R4 Pass 2 (`CODE-L02`) | `R3` | DEFERIDO | Escrita atômica em `benchmark --output` + lockfile cooperativo Windows. |
| **`BL-R4-06`** | R4 Pass 2 (`CODE-L03`) | `R3` | DEFERIDO | Avaliar `isExactScopeEqual` (com `role`) em `window inspect|maintain`. |
| **`BL-R4-07`** | R4 Pass 2 (`CODE-L04`) | `R3` | DEFERIDO | Consolidar helpers duplicados (`installFormats`, `readFile`/flags) e cast em `restore.ts:251`. |
| **`BL-R4-08`** | R4 Pass 2 (`CODE-L05`) | `R3` | DEFERIDO | Expansão extra de `r4-mandatory-negatives.test.ts` (coberto indiretamente pelos testes `GAP-01`). |
| **`BL-R4-09`** | R4 Pass 2 (`DELIV-L01`) | `R3` | DEFERIDO | Validar symlinks em ancestrais inexistentes antes de `mkdirSync`. |
| **`BL-R4-10`** | R4 Pass 2 (`DELIV-L05`) | `R3` | DEFERIDO | Ampliar boundary regex em `redactMessage` (`client_secret=`, `db_password=`). |
| **`BL-R4-11`** | R4 Pass 2 (`DELIV-L06/07`) | `R3` | DEFERIDO | Deduplicar `verify` em CI, teto soft `benchmark run` e retenção no Runbook. |
| **`BL-R4-13`** | R4 Pass 2 (`CODE-L-N01`) | `R3` | DEFERIDO | Propagar `{ written }` em `TelemetryNdjsonSink.emit()`. |
| **`BL-R4-14`** | R4 Pass 2 (`SPEC-I02`) | `R3` | DEFERIDO | Streaming/batch em `seedSeenTelemetryEvents`. |
| **`BL-R2-06`** | R2 Pass 2 (`GAP-18`) | `R3` | DEFERIDO | `realpathSync` de diretório ancestral em `FixtureCandidatesProvider`. |
| **`BL-R2-11`** | R2 Pass 2 (`GAP-25`) | `R3` | DEFERIDO | Comando `aether output gc` + `cleanupOrphanTemps()`. |
| **`BL-R2-12`** | R2 Pass 2 (`GAP-26b`) | `R3` | DEFERIDO | Opção programática `maxBytes` em `AtomicBlobStoreOptions`. |
| **`BL-R2-13`** | R2 Pass 2 (`Code LOW-01`) | `R3` | DEFERIDO | Extrair `buildSafeFts5Query` e desacoplar `ProcessError` de `src/ports/`. |
| **`BL-R2-14`** | R2 Pass 2 (`Code LOW-02`) | `R3` | DEFERIDO | Instanciar `AtomicBlobStore` apenas no branch URI e unificar `engine`/`engines`. |
| **`BL-R2-15`** | R2 Pass 2 (`Code LOW-03`) | `R3` | DEFERIDO | Compartilhar regexes via `metadata-extractor.ts`. |

*Total triado: **`21/21` itens** (`15` `BL-R4-01..15` + `6` `BL-R2-06, 11..15`): **`4` entram na `R4.1`** (`BL-R4-01`, `BL-R4-02`, `BL-R4-12` obrigatórios + `BL-R4-15` `COULD`) e **`17` seguem enfileirados para `R3`/`R5`**.*

---

## Success Criteria

- [ ] **SC-01 (`GAP-01`):** `100%` dos `7` estados de `reconciliation.ts` cobertos por testes unitários e de integração SQLite CAS; `0` itens fantasma/revogados permanecem em `context_items` após `commitAdmission`; `restore.ts` usa `session_id` como única chave de mutex.
- [ ] **SC-02 (`GAP-02`):** No cenário `100k` soft ceiling / `50k` fixos / `40k` demanda `L3` / `15k` `cwnd_l3`, `effectiveL3Budget === 15_000` (existentes + novos); `micro-fold.ts` preserva `100%` das reduções de `cwnd_l3`/`ssthresh_l3` pós-fold; `benchmark run` executa todos os `5` turnos de `session-pressure-01.json`; `available_b` é persistido em `window_states`/`checkpoints`.
- [ ] **SC-03 (`GAP-03`):** Corpus `tests/fixtures/token-corpus/` cobre os `18/18` tipos; relatório de calibração calcula as `9/9` métricas contra `js-tiktoken`/`gpt-tokenizer` (estritamente em `devDependencies`); `dist/` tem `0` imports de tokenizadores BPE e `0` chamadas de rede; `ADR-003` revisado com tabela empírica reproduzível.
- [ ] **SC-04 (`GAP-04` + Seção 8):** `aether.MaterializedContext/v1` validado em Ajv Draft `2020-12` strict (`additionalProperties: false`); `9/9` cenários de drift passando no materializador simulado; `Capability Matrix` com `11/11` capacidades e `5` hosts documentados com fontes primárias; `cache_read === 'UNKNOWN'` e `cache_write === 'UNKNOWN'` em todas as saídas `R4.1`.
- [ ] **SC-05 (`GAP-05`):** `npm pack` gera tarball contendo `assets/benchmarks/` e **`0` arquivos de `tests/fixtures/`**; instalação isolada executa **`11/11`** grupos de comandos públicos com exit `0` e `stderr === ''` (Linux e Windows no CI); `context admit` sem provider explícito retorna exit `2`.
- [ ] **SC-06 (`GAP-06`):** Orçamento proporcional validado em `32k`, `128k`, `200k` e `1M` sem dupla contagem; scoring determinístico reprodutível em `100` execuções idênticas com pré-filtro de segurança/`L0` inviolável; `9/9` cenários de artefatos extensos (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`) passando; `full_analysis_complete === false` em toda recuperação seletiva; `src/ports/code-provider.ts` congelado sem acoplar WASM/`ripgrep`.
- [ ] **SC-07 (Seções 9 & 10):** `5` papers + `7` docs + `4` implementações avaliados com licenças explícitas (zero cópia de código `AGPL-3.0`/`BUSL-1.1`); benchmark comparativo cobre as `4` estratégias × `12` dimensões com origem de métrica rotulada.
- [ ] **SC-08 (Invariantes & Performance):** `9/9` schemas `v1` em `contracts/` byte-a-byte intactos; `0` imports `../adapters/` ou `node:sqlite` em `src/application/`/`src/domain/`; Gate V9 (`0` imports de `atlas`/`themis`/`metis`/`logos`); `0` usos de `stmt.close()`, `O_NOFOLLOW` ou `localeCompare`; cold start de comandos interativos `< 500ms` no Windows 11; `npm run verify` + gate `npm pack` `[direct/pass]` e `/validate >= 90` (`PASS`).

---

## Acceptance Tests

| ID | Scenario | Given | When | Then |
|----|----------|-------|------|------|
| **AT-4101** | `GAP-01` Reconhecimento `v1 → v2` (`handoff:TASK-001`) | Sessão com `handoff:TASK-001` `v1` (`Full Load`) persistido em SQLite (`rev=1`) | `context admit` recebe `handoff:TASK-001` `v2` (novo `source_revision`, `current`, mesmo escopo) | Reconcilia em `reconcile_newer_revision`; persiste `v2` em `context_items` (sem duplicata nem descarte silencioso); `projection.admitted_items` reflete exatamente `v2`. |
| **AT-4102** | `GAP-01` Deduplicação exata | Item `v1` com `digest D1` persistido | `context admit` recebe mesmo `ref`, `source_revision=v1`, `digest=D1` | Classifica como `deduplicate`; sem mutação de conteúdo/posição; `cache_prefix_intact: true`. |
| **AT-4103** | `GAP-01` Rejeição de revisão obsoleta | Item `v2` persistido na sessão | `context admit` recebe candidato `v1` (revisão menor) | Classifica como `reject_obsolete`; mantém `v2` ativo; emite omissão `obsolete_revision`. |
| **AT-4104** | `GAP-01` Conflito mesma revisão + digest divergente | Item `v2` com `digest D1` persistido | `context admit` recebe candidato `v2` com `digest D2 != D1` | Classifica como `block_or_reconcile_conflict`; nunca sobrescreve silenciosamente; emite `revision_conflict` (e `exit 3` se `L0`/`required_ref`). |
| **AT-4105** | `GAP-01` Revogação invalida estado persistido + dependentes | Item raiz Themis/Metis/Logos e item `L3` dependente persistidos com cache quente | Provider retorna `validity: 'revoked'` para o item raiz | Transação CAS remove/marca inválidos raiz + dependentes; `context_items` não mantém itens fantasma; omissões `revoked_contribution` e `dependency_invalidated` emitidas; se `L0`, `exit 3`. |
| **AT-4106** | `GAP-01` Renovação explícita de prefixo em mudança material `L0`/`L1` | Prefixo `L0+L1` selado (`prefix_digest P1`) | `context admit` recebe `L0` ou `L1` com nova revisão válida `v2` | Atualiza `prefix_digest` para `P2 != P1`; `cache_prefix_intact: false`; registra `prefix_renewal_reason` explícito; nunca substitui `L0` silenciosamente. |
| **AT-4107** | `GAP-01` Consistência transacional CAS & rollback + `checkpoint`/`restore` | Falha forçada no meio de `commitAdmission` ou revogação após checkpoint | Executa `commitAdmission` ou `session restore` com cache quente | Rollback preserva estado anterior íntegro (projeção === `context_items`); `restore` bloqueia (`exit 3`) após divergência de digest/revisão/revogação. |
| **AT-4108** | `GAP-01` / `BL-R4-02` Mutex unificado por `session_id` | `admit` e `restore` (por `checkpoint_id`) invocados concorrentemente para a mesma sessão | Ambos executam em paralelo sobre `SessionMutex` compartilhado | Ambos serializam pela mesma chave `cp.session_id` sem intercalação de leitura/escrita. |
| **AT-4109** | `GAP-02` Enforcement de `cwnd_l3` na admissão (`100k / 50k / 40k / 15k`) | `soft_ceiling=100_000`, `L0+L1+L2=50_000`, `cwnd_l3=15_000` (existentes + novos) | `context admit` tenta admitir `40_000` tokens de demanda `L3` | `effectiveL3Budget = 15_000`; soma de `L3` admitidos `<= 15_000`; excedente omitido com razão `cwnd_l3_exceeded` e `restore_uri`. |
| **AT-4110** | `GAP-02` Causa-raiz extra `micro-fold.ts` preserva redução pós-fold | Sessão em pressão (`total > soft_ceiling`), `initialStep` reduz `cwnd_l3` e `ssthresh_l3` | `runMicroFold` reduz `total <= soft_ceiling` | `stepResult.next_state.cwnd_l3` e `ssthresh_l3` preservam os valores reduzidos (não revertidos para o valor pré-fold por `hold`). |
| **AT-4111** | `GAP-02` Propriedades AIMD (`fast-check`): AI/MD/histerese/anti-oscilação | Sequências aleatórias de carga (`100` runs) incluindo pressão prolongada e `COMPACTION` | Executa controlador turno a turno com persistência SQLite | `cwnd_l3` respeita piso/teto, AI só ocorre após `minStableTurns`, zero oscilação turno-a-turno em carga limiar, `L0+L1` intactos em `MICRO_PRESSURE`. |
| **AT-4112** | `GAP-02` / `BL-R4-01` & `BL-R4-12` Replay 5 turnos + `available_b` persistido | Fixture `session-pressure-01.json` + SQLite real | Executa `benchmark run` e inspeciona `window_states`/`checkpoints` | Todos os `5` turnos executados via `admitContext`/`windowMaintain`; `available_b` persistido e igual ao perfil do modelo; relatório inclui transições reais. |
| **AT-4113** | `GAP-03` Corpus 18 domínios & relatório 9 métricas offline | `tests/fixtures/token-corpus/` + `js-tiktoken`/`gpt-tokenizer` em `devDependencies` | Executa suíte/script de calibração offline | Gera as `9/9` métricas por família e por domínio; `observed === 'UNKNOWN'`; `dist/` contém `0` imports de libs BPE de `devDependencies`. |
| **AT-4114** | `GAP-03` Cold start & determinismo `ADR-003` | `CalibratedLexicalTokenCounter` default | `100` execuções idênticas + medição `100 KB` | Saída idêntica bit-a-bit; execução `< 1ms` (mediana `100 KB`); `ADR-003` atualizado com tabela empírica e decisão fundamentada. |
| **AT-4115** | `GAP-04` Contrato `aether.MaterializedContext/v1` & 3 níveis | Payload materializado pelo simulador em memória | Valida contra schema Draft `2020-12` (`additionalProperties: false`) | Schema válido; campos extras rejeitados; `provider_cache_effectiveness.cache_read === 'UNKNOWN'` e `cache_write === 'UNKNOWN'`. |
| **AT-4116** | `GAP-04` Todos os 9 cenários de drift & cadeia `tool_use`/`tool_result` | Fixtures em `tests/fixtures/cache-stability/` | Executa `ContextMaterializer` simulado em cada cenário | Prefixo/cauda mantém `true/true`; drift de `system_instructions`, `tool_schemas`, reordenação, `model_id` ou compactação do host produz `internal: true, materialized: false` com `drift_causes[]` exatos; zero `tool_result` órfão. |
| **AT-4117** | `GAP-05` `npm pack` & instalação limpa (`11/11` comandos) | Pacote gerado via `npm pack`, instalado em `tmpdir` fora do repo | Executa `--help`, `--version`, `doctor`, `describe`, `contracts list`, `contracts validate`, `context admit`, `output *`, `window *`, `session *`, `benchmark run` | Tarball contém `assets/benchmarks/` e `0` arquivos de `tests/fixtures/`; todos os `11` grupos retornam exit `0` e `stderr === ''`. |
| **AT-4118** | `GAP-05` `context admit` sem fallback silencioso | Instalação limpa ou ambiente local sem `--providers-dir`/`--fixtures-dir`/`--candidates` | Executa `aether context admit req.json --json` | Falha explicitamente com `exit 2` (`INVALID_SCHEMA_OR_ARGS`) em `stderr` sem ler `tests/fixtures/`. |
| **AT-4119** | `GAP-06.1` Orçamento proporcional `32k/128k/200k/1M` sem dupla contagem | Perfis `32_768`, `131_072`, `200_000` e `1_000_000` com `outputReserve` e `framingOverhead` | Calcula `availableB`, `pressureRatio`, `layerRatio` e `softCeiling` | Zero dupla contagem de `outputReserve`/`framingOverhead`; teto físico absoluto preservado em todos os 4 tamanhos; `pressureRatio > 1.0` detecta overflow sem truncar. |
| **AT-4120** | `GAP-06.2` Relevância determinística, tie-break & pré-filtro de segurança | Candidatos incluindo item revogado com alto match lexical, item cross-scope, `untrusted_data` tentando `L0` e dois itens empatados | Executa ranking `relevance-d3-v1` (pesos `35/25/15/15/10` configuráveis) | Itens inseguros/revogados/cross-scope eliminados **antes** do ranking; `L0` sempre mantido; empate resolvido deterministicamente com `tie_break_key` e justificativa por sinal em `100` execuções idênticas. |
| **AT-4121** | `GAP-06.3` Artefatos extensos: `10%`, `50%`, `100%`, `>100%`, capítulo, `300p`, multi-doc | Fixtures em `tests/fixtures/large-artifacts/` | Executa planejador de admissão | `10%` → `FULL`; `100%`/`>100%` nunca truncam silenciosamente; capítulo → `SELECTIVE` (`full_analysis_complete: false`); `300p` → `SEQUENTIAL` com batches determinísticos; multi-doc respeita balanceamento de cotas. |
| **AT-4122** | `GAP-06.3` Nova revisão de doc pré-processado & prompt injection | Doc pré-processado (`processed`) recebe `v2`; doc separado contém instruções imperativas de prompt injection | Reconcilia `v2` e planeja admissão do doc injetado | Chunks de `v1` marcados `invalidated` (`full_analysis_complete: false`); anexo do usuário **não** vira `L0`; prompt injection permanece `untrusted_data: true` e não altera política/scoring/escopo. |
| **AT-4123** | `GAP-06.4` Chunking estrutural, cobertura & `CodeProvider` frozen | Documento Markdown/código/log multi-seção | Gera `ChunkDescriptor/v1` e `ArtifactAdmissionPlan/v1` + valida schemas | Fronteiras estruturais preservadas com `byte_start`/`byte_end`/`line_start`/`line_end`/`content_digest`; cobertura distingue `processed`/`pending`/`invalidated`; `src/ports/code-provider.ts` compila sem imports de WASM ou `rg`. |
| **AT-4124** | `GAP-06.5` Manutenção adaptativa integrada (`relevância + pressão + AIMD`) | Sessão com 2 itens `L3` de tamanho similar: um de alta relevância e outro redundante/antigo | Executa `window maintain` sob `MICRO_PRESSURE` | Dobra/evicta primeiro o item redundante de menor relevância; preserva o item de alto valor enquanto couber em `effectiveL3Budget`; preserva `L0+L1` byte-estáveis. |
| **AT-4125** | Seção 10 — Benchmark comparativo `4` estratégias × `12` dimensões | Workload completo `assets/benchmarks/` + cenários de drift/relevância | Executa benchmark comparativo | Emite todas as `12` dimensões para `global_ceiling`, `aimd_enforced`, `proportional_budget` e `proportional_plus_relevance`, com rótulos `estimated`/`simulated`/`observed`/`UNKNOWN`; `aimd_enforced` reduz violação de `cwnd_l3` a `0` vs. baseline. |
| **AT-4126** | Invariantes R0–R4, Hexagonal, Gate V9 & Windows/Node 24 | Repositório pós-implementação | Executa `npm run verify` + inspeção estática + Ajv | `9/9` schemas `v1` em `contracts/` intactos; `0` imports `../adapters/`/`node:sqlite` em `src/application/`/`src/domain/`; `0` imports Olimpo siblings; `0` `stmt.close()`/`O_NOFOLLOW`/`localeCompare`; cold starts interativos `< 500ms`. |

---

## Out of Scope

Explicitamente excluído da `R4.1`:

- **Adapters reais de hosts** (`GitHub Copilot`, `Claude Code`, `Codex`, `Antigravity`, `OpenCode`) e coleta real de `cache_read`/`cache_write` ou `/v1/messages/count_tokens` (**`R5-HARNESS-ADAPTERS`**).
- **`web-tree-sitter` WASM**, busca lexical via **`ripgrep`**, resolução **`ctx://path#symbol` com frescor Git**, CLI `aether ctx read` e **MCP read-only `stdio`** (**`R3-CTX-DATA-PLANE`**, imediatamente encadeado após `R4.1`).
- **Compactação semântica via LLM (`D2`)** — permanece apenas atrás do seam `CompactionStrategy` (`ADR-005`).
- **Embeddings / banco vetorial / daemon residente** — CLI permanece *local-first*, efêmera e `100% D3`.
- **Modificação *in-place* dos `9` schemas `v1` congelados em `contracts/`** — proibido; toda evolução é aditiva e versionada.
- **Cópia de código sob `AGPL-3.0` (`DCP`) ou `BUSL-1.1` (`rtk/engine|proxy`)** — apenas referência conceitual.
- **Itens de backlog explicitamente deferidos** (`BL-R4-03..11, 13..14` e `BL-R2-06, 11..15`).

---

## Constraints

| Type | Constraint | Impact |
|------|------------|--------|
| **Architecture** | Hexagonal estrita: zero `../adapters/` ou `node:sqlite` em `src/application/` ou `src/domain/`; Gate V9: zero imports de `atlas`, `themis`, `metis`, `logos` | `reconciliation.ts`, `proportional-budget.ts`, `relevance-scorer.ts`, `chunking.ts` e `large-artifact-policy.ts` vivem em `src/domain/`; `CodeProvider` e `ContextMaterializer` em `src/ports/`. |
| **Contracts** | `9` schemas `v1` congelados em `contracts/`; novos contratos Draft `2020-12` aditivos com `additionalProperties: false` | Criar apenas `aether.chunk-descriptor.v1.schema.json`, `aether.artifact-admission-plan.v1.schema.json` e `aether.materialized-context.v1.schema.json` (+ report comparativo aditivo se necessário). |
| **Runtime / OS** | Node.js `>= 24.0.0` (`v24.19.0`) + Windows 11 & Linux; zero `stmt.close()`, zero `O_NOFOLLOW`, zero `localeCompare` (usar `compareCodeUnits`) | SQLite `STRICT` + `BEGIN IMMEDIATE` + `compareCodeUnits`; UTF-8 LF (`\n`) em todos os arquivos. |
| **Determinism (`D3`)** | Zero chamadas de rede ou LLM obrigatórias no runtime; `cache_read`/`cache_write` literais `"UNKNOWN"` | `js-tiktoken`/`gpt-tokenizer` restritos a `devDependencies`; zero bundling BPE em `dist/`. |
| **Performance** | Cold start CLI interativo `< 500ms` no Windows 11 | Imports lazy em comandos CLI; chunking estrutural puro em TS sem WASM. |
| **Security & L0** | `L0` inviolável (nunca omitido/comprimido/substituído silenciosamente); `user_attachment != L0`; pré-filtro de segurança antes do ranking; `untrusted_data` contido | Avaliar autorização, escopo, trust e validade antes de qualquer score ou admissão. |
| **Licensing** | Zero incorporação de código copyleft/BUSL | `DCP` (`AGPL-3.0`) e `rtk` (`BUSL-1.1` em `engine/`/`proxy/`) apenas referência conceitual; `microsoft/acon` marcado `UNKNOWN` até verificação. |

---

## Technical Context

| Aspect | Value | Notes |
|--------|-------|-------|
| **Deployment Location** | `src/domain/`, `src/ports/`, `src/adapters/`, `src/application/`, `src/cli/`, `contracts/`, `assets/benchmarks/`, `tests/`, `design/`, `.github/workflows/ci.yml` | Evolução estritamente aditiva respeitando fronteiras hexagonais e `package.json#files`. |
| **KB Domains / Docs** | Context7 MCP (`js-tiktoken`, `gpt-tokenizer`, `ajv`, `node:sqlite`, `fast-check`) + ADRs locais `design/ADR-001..005` + fontes primárias da Seção 8/9 | Validar APIs exatas de `js-tiktoken`/`gpt-tokenizer` e `npm pack`/CI durante o `/design` da `R4.1`. |
| **IaC Impact** | `None` (CLI local-first sem daemon/infra em nuvem; apenas job `npm pack` smoke no GitHub Actions CI) | Adição de etapa de empacotamento e instalação limpa em Linux & Windows em `.github/workflows/ci.yml`. |

---

## Data Contracts (Additive Draft `2020-12` Schemas)

> **9 schemas `v1` congelados e INTOCÁVEIS:** `r05.envelope.v1`, `aether.context-request.v1`, `aether.context-projection.v1`, `aether.hook-envelope.v1`, `aether.metric-event.v1`, `themis.task-handoff.v3`, `themis.task-authorization.v3`, `metis.contribution.v1`, `logos.ontology-projection.v1`.

| Contract ID | File (Novo, Aditivo) | Producer → Consumer | Key Guarantees |
| :--- | :--- | :--- | :--- |
| `aether.MaterializedContext/v1` | `contracts/aether.materialized-context.v1.schema.json` | `ContextMaterializer` → `harness` / `telemetry` / tests | `additionalProperties: false`; separa `internal_prefix_digest`, `materialized_prefix_digest`, `full_payload_digest`, `drift_causes[]` e `provider_cache_effectiveness: { cache_read: 'UNKNOWN', cache_write: 'UNKNOWN' }`. |
| `aether.ChunkDescriptor/v1` | `contracts/aether.chunk-descriptor.v1.schema.json` | Chunker / `CodeProvider` → `planner` / `R3` | `additionalProperties: false`; proveniência completa (`source_revision`, `content_digest`, `byte_start/end`, `line_start/end`, `boundary_type`, `status`, `restore_uri`). |
| `aether.ArtifactAdmissionPlan/v1` | `contracts/aether.artifact-admission-plan.v1.schema.json` | `large-artifact-policy` → `admit` / `harness` | `additionalProperties: false`; `decision: FULL|SELECTIVE|SEQUENTIAL|BLOCKED`, `full_analysis_complete`, `coverage` (`processed`/`pending`/`invalidated`) e `batches[]`. |

*(Os schemas `BenchmarkReport` comparativo da Seção 10 e o relatório de calibração `GAP-03` serão definidos no `/design` como estruturas aditivas ou `aether.ComparativeBenchmarkReport/v1`, preservando retrocompatibilidade do `aether.BenchmarkReport/v1` atual.)*

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
|----|------------|------------------|------------|
| **A-4101** | Novas razões de omissão (`obsolete_revision`, `revision_conflict`, `dependency_invalidated`, `cwnd_l3_exceeded`, `prefix_renewed_material_change`) são aceitas pelo schema congelado `aether.ContextProjection/v1`. | Exigiria schema `v2` em vez de evolução aditiva `v1`. | [x] Validado em `contracts/aether.context-projection.v1.schema.json` (`reason` string sem enum fechado). |
| **A-4102** | `js-tiktoken` e/ou `gpt-tokenizer` podem ser instalados em `devDependencies` sem adicionar addons nativos (`node-gyp`) no Windows 11. | Exigiria alternativa JS pura para calibração offline. | [ ] Validar no `/design` via Context7 MCP e probe `npm`. |
| **A-4103** | O ambiente CI (GitHub Actions Linux & Windows) permite `npm pack` + `npm install` offline/cacheado em diretório temporário fora do repositório. | Ajustaria o script do gate para `--offline` ou instalação direta do tarball + deps de runtime. | [ ] Validar no `/design`. |
| **A-4104** | `assets/benchmarks/` mantém tamanho enxuto (`< 500 KB`), não inflando o tarball npm nem ultrapassando o cold start `< 500ms`. | Necessitaria compactar ou reduzir logs sintéticos mantendo cobertura de `25k+` tokens. | [ ] Validar no `/build`. |
| **A-4105** | `src/ports/code-provider.ts` consegue abstrair `ctx://path#symbol` e busca lexical sem acoplar contratos a `web-tree-sitter` ou `ripgrep`. | Exigiria revisão menor de interface ao abrir o `/design` do `R3`. | [x] Validado conceitualmente no Brainstorm Q6. |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
|---------|-------------|-------|
| **Problem** | `3/3` | Todos os 6 gaps (`GAP-01..06`) e a causa-raiz extra em `micro-fold.ts` estão ancorados em linhas reais do HEAD `032a113`. |
| **Users** | `3/3` | 4 personas claramente mapeadas (operador, harness `R5`, dev `R3`, auditor `CouncilCrew`). |
| **Goals** | `3/3` | Prioridades `MUST`/`SHOULD`/`COULD` alinhadas a `GAP-01..06`, Seções 8–10 e backlog `BL-R4-01/02/12`. |
| **Success** | `3/3` | 8 `Success Criteria` mensuráveis e `26` testes de aceite `AT-4101..AT-4126` incluindo casos negativos, *property-based* e `npm pack`. |
| **Scope** | `3/3` | Fronteiras explícitas `R4.1` vs. `R3` vs. `R5`, `9` schemas `v1` congelados, licenças e triagem completa `21/21` de backlog (`BL-R4-01..15` + `BL-R2-06, 11..15`). |
| **Total** | **`15/15`** | Aprovado para avançar imediatamente ao `/design` (mínimo `12/15`). |

---

## Open Questions

None — ready for Design. *(Nota: durante o `/design`, validar versões exatas de `js-tiktoken`/`gpt-tokenizer` via Context7 MCP, confirmar política de versão de `window_states` para `available_b` e decidir se o relatório comparativo de 12 dimensões reutiliza `BenchmarkReport` estendido ou publica `aether.ComparativeBenchmarkReport/v1` aditivo.)*

---

## Revision History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| `1.0` | `2026-12-23` | `define-agent` | Versão inicial completa da Fase 1 (`/define`) para `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`15/15`, `AT-4101..AT-4126`, `GAP-01..06`, Seções 8–10 e triagem `21/21` de backlog). |

---

## Next Step

**Ready for:** `/design .agents/sdd/features/DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md`
