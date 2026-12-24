<p align="center">
  <img src="docs/assets/aether-hero.jpg" alt="Aether CLI — Olimpo Context Control Plane" width="100%" />
</p>

<h1 align="center">Aether CLI (<code>@olimpo/aether</code>)</h1>

<p align="center">
  CLI determinística (<strong>D3</strong>) de <em>Context Engineering</em> do ecossistema <strong>Olimpo</strong>.<br />
  Camadas <code>L0–L3</code> invioláveis, estabilidade byte/ordem de prefixo para KV Cache e persistência transacional SQLite WAL + CAS — <em>local-first</em>, sem daemon e sem addons nativos.
</p>

<p align="center">
  <a href="https://github.com/Tiao553/aether/actions/workflows/ci.yml"><img src="https://github.com/Tiao553/aether/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/Tiao553/aether/actions/workflows/docs.yml"><img src="https://github.com/Tiao553/aether/actions/workflows/docs.yml/badge.svg" alt="Docs (GitHub Pages)" /></a>
  <img src="https://img.shields.io/badge/version-0.5.0--r3-22d3ee?style=flat" alt="Version 0.5.0-r3" />
  <img src="https://img.shields.io/badge/node-%3E%3D24.0.0-10b981?style=flat&logo=node.js&logoColor=white" alt="Node.js >= 24.0.0" />
  <img src="https://img.shields.io/badge/determinism-D3-f59e0b?style=flat" alt="Determinism D3" />
  <img src="https://img.shields.io/badge/tests-150%2F150%20pass-10b981?style=flat" alt="Tests 150/150 pass" />
  <img src="https://img.shields.io/badge/su%C3%ADtes-36%2F36-10b981?style=flat" alt="36/36 suítes" />
</p>

---

