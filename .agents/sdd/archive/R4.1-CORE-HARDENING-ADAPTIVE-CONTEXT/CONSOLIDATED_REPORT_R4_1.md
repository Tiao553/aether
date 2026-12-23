# Relatório Consolidado — Round 4.1 (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`, `v0.4.1-r4.1`)

> Entrega consolidada dos **10 entregáveis** da trilha `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`@olimpo/aether` `v0.4.1-r4.1`, `100% D3`, veredito `/validate PASS 98.63/100` 5-dim / `98.34/100` 3-crew, zero waivers).

---

## 1. Estado Encontrado no HEAD (`032a113`, `v0.4.0-r4`)

- **Baseline verificado:** branch `master`, commit `032a113` (`feat(r4): ship continuity, telemetry and MVP F1-A benchmark (v0.4.0-r4)`), Onda 1 (`R0 → R1 → R2 → R4`) concluída.
- **Runtime e código-base:** Node.js `v24.19.0`, `node:sqlite` (`DatabaseSync`, SQLite `3.53.3` + FTS5), Windows 11, `53` arquivos em `src/` (`11,753` LOC), `22` suítes / `89` testes Vitest + `fast-check`, `9` schemas Draft `2020-12` congelados em `contracts/`.
- **Higiene de repositório confirmada:** `dist/` e `node_modules/` já corretamente ignorados no `.gitignore` (não rastreados em Git); porém o pacote npm (`package.json#files`) continha apenas `dist`, `contracts`, `manifest.yaml`, deixando `benchmark run` e `context admit` acoplados a `tests/fixtures/` ausente no tarball publicado.

---

## 2. Classificação dos Achados (`GAP-01..06` & Seção 8)

| ID | Descrição | Classificação | Disposição na `R4.1` |
| :--- | :--- | :---: | :--- |
| **`GAP-01`** | Context Freshness, Reconciliação de Revisões, Invalidação Transacional SQLite & Revogação (`P0`) | **Confirmado** | **Corrigido** (`reconciliation.ts`, `discover.ts`, `compose.ts`, `admit.ts`, `sqlite-store.ts`, `restore.ts` `BL-R4-02`) |
| **`GAP-02`** | Imposição Real de `cwnd_l3` (TCP/AIMD), Preservação Pós-Fold e Replay `session-pressure-01.json` (`P1`) | **Confirmado (+ causa-raiz extra)** | **Corrigido** (`compose.ts`, `admit.ts`, `micro-fold.ts`, `window-control.ts`, `checkpoint.ts` `BL-R4-12`, `benchmark.ts` `BL-R4-01`) |
| **`GAP-03`** | Calibração Empírica do `TokenCounter` (`ADR-003`) contra Tokenizadores de Referência (`P1`) | **Confirmado** | **Corrigido** (corpus 18 domínios / 36 amostras, `calibrate-token-counter.mjs`, `calibrated-lexical-v2`, `ADR-003` revisado) |
| **`GAP-04`** | Estabilidade de KV Cache em 3 Níveis, Materialização & Drift (`P1`) | **Confirmado** | **Corrigido** (`MaterializedContext/v1`, `context-materializer.ts`, `SimulatedContextMaterializer`, 9 cenários de drift) |
| **`GAP-05`** | Distribuição npm Limpa, Desacoplamento de `tests/fixtures/` & Gate `verify:pack` (`P2`) | **Confirmado** | **Corrigido** (`assets/benchmarks/`, `--providers-dir` obrigatório, UNC parity, `scripts/verify-pack.mjs` no CI Linux/Windows) |
| **`GAP-06`** | Núcleo Adaptativo `D3` (Proporcional `32k–1M`, Relevância, Artefatos Extensos, Chunking, `CodeProvider`) | **Confirmado (lacuna evolutiva)** | **Entregue** (núcleo puro `D3` + `4` schemas aditivos + `CodeProvider` congelado p/ `R3`; WASM/`ripgrep`/MCP deferidos para `R3`) |
| **Seção 8** | `Capability Matrix` de Hosts & Observabilidade (`OBS`/`INJ`/`TRF`/`N/D`/`UNK`) | **Confirmado** | **Entregue** (`design/CAPABILITY_MATRIX_HOSTS.md` com fontes primárias; adapters reais deferidos para `R5`) |
| **Repo hygiene** | Suspeita inicial de `dist/`/`node_modules/` versionados | **Refutado** | Confirmado limpo no HEAD `032a113` (já no `.gitignore`) |

