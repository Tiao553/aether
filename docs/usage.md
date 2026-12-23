# Guia de Uso

## Pré-requisitos

- **Node.js LTS `>= 24.0.0`** (validado com `v24.19.0` em Windows 11 e compatível Linux/macOS)
- **`node:sqlite` embutido** (`DatabaseSync`, SQLite `3.53.3` com **FTS5** ativo — sem dependências nativas)
- **npm `>= 11`**

## Instalação e Verificação

```bash
node -v
npm ci
npm run verify:r1
npm run verify
```

Opcionalmente, vincule o binário global `aether` na sua máquina:

```bash
npm link
aether --version
```

> Todos os exemplos abaixo podem ser executados tanto via `aether ...` (após `npm link`) quanto via `node dist/cli/bin.js ...`.

---

## Referência de Comandos Ativos (`0.2.0-r1`)

| Comando | Finalidade |
| :--- | :--- |
| `aether --help` / `aether -h` / `aether help [comando]` | Ajuda geral ou específica de subcomando (aceita `--json`) |
| `aether --version` / `aether -v` / `aether -V` / `aether version` | Versão da CLI e metadados do runtime Node.js (aceita `--json`) |
| `aether doctor [--strict-compile] [--json]` | Verifica Node `>= 24.0.0`, `node:sqlite`/FTS5 e os 9 schemas (`--strict-compile` compila tudo via `Ajv2020`) |
| `aether describe [--json]` | Publica manifesto estruturado de comandos ativos (`active_r0`, `active_r1`), planejados, contratos e exit codes |
| `aether contracts list [--json]` | Lista os 9 contratos JSON Schema Draft `2020-12` registrados |
| `aether contracts validate <file> --schema <id> [--json]` | Valida um arquivo JSON local (`<= 10 MiB`) contra um schema registrado em `contracts/` |
| `aether context admit <request-file|-> [opções]` | Admite e projeta contexto `L0–L3` em SQLite WAL com CAS e emite `aether.ContextProjection/v1` |

### Opções de `aether context admit`

| Flag | Default | Descrição |
| :--- | :--- | :--- |
| `<request-file>` ou `-` | *(obrigatório)* | Caminho de um JSON `aether.ContextRequest/v1` (`<= 10 MiB`) ou `-` para leitura via `stdin` (`<= 10 MiB`) |
| `--db <path>` | `.aether/aether.db` | Caminho do arquivo SQLite WAL de persistência da sessão |
| `--fixtures-dir <path>` | `tests/fixtures/contracts/valid` | Diretório base das fixtures dos providers simulados (`Themis`, `Metis`, `Logos`) |
| `--candidates <file>` | *(opcional)* | Arquivo JSON com itens candidatos opcionais `L2`/`L3` (forçados como `untrusted_data: true`) |
| `--json` | `false` | Emite `aether.ContextProjection/v1` compacto em JSON puro em `stdout` |

---

## Exemplos Práticos (Testados)

### 1. Saúde do ambiente e autodescrição

```bash
node dist/cli/bin.js doctor --json
node dist/cli/bin.js doctor --json --strict-compile
node dist/cli/bin.js describe --json
```

### 2. Inspeção e validação de contratos

```bash
node dist/cli/bin.js contracts list
node dist/cli/bin.js contracts validate tests/fixtures/contracts/valid/r05.envelope.v1.valid.json --schema r05.Envelope/v1 --json
```

### 3. Admissão de contexto (`rev 0 → 1` e turno incremental `rev 1 → 2`)

```bash
# Turno 1 (sessão nova: expected_revision = 0 -> revision = 1)
node dist/cli/bin.js context admit tests/fixtures/r1/request-valid.json --db .aether/aether.db --json

# Turno 2 (admissão incremental L3: expected_revision = 1 -> revision = 2, prefixo L0+L1 preservado)
node dist/cli/bin.js context admit tests/fixtures/r1/request-turn2.json --db .aether/aether.db --candidates tests/fixtures/r1/candidates-l3.json --json
```

