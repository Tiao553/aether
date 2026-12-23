# Arquitetura

O Aether adota **arquitetura hexagonal estrita (`Ports & Adapters`)** para manter o domínio de engenharia de contexto 100% puro, testável por propriedades (`fast-check`) e completamente independente de `node:sqlite`, filesystem ou CLIs irmãs.

![Arquitetura Hexagonal D3 do Aether](./assets/aether-architecture-hexagonal.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

---

## Camadas e Fronteiras de Módulo

```mermaid
flowchart TB
  CLI["src/cli/ (bin, index, commands/*)"] --> APP["src/application/ (admit, compose, discover, session-mutex)"]
  CLI --> CTR["src/contracts/ (validator, registry, exit-codes)"]
  APP --> DOM["src/domain/ (layers, token-budget, prefix-stability)"]
  APP --> PORTS["src/ports/ (TokenCounter, ContextProvider, SqliteStorePort)"]
  AD_TC["src/adapters/token-counter/calibrated-lexical.ts"] -.->|implementa| PORTS
  AD_DB["src/adapters/sqlite/{schema,sqlite-store,probe}.ts"] -.->|implementa| PORTS
  AD_FX["src/adapters/fixture-providers/fixture-providers.ts"] -.->|implementa| PORTS
```

| Camada | Módulos | Responsabilidade | Regra de dependência |
| :--- | :--- | :--- | :--- |
| **Domínio (`src/domain/`)** | `layers.ts`, `token-budget.ts`, `prefix-stability.ts` | Hierarquia `L0–L3`, escopo, confiança, cálculo de orçamento e estabilidade byte/ordem de prefixo | Zero imports de `node:sqlite`, `node:fs`, `src/adapters/` ou `src/cli/` |
| **Ports (`src/ports/`)** | `token-counter.ts`, `context-provider.ts`, `sqlite-store.ts` | Contratos TypeScript de saída/infraestrutura | Apenas tipos de domínio e contratos |
| **Aplicação (`src/application/`)** | `session-mutex.ts`, `discover.ts`, `compose.ts`, `admit.ts` | Mutex FIFO por `session_id`, coleta de providers, composição de camadas e transação CAS | Depende apenas de `src/domain/`, `src/ports/` e `src/contracts/` |
| **Adapters (`src/adapters/`)** | `token-counter/`, `sqlite/`, `fixture-providers/` | Implementações concretas (`ADR-003`, `node:sqlite` WAL `STRICT`, providers simulados) | **Único** local permitido para importar `node:sqlite` |
| **Contratos (`src/contracts/`)** | `validator.ts`, `registry.ts`, `exit-codes.ts` | Validação `Ajv2020` strict, carregamento seguro do `manifest.yaml`, exit codes e *redaction* | Sem dependência de `src/application/` ou `src/adapters/` |
| **CLI (`src/cli/`)** | `bin.ts`, `index.ts`, `commands/*` | Roteamento *lazy* (`dynamic import`), parsing por `argv`, pureza `stdout`/`stderr` | Injeta adapters concretos em runtime |

> **Isolamento estático de `node:sqlite`:** `doctor.ts` delega a checagem de versão/FTS5 para `src/adapters/sqlite/probe.ts`, e a suíte `tests/unit/sqlite-store.test.ts` verifica por varredura estática que **nenhum arquivo fora de `src/adapters/sqlite/`** importa `node:sqlite`.

---

## Fórmulas de Orçamento e Estabilidade de Prefixo (`AE-01`)

Em [`src/domain/token-budget.ts`](https://github.com/Tiao553/aether/blob/master/src/domain/token-budget.ts):

- `input_limit` inteiro `>= 1024`, `output_reserve` inteiro `>= 0`, `lacuna_ratio` finito em `[0.05, 0.8]`.
- **`available_b`** `= input_limit - output_reserve` (se `<= 0`, lança `InvalidBudgetError` → **exit `2`**).
- **`lacuna_target`** `= Math.floor(available_b * lacuna_ratio)`.
- **`soft_ceiling`** `= available_b - lacuna_target`.
- **`lacuna_free_tokens`** `= Math.max(0, available_b - used_tokens)`.

Em `src/domain/prefix-stability.ts`:

- **`compareCodeUnits(a, b)`:** ordenação determinística por *code units* UTF-16 (evita divergências de locale entre Windows/Linux causadas por `localeCompare()`).
- **`canonicalJson(value)`:** serialização JSON recursiva com chaves ordenadas e `undefined` em arrays normalizado para `'null'`.
- **`prefix_digest`:** SHA-256 sobre os bytes canônicos do prefixo `L0+L1`, garantindo detecção exata de mutação ou reordenação.

---

## Persistência SQLite WAL `STRICT` (`AE-06` / `ADR-002`)

Implementada em `src/adapters/sqlite/schema.ts` e `sqlite-store.ts` com `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, FTS5 ativo, zero `ExperimentalWarning` em Node.js `v24.19.0`):

| Tabela (`STRICT`) | Chave Primária / Constraints | Finalidade |
| :--- | :--- | :--- |
| **`sessions`** | `PRIMARY KEY (session_id)`, `CHECK (revision >= 0)`, índice `(workspace_id, project_id)` | Metadados de sessão, escopo, revisão atual, `window_state` e `prefix_digest` |
| **`context_items`** | `PRIMARY KEY (session_id, item_id)`, FK `sessions`, índice `(session_id, layer, position)` | Itens admitidos com proveniência (`producer`, `origin`, `source_revision`, `digest`, `untrusted_data`, `admitted_revision`) |
| **`projections`** | `PRIMARY KEY (projection_id)`, `UNIQUE (session_id, revision)`, índice `(request_id)` | Auditoria imutável de projeções emitidas e métricas de orçamento |

**Detalhes críticos de engenharia em Windows 11 / Node `v24.19.0`:**

- **Chave composta `(session_id, item_id)`:** evita prefixação sintética de `item_id` no insert e preserva identidade/digest exatos entre turnos (`rev 1 → 2`).
- **Abertura *lazy* (`{ lazy: true }`):** leituras usam `ensureOpen(false)` para não criar arquivos `.db` órfãos quando a operação falha com exit `2/3/4/5`.
- **Transação e rollback seguro:** escrita usa `BEGIN IMMEDIATE` e verifica `db.isTransaction` antes do `ROLLBACK`. Em caso de erro no construtor após abrir o handle, `db.close()` é chamado no `catch`.
- **Ausência de `StatementSync.close()`:** probe empírico em Node `v24.19.0` confirmou `StatementSync.prototype.close` inexistente (`hasStmtClose: false`); apenas `db.close()` é invocado.

---

## `TokenCounter` Determinístico `D3` (`ADR-003`)

O adapter padrão `CalibratedLexicalTokenCounter` (`strategyId = 'calibrated-lexical-v1'`) em `src/adapters/token-counter/calibrated-lexical.ts` substitui pacotes BPE pesados (como `gpt-tokenizer`/`js-tiktoken`, que adicionam tabelas multi-MB ao cold start e ainda são aproximações para modelos não-OpenAI):

- Zero dependências extras de runtime, zero rede e execução `< 1ms`.
- Overhead estrutural fixo por item em `countStructured()`: **`ITEM_FRAMING_TOKENS = 4`**.
- Multiplicadores conservadores calibrados por família (`model_profile.id.toLowerCase()`):

| Padrão de `model_profile.id` | Família de referência | Multiplicador |
| :--- | :--- | :---: |
| contém `claude` | Anthropic | `1.12` |
| `gpt-4o`, `gpt-4.1`, `gpt-5`, `o1`, `o3`, `o4`, `o200k` | OpenAI `o200k` | `1.05` |
| `gpt-4`, `gpt-3.5`, `cl100k` | OpenAI `cl100k` | `1.08` |
| contém `gemini` | Google Gemini | `1.10` |
| Demais perfis (`default`) | Conservador | `1.15` |

---

## Registro de ADRs

| ADR | Título | Round | Status |
| :--- | :--- | :---: | :---: |
| [ADR-001](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md) | Envelope comum `R05` local e tabela de exit codes | `R0` | `ACCEPTED` |
| [ADR-002](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md) | Driver SQLite WAL + FTS5 em Windows 11 / Node LTS | `R0` / `R1` | `ACCEPTED` |
| [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) | `TokenCounter` determinístico `D3` por perfil de modelo | `R1` | `ACCEPTED` |
| `ADR-004` | `OutputFilter` (`Snip` XOR `RTK`) e escrita atômica NTFS/POSIX | `R2` | `PLANNED` |
| `ADR-005` | `COMPACTION` D3 puro no MVP vs. extensão D2 futura | `R2` / `R4` | `PLANNED` |
| `ADR-006` | Seleção do 1º host piloto (`Copilot`, `Antigravity`, `Codex`, `Claude`; `OpenCode` diferido) | `R5` | `PLANNED` |
