# REMEDIATION ROADMAP: `R2-TCP-AIMD-OUTPUT-PLANE` (`P2-1..P2-10`)

> Plano cirúrgico priorizado derivado do [VALIDATION_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md](./VALIDATION_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md) (`CONDITIONAL`, `90.62/100`, `0 CRITICAL`, `0 HIGH`, `9 MEDIUM`, `17 LOW`) para zerar **100% dos gaps `MEDIUM`**, elevar **todas as dimensões `>= 90.0`** (meta `>= 94.0`) e desbloquear o **`PASS`** no delta `/validate` (Pass 2) → `/ship`.

## Objetivo e Escopo

| Métrica | Estado Atual (Pass 1) | Meta (Pass 2) |
| :--- | :---: | :---: |
| **`CRITICAL` / `HIGH` / `MEDIUM`** | `0 / 0 / 9` | **`0 / 0 / 0`** |
| **SpecCrew (`Edge Cases`)** | `91.55` (`88.0`) | **`>= 95.0` (`>= 93.0`)** |
| **CodeCrew (`Code` / `Arch`)** | `90.0` / `91.0` | **`>= 94.0` / `>= 95.0`** |
| **DeliveryCrew (`Sec` / `Ops`)** | `91.0` / `88.0` | **`>= 95.0` / `>= 94.0`** |
| **Composite (5-Dim / 3-Crew)** | `90.62` / `90.73` | **`>= 94.5`** |

> [!NOTE]
> **Princípio YAGNI / Escopo R2:** todas as alterações abaixo são cirúrgicas, retrocompatíveis com os `9` contratos R0 congelados e preservam `100% D3`, lazy CLI (`< 500ms`), Gate V9 e zero novas dependências de runtime.

---

## 1. Plano Cirúrgico de Remediação (`P2-1..P2-10`)

### Bloco A — Corretude Funcional & Edge Cases (eleva `SpecCrew` / `Edge Cases`)

#### `P2-1` — Fechar `GAP-01`: exclusividade `Snip` XOR `RTK` com `--engine` duplicado na CLI
- **Arquivos:** `src/cli/index.ts:519,716`, `tests/integration/output-window-cli.test.ts`
- **Mudança:**
  - Alterar `engine: { type: 'string' }` para `engine: { type: 'string', multiple: true }` nos `parseArgs` de `output filter` e `window maintain`.
  - Encaminhar `engines: values.engine` para `validateExclusiveEngine(...)` antes de abrir SQLite ou Blob Store.
  - Adicionar teste negativo em `output-window-cli.test.ts` invocando `--engine snip --engine rtk` e validando exit `2`, `stdout === ''`, `stderr` JSON e zero `.blob`/`.db` criados.
- **Critério de aceite:** `AT-202` 100% `PASS`.

#### `P2-2` — Fechar `GAP-02` + `GAP-10`: `omissions[]` único em `micro-fold` e reset de `stable_turns_under_exit`
- **Arquivos:** `src/application/micro-fold.ts:207-211,239-247,296-309`, `tests/unit/tcp-window-domain.test.ts`
- **Mudança:**
  - No Passo B (`currentTotal > soft_ceiling`), ao remover um item de `foldedUpdates`, substituir/remover a entrada `micro_folded_l3` correspondente em `omissions[]` antes de registrar `l3_evicted_to_blob` (ou emitir `omissions[]` apenas ao final do Passo B com mapa por `ref`).
  - Quando o override mantiver `effectiveWindowState = 'MICRO_PRESSURE'` apesar de `finalTotals.total <= exit_ceiling`, zerar `next_state.stable_turns_under_exit = 0`.
  - Adicionar asserção de unicidade de `ref` em `omissions[]` e teste de `min_stable_turns = 2`.

#### `P2-3` — Fechar `GAP-03`: digest SHA-256 real em `isPureInMemoryUri`
- **Arquivos:** `src/application/micro-fold.ts:72-81`, `tests/unit/tcp-window-domain.test.ts`
- **Mudança:**
  - Substituir `rawBuffer.toString('hex').slice(0, 64).padEnd(64, '0')` por `createHash('sha256').update(rawBuffer).digest('hex')` (reutilizando `node:crypto`, já usado em `src/domain/prefix-stability.ts`).
  - Adicionar teste unitário confirmando que dois buffers com mesmos 32 bytes iniciais produzem URIs `artifact://sha256/...` distintas e iguais ao SHA-256 real.