> **Status atual:** **Onda 1 (MVP F1-A), Onda 1.5 (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`, `98.63/100 PASS`) e `R3-CTX-DATA-PLANE` (`AE-03`, `96.61/100 PASS`) SHIPPED (`v0.5.0-r3`)!** Round 0 (`96.91/100`), Round 1 (`96.00/100`), Round 2 (`97.08/100`), Round 4 (`96.93/100`), Round 4.1 (`98.63/100`) e Round 3 (`96.61/100`, `150/150` testes, `36/36` suítes, `14` schemas, `verify:pack` `13/13` grupos CLI + `6` `.wasm`) estão entregues. Próximo opcional na Onda 2: **`R5-HARNESS-ADAPTERS`** (`DEFERRED` / `READY_FOR_DEFINE`).
> **Documentação completa:** [docs/index.md](docs/index.md) · **Site GitHub Pages:** [tiao553.github.io/aether](https://tiao553.github.io/aether/) *(ilustrações geradas com **Nano Banana**, catalogadas em [docs/assets/ASSETS.md](docs/assets/ASSETS.md))*.

---

## O que é o Aether CLI e o que ele faz

Quando agentes de código montam janelas de contexto de forma *ad-hoc*, quatro falhas se repetem: **perda silenciosa de requisitos obrigatórios (`L0`)**, **invalidação frequente de KV Cache**, ***lost updates* em escritas concorrentes** e **vazamento *cross-project* / *prompt injection***.

O **Aether CLI** entrega um **plano de controle 100% determinístico (`D3`)** em TypeScript strict ESM sobre **Node.js `>= 24.0.0`** e **`node:sqlite` embutido** (`DatabaseSync`, SQLite `3.53.3` + FTS5):

- **Camadas `L0–L3`, reconciliação e orçamento adaptativo (`AE-01` / `R4.1`):** calcula `available_b`, `lacuna_target`, `soft_ceiling` e orçamento proporcional (`32k–1M`), reconcilia revisões/revogações em 7 estados (`reconciliation.ts`), impõe `effectiveL3Budget = min(cwnd_l3, soft_ceiling - fixedTokens)` + ranking determinístico `relevance-d3-v1`, garante `L0` inviolável (`mode: "full"`; overflow retorna **exit `3`**) e formaliza 3 níveis de estabilidade de prefixo (`Internal`, `Materialized`, `Provider Cache: "UNKNOWN"`).
- **Persistência SQLite WAL `STRICT` + writer único CAS (`AE-06`):** `SqliteStorePort` com `SessionMutex` FIFO unificado em `session_id`, `BEGIN IMMEDIATE`, `expected_revision` (conflito retorna **exit `4`**), migração aditiva idempotente (`PRAGMA table_info`) e abertura *lazy* (zero `.db` órfão em exit `2/3/4/5`).
- **Providers isolados e contenção *untrusted* (`AE-04`):** consome e valida `themis.TaskHandoff/v3`, `metis.Contribution/v1`, `logos.OntologyProjection/v1` e candidatos opcionais via flags explícitas (`--providers-dir` / `--candidates`), forçando `untrusted_data: true`, rejeitando `revoked` (inclusive invalidando itens previamente persistidos + dependentes transitivos) e isolando `(workspace_id, project_id)`.
- **`TokenCounter` determinístico `D3` calibrado ([`ADR-003`](design/ADR-003-deterministic-token-counter.md)):** `CalibratedLexicalTokenCounter` (`calibrated-lexical-v2`, single-pass UTF-16) calibrado offline contra `js-tiktoken`/`gpt-tokenizer` em 18 domínios (`0/36` subestimações `> 15%`, `< 1ms` em `100 KB`, zero dependências BPE no runtime).
- **Plano de dados `CTX` e MCP read-only (`AE-03` / `R3` — [`ADR-009`](design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md)):** `aether ctx read <uri> --json` sobre o port congelado `CodeProvider` usando `web-tree-sitter` WASM *lazy-loaded* (`6` gramáticas ABI-15 MIT em `dist/grammars/`, zero `node-gyp`) para TS/JS, Python, SQL e Rust com fallback estrutural puro, busca lexical `ripgrep` + fallback Node puro, frescor Git integrado a `reconciliation.ts`, servidor MCP read-only *opt-in* via `stdio` (`aether mcp serve --read-only`, apenas `ctx_read` e `output_restore`) e garbage collection `aether output gc [--dry-run]`.
- **Isolamento total (Gate V9):** zero imports de CLIs irmãs do ecossistema Olimpo (`atlas`, `themis`, `metis`, `logos`).

<p align="center">
  <img src="docs/assets/aether-layers-budget.jpg" alt="Janela de contexto L0-L3 e orçamento de tokens do Aether" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/aether-architecture-hexagonal.jpg" alt="Aether Hexagonal Architecture D3 (v0.5.0-r3)" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/aether-adaptive-aimd-cache.jpg" alt="Adaptive Context Control Plane & 3-Level KV Cache (R2 / R4.1)" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/aether-ctx-wasm-mcp.jpg" alt="R3 CTX Data Plane (Zero node-gyp WASM) & Read-Only MCP" width="100%" />
</p>

---

## Quick Start

### Pré-requisitos e Verificação

- **Node.js LTS `>= 24.0.0`** (com `node:sqlite` + FTS5 embutidos, conforme [ADR-002](design/ADR-002-sqlite-driver-windows-node-lts.md))
- **npm `>= 11`**

```bash
node -v
npm ci
npm run verify
npm run verify:pack
npm run calibrate:tokens
```

O `npm run verify` executa em sequência: `typecheck` (`src/` + `tests/`), `build` (`dist/` + `copy-wasm-grammars`), `vitest run` (`36/36` suítes, `150/150` testes), `doctor --json --strict-compile` (`14` schemas, `stderr === ''`), o smoke gate sequencial `context admit --json` (`< 500ms`), os 5 smokes R2 NTFS (`output offload|filter|restore`, `window inspect|maintain`, `stderr === ''` e `< 500ms`), os 3 smokes R4 (`session checkpoint|restore < 500ms`, `benchmark run`, `stderr === ''`) e os smokes R3 (`ctx read < 500ms` e `mcp serve --read-only`, `stderr === ''`). O `npm run verify:pack` valida o tarball `npm pack` em diretório isolado `--omit=dev` (`13/13` grupos CLI, `24` smokes, `14` schemas, `6` `.wasm`, `0` `.node`, `10/10` `assets/benchmarks/`, `0` `tests/fixtures/`, `0` imports BPE/`tree-sitter-wasm` em `dist/`).

### Comandos Principais (Onda 1 + Onda 1.5 + R3 — R0 + R1 + R2 + R4 + R4.1 + R3)

```bash
# Ajuda geral, versão e ajuda por subcomando
aether --help
aether --version
aether help context admit

# Health check do ambiente (com ou sem compilação strict completa dos 14 schemas)
node dist/cli/bin.js doctor --json
node dist/cli/bin.js doctor --json --strict-compile

# Autodescrição da CLI e listagem/validação dos 14 contratos Draft 2020-12 (9 congelados R0 + 4 R4.1 + 1 R3)
node dist/cli/bin.js describe --json
node dist/cli/bin.js contracts list
node dist/cli/bin.js contracts validate tests/fixtures/contracts/valid/r05.envelope.v1.valid.json --schema r05.Envelope/v1 --json

# Admissão determinística L0–L3 em SQLite WAL + CAS (exige --providers-dir ou --candidates explícito)
node dist/cli/bin.js context admit assets/benchmarks/request-valid.json --providers-dir assets/benchmarks/contracts --db .aether/aether.db --json
node dist/cli/bin.js context admit tests/fixtures/r1/request-turn2.json --providers-dir tests/fixtures/contracts/valid --candidates tests/fixtures/r1/candidates-l3.json --db .aether/aether.db --json

# Plano de outputs imutável (Blob Store SHA-256 + OutputFilter Snip XOR RTK + FTS5 + GC — R2 / R3)
node dist/cli/bin.js output offload assets/benchmarks/outputs/pytest-fail.log --workspace ws-01 --project proj-a --session sess-1 --json
node dist/cli/bin.js output filter assets/benchmarks/outputs/pytest-fail.log --engine snip --workspace ws-01 --project proj-a --session sess-1 --json
node dist/cli/bin.js output restore --query PermissionError --workspace ws-01 --project proj-a --json
node dist/cli/bin.js output gc --dry-run --db .aether/aether.db --blob-dir .aether/blobs --json

# Plano de dados CTX (web-tree-sitter WASM + frescor Git) e servidor MCP read-only opt-in via stdio (R3)
node dist/cli/bin.js ctx read ctx://src/app.ts#OrderService --root ./repo --json
node dist/cli/bin.js ctx read ctx://docs/guide.md#L1-L40 --root ./repo --max-tokens 512 --json
node dist/cli/bin.js mcp serve --read-only --workspace ws-01 --project proj-a --role builder --root ./repo --db .aether/aether.db --blob-dir .aether/blobs

# Controlador dinâmico TCP/AIMD + Lacuna com histerese (D3 — R2 / R4.1)
node dist/cli/bin.js window inspect --session sess-r1-01 --workspace ws-01 --project proj-a --db .aether/aether.db --json
node dist/cli/bin.js window maintain --session sess-r1-01 --expected-revision 1 --workspace ws-01 --project proj-a --db .aether/aether.db --json

# Continuidade determinística (checkpoint/restore + TaskAuthorization/v3) e benchmarks F1-A / comparativo 4x12 (R4 / R4.1)
node dist/cli/bin.js session checkpoint <payload.json> --db .aether/aether.db --telemetry-path .aether/metrics.ndjson --json
node dist/cli/bin.js session restore <payload.json> --db .aether/aether.db --telemetry-path .aether/metrics.ndjson --json
node dist/cli/bin.js benchmark run --now 2026-12-23T12:00:00.000Z --json
node dist/cli/bin.js benchmark run --comparative --now 2026-12-23T12:00:00.000Z --json

# Entrada via stdin (usa o argumento posicional "-", limite <= 10 MiB)
cat assets/benchmarks/request-valid.json | node dist/cli/bin.js context admit - --providers-dir assets/benchmarks/contracts --db .aether/stdin.db --json
```

> Em Windows PowerShell 5.1, use: `Get-Content -Raw assets/benchmarks/request-valid.json | node dist/cli/bin.js context admit - --providers-dir assets/benchmarks/contracts --db .aether/stdin.db --json`. Após `npm link`, os comandos podem ser chamados diretamente como `aether ...`.

---

## Fluxo de Admissão (`aether context admit --json`)

<p align="center">
  <img src="docs/assets/aether-admit-flow.jpg" alt="Fluxo end-to-end de aether context admit --json" width="100%" />
</p>

```mermaid
flowchart LR
  REQ["ContextRequest/v1 (file ou -)"] --> AJV{"Ajv2020 strict"}
  AJV -- "Inválido" --> E2["Exit 2 (stderr)"]
  AJV -- "OK" --> MTX["SessionMutex FIFO"]
  MTX --> PRV{"Providers & Escopo"}
  PRV -- "Obrig. offline" --> E5["Exit 5 (stderr)"]
  PRV -- "OK" --> CMP{"L0-L3 & Prefixo"}
  CMP -- "L0 > B / ref ausente" --> E3["Exit 3 (stdout blocked)"]
  CMP -- "OK" --> CAS{"SQLite WAL + CAS"}
  CAS -- "Rev. divergente" --> E4["Exit 4 (stdout conflict)"]
  CAS -- "Erro I/O" --> E6["Exit 6 (stderr)"]
  CAS -- "Commit OK" --> E0["Exit 0 (stdout ok)"]
```

Veja os **5 diagramas detalhados** (sequência end-to-end, árvore *lazy DB*, concorrência CAS, multi-turno `L0+L1` e contenção *untrusted*) em [docs/flows.md](docs/flows.md).

---

## Documentação Detalhada (`docs/`)

| Documento | Conteúdo |
| :--- | :--- |
| [docs/index.md](docs/index.md) | Página inicial, mapa da documentação e índice visual (Nano Banana) |
| [docs/overview.md](docs/overview.md) | Problemas resolvidos, princípios `D3`, camadas `L0–L3`, orçamento e ondas `R0–R5` |
| [docs/usage.md](docs/usage.md) | Guia completo de instalação, flags, exemplos Bash/PowerShell (`-`), exit codes e troubleshooting |
| [docs/architecture.md](docs/architecture.md) | Arquitetura hexagonal, fórmulas matemáticas, SQLite WAL `STRICT`, `ADR-003` e registro de ADRs |
| [docs/flows.md](docs/flows.md) | 5 diagramas Mermaid cobrindo admissão, exit codes, CAS/mutex FIFO, prefixo multi-turno e segurança |
| [docs/contracts-and-security.md](docs/contracts-and-security.md) | Os `14` schemas JSON Schema `2020-12` (`9` congelados R0 + `4` R4.1 + `1` R3), modelo de ameaças, *redaction* e Gate V9 |
| [docs/assets/ASSETS.md](docs/assets/ASSETS.md) | Catálogo dos diagramas visuais gerados com **Nano Banana** |

---

## Contrato de Exit Codes e Pureza de Canal (`ADR-001`)

| Exit Code | Símbolo | `stdout` | `stderr` | Semântica |
| :---: | :--- | :---: | :---: | :--- |
| `0` | `OK` | 1 JSON | vazio | Sucesso (incluindo degradação de provider opcional em `omissions[]`) |
| `2` | `INVALID_SCHEMA_OR_ARGS` | vazio | 1 JSON | Erro de processo: schema/versão incompatível, payload inválido, entrada `> 10 MiB` ou argumentos inválidos |
| `3` | `BLOCKED_REQUIRED_CONTEXT` | 1 JSON | vazio | Decisão de domínio: `L0` excede `available_b` ou referência obrigatória ausente/expulsa |
| `4` | `CAS_REVISION_CONFLICT` | 1 JSON | vazio | Decisão de domínio: `expected_revision` divergente |
| `5` | `PROVIDER_UNAVAILABLE` | vazio | 1 JSON | Erro de processo: provider obrigatório indisponível |
| `6` | `OPERATIONAL_FAILURE` | vazio | 1 JSON | Erro de processo: Node `< 24.0.0`, `manifest.yaml` inválido, erro de I/O ou falha interna |

---

## Contratos JSON Schema Draft `2020-12` (`contracts/` — `14` schemas)

`9` contratos R0 congelados + `4` R4.1 (byte-a-byte intactos) + `1` contrato aditivo publicado na `R3`:

| ID Canônico | Arquivo | Produtor → Consumidor | Origem |
| :--- | :--- | :--- | :---: |
| `r05.Envelope/v1` | `contracts/r05.envelope.v1.schema.json` | `any` → `olimpo` | `R0` (congelado) |
| `aether.ContextRequest/v1` | `contracts/aether.context-request.v1.schema.json` | `harness` → `aether` | `R0` (congelado) |
| `aether.ContextProjection/v1` | `contracts/aether.context-projection.v1.schema.json` | `aether` → `harness` | `R0` (congelado) |
| `aether.HookEnvelope/v1` | `contracts/aether.hook-envelope.v1.schema.json` | `harness` → `aether` | `R0` (congelado) |
| `aether.MetricEvent/v1` | `contracts/aether.metric-event.v1.schema.json` | `aether` → `telemetry` | `R0` (congelado) |
| `themis.TaskHandoff/v3` | `contracts/external/themis.task-handoff.v3.schema.json` | `themis` → `aether` | `R0` (congelado) |
| `themis.TaskAuthorization/v3` | `contracts/external/themis.task-authorization.v3.schema.json` | `themis` → `aether` | `R0` (congelado) |
| `metis.Contribution/v1` | `contracts/external/metis.contribution.v1.schema.json` | `metis` → `aether` | `R0` (congelado) |
| `logos.OntologyProjection/v1` | `contracts/external/logos.ontology-projection.v1.schema.json` | `logos` → `aether` | `R0` (congelado) |
| `aether.ChunkDescriptor/v1` | `contracts/aether.chunk-descriptor.v1.schema.json` | `aether` → `planner` | `R4.1` (aditivo) |
| `aether.ArtifactAdmissionPlan/v1` | `contracts/aether.artifact-admission-plan.v1.schema.json` | `aether` → `harness` | `R4.1` (aditivo) |
| `aether.MaterializedContext/v1` | `contracts/aether.materialized-context.v1.schema.json` | `aether` → `harness` | `R4.1` (aditivo) |
| `aether.ComparativeBenchmarkReport/v1` | `contracts/aether.comparative-benchmark-report.v1.schema.json` | `aether` → `telemetry` | `R4.1` (aditivo) |
| `aether.CtxReadResult/v1` | `contracts/aether.ctx-read-result.v1.schema.json` | `aether` → `harness` | `R3` (aditivo) |

---

## Roadmap da CLI (`R0–R5`)

| Onda | Round | Comandos / Escopo | Status |
| :--- | :--- | :--- | :--- |
| Onda 1 (MVP F1-A) | **R0** (`R0-CONTRACTS-CLI-FOUNDATION`) | `doctor`, `describe`, `contracts validate`, 9 schemas `2020-12`/`R05`, fixtures | **SHIPPED** (`v0.1.0-r0`, `96.91/100 PASS`) |
| Onda 1 (MVP F1-A) | **R1** (`R1-CONTROL-PLANE-CORE`) | `context admit` (`AE-01`, `AE-04`, `AE-06` — `L0–L3`, estabilidade de prefixo, SQLite WAL + CAS, `ADR-003`) | **SHIPPED** (`v0.2.0-r1`, `96.00/100 PASS`) |
| Onda 1 (MVP F1-A) | **R2** (`R2-TCP-AIMD-OUTPUT-PLANE`) | `output filter\|offload\|restore`, `window inspect\|maintain` (`AE-02`, `AE-05` — Blob SHA-256, FTS5, TCP/AIMD) | **SHIPPED** (`v0.3.0-r2`, `97.08/100 PASS`) |
| Onda 1 (MVP F1-A) | **R4** (`R4-CONTINUITY-TELEMETRY`) | `session checkpoint\|restore`, `benchmark run` (`AE-07`, `AE-08` — revogação, NDJSON/OTel, `"UNKNOWN"`) | **SHIPPED** (`v0.4.0-r4`, `96.93/100 PASS`) |
| Onda 1.5 (Hardening) | **R4.1** (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`) | `GAP-01..06`, reconciliação 7 estados, AIMD efetivo + replay 5 turnos, calibração `ADR-003`, 3 níveis KV Cache, `verify:pack`, motor adaptativo `D3`, `benchmark run --comparative` | **SHIPPED** (`v0.4.1-r4.1`, `98.63/100 PASS`) |
| Onda 2 | **R3** (`R3-CTX-DATA-PLANE`) | `ctx read`, `mcp serve --read-only`, `output gc` (`AE-03` — `web-tree-sitter` WASM + `ripgrep`/fallback Node + frescor Git + `18/18` backlog) | **SHIPPED** (`v0.5.0-r3`, `96.61/100 PASS`) |
| Onda 2 | **R5** (`R5-HARNESS-ADAPTERS`) | `LifecycleBridge` para hosts reais (`GitHub Copilot`, `Antigravity`, `Codex`, `Claude`; `OpenCode` diferido) | `DEFERRED / READY_FOR_DEFINE` |

