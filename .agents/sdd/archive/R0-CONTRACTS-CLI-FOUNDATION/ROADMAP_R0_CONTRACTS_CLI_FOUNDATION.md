# ROADMAP: `R0-CONTRACTS-CLI-FOUNDATION` Remediation

> Plano priorizado para levar o Round 0 do veredito **`CONDITIONAL`** (`Code Quality = 88.0/100`) para **`PASS`** (`>= 90.0` em todas as 5 dimensões) sem waiver.

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R0-CONTRACTS-CLI-FOUNDATION` |
| **Generated At** | `2026-12-22` |
| **Current Score** | `90.89/100` *(3-crew: `91.24/100`; `Code Quality = 88.0`)* |
| **Target Score** | `>= 90.0` em todas as 5 dimensões |
| **Status** | `CLOSED — Superseded by PASS (96.91/100)` |
| **Remediation Owner** | `build-agent` |
| **Related Validation** | [VALIDATION_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md](VALIDATION_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md) |

---

## Remediation Summary

A auditoria multi-agente do Round 0 encontrou **0 blockers `CRITICAL`** e **0 `HIGH`**, confirmando a solidez dos 9 contratos JSON Schema `2020-12`, da CLI determinística (`315–320ms`) e das fixtures. Restam **7 correções cirúrgicas (`GAP-01..GAP-07`)** para eliminar riscos reais antes de iniciar o `R1` (como falsa redaction de `active_tokens`/`lacuna_tokens` e validação de `node_min`) e elevar `Code Quality` de `88.0` para `>= 95.0`.

### Target Outcome

O Round 0 está pronto para `/ship` quando:
- Todas as 5 dimensões atingirem `>= 90.0/100` na revalidação delta;
- Contagem de issues `CRITICAL` e `HIGH` permanecer `0`;
- Todos os itens `P2-1` a `P2-7` estiverem concluídos com prova `[direct/pass]` em `npm run verify:r0`;
- `RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md` for liberado com veredito **`PASS`**.

---

## Priority Backlog

| Priority | ID | Task | Gaps | Estimated Effort | Suggested Assignee |
| :---: | :--- | :--- | :--- | :---: | :--- |
| **P2-1** | `GAP-01` | Estreitar `SECRET_KEY_PATTERN` para chaves de credencial (não casar `active_tokens`/`lacuna_tokens`); aplicar redaction em `error.message` no `formatProcessError()`; adicionar `WeakSet` contra ciclos e atribuição segura contra `__proto__` em `redactValue()` + testes unitários | `GAP-01` | ~15 min | `build-agent` |
| **P2-2** | `GAP-02` | Validar `process.versions.node` contra `manifest.runtime.node_min` (`>= 24.0.0`) em `src/cli/commands/doctor.ts` + testes pass (`24.x`) / fail (`22.x`) | `GAP-02` | ~10 min | `build-agent` |
| **P2-3** | `GAP-03` | Envolver `parseYaml` em `try/catch` em `loadManifest()`, rejeitar arrays/não-objetos e validar chaves obrigatórias (`runtime.node_min`, `contracts`, `cli_version`) + testes negativos | `GAP-03` | ~10 min | `build-agent` |
| **P2-4** | `GAP-04` | Corrigir `tests/property/envelope.property.test.ts:95-106` para gerar e rejeitar digests malformados (`fast-check`, `numRuns: 100`) | `GAP-04` | ~10 min | `@test-generator` |
| **P2-5** | `GAP-05` | Adicionar `tsconfig.test.json` (estendendo `tsconfig.json`, `noEmit: true`, incluindo `src` e `tests`) e integrar ao `npm run typecheck` / `verify:r0` | `GAP-05` | ~5 min | `build-agent` |
| **P2-6** | `GAP-06` | Adicionar testes exercitando exit codes `3`, `4`, `5` e `6` via dispatcher `runCli()` (incluindo pureza `stdout`/`stderr`) | `GAP-06` | ~15 min | `@test-generator` |
| **P2-7** | `GAP-07` | Impor teto máximo de tamanho (`stats.size <= 10 MiB`) antes de `readFileSync` em `src/cli/commands/contracts-validate.ts` + teste negativo | `GAP-07` | ~10 min | `build-agent` |
| **P2-8** | `REVAL` | Reexecutar `npm run verify:r0` e delta `/validate` para virar veredito para `PASS` e gerar `RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md` | `GAP-01..07` | ~5 min | `CouncilCrew` |
| **P3** | `SHIP` | Criar `README.md`, commit/tag inicial (`r0-v0.1.0`), arquivar em `.agents/sdd/archive/` e liberar `R1` | `GAP-08`, `GAP-09` | ~10 min | `ship-agent` |

---

## Workstreams

| Workstream | Objective | Owner | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **Specification alignment** | Exercitar todos os 6 exit codes no dispatcher e validar `node_min` | `build-agent` | `SpecCrew >= 93` |
| **Architecture fidelity** | Preservar DAG acíclico e compatibilidade `ADR-001`/`ADR-002` | `build-agent` | `Architecture Fidelity >= 92` |
| **Code quality** | Corrigir `redactValue`, `loadManifest`, `tsconfig.test.json` e property test | `build-agent` | `Code Quality >= 90` |
| **Security and DevOps** | Redaction em `error.message` + limite de tamanho em `contracts validate` | `build-agent` | `Security & DevOps >= 92` |
| **Production readiness** | Gerar `RUNBOOK`, `README.md` e tag Git após `PASS` | `ship-agent` | `Production Readiness >= 92` |

---

## Execution Plan

| Phase | Scope | Entry Criteria | Exit Criteria |
| :--- | :--- | :--- | :--- |
| **1. Stabilize** | Sem blockers `CRITICAL`/`HIGH`; pular direto para Phase 2 | `VALIDATION_REPORT` revisado | `0` issues `CRITICAL`/`HIGH` |
| **2. Remediate (`P2-1..P2-7`)** | Aplicar as 7 correções cirúrgicas + novos testes | Aprovação do usuário | `npm run verify:r0` verde (incluindo `tests/`) |
| **3. Revalidate (`P2-8`)** | Reexecutar delta `/validate` nos arquivos alterados | Phase 2 concluída | Todas as 5 dimensões `>= 90.0` e veredito `PASS` |
| **4. Ship (`P3`)** | `README.md`, `RUNBOOK`, commit/tag inicial e liberação `R1` | Veredito `PASS` | Tag Git publicada e `ROUND_CONTROL.md` atualizado |

---

## Acceptance Criteria

| Criterion | Verification |
| :--- | :--- |
| `active_tokens`/`lacuna_tokens` não são redigidos; credenciais, ciclos e `error.message` são tratados | Teste unitário em `tests/unit/exit-codes.test.ts` `[direct/pass]` |
| `doctor` rejeita Node `< 24.0.0` | Teste unitário em `tests/unit/cli.test.ts` `[direct/pass]` |
| `loadManifest()` rejeita YAML inválido, array e chaves ausentes | Teste unitário `[direct/pass]` |
| `fast-check` rejeita 100/100 digests malformados | `tests/property/envelope.property.test.ts` `[direct/pass]` |
| `src/` e `tests/` typechecked juntos sem erros | `npm run verify:r0` `[direct/pass]` |
| Todos os 6 exit codes exercitados via `runCli()` | `tests/unit/cli.test.ts` `[direct/pass]` |
| Arquivo `> 10 MiB` rejeitado antes de `readFileSync` | Teste unitário em `tests/unit/cli.test.ts` `[direct/pass]` |

---

## Risk Register

| Risk | Impact | Likelihood | Mitigation | Owner |
| :--- | :---: | :---: | :--- | :--- |
| Correções de `doctor`/`registry` afetarem cold start `< 500ms` | Medium | Low | Usar parser semver simples sem dependências novas e checar `DOCTOR_COLD_MS` no `verify:r0` | `build-agent` |
| `tsconfig.test.json` expor incompatibilidades pontuais em `tests/` | Low | Medium | Corrigir tipos estritos nos testes sem relaxar `strict` | `build-agent` |

---

## Revalidation Checklist

- [x] `P2-1..P2-7` concluídos e verificados (`npm run verify:r0` exit `0`, `21/21` testes, `src/` + `tests/` typechecked).
- [x] `BUILD_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md` atualizado com novos testes e métricas (`doctor` `327ms`, `describe` `355ms`).
- [x] Delta `/validate` executado confirmando todas as 5 dimensões `>= 95.0` (**`PASS`**, `96.91/100`).
- [x] `RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md` gerado e pronto para `/ship`.

---

## Notes

- Este roadmap permanece ativo até que uma nova execução de `/validate` o substitua por um veredito **`PASS`**.
- Não autoriza `/ship` sem conclusão de `P2-1..P2-8` ou waiver explícito registrado em `design/ROUND_CONTROL.md`.
