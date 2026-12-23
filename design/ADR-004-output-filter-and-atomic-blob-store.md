# ADR-004: Port Único `OutputFilter` (`Snip` XOR `RTK`), Blob Store Atômico SHA-256 (NTFS/POSIX) e Índice SQLite FTS5

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-004` |
| **Status** | `Accepted` |
| **Date** | `2026-12-23` |
| **Round** | `R2-TCP-AIMD-OUTPUT-PLANE` (`AE-05`) |
| **Deciders** | `design-agent` |
| **Validação Externa** | Context7 MCP (`/websites/nodejs_latest-v24_x_api`, `/websites/sqlite_docs`) + probe empírico local em Node.js `v24.19.0` (Windows 11 / SQLite `3.53.3`) |

---

## Contexto

O Round 1 consolidou a admissão `L0–L3` e persistência SQLite WAL/CAS, mas outputs extensos de ferramentas (`pytest`, `tsc`, `git diff`, `>= 25k–31k+` tokens cada em `tests/fixtures/outputs/`) ainda não possuem:
1. Armazenamento imutável endereçado por conteúdo (`SHA-256`) com recuperação byte-a-byte à prova de falhas parciais e locks transitórios do Windows 11/NTFS (antivírus/indexer gerando `EPERM`/`EBUSY`).
2. Índice local determinístico para busca por erro, path ou comando com isolamento estrito por `workspace_id`/`project_id`.
3. Contrato único de filtragem determinística (`D3`) que elimine ruído repetitivo **sem** permitir rewrites concorrentes ou encadeados e **sem** jamais perder `cwd`, `command`, `exit_code`, tracebacks/erros ou paths afetados.

---

## Evidência Externa e Empírica

### 1. Context7 MCP (`/websites/nodejs_latest-v24_x_api`)
- Flags de `fs.openSync`: `O_WRONLY | O_CREAT | O_EXCL` garantem criação exclusiva do arquivo temporário (mapeado para `CREATE_NEW` no Windows).
- Na documentação oficial do Node 24 para Windows, `O_NOFOLLOW` **não** está disponível (`Only O_APPEND, O_CREAT, O_EXCL, O_RDONLY, O_RDWR, O_TRUNC, O_WRONLY, UV_FS_O_* are available on Windows`).
- `fs.fsyncSync(fd)` força flush de dados para o dispositivo de armazenamento antes de `fs.renameSync(tmp, final)`.

### 2. Context7 MCP (`/websites/sqlite_docs`)
- FTS5 suporta colunas `UNINDEXED` para metadados filtráveis sem poluir tokens de busca (`artifact_id`, `workspace_id`, `project_id`, `session_id`).
- Tabelas FTS5 de conteúdo externo (`content='artifacts', content_rowid='rowid'`) sincronizadas por triggers `AFTER INSERT`, `AFTER DELETE` e `AFTER UPDATE` evitam duplicar texto em disco e mantêm consistência transacional.
- O parâmetro `tokenize` aceita literais textuais entre aspas duplas ou simples com nomes/argumentos entre aspas simples (`tokenize = "unicode61 remove_diacritics 0 tokenchars '_./-'"`).

### 3. Probe Local Executado (Node.js `v24.19.0`, Windows 11 — `2026-12-23`)
- `sqlite_version = "3.53.3"`.
- **`StatementSync.prototype.close` = `"undefined"`** em Node `v24.19.0` (apesar de constar em docs mais recentes da linha 24.x no Context7). **Regra mantida:** proibido chamar `stmt.close()`; encerrar exclusivamente via `db.close()`.
- `fs.constants.O_NOFOLLOW` = `"undefined"` no Windows; `fs.constants.O_EXCL` = `"number"`.
- Probe com `CREATE TABLE artifacts (...) STRICT` + `CREATE VIRTUAL TABLE artifacts_fts USING fts5(..., content='artifacts', content_rowid='rowid', tokenize="unicode61 remove_diacritics 0 tokenchars '_./-'")` + 3 triggers (`ai`/`ad`/`au`):
  - `MATCH '"PermissionError"'` em `ws-01/proj-a` retornou `art-1` com `bm25(artifacts_fts) = -0.000001`.
  - Mesma consulta em `ws-01/proj-b` retornou `[]` (isolamento estrito).
  - `INSERT INTO artifacts_fts(artifacts_fts) VALUES('integrity-check')` retornou sucesso (`changes: 1`).
  - `UPDATE` em `artifacts` removeu automaticamente o termo antigo e indexou o termo novo.

---

## Decisão

### 1. Port Único `OutputFilter` (`Snip` XOR `RTK`)

- Definir `src/ports/output-filter.ts` com um único contrato `OutputFilter` e tipo fechado `OutputFilterEngine = 'snip' | 'rtk'`.
- **Exclusividade mútua rígida (`Snip` XOR `RTK`):**
  - Qualquer tentativa de habilitar ambos simultaneamente (`--snip --rtk`, lista `['snip', 'rtk']`, ou flag duplicada/conflitante) falha antes de qualquer escrita em disco com `ProcessError(EXIT_CODES.INVALID_SCHEMA_OR_ARGS, ...)` (**exit `2`**, `stdout` vazio, `stderr` JSON).
  - Proibido encadear `snip` → `rtk` ou `rtk` → `snip` sobre o mesmo output.
- **Implementação 100% `D3` em TypeScript puro (sem binários externos obrigatórios no MVP F1-A):**
  - `SnipOutputFilter` (`src/adapters/output-filter/snip-adapter.ts`): recorte estrutural preservando cabeçalho (`cwd`, `command`, `exit_code`), colapso determinístico de linhas repetitivas de sucesso/hunks em marcadores de contagem e preservação integral de blocos de falha/traceback/erros (`Traceback`, `PermissionError`, `Error`, `FAILED`, `TS\d{4}`, `@@`/`diff --git` afetados) e rodapé resumo.
  - `RtkOutputFilter` (`src/adapters/output-filter/rtk-adapter.ts`): compressão lexical determinística sem semântica LLM — remove sequências ANSI, normaliza ruído visual, extrai legenda compacta para hashes/prefixos repetidos, agrupa diagnósticos/diffs por arquivo preservando código de erro, linha/coluna, mensagem, `cwd`, `command`, `exit_code` e traceback.
- **Invariante de preservação obrigatória (validado em ambos engines):**
  - Nenhum engine pode omitir `cwd`, `command`, `exit_code`, mensagens/códigos de erro ativos, tracebacks ou paths afetados.
  - Toda saída filtrada declara explicitamente `transform_lineage: "D3_TCP_MICRO_FOLD"` e `restore_uri: "artifact://sha256/<64-hex>"`.
  - Offload bruto sem filtro declara `filter_engine: "none"` e `transform_lineage: "RAW_OFFLOAD"`.

### 2. Blob Store Imutável Endereçado por `SHA-256` com Escrita Atômica

- **Port:** `src/ports/blob-store.ts` (`BlobStorePort`).
- **Adapter:** `src/adapters/blob/atomic-blob-store.ts` (`AtomicBlobStore`).
- **Esquema canônico único de URI:** `artifact://sha256/<64-hex>` (hex minúsculo; regex `/^artifact:\/\/sha256\/([0-9a-f]{64})$/`).
- **Layout em disco (sharding 2-hex no mesmo volume):**
  - Blob final: `<storeRoot>/objects/<hh>/<64-hex>.blob` (onde `<hh> = sha256.slice(0, 2)`).
  - Temporários: `<storeRoot>/tmp/<64-hex>.<pid>.<uuid>.tmp` (mesmo volume do destino final, eliminando `EXDEV`).