---

## Estrutura do Repositório

```text
aether/
├── .github/workflows/          # CI Linux/Windows (Node 24) e deploy de docs (GitHub Pages)
├── assets/benchmarks/          # Bundle autossuficiente (< 500 KB) empacotado no tarball npm
├── contracts/                  # 14 schemas JSON Schema Draft 2020-12 (9 congelados R0 + 4 R4.1 + 1 R3)
├── docs/                       # Suite de documentação MkDocs + assets visuais (Nano Banana)
│   └── assets/                 # Imagens otimizadas (<= 480 KB) e catálogo ASSETS.md
├── src/
│   ├── domain/                 # Núcleo puro D3 (layers, reconciliation, ctx-uri, proportional-budget, relevance, large-artifact, structural-chunker, tcp-aimd)
│   ├── ports/                  # Ports hexagonais (TokenCounter, ContextProvider, SqliteStorePort, CodeProvider, ContextMaterializer)
│   ├── adapters/               # token-counter (ADR-003 v2), sqlite (WAL/STRICT/FTS5), blob, output-filter, telemetry, materializer, ctx (WASM/rg), mcp, fixture-providers
│   ├── application/            # Casos de uso (admit, compose, discover, ctx-read, output-gc, micro-fold, window-control, checkpoint, restore, benchmark, context-materializer)
│   ├── cli/                    # Entrypoint argv (bin.ts, index.ts) e comandos ativos (13 grupos)
│   └── contracts/              # Exit codes/redaction, path-safety, sanitizers, SchemaRegistry/manifest e validator Ajv2020
├── tests/
│   ├── conformance/            # Conformidade Ajv2020 strict (14 schemas) e prova SHA-256 dos 9 R0 congelados
│   ├── fixtures/               # Fixtures R0/R1/R3/R4.1 (ctx-repo, token-corpus 18 domínios, cache-stability 9 cenários, large-artifacts)
│   ├── integration/            # Fluxos end-to-end (admit, CAS, ctx-cli, mcp-readonly, continuity, benchmark, comparativo 4x12, UNC)
│   ├── negative/               # Testes negativos obrigatórios (ctx segurança/frescor, revogação, revisão, redaction, UNKNOWN)
│   ├── property/               # Testes property-based com fast-check (numRuns: 100)
│   └── unit/                   # Testes de domínio, ctx-treesitter, backlog R3, reconciliação, AIMD, calibração, materializador, adaptativo, CLI e V9
├── design/                     # ROUND_CONTROL.md, ADR-001..009, CAPABILITY_MATRIX_HOSTS.md, SCIENTIFIC_REFERENCES_ASSESSMENT.md
├── .agents/sdd/                # Artefatos SDD (features/, reports/, archive/, templates/)
├── mkdocs.yml                  # Configuração do site de documentação (Material + Mermaid)
├── manifest.yaml               # Manifesto único de runtime, comandos, contratos e exit codes
├── tsconfig.json               # TypeScript strict ESM (NodeNext) para src/
├── tsconfig.test.json          # Typecheck strict para tests/
└── vitest.config.ts            # Configuração do runner Vitest
```

