# VALIDATION REPORT: `R1-CONTROL-PLANE-CORE` (v2 — Delta Re-Validation)

> Veredito oficial final do quality gate multi-agente para a Fase 3.5 (`/validate`) do AgentSpec SDD, pós-remediação cirúrgica **`P1-1..P1-10`**.

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R1-CONTROL-PLANE-CORE` |
| **Generated At** | `2026-12-22` |
| **Supersedes** | v1 (`BLOCKED`, `88.76/100` — `2 HIGH`, `7 MEDIUM`, `Spec 86.2`, `Code 84.0`) |
| **Validation Score** | **`96.00/100`** *(fórmula 5 dimensões; 3-crew `40/35/25`: **`96.07/100`**)* |
| **Verdict** | **`PASS`** *(incondicional — zero waivers; todas as 5 dimensões `>= 94.0`)* |
| **Recommended Artifact** | [RUNBOOK_R1_CONTROL_PLANE_CORE.md](./RUNBOOK_R1_CONTROL_PLANE_CORE.md) |
| **Gate Owner** | `CouncilCrew` |
| **Source Artifacts** | [DEFINE_R1_CONTROL_PLANE_CORE.md](../features/DEFINE_R1_CONTROL_PLANE_CORE.md), [DESIGN_R1_CONTROL_PLANE_CORE.md](../features/DESIGN_R1_CONTROL_PLANE_CORE.md), [BUILD_REPORT_R1_CONTROL_PLANE_CORE.md](./BUILD_REPORT_R1_CONTROL_PLANE_CORE.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md) |

---

## Executive Summary

Após a execução integral da remediação cirúrgica **`P1-1..P1-10`** (fechando `GAP-01..GAP-13` e movendo o gate sequencial estrito `< 500ms` de `context admit --json` para `scripts/run-gate.mjs`), os 3 crews independentes (`SpecCrew`, `CodeCrew`, `DeliveryCrew`) re-auditaram o código e as evidências diretas (`npm run verify:r1` exit `0`, `9/9` suítes, `40/40` testes, `TODO_COUNT=0`, `npm run verify` exit `0`, `doctor --json --strict-compile OK`, `context admit --json OK` em `396ms < 500ms`).

O **`CouncilCrew`** confirmou **`0 CRITICAL`**, **`0 HIGH`** e **`0 MEDIUM`**, elevando o score composto de **`88.76`** para **`96.00/100`** (**`+7.24`**) e emitindo o veredito oficial **`PASS`**. O [RUNBOOK_R1_CONTROL_PLANE_CORE.md](./RUNBOOK_R1_CONTROL_PLANE_CORE.md) foi gerado (`GAP-14` fechado) e o Round 1 está liberado para a **Fase 4 (`/ship`)**.

### Decision

| Decision Item | Result |
| :--- | :--- |
| **Production readiness** | **`APPROVED`** — pronto para `/ship R1-CONTROL-PLANE-CORE` |
| **Runbook eligibility** | **`ELIGIBLE`** — gerado [RUNBOOK_R1_CONTROL_PLANE_CORE.md](./RUNBOOK_R1_CONTROL_PLANE_CORE.md) |
| **Roadmap eligibility** | `NOT REQUIRED` — [ROADMAP_R1_CONTROL_PLANE_CORE.md](./ROADMAP_R1_CONTROL_PLANE_CORE.md) encerrado/substituído por `PASS` |
| **Blocking issues** | **`0`** (`0 Critical`, `0 High`, `0 Medium`) |

---

## Gate Criteria

| Gate | Pass Condition | Result | Evidence |
| :--- | :--- | :---: | :--- |
| **Specification alignment** | Requisitos `DEFINE` rastreáveis e `AT-101..AT-114` cumpridos | **`PASS`** (`96.0 >= 90`) | `SpecCrew`: `AT-102` promovido para `PASS`; `GAP-01..GAP-03`, `GAP-05`, `GAP-09..GAP-11` fechados |
| **Architecture fidelity** | Implementação fiel às decisões `DESIGN` / `ADR-002` / `ADR-003` | **`PASS`** (`97.0 >= 90`) | `CodeCrew`: hexagonal estrito, `node:sqlite` 100% em `src/adapters/sqlite/` via `probe.ts`, zero `stmt.close()` |
| **Code quality** | Corretude, determinismo `D3`, tipos e testes | **`PASS`** (`94.0 >= 90`) | `CodeCrew`: `GAP-01..GAP-13` fechados; `40/40` testes incluindo regressões, `stdin`, CAS existente e `ROLLBACK` |
| **Security and DevOps** | Contenção *untrusted*, escopo, redaction, limites `10 MiB` e higiene | **`PASS`** (`98.0 >= 90`) | `DeliveryCrew`: `7/7` R0 `LOW` fechados, `GAP-08`/`GAP-10` fechados, Gate V9 `PASS` |
| **Production readiness** | Durabilidade WAL, zero `.db` órfão e runbook | **`PASS`** (`96.0 >= 90`) | `DeliveryCrew`: lazy DB (`GAP-07`), `run-gate` `< 500ms` (`396ms`), `RUNBOOK_R1` publicado |

---

## Scoring Breakdown

### Fórmula de 5 Dimensões (Template Canônico — `30 / 25 / 20 / 15 / 10`)

| Dimension | Crew | Weight | Pass 1 | **Pass 2** | Delta | Weighted | AgentSpec (`>=85`) | Local (`>=90`) |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Specification Alignment** | `SpecCrew` | `30%` | `86.2` | **`96.0`** | `+9.8` | `28.80` | PASS | **PASS** |
| **Code Quality** | `CodeCrew` | `25%` | `84.0` | **`94.0`** | `+10.0` | `23.50` | PASS | **PASS** |
| **Architecture Fidelity** | `CodeCrew` | `20%` | `93.0` | **`97.0`** | `+4.0` | `19.40` | PASS | **PASS** |
| **Security & DevOps** | `DeliveryCrew` | `15%` | `94.0` | **`98.0`** | `+4.0` | `14.70` | PASS | **PASS** |
| **Production Readiness** | `DeliveryCrew` | `10%` | `92.0` | **`96.0`** | `+4.0` | `9.60` | PASS | **PASS** |
| **Composite (5-Dim)** | **`CouncilCrew`** | **`100%`** | **`88.76`** | **`96.00`** | **`+7.24`** | **`96.00`** | **PASS** | **PASS** |

### Formula

```text
score_5dim_p2 = (96.0 * 0.30) + (94.0 * 0.25) + (97.0 * 0.20) + (98.0 * 0.15) + (96.0 * 0.10)
              = 28.80 + 23.50 + 19.40 + 14.70 + 9.60
              = 96.00 / 100