### 4. Entrada via `stdin` (posicional `-`)

=== "Bash / Linux / Git Bash"

    ```bash
    cat tests/fixtures/r1/request-valid.json | node dist/cli/bin.js context admit - --db .aether/stdin.db --json
    ```

=== "PowerShell 5.1 (Windows)"

    ```powershell
    Get-Content -Raw tests/fixtures/r1/request-valid.json | node dist/cli/bin.js context admit - --db .aether/stdin.db --json
    ```

> **Importante:** o modo `stdin` usa o argumento posicional **`-`** (não existe flag `--stdin`). O limite de entrada é `10 MiB` (`10485760` bytes) tanto para arquivo quanto para `stdin`.

### Exemplo de Payload de Entrada (`aether.ContextRequest/v1`)

```json
{
  "schema": "aether.ContextRequest/v1",
  "request_id": "req-r1-001",
  "session_id": "sess-r1-01",
  "harness": {
    "name": "copilot",
    "version": "1.0.0",
    "hook_event": "pre.model"
  },
  "scope": {
    "workspace_id": "ws-01",
    "project_id": "proj-a",
    "role": "builder"
  },
  "model_profile": {
    "id": "claude-sonnet-4",
    "input_limit": 200000,
    "output_reserve": 8192,
    "lacuna_ratio": 0.3
  },
  "required_refs": ["handoff:T-20261222-r0"],
  "expected_revision": 0
}
```

---

## Exit Codes Canônicos e Pureza de Canal (`ADR-001`)

| Exit Code | Símbolo | `stdout` | `stderr` | Causa e Ação Recomendada |
| :---: | :--- | :---: | :---: | :--- |
| **`0`** | `OK` | 1 JSON | vazio | Sucesso (inclui degradação de provider opcional registrada em `omissions[]`). |
| **`2`** | `INVALID_SCHEMA_OR_ARGS` | vazio | 1 JSON | Schema/versão inválida, payload malformado, `input_limit <= output_reserve`, flag inválida ou entrada `> 10 MiB`. Zero mutação e zero `.db` criado. |
| **`3`** | `BLOCKED_REQUIRED_CONTEXT` | 1 JSON (`status: "blocked"`) | vazio | `tokens(L0) > available_b` ou `required_ref` ausente/expulsa. Ajuste o perfil do modelo ou resolva a referência ausente. |
| **`4`** | `CAS_REVISION_CONFLICT` | 1 JSON (`status: "conflict"`) | vazio | `expected_revision` divergente da revisão atual da sessão (ou `> 0` para sessão nova). Releia a revisão e tente novamente. |
| **`5`** | `PROVIDER_UNAVAILABLE` | vazio | 1 JSON | Provider obrigatório indisponível para resolver `L0`/`required_refs`. Verifique `--fixtures-dir` e a disponibilidade do provider. |
| **`6`** | `OPERATIONAL_FAILURE` | vazio | 1 JSON | Erro de ambiente (Node `< 24.0.0`), manifesto inválido, I/O SQLite ou falha interna (mensagem redigida). |

---

## Troubleshooting Rápido

- **Cold start acima de `500ms` no Windows:** garanta que não há antivírus ou contenção de I/O paralela sobre o diretório temporário do banco e execute `npm run verify` para aferir o smoke gate sequencial.
- **Conflito CAS recorrente (`exit 4`):** não reutilize o mesmo `expected_revision` em chamadas concorrentes; consulte os procedimentos completos no [Runbook do Round 1](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R1-CONTROL-PLANE-CORE/RUNBOOK_R1_CONTROL_PLANE_CORE.md) e no [Runbook do Round 0](https://github.com/Tiao553/aether/blob/master/.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/RUNBOOK_R0_CONTRACTS_CLI_FOUNDATION.md).
- **Banco local em repositório Git:** `.gitignore` já ignora `*.db*` e `.aether/` para evitar commit acidental de arquivos SQLite WAL (`-wal`, `-shm`).
