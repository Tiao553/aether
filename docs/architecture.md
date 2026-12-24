# Arquitetura (`v0.5.0-r3`)

O Aether adota **arquitetura hexagonal estrita (`Ports & Adapters`)** para manter o domínio de engenharia de contexto 100% puro, testável por propriedades (`fast-check`) e completamente independente de `node:sqlite`, filesystem, WASM ou CLIs irmãs.

![Arquitetura Hexagonal D3 do Aether (v0.5.0-r3)](./assets/aether-architecture-hexagonal.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

---

## Camadas e Fronteiras de Módulo

| Camada | Módulos Principais | Regra de Dependência |
| :--- | :--- | :--- |
| **Domínio (`src/domain/`)** | `layers`, `token-budget`, `prefix-stability`, `reconciliation`, `lacuna-policy`, `state-machine`, `tcp-aimd-window`, `authorization`, `proportional-budget`, `relevance`, `large-artifact`, `structural-chunker`, `ctx-uri` | **Zero** imports de `node:sqlite`, `node:fs`, `src/adapters/` ou `src/cli/`. |
| **Ports (`src/ports/`)** | `TokenCounter`, `ContextProvider`, `SqliteStorePort`, `BlobStorePort`, `OutputFilter`, `CompactionStrategy`, `TelemetrySink`, `ContextMaterializer`, `CodeProvider` | Apenas tipos puros e contratos (`0` imports de `ProcessError`). |
| **Aplicação (`src/application/`)** | `session-mutex`, `discover`, `compose`, `admit`, `output-offload`, `output-restore`, `output-gc`, `micro-fold`, `window-control`, `checkpoint`, `restore`, `context-materializer`, `ctx-read`, `benchmark`, `r4-schemas` | **Zero** imports de `../adapters/` ou `node:sqlite`; `benchmark.ts` recebe `BenchmarkFixtureLoader` via DI (`0` `node:fs`/`node:path`). |
| **Adapters (`src/adapters/`)** | `token-counter/` (`ADR-003 v2`), `sqlite/` (WAL `STRICT` + `FTS5`), `blob/`, `output-filter/`, `telemetry/`, `materializer/`, `ctx/` (`web-tree-sitter` WASM + `rg`/Node + Git), `mcp/` (JSON-RPC 2.0 `stdio`), `fixture-providers/` | **Único** local permitido para `node:sqlite`, `web-tree-sitter` e I/O concreto. |
| **Contratos (`src/contracts/`)** | `validator`, `registry`, `exit-codes`, `path-safety`, `sanitizers` | Ajv `2020-12` strict, `assertNotUncPath`, `assertNoSymlinkAncestors`, `redactMessage`/`redactValue`. |
| **CLI (`src/cli/`)** | `bin.ts`, `index.ts`, `shared.ts`, `commands/*` (`13` grupos) | Roteamento *lazy* (`dynamic import` — zero import top-level de `web-tree-sitter`/`ctx`/`mcp`). |

---

## Fórmulas de Orçamento, `TCP/AIMD` e Orçamento Proporcional

- **Base (`src/domain/token-budget.ts`):** `available_b = input_limit - output_reserve`, `lacuna_target = floor(available_b * lacuna_ratio)`, `soft_ceiling = available_b - lacuna_target`.
- **Enforcement `TCP/AIMD` (`GAP-02`):** `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))`, considerando a soma dos itens `L3` existentes, atualizados e novos. `micro-fold.ts` preserva `cwnd_l3` e `ssthresh_l3` pós-fold (sem reverter via `hold`) e protege pares `tool_use`/`tool_result`.
- **Orçamento Proporcional (`src/domain/proportional-budget.ts`):** `pressureRatio = usedTokens / availableInputBudget` (sem truncamento) e `layerRatio = layerTokens / availableInputBudget`, adaptável a `32k`, `128k`, `200k` e `1M` sem dupla contagem (`per_item` XOR `global_envelope`).
- **Estabilidade de Prefixo (`src/domain/prefix-stability.ts`):** `compareCodeUnits()` (UTF-16, zero `localeCompare`) + `canonicalJson()` + `prefix_digest` SHA-256.

---

## Persistência SQLite WAL `STRICT` + `FTS5` (`ADR-002`)

Implementada em `src/adapters/sqlite/{schema,sqlite-store,probe}.ts` sobre `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, zero `ExperimentalWarning`, **zero `stmt.close()`**):

| Tabela (`STRICT` / Virtual) | Chave / Constraints | Finalidade |
| :--- | :--- | :--- |
| **`sessions`** | `PRIMARY KEY (session_id)` | Metadados de sessão, escopo, revisão CAS, `window_state` e `prefix_digest` |
| **`context_items`** | `PRIMARY KEY (session_id, item_id)`, índices únicos `(session_id, layer, position)` e `(session_id, ref)`, coluna aditiva `depends_on_json` | Itens admitidos com proveniência, dependências e recompactação em 2 fases dentro de `BEGIN IMMEDIATE` |
| **`projections`** | `PRIMARY KEY (projection_id)`, `UNIQUE (session_id, revision)` | Auditoria imutável de projeções e orçamento |
| **`window_states`** | `PRIMARY KEY (session_id)`, coluna aditiva `available_b` (`PRAGMA table_info`) | Estado persistido `TCP/AIMD`, `cwnd_l3`, `ssthresh_l3`, `compaction_reason` e `available_b` |
| **`artifacts` + `artifacts_fts`** | `UNIQUE (workspace_id, project_id, sha256, filter_engine)` + triggers `ai`/`ad`/`au` | Metadados do Blob Store SHA-256 e busca lexical FTS5 isolada por escopo |
| **`checkpoints`** | `PRIMARY KEY (checkpoint_id)`, coluna aditiva `available_b` | Snapshots `D3` com digests SHA-256 e `completed_side_effects_json` |
| **`telemetry_events_seen`** | `PRIMARY KEY (event_id)` | Deduplicação idempotente durável cross-run (`seedSeenTelemetryEvents` streaming em lotes) |

---

## `TokenCounter` Determinístico `D3` Calibrado (`ADR-003 v2`)

O adapter padrão `CalibratedLexicalTokenCounter` (`strategyId = 'calibrated-lexical-v2'`, scanner single-pass UTF-16) foi calibrado offline contra `js-tiktoken`/`gpt-tokenizer` (estritamente em `devDependencies`) sobre **18 domínios / 36 amostras** (`0` referências BPE em `src/` ou `dist/`):

| Família (vs. Referência Offline) | Bias (`v1 → v2`) | MAPE (`v1 → v2`) | Pior Subestimação (`v1 → v2`) | Subestimações `> 15%` |
| :--- | :---: | :---: | :---: | :---: |
| `claude-*` (vs `cl100k_base`) | `+39.29% → +15.71%` | `42.17% → 17.2%` | `-30.77% → -9.29%` | `2/36 → 0/36` |
| `gpt-4o` (vs `o200k_base`) | `+33.11% → +11.62%` | `34.71% → 12.97%` | `-24.1% → -7.55%` | `1/36 → 0/36` |
| `gpt-4/3.5` (vs `cl100k_base`) | — | — | `-33.33% → -12.39%` | `0/36` |
| `gemini-*` (vs `o200k_base`) | — | — | `-20.48% → -3.3%` | `0/36` |

- Latência mediana `100 KB`: **`1.884 ms → 0.656 ms`** (vs. `10.767 ms` `gpt-tokenizer` / `69.619 ms` `js-tiktoken`).
- Cold start mediano: **`61.3 ms`** lexical vs. `200.1 ms` (`gpt-tokenizer`) / `558.4 ms` (`js-tiktoken`).
- Contagens observadas de API remota permanecem explicitamente `"UNKNOWN"`.

---

## Plano de Dados `CTX` Zero-`node-gyp` (`ADR-009`)

![R3 CTX Data Plane (Zero node-gyp WASM) & Read-Only MCP](./assets/aether-ctx-wasm-mcp.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

- **`web-tree-sitter@^0.27.3` (`MIT`, `0` deps transitivas):** import dinâmico *lazy*, `6` gramáticas ABI-15 MIT (`typescript`, `tsx`, `javascript`, `python`, `rust`, `sql`) copiadas para `dist/grammars/` via `scripts/copy-wasm-grammars.mjs` (`0` `.node` / `node-gyp`). `tree.delete()` e `parser.delete()` sempre executados em `finally`.
- **Fallback determinístico:** arquivos não-AST (MD/JSON/YAML/log), gramática ausente ou timeout usam `src/domain/structural-chunker.ts`; ausência/timeout de `rg` aciona fallback em Node puro com paridade `compareCodeUnits`.
- **MCP Read-Only `stdio`:** implementação JSON-RPC 2.0 própria zero-deps (`src/adapters/mcp/mcp-readonly-server.ts`), expondo apenas `ctx_read` e `output_restore` (`limit <= 50`, `1 MiB` frame cap, `EPIPE` seguro).

---

## Registro Completo de ADRs e Estudos (`design/`)

| Artefato | Título | Round | Status |
| :--- | :--- | :---: | :---: |
| [ADR-001](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md) | Envelope comum `R05` local e tabela de exit codes | `R0` | `ACCEPTED` |
| [ADR-002](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md) | Driver SQLite WAL + FTS5 em Windows 11 / Node LTS | `R0` / `R1` | `ACCEPTED` |
| [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) | `TokenCounter` determinístico `D3` calibrado (`v2`) | `R1` / `R4.1` | `ACCEPTED` |
| [ADR-004](https://github.com/Tiao553/aether/blob/master/design/ADR-004-output-filter-and-atomic-blob-store.md) | `OutputFilter` (`Snip` XOR `RTK`) e Blob Store atômico NTFS/POSIX | `R2` | `ACCEPTED` |
| [ADR-005](https://github.com/Tiao553/aether/blob/master/design/ADR-005-d3-compaction-seam.md) | `COMPACTION` `D3` puro no MVP vs. extensão `D2` futura | `R2` / `R4` | `ACCEPTED` |
| `ADR-006` | Seleção do 1º host piloto (`Copilot`, `Antigravity`, `Codex`, `Claude`; `OpenCode` diferido) | `R5` | `PLANNED` |
| [ADR-007](https://github.com/Tiao553/aether/blob/master/design/ADR-007-reconciliation-invalidation-and-materialized-stability.md) | Reconciliação, invalidação transacional e estabilidade materializada | `R4.1` | `ACCEPTED` |
| [ADR-008](https://github.com/Tiao553/aether/blob/master/design/ADR-008-proportional-budget-relevance-and-large-artifacts.md) | Orçamento proporcional, relevância determinística e artefatos extensos | `R4.1` | `ACCEPTED` |
| [ADR-009](https://github.com/Tiao553/aether/blob/master/design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) | Plano de dados `CTX` zero-`node-gyp` (WASM + `rg`/Node + MCP read-only) | `R3` | `ACCEPTED` |
| [CAPABILITY_MATRIX_HOSTS.md](https://github.com/Tiao553/aether/blob/master/design/CAPABILITY_MATRIX_HOSTS.md) | Matriz oficial de capacidades de hosts (`11 × 5`) | `R4.1` | `PUBLISHED` |
| [SCIENTIFIC_REFERENCES_ASSESSMENT.md](https://github.com/Tiao553/aether/blob/master/design/SCIENTIFIC_REFERENCES_ASSESSMENT.md) | Avaliação crítica de `16` artigos, docs oficiais e implementações (com licenças) | `R4.1` | `PUBLISHED` |
