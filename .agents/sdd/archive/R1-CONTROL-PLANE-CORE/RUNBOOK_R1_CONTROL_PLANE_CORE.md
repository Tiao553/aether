# RUNBOOK: `R1-CONTROL-PLANE-CORE`

> Guia operacional do Plano de Controle Determinístico (`D3`) da CLI **`@olimpo/aether`** — Round 1 (`AE-01`, `AE-04`, `AE-06`), gerado após aprovação **`PASS` (`96.00/100`)** na Fase 3.5 (`/validate` Pass 2).

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R1-CONTROL-PLANE-CORE` |
| **Generated At** | `2026-12-22` |
| **Status** | `Approved — Ready for /ship` |
| **Release Owner** | `ship-agent` |
| **Operations Owner** | Mantenedor local (`olimpo/aether`) |
| **Related Validation** | [VALIDATION_REPORT_R1_CONTROL_PLANE_CORE.md](./VALIDATION_REPORT_R1_CONTROL_PLANE_CORE.md) |

---

## Release Summary

O Round 1 adiciona o núcleo puro de camadas `L0–L3`, orçamento por perfil de modelo (`available_b`, `lacuna_target`, `soft_ceiling`), estabilidade byte/ordem de prefixo `L0+L1` (KV Cache), `CalibratedLexicalTokenCounter` determinístico (`ADR-003`), persistência transacional SQLite WAL `STRICT` (`node:sqlite`, `ADR-002`) com writer único CAS e mutex FIFO por `session_id`, adapters simulados (`Themis`, `Metis`, `Logos`, `Candidates`) com isolamento de escopo e contenção de dados não confiáveis, e o comando `aether context admit <request-file|-> [--db <path>] [--fixtures-dir <path>] [--candidates <file>] [--json]`.

### Release Decision

| Check | Required State | Current State |
| :--- | :--- | :--- |
| **Validation score** | `>= 90/100` por dimensão | **`96.00/100`** (5-dim) / **`96.07/100`** (3-crew) |
| **Critical / High / Medium findings** | `0` | **`0 / 0 / 0`** |
| **Rollback plan** | Documentado e executável | Documentado abaixo |
| **Observability & triage** | Canais `stdout`/`stderr`, tabelas SQLite e exit codes | Documentado abaixo |

---

## Pre-flight Checklist

- [x] `VALIDATION_REPORT_R1_CONTROL_PLANE_CORE.md` (v2) com veredito **`PASS`**.
- [x] `npm run verify:r1` exit `0` (`9/9` suítes, `40/40` testes, `0` erros TS `src/`+`tests/`).
- [x] `npm run verify` exit `0` (`doctor --json --strict-compile OK`, `context admit --json` `396ms < 500ms`).
- [x] `.gitignore` ignora `*.db*` e `.aether/`.
- [ ] Executar `/ship R1-CONTROL-PLANE-CORE` (`CHANGELOG.md`, `README.md`, commit e tags `r1-control-plane-core` / `v0.2.0-r1`).

---

## Deployment / Release Plan

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Verificar commit e gates locais | `npm run verify` | `ship-agent` | Exit `0`, `40/40` testes, cold starts `< 500ms` |
| 2 | Validar saúde do runtime e schemas | `node dist/cli/bin.js doctor --json --strict-compile` | `ship-agent` | `status: "ok"`, `strict_compiled: true`, `fts5: true` |
| 3 | Executar smoke de admissão em DB temporário | `node dist/cli/bin.js context admit tests/fixtures/r1/request-valid.json --db <tmp>/aether.db --json` | Operador | Exit `0`, `aether.ContextProjection/v1`, `revision: 1` |
| 4 | Arquivar e criar tags Git | `/ship R1-CONTROL-PLANE-CORE` | `ship-agent` | Tags `r1-control-plane-core` / `v0.2.0-r1` na branch `master` |

---

## Configuration and Dependencies

| Item | Value / Location | Validation Method |
| :--- | :--- | :--- |
| **Runtime Node.js** | `>= 24.0.0` (testado `v24.19.0`, Windows 11) | `aether doctor --json` |
| **Driver SQLite** | `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, WAL + `STRICT`, zero `stmt.close()`) | `src/adapters/sqlite/probe.ts` via `doctor` |
| **Banco padrão** | `.aether/aether.db` (criado lazily apenas no 1º commit) | `--db <path>` para override explícito |
| **Fixtures padrão** | `<pkgRoot>/tests/fixtures/contracts/valid` | `--fixtures-dir <path>` *(obrigatório fora do repo, pois `tests/` não vai em `package.json "files"`)* |
| **Limites de entrada** | `10 MiB` para `<request-file>`, `stdin`, `--candidates` e cada JSON em `--fixtures-dir` | `ProcessError` exit `2` se excedido |
| **Dependências runtime** | `ajv`, `ajv-formats`, `yaml` (zero novas deps no R1) | `package.json` |

---

## Observability & Health