---

## 3. Evidências e Causas-Raiz

Todas as causas-raiz foram reproduzidas empiricamente sobre `dist/` do HEAD `032a113` antes da implementação:

1. **`GAP-01` — Silenciamento de revisões e ausência de invalidação persistida:**
   - `src/application/compose.ts` descartava candidatos cujo `ref` já estava em `seenRefs` sem comparar `source_revision` ou `digest` (reproduzido: `handoff:TASK-001` permaneceu em `v1` com `newItemsLen: 0` ao receber `v2`).
   - `src/application/discover.ts` omitia artefatos `validity: 'revoked'` localmente sem sinalizar revogação estruturada ao compositor/persistência (`hasRevokedRefs: false`).
   - `src/adapters/sqlite/sqlite-store.ts` (`commitAdmission`) só executava `INSERT` de novos itens; não havia `UPDATE`/`DELETE`/recompactação sob `BEGIN IMMEDIATE`, nem coluna `depends_on_json` em `context_items`.
   - `src/application/restore.ts` adquiria mutex por `checkpoint_id` em vez de `session_id` (`BL-R4-02`).
2. **`GAP-02` — Bypass de `cwnd_l3` e causa-raiz extra em `micro-fold.ts`:**
   - `compose.ts`/`admit.ts` não aplicavam `cwnd_l3` na admissão de itens `L3` (reproduzido: com `cwndL3: 100`, admitiu `5760` tokens `L3` com `omissionsLen: 0`).
   - **Causa-raiz extra descoberta na auditoria (`src/application/micro-fold.ts`):** após reduzir `cwnd_l3` e `ssthresh_l3` no `initialStep` (`initCwnd: 1385, initSsthresh: 1385`), o pós-fold sobrescrevia ambos os valores recalculando a partir da janela pós-fold (`finalCwnd: 1434, finalSsthresh: 1434`), anulando a diminuição multiplicativa `MD` do AIMD. Adicionalmente, no Pass 1 do `/validate`, identificou-se que o loop de pair eviction `tool_use`/`tool_result` podia reprocessar um item já evictado sem contabilizar corretamente tokens de parceiros já foldados (`P41-3`).
   - `window_states` e `checkpoints` não possuíam coluna `available_b` (`BL-R4-12`), e `benchmark.ts` não executava replay dos turnos de `session-pressure-01.json` (`BL-R4-01`).
3. **`GAP-03` — Falta de calibração empírica do `TokenCounter`:**
   - O matcher regex `v1` em `calibrated-lexical.ts` apresentava viés de `+39.29%` (`MAPE 42.17%`) em `claude-*` e subestimação crítica de `-30.77%` a `-33.33%` em `unicode_cjk_emoji` (`2/36` amostras `> 15%` de subestimação).
4. **`GAP-04` — Estabilidade restrita ao plano interno:**
   - `prefix-stability.ts` verificava apenas `L0+L1` internos, sem distinguir `internal_prefix_digest`, `materialized_prefix_digest` e `provider_cache_effectiveness: "UNKNOWN"`, nem detectar drift de `system_instructions`, `tool_schemas`, ordenação ou quebra de pares `tool_use`/`tool_result`.
5. **`GAP-05` — Acoplamento a `tests/fixtures/` fora do tarball npm:**
   - `context-admit.ts` caía silenciosamente em `tests/fixtures/` quando nenhuma flag de provider era fornecida; `benchmark.ts` lia diretamente de `tests/fixtures/` (ausente em `package.json#files`), quebrando instalações limpas via `npm pack`.

---

## 4. Alterações Realizadas

