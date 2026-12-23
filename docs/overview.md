# Visão Geral

## O que é o Aether CLI e por que existe

Agentes de engenharia de software falham de formas previsíveis quando a montagem da janela de contexto é feita por concatenação *ad-hoc*. O **Aether CLI** transforma a gestão de contexto em um **plano de controle determinístico (`D3`)**, resolvendo quatro modos clássicos de falha:

| Problema sem controle | Como o Aether resolve |
| :--- | :--- |
| **Perda silenciosa de contexto crítico (`L0`)** | `L0` é inviolável (`mode: "full"`). Se `tokens(L0) > available_b` ou faltar uma referência obrigatória, o comando falha explicitamente com **exit `3`** (`BLOCKED_REQUIRED_CONTEXT`), sem gravar mutação parcial. |
| **Invalidação recorrente de KV Cache** | Itens `L0` e `L1` recebem ordenação canônica UTF-16 (`compareCodeUnits`) e serialização determinística (`canonicalJson`), mantendo o prefixo `L0+L1` byte-a-byte e ordem-estável (`prefix_digest` SHA-256) entre turnos. |
| **Concorrência e *lost updates* em sessões** | Um **writer único** combina `SessionMutex` FIFO por `session_id` com transação `BEGIN IMMEDIATE` e controle otimista **CAS (`expected_revision`)**. Divergências retornam **exit `4`** (`CAS_REVISION_CONFLICT`). |
| **Vazamento *cross-project* e *prompt injection*** | Contribuições externas (`Metis`, `Logos`, `Candidates`) são marcadas como `untrusted_data: true`, nunca promovidas a `L0` e isoladas em duas camadas por `(workspace_id, project_id)`. Itens `revoked` são rejeitados antes da admissão. |

---

## Princípios Fundamentais

1. **Determinismo `100% D3` no MVP:** zero chamadas LLM para resumir ou decidir admissão; saídas bit-a-bit idênticas para a mesma entrada em Windows 11, Linux e macOS.
2. **Local-First & Zero Daemon:** cada invocação executa em `< 500ms` via `argv` explícito, usando `node:sqlite` embutido no Node.js `>= 24.0.0` (sem `node-gyp`/addons nativos).
3. **Gate V9 (Independência):** o Aether não importa código nem internals de CLIs irmãs do ecossistema Olimpo (`atlas`, `themis`, `metis`, `logos`).
4. **Pureza Estrita de Canal:** comandos `--json` emitem exatamente **1 documento JSON** no canal correto (`stdout` em `0/3/4`; `stderr` em `2/5/6`) com o canal oposto vazio.
5. **Lazy DB Guarantee:** caminhos novos de banco SQLite não geram arquivos `.db` órfãos quando a requisição falha com exit `2`, `3`, `4` ou `5`.

---

## Camadas `L0–L3` e Orçamento de Tokens

![Janela de contexto L0-L3 e orçamento de tokens do Aether](./assets/aether-layers-budget.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

| Camada | Papel semântico | Política de confiança | Política de orçamento |
| :---: | :--- | :--- | :--- |
| **`L0`** | Evidência obrigatória e contrato da tarefa (`themis.TaskHandoff/v3`, `write_scope`, critérios de aceite, erros ativos) | Fonte confiável (`untrusted_data: false`) | **Inviolável (`mode: "full"`)**. Overflow dispara **exit `3`**. |
| **`L1`** | Conhecimento e contratos estáveis vigentes | Proveniência preservada; contribuições externas entram como `untrusted_data: true` | Prefixo KV-Cache estável. Reavalia teto `available_b` se o modelo encolher (`cache_prefix_intact: false`). |
| **`L2`** | Contexto estruturado sob demanda | `untrusted_data: true` para providers externos | Admitido até `soft_ceiling` (`available_b - lacuna_target`). |
| **`L3`** | Cauda volátil e turnos incrementais | `untrusted_data: true` para candidatos externos | Absorve pressão de janela preservando o prefixo `L0+L1`. |

```mermaid
flowchart LR
  IN["input_limit"] --> RES["output_reserve (reservado)"]
  IN --> B["available_b = input_limit - output_reserve"]
  B --> SC["soft_ceiling = available_b - lacuna_target"]
  B --> LAC["lacuna_target = floor(available_b * lacuna_ratio)"]
  SC --> L0["L0 Inviolável"]
  SC --> L1["L1 Prefixo Estável"]
  SC --> L2["L2 Estruturado"]
  SC --> L3["L3 Cauda Volátil"]
```

---

## Estratégia de Ondas e Roadmap (`R0–R5`)

| Onda | Round | Escopo Principal | Status |
| :--- | :--- | :--- | :---: |
| **Onda 1 (MVP F1-A)** | **R0** (`R0-CONTRACTS-CLI-FOUNDATION`) | Scaffold TS strict, 9 schemas `2020-12`/`R05`, CLI base (`doctor`, `describe`, `contracts validate`), fixtures e `ADR-001`/`ADR-002` | **SHIPPED (`0.1.0`)** |
| **Onda 1 (MVP F1-A)** | **R1** (`R1-CONTROL-PLANE-CORE`) | Domínio `L0–L3`, estabilidade `L0+L1`, SQLite WAL `STRICT` + CAS + `SessionMutex`, `ContextProvider`, `ADR-003`, `context admit` | **SHIPPED (`0.2.0`)** |
| **Onda 1 (MVP F1-A)** | **R2** (`R2-TCP-AIMD-OUTPUT-PLANE`) | `OutputFilter` (`Snip` XOR `RTK`), Blob Store SHA-256 atômico, índice FTS5 e controlador `TCP/AIMD + Lacuna` (`AE-02`, `AE-05`) | `OPEN (/define)` |
| **Onda 1 (MVP F1-A)** | **R4** (`R4-CONTINUITY-TELEMETRY`) | `Checkpoint`/`restore` com revalidação `TaskAuthorization/v3`, telemetria NDJSON/OTel com `"UNKNOWN"` e benchmark (`AE-07`, `AE-08`) | `LOCKED` |
| **Onda 2** | **R3** (`R3-CTX-DATA-PLANE`) | `ctx read` (`ripgrep` + `Tree-sitter`) e interface MCP read-only opcional (`AE-03`) | `DEFERRED` |
| **Onda 2** | **R5** (`R5-HARNESS-ADAPTERS`) | `LifecycleBridge` para **GitHub Copilot**, **Antigravity**, **Codex** e **Claude** (**OpenCode** diferido no momento) | `DEFERRED` |
