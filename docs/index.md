# Aether CLI — Documentação Oficial

<p align="center">
  <img src="./assets/aether-hero.jpg" alt="Aether CLI — Olimpo Context Control Plane" width="100%" />
</p>

**Aether CLI (`@olimpo/aether`)** é o plano de controle e de dados `CTX` determinístico (**`D3`**) de *Context Engineering* do ecossistema **Olimpo**. Opera em modo *local-first* sobre Node.js LTS `>= 24.0.0`, sem daemon residente, sem addons nativos C++ (`node-gyp`) e com isolamento total em relação às CLIs irmãs (**Gate V9**).

> **Versão publicada:** **`0.5.0-r3`** — **Onda 1 (MVP F1-A: `R0`, `R1`, `R2`, `R4`)**, **Onda 1.5 (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`, `98.63/100 PASS`)** e **`R3-CTX-DATA-PLANE` (`AE-03`, `96.61/100 PASS`)** entregues e verificados (`36/36` suítes, `150/150` testes, `14` schemas Draft `2020-12`, `verify:pack` `13/13` grupos CLI + `6` `.wasm`). Próximo opcional na Onda 2: **`R5-HARNESS-ADAPTERS`** (`READY_FOR_DEFINE`).

---

## Mapa da Documentação

| Guia | O que você encontra |
| :--- | :--- |
| [Visão Geral](overview.md) | Propósito do Aether, problemas resolvidos, camadas `L0–L3`, controle adaptativo `R4.1`, plano `CTX`/`MCP` `R3` e roadmap (`R0–R5`) |
| [Guia de Uso](usage.md) | Pré-requisitos, instalação, referência completa dos `13` grupos CLI (`0.5.0-r3`), exemplos Bash/PowerShell, `verify:pack`, `calibrate:tokens`, exit codes e troubleshooting |
| [Arquitetura](architecture.md) | Arquitetura hexagonal (`D3`), fórmulas, reconciliação 7 estados, SQLite WAL `STRICT` (`6` tabelas + `FTS5`), `ADR-003 v2`, plano `CTX` WASM (`ADR-009`) e índice de ADRs |
| [Fluxos e Concorrência](flows.md) | 8 diagramas detalhando admissão, exit codes, CAS/mutex FIFO, prefixo multi-turno, contenção *untrusted*, `TCP/AIMD` + 3 níveis KV Cache, `checkpoint/restore` e `CTX`/MCP |
| [Contratos e Segurança](contracts-and-security.md) | Os `14` schemas JSON Schema Draft `2020-12` (`9` congelados R0 + `4` R4.1 + `1` R3), modelo de ameaças, *dangling symlinks*, UNC, *redaction*, MCP read-only e Gate V9 |
| [Catálogo de Assets Visuais](assets/ASSETS.md) | Índice dos `6` diagramas arquiteturais gerados via **Nano Banana** |

---

## Índice Visual (Nano Banana)

| Diagrama | Conceito ilustrado | Página principal |
| :--- | :--- | :--- |
| `aether-hero.jpg` | Camadas `L0–L3` convergindo no núcleo `D3 · WAL + CAS` | [Início](index.md) |
| `aether-layers-budget.jpg` | Janela `available_b`, `soft_ceiling`, `lacuna_target`, `output_reserve` e bloqueio `L0 > B` | [Visão Geral](overview.md) |
| `aether-architecture-hexagonal.jpg` | Arquitetura hexagonal completa `v0.5.0-r3` (`8` ports, `10` casos de uso, adapters `WASM`/`MCP`) | [Arquitetura](architecture.md) |
| `aether-admit-flow.jpg` | Pipeline `aether context admit --json`, ramificações de exit code `0/2/3/4/5/6` e abertura *lazy* do SQLite | [Fluxos e Concorrência](flows.md) |
| `aether-adaptive-aimd-cache.jpg` | Reconciliação 7 estados, orçamento proporcional, `TCP/AIMD` efetivo e 3 níveis de KV Cache (`R2 / R4.1`) | [Fluxos e Concorrência](flows.md) |
| `aether-ctx-wasm-mcp.jpg` | Plano de dados `CTX` zero-`node-gyp` (`web-tree-sitter` WASM + `rg`/Node + Git) e MCP read-only (`R3`) | [Arquitetura](architecture.md) |

---

## Decisões Arquiteturais & Pesquisas (`design/`)

- [`ADR-001` — Envelope comum `R05` local e tabela de exit codes](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md) (`Accepted`)
- [`ADR-002` — Driver SQLite WAL + FTS5 em Windows 11 / Node LTS](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md) (`Accepted`)
- [`ADR-003` — `TokenCounter` determinístico `D3` calibrado (`v2`)](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) (`Accepted — Calibrated R4.1`)
- [`ADR-004` — `OutputFilter` (`Snip` XOR `RTK`) e Blob Store atômico NTFS/POSIX](https://github.com/Tiao553/aether/blob/master/design/ADR-004-output-filter-and-atomic-blob-store.md) (`Accepted`)
- [`ADR-005` — `COMPACTION` `D3` puro no MVP vs. extensão `D2` futura](https://github.com/Tiao553/aether/blob/master/design/ADR-005-d3-compaction-seam.md) (`Accepted`)
- [`ADR-007` — Reconciliação, Invalidação Transacional e Estabilidade Materializada](https://github.com/Tiao553/aether/blob/master/design/ADR-007-reconciliation-invalidation-and-materialized-stability.md) (`Accepted`)
- [`ADR-008` — Orçamento Proporcional, Relevância Determinística e Artefatos Extensos](https://github.com/Tiao553/aether/blob/master/design/ADR-008-proportional-budget-relevance-and-large-artifacts.md) (`Accepted`)
- [`ADR-009` — Plano de Dados `CTX` Zero-`node-gyp` (`web-tree-sitter` WASM + `rg`/Node + MCP read-only)](https://github.com/Tiao553/aether/blob/master/design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) (`Accepted`)
- [`CAPABILITY_MATRIX_HOSTS.md` — Matriz de capacidades de hosts e telemetria](https://github.com/Tiao553/aether/blob/master/design/CAPABILITY_MATRIX_HOSTS.md)
- [`SCIENTIFIC_REFERENCES_ASSESSMENT.md` — Avaliação crítica de artigos, docs oficiais e implementações](https://github.com/Tiao553/aether/blob/master/design/SCIENTIFIC_REFERENCES_ASSESSMENT.md)
