# RUNBOOK: `R3-CTX-DATA-PLANE`

> Guia operacional do plano de dados `CTX` determinístico (`D3`), extração AST *lazy-loaded* via `web-tree-sitter` WASM (`6` gramáticas ABI-15 MIT), busca lexical `ripgrep` com fallback Node puro, frescor Git integrado a `reconciliation.ts`, servidor MCP read-only *opt-in* `stdio` (`aether mcp serve --read-only`), garbage collection `aether output gc`, política de retenção `telemetry_events_seen` (`BL-R4-11`) e fechamento dos `18/18` itens residuais de backlog da CLI **`@olimpo/aether`** — Round 3.

## Document Control

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R3-CTX-DATA-PLANE` (`AE-03`, 100% `D3`) |
| **Generated At** | `2026-12-23` |
| **Status** | `✅ Shipped` |
| **Release Tag** | `v0.5.0-r3` (branch `master`) |
| **Release Owner** | `ship-agent` |
| **Rollback Baseline** | `v0.4.1-r4.1` (baseline anterior com `13` contratos) |
| **Operations Owner** | Mantenedor local (`olimpo/aether`) |
| **Related Define** | [DEFINE_R3_CTX_DATA_PLANE.md](./DEFINE_R3_CTX_DATA_PLANE.md) |
| **Related Design** | [DESIGN_R3_CTX_DATA_PLANE.md](./DESIGN_R3_CTX_DATA_PLANE.md) |
| **Related Build Report** | [BUILD_REPORT_R3_CTX_DATA_PLANE.md](./BUILD_REPORT_R3_CTX_DATA_PLANE.md) |
| **Related ADR** | [ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md](../../../design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) |

---

## Release Summary

O Round **3** entrega o plano de dados `CTX` e fecha todos os `18/18` itens residuais de backlog (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`), mantendo `13/13` schemas anteriores (`9` R0 + `4` R4.1) byte-a-byte intactos:

- **`aether ctx read <uri> --json`:** leitura determinística `D3` de arquivos, símbolos (`#symbol`) e faixas de linhas (`#Lstart-Lend`), emitindo `aether.CtxReadResult/v1` (contrato `#14`) com `untrusted_data: true`, `ast_excluded_from_context: true`, SHA-256 exato e `stderr === ''` em exit `0`.
- **AST `web-tree-sitter@0.27.3` (zero `node-gyp`):** *lazy-loaded* via `await import('web-tree-sitter')` com `6` gramáticas ABI-15 MIT em `dist/grammars/` (`typescript`, `tsx`, `javascript`, `python`, `rust`, `sql`, `~1.43 MB` gzipped) e fallback estrutural automático para `structural-chunker.ts`.
- **Busca lexical `ripgrep` + fallback Node puro:** `rg --json --no-follow --fixed-strings` (`shell: false`, timeout rígido) com fallback determinístico em Node puro e ordenação `compareCodeUnits`.
- **Frescor Git & `reconciliation.ts`:** resolução `git:<sha>`, `git:<sha>+dirty:<sha12>` e `fs:<sha12>`, assertion `--expected-git-rev` (exit `3` `stale_git_revision`) e comparador puro integrado ao CAS SQLite.
- **`aether mcp serve --read-only`:** servidor MCP `stdio` JSON-RPC 2.0 zero-dependências, estritamente *opt-in*, expondo apenas `ctx_read` e `output_restore` com escopo/raiz fixados no startup e teto de `1 MiB`/linha.
- **`aether output gc [--dry-run]` (`BL-R2-11`):** mark-and-sweep determinístico preservando 100% dos blobs referenciados no SQLite e limpando apenas `.blob` órfãos e `.tmp` expirados.
- **Hardening & Backlog (`18/18`):** `src/contracts/sanitizers.ts`, `BlobStorePort.getStats()` obrigatório, `BenchmarkFixtureLoader` DI, escrita atômica em `--output`, lockfile cooperativo `.rollback.lock`, `isExactScopeEqual` em `window`, verificação ancestral de symlinks antes de `mkdirSync`, redaction expandido sem falsos positivos em `*tokens`, `seedSeenTelemetryEvents` streaming em lotes, exit `6` cross-scope em `admit.ts` e paridade UNC completa (`window --profile`, `contracts validate`).

---

## Configuration and Dependencies

| Item | Value / Location | Validation Method |
| :--- | :--- | :--- |
| **Runtime Node.js** | `>= 24.0.0` (testado `v24.19.0`, Windows 11 + Linux) | `node dist/cli/bin.js doctor --json --strict-compile` |
| **Gramáticas WASM** | `6` ABI-15 MIT `.wasm` + `LICENSE.tree-sitter-wasm` em `dist/grammars/` | `npm run verify:pack` |
| **Contratos registrados** | `14` schemas Draft `2020-12` (`9` R0 + `4` R4.1 intactos + `1` R3 `aether.CtxReadResult/v1`) | `npm run test:conformance` |
| **Artefatos nativos `.node`** | `0` em `dist/`, tarball e instalação limpa `--omit=dev` | `npm run verify:pack` |
| **Teto de arquivo `ctx read`** | `2 MiB` (`MAX_CTX_FILE_BYTES`) | `tests/negative/ctx-security-and-freshness.test.ts` |
| **Teto de frame MCP `stdio`** | `1 MiB` (`MAX_MCP_LINE_BYTES`) | `tests/integration/mcp-readonly.test.ts` |
| **Teto de seed NDJSON** | `20 MiB` (`MAX_TELEMETRY_SEED_BYTES`, lotes de `250`) | `tests/unit/r3-backlog-closure.test.ts` |

