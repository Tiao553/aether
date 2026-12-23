# VALIDATION REPORT: `R2-TCP-AIMD-OUTPUT-PLANE` (v2 — Delta Pass 2 Gate)

> Veredito oficial atualizado do quality gate multi-agente para a Fase 3.5 (`/validate` **Pass 2 — Delta**) do AgentSpec SDD, consolidando **SpecCrew**, **CodeCrew** e **DeliveryCrew** após a remediação cirúrgica `P2-1..P2-10` e a prova direta de execução runtime do orquestrador (`npm run verify`).

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R2-TCP-AIMD-OUTPUT-PLANE` (Onda 1 / MVP F1-A, 100% `D3`) |
| **Validation Pass** | `Pass 2 — Delta` *(anterior: `v1` em `2026-12-23`, `CONDITIONAL`, `90.62/100`)* |
| **Generated At** | `2026-12-23` |
| **Validation Score** | **`97.08/100`** *(fórmula 5 dimensões `30/25/20/15/10`; 3-crew ponderada `40/35/25`: **`97.10/100`**)* |
| **Verdict** | **`PASS`** *(incondicional: todas as dimensões `>= 96.0`, `0 CRITICAL / 0 HIGH / 0 MEDIUM`)* |
| **Runbook Present** | **`YES`** — [RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md](./RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md) |
| **Target Release Tag** | `v0.3.0-r2` *(Fase 4 — `/ship`)* |
| **Gate Owner** | `CouncilCrew` |
| **Source Artifacts** | [CREW_SPEC_R2.md](./CREW_SPEC_R2.md), [CREW_CODE_R2.md](./CREW_CODE_R2.md), [CREW_DELIVERY_R2.md](./CREW_DELIVERY_R2.md), [ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md](./ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md), [RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md](./RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md), [ROUND_CONTROL.md](../../../design/ROUND_CONTROL.md) |

---

## 1. Executive Gate Decision

O **`CouncilCrew`** concede veredito **`PASS` incondicional** ao **Round 2 (`R2-TCP-AIMD-OUTPUT-PLANE` — `AE-02`, `AE-05`, 100% `D3`)** após a remediação cirúrgica `P2-1..P2-10` e re-auditoria independente delta pelos 3 crews. O score composto subiu de **`90.62/100`** (`CONDITIONAL`) para **`97.08/100`** (`+6.46` na fórmula de 5 dimensões; **`97.10/100`**, `+6.37`, na agregação 3-crew ponderada), com **todas as dimensões e sub-dimensões `>= 96.0`**, **`0 CRITICAL`**, **`0 HIGH`**, **`0 MEDIUM`**, **Gate V9 `PASS`**, **`14/14` `AT-201..AT-214` aprovados**, **`11/11` `BL-R1-*` fechados**, **`RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md` publicado** e prova direta de execução runtime pelo orquestrador (`npm run verify` exit `0`, `16/16` suítes, `62/62` testes Vitest/`fast-check`, `doctor --json --strict-compile OK`, smokes `spawnSync` `168ms–341ms < 500ms`, `stderr === ''`).

**100% dos 9 gaps `MEDIUM` do Pass 1 (`GAP-01..GAP-09`) foram fechados**, além dos gaps `LOW` prioritários e quick-wins (`GAP-10`, `GAP-11`, `GAP-14`, `GAP-15`, `GAP-19`, `GAP-21`, `GAP-22` e `GAP-26a`). Os resíduos remanescentes são exclusivamente `LOW` não-bloqueantes (todos mapeados no backlog `BL-R2-*` para `R3/R4` e nota de atualização final de metadados/badges no `/ship`). **Fase 4 (`/ship R2-TCP-AIMD-OUTPUT-PLANE` → `v0.3.0-r2`) está oficialmente desbloqueada.**

---

## 2. Gate Criteria

| Gate | Pass Condition | Pass 1 | Pass 2 | Evidence |
| :--- | :--- | :---: | :---: | :--- |
| **Specification Alignment** | `>= 90` (incl. sub-dims), `AT-201..AT-214` `PASS` | `CONDITIONAL` (`91.55`, `Edge 88.0`) | **`PASS` (`97.10`, `Edge 96.0`)** | `SpecCrew`: `GAP-01..03`, `GAP-10`, `GAP-11` fechados; `0` findings em aberto |
| **Code Quality** | `>= 90`, `D3` puro, tipos strict, testes verdes | `CONDITIONAL` (`90.0`) | **`PASS` (`96.5`)** | `CodeCrew`: `GAP-02`, `GAP-03`, `GAP-06` (SQLite), `GAP-14`, `GAP-15`, `GAP-22`, `GAP-26a` fechados; `62/62` `[direct/pass]` |
| **Architecture Fidelity** | `>= 90`, hexagonal puro, Gate V9, `ADR-004`/`005` | `CONDITIONAL` (`91.0`) | **`PASS` (`97.5`)** | `CodeCrew`: zero `../adapters/` e zero `node:sqlite` transitivo em `src/application/` (`GAP-04`, `GAP-05`) |
| **Security & DevOps** | `>= 90`, redaction, escopo, limites, SHA-256 | `CONDITIONAL` (`91.0`) | **`PASS` (`97.5`)** | `DeliveryCrew`: `GAP-07` (`redactMessage`), `GAP-21` (tetos FTS5), `GAP-22` (prefixo `..`) fechados |
| **Operational Readiness** | `>= 90`, CI R2, runbook, `< 500ms`, `stderr === ''` | `FAIL` (`88.0`) | **`PASS` (`97.0`)** | `DeliveryCrew`: `GAP-08` (CI Linux+Windows), `GAP-09` (`RUNBOOK_R2`), `GAP-19` (`spawnSync`), smokes `168–341ms` |
| **Zero `CRITICAL/HIGH/MEDIUM`** | `CRITICAL=0`, `HIGH=0`, `MEDIUM=0` | `FAIL` (`9 MEDIUM`) | **`PASS` (`0 / 0 / 0`)** | `0 CRITICAL`, `0 HIGH`, `0 MEDIUM`, `9 LOW` residuais deferidos (`BL-R2-*`) |

---

## 3. Scoring Breakdown (Pass 1 → Pass 2)

### 3.1. Fórmula de 5 Dimensões (Template Canônico — `30 / 25 / 20 / 15 / 10`)

| Dimension | Crew | Weight | Pass 1 | Pass 2 | Delta | Weighted (P2) | Local (`>=90`) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Specification Alignment** | `SpecCrew` | `30%` | `91.55` | **`97.10`** | `+5.55` | `29.130` | **PASS** *(sub-dim `Edge Cases = 96.0`)* |
| **Code Quality** | `CodeCrew` | `25%` | `90.00` | **`96.50`** | `+6.50` | `24.125` | **PASS** |
| **Architecture Fidelity** | `CodeCrew` | `20%` | `91.00` | **`97.50`** | `+6.50` | `19.500` | **PASS** |
| **Security & DevOps** | `DeliveryCrew` | `15%` | `91.00` | **`97.50`** | `+6.50` | `14.625` | **PASS** |
| **Production Readiness** | `DeliveryCrew` | `10%` | `88.00` | **`97.00`** | `+9.00` | `9.700` | **PASS** |
| **Composite (5-Dim)** | **`CouncilCrew`** | **`100%`** | `90.62` | **`97.08`** | **`+6.46`** | **`97.080`** | **`PASS`** |

```text
score_5dim = (97.10 * 0.30) + (96.50 * 0.25) + (97.50 * 0.20) + (97.50 * 0.15) + (97.00 * 0.10)
           = 29.130 + 24.125 + 19.500 + 14.625 + 9.700
           = 97.080 = 97.08 / 100
