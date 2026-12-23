# BUILD REPORT: Round 2 — TCP/AIMD Window Controller & Output Plane (`R2-TCP-AIMD-OUTPUT-PLANE`)

> Relatório de execução da Fase 3 (`/build`) do Round 2 (`AE-02`, `AE-05`), 100% determinístico (`D3`), com fechamento integral dos 4 chunks / 37 entradas planejadas em [DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md](../features/DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md) e dos 11 itens de backlog `LOW` do Round 1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`).

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R2-TCP-AIMD-OUTPUT-PLANE` (Onda 1 / MVP F1-A, 100% `D3`) |
| **Date** | `2026-12-23` |
| **Author** | `build-agent` |
| **Status** | `PASSED` (`Ready for Validate`) |
| **Source DEFINE** | [DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md](../features/DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md) (`15/15`) |
| **Source DESIGN** | [DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md](../features/DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md) |
| **ADRs Implementados** | [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md) |
| **Runtime** | Node.js `v24.19.0` (SQLite `3.53.3`, FTS5 nativo), Windows 11 / PowerShell 5.1 |

---

## Chunk Execution Log

| Chunk | Escopo | Entradas | Status | Verificação |
| :--- | :--- | :---: | :---: | :--- |
| **Chunk 1** | Domínio puro (`lacuna-policy`, `state-machine`, `tcp-aimd-window`), Ports (`output-filter`, `blob-store`, `compaction-strategy`) e higiene `BL-R1-01/04/07/09/10` | `1–8` | ✅ Passed | `typecheck` exit `0`, `unit` + `property` verdes |
| **Chunk 2** | Adapters (`AtomicBlobStore`, `metadata-extractor`, `SnipOutputFilter`, `RtkOutputFilter`, `registry`, SQLite `schema.ts` `STRICT`+FTS5+triggers, `sqlite-store.ts`, `ports/sqlite-store.ts`) | `9–16` | ✅ Passed | `blob-store.test.ts`, `output-filter.test.ts`, `fts5-artifacts.test.ts` verdes |
| **Chunk 3** | Application (`output-offload`, `output-restore`, `micro-fold`, `window-control`, evolução de `compose.ts` e `admit.ts`) e CLI lazy (`output.ts`, `window.ts`, `index.ts`, `help.ts`, `describe.ts`, `manifest.yaml`) | `17–27` | ✅ Passed | `output-window-cli.test.ts`, `cli.test.ts` verdes, smokes `< 500ms` |
| **Chunk 4** | Gate (`scripts/run-gate.mjs` `BL-R1-11`), suítes `unit`/`property`/`integration`/stress `25k+`, `BL-R1-08`, `package.json` (`verify:r2`) e `README.md` (`BL-R1-12`) | `28–37` | ✅ Passed | `npm run verify:r2` e `npm run verify` exit `0` |

---

## Arquivos Criados e Modificados

### Criados (23 arquivos)
- **Domain:** `src/domain/lacuna-policy.ts`, `src/domain/state-machine.ts`, `src/domain/tcp-aimd-window.ts`
- **Ports:** `src/ports/output-filter.ts`, `src/ports/blob-store.ts`, `src/ports/compaction-strategy.ts`
- **Adapters:** `src/adapters/blob/atomic-blob-store.ts`, `src/adapters/output-filter/metadata-extractor.ts`, `src/adapters/output-filter/snip-adapter.ts`, `src/adapters/output-filter/rtk-adapter.ts`, `src/adapters/output-filter/registry.ts`
- **Application:** `src/application/output-offload.ts`, `src/application/output-restore.ts`, `src/application/micro-fold.ts`, `src/application/window-control.ts`
- **CLI:** `src/cli/commands/output.ts`, `src/cli/commands/window.ts`
- **Tests:** `tests/unit/tcp-window-domain.test.ts`, `tests/unit/blob-store.test.ts`, `tests/unit/output-filter.test.ts`, `tests/unit/fts5-artifacts.test.ts`, `tests/property/tcp-window.property.test.ts`, `tests/integration/output-window-cli.test.ts`

