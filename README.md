# Aether CLI (`@olimpo/aether`)

CLI determinística (**D3**) de *Context Engineering* do ecossistema **Olimpo**, *local-first*, sem dependências de implementação entre CLIs irmãs (**Gate V9**) e sem addons nativos (`node-gyp`/C++).

> **Status atual:** Round 1 (`R1-CONTROL-PLANE-CORE`) **SHIPPED** (`0.2.0`, validação `96.00/100 PASS`). Round 2 (`R2-TCP-AIMD-OUTPUT-PLANE`) liberado para `/define`.

---

## Pré-requisitos

- **Node.js LTS `>= 24.0.0`** (validado em Windows 11 + Git Bash 5.3 / compatível Linux com `v24.19.0`)
- **`node:sqlite` embutido** (`DatabaseSync`, SQLite `3.53.3` com **FTS5** ativo, conforme [ADR-002](design/ADR-002-sqlite-driver-windows-node-lts.md))
- **npm** (`>= 11`, acompanha Node 24 LTS)

## Instalação e Verificação

```bash
node -v
npm ci
npm run verify:r1
npm run verify
```

O script `npm run verify:r1` executa em sequência:
1. `npm run typecheck` (`tsc --noEmit` em `src/` e `tsc -p tsconfig.test.json --noEmit` em `tests/`)
2. `npm run build` (`tsc` → `dist/`)
3. `npm run test` (`vitest run`: `9/9` suítes, `40/40` testes — `conformance`, `unit`, `property` com `fast-check` e `integration`)

O script `npm run verify` executa `typecheck`, `build`, `vitest run`, `doctor --json --strict-compile` e o smoke gate sequencial `context admit --json` (`< 500ms`).

---

## Comandos Ativos (Round 0 + Round 1)

Todos os comandos em modo `--json` utilizam `argv` explícito (zero interpolação de shell) e garantem pureza de canal (`stdout` vs. `stderr`):

```bash
# Ajuda geral, versão e ajuda por subcomando
aether --help
aether --version
aether help contracts validate
aether doctor --help

# Health check do ambiente (Node >= 24.0.0, node:sqlite/FTS5, Draft 2020-12 e $id dos schemas)
node dist/cli/bin.js doctor --json

# Health check com compilação strict completa de todos os 9 schemas via Ajv2020
node dist/cli/bin.js doctor --json --strict-compile

# Autodescrição da CLI (comandos, versões de schema e tabela canônica de exit codes)
node dist/cli/bin.js describe --json

# Listagem dos 9 contratos registrados (tabela legível ou JSON)
aether contracts list
aether contracts list --json

# Validação standalone de um payload JSON contra um schema registrado (limite <= 10 MiB)
node dist/cli/bin.js contracts validate tests/fixtures/contracts/valid/r05.envelope.v1.valid.json --schema r05.Envelope/v1 --json

# Admissão determinística de contexto L0–L3 em SQLite WAL + CAS (arquivo ou stdin, limite <= 10 MiB)
node dist/cli/bin.js context admit tests/fixtures/r1/request-valid.json --db .aether/session.db --json
node dist/cli/bin.js context admit tests/fixtures/r1/request-turn2.json --db .aether/session.db --candidates tests/fixtures/r1/candidates-l3.json --json
cat tests/fixtures/r1/request-valid.json | node dist/cli/bin.js context admit --stdin --db .aether/session.db --json
```

> Após `npm link` (ou uso via binário do pacote), os mesmos comandos podem ser invocados como `aether ...`.

---

## Roadmap da CLI

| Onda | Round | Comandos / Escopo | Status |
| :--- | :--- | :--- | :--- |
| Onda 1 (MVP F1-A) | **R0** (`R0-CONTRACTS-CLI-FOUNDATION`) | `doctor`, `describe`, `contracts validate`, 9 schemas `2020-12`/`R05`, fixtures | **SHIPPED** (`0.1.0`) |
| Onda 1 (MVP F1-A) | **R1** (`R1-CONTROL-PLANE-CORE`) | `context admit` (`AE-01`, `AE-04`, `AE-06` — `L0–L3`, estabilidade de prefixo, SQLite WAL + CAS, `ADR-003`) | **SHIPPED** (`0.2.0`) |
| Onda 1 (MVP F1-A) | **R2** (`R2-TCP-AIMD-OUTPUT-PLANE`) | `output filter\|offload\|restore`, `window inspect\|maintain` (`AE-02`, `AE-05` — Blob SHA-256, FTS5, TCP/AIMD) | `OPEN` (`/define`) |
| Onda 1 (MVP F1-A) | **R4** (`R4-CONTINUITY-TELEMETRY`) | `session checkpoint\|restore`, `benchmark run` (`AE-07`, `AE-08` — revogação, NDJSON/OTel, `"UNKNOWN"`) | `LOCKED` |
| Onda 2 | **R3** (`R3-CTX-DATA-PLANE`) | `ctx read` + MCP read-only (`AE-03` — `ripgrep` + `Tree-sitter`) | `DEFERRED` |
| Onda 2 | **R5** (`R5-HARNESS-ADAPTERS`) | `LifecycleBridge` para hosts reais (`GitHub Copilot`, `Antigravity`, `Codex`, `Claude`; `OpenCode` diferido) | `DEFERRED` |

