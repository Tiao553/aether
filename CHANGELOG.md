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

## [0.3.0-r2] - 2026-12-23

### Added

- **Round 2 (`R2-TCP-AIMD-OUTPUT-PLANE`):** plano de outputs imutável e controlador dinâmico de janela `TCP/AIMD + Lacuna` (`AE-02`, `AE-05`, 100% `D3`), tags `r2-tcp-aimd-output-plane` / `v0.3.0-r2`, veredito `/validate PASS 97.08/100` (5-dim) / `97.10/100` (3-crew).
- **Domínio puro (`src/domain/`):** política de Lacuna (`lacuna-policy.ts`), máquina de estados com histerese (`FLOW_NORMAL`, `MICRO_PRESSURE`, `COMPACTION`, `CRITICAL` em `state-machine.ts`) e step `TCP/AIMD` exclusivo na cauda `L3` (`tcp-aimd-window.ts`).
- **Ports hexagonais (`src/ports/`):** `OutputFilter`, `BlobStorePort` e `CompactionStrategy` (`ADR-005` seam `D3` puro para futura extensão `D2`).
- **Blob Store atômico `SHA-256` (`src/adapters/blob/atomic-blob-store.ts`):** armazenamento endereçado por conteúdo (`objects/<2-hex>/<sha256>.blob` e `tmp/`), escrita same-volume `temp + fsync + rename`, retry bounded NTFS (`EPERM`/`EBUSY`) e método `cleanupOrphanTemps()`.
- **OutputFilter `Snip` XOR `RTK` (`src/adapters/output-filter/`):** `metadata-extractor.ts`, `snip-adapter.ts`, `rtk-adapter.ts` e `registry.ts` preservando `cwd`, `command`, `exit_code`, tracebacks e paths.
- **SQLite `STRICT` + `FTS5` aditivo (`src/adapters/sqlite/`):** tabelas `window_states`, `artifacts`, virtual `artifacts_fts` com triggers `ai`/`ad`/`au`, índices únicos `ux_context_items_session_layer_pos` / `ux_context_items_session_ref` e busca sanitizada `buildSafeFts5Query()` (caps `1024` chars / `32` termos).
- **Casos de uso e CLI lazy (`src/application/`, `src/cli/commands/{output,window}.ts`):** `output-offload`, `output-restore`, `micro-fold` (`D3_TCP_MICRO_FOLD`), `window-control` e comandos `aether output offload|filter|restore --json` e `aether window inspect|maintain --json`.
- **Decisões arquiteturais aceitas:** `ADR-004` (`OutputFilter` `Snip` XOR `RTK` + Blob Store atômico NTFS/POSIX) e `ADR-005` (`COMPACTION` `D3` puro no MVP com seam `CompactionStrategy`).
- **Testes, stress `25k+` e documentação SDD:** `7` novas suítes (`tcp-window-domain`, `blob-store`, `output-filter`, `fts5-artifacts`, `redaction`, `tcp-window.property`, `output-window-cli`), totalizando `62/62` testes em `16/16` suítes (`fast-check` `numRuns: 100`), script `npm run verify:r2`, `RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md` e `SHIPPED_2026-12-23.md` em `.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE/`.

### Changed

- Versão da CLI elevada de `0.2.0` para `0.3.0` (`package.json`, `package-lock.json`, `manifest.yaml`), com `commands.active_r2` ativando os `5` comandos de `output`/`window` (preservando `active_r0` e `active_r1`).
- Injeção de dependência de `extractMetadata`/`outputFilter` na borda CLI (`output.ts`, `window.ts`) e migração de `buildSafeFts5Query` para `src/ports/sqlite-store.ts`, eliminando imports `../adapters/` e `node:sqlite` transitivo em `src/application/`.
- `commitWindowMaintain` passou a gravar `artifacts` e `artifacts_fts` dentro da mesma transação CAS `BEGIN IMMEDIATE` após confirmação do `UPDATE_SESSION_CAS_SQL` (zero linhas órfãs no SQLite em conflito `exit 4` ou bloqueio `exit 3`).
- `scripts/run-gate.mjs` migrado para `spawnSync` validando `status === 0`, `stderr === ''` e cold start `< 500ms` para `doctor --strict-compile`, `context admit` e os `5` smokes R2; `.github/workflows/ci.yml` atualizado com `npm run verify:r2` (Linux) e `npm run verify` (Windows NTFS).
- Fechados todos os `11` itens `LOW` do Round 1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`): `compareCodeUnits()` em `registry.ts`, rótulo `'required_ref_budget_overflow'`, espelhamento `untrusted_data: true` em `content`, `window_state` dinâmico em `compose.ts`/`admit.ts`, índices únicos `ux_context_items_*`, helper `runFixtureDiscovery`, asserção de redaction em `SQLITE_IOERR`, limites agregados em `loadJsonFiles()`, `lstatSync`+`realpathSync` e tabela de configuração em `README.md`.

### Fixed

- Rejeição estrita de múltiplas flags `--engine` conflitantes (`--engine snip --engine rtk`) via `engine: { type: 'string', multiple: true }` antes da abertura de SQLite ou Blob Store (`GAP-01`).
- Substituição sem duplicação de `micro_folded_l3` por `l3_evicted_to_blob` via `Map` em `micro-fold.ts`, reset de `stable_turns_under_exit` quando o fold mantém `MICRO_PRESSURE` e uso de digest `SHA-256` em `isPureInMemoryUri` (`GAP-02`, `GAP-03`, `GAP-10`).
- Proteção de `db.exec('ROLLBACK')` em `try/catch` (`GAP-26a`), remoção de código morto em `metadata-extractor.ts` (`GAP-14`) e checagem `inDiffFile` antes de `HEADER_META_RE` em `snip-adapter.ts` (`GAP-15`).

### Security

- `redactMessage()` expandido para `Authorization: Basic|Digest|Token|Bearer`, `cookie`, `set-cookie`, `x-api-key`, chaves PEM e padrões standalone (`ghp_`, `github_pat_`, `AKIA`, `xox[baprs]-`, `AIza`, `sk-`) (`GAP-07`).
- Contenção de path traversal com checagem exata de prefixo `..` (`rel === '..'`, `../`, `..\\`) em `atomic-blob-store.ts` e `fixture-providers.ts` (`GAP-22`), além de rejeição de symlinks/junctions em `objects/`, shards e arquivos `.blob`.
- Limites rígidos de entrada FTS5 (`MAX_FTS5_QUERY_CHARS = 1024`, `MAX_FTS5_QUERY_TERMS = 32`) e `10 MiB` para `<file>`/`stdin` (`GAP-21`).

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