---

## Framework de Qualidade (`pre-commit`, `CHANGELOG.md` e GitHub Actions)

- **`pre-commit.com` (`.pre-commit-config.yaml`):** higiene de arquivos, `check-yaml`, `check-json`, `check-added-large-files` (`<= 500 KB`), `detect-private-key`, `aether-secret-scan`, `aether-changelog-check`, `aether-typecheck` (`src/` + `tests/`), `aether-conformance` (Ajv `2020-12`), `conventional-pre-commit` (`commit-msg`) e `aether-verify-push` (`pre-push`).
- **GitHub Actions (`.github/workflows/ci.yml`):** verifica cada `push`/`PR`/tag em **Ubuntu** e **Windows** com Node.js 24 LTS.
- **GitHub Pages (`.github/workflows/docs.yml`):** compila `mkdocs build --strict` e publica automaticamente a documentação a partir de `docs/` e `mkdocs.yml`.

```bash
uv tool install pre-commit
npm run hooks:install
npm run hooks:run
npm run changelog:check
```

---

### Configuração de Runtime (`eagerCompile` & Adapters)

| Opção | Default | Finalidade |
| :--- | :---: | :--- |
| `ContractValidator({ eagerCompile })` | `true` (`doctor --strict-compile` / testes); `false` nos comandos CLI operacionais | Evita compilar os 14 schemas Draft `2020-12` na partida de comandos efêmeros, mantendo cold start `< 500ms` no Windows 11. |
| `SqliteStoreAdapter({ lazy })` | `false` (`true` nos comandos CLI) | Evita criar `.db`/diretórios quando validação/CAS/bloqueio encerra sem mutação. |
| `AtomicBlobStore({ maxRetries, retryDelaysMs })` | `5`, `[15, 30, 60, 120, 240]` | Retry curto bounded exclusivamente para `EPERM`/`EBUSY` transitórios no NTFS. |