- **Chunk 1 (`GAP-01` & `GAP-02`):** criado `src/domain/reconciliation.ts` (7 estados + BFS dependentes + proteção `L0`); atualizados `layers.ts`, `ports/context-provider.ts`, `ports/sqlite-store.ts`, `adapters/sqlite/{schema,sqlite-store}.ts` (migração aditiva idempotente `PRAGMA table_info` `STRICT=1`, `commitAdmission` atômico `DELETE`/`UPDATE`/`INSERT` + recompactação em 2 fases), `discover.ts`, `compose.ts` (`effectiveL3Budget`), `admit.ts`, `micro-fold.ts` (preservação `cwnd_l3`/`ssthresh_l3` pós-fold, `scoreItem`, pair eviction seguro), `window-control.ts`, `checkpoint.ts` e `restore.ts` (`lockKey = cp.session_id`).
- **Chunk 2 (`GAP-03`):** adicionados `js-tiktoken` (`^1.0.21`) e `gpt-tokenizer` (`^4.1.2`) exclusivamente em `devDependencies`; criado corpus determinístico `tests/fixtures/token-corpus/` (`18` domínios, `36` amostras) e `scripts/calibrate-token-counter.mjs` (`npm run calibrate:tokens`); substituído o matcher regex em `src/adapters/token-counter/calibrated-lexical.ts` por scanner UTF-16 single-pass (`calibrated-lexical-v2`); atualizado `design/ADR-003-deterministic-token-counter.md` para `Accepted (Calibrated R4.1)`.
- **Chunk 3 (`GAP-06` & Contratos Aditivos):** criados `4` schemas Draft `2020-12` (`additionalProperties: false`) em `contracts/` (`ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`, `MaterializedContext/v1`, `ComparativeBenchmarkReport/v1`) registrados em `manifest.yaml` (`13` schemas, `0/9` R0 alterados); criados `src/domain/{proportional-budget,relevance,large-artifact,structural-chunker}.ts`, `src/ports/{code-provider,context-materializer}.ts`, `design/ADR-007`, `design/ADR-008`, `design/CAPABILITY_MATRIX_HOSTS.md` e `design/SCIENTIFIC_REFERENCES_ASSESSMENT.md`.
- **Chunk 4 (`GAP-04`, `GAP-05` & Seção 10):** criados `src/application/context-materializer.ts`, `src/adapters/materializer/simulated-materializer.ts`, `tests/fixtures/cache-stability/`, `assets/benchmarks/` (`10` arquivos `~64 KB` incluídos em `package.json#files`) e `scripts/verify-pack.mjs` (integrado a `.github/workflows/ci.yml` em Linux e Windows); atualizados `src/cli/commands/{context-admit,benchmark,help}.ts`, `src/application/benchmark.ts` (replay 5 turnos + `--comparative` 4×12) e `scripts/run-gate.mjs`.
- **Pass 1 Remediação (`P41-1..P41-7`) + `/ship`:** execução independente das 4 estratégias comparativas com recall real e `cold_start_ms`, scaling de `turn.tokens` no replay de pressão, guard de double-eviction em `micro-fold.ts`, bloqueio de artefato indivisível acima de headroom em `large-artifact.ts`, `assertNotUncPath` + `resolveDbPath` em `context-admit.ts`, publicação do `RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md` e bump `0.4.1` (`v0.4.1-r4.1`).

---

## 5. Testes Adicionados (`30/30` Suítes, `123/123` Testes)

Foram adicionadas **`8` novas suítes** (`+34` testes líquidos, de `89 → 123` testes e `22 → 30` suítes), cobrindo integralmente **`AT-4101..AT-4126`**:

