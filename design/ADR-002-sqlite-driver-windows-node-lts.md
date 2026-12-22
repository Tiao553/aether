# ADR-002: Driver SQLite WAL + FTS5 em Windows 11 + Node.js 24 LTS (`node:sqlite`)

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-002` |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |
| **Round** | `R0-CONTRACTS-CLI-FOUNDATION` (destrava `R1` e `R2`) |
| **Deciders** | `design-agent` |
| **Validação Externa** | Context7 MCP (`/websites/nodejs_latest-v24_x_api`) + probe empírico local em Node.js `v24.19.0` (Windows 11) |

---

## Contexto

A Arquitetura `v0.4` do Aether exige **SQLite em modo WAL** para persistência transacional com **CAS** (`Session`, `ContextItem`, `Projection`, `Checkpoint`, `MetricEvent` — Rounds `R1` e `R4`) e **FTS5 local** para indexação/recuperação de outputs offloaded (Round `R2`).

No Windows 11, drivers SQLite baseados em addons nativos C++ (como `better-sqlite3`) dependem de binários pré-compilados compatíveis com a versão exata da ABI do Node ou de toolchain local (`node-gyp` + Visual Studio C++ Build Tools + Python), criando risco frequente de falha em instalações e CI.

---

## Evidência Empírica e Documental

### 1. Context7 MCP (`/websites/nodejs_latest-v24_x_api`)
- Módulo oficial embutido: `node:sqlite` (sem flag `--experimental-sqlite` desde Node `v22.13.0`/`v23.4.0`; classificado como **`Stability: 1.2 - Release candidate`** na linha atual da doc).
- Construtor `new DatabaseSync(path, options)` oferece nativamente:
  - `enableForeignKeyConstraints: true` (default)
  - `defensive: true` (default — desabilita recursos SQL que permitem corrupção deliberada)
  - `timeout` (busy timeout em milissegundos para contenção de lock)
  - `allowUnknownNamedParameters: false` (default — falha explícita para parâmetros inválidos)
  - `limits` (proteção contra strings/SQL/expressões excessivas)
  - `prepare(sql)` retornando `StatementSync`

### 2. Probe Local Executado (Windows 11 — `2026-12-22`)
```json
{
  "node": "v24.19.0",
  "sqlite_version": { "v": "3.53.3" },
  "fts5_rows": [{ "content": "hello aether wal" }]
}
```
- **Resultado adicional (`2>&1`):** saída `STDOUT_OK` com **zero `ExperimentalWarning` em `stderr`**. Isso é crítico porque preserva a pureza do canal `stderr` estruturado definido no `ADR-001`.

---

## Decisão

1. Adotar **`node:sqlite` (`DatabaseSync`)** embutido no **Node.js `v24.x` LTS** como driver SQLite canônico do Aether para `R1`, `R2` e `R4`.
2. Declarar `"engines": { "node": ">=24.0.0" }` no `package.json`.
3. Incluir verificação ativa de `node:sqlite` + versão SQLite + suporte a `FTS5` no comando `aether doctor --json` (Round 0) — sem criar arquivos em disco (execução em `:memory:`).
4. **Encapsulamento obrigatório (Parnas):** a partir do Round 1, nenhum módulo em `src/domain/` ou `src/application/` importa `node:sqlite` diretamente; todo acesso passa por um port interno fino em `src/ports/` implementado por `src/adapters/sqlite/`.
5. **Configuração padrão de abertura em disco (`R1`/`R2`):**
   ```ts
   import { DatabaseSync } from 'node:sqlite';

   const db = new DatabaseSync(dbPath, {
     enableForeignKeyConstraints: true,
     defensive: true,
     timeout: 5000,
     allowUnknownNamedParameters: false,
   });
   db.exec('PRAGMA journal_mode = WAL;');
   db.exec('PRAGMA synchronous = NORMAL;');
   ```

---

## Alternativas Rejeitadas

1. **`better-sqlite3`:** exige download de prebuild específico da ABI do Node ou compilação C++ via `node-gyp`/MSVC no Windows 11. Mantido apenas como plano de contingência caso um ambiente futuro bloqueie Node `>= 24` ou apresente bug crítico em `node:sqlite`.
2. **`sql.js` (SQLite em WASM):** mantém o banco inteiro em memória e exige reescrita manual do arquivo em disco; não entrega semântica real de WAL, `busy_timeout` ou lock/CAS multi-processo.

---

## Consequências

- **Benefícios:** zero dependências nativas de produção para SQLite; instalação instantânea em Windows 11 e Linux; SQLite `3.53.3` + FTS5 embutidos; zero poluição de `stderr` por `ExperimentalWarning`; superfície defensiva ativa por padrão (`defensive: true`).
- **Trade-offs aceitos:** requer Node.js `>= 24.0.0` (já satisfeito localmente com `v24.19.0`); API síncrona (`DatabaseSync`), adequada e desejável para uma CLI local-first com transações curtas e sem servidor concorrente.
- **Mitigação de risco:** o port interno no `R1` garante troca barata para `better-sqlite3` caso algum requisito futuro demande addon externo.