---

## 1. Operação de `aether ctx read` & SLA Cold Start

```powershell
# Windows PowerShell 5.1 — extração de símbolo AST (TS/JS/Python/SQL/Rust)
node dist/cli/bin.js ctx read ctx://src/app.ts#OrderService --root ./repo --json

# Faixa de linhas (fast path: zero WASM carregado)
node dist/cli/bin.js ctx read ctx://docs/guide.md#L1-L40 --root ./repo --max-tokens 512 --json

# Verificação de frescor Git (exit 3 se commit/dirty divergir)
node dist/cli/bin.js ctx read ctx://src/app.ts#compute --root ./repo --expected-git-rev <sha> --json
```

### Exit Codes de `aether ctx read`

| Exit | Significado | Causa |
| :---: | :--- | :--- |
| **`0`** | `OK` | `aether.CtxReadResult/v1` em `stdout`, `stderr === ''` |
| **`2`** | `INVALID_SCHEMA_OR_ARGS` | URI `ctx://` malformada, flag inválida, traversal `..`, UNC ou symlink/junction |
| **`3`** | `BLOCKED_REQUIRED_CONTEXT` | `file_not_found`, `symbol_not_found` ou `stale_git_revision` (`stderr === ''`) |
| **`6`** | `OPERATIONAL_FAILURE` | Arquivo `> 2 MiB` ou falha inesperada de I/O |

---

## 2. Troubleshooting `web-tree-sitter` WASM & Fallback Estrutural

O adaptador `ctx_treesitter` nunca derruba o comando por ausência ou lentidão de gramática WASM; ele degrada de forma determinística (`exit 0`) para `structural-chunker.ts` sinalizando `extraction_mode: "structural_fallback"` e `fallback_reason`:

| `fallback_reason` | Causa | Ação Operacional |
| :--- | :--- | :--- |
| `non_ast_language` | Extensão fora de Tier-1 (`.md`, `.json`, `.yaml`, `.log`, `.txt`) | Esperado; zero WASM carregado |
| `wasm_grammar_missing` | Arquivo `tree-sitter-<lang>.wasm` ausente em `dist/grammars/` | Executar `npm run build` (ou `node scripts/copy-wasm-grammars.mjs`) |
| `wasm_parse_timeout` | Parse excedeu `--timeout-ms` (default `2000ms`) | Aumentar `--timeout-ms` se o arquivo for legítimo e extenso, ou usar faixa `#Lstart-Lend` |
| `wasm_runtime_unavailable` | Falha ao inicializar `web-tree-sitter` | Reinstalar dependências (`npm ci`) e validar `npm run verify:pack` |

---

## 3. Busca Lexical `ripgrep` & Fallback Node Puro

- Caminho primário: `rg --json --no-follow --fixed-strings` (`shell: false`, timeout rígido).
- Se `rg` retornar `ENOENT` (ausente no `PATH`) ou exceder `timeoutMs`, o processo filho é encerrado e o scanner puro em Node executa exatamente a mesma busca com filtragem de symlinks/contenção e ordenação `compareCodeUnits`.
- **Nenhuma ação corretiva é obrigatória** em hosts Windows sem `rg`, embora instalar `ripgrep` reduza latência em repositórios grandes.

---

## 4. Frescor Git & `--expected-git-rev`

- Repositório limpo: `source_revision = "git:<40-hex>"`, `git_dirty = false`.
- Arquivo modificado (working tree dirty): `source_revision = "git:<40-hex>+dirty:<sha256-12>"`, `git_dirty = true`.
- Diretório fora de Git: `source_revision = "fs:<sha256-12>"`, `git_dirty = false`.
- Ao passar `--expected-git-rev <rev>`, divergência de commit ou working tree dirty sobre commit esperado resulta imediatamente em **`exit 3`** (`status: "blocked"`, `reason: "stale_git_revision"`, `stderr === ''`). Nunca servir conteúdo desatualizado silenciosamente.

---

## 5. Segurança e Triagem de `aether mcp serve --read-only`

```powershell
# Início explícito opt-in (omitir --read-only retorna exit 2 imediatamente)
node dist/cli/bin.js mcp serve --read-only --workspace ws-01 --project proj-a --role builder --root ./repo --db .aether/aether.db --blob-dir .aether/blobs
```