```

### Agregação Alternativa 3-Crew (`skills/validate/SKILL.md` — `40 / 35 / 25`)

| Método | `SpecCrew` (`40%`) | `CodeCrew` (`35%`) | `DeliveryCrew` (`25%`) | Pass 1 | **Pass 2** | Delta |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Ponderada (Primária):** Code `95.33`, Deliv `97.20` | `96.00` (`38.40`) | `95.33` (`33.37`) | `97.20` (`24.30`) | `88.58` | **`96.07 / 100`** | **`+7.49`** |
| Média simples: Code `95.50`, Deliv `97.00` | `96.00` (`38.40`) | `95.50` (`33.425`) | `97.00` (`24.25`) | `88.71` | **`96.08 / 100`** | **`+7.37`** |
| Piso conservador (`min`: `96.0 / 94.0 / 96.0`) | `96.00` (`38.40`) | `94.00` (`32.90`) | `96.00` (`24.00`) | `86.88` | **`95.30 / 100`** | **`+8.42`** |

**Scorecard `ROUND_CONTROL.md`:** `96.0 / 95.3 / 97.2 / 96.0 (PASS)`.

---

## Critical Issues

None (`0 Critical`, `0 High`, `0 Medium`).

---

## Gap Catalog (Status Pós-Remediação `P1-1..P1-10`)

| ID | Defect / Item | Severity | Status | Evidence / Resolution |
| :--- | :--- | :---: | :---: | :--- |
| **GAP-01** | `item_id` mutado no insert / `AT-102` `prefix_digest` | `HIGH` | **`CLOSED`** | PK composta `PRIMARY KEY (session_id, item_id)` em `schema.ts:33`; `item.item_id` bruto em `sqlite-store.ts:313`; `tests/integration/context-admit.test.ts:123-141` |
| **GAP-02** | `existingByLayer.L1` sem teto `available_b` | `HIGH` | **`CLOSED`** | Teto rígido em `compose.ts:224-236` + `verifyPrefixStability` (`cache_prefix_intact: false`); `domain-control-plane.test.ts:205-246` |
| **GAP-03** | `required_refs` não-`L0` omitidos por `soft_ceiling` | `MEDIUM` | **`CLOSED`** | Verificação pós-admissão `evictedRequiredRefs` em `compose.ts:271-295` (`blocked` / `exit 3`); `domain-control-plane.test.ts:248-274` |
| **GAP-04** | Colisão de `position` em drafts rejeitados | `MEDIUM` | **`CLOSED`** | `max(position) + 1` + alocação apenas na admissão (`compose.ts:154-184,238-247`); `domain-control-plane.test.ts:276-347` |
| **GAP-05** | `localeCompare()` + `canonicalJson` com `undefined` | `MEDIUM` | **`CLOSED`** | `compareCodeUnits` UTF-16 e `undefined → 'null'` (`prefix-stability.ts:4-21`, `compose.ts:50-52`, `fixture-providers.ts:69`) |
| **GAP-06** | Handle leak no construtor + `getSessionItems` sem `try/catch` | `MEDIUM` | **`CLOSED`** | `db.close()` no `catch` (`sqlite-store.ts:197-212`); `ProcessError(6)` em `admit.ts:175-187` |
| **GAP-07** | Criação eager de `.db` em caminhos novos | `MEDIUM` | **`CLOSED`** | `{ lazy: true }` em `context-admit.ts:135` + `ensureOpen(false)` (`sqlite-store.ts:191-243`); `context-admit.test.ts:242-262,430,447,502-503` |
| **GAP-08** | Cap `10 MiB` e leitura 3x em `loadJsonFiles` | `MEDIUM` | **`CLOSED`** | Cap `MAX_CANDIDATE_FILE_BYTES` + cache único em `createFixtureProviders` (`fixture-providers.ts:21,58-129,530-560`) |
| **GAP-09** | Lacunas de testes (`AT-102`, `stdin`, CAS/`ROLLBACK`, `< 500ms`) | `MEDIUM` | **`CLOSED`** | `40/40` testes + gate sequencial `runContextAdmitSmoke()` em `scripts/run-gate.mjs:66-110` (`396ms < 500ms`) |
| **GAP-10** | `FixtureCandidatesProvider` `untrusted_data: false` | `LOW` | **`CLOSED`** | Forçado `untrusted_data: true` (`fixture-providers.ts:515`); `context-admit.test.ts:512-532` |
| **GAP-11** | Carve-out `node:sqlite` em `doctor.ts` | `LOW` | **`CLOSED`** | `src/adapters/sqlite/probe.ts` + scan estático sem exceção (`sqlite-store.test.ts:100-112`) |
| **GAP-12** | Dupla validação CLI / `admitContext` | `LOW` | **`CLOSED`** | `prevalidatedRequest` + `eagerCompile: false` em `context-admit.ts:121-145` |
| **GAP-13** | `restore_uri` duplicado em `revoked_contribution` | `LOW` | **`CLOSED`** | Normalizado para `${artifact.ref}@${artifact.source_revision}` (`discover.ts:87`) |
| **GAP-14** | `RUNBOOK_R1_CONTROL_PLANE_CORE.md` | `LOW (Lifecycle)` | **`CLOSED`** | Gerado em [RUNBOOK_R1_CONTROL_PLANE_CORE.md](./RUNBOOK_R1_CONTROL_PLANE_CORE.md) |

---

## Evidence Register

| Evidence Type | Expected Source | Status | Notes |
| :--- | :--- | :---: | :--- |
| Requirements | `DEFINE_R1_CONTROL_PLANE_CORE.md` | Verified | `SpecCrew` `96.0/100` (`AT-101..AT-114` PASS) |
| Architecture | `DESIGN_R1_CONTROL_PLANE_CORE.md`, `ADR-002`, `ADR-003` | Verified | `CodeCrew` `97.0/100` Arch / `94.0/100` Code |
| Security & Ops | `DeliveryCrew` Pass 2 audit | Verified | `Sec 98.0/100`, `Ops 96.0/100`, Gate V9 `PASS` |
| Build & Tests | `npm run verify:r1` + `npm run verify` | **`[direct/pass]`** | Exit `0`, `9/9` suítes, `40/40` testes, `TODO_COUNT=0`, `doctor --strict-compile OK` |
| Cold Starts | `scripts/run-gate.mjs` + PowerShell | **`[direct/pass]`** | `doctor` `288ms`, `describe` `280ms`, `context admit` `396ms` (`run-gate`) / `407ms` (PS) |

---

## Follow-up Actions (Backlog `LOW` para `R2-TCP-AIMD-OUTPUT-PLANE`)

`12` itens `LOW` não bloqueantes deduplicados pelo `CouncilCrew` (carregar como higiene contínua no R2):

- `BL-R1-01`: substituir `localeCompare()` residual em `src/contracts/registry.ts:217` por `compareCodeUnits`.
- `BL-R1-02`: sincronizar nota em `DEFINE_R1_CONTROL_PLANE_CORE.md:154` (`PRIMARY KEY (session_id, item_id)`).
- `BL-R1-03`: refinar rótulo interno `'l0_budget_overflow'` quando disparado por `required_ref` não-`L0` (`compose.ts:277`).
- `BL-R1-04`: opcionalmente espelhar `untrusted_data: true` dentro de `content` em `FixtureCandidatesProvider`.
- `BL-R1-05`: conectar `window_state` dinâmico (`MICRO_PRESSURE` / `COMPACTION`) no R2 (`compose.ts:306`).
- `BL-R1-06`: avaliar `UNIQUE (session_id, layer, position)` / `UNIQUE (session_id, ref)` no DDL de `context_items`.
- `BL-R1-07`: extrair helper compartilhado para boilerplate de `FixtureThemisProvider`/`Metis`/`Logos`.
- `BL-R1-08`: adicionar asserção explícita de redaction de `Bearer` no teste `SQLITE_IOERR` em `context-admit.test.ts`.
- `BL-R1-09`: adicionar teto agregado de tamanho/contagem de arquivos em `loadJsonFiles()`.
- `BL-R1-10`: revisar proteção contra symlink/TOCTOU ao ler fixtures/candidatos externos.
- `BL-R1-11`: usar `spawnSync` em `runContextAdmitSmoke()` para validar explicitamente `stderr === ''`.
- `BL-R1-12`: documentar `eagerCompile: false` na tabela de configuração ao evoluir o runtime no R2+.

---

## Audit Notes

- Veredito **`PASS`** obtido de forma **incondicional**, sem waivers.
- Todos os 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) executaram auditoria delta independente *read-only*.
- Próximo passo autorizado: **`/ship R1-CONTROL-PLANE-CORE`**.