## Scripts `npm`

| Script | Finalidade |
| :--- | :--- |
| `npm run build` | Compila `src/` para `dist/` via `tsc` e copia 6 gramáticas `.wasm` para `dist/grammars/` |
| `npm run copy:grammars` | Copia as 6 gramáticas ABI-15 MIT `.wasm` + `LICENSE.tree-sitter-wasm` para `dist/grammars/` |
| `npm run typecheck` | Executa `tsc --noEmit` em `src/` e `tests/` |
| `npm run test` | Executa todas as suítes Vitest (`36/36`, `150/150`) |
| `npm run test:conformance` | Executa apenas `tests/conformance` |
| `npm run test:unit` | Executa apenas `tests/unit` |
| `npm run test:property` | Executa apenas `tests/property` |
| `npm run fixtures:generate` | Regenera os logs determinísticos em `tests/fixtures/outputs/` |
| `npm run calibrate:tokens` | Executa calibração offline do `TokenCounter` (18 domínios × 9 métricas vs `js-tiktoken`/`gpt-tokenizer`) |
| `npm run verify:r0` | Gate completo do Round 0 (`typecheck && build && test`) |
| `npm run verify:r1` | Gate completo do Round 1 (`typecheck && build && test`) |
| `npm run verify:r2` | Gate completo do Round 2 (`typecheck && build && test`) |
| `npm run verify:r3` | Gate completo do Round 3 (`typecheck && build && test`) |
| `npm run verify:r4` | Gate completo do Round 4 (`typecheck && build && test`) |
| `npm run verify` | Gate portável completo (`typecheck`, `build`, `vitest`, `doctor --json --strict-compile`, `context admit`, smokes R2/R3/R4) |
| `npm run verify:pack` | Empacota `npm pack` e valida instalação isolada `--omit=dev` (`13/13` grupos CLI, `24` smokes, `14` schemas, `6` `.wasm`, `0` `.node`, `10/10` assets, `0` `tests/fixtures/`, `0` BPE/`tree-sitter-wasm` em `dist/`) |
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
- [ADR-004 — `OutputFilter` (`Snip` XOR `RTK`) e Blob Store atômico NTFS/POSIX](design/ADR-004-output-filter-and-atomic-blob-store.md)
- [ADR-005 — `COMPACTION` `D3` puro no MVP vs. extensão `D2` futura](design/ADR-005-d3-compaction-seam.md)
- [ADR-007 — Reconciliação, Invalidação Transacional e Estabilidade Materializada](design/ADR-007-reconciliation-invalidation-and-materialized-stability.md)
- [ADR-008 — Orçamento Proporcional, Relevância Determinística e Política de Artefatos Extensos](design/ADR-008-proportional-budget-relevance-and-large-artifacts.md)
- [ADR-009 — Plano de Dados `CTX` Zero-`node-gyp` (`web-tree-sitter` WASM + `rg`/Node fallback + MCP read-only)](design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md)
- [Capability Matrix — Lifecycle Hosts & Observabilidade](design/CAPABILITY_MATRIX_HOSTS.md)
- [Avaliação Crítica de Referências Científicas e Implementações](design/SCIENTIFIC_REFERENCES_ASSESSMENT.md)
- [Runbook operacional do Round 0](.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md)
- [Relatório de Ship do Round 0](.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/SHIPPED_2026-12-22.md)
- [Runbook operacional do Round 1](.agents/sdd/archive/R1-CONTROL-PLANE-CORE/RUNBOOK_R1_CONTROL_PLANE_CORE.md)
- [Relatório de Ship do Round 1](.agents/sdd/archive/R1-CONTROL-PLANE-CORE/SHIPPED_2026-12-22.md)
- [Runbook operacional do Round 2](.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE/RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md)
- [Relatório de Ship do Round 2](.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE/SHIPPED_2026-12-23.md)
- [Runbook operacional do Round 4](.agents/sdd/archive/R4-CONTINUITY-TELEMETRY/RUNBOOK_R4_CONTINUITY_TELEMETRY.md)
- [Relatório de Ship do Round 4 (MVP F1-A)](.agents/sdd/archive/R4-CONTINUITY-TELEMETRY/SHIPPED_2026-12-23.md)
- [Runbook operacional do Round 4.1](.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT/RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md)
- [Relatório de Ship do Round 4.1](.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT/SHIPPED_2026-12-23.md)
- [Relatório Consolidado do Round 4.1 (10 Entregáveis)](.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT/CONSOLIDATED_REPORT_R4_1.md)
- [Runbook operacional do Round 3](.agents/sdd/archive/R3-CTX-DATA-PLANE/RUNBOOK_R3_CTX_DATA_PLANE.md)
- [Relatório de Ship do Round 3](.agents/sdd/archive/R3-CTX-DATA-PLANE/SHIPPED_2026-12-24.md)
