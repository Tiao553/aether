# RUNBOOK: `R4-CONTINUITY-TELEMETRY`

> Guia operacional de continuidade determinística de sessão (`Checkpoint` / `restore` com revalidação `themis.TaskAuthorization/v3`), telemetria append-only `aether.MetricEvent/v1` NDJSON deduplicada com *redaction* SSOT e `"UNKNOWN"` explícito, e runner reproduzível `aether benchmark run --json` da CLI **`@olimpo/aether`** — Round 4 (`AE-07`, `AE-08`, fechamento formal da Onda 1 / **MVP F1-A**).

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R4-CONTINUITY-TELEMETRY` (Onda 1 / Fechamento Formal do MVP F1-A, 100% `D3`) |
| **Generated At** | `2026-12-23` |
| **Status** | `SHIPPED (v0.4.0-r4 — /validate PASS 96.93/100)` |
| **Release Tag** | `v0.4.0-r4` (`r4-continuity-telemetry`, branch `master`) |
| **Release Owner** | `ship-agent` |
| **Rollback Baseline** | `v0.3.0-r2` (`r2-tcp-aimd-output-plane`, commit `61ec81a`) |
| **Operations Owner** | Mantenedor local (`olimpo/aether`) |
| **Related Validation** | [VALIDATION_REPORT_R4_CONTINUITY_TELEMETRY.md](./VALIDATION_REPORT_R4_CONTINUITY_TELEMETRY.md) |
| **Related Roadmap** | [ROADMAP_R4_CONTINUITY_TELEMETRY.md](./ROADMAP_R4_CONTINUITY_TELEMETRY.md) |
| **Related Build Report** | [BUILD_REPORT_R4_CONTINUITY_TELEMETRY.md](./BUILD_REPORT_R4_CONTINUITY_TELEMETRY.md) |
| **Related ADRs** | [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md), [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md) |

---

## Release Summary

O Round 4 fecha o **MVP F1-A** (`100% D3`, sem LLM `D2`, sem daemon e sem `graph.db`) adicionando:

- **Snapshots determinísticos (`AE-07`):** tabela aditiva `SQLite STRICT` `checkpoints` com CAS (`expected_revision`), digest SHA-256 (`checkpoint_digest`, `context_items_digest`, `prefix_digest`), estado `TCP/AIMD` (`cwnd_l3`, `ssthresh_l3`, `lacuna_ratio`) e `completed_side_effect_ids` redigidos/idempotentes.
- **Revalidação obrigatória no `restore` (`AE-07`):** `themis.TaskAuthorization/v3` validado em Ajv 2020-12 strict, bloqueio explícito de `revoked`/`expired` mesmo com cache quente, verificação de `scope` exato (`workspace_id`, `project_id`, `role`), `task_revision_digest`, revisão/itens vivos e `checkpoint_digest`, com `allow_side_effects: false` (`side_effects_replayed: 0`).
- **Telemetria NDJSON append-only (`AE-08`):** tabela aditiva `STRICT` `telemetry_events_seen` (deduplicação durável por `event_id` entre processos), `O_APPEND + fsyncSync + ftruncateSync` rollback, *redaction* SSOT reutilizando `src/contracts/exit-codes.ts`, `"UNKNOWN"` explícito para métricas não observáveis e mapeamento semântico OpenTelemetry externo ao schema congelado `aether.MetricEvent/v1`.
- **Benchmark reproduzível (`AE-08`):** `aether benchmark run --json` executando o workload canônico F1-A em tempdir efêmero com saída `aether.BenchmarkReport/v1`.
- **Fechamento `6/6` `BL-R2-*`:** `BL-R2-01` (preservação de `compactionReason`), `BL-R2-04` (`src/cli/shared.ts`), `BL-R2-05` (`window_states` em `commitAdmission`), `BL-R2-07` (`lstatSync` em R0/R1), `BL-R2-09` (lookup cross-scope unificado em exit `6` não-vazador), `BL-R2-10` (`ntfs_retry_count` e `dedup_hit_rate` em `AtomicBlobStore`).

---

## Configuration and Dependencies

| Item | Value / Location | Validation Method |
| :--- | :--- | :--- |
| **Runtime Node.js** | `>= 24.0.0` (testado `v24.19.0`, Windows 11) | `node dist/cli/bin.js doctor --json --strict-compile` |
| **Driver SQLite** | `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, WAL + `STRICT`, zero `stmt.close()`) | `npm run verify` |
| **Banco padrão** | `.aether/aether.db` (DDL R4 estritamente aditivo sobre R1/R2) | `--db <path>` |
| **Log NDJSON de telemetria** | Informado via `--telemetry-path <path>` (LF puro, `O_APPEND`, `0o600`) | `tests/unit/telemetry-ndjson.test.ts` |
| **Segurança de caminhos** | `lstatSync` + `realpathSync`, rejeição de symlinks/UNC, `O_NOFOLLOW` condicional no Windows | `tests/integration/session-continuity.test.ts` |
| **Contratos congelados** | 9 schemas em `contracts/` intactos (`additionalProperties: false`) | `npm run test:conformance` |
| **Dependências runtime** | Zero novas dependências no Round 4 | `package.json` |

