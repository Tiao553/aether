# Visão Geral

## O que é o Aether CLI e por que existe

Agentes de engenharia de software falham de formas previsíveis quando a montagem da janela de contexto é feita por concatenação *ad-hoc*. O **Aether CLI (`v0.5.0-r3`)** transforma a gestão de contexto em um **plano de controle e de dados `CTX` determinístico (`D3`)**, resolvendo seis modos clássicos de falha:

| Problema sem controle | Como o Aether resolve |
| :--- | :--- |
| **Perda silenciosa de contexto crítico (`L0`)** | `L0` é inviolável (`mode: "full"`). Se `tokens(L0) > available_b` ou faltar uma referência obrigatória, o comando falha explicitamente com **exit `3`** (`BLOCKED_REQUIRED_CONTEXT`), sem gravar mutação parcial. |
| **Contexto obsoleto ou revogado preso na sessão** | Reconciliação pura em **7 estados** (`src/domain/reconciliation.ts`) reconcilia revisões mais recentes, rejeita obsoletas, invalida revogações e dependentes transitivos (BFS) dentro de `BEGIN IMMEDIATE` + CAS. |
| **Invalidação recorrente de KV Cache** | Separa formalmente **3 níveis de estabilidade**: prefixo interno `L0+L1` (`prefix_digest` SHA-256), payload materializado (`aether.MaterializedContext/v1`, 9 cenários de drift) e efetividade real no provedor (`cache_read`/`cache_write`: literal `"UNKNOWN"` até `R5`). |
| **Explosão de outputs de ferramentas e pressão de janela** | Blob Store imutável SHA-256 + `OutputFilter` (`Snip` XOR `RTK`) + FTS5 + `aether output gc`, governados por controlador **`TCP/AIMD + Lacuna`** impondo `effectiveL3Budget = min(cwnd_l3, soft_ceiling - fixedTokens)` e `D3_TCP_MICRO_FOLD` apenas na cauda `L3`. |
| **Concorrência e *lost updates* em sessões** | Writer único combinando `SessionMutex` FIFO unificado por `session_id` (inclusive em `restore`) com `BEGIN IMMEDIATE` e controle otimista **CAS (`expected_revision`)**. Divergências retornam **exit `4`**. |
| **Vazamento *cross-project*, *prompt injection* e AST inchando a janela** | Contribuições externas (`Metis`, `Logos`, `Candidates`, `ctx://`) são forçadas como `untrusted_data: true`, bloqueadas de `L0` e isoladas por escopo. No **`R3`**, índices AST (`web-tree-sitter` WASM) permanecem **estritamente fora de `L0–L3`**. |

---

## Princípios Fundamentais

1. **Determinismo `100% D3`:** zero chamadas LLM obrigatórias para resumir ou admitir; saídas bit-a-bit idênticas em Windows 11, Linux e macOS.
2. **Local-First, Zero Daemon & Zero `node-gyp`:** cada invocação executa via `argv` explícito usando `node:sqlite` embutido (Node.js `>= 24.0.0`) e `web-tree-sitter` WASM *lazy-loaded* (`6` gramáticas ABI-15 MIT).
3. **Gate V9 (Independência):** zero imports de CLIs irmãs do ecossistema Olimpo (`atlas`, `themis`, `metis`, `logos`).
4. **Pureza Estrita de Canal:** comandos `--json` emitem exatamente **1 documento JSON** no canal correto (`stdout` em `0/3/4`; `stderr` em `2/5/6`) com o canal oposto vazio.
5. **Honestidade de Telemetria:** métricas indisponíveis de provedor (`cache_read`, `cache_write`, `observed`) são sempre emitidas literalmente como **`"UNKNOWN"`** — nunca fabricadas como `0`.
6. **Distribuição Limpa (`verify:pack`):** `assets/benchmarks/` é separado de `tests/fixtures/`, `context admit` exige `--providers-dir`/`--candidates` explícitos e o tarball `npm pack` é validado em instalação isolada `--omit=dev`.

---

## Camadas `L0–L3` e Orçamento de Tokens

