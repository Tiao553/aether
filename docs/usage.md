# Guia de Uso

## Pré-requisitos

- **Node.js LTS `>= 24.0.0`** (validado com `v24.19.0` em Windows 11 e Linux)
- **`node:sqlite` embutido** (`DatabaseSync`, SQLite `3.53.3` com **FTS5** ativo — sem addons nativos)
- **npm `>= 11`**
- **`ripgrep` (`rg`) opcional:** caso não esteja instalado no `PATH`, a busca lexical de `ctx read` usa automaticamente fallback determinístico em Node puro.

## Instalação e Verificação

```bash
node -v
npm ci
npm run verify
npm run verify:pack
npm run calibrate:tokens
```

Opcionalmente, vincule o binário global `aether`:

```bash
npm link
aether --version
```

> Todos os exemplos abaixo podem ser executados tanto via `aether ...` (após `npm link`) quanto via `node dist/cli/bin.js ...`.

---

## Referência de Comandos Ativos (`0.5.0-r3` — `13` Grupos CLI)

| Grupo / Comando | Finalidade |
| :--- | :--- |
| `aether --help` / `help [comando]` | Ajuda geral ou específica de subcomando (aceita `--json`) |
| `aether --version` / `version` | Versão da CLI (`0.5.0`) e metadados do runtime Node.js (aceita `--json`) |
| `aether doctor [--strict-compile] [--json]` | Verifica Node `>= 24.0.0`, `node:sqlite`/FTS5 e os **`14` schemas** (`--strict-compile` compila tudo via `Ajv2020`) |
| `aether describe [--json]` | Publica manifesto estruturado de comandos ativos (`active_r0..active_r4`, `active_r3`), contratos e exit codes |
| `aether contracts list [--json]` | Lista os `14` contratos JSON Schema Draft `2020-12` registrados |
| `aether contracts validate <file> --schema <id> [--json]` | Valida JSON local (`<= 10 MiB`, rejeita UNC/symlink) contra schema em `contracts/` |
| `aether context admit <request-file|-> [opções]` | Admite e reconcilia contexto `L0–L3` em SQLite WAL + CAS impondo `cwnd_l3` (exige provider explícito) |
| `aether output offload <file> [opções]` | Armazena output bruto no Blob Store SHA-256 atômico e indexa metadados em FTS5 |
| `aether output filter <file> --engine <snip\|rtk> [opções]` | Filtra output preservando `cwd`, comando, exit code e tracebacks (`D3_TCP_MICRO_FOLD`) |
| `aether output restore <uri> \| --query <q> [opções]` | Restaura blob SHA-256 byte-a-byte ou executa busca FTS5 isolada por escopo |
| `aether output gc [--dry-run] [--max-temp-age-ms <ms>] [opções]` | Garbage collection mark-and-sweep de blobs e `.tmp` órfãos preservando todos os referenciados |
| `aether window inspect \| maintain [opções]` | Inspeciona ou executa manutenção `TCP/AIMD + micro_fold` exclusivo em `L3` com CAS |
| `aether session checkpoint \| restore <payload.json> [opções]` | Persiste snapshots determinísticos e restaura revalidando `TaskAuthorization/v3` (mutex unificado em `session_id`) |
| `aether benchmark run [--comparative] [--workload-dir <dir>] [opções]` | Executa benchmark reproduzível sobre `assets/benchmarks/` (ou modo comparativo `4×12` com `"UNKNOWN"` explícito) |
| `aether ctx read <uri> [opções]` | Resolve `ctx://path`, `ctx://path#symbol` ou `ctx://path#L<start>-L<end>` via WASM `web-tree-sitter` / fallback + frescor Git |
| `aether mcp serve --read-only [opções]` | Servidor MCP read-only *opt-in* via `stdio` JSON-RPC 2.0 (apenas `ctx_read` e `output_restore`) |

---

## Opções dos Principais Comandos

### `aether context admit <request-file|->`

> **Mudança importante desde `v0.4.1-r4.1`:** o fallback silencioso para `tests/fixtures` foi removido (`GAP-05`). Informe explicitamente `--providers-dir`, `--fixtures-dir` (alias) ou `--candidates` (ausência retorna **exit `2`** sem criar `.db`).

