# RUNBOOK: `R0-CONTRACTS-CLI-FOUNDATION`

> Guia operacional da CLI **Aether** (Round 0 — Contratos JSON Schema `2020-12`, envelope `R05` local e CLI determinística `doctor`/`describe`/`contracts validate`), liberado após veredito **`PASS` (`96.91/100`)** na Fase 3.5 (`/validate`).

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R0-CONTRACTS-CLI-FOUNDATION` |
| **Generated At** | `2026-12-22` |
| **Status** | `✅ Shipped` (CLI local-first; `IaC Impact: None`) |
| **Release Owner** | `ship-agent` / Maintainer |
| **Operations Owner** | Local Developer / CI Runner |
| **Related Validation** | [VALIDATION_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md](VALIDATION_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md) |

---

## Release Summary

O Round 0 entrega a fundação independente da CLI **`@olimpo/aether` (`0.1.0`)**: repositório Git próprio, scaffold TypeScript strict ESM em **Node.js `>= 24.0.0`**, **9 contratos JSON Schema `2020-12`** (`r05.Envelope/v1`, 4 `aether.*`, 4 `external/*`), CLI determinística (`D3`) com separação estrita `stdout`/`stderr`, **6 exit codes canônicos (`0/2/3/4/5/6`)**, fixtures determinísticas (`9` válidas, `18` inválidas, `3` logs `>= 31k` tokens, `2` traces de sessão) e suíte `npm run verify:r0` (`21/21` testes passando).

### Release Decision

| Check | Required State | Current State |
| :--- | :--- | :--- |
| **Validation score** | `>= 90/100` (por dimensão e composto) | **`96.91/100`** (mín. dimensão `95.0`) |
| **Critical / High / Medium findings** | `0` | **`0`** |
| **Rollback plan** | Documentado e executável | Documentado (tag Git no `/ship`) |
| **Monitoring / Health** | Comandos e exit codes definidos | `doctor --json`, `describe --json`, exit codes `0/2/3/4/5/6` |

---

## Pre-flight Checklist

- [x] `VALIDATION_REPORT_R0_CONTRACTS_CLI_FOUNDATION.md` com veredito **`PASS`** (`96.91/100`).
- [x] `npm run verify:r0` concluído com exit `0` (`src/` + `tests/` typechecked, build, `21/21` testes).
- [x] Node.js `v24.19.0` (`>= 24.0.0`) com `node:sqlite` + FTS5 verificado.
- [x] Commit inicial e tags Git (`r0-contracts-cli-foundation`, `v0.1.0-r0`) criados durante o `/ship`.
- [x] `README.md` raiz criado durante o `/ship`.

---

## Deployment / Installation Plan (Local-First)

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Verificar runtime Node.js LTS | `node -v` | Developer / CI | `>= v24.0.0` |
| 2 | Instalar dependências travadas | `npm ci` | Developer / CI | Zero addons nativos compilados |
| 3 | Executar verificação completa | `npm run verify:r0` | Developer / CI | Exit `0`, `0` erros TS (`src/` + `tests/`), `21/21` testes |
| 4 | Validar saúde do ambiente | `node dist/cli/bin.js doctor --json --strict-compile` | Developer / CI | Exit `0`, `status: "ok"`, `sqlite.fts5: true`, `strict_compiled: true` |
| 5 | Confirmar metadados da CLI | `node dist/cli/bin.js describe --json` | Developer / CI | Exit `0`, 3 comandos ativos, 9 contratos, 6 exit codes |

---

## Configuration and Dependencies

| Item | Value / Location | Validation Method |
| :--- | :--- | :--- |
| **Runtime** | Node.js `>= 24.0.0` (testado em `v24.19.0`, Windows 11 + Linux compatível) | `node dist/cli/bin.js doctor --json` (`node_version_supported: true`) |
| **Driver SQLite** | `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, FTS5 ativo, `ADR-002`) | Probe `:memory:` em `doctor --json` |
| **Dependências runtime** | `ajv`, `ajv-formats`, `yaml` (zero deps nativas) | `package.json` + `package-lock.json` |
| **Manifesto único** | `manifest.yaml` (comandos, contratos, exit codes, `node_min`) | `loadManifest()` com validação de forma |
| **Limite de validação** | `MAX_CONTRACT_FILE_BYTES = 10 MiB` (`contracts validate`) | Teste `GAP-07` em `tests/unit/cli.test.ts` |
| **Segredos** | Nenhum segredo exigido no Round 0 | `.gitignore` bloqueia `.env`, `.env.*`, `*.sqlite*` |

---

## Observability & Exit Codes

| Signal | Source | Healthy Threshold | Notes |
| :--- | :--- | :--- | :--- |
| **Health probe** | `aether doctor --json` | Exit `0`, `< 500ms`, `stderr` vazio | Atual: `327ms` (PS) / `414ms` (Vitest) |
| **Strict compile probe** | `aether doctor --json --strict-compile` | Exit `0`, `strict_compiled: true` | Compila os 9 schemas com `Ajv2020` strict |
| **Self-description** | `aether describe --json` | Exit `0`, `< 500ms`, `stderr` vazio | Atual: `355ms` |
| **Contract validation** | `aether contracts validate <file> --schema <id> --json` | Exit `0` (válido) ou `2` (inválido) | `stdout` vazio nos erros `2/5/6` |
| **Regressão de qualidade** | `npm run verify:r0` | Exit `0`, `21/21` pass | Executa `src/` + `tests/` typecheck |

### Tabela Canônica de Exit Codes (`ADR-001`)

| Code | Symbol | `stdout` | `stderr` | Causa / Ação |
| :---: | :--- | :---: | :---: | :--- |
| `0` | `OK` | 1 JSON | vazio | Sucesso |
| `2` | `INVALID_SCHEMA_OR_ARGS` | vazio | 1 JSON | Payload inválido, versão incompatível, arquivo `> 10 MiB` ou args inválidos |
| `3` | `BLOCKED_REQUIRED_CONTEXT` | 1 JSON | vazio | Decisão de domínio (`L0` excede `B` ou ref obrigatória ausente) |
| `4` | `CAS_REVISION_CONFLICT` | 1 JSON | vazio | Decisão de domínio (`expected_revision` divergente) |
| `5` | `PROVIDER_UNAVAILABLE` | vazio | 1 JSON | Provider obrigatório indisponível |
| `6` | `OPERATIONAL_FAILURE` | vazio | 1 JSON | Node `< 24.0.0`, `manifest.yaml` inválido, I/O ou erro interno |

---

## Incident Response & Troubleshooting

| Symptom | First Check | Mitigation |
| :--- | :--- | :--- |
| `doctor` retorna exit `6` (`Versão do Node.js incompatível`) | `node -v` | Atualizar para Node.js LTS `>= 24.0.0` |
| `doctor` retorna exit `6` sobre `manifest.yaml` | Verificar YAML e campos obrigatórios (`name`, `cli_version`, `runtime.node_min`, `contracts`) | Restaurar `manifest.yaml` válido do Git |
| `contracts validate` retorna exit `2` | Ler JSON em `stderr` (`details` ou `message`) | Corrigir payload, versão do campo `schema`, caminho ou reduzir tamanho `<= 10 MiB` |
| Logs em `tests/fixtures/outputs/*.log` corrompidos | `npm run test -- tests/unit/fixtures-integrity.test.ts` | Executar `npm run fixtures:generate` |
| `dist/` desatualizado após editar `src/` | `npm run build` | Rodar `npm run verify:r0` |

---

## Rollback Plan

**Rollback trigger:** Qualquer regressão em `npm run verify:r0`, incompatibilidade de contrato `R05` ou falha em `doctor --json --strict-compile`.

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Congelar uso do commit defeituoso | Anunciar em `design/ROUND_CONTROL.md` | Release Owner | Sem promoções adicionais |
| 2 | Reverter para a tag `PASS` anterior | `git checkout <tag>` ou `git revert <sha>` | Release Owner | Código restaurado |
| 3 | Reconstruir e verificar | `npm ci && npm run verify:r0` | Operations Owner | Exit `0`, `21/21` testes |
| 4 | Confirmar saúde | `node dist/cli/bin.js doctor --json --strict-compile` | Operations Owner | Exit `0`, `status: "ok"` |

---

## Post-deployment Validation

| Validation | Command | Pass Criteria |
| :--- | :--- | :--- |
| Smoke CLI | `node dist/cli/bin.js doctor --json --strict-compile` | Exit `0`, `strict_compiled: true`, `stderr` vazio |
| Regeneração determinística | `npm run fixtures:generate` | Logs `>= 25k` tokens (`pytest`, `tsc`, `git`) íntegros |
| Suite completa | `npm run verify:r0` | Exit `0`, `0` erros TS (`src/` + `tests/`), `21/21` pass |

---

## Handoff

| Topic | Owner | Notes |
| :--- | :--- | :--- |
| Release ownership | `ship-agent` | Executar `/ship .agents/sdd/features/DEFINE_R0_CONTRACTS_CLI_FOUNDATION.md` (`README.md`, commit/tag inicial, archive) |
| Operations ownership | Local Dev / CI | Rodar `npm run verify:r0` em cada alteração |
| Remediation ownership | `build-agent` | Carregar os 7 apontamentos `LOW` como higiene não bloqueante no `R1` |