---

### Bloco B — Arquitetura Hexagonal, Transações & Segurança (eleva `CodeCrew` & `Security`)

#### `P2-4` — Fechar `GAP-04` + `GAP-21`: extrair `buildSafeFts5Query` de `adapters/sqlite/` e limitar query
- **Arquivos:** `src/ports/sqlite-store.ts`, `src/adapters/sqlite/sqlite-store.ts:104-119`, `src/application/output-restore.ts:1`, `tests/unit/fts5-artifacts.test.ts`
- **Mudança:**
  - Mover `buildSafeFts5Query` para `src/ports/sqlite-store.ts` (ou utilitário puro sem `node:sqlite`) e reexportar em `sqlite-store.ts` para retrocompatibilidade.
  - Atualizar `src/application/output-restore.ts:1` para não importar `adapters/sqlite/sqlite-store.js` (zero `node:sqlite` transitivo em `application/`).
  - Adicionar teto defensivo em `buildSafeFts5Query` (ex.: `<= 1024` chars e `<= 32` termos; acima disso lançar `ProcessError` exit `2` `INVALID_SCHEMA_OR_ARGS`).
  - Adicionar teste unitário cobrindo escape FTS5 e rejeição de query acima do teto.

#### `P2-5` — Fechar `GAP-05`: injetar `OutputFilter` / metadata extractor em `application/`
- **Arquivos:** `src/application/output-offload.ts:2-3`, `src/application/window-control.ts:2`, `src/cli/commands/output.ts`, `src/cli/commands/window.ts`, `src/ports/output-filter.ts`
- **Mudança:**
  - Definir/expor tipo de porta (`resolveFilter` / `extractMetadata` ou `OutputFilter` já resolvido) em `src/ports/output-filter.ts`.
  - Receber as dependências via `input`/options em `output-offload.ts` e `window-control.ts`, fazendo a composição concreta apenas na borda CLI (`src/cli/commands/`).
  - Remover todos os imports `../adapters/` de `src/application/`.

#### `P2-6` — Fechar `GAP-06` (parte SQLite) + `GAP-26a`: `upsertArtifact` na transação CAS e `ROLLBACK` protegido
- **Arquivos:** `src/application/micro-fold.ts`, `src/application/window-control.ts`, `src/ports/sqlite-store.ts`, `src/adapters/sqlite/sqlite-store.ts:449-451`, `tests/unit/fts5-artifacts.test.ts`
- **Mudança:**
  - Fazer `runMicroFold` retornar `artifactRecords[]` (sem chamar `store.upsertArtifact` isoladamente antes do CAS).
  - Persistir `artifactRecords[]` dentro da mesma transação `BEGIN IMMEDIATE` de `commitWindowMaintain` (evitando linhas `artifacts`/FTS5 órfãs em conflito CAS exit `4` ou estado `CRITICAL`).
  - Envolver `db.exec('ROLLBACK')` em `try/catch` no `runInImmediateTx` para nunca mascarar o erro original de I/O.
  - Adicionar teste verificando que conflito CAS em `window maintain` não grava `artifacts` órfãos.
  - *(Nota: a atomicidade filesystem `.blob` ↔ SQLite via mark-and-sweep GC fica explicitamente documentada em `RUNBOOK_R2` e delegada ao backlog `BL-R2-11` / R3–R4.)*

#### `P2-7` — Fechar `GAP-07`: endurecer `redactMessage`
- **Arquivos:** `src/contracts/exit-codes.ts:125-133`, `tests/integration/context-admit.test.ts` (ou novo `tests/unit/redaction.test.ts`)
- **Mudança:**
  - Cobrir `Authorization:\s*(?:Basic|Digest|Token)\s+\S+` (redigindo scheme + credencial), headers `cookie`, `set-cookie` e `x-api-key`.
  - Redigir padrões standalone alinhados a `scripts/check-secrets.mjs:7-15`: `ghp_`, `github_pat_`, `AKIA`, `sk-`, `xox[baprs]-`, `AIza` e blocos/headers PEM de chave privada.
  - Adicionar testes unitários negativos garantindo zero vazamento em `stderr`.