---

## Contrato de Exit Codes e Pureza de Canal (`ADR-001`)

| Exit Code | Símbolo | `stdout` | `stderr` | Semântica |
| :---: | :--- | :---: | :---: | :--- |
| `0` | `OK` | 1 JSON | vazio | Sucesso |
| `2` | `INVALID_SCHEMA_OR_ARGS` | vazio | 1 JSON | Erro de processo: schema/versão incompatível, payload inválido, arquivo `> 10 MiB` ou argumentos inválidos |
| `3` | `BLOCKED_REQUIRED_CONTEXT` | 1 JSON | vazio | Decisão de domínio: `L0` excede orçamento `B` ou referência obrigatória ausente |
| `4` | `CAS_REVISION_CONFLICT` | 1 JSON | vazio | Decisão de domínio: `expected_revision` divergente |
| `5` | `PROVIDER_UNAVAILABLE` | vazio | 1 JSON | Erro de processo: provider obrigatório indisponível |
| `6` | `OPERATIONAL_FAILURE` | vazio | 1 JSON | Erro de processo: Node `< 24.0.0`, `manifest.yaml` inválido, erro de I/O ou falha interna |

---

## Contratos JSON Schema Draft `2020-12` (`contracts/`)

Todos os 9 schemas utilizam `additionalProperties: false`, `$schema` Draft `2020-12` e validação strict via `Ajv2020` + `ajv-formats` (`date-time`, `uri`):

| ID Canônico | Arquivo | Produtor → Consumidor |
| :--- | :--- | :--- |
| `r05.Envelope/v1` | `contracts/r05.envelope.v1.schema.json` | `any` → `olimpo` |
| `aether.ContextRequest/v1` | `contracts/aether.context-request.v1.schema.json` | `harness` → `aether` |
| `aether.ContextProjection/v1` | `contracts/aether.context-projection.v1.schema.json` | `aether` → `harness` |
| `aether.HookEnvelope/v1` | `contracts/aether.hook-envelope.v1.schema.json` | `harness` → `aether` |
| `aether.MetricEvent/v1` | `contracts/aether.metric-event.v1.schema.json` | `aether` → `telemetry` |
| `themis.TaskHandoff/v3` | `contracts/external/themis.task-handoff.v3.schema.json` | `themis` → `aether` |
| `themis.TaskAuthorization/v3` | `contracts/external/themis.task-authorization.v3.schema.json` | `themis` → `aether` |
| `metis.Contribution/v1` | `contracts/external/metis.contribution.v1.schema.json` | `metis` → `aether` |
| `logos.OntologyProjection/v1` | `contracts/external/logos.ontology-projection.v1.schema.json` | `logos` → `aether` |

---

## Estrutura do Repositório

```text
aether/
├── contracts/                  # 9 schemas JSON Schema Draft 2020-12 (r05, aether.*, external/*)
├── src/
│   ├── domain/                 # Núcleo puro (layers, token-budget, prefix-stability)
│   ├── ports/                  # Ports hexagonais (TokenCounter, ContextProvider, SqliteStorePort)
│   ├── adapters/               # token-counter (ADR-003), sqlite (WAL/STRICT/probe), fixture-providers
│   ├── application/            # Casos de uso (session-mutex, discover, compose, admit)
│   ├── cli/                    # Entrypoint argv (bin.ts, index.ts) e comandos (doctor, describe, contracts, context-admit, help)
│   └── contracts/              # Exit codes/redaction, SchemaRegistry/manifest e validator Ajv2020
├── tests/
│   ├── conformance/            # Conformidade Ajv2020 strict e rejeição de versão incompatível
│   ├── fixtures/               # Fixtures R0 + r1/ (requests, candidatos, casos negativos/untrusted)
│   ├── integration/            # Fluxos end-to-end (context admit, CAS, stdin, escopo, exit codes)
│   ├── property/               # Testes property-based com fast-check (numRuns: 100)
│   └── unit/                   # Testes de domínio, SQLite WAL, CLI, exit codes e isolamento V9
├── design/                     # ROUND_CONTROL.md e ADRs (ADR-001, ADR-002, ADR-003)
├── .agents/sdd/                # Artefatos SDD (features/, reports/, archive/, templates/)
├── manifest.yaml               # Manifesto único de runtime, comandos, contratos e exit codes
├── tsconfig.json               # TypeScript strict ESM (NodeNext) para src/
├── tsconfig.test.json          # Typecheck strict para tests/
└── vitest.config.ts            # Configuração do runner Vitest
```