- **Protocolo de escrita atômica (`put(raw: Buffer)`):**
  1. Validar/normalizar `<storeRoot>` com `lstatSync` + `realpathSync` (rejeitar symlinks, junctions, UNC e path traversal).
  2. Calcular `sha256 = createHash('sha256').update(raw).digest('hex')`.
  3. **Deduplicação idempotente:** se `<hh>/<64-hex>.blob` já existir, validar que não é symlink e é arquivo regular, recalcular `SHA-256`; se íntegro, retornar `{ artifact_uri, sha256, byte_size, blob_rel_path, deduplicated: true }`; se divergir, falhar fechado com `OPERATIONAL_FAILURE` (**exit `6`**).
  4. Abrir temporário com `openSync(tmpPath, O_WRONLY | O_CREAT | O_EXCL | (typeof O_NOFOLLOW === 'number' ? O_NOFOLLOW : 0), 0o600)`.
  5. Gravar buffer completo tratando *short writes* (`writeSync` em loop), chamar `fsyncSync(fd)` e `closeSync(fd)`.
  6. Executar `renameSync(tmpPath, finalPath)` com **retry curto e limitado (*bounded*)** exclusivamente para `EPERM` e `EBUSY` (NTFS/AV/indexer):
     - Máximo de `5` tentativas.
     - Backoff determinístico em milissegundos: `[15, 30, 60, 120, 240]` (total máximo `465ms`) usando `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs)`.
     - Se `renameSync` retornar `EEXIST` (corrida benigna para mesmo `SHA-256`), validar integridade do arquivo existente e retornar `deduplicated: true` se íntegro.
     - Em erro não-transitório ou esgotamento dos retries, remover `tmpPath` (*best-effort*) e lançar `ProcessError(EXIT_CODES.OPERATIONAL_FAILURE, ...)` (**exit `6`**).
  7. Em POSIX (`process.platform !== 'win32'`), executar `fsyncSync` *best-effort* no diretório de destino após o rename.