![Janela de contexto L0-L3 e orçamento de tokens do Aether](./assets/aether-layers-budget.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

| Camada | Papel semântico | Política de confiança | Política de orçamento |
| :---: | :--- | :--- | :--- |
| **`L0`** | Evidência obrigatória e contrato da tarefa (`themis.TaskHandoff/v3`, `write_scope`, critérios de aceite, erros ativos) | Fonte confiável (`untrusted_data: false`) | **Inviolável (`mode: "full"`)**. Overflow ou conflito dispara **exit `3`**. |
| **`L1`** | Conhecimento e contratos estáveis vigentes | Proveniência preservada; contribuições externas entram como `untrusted_data: true` | Prefixo KV-Cache estável; atualização material exige renovação explícita (`prefix_renewed_material_change`). |
| **`L2`** | Contexto estruturado sob demanda | `untrusted_data: true` para providers externos e anexos do usuário | Governado por orçamento proporcional (`32k–1M`) e `relevance-d3-v1` até `soft_ceiling`. |
| **`L3`** | Cauda volátil, turnos incrementais e recortes `ctx://` | `untrusted_data: true` para candidatos externos e `ctx://` | Limitado por **`effectiveL3Budget = min(cwnd_l3, soft_ceiling - fixedTokens)`**; alvo de `D3_TCP_MICRO_FOLD`. |

---

## Plano de Controle Adaptativo (`R2 / R4.1`)

![Adaptive Context Control Plane & 3-Level KV Cache (R2 / R4.1)](./assets/aether-adaptive-aimd-cache.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

- **Reconciliação de Frescor (`GAP-01`):** `admit`, `deduplicate`, `reconcile_newer_revision`, `reject_obsolete`, `invalidate_revoked` (com cascata transitiva BFS), `block_or_reconcile_conflict` e `renew_prefix_material_change`.
- **Evolução Adaptativa (`GAP-06`):**
  - `proportional-budget.ts`: `pressureRatio` e `layerRatio` adaptáveis a janelas `32k`, `128k`, `200k` e `1M` sem dupla contagem (`per_item` XOR `global_envelope`).
  - `relevance.ts` (`relevance-d3-v1`): 10 sinais configuráveis (pesos experimentais iniciais `35/25/15/15/10`), **sempre** com pré-filtro obrigatório de escopo, autorização, confiança e `L0` antes do ranking.
  - `large-artifact.ts`: estratégias `FULL`, `SELECTIVE`, `SEQUENTIAL` e `BLOCKED` (incluindo contenção de prompt injection e bloqueio de artefato indivisível em `>= 100%` / `> availableHeadroom`).
  - `structural-chunker.ts`: chunking puro `D3` (10 tipos de fronteira) com proveniência e controle de cobertura (`processed`/`pending`/`invalidated`).

---

## Plano de Dados `CTX` e MCP Read-Only (`R3`)

![R3 CTX Data Plane (Zero node-gyp WASM) & Read-Only MCP](./assets/aether-ctx-wasm-mcp.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

- **`aether ctx read <uri> --json`:** resolve `ctx://path`, `ctx://path#symbol` e `ctx://path#L<start>-L<end>` usando `web-tree-sitter` WASM *lazy-loaded* (`TS`, `TSX`, `JS`, `Python`, `Rust`, `SQL`) com fallback estrutural puro, busca `ripgrep` + fallback Node puro e frescor por revisão Git integrado a `reconciliation.ts`.
- **`aether mcp serve --read-only`:** servidor JSON-RPC 2.0 `stdio` *opt-in* zero-dependências, sem daemon e sem rede, expondo exclusivamente `ctx_read` e `output_restore` (`limit <= 50`, `1 MiB` frame cap, escopo fixado no startup).

---

## Estratégia de Ondas e Roadmap (`R0–R5`)

| Onda | Round | Escopo Principal | Status |
| :--- | :--- | :--- | :---: |
| **Onda 1 (MVP F1-A)** | **R0** (`R0-CONTRACTS-CLI-FOUNDATION`) | Scaffold TS strict, `9` schemas `2020-12`/`R05`, CLI base (`doctor`, `describe`, `contracts validate`), fixtures e `ADR-001`/`ADR-002` | **SHIPPED** (`v0.1.0-r0`, `96.91/100 PASS`) |
| **Onda 1 (MVP F1-A)** | **R1** (`R1-CONTROL-PLANE-CORE`) | Domínio `L0–L3`, estabilidade `L0+L1`, SQLite WAL `STRICT` + CAS + `SessionMutex`, `ContextProvider`, `ADR-003`, `context admit` | **SHIPPED** (`v0.2.0-r1`, `96.00/100 PASS`) |
| **Onda 1 (MVP F1-A)** | **R2** (`R2-TCP-AIMD-OUTPUT-PLANE`) | `OutputFilter` (`Snip` XOR `RTK`), Blob Store SHA-256 atômico, índice FTS5 e controlador `TCP/AIMD + Lacuna` (`AE-02`, `AE-05`) | **SHIPPED** (`v0.3.0-r2`, `97.08/100 PASS`) |
| **Onda 1 (MVP F1-A)** | **R4** (`R4-CONTINUITY-TELEMETRY`) | `Checkpoint`/`restore` com revalidação `TaskAuthorization/v3`, telemetria NDJSON/OTel com `"UNKNOWN"` e benchmark (`AE-07`, `AE-08`) | **SHIPPED** (`v0.4.0-r4`, `96.93/100 PASS`) |
| **Onda 1.5 (Hardening)** | **R4.1** (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`) | `GAP-01..06`, reconciliação 7 estados, `cwnd_l3` efetivo + replay 5 turnos, calibração `ADR-003 v2`, 3 níveis KV Cache, `verify:pack`, motor adaptativo `D3`, `benchmark --comparative` | **SHIPPED** (`v0.4.1-r4.1`, `98.63/100 PASS`) |
| **Onda 2** | **R3** (`R3-CTX-DATA-PLANE`) | `ctx read`, `mcp serve --read-only`, `output gc` (`AE-03` — `web-tree-sitter` WASM + `rg`/Node + frescor Git + `18/18` backlog) | **SHIPPED** (`v0.5.0-r3`, `96.61/100 PASS`) |
| **Onda 2** | **R5** (`R5-HARNESS-ADAPTERS`) | `LifecycleBridge` para **GitHub Copilot**, **Antigravity**, **Codex** e **Claude** (**OpenCode** diferido; telemetria real KV Cache) | `DEFERRED / READY_FOR_DEFINE` |