| Nova Suíte | Cobertura | Testes |
| :--- | :--- | :---: |
| `tests/unit/r41-gap01-reconciliation.test.ts` | `AT-4101..AT-4108` (7 estados, `v1→v2`, obsoleto, conflito L0, revogação + BFS + repack, prefix renewal, rollback CAS, `BL-R4-02`) | `8` |
| `tests/unit/r41-gap02-aimd.test.ts` | `AT-4109..AT-4110`, preservação pós-fold, pair eviction `tool_use`/`tool_result` + regressão multi-item, migração `STRICT` `BL-R4-12` | `5` |
| `tests/property/r41-aimd-properties.test.ts` | `AT-4111` (`fast-check` `numRuns: 100`: bounds AIMD, histerese, anti-oscilação, `COMPACTION`, invariância `L0+L1`) | `1` |
| `tests/unit/r41-gap03-calibration.test.ts` | `AT-4113..AT-4114` (18 domínios, 9 métricas, `observed: "UNKNOWN"`, `0/36` >15% under, 100-run determinismo, zero BPE em `src/`/`dist/`/`dependencies`) | `3` |
| `tests/unit/r41-gap04-materializer.test.ts` | `AT-4115..AT-4116` (3 níveis de estabilidade, `MaterializedContext/v1`, 9 cenários de drift, integridade `tool_use`/`tool_result`) | `2` |
| `tests/unit/r41-gap06-adaptive.test.ts` | `AT-4119..AT-4124` (proporcional `32k–1M`, `relevance-d3-v1`, artefatos extensos + indivisível bloqueado + prompt injection, chunking, `micro-fold` adaptativo) | `6` |
| `tests/conformance/r41-schemas.test.ts` | Conformidade Ajv `2020-12` dos 4 schemas aditivos + prova SHA-256 byte-a-byte dos `9` schemas R0 congelados | `5` |
| `tests/integration/r41-comparative-benchmark.test.ts` | `AT-4112`, `AT-4118`, `AT-4125..AT-4126` (replay 5 turnos `session-pressure-01.json`, `context admit` exit `2` sem provider + 4 testes negativos UNC, comparativo 4×12) | `4` |

---

## 6. Resultados Antes e Depois

### 6.1 Calibração `TokenCounter` (`ADR-003`, `36` amostras / `18` domínios, Node `v24.19.0`)

| Métrica | Antes (`v1` regex) | Depois (`v2` single-pass UTF-16) | Referência Offline (`gpt-tokenizer` / `js-tiktoken`) |
| :--- | :---: | :---: | :---: |
| `claude-*` vs `cl100k_base` Viés / MAPE | `+39.29%` / `42.17%` | **`+15.71%` / `17.20%`** | `0` divergências entre libs |
| `claude-*` Pior Subestimação / `> 15%` | `-30.77%` (`unicode_cjk_emoji`) / `2/36` | **`-9.29%` (`portuguese`) / `0/36`** | — |
| `gpt-4o` vs `o200k_base` Viés / MAPE | `+33.11%` / `34.71%` | **`+11.62%` / `12.97%`** | — |
| `gpt-4o` Pior Subestimação / `> 15%` | `-24.10%` (`unicode_cjk_emoji`) / `1/36` | **`-7.55%` (`numbers_special`) / `0/36`** | — |
| `gpt-4/3.5` Pior Subestimação / `> 15%` | `-33.33%` / `2/36` | **`-12.39%` / `0/36`** | — |
| `gemini-*` Pior Subestimação / `> 15%` | `-20.48%` / `1/36` | **`-3.30%` / `0/36`** | — |
| Latência Mediana `100 KB` (`102,207` B) | `1.884–1.930 ms` | **`0.654–0.656 ms`** | `10.767 ms` / `69.619 ms` |
| Cold Start Mediano | `54.0 ms` | **`61.3 ms`** | `200.1 ms` / `558.4 ms` |
| Contagem Observada (`observed`) | N/D | **`"UNKNOWN"`** | — |

### 6.2 Replay Real `session-pressure-01.json` (`BL-R4-01` + `BL-R4-12`)

- **Antes (`v0.4.0-r4`):** trace não era reexecutado no benchmark; `available_b` não era persistido; `cwnd_l3` era ignorado em `compose` e perdido após `micro-fold`.
- **Depois (`v0.4.1-r4.1`):** `5` turnos executados via `admitContext` + `maintainWindow`, atingindo **`MICRO_PRESSURE`** + **`multiplicative_decrease`** + **`micro_folded: true`** (`D3_TCP_MICRO_FOLD`) no Turno 4 (`used_tokens: 112,963`, `cwnd_l3: 134,266 → 66,574`, `ssthresh_l3: 66,574`), recuperando para **`FLOW_NORMAL`** no Turno 5 (`cwnd_l3: 69,451`, `used_tokens: 36,072`), com **`available_b_persisted: 191,808`** real no SQLite e **`prefix_intact: true`** em 5/5 turnos.

### 6.3 Benchmark Comparativo 4 Estratégias × 12 Dimensões (`aether benchmark run --comparative --json`)