| Signal | Source | Healthy Threshold |
| :--- | :--- | :--- |
| **Health do runtime/contratos** | `aether doctor --json --strict-compile` | `status: "ok"`, `contracts.loaded: 9`, `sqlite.fts5: true` |
| **Cold starts** | `scripts/run-gate.mjs` (`npm run verify`) | `doctor`, `describe`, `context admit` `< 500ms` |
| **Auditoria de projeções** | Tabela `projections` (`payload_json`, `prefix_digest`, `cache_prefix_intact`) | `cache_prefix_intact = 1` em admissões `L2`/`L3` |
| **Linhagem de itens** | Tabela `context_items` (`producer`, `origin`, `source_revision`, `digest`, `untrusted_data`) | `untrusted_data = 0` somente para `L0` confiável |
| **Diagnósticos de erro** | `stderr` (exit `2/5/6`) | JSON único redigido (`Bearer`, `token=`, URLs com senha mascarados; métricas `*tokens` preservadas) |

---

## Incident Response & Exit Code Triage

| Exit Code / Sintoma | Causa Provável | Ação de Triagem / Mitigação |
| :---: | :--- | :--- |
| **`2`** (`INVALID_SCHEMA_OR_ARGS`) | JSON malformado, versão `v99`, `available_b <= 0`, flag inválida, arquivo `> 10 MiB` ou colisão de escopo (`workspace_id`/`project_id`) em `session_id` existente | Inspecionar `stderr` JSON (`message`/`details`). Corrigir payload ou usar um `session_id` distinto para outro projeto. Zero efeito colateral no SQLite. |
| **`3`** (`BLOCKED_REQUIRED_CONTEXT`) | `tokens(L0) > available_b`, `required_ref` ausente/revogada/`scope_mismatch`, ou `required_ref` não-`L0` acima do orçamento | Inspecionar `stdout` JSON (`omissions[]`). Fornecer a referência correta no mesmo escopo ou aumentar `input_limit`/reduzir `L0`. Zero mutação persistida. |
| **`4`** (`CAS_REVISION_CONFLICT`) | `expected_revision` divergente da revisão atual da sessão (ou `> 0` para sessão inexistente) | Ler `revision` atual retornada em `stdout` JSON (`status: "conflict"`), reconciliar o estado e reenviar a requisição com `expected_revision` atualizado. |
| **`5`** (`PROVIDER_UNAVAILABLE`) | Provider obrigatório (`Themis` ou provider cobrindo `required_refs`) indisponível | Inspecionar `stderr` JSON (`details[0].provider`). Restabelecer a fonte/diretório de fixtures e repetir. |
| **`6`** (`OPERATIONAL_FAILURE`) | Falha de I/O, permissão de disco, banco corrompido ou erro interno | Inspecionar `stderr` JSON redigido, checar espaço/permissões em `.aether/` e executar `aether doctor --json --strict-compile`. |
| **Backup / Checkpoint WAL** | Manutenção segura do `.aether/aether.db` | Fechar processos ativos, executar checkpoint SQLite (`PRAGMA wal_checkpoint(TRUNCATE);`) antes de copiar `.aether/aether.db` (ou copiar o trio `.db` / `.db-wal` / `.db-shm` em repouso). |

---

## Rollback Plan

**Rollback trigger:** regressão funcional em `context admit`, falha em `npm run verify` ou corrupção inesperada de esquema local.

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Parar uso do comando afetado | Interromper execuções de `aether context admit` | Operador | Zero escritas concorrentes no `.db` |
| 2 | Reverter código para o checkpoint estável anterior | `git checkout v0.1.0-r0 && npm run verify` | `ship-agent` | Estado do Round 0 (`22/22` testes) restaurado |
| 3 | Restaurar/arquivar estado local SQLite (se necessário) | Mover `.aether/` para `.aether.bak-<timestamp>/` | Operador | Banco limpo sem perda forense |
| 4 | Validar saúde pós-rollback | `node dist/cli/bin.js doctor --json --strict-compile` | Operador | `status: "ok"` |

---

## Post-deployment Validation

| Validation | Command | Pass Criteria |
| :--- | :--- | :--- |
| Gate completo | `npm run verify` | Exit `0`, `9/9` suítes, `40/40` testes, `doctor --strict-compile OK`, `context admit < 500ms` |
| Quality gate | `/validate R1-CONTROL-PLANE-CORE` | `96.00/100` (`>= 90` em todas as dimensões), `0` Critical/High/Medium |

---

## Handoff

| Topic | Owner | Notes |
| :--- | :--- | :--- |
| **Release ownership** | `ship-agent` | Executar `/ship R1-CONTROL-PLANE-CORE` |
| **Backlog `LOW` R2+** | `build-agent` | `12` itens `BL-R1-01..BL-R1-12` registrados em `VALIDATION_REPORT` v2 |
| **Próximo Round** | `define-agent` | `R2-TCP-AIMD-OUTPUT-PLANE` (`AE-02`, `AE-05`) após `/ship` do R1 |