---

### Bloco C — Operação, CI, Testes & Runbook (eleva `Operational Readiness` `88.0 → >= 94.0`)

#### `P2-8` — Fechar `GAP-08` + `GAP-19`: CI Round 2 (Linux + Windows) e `runDoctorStrict` via `spawnSync`
- **Arquivos:** `.github/workflows/ci.yml:34-38,41-68`, `scripts/run-gate.mjs:41-60`
- **Mudança:**
  - Atualizar job Linux para `npm run verify:r2` (e comentário Round 2).
  - Adicionar execução de `npm run verify` no job Windows (cobrindo smokes R2 NTFS, `stderr === ''` e `< 500ms`).
  - Migrar `runDoctorStrict()` em `scripts/run-gate.mjs` de `execFileSync` para `spawnSync` validando explicitamente `status === 0` e `stderr === ''`.

#### `P2-9` — Fechar `GAP-11` + `GAP-12`: cobertura de testes R2 e sincronização de `README.md`
- **Arquivos:** `tests/integration/output-window-cli.test.ts:146-148`, `tests/unit/blob-store.test.ts`, `tests/unit/fts5-artifacts.test.ts`, `README.md:16,19,24,62,68,171,187,235,248,256-260,270-273`
- **Mudança:**
  - `output-window-cli.test.ts`: adicionar teste CLI de `window maintain --safe-boundary` em `COMPACTION` (`D3`) e validar legenda `@d0=.../` + basename para `rtk` em `AT-201`.
  - `blob-store.test.ts`: adicionar teste explícito de rejeição de symlink em `objects/`/`blob`.
  - `fts5-artifacts.test.ts`: adicionar testes de sincronismo dos triggers `artifacts_ad`/`artifacts_au` (`DELETE`/`UPDATE`) e `INSERT INTO artifacts_fts(artifacts_fts) VALUES('integrity-check')`.
  - `README.md`: atualizar badges/contagens para os números finais do Round 2 (`57/57+`, suítes atualizadas, R2 `READY_FOR_VALIDATE`/`SHIPPED`) e linkar `ADR-004` e `ADR-005`.

#### `P2-10` — Fechar `GAP-09`: publicar `RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md`
- **Arquivo:** `.agents/sdd/reports/RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md` (seguindo o padrão de `RUNBOOK_R1_CONTROL_PLANE_CORE.md`)
- **Conteúdo mínimo obrigatório:**
  1. Backup/checkpoint coordenado `.aether/aether.db` (WAL) + `.aether/blobs/`.
  2. Rebuild e verificação FTS5 (`INSERT INTO artifacts_fts(artifacts_fts) VALUES('rebuild')` e `'integrity-check'`).
  3. Triagem de corrupção SHA-256 (exit `6`) e recuperação de `.tmp` órfãos.
  4. Nota operacional de dual-write não-atômico (blob em disco → SQLite) até implementação de `output gc` (`BL-R2-11`).
  5. Procedimento de rollback seguro para `v0.2.0-r1` (DDL R2 aditivo; sem `ALTER TABLE DROP`).

---

## 2. Decisões Claras de Escopo: Quick-Win `LOW` Opcional vs. Backlog (`BL-R2-*`)

### Quick-Wins `LOW` Opcionais *(incluir apenas se o diff for trivial)*
| ID | Backlog Ref | Local | Decisão |
| :--- | :--- | :--- | :--- |
| `GAP-14` | `BL-R2-02` | `src/adapters/output-filter/metadata-extractor.ts` | Remover `void EXIT_CODE_RE;` / `void errorPathsSet;` se tocar o arquivo em `P2-5`. |
| `GAP-15` | `BL-R2-03` | `src/adapters/output-filter/snip-adapter.ts` | Mover checagem de saída de `inDiffFile` (`exit_code:`) antes de `HEADER_META_RE`. |
| `GAP-22` | `BL-R2-08` | `src/adapters/blob/atomic-blob-store.ts:116`, `fixture-providers.ts:69` | Trocar `rel.startsWith('..')` por `rel === '..' \|\| rel.startsWith('../') \|\| rel.startsWith('..\\')`. |

