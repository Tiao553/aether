# Changelog

Todas as mudanças relevantes deste projeto são documentadas neste arquivo.

O formato segue [Keep a Changelog 1.1.0](https://keepachangelog.com/pt-BR/1.1.0/) e este projeto adota [Semantic Versioning 2.0.0](https://semver.org/lang/pt-BR/).

## [Unreleased]

## [0.6.0-r5] - 2026-12-24

### Added

- **Round 5 (`R5-HARNESS-ADAPTERS`), Onda 2 (integração com hosts):** tags `r5-harness-adapters` / `v0.6.0-r5`. A validação não passou nas 3 rodadas do plano; o veredito `PASS` (`96,48/100`, cinco dimensões) veio de uma conferência extra autorizada pelo usuário, sem a SpecCrew, em `d42f2db`, com `10` LOW abertos (`9` após a correção de texto do DEL-R5-22).
- Hooks de ciclo de vida para Claude Code `2.1.358`, Codex `0.172.0`, GitHub Copilot CLI `1.0.129` e Antigravity `1.6.4`, provados só nessas versões, em Windows 11 e modo headless. Em outra versão o Aether injeta e aponta, sem bloquear nem trocar saída.
- Comandos `aether host detect|plan|install|status|uninstall` (instalação reversível, escopo de projeto por padrão, `--enforce` opcional) e `aether hook run`, que sai sempre com `0`.
- 15º contrato, `aether.HostIntegrationManifest/v1`; os `14` anteriores não mudaram.
- `npm run e2e:hosts` (hosts reais, no máximo 3 chamadas por host, fora do `verify` e do CI).
- Guia `docs/guides/agent-hosts.md`, `design/ADR-006-host-adapters-and-lifecycle-hooks.md` e artefatos SDD em `.agents/sdd/archive/R5-HARNESS-ADAPTERS/`.
- Filme de um minuto no README, com capa clicável que abre o [vídeo no YouTube](https://youtu.be/35fOmo_ElWE).
- Licença MIT (`LICENSE` e campo `license` no `package.json`).
- `THIRD_PARTY_NOTICES.md` com os projetos de terceiros e suas licenças, incluindo os avisos de copyright das gramáticas WASM redistribuídas no pacote.

### Changed

- Versão da CLI elevada de `0.5.0` para `0.6.0`; `manifest.yaml` registra `commands.active_r5` e o 15º contrato.
- Itens herdados do R3: avisos de seed de telemetria deixam de ser descartados em `benchmark run` (`SPEC-02`; não aparecem com `--comparative`), truncamento por tokens unificado (`CODE-R3-02`) e checagem de caminho consolidada (`CODE-R3-04`). `DEL-R3-02`, `DEL-R3-03` e `DEL-R3-05` são irrecuperáveis e não foram declarados corrigidos.
- O Aether lê o Git sem lock opcional (`GIT_OPTIONAL_LOCKS=0`).
- README e documentação em `docs/` reescritos em inglês e reorganizados por seções (conceitos, primeiros passos, referência, guias e projeto), com definições dos termos no primeiro uso.
- Documentação condensada em torno de uma única sessão de exemplo, com 16 visuais SVG, uma cena por página principal, baseados em saídas reais ou rotulados como ilustração, e comandos no formato `aether ...` em vez de `node dist/cli/bin.js`.
- Página de arquitetura reescrita a partir do percurso de um comando, com a tabela de ports e a estrutura de `.aether/`. A contagem de tokens ganhou página própria, com exemplo, gráfico de erro e recomendações de uso.
- Guia da janela de contexto passa a explicar que, com a janela cheia, `context admit` omite os turnos L3 mais novos (`cwnd_l3_exceeded`).
- Plugin `mermaid2` substituído pelo suporte nativo a Mermaid do Material for MkDocs.

### Fixed

- Caminhos de exemplo incorretos corrigidos nos comandos da documentação (requisição, providers e fixtures).
- Diagramas que não renderizavam no site do GitHub Pages corrigidos.
- Hooks simultâneos em um projeto sem banco insistem na abertura até 1 s do início, em vez de cerca de 300 ms; em máquina lenta respondiam neutro com `database is locked`. Encontrado pelo CI depois da validação.
- No Linux, uma pasta no lugar do lock de instalação passa a contar como lock ocupado (`EISDIR`), como no Windows.
- Página de arquitetura deixa de afirmar que um teste cobre todos os imports de adaptadores no domínio e na aplicação; hoje ele cobre dois arquivos.
- Afirmações que atribuíam ao `context admit` funcionalidades exclusivas do `benchmark run` (orçamento proporcional, ranking de relevância, política de artefatos extensos e materializador) corrigidas.

## [0.5.0-r3] - 2026-12-24

### Added

- **Round 3 (`R3-CTX-DATA-PLANE` / `AE-03`) — Onda 2 (Plano de Dados `CTX`, `100% D3`):** tags `r3-ctx-data-plane` / `v0.5.0-r3`, veredito `/validate PASS 96.61/100` (5-dim) / `96.29/100` (3-crew), `0` Critical/High/Medium, zero waivers, com `18/18` itens residuais de backlog fechados.
- **Adapter `ctx_treesitter` (`src/adapters/ctx/`, `scripts/copy-wasm-grammars.mjs` — `ADR-009`):** implementação do port congelado `CodeProvider` usando `web-tree-sitter@^0.27.3` WASM *lazy-loaded* (`0` `node-gyp`), `6` gramáticas ABI-15 MIT empacotadas em `dist/grammars/` (`typescript`, `tsx`, `javascript`, `python`, `rust`, `sql` + `LICENSE.tree-sitter-wasm`) a partir de `tree-sitter-wasm` (`devDependencies`), `tree.delete()`/`parser.delete()` em `finally` e fallback estrutural puro (`structural-chunker.ts`).
- **Busca lexical `ripgrep` + fallback Node puro (`src/adapters/ctx/ripgrep-search.ts`):** `rg --json --no-follow --fixed-strings` (`shell: false`, timeout rígido, `stdio` `['ignore', 'pipe', 'ignore']`) com fallback determinístico em Node puro, contenção de symlinks e ordenação `compareCodeUnits`.
- **Frescor Git & `reconciliation.ts` (`src/adapters/ctx/git-freshness.ts`, `src/domain/ctx-uri.ts`, `src/domain/reconciliation.ts`):** resolução `ctx://<path>[#<symbol>|#L<start>-L<end>]`, estados `git:<sha>`, `git:<sha>+dirty:<sha12>` e `fs:<sha12>`, flag `--expected-git-rev` (exit `3` `stale_git_revision`) e comparador puro integrado ao CAS SQLite.
- **CLI `aether ctx read` e contrato aditivo `aether.CtxReadResult/v1` (`src/application/ctx-read.ts`, `src/cli/commands/ctx.ts`, `contracts/aether.ctx-read-result.v1.schema.json`):** `14` schemas registrados no total (`9` R0 + `4` R4.1 byte-a-byte intactos + `1` R3 aditivo), `untrusted_data: true`, `ast_excluded_from_context: true`, cold start `< 500ms` e `stderr === ''` em exit `0`.
- **Servidor MCP read-only *opt-in* (`src/adapters/mcp/mcp-readonly-server.ts`, `src/cli/commands/mcp.ts`):** servidor zero-dependências JSON-RPC 2.0 sobre `stdio` (`aether mcp serve --read-only`), expondo apenas `ctx_read` e `output_restore` (`readOnlyHint: true`, `output_restore` `limit <= 50`), escopo/raiz fixados no startup e cap de `1 MiB`/linha.
- **Garbage Collection de blobs (`src/application/output-gc.ts`, `aether output gc` — `BL-R2-11`):** mark-and-sweep determinístico com `--dry-run` e `--max-temp-age-ms`, preservando 100% dos blobs referenciados no SQLite.
- **Módulos compartilhados de segurança e fixtures (`src/contracts/path-safety.ts`, `src/contracts/sanitizers.ts`, `tests/fixtures/ctx-repo/`, `design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md`):** `36/36` suítes e `150/150` testes Vitest (`AT-301..AT-320` + negativos `DEL-R3-01`/`BL-R4-08`), `RUNBOOK_R3_CTX_DATA_PLANE.md` e `SHIPPED_2026-12-24.md` em `.agents/sdd/archive/R3-CTX-DATA-PLANE/`.
- Suite de documentação em `docs/` (`index.md`, `overview.md`, `usage.md`, `architecture.md`, `flows.md`, `contracts-and-security.md`) e catálogo de assets em `docs/assets/ASSETS.md`.
- `6` diagramas arquiteturais gerados com **Nano Banana** em `docs/assets/` (`aether-hero.jpg`, `aether-layers-budget.jpg`, `aether-architecture-hexagonal.jpg`, `aether-admit-flow.jpg`, `aether-adaptive-aimd-cache.jpg`, `aether-ctx-wasm-mcp.jpg`), todos otimizados abaixo de `480 KB`.
- Configuração `mkdocs.yml` (Material + Mermaid) e workflows do GitHub Actions em `.github/workflows/ci.yml` (Linux/Windows Node 24) e `.github/workflows/docs.yml` (GitHub Pages).

### Changed

- Versão da CLI elevada de `0.4.1` para `0.5.0` (`package.json`, `package-lock.json`, `manifest.yaml`, `src/adapters/mcp/mcp-readonly-server.ts`, `tests/unit/cli.test.ts`), registrando `commands.active_r3` (`ctx read`, `mcp serve --read-only`, `output gc`) e `aether.CtxReadResult/v1` em `manifest.yaml`.
- Fechados todos os `18/18` itens residuais de backlog (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`): `BlobStorePort.getStats()` obrigatório, `BenchmarkFixtureLoader` DI (zero `node:fs`/`node:path` em `src/application/benchmark.ts`), escrita atômica em `--output`, lockfile cooperativo `.rollback.lock`, `isExactScopeEqual` em `window`, streaming em lotes em `seedSeenTelemetryEvents` (`20 MiB`), contagem `{ written }` de telemetria, deduplicação de `verify:r4` em `.github/workflows/ci.yml`, regexes compartilhadas em `metadata-extractor.ts`, `maxBytes` (10 MiB) em `AtomicBlobStore`, helper `parseIntFlag` em `output restore --limit` e `engines` unificado.
- `scripts/run-gate.mjs` e `scripts/verify-pack.mjs` atualizados para validar `14` contratos, `6` `.wasm` + `LICENSE.tree-sitter-wasm`, `0` `.node`, `0` BPE/`tree-sitter-wasm` em `dist/`, `13/13` grupos CLI e `24` smokes reais em instalação limpa `--omit=dev`.
- `README.md` e `design/ROUND_CONTROL.md` atualizados refletindo `R3 SHIPPED` (`v0.5.0-r3`) e `R5` como próximo passo opcional.
- `README.md` reformulado como página principal pública com hero banner, badges de CI/Docs/versão/testes, diagramas embutidos (incluindo `aether-adaptive-aimd-cache.jpg` e `aether-ctx-wasm-mcp.jpg`), índice de documentação e correção do exemplo de `stdin` em `aether context admit` (argumento posicional `-` no lugar de `--stdin`).
- Diagrama `docs/assets/aether-architecture-hexagonal.jpg` atualizado para a arquitetura hexagonal completa `v0.5.0-r3` (`157.7 KB`) e toda a suíte MkDocs em `docs/` sincronizada para **`v0.5.0-r3`** (`R0–R4 + R4.1 + R3`, `13` grupos CLI, `14` schemas Draft `2020-12`, `36/36` suítes / `150/150` testes, `ADR-001..ADR-009` e `6` Runbooks).

### Fixed

- Liberados `!assets/benchmarks/outputs/*.log` e `!tests/fixtures/ctx-repo/logs/*.log` no `.gitignore` e `.gitattributes` para garantir que os 4 fixtures de log necessários (`git-diff.log`, `pytest-fail.log`, `tsc-fail.log`, `run.log`) sejam versionados e estejam presentes no checkout limpo do CI Linux/Windows.

### Security

- Rejeição determinística de symlinks/junctions vivos **e** pendentes (*dangling*) antes de I/O, `mkdirSync` ou `openSync` em `src/contracts/path-safety.ts`, `src/cli/shared.ts` e `src/adapters/telemetry/telemetry-ndjson.ts` (exit `2`, sem `existsSync` antes de `lstatSync` — `DEL-R3-01` / `BL-R4-09`).
- Paridade UNC (`assertNotUncPath`) estendida para `window --profile`, `contracts validate` e `FixtureCandidatesProvider` (`BL-R41-01`, `BL-R2-06`).
- Reutilização estrita de `redactMessage`/`redactValue` de `src/contracts/exit-codes.ts` no servidor MCP (`CODE-R3-01`) e ampliação de boundary para chaves prefixadas (`client_secret=`, `db_password=`, etc.) sem falsos positivos em `*tokens` (`BL-R4-10`).
- Zero binários `.node`, zero `tree-sitter-wasm`/BPE no bundle `dist/`, isolamento AST fora de `L0–L3`, `EPIPE` seguro no MCP `stdio` e `0/13` schemas anteriores modificados.

## [0.4.1-r4.1] - 2026-12-23

### Added

- **Round 4.1 (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`) — Onda 1.5 (Core Hardening & Adaptive Context Engine, `100% D3`):** tags `r4.1-core-hardening-adaptive-context` / `v0.4.1-r4.1`, veredito `/validate PASS 98.63/100` (5-dim) / `98.34/100` (3-crew), zero waivers, destravando `R3-CTX-DATA-PLANE` (`READY_FOR_DEFINE`).
- **Reconciliação pura em 7 estados (`src/domain/reconciliation.ts` — `GAP-01`):** comparação determinística de revisão (`BigInt` int/`vN`, SemVer, ISO-8601 UTC, incomparável → conflito), proteção de `L0` contra downgrade silencioso e invalidação transitiva BFS de dependentes (`depends_on_json`).
- **Calibração empírica offline do `TokenCounter` (`scripts/calibrate-token-counter.mjs`, `tests/fixtures/token-corpus/` — `GAP-03`):** corpus determinístico de `18` domínios (`36` amostras), `9` métricas medidas contra `js-tiktoken` e `gpt-tokenizer` (estritamente em `devDependencies`), script `npm run calibrate:tokens` e `ADR-003` revisado para `Accepted (Calibrated R4.1)`.
- **Estabilidade de prefixo em 3 níveis e `Capability Matrix` (`src/application/context-materializer.ts`, `src/adapters/materializer/simulated-materializer.ts`, `tests/fixtures/cache-stability/`, `design/CAPABILITY_MATRIX_HOSTS.md` — `GAP-04` + Seção 8):** separação formal entre `Internal Prefix Stability`, `Materialized Prefix Stability` e `Provider Cache Effectiveness` (`"UNKNOWN"` literal), detector de 8 causas de drift + integridade `tool_use`/`tool_result` em 9 cenários, e matriz oficial de 11 capacidades × 5 hosts com fontes primárias.
- **Empacotamento limpo `npm pack` (`assets/benchmarks/`, `scripts/verify-pack.mjs` — `GAP-05`):** bundle autossuficiente (`10` arquivos, `~64 KB < 500 KB`) incluído em `package.json#files` e gate `npm run verify:pack` (Linux e Windows no CI) validando `11/11` grupos CLI em instalação isolada com `0` `tests/fixtures/` e `0` imports BPE em `dist/`.
- **Motor adaptativo `D3` e ports/contratos congelados para `R3` (`GAP-06`):** `src/domain/proportional-budget.ts` (`32k–1M`, `per_item` XOR `global_envelope`), `src/domain/relevance.ts` (`relevance-d3-v1` pré-filtrado por segurança/escopo/confiança/`L0`), `src/domain/large-artifact.ts` (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`, `user_attachment != L0`, contenção de prompt injection), `src/domain/structural-chunker.ts` (zero WASM), `src/ports/code-provider.ts` (congelado p/ `R3`), `src/ports/context-materializer.ts` e `4` schemas aditivos Draft `2020-12` (`aether.ChunkDescriptor/v1`, `aether.ArtifactAdmissionPlan/v1`, `aether.MaterializedContext/v1`, `aether.ComparativeBenchmarkReport/v1`, total `13` schemas com `0/9` schemas R0 alterados).
- **Avaliação científica e benchmark comparativo 4×12 (`design/SCIENTIFIC_REFERENCES_ASSESSMENT.md`, `aether benchmark run --comparative --json` — Seções 9–10):** avaliação crítica de 5 papers, 7 docs oficiais e 4 implementações com higiene de licenças, replay real de 5 turnos de `session-pressure-01.json` (`BL-R4-01`) e comparação independente de `global_ceiling`, `aimd_enforced`, `proportional_budget` e `proportional_plus_relevance` sobre 12 dimensões com rótulos de origem explícitos (`estimated`/`simulated`/`observed`/`UNKNOWN`).
- **ADRs, testes e artefatos SDD:** `design/ADR-007-reconciliation-invalidation-and-materialized-stability.md`, `design/ADR-008-proportional-budget-relevance-and-large-artifacts.md`, `8` novas suítes de testes (`123/123` testes em `30/30` suítes, `AT-4101..AT-4126`), `RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md`, `SHIPPED_2026-12-23.md` e `CONSOLIDATED_REPORT_R4_1.md` em `.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT/`.

### Changed

- Versão da CLI elevada de `0.4.0` para `0.4.1` (`package.json`, `package-lock.json`, `manifest.yaml`, `tests/unit/cli.test.ts`), registrando os `4` schemas aditivos em `manifest.yaml` (total `13`).
- `aether context admit` passou a exigir explicitamente `--providers-dir` ou `--candidates` (mantendo `--fixtures-dir` como alias de compatibilidade/dev) e encerra com exit `2` sem criar `.db` quando omitido, removendo o fallback silencioso para `tests/fixtures/`.
- `aether benchmark run` passou a usar `assets/benchmarks/` por padrão e suporta `--workload-dir` e `--comparative`; removido `existsSync` redundante antes de `lstatSync` (`BL-R4-15`).
- `SqliteStoreAdapter` ganhou migração aditiva idempotente `STRICT=1` baseada em `PRAGMA table_info` (`available_b` em `window_states`/`checkpoints` — `BL-R4-12`; `depends_on_json` em `context_items`) e `commitAdmission` atômico (`DELETE`/`UPDATE`/`INSERT` + recompactação em duas fases sob `BEGIN IMMEDIATE`).
- `CalibratedLexicalTokenCounter` atualizado para scanner UTF-16 single-pass (`calibrated-lexical-v2`), reduzindo subestimação máxima de `-33.33%` para `-12.39%` (`0/36` amostras `> 15%`) e latência `100 KB` para `0.654–0.656 ms`.
- `README.md`, `design/ROUND_CONTROL.md` e `.github/workflows/ci.yml` atualizados com `R4.1 SHIPPED`, `R3 READY_FOR_DEFINE` e `npm run verify:pack` em Linux e Windows.

### Fixed

- `compose.ts` e `discover.ts` passaram a reconciliar revisões mais recentes válidas (`v1 → v2`), rejeitar obsoletas/conflitos e propagar revogações invalidando itens persistidos + dependentes transitivos no SQLite (`GAP-01`).
- `restore.ts` unificou o mutex por `cp.session_id` via pré-lookup não-vazador antes do lock (`BL-R4-02`).
- `compose.ts`/`admit.ts` passaram a impor `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` sobre L3 existentes + novos (`GAP-02`).
- `micro-fold.ts` passou a preservar `cwnd_l3`/`ssthresh_l3` reduzidos pós-fold, suportar `scoreItem` (exposto via `maintainWindow`) e evitar double-eviction/accounting incorreto em pares `tool_use`/`tool_result` (`GAP-02` / `P41-3`).
- `large-artifact.ts` passou a bloquear artefatos obrigatórios indivisíveis sempre que `totalTokens > availableHeadroom` (`P41-4`).

### Security

- Proteção `assertNotUncPath` e `resolveDbPath` aplicada integralmente em `src/cli/commands/context-admit.ts` (`requestPath`, `--providers-dir`/`--fixtures-dir`, `--candidates`, `--db`) com testes negativos UNC (`exit 2`, zero `.db` criado — `P41-5`).
- Contenção estrita em `large-artifact.ts` e `relevance.ts`: `user_attachment` jamais é promovido a `L0`, padrões de prompt injection são marcados com `untrusted_data: true` e pré-filtrados antes do ranking.
- Zero dependências BPE (`js-tiktoken`/`gpt-tokenizer`) no bundle de runtime `dist/` e `0/9` schemas congelados R0 modificados (comprovado via SHA-256).

## [0.4.0-r4] - 2026-12-23

### Added

- **Round 4 (`R4-CONTINUITY-TELEMETRY`) — Fechamento Formal da Onda 1 (MVP F1-A):** continuidade determinística de sessão (`AE-07`), telemetria append-only deduplicada com `"UNKNOWN"` explícito e runner reproduzível de benchmark (`AE-08`, 100% `D3`), tags `r4-continuity-telemetry` / `v0.4.0-r4`, veredito `/validate PASS 96.93/100` (5-dim) / `96.98/100` (3-crew).
- **Domínio puro e validação aditiva R4 (`src/domain/authorization.ts`, `src/application/r4-schemas.ts`):** revalidação determinística de `themis.TaskAuthorization/v3` (`revoked`/`expired`/`scope` exato `(workspace_id, project_id, role)`/`task_revision_digest`), SSOT `DEFAULT_FALLBACK_AVAILABLE_B` + `resolveSessionLacunaTokens()` e validadores Ajv 2020-12 strict aditivos mantendo intactos os `9` schemas R0 congelados em `contracts/`.
- **Ports e SQLite `STRICT` aditivo (`src/ports/telemetry-sink.ts`, `src/adapters/sqlite/`):** tabelas `checkpoints` (CAS `expected_revision`, digests SHA-256 `checkpoint_digest`/`context_items_digest`/`prefix_digest`, estado `TCP/AIMD`, `completed_side_effect_ids`) e `telemetry_events_seen` (`PRIMARY KEY (event_id)`), além de `BlobStoreStats` (`ntfs_retry_count`, `dedup_hit_rate`).
- **Telemetria NDJSON append-only e redaction SSOT (`src/adapters/telemetry/{redactor,telemetry-ndjson}.ts`):** validação strict `aether.MetricEvent/v1`, *redaction* automática antes da persistência reutilizando `src/contracts/exit-codes.ts`, `"UNKNOWN"` literal para métricas não observáveis, mapeamento semântico OpenTelemetry e rollback de append via `ftruncateSync` (com fallback seguro `truncateSync` no Windows).
- **Casos de uso e CLI lazy (`src/application/{checkpoint,restore,benchmark}.ts`, `src/cli/shared.ts`, `src/cli/commands/{session,benchmark}.ts`):** comandos `aether session checkpoint|restore --json` e `aether benchmark run --json`, com `allow_side_effects: false` (`side_effects_replayed: 0`) e pré-semeadura cross-run `seedSeenTelemetryEvents`.
- **Testes, negativos obrigatórios e documentação SDD:** `6` novas suítes (`authorization-domain`, `telemetry-ndjson`, `continuity-telemetry.property`, `session-continuity`, `benchmark-run`, `r4-mandatory-negatives`), totalizando `89/89` testes em `22/22` suítes (`fast-check` `numRuns: 100`), script `npm run verify:r4`, `RUNBOOK_R4_CONTINUITY_TELEMETRY.md` e `SHIPPED_2026-12-23.md` em `.agents/sdd/archive/R4-CONTINUITY-TELEMETRY/`.

### Changed

- Versão da CLI elevada de `0.3.0` para `0.4.0` (`package.json`, `package-lock.json`, `manifest.yaml`, `tests/unit/cli.test.ts`), com `commands.active_r4` ativando `session checkpoint|restore` e `benchmark run` (preservando `active_r0`, `active_r1` e `active_r2`).
- Fechados os `6` itens selecionados do backlog `LOW` do Round 2 (`BL-R2-01`, `BL-R2-04`, `BL-R2-05`, `BL-R2-07`, `BL-R2-09`, `BL-R2-10`): propagação de `previous_compaction_reason`, extração de `src/cli/shared.ts`, persistência de `window_states` em `commitAdmission`, padronização `lstatSync` em R0/R1, lookup cross-scope unificado em exit `6` não-vazador e métricas `BlobStoreStats`.
- `scripts/run-gate.mjs` e `.github/workflows/ci.yml` atualizados com smokes R4 (`session checkpoint`, `session restore`, `benchmark run`) e `npm run verify:r4` garantindo `stderr === ''` e `< 500ms` nos comandos interativos.
- `README.md` e `design/ROUND_CONTROL.md` atualizados refletindo a conclusão formal da **Onda 1 (MVP F1-A)** e o backlog `LOW` residual (`BL-R4-01..15`) direcionado à Onda 2 (`R3`/`R5`).

### Fixed

- Centralização de `DEFAULT_FALLBACK_AVAILABLE_B` e `resolveSessionLacunaTokens()` em `src/domain/authorization.ts` com propagação explícita de `availableB` validado (`exit 2` se inválido) em `checkpoint.ts`, `restore.ts` e `benchmark.ts` (`GAP-01` / `P4-1`).
- Deduplicação cross-run real em `benchmark run --telemetry-path`: sufixo determinístico `-${runTimestamp}` em `event_id` e pré-semeadura `seedSeenTelemetryEvents` validada com `lstatSync` (`GAP-02` / `P4-2`).
- Substituição dos literais de `restore_count`/`restore_rate` pelos contadores reais `restoreAttempts`/`successfulRestores` em `src/application/benchmark.ts` (`GAP-03` / `P4-3`).
- Garantia de cleanup `store?.close()` + `rmSync(tempDir)` dentro de `try/finally` em `src/cli/commands/benchmark.ts` (`GAP-04` / `P4-4`).
- Contorno do `EPERM` de `ftruncateSync` sobre descritor `O_APPEND` no Windows via fallback controlado `closeSync` + `truncateSync(safeTarget, prevSize)` em `telemetry-ndjson.ts`.

### Security

- Bloqueio obrigatório (`exit 3`, `side_effects_replayed: 0`) em `restore` para `themis.TaskAuthorization/v3` revogada ou expirada (mesmo com cache quente), mudança material de revisão, `prefix_digest_mismatch` ou `checkpoint_digest_corrupted`.
- Validação strict Ajv `2020-12` (`additionalProperties: false`) em `aether.MetricEvent/v1` executada antes **e** após a *redaction* SSOT, impedindo vazamento de segredos sintéticos ou descarte silencioso de campos extras.
- Padronização `lstatSync` + rejeição de symlinks/UNC em `context-admit`, `contracts-validate`, `session`, `benchmark` (incluindo pré-semeadura NDJSON) e resposta genérica exit `6` não-vazadora em consultas cross-scope (`BL-R2-07`, `BL-R2-09`).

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