---

## Framework de Qualidade (`pre-commit` & `CHANGELOG.md`)

O repositório utiliza [`pre-commit`](https://pre-commit.com/) (configurado em `.pre-commit-config.yaml`), [`CHANGELOG.md`](CHANGELOG.md) no padrão **Keep a Changelog 1.1.0 + SemVer 2.0.0** e normalização `LF`/UTF-8 (`.editorconfig` + `.gitattributes`).

```bash
# Instalar pre-commit isolado via uv (recomendado — sem pip global)
uv tool install pre-commit

# Ativar hooks pre-commit, commit-msg e pre-push no repositório local
npm run hooks:install

# Rodar todos os hooks em todos os arquivos
npm run hooks:run

# Validar formato do CHANGELOG.md e gerar rascunho desde a última tag
npm run changelog:check
npm run changelog:draft
```

- **`pre-commit`:** higiene de arquivos (exceto logs em `tests/fixtures/outputs/*.log`), `check-yaml`, `check-json`, `check-merge-conflict`, `check-added-large-files` (`<= 500 KB`), `detect-private-key`, `aether-secret-scan`, `aether-changelog-check`, `aether-typecheck` (`src/` + `tests/`) e `aether-conformance` (Ajv `2020-12`).
- **`commit-msg`:** valida **Conventional Commits** (`feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`).
- **`pre-push`:** executa o gate completo `node scripts/run-gate.mjs verify` (`typecheck`, `build`, `vitest run` e `doctor --json --strict-compile`).

---

## Scripts `npm`

| Script | Finalidade |
| :--- | :--- |
| `npm run build` | Compila `src/` para `dist/` via `tsc` |
| `npm run typecheck` | Executa `tsc --noEmit` em `src/` e `tests/` |
| `npm run test` | Executa todas as suítes Vitest |
| `npm run test:conformance` | Executa apenas `tests/conformance` |
| `npm run test:unit` | Executa apenas `tests/unit` |
| `npm run test:property` | Executa apenas `tests/property` |
| `npm run fixtures:generate` | Regenera os logs determinísticos em `tests/fixtures/outputs/` |
| `npm run verify:r0` | Gate completo do Round 0 (`typecheck && build && test`) |
| `npm run verify:r1` | Gate completo do Round 1 (`typecheck && build && test`) |
| `npm run verify` | Gate portável completo (`typecheck`, `build`, `vitest`, `doctor --json --strict-compile` e `context admit` `< 500ms`) |
| `npm run changelog:check` | Valida `CHANGELOG.md` (Keep a Changelog 1.1.0 + SemVer 2.0.0) |
| `npm run changelog:draft` | Gera rascunho de changelog a partir dos commits desde a última tag |
| `npm run hooks:install` | Instala os hooks `pre-commit`, `commit-msg` e `pre-push` |
| `npm run hooks:run` | Executa todos os hooks do `pre-commit` sobre todos os arquivos |

---

## Documentação e Governança

- [Changelog (`CHANGELOG.md`)](CHANGELOG.md)
- [Configuração `pre-commit` (`.pre-commit-config.yaml`)](.pre-commit-config.yaml)
- [Round Control (R0–R5)](design/ROUND_CONTROL.md)
- [ADR-001 — Envelope `R05` local e tabela de exit codes](design/ADR-001-r05-envelope-and-exit-codes.md)
- [ADR-002 — Driver SQLite WAL + FTS5 em Windows 11 / Node LTS](design/ADR-002-sqlite-driver-windows-node-lts.md)
- [ADR-003 — `TokenCounter` determinístico por perfil de modelo](design/ADR-003-deterministic-token-counter.md)
- [Runbook operacional do Round 0](.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md)
- [Relatório de Ship do Round 0](.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/SHIPPED_2026-12-22.md)
- [Runbook operacional do Round 1](.agents/sdd/archive/R1-CONTROL-PLANE-CORE/RUNBOOK_R1_CONTROL_PLANE_CORE.md)
- [Relatório de Ship do Round 1](.agents/sdd/archive/R1-CONTROL-PLANE-CORE/SHIPPED_2026-12-22.md)
