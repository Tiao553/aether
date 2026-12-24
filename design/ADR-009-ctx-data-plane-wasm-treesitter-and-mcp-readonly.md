# ADR-009: Plano de Dados `CTX` Zero-`node-gyp` (`web-tree-sitter` WASM + `rg`/Node Fallback + MCP Read-Only `stdio`)

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-009` |
| **Status** | `Accepted` |
| **Date** | `2026-12-23` |
| **Round** | `R3-CTX-DATA-PLANE` (`AE-03` — Onda 2) |
| **Deciders** | `design-agent` |
| **Validação Externa** | Context7 MCP (`/tree-sitter/tree-sitter`, `/websites/modelcontextprotocol_io_specification_2025-06-18`) + probes empíricos reais em Node `v24.19.0` (Windows 11 NTFS) e `npm view` |

---

## Contexto

Com `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` entregue (`v0.4.1-r4.1`), o Aether já possui o port hexagonal congelado `src/ports/code-provider.ts`, o contrato `aether.ChunkDescriptor/v1`, o chunker estrutural puro `src/domain/structural-chunker.ts` e a máquina de reconciliação `src/domain/reconciliation.ts`. Para entregar o Plano de Dados `CTX` (`AE-03`) mantendo **100% determinismo `D3`**, portabilidade imediata em **Windows 11 + Linux** sobre **Node 24 LTS (`v24.19.0`)** e cold start `< 500ms`, três decisões arquiteturais empíricas (`A-301`, `A-302`, `A-303` do `DEFINE_R3_CTX_DATA_PLANE.md`) precisavam ser validadas antes do `/build`:

1. **`A-301` (Runtime AST Zero-`node-gyp`):** Qual runtime WASM e estratégia de empacotamento de gramáticas para **TypeScript/JS, Python, SQL e Rust** garantem `0` compilação C++ (`node-gyp`), compatibilidade ESM estrita em Node 24 e tamanho de tarball controlado?
2. **`A-302` (Compatibilidade ABI das gramáticas WASM, especialmente SQL):** As gramáticas pré-compiladas dos pacotes disponíveis no npm realmente carregam sem erro de ABI ou *dynamic linking* com `web-tree-sitter` atual?
3. **`A-303` (Transporte MCP Read-Only *Opt-In* via `stdio`):** Usar `@modelcontextprotocol/sdk` ou implementar um servidor JSON-RPC 2.0 `stdio` enxuto zero-dependências para as 2 ferramentas read-only (`ctx_read` e `output_restore`)?

---

## Evidências Empíricas Coletadas (Node `v24.19.0` / Windows 11 + Context7 MCP)

### 1. Probing de `web-tree-sitter` e Pacotes de Gramáticas WASM (`A-301` & `A-302`)

| Pacote Avaliado | Versão / Licença | Dependências | Tamanho Unpacked | Resultado do Probe Real (Node `v24.19.0`) | Decisão |
| :--- | :---: | :---: | :---: | :--- | :---: |
| **`web-tree-sitter`** | `0.27.3` (`MIT`) | **`0`** (zero `node-gyp`) | `4.71 MB` | ESM nativo (`import { Parser, Language } from 'web-tree-sitter'`), `Parser.init()` em **`7.9 ms`**, ABI `13–15` | **SELECIONADO (`dependencies`)** |
| **`tree-sitter-wasm`** | `2.0.5` (`MIT`) | **`0`** (zero `node-gyp`) | `134 MB` (70+ linguagens); **apenas 6 `.wasm` = `17.40 MB` raw / `1.43 MB` gzip** | **6/6 gramáticas OK em ABI 15 (`hasError=false`):** TS (`12.6 ms`), TSX (`5.3 ms`), JS (`3.8 ms`), Python (`2.6 ms`), Rust (`3.9 ms`), SQL (`17.8 ms`) | **SELECIONADO (`devDependencies` + cópia seletiva dos 6 `.wasm` no build)** |
| `tree-sitter-typescript` / `python` / `rust` / `@derekstride/tree-sitter-sql` | `0.23..0.25` / `0.3.13` | `node-addon-api`, `node-gyp-build` | `7–48 MB` cada | Exigem `node-gyp-build` / bindings nativos | **REJEITADO** |
| `tree-sitter-wasms` | `0.1.13` (`Unlicense`) | Auto-dependência circular (`^0.1.11`) | `51.77 MB` | **FALHOU 5/5** em `web-tree-sitter@0.27.3` (formato dynamic-linking legado) + sem `sql.wasm` | **REJEITADO** |
| `@repomix/tree-sitter-wasms` | `0.1.19` (`Unlicense`) | `0` | `29.86 MB` | TS/TSX/JS/Python/Rust OK (ABI 14/15), mas **não possui `tree-sitter-sql.wasm`** | **REJEITADO** |
| `@unit-mesh/treesitter-artifacts` | `1.7.7` (`MIT`) | `0` | `48.01 MB` | TS/TSX/JS/Python/Rust OK (ABI 14), mas **`tree-sitter-sql.wasm` falha com `RuntimeError: null function or function signature mismatch`** | **REJEITADO** |
| `@2h2d/tree-sitter-wasms` | `0.2.4` (`MIT`) | `0` | `23.29 MB` | Não possui `tree-sitter-sql.wasm` | **REJEITADO** |

**Detalhamento dos 6 arquivos `.wasm` selecionados (`tree-sitter-wasm@2.0.5`, ABI 15, licença `MIT`):**

| Gramática | Arquivo | Raw | Gzip | Latência de Load+Parse (probe) |
| :--- | :--- | :---: | :---: | :---: |
| TypeScript | `tree-sitter-typescript.wasm` | `1.36 MB` (`1396 KB`) | `139 KB` | `12.6 ms` |
| TSX | `tree-sitter-tsx.wasm` | `1.39 MB` (`1427 KB`) | `142 KB` | `5.3 ms` |
| JavaScript | `tree-sitter-javascript.wasm` | `0.39 MB` (`403 KB`) | `50 KB` | `3.8 ms` |
| Python | `tree-sitter-python.wasm` | `0.44 MB` (`446 KB`) | `67 KB` | `2.6 ms` |
| Rust | `tree-sitter-rust.wasm` | `1.06 MB` (`1087 KB`) | `118 KB` | `3.9 ms` |
| SQL | `tree-sitter-sql.wasm` | `12.75 MB` (`13055 KB`) | `948 KB` | `17.8 ms` |
| **Total (6 Tier-1)** | `dist/grammars/*.wasm` | **`17.40 MB`** | **`1.43 MB`** | `<= 18 ms` / arquivo |

### 2. Avaliação MCP `stdio` (`A-303`)

- `@modelcontextprotocol/sdk@1.32.3` (`4.51 MB` unpacked) impõe **`17` dependências transitivas de runtime** (`express`, `hono`, `cors`, `jose`, `zod`, `cross-spawn`, `eventsource`, `@hono/node-server`, `express-rate-limit`, etc.) voltadas majoritariamente a servidores HTTP/SSE e OAuth, violando a filosofia local-first enxuta do Aether e aumentando superfície de ataque e cold start.
- A especificação oficial MCP (`2024-11-05` / `2025-03-26` / `2025-06-18`, validada via Context7 MCP) define o transporte `stdio` como **JSON-RPC 2.0 delimitado por `\n` (sem `\n` embutido)** com apenas 5 métodos exigidos pelo nosso escopo read-only: `initialize`, `notifications/initialized`, `ping`, `tools/list` e `tools/call` (incluindo `ToolAnnotations` `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false` e `CallToolResult.isError`).

---

## Decisão

### 1. Runtime AST `web-tree-sitter` WASM *Lazy-Loaded* + Empacotamento Seletivo de Gramáticas (`A-301` & `A-302`)

- Adicionar **`web-tree-sitter: "^0.27.3"`** (`MIT`, `0` dependências) em `dependencies` e **`tree-sitter-wasm: "^2.0.5"`** (`MIT`, `0` dependências) em `devDependencies`.
- Adicionar `scripts/copy-wasm-grammars.mjs` executado em `npm run build` (`tsc && node scripts/copy-wasm-grammars.mjs`) que copia **estritamente os 6 arquivos `.wasm` Tier-1** + `LICENSE.tree-sitter-wasm` para `dist/grammars/`.
  - `dist/` já está em `.gitignore` (zero binários `.wasm` comitados no Git) e já está em `"files"` do `package.json` (incluído automaticamente no `npm pack`, somando apenas **`1.43 MB` gzipped** e `0` dependências nativas/C++ para o consumidor final).
  - Zero imports de `tree-sitter-wasm` em `src/` ou `dist/`; `verify-pack.mjs` valida presença dos 6 `.wasm` em `dist/grammars/` e `0` arquivos `.node` ou `node-gyp`.
- **Carregamento estritamente *lazy*:** `src/adapters/ctx/treesitter-wasm.ts` usa `await import('web-tree-sitter')` sob demanda apenas quando o arquivo alvo tem extensão Tier-1 (`.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs`, `.py`, `.sql`, `.rs`) **e** não é uma leitura pura de faixa de linhas (`#L<start>-L<end>`).
  - Comandos não-AST (`doctor`, `describe`, `contracts`, `context admit`, `output`, `window`, `session`, `benchmark`) e leituras estruturais/line-range **jamais** carregam `web-tree-sitter`, preservando o SLA de cold start `< 500ms`.
  - Todo `Tree` e `Parser` é liberado explicitamente (`tree.delete()`, `parser.delete()`) em blocos `finally` para evitar vazamento de heap WASM.

### 2. Semântica de Fallback Determinístico `D3` e Isolamento Estrito AST fora de `L0–L3`

- **Fallback estrutural (`src/domain/structural-chunker.ts`):** acionado automaticamente e sem exceção não tratada em:
  - Extensões não-Tier-1 (`.md`, `.json`, `.yaml`, `.yml`, `.log`, `.txt`, desconhecidas) → `fallback_reason: "non_ast_language"`.
  - Gramática `.wasm` ausente ou ilegível → `fallback_reason: "wasm_grammar_missing"`.
  - Timeout de inicialização/parse (`timeoutMs` excedido) → `fallback_reason: "wasm_parse_timeout"`.
  - Falha do runtime WASM → `fallback_reason: "wasm_runtime_unavailable"`.
- **Busca lexical (`src/adapters/ctx/ripgrep-search.ts`):** tenta `rg --json --no-follow --fixed-strings --max-count ...` com `shell: false` e `timeoutMs` rígido (matando o subprocesso em timeout); ao receber `ENOENT`, erro operacional ou timeout, aciona fallback determinístico em Node puro sobre o mesmo `realpathSync(rootDir)`, ignorando `.git`/`node_modules`/symlinks/binários e ordenando via `compareCodeUnits(a.path, b.path) || a.line - b.line || compareCodeUnits(a.snippet, b.snippet)`.
- **Isolamento AST (`L0–L3`):** instâncias `Tree`/`SyntaxNode` e tabelas de símbolos são efêmeras dentro do adapter `ctx_treesitter` e descartadas antes do retorno. Apenas o recorte textual exato limitado a `maxTokens` (`untrusted_data: true`, `ast_excluded_from_context: true`) + proveniência `aether.ChunkDescriptor/v1` atravessam a fronteira do adapter. `enforceLayerTrust` continua bloqueando qualquer item `untrusted_data: true` de entrar em `L0`.

### 3. Frescor Git Puro + Extensão Retrocompatível de `src/domain/reconciliation.ts`

- `src/adapters/ctx/git-freshness.ts` resolve `git rev-parse HEAD` e `git status --porcelain -- <relPath>` com `shell: false` e timeout rígido, emitindo `git:<sha>`, `git:<sha>+dirty:<sha12>` ou `fs:<sha12>` (fora de Git).
- `src/domain/reconciliation.ts` permanece **100% puro** (zero `fs`/`child_process`), aceitando `compareRevisions?` opcional em `ReconcileContextItemsInput` e expondo `createCtxGitRevisionComparator(ancestry)` que compara commits via ancestralidade injetada, tratando `clean → dirty` no mesmo `HEAD` como mais novo e remoção de arquivo/símbolo como `validity: 'revoked'` → `invalidate_revoked` + invalidação transitiva de dependentes.

### 4. Servidor MCP Read-Only *Opt-In* Zero-Dependências sobre `stdio` (`A-303`)

- Implementar `src/adapters/mcp/mcp-readonly-server.ts` em TypeScript puro (~220 linhas, `0` dependências externas extras) sobre `stdin`/`stdout` delimitados por `\n` com teto de frame `1 MiB` (`1_048_576` bytes).
- Acionado exclusivamente por `aether mcp serve --read-only` (omitir `--read-only` falha imediatamente com exit `2`); encerra limpo (`exit 0`) em EOF de `stdin`, zero sockets TCP/HTTP/IPC, zero daemon.
- Publica exatamente **2 ferramentas** (`ctx_read` e `output_restore`) com `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`, vinculando `(rootDir, dbPath, blobDir, workspace_id, project_id, role, maxTokensCap, timeoutMsCap)` imutavelmente no startup.
- Redige toda mensagem de erro via `redactMessage`/`redactValue`; reporta ferramenta desconhecida com erro JSON-RPC `-32602` e falhas de execução da ferramenta dentro de `CallToolResult` com `isError: true` (conforme especificação MCP `2025-06-18`).
- O controlador TCP/AIMD (`admitContext`, `maintainWindow`, `runMicroFold`) **jamais** importa nem chama o servidor MCP.

---

## Alternativas Rejeitadas

1. **Bindings nativos (`tree-sitter` + `tree-sitter-typescript`/`python`/`rust`/`@derekstride/tree-sitter-sql`):** rejeitados por dependerem de `node-gyp-build` / `node-addon-api`, quebrando instalação sem toolchain C++ no Windows 11.
2. **`tree-sitter-wasm@2.0.5` em `dependencies` de runtime:** rejeitado por puxar `134 MB` unpacked com 70+ linguagens irrelevantes para todos os usuários; mantê-lo em `devDependencies` e copiar apenas os 6 `.wasm` Tier-1 reduz o impacto empacotado a `1.43 MB` gzipped.
3. **`tree-sitter-wasms@0.1.13` / `@unit-mesh/treesitter-artifacts@1.7.7` / `@repomix/tree-sitter-wasms@0.1.19`:** rejeitados após probe empírico confirmar incompatibilidade de ABI/dynamic-linking em `web-tree-sitter@0.27.3` ou ausência de `tree-sitter-sql.wasm` funcional.
4. **`@modelcontextprotocol/sdk@1.32.3` em `dependencies`:** rejeitado por adicionar 17 dependências de runtime (`express`, `hono`, `jose`, `zod`, etc.) para um protocolo `stdio` JSON-RPC 2.0 estritamente read-only de 5 métodos e 2 ferramentas.
5. **Embutir binário nativo `rg` no tarball npm:** rejeitado por inflar o pacote por plataforma/arquitetura; usar `rg` no `PATH` com fallback determinístico em Node puro garante portabilidade total e comportamento idêntico quando `rg` estiver ausente (inclusive no host Windows atual onde `rg` não está instalado).

---

## Consequências

- **Benefícios:** zero `node-gyp`, suporte AST ABI-15 real e verificado nos 4 idiomas Tier-1 (incluindo SQL completo), tarball compacto (`+1.43 MB` gzipped), cold start `< 500ms` preservado por *lazy-loading*, `0` novas dependências transitivas para MCP, e paridade determinística `rg` ↔ Node puro.
- **Trade-offs aceitos:** a gramática SQL (`tree-sitter-sql.wasm`) representa `948 KB` gzipped (`12.75 MB` raw) dos `1.43 MB` gzipped totais por cobrir SQL ANSI/PostgreSQL completo; o servidor MCP enxuto suporta exclusivamente o subconjunto read-only especificado (extensões futuras como recursos/prompts ou transportes exigirão ADR próprio).
- **Ações decorrentes:** executar Chunks 1 e 2 de [DESIGN_R3_CTX_DATA_PLANE.md](../.agents/sdd/features/DESIGN_R3_CTX_DATA_PLANE.md), verificando `AT-301..AT-316` e `npm run verify:pack`.
