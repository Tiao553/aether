# Aether CLI — Documentação Oficial

<p align="center">
  <img src="./assets/aether-hero.jpg" alt="Aether CLI — Olimpo Context Control Plane" width="100%" />
</p>

**Aether CLI (`@olimpo/aether`)** é o plano de controle determinístico (**`D3`**) de *Context Engineering* do ecossistema **Olimpo**. Opera em modo *local-first* sobre Node.js LTS `>= 24.0.0`, sem daemon residente, sem addons nativos C++ e com isolamento total em relação às CLIs irmãs (**Gate V9**).

> **Versão publicada:** `0.2.0-r1` — **Round 0** (`R0-CONTRACTS-CLI-FOUNDATION`, `96.91/100 PASS`) e **Round 1** (`R1-CONTROL-PLANE-CORE`, `96.00/100 PASS`) entregues e verificados (`40/40` testes em `9/9` suítes).

---

## Mapa da Documentação

| Guia | O que você encontra |
| :--- | :--- |
| [Visão Geral](overview.md) | Propósito do Aether, problemas resolvidos, camadas `L0–L3`, orçamento e roadmap (`R0–R5`) |
| [Guia de Uso](usage.md) | Pré-requisitos, instalação, referência completa de comandos CLI, exemplos reais (`file` e `-`), exit codes e troubleshooting |
| [Arquitetura](architecture.md) | Arquitetura hexagonal (`D3`), fórmulas de orçamento, estabilidade de prefixo `L0+L1`, esquema SQLite WAL `STRICT`, `ADR-003` e índice de ADRs |
| [Fluxos e Concorrência](flows.md) | 5 diagramas Mermaid detalhando pipeline de admissão, árvore de exit codes, CAS/mutex FIFO, estabilidade multi-turno e contenção *untrusted* |
| [Contratos e Segurança](contracts-and-security.md) | Os 9 schemas JSON Schema Draft `2020-12`, envelope `r05.Envelope/v1`, modelo de ameaças, *redaction* e Gate V9 |
| [Catálogo de Assets Visuais](assets/ASSETS.md) | Índice dos diagramas arquiteturais gerados via **Nano Banana** |

---

## Índice Visual (Nano Banana)

| Diagrama | Conceito ilustrado | Página principal |
| :--- | :--- | :--- |
| `aether-hero.jpg` | Camadas `L0–L3` convergindo no núcleo `D3 · WAL + CAS` | [Início](index.md) |
| `aether-layers-budget.jpg` | Janela `available_b`, `soft_ceiling`, `lacuna_target`, `output_reserve` e bloqueio `L0 > B` | [Visão Geral](overview.md) |
| `aether-architecture-hexagonal.jpg` | Núcleo puro, anel `Application`, ports hexagonais e adapters (`ADR-002`/`ADR-003`) | [Arquitetura](architecture.md) |
| `aether-admit-flow.jpg` | Pipeline `aether context admit --json`, ramificações de exit code `0/2/3/4/5/6` e abertura *lazy* do SQLite | [Fluxos e Concorrência](flows.md) |

---

## Decisões Arquiteturais (ADRs)

- [`ADR-001` — Envelope comum `R05` local e tabela de exit codes](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md) (`Accepted`)
- [`ADR-002` — Driver SQLite WAL + FTS5 em Windows 11 / Node LTS](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md) (`Accepted`)
- [`ADR-003` — `TokenCounter` determinístico `D3` por perfil de modelo](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) (`Accepted`)