```

### 3.2. Agregação 3-Crew (`40 / 35 / 25`)

| Método | `SpecCrew` (`40%`) | `CodeCrew` (`35%`) | `DeliveryCrew` (`25%`) | Pass 1 | **Pass 2** |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Ponderada (Primária):** Code `96.94` (`25/20`), Deliv `97.30` (`15/10`) | `97.10` (`38.840`) | `96.944` (`33.931`) | `97.30` (`24.325`) | `90.73` | **`97.10 / 100`** *(exato `97.096`; com `96.94`: `97.094`)* |
| Média simples interna: Code `97.00`, Deliv `97.25` | `97.10` (`38.840`) | `97.00` (`33.950`) | `97.25` (`24.313`) | `90.67` | **`97.10 / 100`** *(exato `97.103`)* |
| Piso por crew (`min` das trilhas): `97.10 / 96.50 / 97.00` | `97.10` (`38.840`) | `96.50` (`33.775`) | `97.00` (`24.250`) | `90.12` | **`96.87 / 100`** |
| Piso estrito de sub-dimensões: `96.00 / 96.50 / 97.00` | `96.00` (`38.400`) | `96.50` (`33.775`) | `97.00` (`24.250`) | `88.70` | **`96.43 / 100`** |

**Scorecard `ROUND_CONTROL.md`:** `97.10 / 96.94 / 97.30 / 97.08 (PASS)`.

---

## 4. Crew Scorecard Breakdown

| Crew | Weight (3-Crew) | Score (Pass 1 → Pass 2) | Verdict | Key Finding |
| :--- | :---: | :---: | :---: | :--- |
| **SpecCrew** (Functional) | `40%` | `91.55` → **`97.10`** (`+5.55`) | **`PASS`** | `14/14` `AT-201..AT-214`, `11/11` `BL-R1-*` fechados; `0 CRITICAL / 0 HIGH / 0 MEDIUM / 0 LOW` |
| **CodeCrew** (Technical) | `35%` | `90.44` → **`96.94`** (`+6.50`) | **`PASS`** | `Code 96.5` / `Arch 97.5`; zero `../adapters/` e `node:sqlite` em `application/`; `0/0/0`, `3 LOW` residuais |
| **DeliveryCrew** (Operations) | `25%` | `89.80` → **`97.30`** (`+7.50`) | **`PASS`** | `Sec 97.5` / `Ops 97.0`; `RUNBOOK_R2` presente; CI R2 Linux+Windows; `0/0/0`, `6 LOW` deferidos |
| **COMPOSITE** | **`100%`** | `90.62` → **`97.08`** (5-dim) / **`97.10`** (3-crew) | **`PASS`** | **Final Quality Gate Decision — Liberado para `/ship` (`v0.3.0-r2`)** |

---

## 5. Delta Closure Matrix (`GAP-01..GAP-09` & demais fechados)

| ID | Severidade (P1) | Roadmap Ref | Status (P2) | Evidência Consolidada |
| :--- | :---: | :---: | :---: | :--- |
| **`GAP-01`** | `MEDIUM` | `P2-1` | **CLOSED** | `src/cli/index.ts:519,552,716,747`: `engine: { type: 'string', multiple: true }` encaminhado via `engines: values.engine` antes de abrir SQLite/Blob Store; teste `--engine snip --engine rtk` em `output-window-cli.test.ts` (exit `2`, `stdout === ''`, zero `.db`/`.blob`). |
| **`GAP-02`** | `MEDIUM` | `P2-2` | **CLOSED** | `src/application/micro-fold.ts`: `omissionsByRef` (`Map`) substitui `micro_folded_l3` por `l3_evicted_to_blob` sem duplicar `ref` e remove `foldEntry` de `foldedUpdates`; testado em `tcp-window-domain.test.ts`. |
| **`GAP-03`** | `MEDIUM` | `P2-3` | **CLOSED** | `src/application/micro-fold.ts:72-80`: `isPureInMemoryUri` usa `createHash('sha256').update(rawBuffer).digest('hex')`; testado em `tcp-window-domain.test.ts`. |
| **`GAP-04`** | `MEDIUM` | `P2-4` | **CLOSED** | `buildSafeFts5Query` movido para `src/ports/sqlite-store.ts:14-46` (reexportado em `sqlite-store.ts`); `output-restore.ts` sem import transitivo de `node:sqlite`. |
| **`GAP-05`** | `MEDIUM` | `P2-5` | **CLOSED** | DI de `extractMetadata` / `outputFilter` via ports na borda CLI (`src/cli/commands/{output,window}.ts`); **zero** imports `../adapters/` em `src/application/`. |
| **`GAP-06`** | `MEDIUM` | `P2-6` | **CLOSED** *(SQLite; fs → `BL-R2-11`)* | `runMicroFold` retorna `artifactRecords[]`; `commitWindowMaintain` persiste atomicamente dentro de `BEGIN IMMEDIATE` após `UPDATE_SESSION_CAS_SQL` (`changes === 1`); zero órfãos SQLite em conflito CAS (`exit 4`). Dual-write `.blob` → SQLite documentado em `RUNBOOK_R2` Seção 5 e deferido para `BL-R2-11`. |
| **`GAP-07`** | `MEDIUM` | `P2-7` | **CLOSED** | `src/contracts/exit-codes.ts:125-156`: cobre `Basic`/`Digest`/`Token`/`Bearer`, `cookie`, `set-cookie`, `x-api-key`, PEM e padrões de `scripts/check-secrets.mjs`; testado em `tests/unit/redaction.test.ts`. |
| **`GAP-08`** | `MEDIUM` | `P2-8` | **CLOSED** | `.github/workflows/ci.yml`: Linux executa `verify:r2` + `verify`; Windows NTFS executa `verify`. |
| **`GAP-09`** | `MEDIUM` *(Lifecycle)* | `P2-10` | **CLOSED** | [RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md](./RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md) publicado (backup WAL+blobs, rebuild/integrity FTS5, triagem exit `2/3/4/6`, limpeza `.tmp`, nota dual-write e rollback `v0.2.0-r1`). |
| **`GAP-10`** | `LOW` | `P2-2` | **CLOSED** | `micro-fold.ts:288-315`: `overrideForcesMicroPressure` zera `stable_turns_under_exit = 0`; teste `min_stable_turns: 2`. |
| **`GAP-11`** | `LOW` | `P2-9` | **CLOSED** | Testes adicionados: `COMPACTION --safe-boundary` CLI (`output-window-cli.test.ts:471-521`), legenda `@d0=.../` + basename `rtk` (`147-156`), symlink/junction `objects/` e shard (`blob-store.test.ts`), triggers `au`/`ad` + `integrity-check` (`fts5-artifacts.test.ts`). |
| **`GAP-12`** | `LOW` | `P2-9` / `/ship` | **SYNCED** *(badges no `/ship`)* | `README.md` sincronizado com `62/62`, `16/16`, `verify:r2`, `ADR-004`, `ADR-005` e `RUNBOOK_R2`. Atualização final de badge/tag (`v0.3.0-r2`) e `Status` do runbook executada no `/ship`. |
| **`GAP-14`** | `LOW` | Quick-win | **CLOSED** | Código morto (`EXIT_CODE_RE`, `errorPathsSet`, `void`) removido de `metadata-extractor.ts`. |
| **`GAP-15`** | `LOW` | Quick-win | **CLOSED** | Saída de `inDiffFile` (`exit_code:` / `=== `) movida antes de `HEADER_META_RE` em `snip-adapter.ts:52-63`. |
| **`GAP-19`** | `LOW` | `P2-8` | **CLOSED** | `runDoctorStrict()` em `scripts/run-gate.mjs:41-72` migrado para `spawnSync`, validando `status === 0` e `stderr === ''`. |
| **`GAP-21`** | `LOW` | `P2-4` | **CLOSED** | `MAX_FTS5_QUERY_CHARS = 1024` e `MAX_FTS5_QUERY_TERMS = 32` em `src/ports/sqlite-store.ts:14-46`; coberto em `fts5-artifacts.test.ts`. |
| **`GAP-22`** | `LOW` | Quick-win | **CLOSED** | Checagem `rel === '..' \|\| startsWith('../') \|\| startsWith('..\\')` em `atomic-blob-store.ts:116` e `fixture-providers.ts:69`. |
| **`GAP-26a`** | `LOW` | `P2-6` | **CLOSED** | `db.exec('ROLLBACK')` protegido em `try/catch` em `src/adapters/sqlite/sqlite-store.ts:449-457`. |

---

## 6. Consolidated `LOW` Backlog Table (`BL-R2-*` → Round 3 / Round 4)

| Backlog ID | Origem / Gap | Crew | Local | Descrição | Round Alvo |
| :--- | :--- | :---: | :--- | :--- | :---: |
| **`BL-R2-01`** | `GAP-13` | `CodeCrew` (P1) | `src/domain/state-machine.ts` | Fallback hardcoded `compactionReason: 'l0_l1_prefix_saturated'` ao permanecer em `COMPACTION` (revisar quando `D2` entrar). | `R4` / pós-MVP |
| **`BL-R2-04`** | `GAP-16` | `CodeCrew` (P1) | `src/cli/commands/{output,window}.ts`, `src/cli/index.ts` | Extrair `src/cli/shared.ts` e dividir `src/cli/index.ts` (~790 linhas). | `R3` / `R4` |
| **`BL-R2-05`** | `GAP-17` | `CodeCrew` (P1) | `src/application/admit.ts` | Persistir `window_states` em `commitAdmission` (relevante se `min_stable_turns > 1`). | `R4` |
| **`BL-R2-06`** | `GAP-18` | `CodeCrew` (P1) | `src/adapters/fixture-providers/fixture-providers.ts` | `realpathSync` de diretório ancestral em `FixtureCandidatesProvider`. | `R3` / `R4` |
| **`BL-R2-07`** | `GAP-20` / `SEC-02` | `DeliveryCrew` | `src/cli/commands/{context-admit,contracts-validate}.ts` | Padronizar `statSync` → `lstatSync` nos comandos R0/R1. | `R3` / `R4` |
| **`BL-R2-09`** | `GAP-23` / `SEC-05` | `DeliveryCrew` | `src/application/window-control.ts` | Unificar exit code de `session_id` cross-scope (`6` vs `2`). | `R4` |
| **`BL-R2-10`** | `GAP-24` / `OPS-06` | `DeliveryCrew` | `src/adapters/blob/atomic-blob-store.ts` | Contadores de retry NTFS e taxa de dedup `SHA-256` em `MetricEvent` NDJSON. | **`R4`** |
| **`BL-R2-11`** | `GAP-25` / `OPS-03b`, `OPS-07` | `DeliveryCrew` | `src/adapters/blob/atomic-blob-store.ts` | Comando `aether output gc` (mark-and-sweep de `.blob` órfãos do dual-write contra `artifacts.blob_rel_path` + `cleanupOrphanTemps()`). | **`R3` / `R4`** |
| **`BL-R2-12`** | `GAP-26b` / `OPS-08b` | `DeliveryCrew` | `src/adapters/blob/atomic-blob-store.ts` | Opção programática `maxBytes` em `AtomicBlobStoreOptions` (CLI já impõe `10 MiB`). | `R3` / `R4` |
| **`BL-R2-13`** | `Code LOW-01` (P2) | `CodeCrew` (P2) | `src/ports/sqlite-store.ts:1,17-44`, `output-filter.ts:1` | Extrair sanitizadores puros (`buildSafeFts5Query`) e desacoplar `ProcessError` de `src/ports/`. | `R3` / `R4` |
| **`BL-R2-14`** | `Code LOW-02` (P2) | `CodeCrew` (P2) | `src/cli/commands/output.ts:279`, `window.ts:195-196` | Instanciar `AtomicBlobStore` apenas no branch URI (não `--query`) e unificar `engine`/`engines` em `WindowMaintainCliOptions` junto a `BL-R2-04`. | `R3` / `R4` |
| **`BL-R2-15`** | `Code LOW-03` (P2) | `CodeCrew` (P2) | `src/adapters/output-filter/{snip,rtk}-adapter.ts` | Compartilhar `PY_PASSED_RE` e `HEADER_META_RE` via `metadata-extractor.ts`. | `R3` / `R4` |

*(Fechados no Pass 2 e removidos da fila aberta: `BL-R2-02`/`GAP-14`, `BL-R2-03`/`GAP-15`, `BL-R2-08`/`GAP-22`.)*

---

## 7. Evidence Register

| Evidence Type | Expected Source | Status | Notes |
| :--- | :--- | :---: | :--- |
| Requirements | `CREW_SPEC_R2.md` (Pass 2) | Verified (static) | `97.10/100` (`0/0/0/0`; `AT-201..AT-214`, `11/11` `BL-R1-*`) |
| Code & Architecture | `CREW_CODE_R2.md` (Pass 2) | Verified (static) | `Code 96.5` / `Arch 97.5` (`0/0/0`, `3 LOW` residuais) |
| Security & Ops | `CREW_DELIVERY_R2.md` (Pass 2) | Verified (static) | `Sec 97.5` / `Ops 97.0` (`0/0/0`, `6 LOW` deferidos, `RUNBOOK_R2` presente) |
| Build, Typecheck & Tests | `npm run verify` (orquestrador) | **`[direct/pass]`** | Exit `0`, `16/16` suítes, `62/62` testes Vitest/`fast-check`, `doctor --json --strict-compile OK` (`stderr === ''`) |
| Cold Starts & Channel Purity | `spawnSync` smokes (orquestrador) | **`[direct/pass]`** | `stderr === ''`; `context admit 341ms`, `output offload 191ms`, `output filter 193ms`, `output restore 175ms`, `window inspect 172ms`, `window maintain 168ms` (todos `< 500ms`) |
| Subagent Shell Limitation | `SpecCrew` / `CodeCrew` / `DeliveryCrew` | Explicit gap | Subagentes read-only; prova runtime fornecida diretamente pelo orquestrador acima |

---

## 8. Blocking Issues (Must Fix Before `/ship`)

**Nenhum.** (`0 CRITICAL`, `0 HIGH`, `0 MEDIUM`.)

---

## 9. Next Steps & Phase Handoff

- **Fase Atual:** **`PASS` incondicional** — todos os critérios do gate local (`>= 90` por dimensão, `0 CRITICAL/HIGH/MEDIUM`, `RUNBOOK_R2` presente, `[direct/pass]`) foram atendidos.
- **Próximo Passo:** Executar **`/ship R2-TCP-AIMD-OUTPUT-PLANE`** para:
  1. Atualizar versão/badges/status finais para **`v0.3.0-r2`** em `package.json`, `package-lock.json`, `manifest.yaml`, `README.md`, `CHANGELOG.md` e cabeçalho `Status` de `RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md` (`GAP-12`).
  2. Arquivar os artefatos do Round 2 + `SHIPPED_2026-12-23.md` em `.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE/`.
  3. Criar commit e tags anotadas (`r2-tcp-aimd-output-plane`, `v0.3.0-r2`) na branch `master`, carregando `BL-R2-01..BL-R2-15` (abertos) para `R3`/`R4`.
