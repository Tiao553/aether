# ADR-008: Orçamento Proporcional, Relevância Determinística `D3`, Artefatos Extensos e Port `CodeProvider`

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-008` |
| **Status** | `Accepted` |
| **Date** | `2026-12-23` |
| **Round** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`GAP-06`, prepara `R3-CTX-DATA-PLANE`) |
| **Deciders** | `design-agent` |
| **Validação Externa** | Alinhado a *Lost in the Middle* (`arXiv:2307.03172`), *MemGPT* (`arXiv:2310.08560`), *Context-Folding* (`arXiv:2510.11967`), *RFC 5681*, Anthropic Context Engineering e `Ajv2020` Draft `2020-12` (Context7 MCP) |

---

## Contexto

Mesmo após corrigir `GAP-01..05`, o Aether ainda precisa evoluir de um controlador reativo de teto fixo para um núcleo adaptativo `D3` capaz de operar em janelas de `32k` até `1M` tokens, priorizar itens relevantes sob pressão sem comprometer segurança ou `L0`, admitir artefatos extensos sem truncamento silencioso e congelar o port `CodeProvider` e os schemas estruturais que o `R3-CTX-DATA-PLANE` (`web-tree-sitter`, `ripgrep`, `ctx://path#symbol`) consumirá.

---

## Decisão

### 1. Orçamento Proporcional sem Dupla Contagem (`src/domain/proportional-budget.ts`)
- Calcula sobre qualquer perfil (`32_768`, `131_072`, `200_000`, `1_000_000`):
  - `available_b = Math.max(1, input_limit - output_reserve - global_framing_overhead)`
  - `framing_mode`: `'global_envelope'` (descontado **uma única vez** no cálculo de `available_b`) **OU** `'per_item'` (já embutido em `TokenCounter.countStructured`, mantendo `global_framing_overhead = 0` — **nunca ambos**).
  - `pressure_ratio = used_tokens / available_b` (não truncado em `1.0`, permitindo detectar overflow real `> 1.0`).
  - `layer_ratio = { L0, L1, L2, L3 }`, cada camada dividida por `available_b` (arredondado a `6` casas decimais determinísticas).
  - Preserva invariante físico: `soft_ceiling = available_b - Math.floor(available_b * lacuna_ratio)` (`soft_ceiling < available_b`).
  - Compatível com `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, soft_ceiling - fixedTokens))` (`GAP-02`).

### 2. Relevância Determinística Versionada `relevance-d3-v1` (`src/domain/relevance.ts`)
- **Pré-filtro obrigatório de segurança e frescor antes do ranking:**
  1. Autorização / escopo (`isScopeEqual` + `TaskAuthorization` quando fornecida).
  2. Regra de trust (`untrusted_data === true` jamais permitido em `L0`).
  3. Validade / reconciliação (`revoked`, `obsolete`, `conflict` eliminados antes de qualquer score).
  4. `L0` selado é sempre retido (nenhum score baixo pode remover `L0`).
- **10 sinais determinísticos offline (normalizados em `[0, 1]`):**
  - Família 1 (`task_deps`, peso inicial experimental **`0.35`**): `task_relevance`, `task_spec_dependency`, `logos_relation`.
  - Família 2 (`lexical_entities`, **`0.25`**): `lexical_bm25` (BM25 determinístico puro em TS, sem rede), `entity_ref_match`.
  - Família 3 (`novelty_redundancy`, **`0.15`**): `novelty` − `redundancy_penalty` (Jaccard/digest determinístico contra itens já admitidos).
  - Família 4 (`recency_validity`, **`0.15`**): `recency` (decaimento determinístico por `turn_distance`), `revision_validity`.
  - Família 5 (`cost_efficiency`, **`0.10`**): `estimated_cost` (sinal por token limitado).
- Os pesos **`35 / 25 / 15 / 15 / 10`** são explicitamente tratados como **ponto de partida experimental configurável** (passíveis de recalibração via benchmark Seção 10), nunca como constante dogmática.
- **Desempate determinístico total (zero `localeCompare`):**
  `(total_score DESC, layerRank ASC, source_revision_rank DESC, estimated_tokens ASC, compareCodeUnits(ref), compareCodeUnits(item_id))`.
- Cada item retorna justificativa estruturada (`scoring_version`, `signal_scores`, `total_score`, `tie_break_key`, `decision_reason`).

### 3. Política de Artefatos Extensos (`src/domain/large-artifact.ts`)
- **Regra pétrea de segurança:** anexo do usuário (`user_attachment`) **nunca** é promovido a `L0`; entra como `L2`/`L3` e recebe `untrusted_data: true` quando externo/não-selado.
- **4 modos fechados (`aether.ArtifactAdmissionPlan/v1`):**
  - `FULL`: cabe integralmente em `effectiveAvailable` preservando `lacuna_ratio` e `cwnd_l3`.
  - `SELECTIVE`: tarefa focalizada (ex.: capítulo/símbolo específico) ou pressão que impede carga integral; admite apenas chunks mais relevantes e **força `full_analysis_complete: false`**.
  - `SEQUENTIAL`: auditoria/análise integral excede janela única; particiona em batches determinísticos ordenados respeitando `batchBudgetTokens` com rastreio `processed` / `pending` / `invalidated`.
  - `BLOCKED`: artefato obrigatório indivisível excede janela física, está revogado/inválido ou viola escopo/segurança.