| Estratégia | Active Tokens | `L3` Tokens | Lacuna Livre | `pressure_ratio` | `cwnd_l3_violations` | `critical_recall` | `stale_items_reconciled` | `cache_read` / `cache_write` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`global_ceiling`** (baseline) | `110,791` | `103,096` | `81,017` | `0.577614` | **`1`** | `0.00` (`fifo_position`) | `1` | `"UNKNOWN"` / `"UNKNOWN"` |
| **`aimd_enforced`** | `36,072` | `28,129` | `155,736` | `0.188063` | **`0`** | `0.00` (`fifo_position`) | `1` | `"UNKNOWN"` / `"UNKNOWN"` |
| **`proportional_budget`** | `28,291` | `20,596` | `163,517` | `0.147496` | **`0`** | `0.00` (`fifo_position`) | `1` | `"UNKNOWN"` / `"UNKNOWN"` |
| **`proportional_plus_relevance`** | **`17,553`** | **`9,858`** | **`174,255`** | **`0.091513`** | **`0`** | **`1.00`** (`relevance-d3-v1`) | `1` | `"UNKNOWN"` / `"UNKNOWN"` |

Todas as estratégias preservam `revocation_blocked: true`, `side_effects_replayed: 0`, `internal_prefix_stability.intact: true`, `materialized_prefix_stability.intact: true` (simulado), redução de output `Snip 89.95%` / `RTK 89.62%` e `cold_start_ms ~85ms`.

### 6.4 Distribuição Limpa (`npm run verify:pack`)

- **Antes (`v0.4.0-r4`):** sem gate de tarball; `benchmark run` e `context admit` falhavam fora do repositório por dependerem de `tests/fixtures/`.
- **Depois (`v0.4.1-r4.1`):** `npm run verify:pack` empacota o tarball, instala em diretório temporário completamente isolado e confirma **`11/11` grupos CLI**, **`10/10` arquivos `assets/benchmarks/`**, **`0` `tests/fixtures/`**, **`0` imports BPE em `dist/`** e saída `exit 2` com zero `.db` criado quando `context admit` omite `--providers-dir`/`--candidates`.

---

## 7. Avaliação das Referências Científicas e Implementações

A matriz completa de avaliação crítica e compliance de licenças está publicada em [design/SCIENTIFIC_REFERENCES_ASSESSMENT.md](../../../design/SCIENTIFIC_REFERENCES_ASSESSMENT.md):

- **5 artigos científicos:** `MemGPT` (hierarquia main/archival), `Lost in the Middle` (viés posicional justificando `L0` estável + proporcional + ranking `L3`), `RFC 5681` (AIMD matemático no core `D3`), `Context-Folding` (folding determinístico `D3` com âncora SHA-256) e `ACON` (`D2`, mantido estritamente fora do core `D3`, seam `ADR-005`).
- **7 documentações oficiais:** Anthropic (`Effective Context Engineering`, `Context Editing`, `Token Counting`), OpenAI (`Prompt Caching`, `Compaction API`), `GitHub Copilot Hooks` e `OpenCode V2 Plugins/Hooks`.
- **4 implementações & higiene de licenças:** `js-tiktoken`/`gpt-tokenizer` (`MIT`, estritamente em `devDependencies`), `microsoft/acon` (`MIT`, estudo conceitual apenas), `opencode-dynamic-context-pruning` (`AGPL-3.0-or-later`, **proibido copiar código**) e `rtk` (dual `Apache-2.0`/`BUSL-1.1`, **proibido copiar código `BUSL-1.1`**; adapter do Aether é implementação própria em TS puro).

---

## 8. Impacto Arquitetural

