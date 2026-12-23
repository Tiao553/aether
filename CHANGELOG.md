# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue [Keep a Changelog 1.1.0](https://keepachangelog.com/pt-BR/1.1.0/) e este projeto adota [Semantic Versioning 2.0.0](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added

- Suite de documentação em `docs/` (`index.md`, `overview.md`, `usage.md`, `architecture.md`, `flows.md`, `contracts-and-security.md`) e catálogo de assets em `docs/assets/ASSETS.md`.
- 4 diagramas arquiteturais gerados com **Nano Banana** em `docs/assets/` (`aether-hero.jpg`, `aether-layers-budget.jpg`, `aether-architecture-hexagonal.jpg`, `aether-admit-flow.jpg`), todos otimizados abaixo de `500 KB`.
- Configuração `mkdocs.yml` (Material + Mermaid) e workflows do GitHub Actions em `.github/workflows/ci.yml` (Linux/Windows Node 24) e `.github/workflows/docs.yml` (GitHub Pages).

### Changed

- `README.md` reformulado como página principal pública com hero banner, badges de CI/Docs/versão/testes, diagramas embutidos, índice de documentação e correção do exemplo de `stdin` em `aether context admit` (argumento posicional `-` no lugar de `--stdin`).

## [0.2.0-r1] - 2026-12-22

### Added

- **Round 1 (`R1-CONTROL-PLANE-CORE`):** núcleo determinístico (`D3`) do plano de controle (`AE-01`, `AE-04`, `AE-06`), tags `r1-control-plane-core` / `v0.2.0-r1`, veredito `/validate PASS 96.00/100`.
- **Domínio puro (`src/domain/`):** hierarquia de camadas `L0–L3` (`layers.ts`), orçamento por perfil de modelo (`available_b`, `lacuna_target`, `soft_ceiling` em `token-budget.ts`) e estabilidade byte/ordem de prefixo `L0+L1` com ordenação UTF-16 `compareCodeUnits()` e `canonicalJson()` (`prefix-stability.ts`).
- **Ports hexagonais (`src/ports/`):** `TokenCounter`, `ContextProvider` e `SqliteStorePort`.
- **Persistência SQLite WAL `STRICT` (`src/adapters/sqlite/`):** `SqliteStoreAdapter` sobre `node:sqlite` (`DatabaseSync`, `ADR-002`) com PK composta `(session_id, item_id)`, `UNIQUE (session_id, revision)`, writer único CAS (`expected_revision`), `BEGIN IMMEDIATE`, `db.isTransaction`, abertura `{ lazy: true }` e `probeSqliteRuntime()` extraído para `probe.ts`.
- **Adapters de fixtures (`src/adapters/fixture-providers/`):** consumo validado em `Ajv2020` strict de `themis.TaskHandoff/v3`, `metis.Contribution/v1`, `logos.OntologyProjection/v1` e candidatos opcionais (com cap `10 MiB` e cache de leitura por diretório).
- **Decisão arquitetural aceita (`ADR-003`):** `CalibratedLexicalTokenCounter` determinístico (`D3`, zero dependências de runtime/rede, `< 1ms`, validado via Context7 MCP).
- **Casos de uso e CLI (`src/application/`, `src/cli/commands/context-admit.ts`):** `SessionMutex` FIFO por `session_id`, `discover`, `compose`, `admit` e comando `aether context admit --json` (arquivo ou `--stdin` até `10 MiB`, `--db`, `--fixtures-dir`, `--candidates`) respeitando exit codes `0/2/3/4/5/6`.
- **Fixtures e suítes de teste:** `9` fixtures JSON em `tests/fixtures/r1/`, testes *property-based* (`fast-check`, `numRuns: 100`), unidade, SQLite concorrente e integração (`40/40` testes em `9/9` suítes), script `npm run verify:r1` e gate sequencial `< 500ms` (`runContextAdmitSmoke()`) em `scripts/run-gate.mjs`.
- **Documentação e arquivo SDD:** `RUNBOOK_R1_CONTROL_PLANE_CORE.md` e `SHIPPED_2026-12-22.md` em `.agents/sdd/archive/R1-CONTROL-PLANE-CORE/`.
- Framework de qualidade `pre-commit.com` (`.pre-commit-config.yaml`) cobrindo higiene de arquivos, `check-yaml`, `check-json`, `detect-private-key`, `conventional-pre-commit` (`commit-msg`), scan local de segredos, typecheck strict (`src/` + `tests/`), conformidade Ajv `2020-12` e gate completo no `pre-push`.
- `CHANGELOG.md` (Keep a Changelog 1.1.0 + SemVer 2.0.0) com gerador e validador determinístico em `scripts/changelog.mjs` (`--check`, `--draft`, `--release`).
- Scripts portáveis Windows/Linux em `scripts/run-gate.mjs` (invocação direta via `process.execPath`, sem `shell: true`) e `scripts/check-secrets.mjs`.
- Padronização de encoding e fim de linha (`LF`/UTF-8) com `.editorconfig` e `.gitattributes` (preservando os logs determinísticos em `tests/fixtures/outputs/*.log`).
- Ergonomia padrão de CLI (`src/cli/commands/help.ts`): `--help`/`-h`/`help` (incluindo sem argumentos e `--json`), `--version`/`-v`/`-V`/`version`, ajuda por subcomando (`<cmd> --help`) e `aether contracts list [--json]`.