Controles obrigatórios:
- **Zero rede / zero daemon:** apenas JSON-RPC 2.0 sobre `stdin`/`stdout`; encerra limpo (`exit 0`) no EOF.
- **Superfície mínima:** exatamente 2 tools (`ctx_read` e `output_restore`) com `readOnlyHint: true`. Ferramentas desconhecidas ou de escrita retornam JSON-RPC `-32602` sem tocar disco/SQLite.
- **Escopo e raiz imutáveis:** `workspace`, `project`, `role`, `root`, `db`, `blob-dir`, `timeout-ms` e `max-tokens` são fixados no startup; tentativas de override nos argumentos da tool são bloqueadas.
- **Higiene de erros e frames:** linhas `> 1 MiB` rejeitadas; toda mensagem de erro passa por `redactMessage` (`client_secret=`, `db_password=`, `aws_secret_access_key=`, `service_api_key=`, `oauth_access_token=`, `private_key=`).

---

## 6. Garbage Collection de Blobs (`aether output gc`)

```powershell
# 1. Pré-visualização segura (zero remoções)
node dist/cli/bin.js output gc --dry-run --db .aether/aether.db --blob-dir .aether/blobs --json

# 2. Varredura efetiva (remove apenas .blob órfãos e .tmp > 60s)
node dist/cli/bin.js output gc --max-temp-age-ms 60000 --db .aether/aether.db --blob-dir .aether/blobs --json
```

Invariantes:
- Blobs referenciados em `artifacts.blob_rel_path` são **100% preservados**.
- Execução fora de pico (sem writers concorrentes em `output offload`/`filter`).

---

## 7. Política de Retenção `telemetry_events_seen` & Soft Ceiling de Benchmark (`BL-R4-11`)

- **Soft ceiling operacional de `benchmark run`:** envelope local esperado `< 1500ms` (não é abort hard em CI compartilhado); variações acima desse teto indicam contenção de disco/CPU e devem ser investigadas antes de releases.
- **Crescimento de `telemetry_events_seen`:** cada evento NDJSON único gravado em `--telemetry-path` ocupa 1 linha em `telemetry_events_seen` para deduplicação determinística. Em uso contínuo:
  1. Rotacione arquivos NDJSON externamente por janela (ex.: 30–90 dias) em paralelo com janela de manutenção do SQLite.
  2. O pré-carregamento (`seedSeenTelemetryEvents`) lê via streaming com teto de `20 MiB` (`MAX_TELEMETRY_SEED_BYTES`) e lotes de `250` linhas por transação, mantendo `stderr === ''` em modo `--json`.
  3. Reexecutar `benchmark run --now <T1> --telemetry-path <mesmo-arquivo>` preserva idempotência com `telemetry_events_emitted: 0` (`BL-R4-13`).
  4. **Pruning manual de `telemetry_events_seen`:** em janelas de manutenção (após rotacionar o NDJSON correspondente), remova chaves antigas diretamente no SQLite e compacte se necessário:
     ```sql
     DELETE FROM telemetry_events_seen WHERE recorded_at < '2026-09-01T00:00:00.000Z';
     ```

---

## 8. Procedimento de Rollback para `v0.4.1-r4.1`

O Round 3 não altera nenhum dos `13` schemas anteriores (`9` R0 + `4` R4.1) e não remove colunas SQLite existentes:

| Step | Action | Command / Evidence | Expected Result |
| :---: | :--- | :--- | :--- |
| 1 | Encerrar processos `mcp serve` / comandos `ctx` / `output gc` | Verificar ausência de processos ativos | Zero escritas concorrentes |
| 2 | Backup de `.aether/` | `Copy-Item -Recurse .aether ".aether.bak-r3-$(Get-Date -Format 'yyyyMMdd-HHmmss')"` | Snapshot preservado |
| 3 | Reverter código para `v0.4.1-r4.1` | `git checkout v0.4.1-r4.1; if ($LASTEXITCODE -ne 0) { throw 'git checkout failed' }; npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' }; npm run verify; if ($LASTEXITCODE -ne 0) { throw 'npm run verify failed' }` | Baseline R4.1 (`13` contratos) restaurada e verde |
| 4 | Validar saúde do runtime | `node dist/cli/bin.js doctor --json --strict-compile` | `status: "ok"`, `contracts: 13`, `stderr === ''` |

---

## Post-deployment Validation

| Validation | Command | Pass Criteria |
| :--- | :--- | :--- |
| Gate Completo (`typecheck` + `build` + Vitest + smokes R0–R4) | `npm run verify` | Exit `0`, `stderr === ''`, `ctx read < 500ms` |
| Empacotamento Limpo `npm pack` | `npm run verify:pack` | Exit `0`, `14` schemas, `6` `.wasm`, `0` `.node`, `0` `tests/fixtures/`, `0` BPE/`tree-sitter-wasm` em `dist/` |
| Changelog | `npm run changelog:check` | Exit `0` |
| Secret Scan | `node scripts/check-secrets.mjs <arquivos>` | Exit `0`, zero segredos |
| Imutabilidade dos 13 Schemas Anteriores | `git diff v0.4.1-r4.1 -- contracts/r05.envelope.v1.schema.json ...` | Diff vazio (`0/13` alterados) |