- **3 Níveis de Estabilidade de KV Cache (`ADR-007`):** fronteira explícita entre `Internal Prefix Stability` (garantida pelo Aether em `L0+L1`), `Materialized Prefix Stability` (auditável apenas quando o host expõe o payload final via `ContextMaterializer` / `aether.MaterializedContext/v1`) e `Provider Cache Effectiveness` (literal `"UNKNOWN"` offline até telemetria oficial de provider no `R5`).
- **`Capability Matrix` de Hosts ([design/CAPABILITY_MATRIX_HOSTS.md](../../../design/CAPABILITY_MATRIX_HOSTS.md)):** mapeamento verificável (`OBS`/`INJ`/`TRF`/`N/D`/`UNK`) de 11 capacidades em 5 hosts (GitHub Copilot, Claude Code, Codex CLI, Google Antigravity e OpenCode V2 referência), impedindo promessas falsas de enforcement ou cache hit em `R5`.
- **Contratos Aditivos sem Quebra (`13` schemas):** os `9` schemas R0 `v1` em `contracts/` permaneceram **byte-a-byte intocados**; os `4` novos contratos (`ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`, `MaterializedContext/v1`, `ComparativeBenchmarkReport/v1`) seguem Draft `2020-12` com `additionalProperties: false`.
- **Port `CodeProvider` Congelado (`src/ports/code-provider.ts`, `ADR-008`):** `resolveUri`, `searchLexical` e `listChunks` estão estáveis e desacoplados de WASM/`ripgrep`, permitindo que o `R3-CTX-DATA-PLANE` acople `web-tree-sitter` e `rg`/fallback Node sem alterar `src/domain/` nem `src/application/`.
- **Isolamento Hexagonal & Gate V9:** `0` imports `../adapters/` ou `node:sqlite` em `src/domain/` e `src/application/`, `0` imports de CLIs irmãs Olimpo, `30.0/30` (`100%`) de fidelidade arquitetural no `/validate`.

---

## 9. Riscos Residuais

| Risco | Severidade | Mitigação / Próximo Passo |
| :--- | :---: | :--- |
| Estimativa léxica `calibrated-lexical-v2` ainda aproxima Claude/Gemini via referências BPE OpenAI (`o200k_base`/`cl100k_base`), sem contagem remota oficial | `LOW` | Margem de segurança `lacuna_ratio` (`30%`) cobre amplamente pior subestimação medida (`-12.39%`); contagem `observed` remota pertence ao `R5` (`POST /v1/messages/count_tokens`). |
| `provider_cache_effectiveness` (`cache_read`/`cache_write`) não é mensurável em hooks locais sem resposta oficial da API | `LOW` | Emitido rigorosamente como literal `"UNKNOWN"`; nunca fabricado como `0` ou estimado. |
| Validação UNC explícita (`assertNotUncPath`) ainda não aplicada aos comandos legados `window.ts` e `contracts-validate.ts` (`BL-R41-01`) | `LOW` | Enfileirado explicitamente no backlog do `R3`/`R5`. |
| Escrita de `--output` no benchmark e streaming em `seedSeenTelemetryEvents` (`BL-R4-05`, `BL-R4-14`) | `LOW` | Enfileirados no backlog do `R3`; impacto operacional controlado em sessões locais. |

---

## 10. Backlog Atualizado de `R3` e `R5`

- **Fechados na `R4.1` (`4`):** `BL-R4-01`, `BL-R4-02`, `BL-R4-12`, `BL-R4-15`.
- **Desbloqueado imediatamente — `R3-CTX-DATA-PLANE` (`READY_FOR_DEFINE`):**
  - Escopo principal `AE-03`: adapter `ctx_treesitter` (`web-tree-sitter` WASM *lazy-loaded*, zero `node-gyp` no Windows 11, cobrindo `TS/JS`, `Python`, `SQL`, `Rust` + chunker puro para Markdown/JSON/YAML/logs), busca lexical `ripgrep` (`rg`) com timeout rígido e fallback determinístico em Node puro, resolução `ctx://path#symbol` com frescor por revisão Git integrada a `src/domain/reconciliation.ts`, comando `aether ctx read <uri> --json`, MCP read-only *opt-in* via `stdio` e `ADR-009`.
  - Backlog técnico absorvido no `R3`: `BL-R2-06, 11..15` (`6` itens), `BL-R4-03..11, 13..14` (`11` itens) e `BL-R41-01` (`1` item — UNC parity em `window.ts`/`contracts-validate.ts`).
- **Sequência — `R5-HARNESS-ADAPTERS` (`DEFERRED`):**
  - `ADR-006` (seleção do 1º host piloto entre GitHub Copilot, Antigravity, Codex e Claude; OpenCode diferido), `LifecycleBridge`, verificação runtime de versão/capacidades contra `CAPABILITY_MATRIX_HOSTS.md` com rebaixamento *fail-honest*, observabilidade oficial de `cache_read`/`cache_write` quando suportada pela API do provider e instalação/rollback idempotentes.
