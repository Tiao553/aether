# RUNBOOK: `R2-TCP-AIMD-OUTPUT-PLANE`

> Guia operacional do Plano de Outputs Imutáveis (`Blob Store SHA-256` + `OutputFilter` `Snip` XOR `RTK` + `SQLite FTS5`) e do Controlador de Janela **TCP/AIMD + Lacuna** (`D3`) da CLI **`@olimpo/aether`** — Round 2 (`AE-02`, `AE-05`).

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R2-TCP-AIMD-OUTPUT-PLANE` (Onda 1 / MVP F1-A, 100% `D3`) |
| **Generated At** | `2026-12-23` |
| **Status** | `SHIPPED (v0.3.0-r2 — /validate PASS 97.08/100)` |
| **Release Tag** | `v0.3.0-r2` (`r2-tcp-aimd-output-plane`, branch `master`) |
| **Release Owner** | `ship-agent` |
| **Operations Owner** | Mantenedor local (`olimpo/aether`) |
| **Related Validation** | [VALIDATION_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md](./VALIDATION_REPORT_R2_TCP_AIMD_OUTPUT_PLANE.md) |
| **Related Roadmap** | [ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md](./ROADMAP_R2_TCP_AIMD_OUTPUT_PLANE.md) |
| **Related ADRs** | [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md) |

---

## Release Summary

O Round 2 estende o plano de controle do Round 1 (`v0.2.0-r1`) com:

- **Blob Store imutável endereçado por conteúdo (`SHA-256`)** com escrita atômica same-volume (`temp + fsync + rename`), retry bounded para `EPERM`/`EBUSY` no NTFS e rejeição de symlinks/junctions/UNC/path traversal.
- **Índice `SQLite STRICT` + `FTS5`** (`window_states`, `artifacts`, `artifacts_fts` com triggers `ai`/`ad`/`au` e busca sanitizada com limites de tamanho/termos).
- **Port único `OutputFilter` (`Snip` XOR `RTK`)** com validação estrita de exclusividade (incluindo múltiplas flags `--engine` na CLI) preservando `cwd`, `command`, `exit_code`, tracebacks e paths.
- **Controlador `TCP/AIMD + Lacuna` com histerese** (`FLOW_NORMAL` → `MICRO_PRESSURE` → `COMPACTION` → `CRITICAL`), operando `COMPACTION` em modo **100% `D3`** (`checkpoint + renew` sem resumo LLM `D2`).
- **Comandos CLI lazy:** `aether output offload|filter|restore --json` e `aether window inspect|maintain --json`.

---

## Configuration and Dependencies

| Item | Value / Location | Validation Method |
| :--- | :--- | :--- |
| **Runtime Node.js** | `>= 24.0.0` (testado `v24.19.0`, Windows 11) | `aether doctor --json --strict-compile` |
| **Driver SQLite** | `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`, WAL + `STRICT` + FTS5) | `npm run verify` |
| **Banco padrão** | `.aether/aether.db` (DDL R2 puramente aditivo sobre R1) | `--db <path>` |
| **Blob Store padrão** | `.aether/blobs/` (`objects/<2-hex>/<sha256>.blob` e `tmp/`) | `--blob-dir <path>` |
| **Limites de entrada** | `10 MiB` para `<file>` e `stdin` (`-`); `--limit` FTS5 em `[1, 200]`; query FTS5 `<= 1024` chars e `<= 32` termos | `ProcessError` exit `2` |
| **Retry NTFS (`AtomicBlobStore`)** | `maxRetries: 5`, `retryDelaysMs: [15, 30, 60, 120, 240]` | `tests/unit/blob-store.test.ts` |
| **Dependências runtime** | Zero novas dependências no Round 2 | `package.json` |

---

## 1. Backup e Checkpoint Coordenado (WAL + Blob Store)

Para preservar consistência entre o índice SQLite (`artifacts`, `artifacts_fts`, `window_states`, `sessions`) e os objetos em disco (`.aether/blobs/`), execute o backup sempre na ordem **DB primeiro (após checkpoint WAL), depois blobs** em repouso:

1. Encerre quaisquer execuções ativas de `aether output ...` ou `aether window ...`.
2. Execute o checkpoint truncado do WAL no `.aether/aether.db`:

   ```bash
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); db.close();"
   ```

3. Copie **coordenadamente** para o mesmo diretório de snapshot (com timestamp):
   - `.aether/aether.db` *(e, se existirem em repouso, `.aether/aether.db-wal` e `.aether/aether.db-shm`)*
   - `.aether/blobs/objects/` *(ignore `.aether/blobs/tmp/`, que contém apenas arquivos efêmeros de staging)*
4. Registre a contagem de linhas de `artifacts` e a quantidade de arquivos `.blob` em `objects/` como evidência do snapshot.

---

## 2. Rebuild e Verificação de Integridade FTS5

A tabela virtual `artifacts_fts` é mantida em sincronia pelos triggers `artifacts_ai`, `artifacts_ad` e `artifacts_au`. Caso suspeite de dessincronização após restauração, falha de energia ou manutenção manual:

1. Verifique a integridade atual:

   ```bash
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); db.exec(\"INSERT INTO artifacts_fts(artifacts_fts) VALUES('integrity-check')\"); console.log('FTS5 integrity-check OK'); db.close();"
   ```

2. Em caso de erro de integridade, execute o rebuild completo (em repouso, após backup do item 1):

   ```bash
   node -e "import { DatabaseSync } from 'node:sqlite'; const db = new DatabaseSync('.aether/aether.db'); db.exec(\"INSERT INTO artifacts_fts(artifacts_fts) VALUES('rebuild')\"); db.exec(\"INSERT INTO artifacts_fts(artifacts_fts) VALUES('integrity-check')\"); console.log('FTS5 rebuild + integrity-check OK'); db.close();"
   ```

3. Valide via CLI com busca conhecida:

   ```bash
   node dist/cli/bin.js output restore --query PermissionError --workspace <ws> --project <proj> --db .aether/aether.db --blob-dir .aether/blobs --json
   ```

---

## 3. Triagem de Exit Codes e Corrupção SHA-256 (`exit 6`)

| Exit Code / Sintoma | Causa Provável | Ação de Triagem / Mitigação |
| :---: | :--- | :--- |
| **`2`** (`INVALID_SCHEMA_OR_ARGS`) | `--engine snip --engine rtk` (ou `--snip --rtk`), URI `artifact://` malformada, query FTS5 vazia / `> 1024` chars / `> 32` termos, arquivo `> 10 MiB`, symlink/UNC, ou violação de escopo | Inspecionar `stderr` JSON. Nenhum efeito colateral é gravado em SQLite ou Blob Store quando a validação falha na borda CLI. |
| **`3`** (`BLOCKED_REQUIRED_CONTEXT`) | `window maintain` em estado `CRITICAL` (`L0 > available_b`) | Inspecionar `stdout` JSON (`window_state: "CRITICAL"`, `omissions[]`). Reduzir `L0` ou aumentar `input_limit`. Nenhum `artifact` ou revisão é comitado no SQLite. |
| **`4`** (`CAS_REVISION_CONFLICT`) | `--expected-revision` divergente da revisão atual em `window maintain` | Inspecionar `stdout` JSON (`revision` atual), reconciliar o turno e reenviar. Desde a Remediação Pass 1 (`GAP-06`), `artifactRecords[]` é persistido apenas dentro da transação `BEGIN IMMEDIATE` após confirmação do CAS (zero linhas `artifacts`/`artifacts_fts` órfãs). |
| **`6`** (`OPERATIONAL_FAILURE` — *Mismatch SHA-256*) | Adulteração ou corrupção de disco em `.aether/blobs/objects/<2-hex>/<sha256>.blob` ou divergência entre `artifacts.sha256` e o conteúdo do blob | **Não sobrescreva o blob corrompido antes de coletar evidência.**<br>1. Copie o arquivo afetado para quarentena fora de `.aether/`.<br>2. Compare `sha256sum` / `Get-FileHash -Algorithm SHA256` do arquivo contra o hash na URI `artifact://sha256/<hash>`.<br>3. Se possuir snapshot íntegro (Seção 1), restaure apenas o arquivo `.blob` correspondente e valide com `aether output restore <artifact_uri> --json` (`verified: true`).<br>4. Caso contrário, re-ingira o log original com `aether output offload <source> --json` (recria o blob com o mesmo digest se o conteúdo bruto for idêntico). |
| **`6`** (`OPERATIONAL_FAILURE` — *symlink/junction*) | Diretório `objects/`, shard `<2-hex>/` ou arquivo `.blob` é symlink/junction ou escapa da raiz | Remover o link indevido, inspecionar permissões do diretório `.aether/blobs/` e restaurar de snapshot confiável. |
| **`6`** (`OPERATIONAL_FAILURE` — *EPERM/EBUSY após retries*) | Lock prolongado de antivírus/indexador Windows em `.aether/blobs/` | Verificar exclusões do Windows Defender para `.aether/blobs/`, encerrar processos concorrentes e repetir. |

---

## 4. Limpeza de Arquivos `.tmp` Órfãos

Em quedas abruptas ou falhas persistentes de rename no NTFS, arquivos residuais podem permanecer em `.aether/blobs/tmp/*.tmp`. O `AtomicBlobStore` já expõe `cleanupOrphanTemps(maxAgeMs)` (default: `60000` ms) — enquanto o comando CLI `output gc` não entra no backlog (`BL-R2-11` / R3–R4), a limpeza manual/programática segura é:

1. Garanta que nenhum processo `aether` está escrevendo no Blob Store.
2. Execute a rotina oficial do adapter compilado (remove apenas `.tmp` com idade `> 1 hora`, nunca toca em `objects/`):

   ```bash
   node -e "import { AtomicBlobStore } from './dist/adapters/blob/atomic-blob-store.js'; const s = new AtomicBlobStore({ rootDir: '.aether/blobs' }); console.log('removed_tmp=', s.cleanupOrphanTemps(3600000));"
   ```

3. Confirme que `.aether/blobs/tmp/` ficou vazio sem erros.

---

## 5. Nota Operacional: Dual-Write Não-Atômico (Blob em Disco → SQLite)

> [!WARNING]
> **Limitação conhecida e documentada (`GAP-06` / `OPS-03`):** o NTFS/POSIX não oferece transação distribuída nativa entre filesystem e SQLite.

- **Lado SQLite (fechado no R2 Pass 1):** `commitWindowMaintain` grava `sessions`, `window_states`, `context_items`, `projections`, `artifacts` e `artifacts_fts` **na mesma transação `BEGIN IMMEDIATE`**. Em conflito CAS (`exit 4`) ou estado `CRITICAL` (`exit 3`), **zero linhas órfãs** são gravadas no SQLite.
- **Lado Filesystem (`.aether/blobs/objects/`):** em `output offload`, `output filter` e `window maintain`, o `blobStore.put(...)` é executado **antes** do commit SQLite. Se o commit SQLite falhar (por exemplo, conflito CAS `exit 4` após `runMicroFold`, estado `CRITICAL` ou erro de disco no SQLite), o arquivo `.blob` recém-gravado pode permanecer em `objects/<2-hex>/<sha256>.blob` sem linha correspondente em `artifacts`.
- **Impacto operacional:** **nenhum risco de corrupção ou leitura incorreta** — o blob é endereçado por conteúdo (`SHA-256`) e `output restore` exige registro autorizado em `artifacts` no mesmo `(workspace_id, project_id)` antes de ler bytes do disco. O único efeito é consumo residual de espaço em disco até a implementação de `aether output gc` (mark-and-sweep contra `artifacts.blob_rel_path`, backlog **`BL-R2-11` / R3–R4**).
- **Mitigação temporária:** após incidentes massivos de I/O, reconcilie (em modo somente-leitura primeiro) comparando `SELECT DISTINCT blob_rel_path FROM artifacts` com os arquivos em `.aether/blobs/objects/`. Remova apenas arquivos comprovadamente não referenciados após backup (Seção 1).

---

## 6. Procedimento de Rollback Seguro para `v0.2.0-r1`

O DDL do Round 2 é **estritamente aditivo** (`CREATE TABLE IF NOT EXISTS window_states`, `artifacts`, `artifacts_fts`, triggers e índices únicos `ux_context_items_*` — **zero `ALTER TABLE DROP`**). Isso permite rollback de código sem destruir dados do Round 1:

| Step | Action | Command / Evidence | Owner | Expected Result |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Parar execuções dos comandos R2 | Interromper chamadas `aether output ...` e `aether window ...` | Operador | Zero escritas concorrentes |
| 2 | Fazer backup coordenado (Seção 1) | `PRAGMA wal_checkpoint(TRUNCATE);` + cópia `.aether/` | Operador | Snapshot forense preservado |
| 3 | Reverter código para a tag estável R1 | `git checkout v0.2.0-r1 && npm ci && npm run verify:r1` | `ship-agent` | Estado R1 (`40/40` testes) restaurado |
| 4 | Validar compatibilidade do banco | `node dist/cli/bin.js doctor --json --strict-compile` | Operador | `status: "ok"`; tabelas R2 ficam inertes no R1 |
| 5 | *(Somente se houver corrupção física no DB)* | Mover `.aether/` para `.aether.r2-bak-<timestamp>/` e recriar via `context admit` | Operador | Banco limpo sem perda forense |

> [!CAUTION]
> **Nunca execute `DROP TABLE artifacts` ou `DELETE` amplo em produção local** para fazer rollback — o código `v0.2.0-r1` ignora tabelas aditivas R2 com segurança. Se a remoção física for explicitamente necessária, obtenha consentimento explícito e mantenha o snapshot da Seção 1.

---

## Post-deployment Validation

| Validation | Command | Pass Criteria |
| :--- | :--- | :--- |
| Gate Round 2 | `npm run verify:r2` | Exit `0`, `0` erros TS (`src/`+`tests/`), todos os testes Vitest/`fast-check` verdes |
| Gate Completo (R1+R2+NTFS) | `npm run verify` | Exit `0`, `doctor --json --strict-compile OK` (`stderr === ''`), `context admit` e 5 smokes R2 com `stderr === ''` e cold start `< 500ms` |
| Secret Scan | `node scripts/check-secrets.mjs <arquivos>` | Exit `0`, zero achados |
| Quality Gate | `/validate R2-TCP-AIMD-OUTPUT-PLANE` (Pass 2) | `PASS` — `97.08/100` (5-dim) / `97.10/100` (3-crew), `0 CRITICAL`, `0 HIGH`, `0 MEDIUM` |

---

## Backlog Deferido Relevante para Operação (`R3/R4`)

- **`BL-R2-10` (`GAP-24`):** contadores operacionais de retry NTFS e taxa de dedup `SHA-256` em `MetricEvent` NDJSON (**R4**).
- **`BL-R2-11` (`GAP-25`):** comando `aether output gc` (mark-and-sweep de `.blob` órfãos contra `artifacts.blob_rel_path` + invocação periódica de `cleanupOrphanTemps()`) (**R3/R4**).
- **`BL-R2-12` (`GAP-26b`):** opção programática `maxBytes` em `AtomicBlobStoreOptions` (a CLI já impõe `10 MiB`) (**R3/R4**).