### Deferir Explicitamente para Backlog `R3/R4` *(não bloqueia `PASS` no R2)*
| ID | Backlog Ref | Motivo do Deferimento | Round Alvo |
| :--- | :--- | :--- | :---: |
| `GAP-13` | `BL-R2-01` | Fallback `compactionReason` em `COMPACTION` mantido — baixo impacto funcional; revisar quando `D2` entrar | `R4` / pós-MVP |
| `GAP-16` | `BL-R2-04` | Extração de `src/cli/shared.ts` e split de `src/cli/index.ts` (790 linhas) — refatoração estrutural melhor ao adicionar comandos R3/R4 | `R3` / `R4` |
| `GAP-17` | `BL-R2-05` | Persistir `window_states` em `commitAdmission` — só relevante se `min_stable_turns > 1` for adotado | `R4` |
| `GAP-18` | `BL-R2-06` | `realpathSync` de ancestral em `FixtureCandidatesProvider` — fixtures locais controladas; defesa em profundidade | `R3` / `R4` |
| `GAP-20` | `BL-R2-07` | Padronizar `statSync` → `lstatSync` em comandos R0/R1 (`context-admit.ts`, `contracts-validate.ts`) | `R3` / `R4` |
| `GAP-23` | `BL-R2-09` | Unificar exit code de `session_id` cross-scope em `window-control.ts` (decisão de contrato CLI) | `R4` |
| `GAP-24` | `BL-R2-10` | Contadores de retry NTFS / taxa de dedup SHA-256 — **escopo explícito de `MetricEvent` NDJSON** | **`R4`** |
| `GAP-25` | `BL-R2-11` | Comando `output gc` (mark-and-sweep contra `artifacts.blob_rel_path`) + invocação de `cleanupOrphanTemps()` | **`R3` / `R4`** |
| `GAP-26b` | `BL-R2-12` | Opção `maxBytes` programática em `AtomicBlobStoreOptions` (CLI já impõe `10 MiB`) | `R3` / `R4` |

---

## 3. Checklist de Execução e Gate de Saída (Pass 2)

- [ ] `P2-1` (`GAP-01`): `--engine` duplicado retorna exit `2` + teste negativo.
- [ ] `P2-2` (`GAP-02`, `GAP-10`): `omissions[]` sem duplicata + reset `stable_turns_under_exit` + testes.
- [ ] `P2-3` (`GAP-03`): `isPureInMemoryUri` com SHA-256 real + teste.
- [ ] `P2-4` (`GAP-04`, `GAP-21`): `buildSafeFts5Query` fora de `adapters/sqlite/` + teto length/termos + teste.
- [ ] `P2-5` (`GAP-05`): zero imports `../adapters/` em `src/application/`.
- [ ] `P2-6` (`GAP-06` SQLite, `GAP-26a`): `upsertArtifact` na tx CAS + `ROLLBACK` em `try/catch` + teste.
- [ ] `P2-7` (`GAP-07`): `redactMessage` expandido + testes negativos.
- [ ] `P2-8` (`GAP-08`, `GAP-19`): `.github/workflows/ci.yml` atualizado (`verify:r2` Linux + `verify` Windows) + `runDoctorStrict` via `spawnSync`.
- [ ] `P2-9` (`GAP-11`, `GAP-12`): testes CLI/Blob/FTS5 adicionados + `README.md` atualizado com `ADR-004`/`ADR-005`.
- [ ] `P2-10` (`GAP-09`): `RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md` publicado.
- [ ] `npm run verify:r2; npm run verify` com exit `0` (`[direct/pass]`), `stderr === ''` e cold starts `< 500ms`.
- [ ] Delta `/validate` (Pass 2) emitido com **`PASS`** (`>= 90` em todas as dimensões, `0 CRITICAL`, `0 HIGH`, `0 MEDIUM`).
