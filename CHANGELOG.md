# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue [Keep a Changelog 1.1.0](https://keepachangelog.com/pt-BR/1.1.0/) e este projeto adota [Semantic Versioning 2.0.0](https://semver.org/lang/pt-BR/).

## [Unreleased]

### Added

- Framework de qualidade `pre-commit.com` (`.pre-commit-config.yaml`) cobrindo higiene de arquivos, `check-yaml`, `check-json`, `detect-private-key`, `conventional-pre-commit` (`commit-msg`), scan local de segredos, typecheck strict (`src/` + `tests/`), conformidade Ajv `2020-12` e gate completo no `pre-push`.
- `CHANGELOG.md` (Keep a Changelog 1.1.0 + SemVer 2.0.0) com gerador e validador determinístico em `scripts/changelog.mjs` (`--check`, `--draft`, `--release`).
- Scripts portáveis Windows/Linux em `scripts/run-gate.mjs` (invocação direta via `process.execPath`, sem `shell: true`) e `scripts/check-secrets.mjs`.
- Padronização de encoding e fim de linha (`LF`/UTF-8) com `.editorconfig` e `.gitattributes` (preservando os logs determinísticos em `tests/fixtures/outputs/*.log`).
- Ergonomia padrão de CLI (`src/cli/commands/help.ts`): `--help`/`-h`/`help` (incluindo sem argumentos e `--json`), `--version`/`-v`/`-V`/`version`, ajuda por subcomando (`<cmd> --help`) e `aether contracts list [--json]`.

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