### Modificados (15 arquivos)
- `src/contracts/registry.ts` (`BL-R1-01` + `active_r2` opcional)
- `src/adapters/fixture-providers/fixture-providers.ts` (`BL-R1-04`, `BL-R1-07`, `BL-R1-09`, `BL-R1-10`)
- `src/adapters/sqlite/schema.ts` (`BL-R1-06`, `window_states`, `artifacts`, `artifacts_fts` + triggers `ai`/`ad`/`au`)
- `src/ports/sqlite-store.ts` (tipos R2 e métodos opcionais retrocompatíveis)
- `src/adapters/sqlite/sqlite-store.ts` (`getWindowState`, `commitWindowMaintain`, `upsertArtifact`, `getArtifactByUri`, `searchArtifactsFts`, `buildSafeFts5Query`, wrap de erro em índices `ux_context_items_*`)
- `src/application/compose.ts` (`BL-R1-03` + `BL-R1-05`)
- `src/application/admit.ts` (passa `currentWindowState` e `previousStableTurnsUnderExit` para `composeProjection`)
- `src/cli/commands/describe.ts` (`active_r2` opcional)
- `src/cli/commands/help.ts` (tópicos `output`, `output offload|filter|restore`, `window`, `window inspect|maintain`)
- `src/cli/index.ts` (roteamento lazy de `output` e `window`)
- `manifest.yaml` (moveu comandos R2 de `planned` → `active_r2`)
- `scripts/run-gate.mjs` (`BL-R1-11`: `spawnSync` validando `stderr === ''` + smokes R2 `< 500ms`)
- `tests/integration/context-admit.test.ts` (`BL-R1-08` + `BL-R1-04/09/10`)
- `package.json` (`verify:r2`)
- `README.md` (`BL-R1-12` + comandos R2)

*(Ajuste adicional mínimo durante o build: `src/application/admit.ts` e `src/cli/commands/describe.ts` atualizados em complemento ao manifesto para conectar `BL-R1-05` entre turnos e tipar `active_r2` em `describe`.)*

---

## Fechamento do Backlog `LOW` do Round 1 (`11/11`)

| ID | Status | Evidência Direta |
| :--- | :---: | :--- |
| `BL-R1-01` | ✅ | `src/contracts/registry.ts` usa `compareCodeUnits`; scan `LOCALE_COMPARE_SRC_COUNT=0`; testado em `tcp-window-domain.test.ts` |
| `BL-R1-03` | ✅ | `src/application/compose.ts` emite `'required_ref_budget_overflow'` preservando exit `3`; testado em `tcp-window-domain.test.ts` |
| `BL-R1-04` | ✅ | `FixtureCandidatesProvider` espelha `untrusted_data: true` em plain-object `content`; testado em `context-admit.test.ts` |
| `BL-R1-05` | ✅ | `compose.ts` e `admit.ts` usam `evaluateWindowState` dinâmico (`FLOW_NORMAL`/`MICRO_PRESSURE`/`COMPACTION`/`CRITICAL`); testado em `tcp-window-domain.test.ts` e `output-window-cli.test.ts` |
| `BL-R1-06` | ✅ | `ux_context_items_session_layer_pos` e `ux_context_items_session_ref` em `schema.ts`; testado em `fts5-artifacts.test.ts` (rejeita duplicatas) |
| `BL-R1-07` | ✅ | Helper compartilhado `runFixtureDiscovery` extraído em `fixture-providers.ts`; suíte R1 100% verde |
| `BL-R1-08` | ✅ | Asserção explícita de redaction (`not.toContain('tok-leak-abc')`, `toContain('Bearer [REDACTED]')`) no teste `SQLITE_IOERR` |
| `BL-R1-09` | ✅ | `MAX_FIXTURE_FILES = 100` e `MAX_TOTAL_FIXTURE_BYTES = 20 MiB` em `loadJsonFiles`; testado em `context-admit.test.ts` |
| `BL-R1-10` | ✅ | `lstatSync` + `realpathSync` containment em `loadJsonFiles` e `lstatSync` em `FixtureCandidatesProvider`; teste junction/symlink adicionado |
| `BL-R1-11` | ✅ | `scripts/run-gate.mjs` usa `spawnSync` (`runSmokeWithSla`) validando `status === 0` e `stderr === ''` em todos os smokes |
| `BL-R1-12` | ✅ | Tabela de configuração (`eagerCompile: false`, `lazy: true`, `AtomicBlobStore` retries) documentada em `README.md` |

---

## Métricas de Qualidade, Stress `25k+` e Cold Start

### Testes e Typecheck (`npm run verify:r2` & `npm run verify`)
- **TypeScript (`src/` + `tests/`):** `0` erros (`strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`).
- **Vitest:** `15/15` arquivos passaram, **`57/57` testes passaram** (`0` falhas; duração `2.74s`–`2.87s`).
  - `fast-check`: `3` novas propriedades R2 (`AT-206`, `AT-207`, `AT-208`) com `numRuns: 100` cada (`+` propriedades R0/R1 preservadas).
- **Restore byte-a-byte (`SHA-256`):** `100%` idêntico para todas as 3 fixtures `25k+` tokens (`AT-201`).

### Stress Test `25k+` Tokens (`tests/fixtures/outputs/`)