- **Detecção determinística de contenção de prompt injection:** padrões imperativos de tentativa de override (ex.: `ignore previous instructions`, tentativa de auto-promoção para `L0`/system) não alteram camada, escopo ou score; o artefato permanece marcado `untrusted_data: true` com flag `injection_risk_detected: true` (em `reason`/metadados internos) para auditoria.
- **Invalidação por revisão:** ao receber nova revisão (`source_revision`) de um artefato com chunks `processed`, os chunks da revisão anterior são marcados `invalidated` e `full_analysis_complete` regride para `false` até reprocessamento.

### 4. Chunking Estrutural Leve Puro `D3` (`src/domain/structural-chunker.ts`)
- Zero dependências nativas/WASM na `R4.1` (preserva cold start `< 500ms` no Windows 11).
- Fronteiras naturais suportadas (`boundary_type`):
  `heading`, `section`, `page`, `paragraph`, `table`, `function`, `class`, `ast_node` (reservado para `R3`), `log_block`, `dependency`.
- Cada chunk emite `aether.ChunkDescriptor/v1` com proveniência exata: `chunk_id`, `artifact_id`, `artifact_ref`, `source_revision`, `content_digest` (`sha256:...`), `chunk_index`, `boundary_type`, `heading_path`, `byte_start`, `byte_end`, `line_start`, `line_end`, `estimated_tokens`, `untrusted_data`, `status` (`processed|pending|invalidated`), `depends_on_chunks[]`, `restore_uri`.
- `full_analysis_complete === true` **somente** quando `total_chunks > 0 && pending_count === 0 && invalidated_count === 0`.

### 5. Port Congelado `src/ports/code-provider.ts` (Interface para `R3`)
- Interface hexagonal pura sem acoplar `web-tree-sitter` ou `ripgrep`:
  - `resolveUri(uri: string, query: CodeResolveQuery): Promise<CodeSliceResult>` (`ctx://path#symbol`)
  - `searchLexical(query: LexicalSearchQuery): Promise<readonly LexicalSearchHit[]>`
  - `listChunks(request: ListChunksRequest): Promise<readonly ChunkDescriptor[]>`
- Imposição contratual de `timeoutMs`, `sourceRevision` (Git no `R3`), `scope` e *path containment*.

### 6. Manutenção Adaptativa Integrada (`micro-fold.ts`)
- Quando uma função opcional `scoreItem` (injetada via `relevance.ts`) é fornecida a `runMicroFold`, os itens `L3` candidatos ao fold/evicção são ordenados deterministicamente por **(menor relevância primeiro, maior redundância, maior idade/menor `position`, `compareCodeUnits(item_id)`)**, preservando cadeias `tool_use`/`tool_result` (nunca dobrando/evictando um lado deixando o par órfão sem handle explícito) e mantendo `L0+L1` byte-estáveis.
- `COMPACTION` permanece 100% `D3` (`checkpoint + renew`), preservando `ADR-005`.

---

## Alternativas Rejeitadas

1. **Embeddings/banco vetorial para relevância na `R4.1`:** rejeitada por violar determinismo `D3`, adicionar dependência pesada/rede e quebrar cold start `< 500ms`.
2. **Já acoplar `web-tree-sitter` WASM na `R4.1`:** rejeitada por misturar hardening de controle (`R4.1`) com plano de dados `CTX` (`R3`); o congelamento do port `CodeProvider` elimina retrabalho sem atrasar a `R4.1`.
3. **Chunking fixo por caracteres ignorando fronteiras estruturais:** rejeitada porque corta funções, tabelas, tracebacks e blocos de log no meio, degradando precisão e auditabilidade de proveniência.
4. **Promover `user_attachment` automaticamente a `L0`:** rejeitada por violação direta de segurança (risco de prompt injection sobrescrevendo regras e `TaskHandoff/v3`).

---

## Consequências

- **Benefícios:** suporte matemático consistente de `32k` a `1M` sem dupla contagem; relevância explicável e auditável 100% offline; zero truncamento silencioso de artefatos extensos; `R3-CTX-DATA-PLANE` pronto para implementar `web-tree-sitter`/`ripgrep` sem refatorar domínio ou contratos.
- **Trade-offs aceitos:** chunking de código na `R4.1` é heurístico/estrutural leve (parsing AST completo entra no `R3` atrás de `CodeProvider`); pesos iniciais de relevância exigem validação empírica contínua nos benchmarks.
- **Ações decorrentes:** implementar Chunks 3 e 4 do [DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](../.agents/sdd/features/DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) cobrindo `AT-4119..AT-4125`.