### Changed

- Versão da CLI elevada de `0.1.0` para `0.2.0` (`package.json`, `package-lock.json`, `manifest.yaml`), com `commands.active_r1` adicionado preservando `commands.active_r0` (`3` comandos).
- `ContractValidator` passou a aceitar `eagerCompile` opcional (default `true`; `false` em `context-admit.ts` para manter cold start `< 500ms`).
- `doctor.ts` delega o probe `node:sqlite`/FTS5 para `src/adapters/sqlite/probe.ts`, eliminando qualquer import de `node:sqlite` fora de `src/adapters/sqlite/`.
- `README.md`, `design/ADR-001-r05-envelope-and-exit-codes.md` e `design/ROUND_CONTROL.md` atualizados com o fechamento do Round 1 e o escopo de hosts do Round 5 (`GitHub Copilot`, `Antigravity`, `Codex`, `Claude`; `OpenCode` diferido).

### Security

- Contenção estrita de dados externos não confiáveis (`untrusted_data: true` forçado em `FixtureCandidatesProvider`, bloqueio de promoção a `L0` e rejeição de `validity: "revoked"`).
- Isolamento de escopo em duas camadas (`workspace_id` / `project_id`) em `discover` e `SqliteStorePort`.
- Proteção cross-drive Windows (`isAbsolute(rel)`) em `assertPathWithinRoot()`, cap `10 MiB` em `stdin` e leitura de fixtures/candidatos e `redactMessage()` aplicado em folhas `string` dentro de `redactValue()` preservando métricas `*tokens`.
- `.gitignore` atualizado com `*.db*` e `.aether/` para impedir versionamento acidental de bancos locais SQLite WAL.

## [0.1.0-r0] - 2026-12-22

### Added

- **Round 0 (`R0-CONTRACTS-CLI-FOUNDATION`):** scaffold independente TypeScript strict ESM em Node.js LTS `>= 24.0.0` (commit `42b9b2e`, tags `r0-contracts-cli-foundation` / `v0.1.0-r0`, veredito `/validate PASS 96.91/100`).
- **9 contratos JSON Schema Draft `2020-12`** (`additionalProperties: false`) aderentes ao envelope comum `R05` local: `r05.Envelope/v1`, `aether.ContextRequest/v1`, `aether.ContextProjection/v1`, `aether.HookEnvelope/v1`, `aether.MetricEvent/v1`, `themis.TaskHandoff/v3`, `themis.TaskAuthorization/v3`, `metis.Contribution/v1` e `logos.OntologyProjection/v1`.
- **CLI determinística (`D3`):** comandos `doctor` (com `--strict-compile`, validação `node_min >= 24.0.0` e probe `node:sqlite`/FTS5), `describe` e `contracts validate` com `argv` explícito e pureza estrita `stdout`/`stderr`.
- **Taxonomia canônica de 6 exit codes** (`0 OK`, `2 INVALID_SCHEMA_OR_ARGS`, `3 BLOCKED_REQUIRED_CONTEXT`, `4 CAS_REVISION_CONFLICT`, `5 PROVIDER_UNAVAILABLE`, `6 OPERATIONAL_FAILURE`).
- **Decisões arquiteturais aceitas:** `ADR-001` (envelope `R05` local + exit codes) e `ADR-002` (`node:sqlite` `DatabaseSync` SQLite `3.53.3` + FTS5 em Node 24 LTS).
- **Fixtures e suíte de testes:** `9` válidas, `18` inválidas, `2` traces de sessão, `3` logs gerados (`>= 31k` tokens) e `5` suítes Vitest/`fast-check` (`21/21` testes passando em `npm run verify:r0`, `src/` e `tests/` sob `tsc --noEmit`).
- **Documentação e arquivo SDD:** `README.md`, `RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md` e `SHIPPED_2026-12-22.md` em `.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/`.

### Security

- *Redaction* defensiva (`redactValue` / `redactMessage`) com `SECRET_KEY_PATTERN` preciso (preservando métricas `*tokens`), proteção contra referências circulares (`WeakSet`) e chaves inseguras (`__proto__`/`constructor`/`prototype`).
- Validação defensiva em `loadManifest()` e *path containment* em `SchemaRegistry`, com limite máximo de `10 MiB` em `contracts validate` e isolamento estrito entre CLIs (Gate V9).