---

## 1. Backup e Restore de Checkpoints (`SQLite STRICT`)

Os snapshots de continuidade residem na tabela `checkpoints` (e chaves de deduplicação em `telemetry_events_seen`) dentro de `.aether/aether.db`.

1. Interrompa execuções concorrentes de `aether session ...`, `aether context admit` e `aether window ...`.
2. Execute o checkpoint truncado do WAL antes da cópia:

   ```bash
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); db.close();"
   ```

3. Copie para diretório de snapshot com timestamp:
   - `.aether/aether.db`
   - `.aether/blobs/objects/` *(se estiver usando `output`/`window` no mesmo ambiente)*
   - Arquivo NDJSON de telemetria vigente (ex.: `.aether/metrics.ndjson`)
4. Registre a contagem de linhas de `checkpoints` e `telemetry_events_seen` como evidência do backup:

   ```bash
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); console.log({ checkpoints: db.prepare('SELECT COUNT(*) AS n FROM checkpoints').get().n, telemetry_seen: db.prepare('SELECT COUNT(*) AS n FROM telemetry_events_seen').get().n }); db.close();"
   ```

5. Para restaurar um backup, pare os comandos `aether`, preserve o banco atual como `.aether.bak-<timestamp>/`, copie `.aether/aether.db` de volta e execute `aether session restore <payload.json> --db .aether/aether.db --now <iso> --json` com autorização ativa vigente.

---

## 2. Revalidação `themis.TaskAuthorization/v3` e Resposta a Revogação

- **Nunca desabilite a revalidação** nem reutilize `TaskAuthorization/v3` com `status: "revoked"` ou `expires_at <= now`.
- Ao receber `exit 3` com `reason: "authorization_revoked"` ou `"authorization_expired"`:
  1. Confirme que `side_effects_replayed === 0` e `stderr === ''`.
  2. Emita nova autorização válida (`themis.TaskAuthorization/v3`, `status: "active"`, `issued_at <= now < expires_at`, mesmo `scope` e `task_revision_digest`).
  3. Reexecute `aether session restore ... --json`.
- Ao receber `exit 3` com `reason: "revision_mismatch"` ou `"prefix_digest_mismatch"`:
  1. Houve mudança material entre o checkpoint salvo e a sessão viva ou `task_revision_digest`.
  2. Não force restauração obsoleta: inspecione a sessão com `aether window inspect --session <id> --json` e gere um novo checkpoint sobre a revisão atual.
- Ao receber `exit 3` com `reason: "checkpoint_digest_corrupted"`:
  1. Trate como adulteração/corrupção: coloque o snapshot em quarentena (Seção 1), não sobrescreva o registro original antes de coleta de evidência e restaure de backup íntegro.

---

## 3. Operação, Deduplicação e Rotação do Log NDJSON de Telemetria

- **Formato:** UTF-8, 1 objeto JSON `aether.MetricEvent/v1` por linha terminado em `\n` (LF), validado em modo Ajv 2020-12 strict (`additionalProperties: false`).
- **Deduplicação durável:** controlada pela tabela `telemetry_events_seen` (`PRIMARY KEY (event_id)`). Em caso de erro SQLite após append no disco, o adapter executa rollback via `ftruncateSync(fd, prevSize)` + `fsyncSync(fd)`.
- **Rotação segura (em repouso):**
  1. Pare comandos que escrevem em `--telemetry-path`.
  2. Renomeie `metrics.ndjson` → `metrics-YYYYMMDD.ndjson` (ou arquive em storage frio após rodar `node scripts/check-secrets.mjs metrics-YYYYMMDD.ndjson`).
  3. O próximo comando com `--telemetry-path metrics.ndjson` recria o arquivo automaticamente (`O_CREAT | O_APPEND`, `0o600`).
  4. **Não apague `telemetry_events_seen`** durante rotação simples se quiser preservar proteção contra reentrega de `event_id` recentes.
- **Métricas `"UNKNOWN"`:** valores ausentes ou não observáveis (`cache_read`, `cache_write`, `latency_ms`, `restore_count`, `memory.*`) devem permanecer literalmente `"UNKNOWN"` — **nunca** converter `"UNKNOWN"` para `0` em dashboards ou alertas.

---

## 4. Execução Reproduzível do Benchmark (`aether benchmark run --json`)

Execute o baseline F1-A de forma isolada (zero resíduo em `.aether/`):