| Flag | Default | Descrição |
| :--- | :--- | :--- |
| `<request-file>` ou `-` | *(obrigatório)* | JSON `aether.ContextRequest/v1` (`<= 10 MiB`, rejeita UNC/symlink) ou `-` para `stdin` |
| `--db <path>` | `.aether/aether.db` | Banco SQLite WAL de persistência da sessão |
| `--providers-dir <path>` | *(explícito)* | Diretório dos contratos dos providers (`Themis`, `Metis`, `Logos`) |
| `--fixtures-dir <path>` | *(alias compat)* | Alias para `--providers-dir` |
| `--candidates <file>` | *(opcional)* | Candidatos opcionais `L2`/`L3` (forçados como `untrusted_data: true`) |
| `--json` | `false` | Emite `aether.ContextProjection/v1` em JSON puro em `stdout` |

### `aether ctx read <uri>` e `aether mcp serve --read-only`

| Comando | Flag | Descrição |
| :--- | :--- | :--- |
| `ctx read` | `--root <dir>` | Raiz autorizada do repositório (contenção estrita: bloqueia `..`, UNC e symlinks) |
| `ctx read` | `--expected-git-rev <rev>` | Bloqueia com **exit `3`** (`stale_git_revision`) se a revisão Git divergir |
| `ctx read` | `--max-tokens <n>` | Teto de tokens do recorte retornado (truncamento determinístico) |
| `ctx read` | `--timeout-ms <ms>` | Timeout rígido para `web-tree-sitter`/`rg` antes do fallback determinístico |
| `mcp serve` | `--read-only` | **Obrigatório** (ausência retorna **exit `2`**) |
| `mcp serve` | `--workspace`, `--project`, `[--role]` | Escopo fixado no startup (não pode ser sobrescrito por chamadas JSON-RPC) |

---

## Exemplos Práticos

### 1. Saúde do ambiente e contratos (`14` schemas)

```bash
node dist/cli/bin.js doctor --json --strict-compile
node dist/cli/bin.js describe --json
node dist/cli/bin.js contracts list
node dist/cli/bin.js contracts validate tests/fixtures/contracts/valid/r05.envelope.v1.valid.json --schema r05.Envelope/v1 --json
```

### 2. Admissão determinística (`assets/benchmarks/` + `stdin`)

=== "Bash / Linux / Git Bash"

    ```bash
    node dist/cli/bin.js context admit assets/benchmarks/request-valid.json --providers-dir assets/benchmarks/contracts --db .aether/aether.db --json
    cat assets/benchmarks/request-valid.json | node dist/cli/bin.js context admit - --providers-dir assets/benchmarks/contracts --db .aether/stdin.db --json
    ```

=== "PowerShell 5.1 (Windows)"

    ```powershell
    node dist/cli/bin.js context admit assets/benchmarks/request-valid.json --providers-dir assets/benchmarks/contracts --db .aether/aether.db --json
    Get-Content -Raw assets/benchmarks/request-valid.json | node dist/cli/bin.js context admit - --providers-dir assets/benchmarks/contracts --db .aether/stdin.db --json
    ```

### 3. Plano de Outputs e Garbage Collection (`R2 / R3`)

```bash
node dist/cli/bin.js output offload assets/benchmarks/outputs/pytest-fail.log --workspace ws-01 --project proj-a --session sess-1 --json
node dist/cli/bin.js output filter assets/benchmarks/outputs/pytest-fail.log --engine snip --workspace ws-01 --project proj-a --session sess-1 --json
node dist/cli/bin.js output restore --query PermissionError --workspace ws-01 --project proj-a --json
node dist/cli/bin.js output gc --dry-run --db .aether/aether.db --blob-dir .aether/blobs --json
```

### 4. Plano `CTX` (`ctx read`) e MCP Read-Only (`R3`)