- **Limpeza determinística de órfãos (`cleanupOrphanTemps(maxAgeMs)`):**
  - Varre apenas `<storeRoot>/tmp/`, ignora entradas não-regulares e **nunca** segue symlinks (`lstatSync`), removendo arquivos `*.tmp` com `now - mtimeMs >= maxAgeMs` (default `60_000ms`; `0` permitido em manutenção explícita/testes).
- **Verificação obrigatória em toda leitura (`get(artifactUri)`):**
  - Valida regex `artifact://sha256/<64-hex>`, confirma contenção canônica em `<storeRoot>/objects/` (`realpathSync` + `!lstat.isSymbolicLink()`), lê os bytes, recalcula `SHA-256` e lança `ProcessError(EXIT_CODES.OPERATIONAL_FAILURE, ...)` (**exit `6`**) em ausência ou mismatch de hash (nunca retorna bytes corrompidos).

### 3. Índice Local SQLite `STRICT` + `artifacts_fts` (FTS5)

- Mantido no mesmo banco WAL do `ADR-002` (`node:sqlite`, `foreign_keys = 1`, `defensive = true`, zero `stmt.close()`).
- Tabela `artifacts` (`STRICT`) com `UNIQUE (workspace_id, project_id, sha256, filter_engine)` — permite que `RAW_OFFLOAD` (`'none'`), `'snip'` e `'rtk'` coexistam para o mesmo blob imutável no mesmo escopo sem sobrescrita e sem vazamento cross-scope.
- Tabela virtual `artifacts_fts` com `content = 'artifacts'`, `content_rowid = 'rowid'`, `tokenize = "unicode61 remove_diacritics 0 tokenchars '_./-'"` e triggers `ai`/`ad`/`au`.
- **Sanitização obrigatória de consulta FTS5:** todo termo vindo de `--query` passa por `buildSafeFts5Query(raw)` (normaliza whitespace, escapa `"` como `""`, envolve cada termo em aspas duplas e junta com `AND`), impedindo erros de sintaxe/injeção de operadores FTS5.
- Toda consulta FTS5 e todo `restore` por `artifact_uri` filtram obrigatoriamente por `workspace_id` e `project_id` antes de acessar o Blob Store.

---

## Alternativas Rejeitadas

1. **Permitir encadeamento `Snip` + `RTK` no mesmo output:** rejeitada porque duplica transformações com perda cumulativa, obscurece linhagem e viola o contrato arquitetural `AE-05` (*zero rewrites concorrentes*).
2. **Depender de binários externos `snip`/`rtk` no PATH:** rejeitada porque comprometeria hermeticidade no Windows 11, adicionaria spawn extra violando o SLA `< 500ms` e abriria superfície de erro de ambiente no MVP F1-A.
3. **Escrever temporários em `os.tmpdir()`:** rejeitada porque em sistemas Windows/Linux com múltiplos volumes causa `EXDEV` e quebra a atomicidade de `renameSync`.
4. **Confiar em `O_NOFOLLOW` no Windows:** rejeitada porque o probe local em Node `v24.19.0` confirmou `fs.constants.O_NOFOLLOW === undefined` no Windows; a proteção real é `lstatSync` + contenção `realpathSync`.
5. **Chamar `stmt.close()` com base na doc genérica mais recente:** rejeitada porque o probe local em Node `v24.19.0` confirmou `StatementSync.prototype.close === "undefined"`.

---

## Consequências

- **Benefícios:** restauração byte-a-byte verificada (`SHA-256`), resistência a `EPERM`/`EBUSY` NTFS sem arquivos órfãos, proteção contra symlinks/path traversal, zero vazamento cross-scope no FTS5, busca lexical determinística (`bm25` + desempate `artifact_id`), zero novas dependências npm.
- **Trade-offs aceitos:** `Snip` e `RTK` em TS puro são estratégias estruturais/lexicais conservadoras (não parsers AST completos de cada ferramenta); `Atomics.wait` no retry NTFS bloqueia sincronamente até no máximo `465ms` apenas em cenário patológico de lock persistente.
- **Ações decorrentes:** implementar `src/ports/{output-filter,blob-store}.ts`, `src/adapters/{blob,output-filter}/`, estender `src/adapters/sqlite/` com `artifacts` + `artifacts_fts`, e cobrir `AT-201..AT-205` no Round 2.