```powershell
# Windows PowerShell 5.1
node dist/cli/bin.js benchmark run --now 2026-12-23T12:00:00.000Z --json
```

Verifique no JSON retornado:
- `schema === "aether.BenchmarkReport/v1"` e `determinism === "D3"`.
- `metrics.cache_read === "UNKNOWN"` e `metrics.cache_write === "UNKNOWN"` (ambiente fixture sem provider real).
- `metrics.revocation_blocked === true` e `metrics.side_effects_replayed === 0`.
- `metrics.dedup_hit_rate === 0.5` e `metrics.ntfs_retry_count >= 0`.
- Opcionalmente grave evidência auditável com `--output <path>` e `--telemetry-path <path>` (ambos validados contra symlink/UNC).

---

## 5. Triagem de Exit Codes (`R4` + `BL-R2-09`)

| Exit Code | Símbolo | Causa Comum no R4 | Ação de Triagem |
| :---: | :--- | :--- | :--- |
| **`0`** | `OK` | Checkpoint, restore ou benchmark concluído (`stderr === ''`) | Nenhuma ação; registrar JSON de `stdout` se auditável |
| **`2`** | `INVALID_SCHEMA_OR_ARGS` | `TaskAuthorization/v2` ou payload inválido, `--now` malformado, flag desconhecida, symlink/UNC ou arquivo `> 10 MiB` (`stdout === ''`) | Corrigir payload/args conforme `stderr` JSON (zero efeitos colaterais) |
| **`3`** | `BLOCKED_REQUIRED_CONTEXT` | `authorization_revoked`, `authorization_expired`, `scope_mismatch`, `revision_mismatch`, `prefix_digest_mismatch` ou `checkpoint_digest_corrupted` (`stderr === ''`) | Ver Seção 2; `side_effects_replayed` sempre `0` |
| **`4`** | `CAS_REVISION_CONFLICT` | `expected_revision` divergente da revisão atual da sessão/checkpoint (`stderr === ''`) | Reconciliar revisão atual antes de repetir |
| **`6`** | `OPERATIONAL_FAILURE` | Recurso inexistente **ou** acesso cross-scope (`window`, `session checkpoint`, `session restore` — mensagem genérica não-vazadora), erro I/O SQLite/NDJSON (`stdout === ''`) | Conferir `(workspace_id, project_id, role)` e permissões de disco; nunca expor detalhes cross-scope |

---

## 6. Procedimento de Rollback Aditivo para `v0.3.0-r2`

O DDL do Round 4 é **estritamente aditivo** (`CREATE TABLE IF NOT EXISTS checkpoints` e `telemetry_events_seen`, zero `ALTER TABLE DROP`). As tabelas R1/R2 (`sessions`, `context_items`, `projections`, `window_states`, `artifacts`, `artifacts_fts`) permanecem intactas e compatíveis com `v0.3.0-r2`:

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Parar comandos R4 | Interromper `aether session ...` e `aether benchmark run` | Operador | Zero escritas concorrentes |
| 2 | Backup coordenado (Seção 1) | `PRAGMA wal_checkpoint(TRUNCATE);` + cópia `.aether/` | Operador | Snapshot preservado |
| 3 | Reverter código para a tag estável R2 | `git checkout v0.3.0-r2; npm ci; npm run verify:r2` | `ship-agent` | Estado R2 (`62/62` testes) restaurado |
| 4 | Validar compatibilidade do banco | `node dist/cli/bin.js doctor --json --strict-compile` | Operador | `status: "ok"`; tabelas R4 ficam inertes no R2 |
| 5 | *(Somente em caso de corrupção física)* | Mover `.aether/` para `.aether.r4-bak-<timestamp>/` e recriar | Operador | Banco limpo sem perda forense |

> [!CAUTION]
> **Nunca execute `DROP TABLE checkpoints` ou `DROP TABLE telemetry_events_seen`** para rollback — `v0.3.0-r2` ignora tabelas aditivas R4 com segurança.

---

## Post-deployment Validation

| Validation | Command | Pass Criteria |
| :--- | :--- | :--- |
| Gate Round 4 | `npm run verify:r4` | Exit `0`, `0` erros TS (`src/` + `tests/`), todos os testes Vitest/`fast-check` verdes |
| Gate Completo (R1+R2+R4+NTFS) | `npm run verify` | Exit `0`, `doctor --strict-compile OK`, smokes R1/R2/R4 (`stderr === ''`, cold start `< 500ms`) |
| Secret Scan | `node scripts/check-secrets.mjs <arquivos>` | Exit `0`, zero segredos detectados |
| Quality Gate | `/validate R4-CONTINUITY-TELEMETRY` (Pass 2) | `PASS 96.93/100` (`0` Critical/High/Medium), fechando formalmente o **MVP F1-A** (`v0.4.0-r4`) |
