# ROADMAP: `R1-CONTROL-PLANE-CORE` Remediation

> Plano cirúrgico de remediação para mover o Round 1 (`R1-CONTROL-PLANE-CORE`) de **`BLOCKED` (`88.76/100`)** para **`PASS` incondicional (`>= 95/100` esperado, `>= 90/100` em todas as 5 dimensões)**.

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R1-CONTROL-PLANE-CORE` |
| **Generated At** | `2026-12-22` |
| **Current Score** | `88.76/100` *(3-crew: `88.58/100`)* |
| **Target Score** | `>= 90/100` em cada uma das 5 dimensões (`>= 95/100` composto) |
| **Current Verdict** | **`BLOCKED`** (`0 CRITICAL`, `2 HIGH`, `7 MEDIUM`, `4 LOW`, `1 LOW Lifecycle`) |
| **Remediation Owner** | `build-agent` |
| **Related Validation** | [VALIDATION_REPORT_R1_CONTROL_PLANE_CORE.md](./VALIDATION_REPORT_R1_CONTROL_PLANE_CORE.md) |

---

## Remediation Summary

Os `2` defeitos `HIGH` (`GAP-01`, `GAP-02`), os `7` `MEDIUM` (`GAP-03..GAP-09`) e os `4` `LOW` (`GAP-10..GAP-13`) são todos cirúrgicos e não exigem alteração de contratos JSON Schema `2020-12` nem de `ADR-001`/`ADR-002`/`ADR-003`.

### Target Outcome

O Round 1 estará pronto para `RUNBOOK_R1` e `/ship` quando:
- `P1-1` a `P1-10` estiverem implementados e verificados com `[direct/pass]` em `npm run verify:r1` e `npm run verify`;
- `0 CRITICAL` e `0 HIGH` restarem após re-auditoria independente;
- Todas as 5 dimensões no delta `/validate` (Pass 2) atingirem `>= 90.0`;
- `RUNBOOK_R1_CONTROL_PLANE_CORE.md` for emitido após o veredito **`PASS`**.

---

## Priority Backlog

| Priority | ID | Gap(s) | Task (Cirúrgica) | Effort | Suggested Assignee |
| :---: | :---: | :---: | :--- | :---: | :--- |
| **P1** | **`P1-1`** | `GAP-01` (`HIGH`) | Trocar `item_id TEXT PRIMARY KEY` por `PRIMARY KEY (session_id, item_id)` em `src/adapters/sqlite/schema.ts:17-34` e gravar `item.item_id` puro em `src/adapters/sqlite/sqlite-store.ts:277` (sem prefixo `${session_id}:`). | S | `(direct)` |
| **P1** | **`P1-2`** | `GAP-02` (`HIGH`) | Aplicar teto rígido `limits.available_b` sobre `existingByLayer.L1` em `src/application/compose.ts:219-223`: se item `L1` existente exceder `available_b`, bloquear com `exit 3` caso esteja em `requiredRefs` ou omitir como `budget_exceeded` (`cache_prefix_intact: false`). | S | `(direct)` |
| **P1** | **`P1-3`** | `GAP-03` (`MED`) | Validar pós-admissão em `src/application/compose.ts:225-255` que **todo** item em `input.requiredRefs` (inclusive `L1–L3`) está presente em `admittedItems`; caso contrário retornar `kind: 'blocked'` (`exit 3`, zero mutação DB). | S | `(direct)` |
| **P1** | **`P1-4`** | `GAP-04` (`MED`) | Inicializar `nextPositionByLayer[layer]` via `max(position) + 1` (em vez de `.length`) e incrementar `position` **apenas** quando o item for efetivamente admitido em `src/application/compose.ts:153-179,225-255`. | S | `(direct)` |
| **P1** | **`P1-5`** | `GAP-05` (`MED`) | Substituir as 3 chamadas `localeCompare()` por comparador UTF-16 code-unit determinístico (`a < b ? -1 : a > b ? 1 : 0`) em `prefix-stability.ts:12`, `compose.ts:49,51` e `fixture-providers.ts:58`; serializar elementos `undefined` de array em `canonicalJson()` como `'null'`. | S | `(direct)` |
| **P1** | **`P1-6`** | `GAP-06` (`MED`) | Envolver `PRAGMA` + `INIT_SCHEMA_SQL` em `try/catch` chamando `this.db.close()` em erro (`sqlite-store.ts:177-186`); envolver `store.getSessionItems()` em `try/catch` lançando `ProcessError(EXIT_CODES.OPERATIONAL_FAILURE)` (`admit.ts:174-176`). | S | `(direct)` |
| **P1** | **`P1-7`** | `GAP-07` (`MED`) | Tornar criação do SQLite WAL em disco **lazy** para caminhos inexistentes (`context-admit.ts:134-165` / `sqlite-store.ts`): não criar diretório/arquivo `.db` antes de validar `--candidates`, `discover` e `compose`, garantindo zero arquivo órfão em exit `2/3/4/5`. | M | `(direct)` |
| **P1** | **`P1-8`** | `GAP-08`, `GAP-10` (`MED`/`LOW`) | Em `fixture-providers.ts`: (a) aplicar `stats.size <= MAX_CANDIDATE_FILE_BYTES` (`10 MiB`) em `loadJsonFiles()` e compartilhar leitura única em cache entre `Themis`/`Metis`/`Logos`; (b) forçar `untrusted_data: true` em `FixtureCandidatesProvider`. | S | `@data-contracts-engineer` |
| **P1** | **`P1-9`** | `GAP-09` (`MED`) | Ampliar suítes Vitest (`context-admit.test.ts`, `sqlite-store.test.ts`, `domain-control-plane.test.ts`): (1) `AT-102` checando `session.prefix_digest` e `admitted_items[].item_id` exatos entre turnos; (2) regressões de `GAP-02`, `GAP-03`, `GAP-04`, `GAP-05`, `GAP-06`, `GAP-07`, `GAP-08`, `GAP-10`; (3) teste `aether context admit - --json` (`stdin`); (4) teste direto `commitAdmission()` CAS existente + `ROLLBACK`; (5) teste subprocesso `execFileAsync` `< 500ms` para `context admit` (`exit 0`). | M | `@test-generator` |
| **P1** | **`P1-10`** | `GAP-11`, `GAP-12`, `GAP-13` (`LOW`) | Extrair `probeSqliteRuntime()` para `src/adapters/sqlite/probe.ts` e remover carve-out de `doctor.ts` no scan estático; remover validação dupla entre `context-admit.ts` e `admit.ts`; limpar `restore_uri` de `revoked_contribution` em `discover.ts:87`. | S | `(direct)` |
| **P1** | **`P1-11`** | Gate Pass 2 | Re-executar delta `/validate R1-CONTROL-PLANE-CORE` com `SpecCrew`, `CodeCrew`, `DeliveryCrew` e `CouncilCrew`. | S | `CouncilCrew` |
| **P2** | **`P2-1`** | `GAP-14` (`LOW` Lifecycle) | Gerar `RUNBOOK_R1_CONTROL_PLANE_CORE.md` após `PASS` e executar `/ship R1-CONTROL-PLANE-CORE` (`README.md`, `CHANGELOG.md`, tags Git). | S | `ship-agent` |

---

## Workstreams

| Workstream | Objective | Owner | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Specification alignment** | Fechar `AT-102` (`GAP-01`), `GAP-02` e `GAP-03` | `build-agent` | `SpecCrew >= 95` |
| **Code quality & Architecture** | Fechar `GAP-04..GAP-06`, `GAP-09`, `GAP-11..GAP-13` | `build-agent` | `CodeCrew >= 95` (`Code` e `Arch`) |
| **Security and DevOps** | Fechar `GAP-08` (`10 MiB` em fixtures) e `GAP-10` (`untrusted` em candidates) | `@data-contracts-engineer` | `DeliveryCrew Sec >= 95` |
| **Production readiness** | Fechar `GAP-07` (lazy DB) e gerar `RUNBOOK_R1` após `PASS` | `build-agent` / `ship-agent` | `DeliveryCrew Ops >= 95` |

---

## Execution Plan

| Phase | Scope | Entry Criteria | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **1. Stabilize (`HIGH`)** | `P1-1`, `P1-2` | Revisão do `VALIDATION_REPORT` v1 | `item_id`/`prefix_digest` preservados entre turnos e `used_tokens <= available_b` invariável |
| **2. Complete (`MEDIUM`)** | `P1-3` a `P1-8` | Fase 1 concluída | Zero omissão de `required_ref`, zero colisão `position`, `D3` locale-free, lazy DB, `10 MiB` fixtures |
| **3. Harden & Test (`LOW` + Regressions)** | `P1-9`, `P1-10` | Fase 2 concluída | `npm run verify:r1` e `npm run verify` verdes com todos os novos testes |
| **4. Revalidate (Pass 2)** | `P1-11` → `P2-1` | Fase 3 concluída | Delta `/validate` **`PASS`** (`>= 90` em todas as 5 dimensões), `RUNBOOK_R1` gerado |

---

## Acceptance Criteria

| Criterion | Verification |
| :--- | :--- |
| `0 CRITICAL`, `0 HIGH` | Delta `/validate` Pass 2 (`VALIDATION_REPORT` v2) |
| Todas as 5 dimensões `>= 90.0` | `CouncilCrew` Pass 2 |
| `AT-102` continuidade persistida | `session1.prefix_digest === session2.prefix_digest` e `item_id` idêntico entre turnos |
| Zero `.db` órfão em exit `2/3/4/5` | Teste de integração `GAP-07` |
| Cold starts `< 500ms` (incluindo subprocesso `context admit`) | Vitest + `Stopwatch` Windows 11 |

---

## Risk Register

| Risk | Impact | Likelihood | Mitigation | Owner |
| :--- | :---: | :---: | :--- | :--- |
| Mudança de PK em `context_items` quebrar testes de schema | Low | Low | Sem bancos produtivos ainda; atualizar `schema.ts` + `sqlite-store.ts` e rodar toda a suíte | `build-agent` |
| Lazy DB em `SqliteStoreAdapter` alterar semântica de `inspectPragmas()` | Medium | Low | Abrir fisicamente apenas em `commitAdmission()` ou quando `existsSync(dbPath)` for `true` | `build-agent` |

---

## Revalidation Checklist

- [ ] `P1-1` a `P1-10` concluídos e verificados.
- [ ] `npm run verify:r1` e `npm run verify` exit `0`.
- [ ] `BUILD_REPORT_R1_CONTROL_PLANE_CORE.md` atualizado com o ciclo de remediação.
- [ ] Delta `/validate R1-CONTROL-PLANE-CORE` (Pass 2) executado com veredito **`PASS`**.
- [ ] `RUNBOOK_R1_CONTROL_PLANE_CORE.md` gerado somente após `PASS`.

---

## Notes

- Este roadmap substitui qualquer autorização de `/ship` até que o delta `/validate` (Pass 2) aprove o Round 1.