```bash
node dist/cli/bin.js ctx read ctx://src/app.ts#OrderService --root tests/fixtures/ctx-repo --json
node dist/cli/bin.js ctx read ctx://docs/guide.md#L1-L40 --root tests/fixtures/ctx-repo --max-tokens 512 --json
node dist/cli/bin.js mcp serve --read-only --workspace ws-01 --project proj-a --role builder --root ./repo --db .aether/aether.db --blob-dir .aether/blobs
```

### 5. Janela `TCP/AIMD`, Continuidade e Benchmarks (`R2 / R4 / R4.1`)

```bash
node dist/cli/bin.js window inspect --session sess-r1-01 --workspace ws-01 --project proj-a --db .aether/aether.db --json
node dist/cli/bin.js window maintain --session sess-r1-01 --expected-revision 1 --workspace ws-01 --project proj-a --db .aether/aether.db --json
node dist/cli/bin.js session checkpoint <payload.json> --db .aether/aether.db --telemetry-path .aether/metrics.ndjson --json
node dist/cli/bin.js session restore <payload.json> --db .aether/aether.db --telemetry-path .aether/metrics.ndjson --json
node dist/cli/bin.js benchmark run --now 2026-12-23T12:00:00.000Z --json
node dist/cli/bin.js benchmark run --comparative --now 2026-12-23T12:00:00.000Z --json
```

---

## Exit Codes Canônicos e Pureza de Canal (`ADR-001`)

| Exit Code | Símbolo | `stdout` | `stderr` | Causa e Ação Recomendada |
| :---: | :--- | :---: | :---: | :--- |
| **`0`** | `OK` | 1 JSON | vazio | Sucesso (inclui degradação de provider opcional em `omissions[]` e fallback estrutural em `ctx read`). |
| **`2`** | `INVALID_SCHEMA_OR_ARGS` | vazio | 1 JSON | Schema/versão inválida, falta de `--providers-dir`/`--read-only`, caminho UNC/symlink/traversal, flag malformada (`10abc`) ou entrada `> 10 MiB`. |
| **`3`** | `BLOCKED_REQUIRED_CONTEXT` | 1 JSON (`status: "blocked"`) | vazio | `tokens(L0) > available_b`, `required_ref` ausente/conflitante, revogação em `restore`, `stale_git_revision` ou arquivo/símbolo `ctx://` ausente. |
| **`4`** | `CAS_REVISION_CONFLICT` | 1 JSON (`status: "conflict"`) | vazio | `expected_revision` divergente da revisão atual da sessão. Releia a revisão e tente novamente. |
| **`5`** | `PROVIDER_UNAVAILABLE` | vazio | 1 JSON | Provider obrigatório indisponível para resolver `L0`/`required_refs`. |
| **`6`** | `OPERATIONAL_FAILURE` | vazio | 1 JSON | Node `< 24.0.0`, manifesto inválido, lookup *cross-scope* não-vazador, I/O SQLite ou falha interna redigida. |

---

## Runbooks Operacionais & Troubleshooting

- [Runbook Round 0 (`R0-CONTRACTS-CLI-FOUNDATION`)](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md)
- [Runbook Round 1 (`R1-CONTROL-PLANE-CORE`)](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R1-CONTROL-PLANE-CORE/RUNBOOK_R1_CONTROL_PLANE_CORE.md)
- [Runbook Round 2 (`R2-TCP-AIMD-OUTPUT-PLANE`)](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE/RUNBOOK_R2_TCP_AIMD_OUTPUT_PLANE.md)
- [Runbook Round 4 (`R4-CONTINUITY-TELEMETRY`)](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R4-CONTINUITY-TELEMETRY/RUNBOOK_R4_CONTINUITY_TELEMETRY.md)
- [Runbook Round 4.1 (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`)](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT/RUNBOOK_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) — migração aditiva `STRICT=1`, `--providers-dir`, triagem de reconciliação/AIMD e rollback para `v0.4.0-r4`
- [Runbook Round 3 (`R3-CTX-DATA-PLANE`)](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R3-CTX-DATA-PLANE/RUNBOOK_R3_CTX_DATA_PLANE.md) — `ctx read`, gramáticas `.wasm`, fallback `rg`/Node, MCP read-only, `output gc`, retenção `telemetry_events_seen` e rollback para `v0.4.1-r4.1`