| Fixture | Engine | Tokens Raw | Tokens Filtrados | Redução | Paths Preservados | Diagnósticos | Restore `SHA-256` |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `pytest-fail.log` | `snip` | `51,760` | `416` | **`99.2%`** | `2` | `7` | Idêntico (`0` B diff) |
| `pytest-fail.log` | `rtk` | `51,760` | `361` | **`99.3%`** | `2` | `7` | Idêntico (`0` B diff) |
| `tsc-fail.log` | `snip` | `59,711` | `16,148` | **`73.0%`** | `750` | `751` | Idêntico (`0` B diff) |
| `tsc-fail.log` | `rtk` | `59,711` | `11,124` | **`81.4%`** | `750` | `751` | Idêntico (`0` B diff) |
| `git-diff.log` | `snip` | `54,808` | `3,340` | **`93.9%`** | `260` | `0` | Idêntico (`0` B diff) |
| `git-diff.log` | `rtk` | `54,808` | `2,756` | **`95.0%`** | `260` | `0` | Idêntico (`0` B diff) |

### Cold Start & Pureza de Canal (`scripts/run-gate.mjs verify`, Windows 11 / Node `v24.19.0`)

| Comando | Status | `stderr` | Cold Start | SLA `< 500ms` |
| :--- | :---: | :---: | :---: | :---: |
| `doctor --json --strict-compile` | `0` | `""` | OK (`sqlite=3.53.3`, `contracts=9`) | ✅ |
| `context admit --json` | `0` | `""` | `305ms` (attempt `1/3`) | ✅ |
| `output offload --json` | `0` | `""` | `153ms` (attempt `1/3`) | ✅ |
| `output filter --json` | `0` | `""` | `149ms` (attempt `1/3`) | ✅ |
| `output restore --json` | `0` | `""` | `135ms` (attempt `1/3`) | ✅ |
| `window inspect --json` | `0` | `""` | `131ms` (attempt `1/3`) | ✅ |
| `window maintain --json` | `0` | `""` | `140ms` (attempt `1/3`) | ✅ |

### Higiene Estática & Gate V9
- `TODO_FIXME_COUNT=0`
- `LOCALE_COMPARE_SRC_COUNT=0`
- `STMT_CLOSE_COUNT=0`
- `SQLITE_IMPORT_OUTSIDE_ADAPTER_COUNT=0` *(única ocorrência textual de `node:sqlite` fora de `src/adapters/sqlite/` é string de ajuda em `src/cli/commands/help.ts:94`)*
- `V9_SISTER_IMPORTS_COUNT=0`
- `CRLF_COUNT=0`, `NO_EOF_LF_COUNT=0`, `LARGE_FILES_COUNT=0` (`<= 500 KB`)
- `STRAY_RUNTIME_COUNT=0` (zero `.db`/`.db-wal`/`.db-shm`/`.tmp` soltos no repo)
- Nenhum commit e nenhum `git push` realizados nesta fase.

---

## Desvios e Observações

- **2 arquivos auxiliares atualizados além do manifesto literal de 37 linhas:** `src/application/admit.ts` (propagar `currentWindowState` e `previousStableTurnsUnderExit` para `composeProjection`, fechando `BL-R1-05` ponta a ponta) e `src/cli/commands/describe.ts` (incluir `active_r2?: readonly ManifestCommandEntry[]` no tipo `DescribeReport`).
- **Correção tipográfica durante o build:** `resolveJsonModule: false` exigiu ler `tests/fixtures/sessions/session-pressure-01.json` via `readFileSync` + `JSON.parse` em `tests/unit/tcp-window-domain.test.ts`, e anotação explícita `: TcpWindowState` em `tests/property/tcp-window.property.test.ts`.
- **Contratos R0 (`contracts/`):** `0` mutações; todos os `9` schemas Draft `2020-12` preservados.

---

## Remediação Pass 1 (`P2-1..P2-10` — Fechamento de `GAP-01..GAP-09` + Quick-Wins `LOW`)

Executada em `2026-12-23` conforme [ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md](./ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md) após veredito `CONDITIONAL` (`90.62/100`) do Pass 1:

| Item | Gaps Fechados | Mudanças Principais | Evidência |
| :--- | :---: | :--- | :--- |
| **`P2-1`** | `GAP-01` | `engine: { type: 'string', multiple: true }` em `output filter` e `window maintain` (`src/cli/index.ts`, `src/cli/commands/window.ts`, `src/ports/output-filter.ts`) + teste negativo `--engine snip --engine rtk` sem efeito colateral | `tests/integration/output-window-cli.test.ts` (exit `2`, zero `.db`/`.blob`) |
| **`P2-2`** | `GAP-02`, `GAP-10` | `omissionsByRef` (`Map`) garante unicidade de `ref` ao promover `micro_folded_l3` → `l3_evicted_to_blob`; `stable_turns_under_exit` zerado quando o fold mantém `MICRO_PRESSURE` | `tests/unit/tcp-window-domain.test.ts` (`min_stable_turns = 2`) |
| **`P2-3`** | `GAP-03` | `isPureInMemoryUri` agora usa `createHash('sha256').update(rawBuffer).digest('hex')` | `tests/unit/tcp-window-domain.test.ts` (prefixo igual → URIs SHA-256 distintas) |
| **`P2-4`** | `GAP-04`, `GAP-21` | `buildSafeFts5Query` movido para `src/ports/sqlite-store.ts` com tetos `MAX_FTS5_QUERY_CHARS = 1024` e `MAX_FTS5_QUERY_TERMS = 32`; `output-restore.ts` importa de `ports/` (reexport em `sqlite-store.ts`) | `tests/unit/fts5-artifacts.test.ts` (exit `2` acima do teto) |
| **`P2-5`** | `GAP-05` | Injeção de `extractMetadata` / `outputFilter` em `output-offload.ts` e `window-control.ts` a partir de `src/cli/commands/{output,window}.ts` | Zero imports `../adapters/` em `src/application/` |
| **`P2-6`** | `GAP-06` *(SQLite)*, `GAP-26a` | `runMicroFold` retorna `artifactRecords[]`; `commitWindowMaintain` persiste `artifacts`/`artifacts_fts` dentro da tx CAS `BEGIN IMMEDIATE`; `ROLLBACK` protegido em `try/catch` | `tests/unit/fts5-artifacts.test.ts` (CAS stale → `0` órfãos) |
| **`P2-7`** | `GAP-07` | `redactMessage` expandido para `Authorization: Basic|Digest|Token`, `cookie`, `set-cookie`, `x-api-key` e tokens standalone (`ghp_`, `github_pat_`, `AKIA`, `xox[baprs]-`, `AIza`, `sk-`, PEM) | `tests/unit/redaction.test.ts` (tokens sintéticos dinâmicos) |
| **`P2-8`** | `GAP-08`, `GAP-19` | `.github/workflows/ci.yml` atualizado (`npm run verify:r2` Linux + `npm run verify` Windows NTFS); `runDoctorStrict()` migrado para `spawnSync` validando `stderr === ''` | `npm run verify` exit `0` (`stderr=''`) |
| **`P2-9`** | `GAP-11`, `GAP-12` | Testes CLI `COMPACTION --safe-boundary` e legenda/basename `rtk`; rejeição symlink/junction em `blob-store.test.ts`; triggers `artifacts_au`/`artifacts_ad` + `integrity-check` em `fts5-artifacts.test.ts`; `README.md` sincronizado com `ADR-004`/`ADR-005` e `RUNBOOK_R2` | `16/16` suítes, `62/62` testes verdes |
| **`P2-10`** | `GAP-09` | Criado [RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md](./RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md) (backup WAL+blobs, rebuild FTS5, triagem exit `6`, limpeza `.tmp`, nota dual-write `BL-R2-11` e rollback `v0.2.0-r1`) | Artefato publicado |
| *Quick-wins* | `GAP-14`, `GAP-15`, `GAP-22` | Removidos `EXIT_CODE_RE`/`errorPathsSet`/`void` mortos em `metadata-extractor.ts`; checagem `inDiffFile` antes de `HEADER_META_RE` em `snip-adapter.ts`; checagem de prefixo `..` exata em `atomic-blob-store.ts` e `fixture-providers.ts` | `typecheck` + `output-filter.test.ts` + `blob-store.test.ts` verdes |

### Revalidação Pós-Remediação (`npm run verify:r2; npm run verify`)
- **TypeScript (`src/` + `tests/`):** `0` erros.
- **Vitest:** **`16/16` arquivos passaram, `62/62` testes passaram** (`2.97s` em `verify:r2`, `3.20s` em `verify`).
- **Cold Starts & Pureza de Canal (`scripts/run-gate.mjs verify`):**
  - `doctor --json --strict-compile`: `OK` (`stderr=''`, `node=v24.19.0`, `sqlite=3.53.3`, `contracts=9`)
  - `context admit --json`: `333ms` (`stderr=''`, attempt `1/3`)
  - `output offload --json`: `163ms` (`stderr=''`, attempt `1/3`)
  - `output filter --json`: `169ms` (`stderr=''`, attempt `1/3`)
  - `output restore --json`: `173ms` (`stderr=''`, attempt `1/3`)
  - `window inspect --json`: `142ms` (`stderr=''`, attempt `1/3`)
  - `window maintain --json`: `150ms` (`stderr=''`, attempt `1/3`)

---

## Next Step

**Ready for:** Delta `/validate` (Pass 2 — `SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`).
