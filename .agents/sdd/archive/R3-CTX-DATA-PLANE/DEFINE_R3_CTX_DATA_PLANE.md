# DEFINE: R3 CTX Data Plane (`R3-CTX-DATA-PLANE`)

> Entregar o Plano de Dados `CTX` (`AE-03`, `100% D3`) da CLI `@olimpo/aether` plugado diretamente ao port congelado `src/ports/code-provider.ts` e ao contrato `aether.ChunkDescriptor/v1`: adapter `ctx_treesitter` baseado em `web-tree-sitter` WASM *lazy-loaded* (zero `node-gyp`) para TS/JS, Python, SQL e Rust com fallback estrutural puro, busca lexical `ripgrep` com fallback determinístico em Node puro, resolução de handles `ctx://path#symbol` com frescor Git integrado a `src/domain/reconciliation.ts`, CLI pública `aether ctx read <uri> --json`, interface MCP read-only *opt-in* sobre `stdio` e fechamento integral do saldo residual de backlog (`BL-R2-*`, `BL-R4-*`, `BL-R41-01`).

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R3-CTX-DATA-PLANE` |
| **Date** | `2026-12-23` |
| **Author** | `define-agent` |
| **Baseline Commit / Tag** | `v0.4.1-r4.1` (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` `SHIPPED`) |
| **Origin Brainstorm** | [BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md](BRAINSTORM_R4_1_CORE_HARDENING_AND_R3_CTX.md) |
| **Target Track** | `R4.1` (`SHIPPED`) → **`R3-CTX-DATA-PLANE`** (Entrega 2 / Onda 2) → `R5-HARNESS-ADAPTERS` |
| **Requirement Scope** | `AE-03` + Backlog `BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01` (`18` itens) |
| **Status** | `✅ Shipped` |
| **Clarity Score** | `15/15` |

---

## Problem Statement

Após o fechamento de `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`v0.4.1-r4.1`), o Aether já possui núcleo determinístico endurecido (`reconciliation.ts`, `structural-chunker.ts`, `ChunkDescriptor/v1` e o port `CodeProvider` congelado), mas ainda não dispõe de um plano de dados `CTX` operacional capaz de extrair recortes estruturais de código (`ctx://path#symbol` e faixas de linha), buscar lexicalmente com contenção estrita ou validar frescor contra revisões Git reais sem poluir a janela ativa `L0–L3` com árvores AST completas. Além disso, agentes e operadores carecem de um comando público `aether ctx read <uri> --json`, de uma ponte MCP estritamente *read-only* e *opt-in* via `stdio` (sem daemon residente), e do fechamento dos `18` itens `LOW` residuais acumulados em `R2`, `R4` e `R4.1` (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14` e `BL-R41-01`), cuja manutenção em aberto atrasa a convergência para `R5-HARNESS-ADAPTERS`.

---

## Target Users

| User | Role | Pain Point |
|------|------|------------|
| **Operador / Engenheiro Olimpo** | Executa `aether` localmente em Windows 11 e Linux durante sessões de desenvolvimento assistido | Precisa ler símbolos exatos de repositórios TS/JS, Python, SQL e Rust com garantia de frescor Git e cold start `< 500ms`, sem compilar addons C++ (`node-gyp`) nem injetar arquivos inteiros ou ASTs na janela do modelo. |
| **Agente Orquestrador / Harness (`R5`)** | Consome `aether ctx read --json` e opcionalmente `aether mcp serve --read-only` via `stdio` | Precisa recuperar recortes limitados de código (`ctx://`) e artefatos offloaded (`output_restore`) com isolamento estrito de escopo `(workspace_id, project_id)`, redaction garantida e independência total do controlador TCP/AIMD. |
| **Desenvolvedor / Mantenedor do Aether** | Evolui a arquitetura hexagonal e mantém o pacote `@olimpo/aether` distribuível via npm | Necessita fechar os `18` itens técnicos/segurança residuais (`BL-R2-*`, `BL-R4-*`, `BL-R41-01`), incluindo `aether output gc`, pureza hexagonal em `benchmark.ts` e `src/ports/`, e paridade de validação UNC/symlink em 100% dos comandos. |
| **Auditor / Revisor Técnico (`CouncilCrew`)** | Verifica conformidade de contratos, segurança e determinismo `D3` no gate `/validate >= 90` | Precisa de provas diretas (`[direct/pass]`) de que índices AST não vazam para `L0–L3`, de que todos os casos negativos (timeout, `rg`/WASM ausente, `ctx://` quebrado, traversal/UNC/symlink, revisão Git obsoleta) são tratados deterministicamente e de que os `13` schemas existentes permanecem intactos. |

---

## Goals

| Priority | Goal |
|----------|------|
| **MUST** | **G1 — Adapter `ctx_treesitter` atrás de `CodeProvider` & `aether.ChunkDescriptor/v1`:** Implementar o adapter hexagonal `ctx_treesitter` usando `web-tree-sitter` (WASM *lazy-loaded*, zero `node-gyp` no Windows 11) para **TypeScript/JS, Python, SQL e Rust**, com fallback determinístico automático para `src/domain/structural-chunker.ts` em Markdown, JSON, YAML, logs, extensões desconhecidas, ausência de gramática WASM ou estouro de timeout. |
| **MUST** | **G2 — Busca Lexical `ripgrep` + Fallback Node Puro & Isolamento AST:** Implementar busca lexical via `rg` no `PATH` com timeout rígido, contenção estrita de caminhos (`..`, symlinks, junctions, UNC, zero `shell: true`) e fallback determinístico em Node puro quando `rg` estiver ausente ou expirar; provar que árvores/índices AST **nunca** entram em `L0–L3` (apenas o recorte exato limitado com proveniência `ChunkDescriptor/v1`, SHA-256 e `restore_uri`). |
| **MUST** | **G3 — Handles `ctx://path#symbol` & Frescor por Revisão Git integrado a `reconciliation.ts`:** Implementar parser puro e resolução determinística de `ctx://path`, `ctx://path#symbol` e `ctx://path#L<start>-L<end>` (`#L<line>`), verificando frescor contra `git rev-parse HEAD` + SHA-256 do working tree quando *dirty* ou fora de repositório Git, integrando diretamente com `src/domain/reconciliation.ts` (modificação → `reconcile_newer_revision` + dependentes; remoção/símbolo ausente → invalidação/erro explícito; nunca admissão silenciosa de conteúdo obsoleto). |
| **MUST** | **G4 — CLI Pública `aether ctx read <uri> --json` & Contrato Aditivo `aether.CtxReadResult/v1`:** Expor `aether ctx read <uri>` com `--root`, `--timeout-ms`, `--max-tokens`, `--expected-git-rev`, `--workspace`, `--project`, `--role` e `--json`, mantendo cold start `< 500ms` (zero carregamento de WASM fora de parsing AST), `stderr === ''` em exit `0`, exit codes canônicos `0/2/3/6`, registro de `aether.CtxReadResult/v1` (Draft `2020-12`) e validação completa em instalação limpa (`npm pack` / `scripts/verify-pack.mjs`). |
| **MUST** | **G5 — Interface MCP Read-Only *Opt-In* (`aether mcp serve --read-only` via `stdio`):** Expor subcomando CLI explícito *opt-in* sobre JSON-RPC 2.0 `stdio` (nunca daemon residente, zero rede, zero ferramentas de escrita), publicando estritamente `ctx_read` e `output_restore` com isolamento de escopo fixado no startup, contenção de root e redaction; garantir que o controlador TCP/AIMD nunca dependa de chamadas voluntárias da LLM ao MCP. |
| **MUST** | **G6 — Fechamento Integral do Saldo Residual de Backlog (`18/18` itens `BL-R2-*`, `BL-R4-*`, `BL-R41-01`):** Fechar todos os `18` itens residuais elegíveis (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`), incluindo `aether output gc`, paridade UNC em `window.ts`/`contracts-validate.ts`, remoção de `node:fs`/`node:path` de `src/application/benchmark.ts`, pureza de `src/ports/`, redaction expandida e streaming em `seedSeenTelemetryEvents`. |
| **SHOULD** | **G7 — Governança de Contratos, Documentação & `ADR-009`:** Preservar intactos byte-a-byte os `9` schemas R0 `v1` e os `4` schemas R4.1 `v1` (`13/13`), registrar `aether.CtxReadResult/v1` como contrato aditivo #14 em `manifest.yaml`, registrar `ADR-009` no `/design` (validando `web-tree-sitter`/gramáticas WASM e protocolo MCP via Context7 MCP) e atualizar `RUNBOOK_R3_CTX_DATA_PLANE.md` e `README.md`. |

---

## Detailed Requirements

### 1. Adapter `ctx_treesitter` (`CodeProvider`) & `web-tree-sitter` WASM *Lazy-Loaded*

- **Conformidade estrita ao port congelado:** implementar `src/ports/code-provider.ts` (`providerId: 'ctx_treesitter'`, `resolveUri`, `searchLexical`, `listChunks`) sem quebrar assinaturas congeladas na `R4.1` (extensões opcionais/aditivas apenas se 100% retrocompatíveis).
- **Motor AST zero-`node-gyp`:** usar `web-tree-sitter` (WebAssembly puro) compatível com Node `>= 24.0.0` em Windows 11 e Linux, com **carregamento estritamente *lazy***:
  - Nenhum módulo de CLI (`--help`, `--version`, `doctor`, `describe`, `contracts`, `context admit`, `output`, `window`, `session`, `benchmark`) nem leituras puramente de faixa de linhas ou de extensões estruturais (`.md`, `.json`, `.yaml`, `.log`) podem carregar o runtime WASM na inicialização.
  - O módulo WASM do parser e cada gramática de linguagem são carregados sob demanda e cacheados em memória apenas durante a invocação ativa.
- **Cobertura de linguagens Tier-1 (AST WASM):**
  1. **TypeScript / JavaScript:** `.ts`, `.tsx`, `.mts`, `.cts`, `.js`, `.jsx`, `.mjs`, `.cjs` — extração de `function`, `class`, `method`, `interface`, `type` alias, `enum`, `const`/`let` arrow functions exportadas/nomeadas.
  2. **Python:** `.py` — extração de `function_definition` (`def`/`async def`), `class_definition` (`class`), métodos qualificados (`ClassName.method_name`).
  3. **SQL:** `.sql` — extração de `CREATE TABLE`/`VIEW`/`FUNCTION`/`PROCEDURE`/CTEs nomeadas (`WITH <name> AS (...)`) e declarações top-level delimitadas.
  4. **Rust:** `.rs` — extração de `fn`, `struct`, `enum`, `trait`, `impl` (incluindo `Type::method` ou `Type.method`), `mod`.
- **Fallback determinístico puro `D3` (`src/domain/structural-chunker.ts`):**
  - Acionado automaticamente para: **Markdown** (`.md`), **JSON** (`.json`), **YAML** (`.yaml`, `.yml`), **logs/texto** (`.log`, `.txt`), extensões não-Tier-1, **ausência do arquivo `.wasm` da gramática** ou **estouro de timeout** durante inicialização/parse WASM.
  - Deve retornar `extraction_mode: "structural_fallback"` e `fallback_reason` explícito (ex.: `"non_ast_language"`, `"wasm_grammar_missing"`, `"wasm_parse_timeout"`, `"wasm_runtime_unavailable"`), produzindo `ChunkDescriptor/v1` válido com `byte_start`, `byte_end`, `line_start`, `line_end`, `content_digest` (`sha256:...`), `source_revision` e `restore_uri`.
- **Invariante de isolamento de índices AST (`L0–L3`):**
  - Árvores sintáticas (`Tree`, `SyntaxNode`), tabelas de símbolos e índices intermediários residem **estritamente fora** de `L0–L3`, fora de `context_items` e fora de `ContextProjection/v1`.
  - Somente o recorte textual exato solicitado (`content`), limitado por `maxTokens` (`CalibratedLexicalTokenCounter` `ADR-003`), é emitido como item de contexto (`untrusted_data: true`) acompanhado de sua proveniência (`ChunkDescriptor/v1`).
  - Itens oriundos de `ctx://` são obrigatoriamente marcados como `untrusted_data: true` e **jamais** podem ser admitidos na camada `L0` (invariante `enforceLayerTrust` preservado).

---

### 2. Busca Lexical `ripgrep` (`rg`) + Fallback Determinístico em Node Puro

- **Execução segura de `rg`:**
  - Invocar `rg` presente no `PATH` via `child_process` **sem shell** (`shell: false`), sem interpolação de strings, passando `--json` (ou formato estruturado determinístico), `--no-follow` (não seguir symlinks), `--fixed-strings` ou query sanitizada com teto de comprimento, `--max-count` e escopo estrito limitado ao diretório `--root` canonizado.
  - Impor timeout rígido (`query.timeoutMs`, default `2000ms`, teto `60_000ms`): ao expirar, encerrar o processo filho (`kill`) sem deixar processos órfãos.
- **Contenção estrita de caminhos (Defense in Depth):**
  - Validar `--root` e todos os caminhos retornados via `assertNotUncPath`, rejeição de `..`, verificação `lstatSync` (proibindo symlinks e junctions NTFS) e `realpathSync` garantindo que todo arquivo lido/retornado permaneça estritamente contido no `realpathSync(rootDir)`.
  - Nunca seguir symlinks de arquivos nem de diretórios ancestrais; rejeitar `pathGlob` contendo `..`, caminhos absolutos ou prefixo UNC (`\\`).
- **Fallback determinístico em Node puro:**
  - Quando `rg` não existir no `PATH` (`ENOENT`), falhar operacionalmente ou exceder o timeout, acionar fallback puro em Node.js (varredura iterativa controlada com respeito ao mesmo orçamento de tempo, ignorando `.git`/`node_modules`/symlinks/binários/arquivos acima do teto de bytes, aplicando a mesma contenção de root).
  - Tanto `rg` quanto o fallback Node DEVEM retornar `LexicalSearchHit[]` com o mesmo contrato (`path` normalizado com `/`, `line` 1-indexed, `snippet` limitado, `source_revision`), ordenados deterministicamente via `compareCodeUnits(a.path, b.path) || a.line - b.line || compareCodeUnits(a.snippet, b.snippet)` (zero `localeCompare`) e truncados em `maxHits`.

---

### 3. Handles `ctx://path#symbol` & Frescor por Revisão Git integrado a `reconciliation.ts`

- **Gramática canônica `ctx://` (parser puro em `src/domain/ctx-uri.ts`):**
  - Formatos válidos aceitos:
    1. `ctx://<rel-path>` — leitura estrutural limitada do arquivo inteiro (ou primeiros chunks dentro de `maxTokens`).
    2. `ctx://<rel-path>#<symbol>` — extração exata do símbolo nomeado (suporta qualificação `Parent.member` ou `Parent::member` para métodos/impls).
    3. `ctx://<rel-path>#L<start>-L<end>` e `ctx://<rel-path>#L<line>` — recorte exato de linhas 1-indexed inclusivas (`1 <= line_start <= line_end`).
  - Rejeições obrigatórias com **exit code `2` (`INVALID_SCHEMA_OR_ARGS`)** antes de qualquer I/O ou carregamento WASM:
    - Esquema diferente de `ctx://`, caminho vazio, null bytes (`\0`), query strings (`?`) ou credenciais (`@`), caminhos absolutos (`/etc/passwd`, `C:\...`), prefixos UNC (`\\server\share`), backslashes ou segmentos `..`/`.` escapando da raiz, fragmentos vazios (`ctx://a.ts#`) ou intervalos de linha inválidos (`#L0`, `#L20-L10`, `#Labc`).
- **Verificação de frescor por revisão Git:**
  - Quando `--root` pertence a um repositório Git válido:
    - Resolver `HEAD` via `git rev-parse HEAD` (execução com `shell: false` e timeout rígido).
    - Verificar estado do arquivo alvo no working tree (`git status --porcelain -- <relPath>` + SHA-256 dos bytes atuais do arquivo):
      - Arquivo limpo em relação ao `HEAD`: `source_revision = "git:<head_sha>"`, `git_dirty = false`.
      - Arquivo modificado ou untracked no working tree: `source_revision = "git:<head_sha>+dirty:<sha256_12>"`, `git_dirty = true`.
  - Quando `--root` está fora de repositório Git (ou `git` indisponível):
    - `source_revision = "fs:<sha256_12>"`, `git_dirty = false` (determinístico sobre os bytes atuais do arquivo).
  - **Asserção explícita `--expected-git-rev <rev>`:**
    - Aceita SHA completo (`40` hex), prefixo SHA (`>= 7` hex), `git:<sha>` ou `source_revision` canônico exato.
    - Se a revisão atual não corresponder (ex.: commit mudou ou arquivo está *dirty* quando se esperava commit limpo `git:<sha>`), retornar **decisão de domínio bloqueada (`exit 3`, `BLOCKED_REQUIRED_CONTEXT`)** com JSON estruturado em `stdout` (`status: "blocked"`, `reason: "stale_git_revision"`, `expected_revision`, `actual_revision`, `uri`) e `stderr === ''` — **nunca** retornar conteúdo obsoleto como válido.
- **Integração direta com `src/domain/reconciliation.ts`:**
  - Estender `src/domain/reconciliation.ts` de forma pura (`D3`, zero `child_process`/`fs` em `src/domain/`) com suporte a um comparador opcional determinístico `compareRevisions` (padrão `compareSourceRevisions`) + utilitário puro de comparação de revisões Git/CTX a partir de metadados de ancestralidade/frescor resolvidos no adapter/application:
    - **Mesma revisão + mesmo digest:** `deduplicate`.
    - **Mesma revisão + digest divergente:** `block_or_reconcile_conflict` (`revision_conflict`).
    - **Arquivo modificado (novo commit descendente ou `clean → dirty` sobre o mesmo `HEAD`, ou `dirty_1 → dirty_2` com frescor verificado):** `reconcile_newer_revision` + invalidação transitiva de itens dependentes (`depends_on_refs`).
    - **Commit anterior (ancestral) submetido tardiamente:** `reject_obsolete` (`obsolete_revision`).
    - **Arquivo deletado ou símbolo removido no working tree/HEAD atual:** candidato marcado como `revoked` → `invalidate_revoked` (omissão `ctx_source_invalidated` / `revoked_contribution`), removendo o item obsoleto de `context_items` sob CAS — **nunca** admissão silenciosa de item morto.

---

### 4. Comando Público CLI `aether ctx read <uri> --json` & Contrato `aether.CtxReadResult/v1`

- **Assinatura CLI:**
  ```text
  aether ctx read <uri> [--root <dir>] [--timeout-ms <ms>] [--max-tokens <n>] [--expected-git-rev <rev>] [--workspace <id>] [--project <id>] [--role <role>] --json
  ```
- **Regras de flags e validação:**
  - `<uri>` obrigatório (posicional único, formato `ctx://...`).
  - `--root <dir>`: opcional, padrão `process.cwd()`; validado contra UNC e symlinks.
  - `--timeout-ms <ms>`: opcional, inteiro estrito `1..60000`, padrão `2000`.
  - `--max-tokens <n>`: opcional, inteiro estrito `>= 16` e `<= 200000`, padrão `4096`.
  - `--expected-git-rev <rev>`: opcional, string não vazia validada.
  - `--json`: saída JSON pura em `stdout` validada contra `aether.CtxReadResult/v1` com `stderr === ''` em exit `0`.
- **Tabela de Exit Codes Canônicos para `aether ctx read`:**
  - `0` (`OK`): recorte resolvido, fresco, contido em `--root` e limitado em `--max-tokens`; 1 objeto JSON `aether.CtxReadResult/v1` em `stdout`, `stderr === ''`.
  - `2` (`INVALID_SCHEMA_OR_ARGS`): sintaxe `ctx://` inválida, flags inválidas, tentativa de path traversal (`..`), UNC (`\\...`), caminho absoluto fora do root ou symlink/junction. `stdout === ''`, JSON de erro redatado em `stderr`.
  - `3` (`BLOCKED_REQUIRED_CONTEXT`): `--expected-git-rev` divergente (`stale_git_revision`), arquivo inexistente (`file_not_found`) ou símbolo inexistente/removido (`symbol_not_found`). JSON estruturado de decisão de domínio em `stdout`, `stderr === ''`.
  - `6` (`OPERATIONAL_FAILURE`): erro inesperado de I/O, limite de tamanho excedido que impede leitura segura ou falha interna irrecuperável. `stdout === ''`, JSON de erro redatado em `stderr`.
- **Contrato aditivo `contracts/aether.ctx-read-result.v1.schema.json` (Draft `2020-12`, `additionalProperties: false`):**
  - Registrado em `manifest.yaml` (elevando contratos registrados de `13` para `14`; todos os `9` R0 e `4` R4.1 permanecem intactos byte-a-byte).
  - Campos obrigatórios: `schema` (`const: "aether.CtxReadResult/v1"`), `status` (`const: "ok"`), `uri`, `path`, `symbol` (`string | null`), `language`, `extraction_mode` (`"treesitter_wasm" | "structural_fallback" | "line_range"`), `fallback_reason` (`string | null`), `source_revision`, `git_dirty` (`boolean`), `content_digest` (`^sha256:[0-9a-f]{64}$`), `line_start`, `line_end`, `byte_start`, `byte_end`, `estimated_tokens`, `truncated` (`boolean`), `untrusted_data` (`const: true`), `ast_excluded_from_context` (`const: true`), `chunk` (referência/objeto compatível com `aether.ChunkDescriptor/v1`), `content`.
- **Empacotamento & SLA:**
  - `scripts/verify-pack.mjs` atualizado para validar `14` contratos, presença das gramáticas WASM estritamente necessárias no tarball (zero `node-gyp`, zero `.node` binários nativos, zero `tests/fixtures/`, zero BPE em `dist/`), execução real de `aether ctx read` e `aether mcp serve --read-only` em instalação limpa isolada.
  - Cold start SLA `< 500ms` preservado no Windows 11 para todos os comandos interativos (incluindo `ctx read` em caminho estrutural/line-range e comandos existentes sem carregar WASM).

---

### 5. Interface MCP Read-Only *Opt-In* (`aether mcp serve --read-only`)

- **Assinatura CLI & Modo *Opt-In* Estrito:**
  ```text
  aether mcp serve --read-only [--root <dir>] [--db <path>] [--blob-dir <dir>] [--workspace <id>] [--project <id>] [--role <role>] [--timeout-ms <ms>] [--max-tokens <n>]
  ```
  - A flag `--read-only` é **obrigatória**; invocar `aether mcp serve` sem `--read-only` falha imediatamente com exit code `2` (`INVALID_SCHEMA_OR_ARGS`) sem iniciar o loop `stdio`.
  - **Zero daemon residente & zero rede:** opera estritamente como processo efêmero sobre `stdin`/`stdout` (JSON-RPC 2.0 line-delimited / MCP stdio transport), encerrando limpo (exit `0`) ao receber EOF em `stdin` ou sinal de encerramento. Nenhum socket TCP/HTTP/IPC é aberto.
- **Catálogo estritamente Read-Only (apenas 2 ferramentas):**
  1. **`ctx_read`:**
     - Argumentos: `uri` (obrigatório, `ctx://...`), `max_tokens` (opcional, cap pelo `--max-tokens` do servidor), `timeout_ms` (opcional, cap pelo `--timeout-ms` do servidor), `expected_git_rev` (opcional).
     - Executa exclusivamente via `CodeProvider` (`ctx_treesitter`) limitado ao `--root` configurado no startup (o chamador **não pode** sobrescrever `root`).
     - Anotações MCP: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.
  2. **`output_restore`:**
     - Argumentos: `artifact_uri` (opcional, `artifact://sha256/<64-hex>`) XOR `query` (opcional, busca lexical FTS5 sanitizada) + `session_id` (opcional) + `limit` (opcional, cap `<= 50`).
     - Executa exclusivamente via `src/application/output-restore.ts` (`restoreOutputByUri` / `searchArtifacts`) com `(workspace_id, project_id, role)` fixados no startup do comando (o chamador **não pode** escalar nem trocar de projeto/workspace!).
     - Anotações MCP: `readOnlyHint: true`, `destructiveHint: false`, `idempotentHint: true`, `openWorldHint: false`.
- **Segurança & Higiene de Protocolo:**
  - Métodos JSON-RPC suportados: `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`.
  - Qualquer ferramenta desconhecida ou tentativa de mutação retorna erro JSON-RPC padronizado sem tocar SQLite/blobs/FS.
  - Tamanho máximo de mensagem de entrada limitado (ex.: `1 MiB`) para proteção contra exaustão de memória.
  - Todas as mensagens de erro passam por `redactMessage`/`redactValue` antes de serem enviadas ao cliente; `stdout` emite **apenas** frames JSON-RPC válidos (zero `console.log` ou banners de texto).
- **Independência do Controlador TCP/AIMD:**
  - `admitContext`, `maintainWindow` e `runMicroFold` **nunca** invocam MCP e **nunca** dependem de colaboração voluntária do modelo/LLM para impor `effectiveL3Budget`, `micro_fold` ou `COMPACTION`.

---

### 6. Triagem Exaustiva & Fechamento do Saldo Residual de Backlog (`18` Itens)

Todos os **`18`** itens `LOW` residuais herdados de `R2`, `R4` e `R4.1` foram auditados contra o código atual e triados explicitamente abaixo:

| Backlog ID | Origem | Decisão | Ação Concreta / Justificativa |
| :--- | :---: | :---: | :--- |
| **`BL-R2-06`** | `R2` | **ENTRA R3** | Validar `realpathSync` de diretórios ancestrais em `FixtureCandidatesProvider` (`src/adapters/fixture-providers/fixture-providers.ts`) contra escape via symlink. |
| **`BL-R2-11`** | `R2` | **ENTRA R3** | Implementar comando `aether output gc [--dry-run] [--db <path>] [--blob-dir <dir>] [--max-temp-age-ms <ms>] --json` realizando *mark-and-sweep* de arquivos `.blob` órfãos (ausentes em `artifacts.blob_rel_path`) + `cleanupOrphanTemps()`, 100% determinístico e coberto por teste de não-remoção de blobs ativos. |
| **`BL-R2-12`** | `R2` | **ENTRA R3** | Adicionar opção programática `maxBytes` em `AtomicBlobStoreOptions` (`src/adapters/blob/atomic-blob-store.ts`), aplicando teto configurável além da camada CLI (`10 MiB` default). |
| **`BL-R2-13`** | `R2` | **ENTRA R3** | Extrair sanitizadores puros (`buildSafeFts5Query`, `validateExclusiveEngine`, `formatArtifactUri`/`parseArtifactUri`) para módulo puro de domínio/contrato e remover import de `ProcessError` de `src/ports/`. |
| **`BL-R2-14`** | `R2` | **ENTRA R3** | Instanciar `AtomicBlobStore` apenas no branch URI de `output restore` (não em `--query`) em `src/cli/commands/output.ts` e unificar `engine`/`engines` em `WindowMaintainCliOptions` (`src/cli/commands/window.ts`). |
| **`BL-R2-15`** | `R2` | **ENTRA R3** | Compartilhar `PY_PASSED_RE` e `HEADER_META_RE` via `src/adapters/output-filter/metadata-extractor.ts` eliminando duplicação entre `snip-adapter.ts` e `rtk-adapter.ts`. |
| **`BL-R4-03`** | `R4` | **ENTRA R3** | Tornar `getStats(): BlobStoreStats` obrigatório em `BlobStorePort` (`src/ports/blob-store.ts`) e atualizar implementações/mocks de teste, preservando `aether.BenchmarkReport/v1`. |
| **`BL-R4-04`** | `R4` | **ENTRA R3** | Injetar loader `loadBenchmarkFixtures` em `RunBenchmarkInput` (implementado na borda CLI/adapter) removendo completamente `node:fs` e `node:path` de `src/application/benchmark.ts`. |
| **`BL-R4-05`** | `R4` | **ENTRA R3** | Implementar escrita atômica (`temp + fsync + rename` mesmo volume + `assertSafeOutputPath`) em `benchmark --output` e adicionar lockfile cooperativo leve com retry/cleanup no fallback Windows `truncateSync` de `TelemetryNdjsonSink`. |
| **`BL-R4-06`** | `R4` | **ENTRA R3** | Migrar `window inspect\|maintain` em `src/application/window-control.ts` de `isScopeEqual` para `isExactScopeEqual` (incluindo `role`, alinhado a `checkpoint`/`restore`), expondo/validando `--role` na CLI `window.ts` com compatibilidade documentada. |
| **`BL-R4-07`** | `R4` | **ENTRA R3** | Consolidar helpers duplicados (`installFormats`, `readFile`/flags comuns) em `src/cli/shared.ts` / `src/contracts/` e remover o cast residual em `src/application/restore.ts`. |
| **`BL-R4-08`** | `R4` | **ENTRA R3** | Expandir `tests/negative/r4-mandatory-negatives.test.ts` com cenário explícito de mudança de revisão `5 → 6` e teste E2E via `runCli` comprovando redaction de segredos sintéticos em `stderr`. |
| **`BL-R4-09`** | `R4` | **ENTRA R3** | Estender `assertSafeOutputPath` (`src/cli/shared.ts`) e `TelemetryNdjsonSink` para percorrer diretórios ancestrais existentes antes de `mkdirSync(..., { recursive: true })`, rejeitando qualquer ancestral symlink/junction. |
| **`BL-R4-10`** | `R4` | **ENTRA R3** | Ampliar boundary regex em `redactMessage` (`src/contracts/exit-codes.ts`) para capturar chaves prefixadas (`client_secret=`, `db_password=`, `aws_secret_access_key=`, `service_api_key=`, etc.) sem falsos positivos destrutivos. |
| **`BL-R4-11`** | `R4` | **ENTRA R3** | Deduplicar execução redundante `verify:r4` + `verify` no job `verify-linux` (`.github/workflows/ci.yml`), uniformizar exit code de violação de escopo em `admit.ts` (lookup não-vazador exit `6`, alinhado a `BL-R2-09`) e documentar teto soft de `benchmark run` e política de retenção de `telemetry_events_seen` no Runbook. |
| **`BL-R4-13`** | `R4` | **ENTRA R3** | Propagar `{ written: boolean }` de `TelemetryNdjsonSink.emit()` (`TelemetryEmitResult`) para que `report.telemetry_events_emitted` conte exclusivamente eventos efetivamente gravados (descontando deduplicados em replay `--now T1`). |
| **`BL-R4-14`** | `R4` | **ENTRA R3** | Substituir `readFileSync` integral + 1 transação por linha em `seedSeenTelemetryEvents` por leitura streaming/em lote (`BEGIN IMMEDIATE` em batches) com teto configurável de bytes e registro de aviso estruturado para linhas NDJSON malformadas. |
| **`BL-R41-01`** | `R4.1` | **ENTRA R3** | Estender `assertNotUncPath` para os comandos legados `src/cli/commands/window.ts` (`--profile`) e `src/cli/commands/contracts-validate.ts` (`filePath`), atingindo `100%` de paridade anti-UNC na CLI. |

**Itens explicitamente mantidos para `R5-HARNESS-ADAPTERS` (fora de `R3`):**
- **`R5-DEFERRED-01` (extensão futura de `BL-R4-12`):** Evolução contratual `aether.MetricEvent/v2` (`lacuna_tokens: ObservableInt`, `cache_read`/`cache_write` reais de APIs de provider multi-modelo) — requer telemetria real de hosts/providers no `R5` (`available_b` em SQLite já foi fechado na `R4.1`).
- **`R5-DEFERRED-02` (`ADR-006` + `LifecycleBridge`):** Adapters reais de harness (**GitHub Copilot**, **Antigravity**, **Codex**, **Claude**; **OpenCode** diferido).

---

## Success Criteria

- [ ] **SC-01 (AST Multi-Linguagem Zero-`node-gyp`):** `ctx_treesitter` resolve símbolos via `web-tree-sitter` WASM *lazy-loaded* nos `4` idiomas Tier-1 (**TypeScript/JS, Python, SQL, Rust**) em `tests/fixtures/ctx-repo/`, com `0` dependências `node-gyp` ou binários `.node` nativos.
- [ ] **SC-02 (Fallback Determinístico):** `100%` das leituras em Markdown, JSON, YAML, logs e em cenários simulados de gramática WASM ausente ou timeout acionam `structural-chunker.ts` sem erro não tratado, retornando `ChunkDescriptor/v1` válido e `fallback_reason` explícito.
- [ ] **SC-03 (Busca Lexical `rg` + Fallback Node):** `searchLexical` retorna resultados idênticos e ordenados via `compareCodeUnits` tanto com `rg` disponível quanto com `rg` indisponível/timeout, respeitando `timeoutMs` e rejeitando `100%` das tentativas de escape (`..`, symlinks, UNC).
- [ ] **SC-04 (Isolamento AST fora de `L0–L3`):** `0` nós AST ou índices de símbolos presentes em `context_items` ou `ContextProjection/v1`; `100%` dos recortes `ctx://` marcados `untrusted_data: true` e bloqueados de entrar em `L0`.
- [ ] **SC-05 (Frescor Git + `reconciliation.ts`):** `100%` dos cenários de revisão Git (limpo, *dirty*, fora de Git, `--expected-git-rev` divergente, arquivo modificado → `reconcile_newer_revision`, arquivo/símbolo deletado → `invalidate_revoked`) validados sem nenhuma admissão silenciosa de conteúdo obsoleto.
- [ ] **SC-06 (CLI Pública & Cold Start SLA):** `aether ctx read <uri> --json` passa validação Ajv `2020-12` (`aether.CtxReadResult/v1`), emite `stderr === ''` em exit `0`, cumpre exit codes `0/2/3/6`, mantém cold start `< 500ms` no Windows 11 e `0` carregamento WASM nos comandos não-AST.
- [ ] **SC-07 (MCP Read-Only *Opt-In*):** `aether mcp serve --read-only` responde JSON-RPC 2.0 sobre `stdio` expondo exatamente `2` ferramentas read-only (`ctx_read`, `output_restore`), bloqueia execução sem `--read-only` (`exit 2`), impede cross-project leakage e encerra limpo no EOF de `stdin` (zero daemon, zero rede).
- [ ] **SC-08 (Backlog Closure):** `18/18` itens `BL-R2-06, 11..15`, `BL-R4-03..11, 13..14` e `BL-R41-01` implementados e comprovados por testes automatizados.
- [ ] **SC-09 (Contratos, Arquitetura & Pack Gate):** `13/13` schemas existentes (`9` R0 + `4` R4.1) com `git diff` vazio (`0` alterações); `14` schemas registrados (`+aether.CtxReadResult/v1`); `0` imports `../adapters/` ou `node:sqlite` em `src/application/` e `src/domain/`; Gate V9 `PASS`; `0` ocorrências de `stmt.close()`, `O_NOFOLLOW`, `localeCompare`; `cache_read`/`cache_write === "UNKNOWN"`; `npm run verify` e `npm run verify:pack` exit `0`.

---

## Acceptance Tests

| ID | Scenario | Given | When | Then |
|----|----------|-------|------|------|
| **AT-301** | AST `web-tree-sitter` nos 4 idiomas Tier-1 | Repositório fixture `tests/fixtures/ctx-repo/` contendo arquivos `.ts`, `.js`, `.py`, `.sql` e `.rs` com funções, classes, tabelas/CTEs e structs/impls | `CodeProvider.resolveUri` / `aether ctx read ctx://<file>#<symbol> --json` é executado para cada um dos 4 idiomas | Retorna exit `0`, `stderr === ''`, `extraction_mode: "treesitter_wasm"`, `content` contendo exatamente o símbolo solicitado, `line_start`/`line_end`/`byte_start`/`byte_end` exatos e `chunk` válido contra `aether.ChunkDescriptor/v1`. |
| **AT-302** | Fallback estrutural puro `D3` (MD/JSON/YAML/logs) | Arquivos `.md`, `.json`, `.yaml` e `.log` em `tests/fixtures/ctx-repo/` | `aether ctx read ctx://docs/guide.md --json` (e equivalentes JSON/YAML/log) é executado | Retorna exit `0`, `extraction_mode: "structural_fallback"`, `fallback_reason: "non_ast_language"`, sem carregar WASM (`wasm_loaded === false` em teste unitário) e com `ChunkDescriptor/v1` válido. |
| **AT-303** | Negativo: gramática WASM ausente ou timeout de parse | Adapter configurado com diretório de gramáticas ausente ou parser simulando latência `> timeoutMs` | `resolveUri("ctx://src/app.ts#compute", { timeoutMs: 50 })` é invocado | Não lança exceção não tratada nem trava; aciona fallback determinístico via `structural-chunker.ts` com `extraction_mode: "structural_fallback"` e `fallback_reason` explícito (`"wasm_grammar_missing"` ou `"wasm_parse_timeout"`). |
| **AT-304** | Busca lexical `ripgrep` (`rg`) com contenção e determinismo | Repositório fixture com múltiplos arquivos + symlink apontando para fora do `--root` | `CodeProvider.searchLexical({ query: "calculateTotal", maxHits: 10, timeoutMs: 2000 })` é executado com `rg` disponível no `PATH` | Retorna `LexicalSearchHit[]` ordenado deterministicamente (`compareCodeUnits`), contendo apenas arquivos reais dentro de `--root` (symlink ignorado/excluído) e com `source_revision` preenchido. |
| **AT-305** | Negativo: `rg` ausente ou timeout → fallback Node puro | Ambiente sem `rg` (binário inexistente/PATH isolado) ou `rg` excedendo `timeoutMs` | `CodeProvider.searchLexical` é invocado com a mesma query de `AT-304` | Aciona fallback determinístico em Node puro dentro do timeout, retornando exatamente o mesmo conjunto ordenado de `LexicalSearchHit[]` sem vazamento de symlinks ou processos órfãos. |
| **AT-306** | Invariante: índices AST estritamente fora de `L0–L3` + `L0` inviolável | Recorte `ctx://` resolvido via `CodeProvider` e submetido ao fluxo `admitContext`/`composeProjection` | Tenta-se admitir o recorte em `L3` (sucesso) e tenta-se admitir o mesmo recorte em `L0` (negativo) | Em `L3`, apenas o recorte textual limitado (`estimated_tokens <= maxTokens`, `untrusted_data: true`) entra em `context_items`/`ContextProjection/v1` (zero AST/nós/índices persistidos, `ast_excluded_from_context: true`); em `L0`, `enforceLayerTrust` bloqueia/omite o item `untrusted_data` preservando `L0` inviolável. |
| **AT-307** | Resolução das 3 formas de handle `ctx://` & `--max-tokens` | Arquivo TS de 120 linhas em `tests/fixtures/ctx-repo/` | Executam-se `ctx://file.ts`, `ctx://file.ts#targetFn`, `ctx://file.ts#L10-L40` (e `#L15`) com `--max-tokens 120` | Cada forma resolve exatamente o recorte esperado, respeita `estimated_tokens <= 120` (setando `truncated: true` quando truncado com proveniência exata de linhas/bytes e SHA-256 correspondente aos bytes retornados). |
| **AT-308** | Frescor Git (clean/dirty/non-Git) & integração `reconciliation.ts` | Mini-repositório Git temporário com commit `C1`, depois modificação *dirty*, depois commit `C2`, e depois remoção do arquivo/símbolo; mais diretório fora de Git | Executa-se leitura `ctx://` + `reconcileContextItems` entre turnos | Emite `git:<C1>`, `git:<C1>+dirty:<sha12>`, `git:<C2>` e `fs:<sha12>` corretamente; `C1 → C1+dirty` e `C1 → C2` produzem `reconcile_newer_revision` (invalidando dependentes transitivos); arquivo/símbolo removido produz `invalidate_revoked` e remove o item persistido no SQLite sob CAS (nunca stale silencioso). |
| **AT-309** | Negativo: `--expected-git-rev` divergente (revisão obsoleta) | Repositório Git no commit `C2` (ou working tree *dirty* sobre `C1`) | Executa-se `aether ctx read ctx://src/app.ts --expected-git-rev <C1> --json` | Retorna exit code **`3`** (`BLOCKED_REQUIRED_CONTEXT`), `stderr === ''` e JSON estruturado em `stdout` indicando `status: "blocked"`, `reason: "stale_git_revision"`, `expected_revision` e `actual_revision`, sem entregar conteúdo obsoleto como válido. |
| **AT-310** | Negativo: `ctx://` quebrado, flags inválidas, arquivo/símbolo ausente | Repositório válido | Invocam-se: (a) `ctx://`, `ctx://a.ts#L30-L10`, `--timeout-ms 0`, `--max-tokens 4`; (b) `ctx://does-not-exist.ts`, `ctx://src/app.ts#MissingSymbol` | Grupo (a) retorna exit **`2`** (`INVALID_SCHEMA_OR_ARGS`) com JSON redatado em `stderr` e `stdout === ''`; grupo (b) retorna exit **`3`** (`BLOCKED_REQUIRED_CONTEXT`) com decisão estruturada (`file_not_found` / `symbol_not_found`) em `stdout` e `stderr === ''`. |
| **AT-311** | Negativo Segurança: path traversal, UNC, symlink/junction & `BL-R41-01` | Repositório contendo symlink interno para fora de `--root` + paths maliciosos `../outside.ts`, `\\server\share\x.json`, `C:\Windows\win.ini` | Invocam-se `aether ctx read`, `aether window inspect --profile \\server\share\p.json` e `aether contracts validate \\server\share\a.json` | 100% rejeitados com exit **`2`** (`INVALID_SCHEMA_OR_ARGS`) antes de ler qualquer byte externo; zero vazamento de conteúdo externo. |
| **AT-312** | CLI pública `aether ctx read` — Schema `2020-12`, Cold Start & `stderr` | Build `dist/` compilado no Windows 11 / Node 24 | Executa-se `aether ctx read` (line-range, structural e AST) + smokes dos comandos existentes via `run-gate.mjs` | Saída valida em Ajv `2020-12` strict contra `aether.CtxReadResult/v1`, `stderr === ''` em exit `0`, cold starts interativos `< 500ms`, e comandos não-AST executam com zero carregamento de WASM. |
| **AT-313** | Empacotamento limpo `npm pack` (`scripts/verify-pack.mjs`) | Tarball gerado via `npm pack` instalado com `--omit=dev` em diretório temporário fora do repositório | `npm run verify:pack` executa todos os grupos CLI incluindo `ctx read` (TS/Python/SQL/Rust + MD/JSON) e `mcp serve --read-only` | Exit `0`, `contracts list` retorna `14` schemas, `0` arquivos de `tests/fixtures/`, `0` binários `.node`/`node-gyp`, `0` imports BPE em `dist/`, `stderr === ''`. |
| **AT-314** | MCP Read-Only *Opt-In* (`stdio` JSON-RPC 2.0) | Processo iniciado com `aether mcp serve --read-only --root <dir> --db <db> --blob-dir <blobs> --workspace ws-01 --project proj-a` | Cliente envia `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call(ctx_read)`, `tools/call(output_restore)` e fecha `stdin` | `tools/list` retorna exatamente `2` ferramentas (`ctx_read`, `output_restore`) com `readOnlyHint: true`; ambas retornam payloads válidos; processo encerra com exit `0` no EOF de `stdin`; omitir `--read-only` falha imediatamente com exit `2`. |
| **AT-315** | Negativo MCP: isolamento de escopo, escrita bloqueada e redaction | Servidor `mcp serve --read-only` vinculado a `(ws-01, proj-a)` com artifact pertencente a `(ws-01, proj-b)` e segredo sintético em path/erro | Cliente chama `output_restore` com URI de `proj-b`, `ctx_read` com `ctx://../escape.ts`, ferramenta inexistente/escrita `ctx_write`, e payload contendo `client_secret=supersecret123` | Cross-project bloqueado sem revelar conteúdo de `proj-b`; traversal bloqueado; ferramenta desconhecida retorna erro JSON-RPC sem side effects no DB/blobs/FS; qualquer segredo sintético na mensagem de erro é substituído por `[REDACTED]`. |
| **AT-316** | Invariante: Independência do Controlador AIMD & `UNKNOWN` | Sessão sob pressão `L3` executando `admitContext`, `maintainWindow` e `runBenchmark` sem nenhum processo MCP ativo | Executa-se o pipeline completo de admissão, `micro_fold` e benchmark | AIMD aplica `effectiveL3Budget`, `cwnd_l3`/`ssthresh_l3` e `COMPACTION` D3 sem qualquer dependência de MCP/LLM; `cache_read` e `cache_write` permanecem estritamente `"UNKNOWN"`. |
| **AT-317** | Fechamento Backlog R2 (`BL-R2-06, 11..15`) | Blob Store com 2 blobs referenciados em SQLite + 2 `.blob` órfãos + 1 `.tmp` órfão + `FixtureCandidatesProvider` com ancestral symlink | Executa-se `aether output gc --dry-run --json`, depois `aether output gc --json`, teste de `maxBytes` em `AtomicBlobStore`, e checagens de `src/ports/`/`output.ts`/`metadata-extractor.ts` | `--dry-run` lista órfãos sem deletar; `output gc` remove apenas os órfãos preservando 100% dos blobs ativos (restore SHA-256 OK); `maxBytes` rejeita payload acima do limite; `FixtureCandidatesProvider` bloqueia ancestral symlink; `src/ports/` tem zero `ProcessError` importado; `output restore --query` não instancia `AtomicBlobStore`. |
| **AT-318** | Fechamento Backlog R4 Segurança & Durabilidade (`BL-R4-05, 06, 08, 09, 10, 14`) | Ambiente com diretório ancestral symlink, NDJSON com linhas válidas + linha corrompida, segredos `client_secret=`/`db_password=` e sessão com `role: "reviewer"` vs `"builder"` | Executam-se testes dedicados de `benchmark --output`, `window inspect --role`, `r4-mandatory-negatives.test.ts`, `assertSafeOutputPath`, `redactMessage` e `seedSeenTelemetryEvents` | Escrita atômica em `--output`; `window inspect\|maintain` aplica `isExactScopeEqual`; `r4-mandatory-negatives` cobre `rev 5→6` e E2E `stderr` redaction; ancestral symlink rejeitado antes de `mkdirSync`; `client_secret=`/`db_password=` redatados; `seedSeenTelemetryEvents` usa streaming/batch com teto de bytes e emite aviso estruturado para linha malformada. |
| **AT-319** | Fechamento Backlog R4 Arquitetura & Observabilidade (`BL-R4-03, 04, 07, 11, 13`) | Codebase compilada + suíte de benchmark/telemetria executada 2× com mesmo `--now T1` | Inspecionam-se `BlobStorePort`, imports de `src/application/benchmark.ts`, `restore.ts`, `admit.ts`, `.github/workflows/ci.yml` e `report.telemetry_events_emitted` | `BlobStorePort.getStats()` obrigatório; `0` imports `node:fs`/`node:path` em `src/application/benchmark.ts`; helpers consolidados sem cast residual em `restore.ts`; `verify-linux` deduplicado; `admit.ts` cross-scope retorna exit `6` não-vazador; 2ª execução com `--now T1` reporta `telemetry_events_emitted: 0`. |
| **AT-320** | Gates Invariantes Globais (`R0/R4.1` frozen, Hexagonal, V9, Node 24) | Repositório após build R3 completo | Executam-se checagens estáticas + `npm run verify` + `npm run verify:pack` | `0/9` schemas R0 e `0/4` schemas R4.1 modificados; `0` imports `../adapters/` ou `node:sqlite` em `src/application/` e `src/domain/`; Gate V9 (`0` imports de `atlas`/`themis`/`metis`/`logos`); `0` `stmt.close()`, `O_NOFOLLOW`, `localeCompare`; `npm run verify` e `npm run verify:pack` exit `0`. |

---

## Out of Scope

Explicitly NOT included in `R3-CTX-DATA-PLANE`:

- **Adapters reais de hosts (`R5-HARNESS-ADAPTERS`):** integração com GitHub Copilot, Antigravity, Codex, Claude (`ADR-006`) e telemetria real de provider (`aether.MetricEvent/v2`).
- **Compilação nativa C++ (`node-gyp` / `tree-sitter` nativo) ou embutimento de binário `ripgrep` no tarball npm:** proibidos por portabilidade Windows 11/Linux e tamanho de distribuição.
- **Daemon residente, servidor HTTP/SSE MCP ou ferramentas MCP de escrita:** o MCP no R3 é exclusivamente *opt-in*, efêmero sobre `stdio` e estritamente read-only.
- **Embeddings, banco vetorial, `graph.db` compartilhado ou resumo semântico LLM (`D2`):** o núcleo permanece `100% D3` determinístico sem rede obrigatória.
- **Alteração *in-place* dos `13` schemas já congelados (`9` R0 + `4` R4.1):** qualquer evolução contratual é estritamente aditiva e versionada.
- **Linguagens AST além das `4` Tier-1 iniciais (TS/JS, Python, SQL, Rust):** outras linguagens operam deterministicamente via `structural-chunker.ts` nesta entrega.

---

## Constraints

| Type | Constraint | Impact |
|------|------------|--------|
| **Technical — Contratos Congelados** | Os `9` schemas R0 `v1` e os `4` schemas R4.1 `v1` em `contracts/` NÃO podem ser modificados. | `aether.CtxReadResult/v1` é adicionado em novo arquivo Draft `2020-12` (`additionalProperties: false`) e registrado em `manifest.yaml` (total `14`). |
| **Technical — Hexagonal & Gate V9** | Zero imports `../adapters/` ou `node:sqlite` em `src/application/` e `src/domain/`; zero imports de `atlas`, `themis`, `metis`, `logos`; remover `node:fs`/`node:path` de `src/application/benchmark.ts` (`BL-R4-04`). | `ctx_treesitter`, `git`, `ripgrep`, `mcp_readonly` e `loadBenchmarkFixtures` ficam estritamente em `src/adapters/` ou borda `src/cli/`, injetados via ports. |
| **Technical — Node 24 LTS & Windows 11** | Compatibilidade estrita com Node `v24.19.0` no Windows 11 NTFS e Linux: ZERO `stmt.close()`, ZERO `O_NOFOLLOW`, ZERO `localeCompare` (sempre `compareCodeUnits`), ZERO `node-gyp`, LF (`\n`) UTF-8 obrigatório. | `web-tree-sitter` WASM *lazy-loaded*; contenção via `assertNotUncPath` + `lstatSync` + `realpathSync`; `child_process` sempre com `shell: false`. |
| **Technical — Determinismo `D3` & SLA** | Zero chamadas obrigatórias de rede ou LLM; `cache_read`/`cache_write` permanecem `"UNKNOWN"`; cold start `< 500ms` para comandos interativos; `stderr === ''` em exit `0`. | Carregamento *lazy* de WASM e módulos CLI; timeouts rígidos em `web-tree-sitter`, `rg` e `git`. |
| **Security — Untrusted Data & Containment** | Todo conteúdo lido de repositório (`ctx://`) é `untrusted_data: true`, nunca entra em `L0` e obedece estritamente `--root`; MCP read-only trava escopo `(workspace_id, project_id, role)` no startup e aplica redaction. | Impede path traversal, symlink/junction escape, UNC SSRF/SMB e vazamento cross-project. |
| **Quality Gate** | `npm run verify` + `npm run verify:pack` + `/validate >= 90` nas 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) com `0` Critical/High/Medium. | Exige suítes unitárias, negativas, de integração e de empacotamento cobrindo `AT-301..AT-320`. |

---

## Technical Context

> Contexto essencial para a Fase 2 (`/design`) — impede arquivos fora do padrão hexagonal e garante validação prévia de pacotes WASM/MCP.

| Aspect | Value | Notes |
|--------|-------|-------|
| **Deployment Location** | `src/domain/` (`ctx-uri.ts`, `reconciliation.ts`, sanitizadores puros `BL-R2-13`), `src/ports/` (`code-provider.ts`, `blob-store.ts`, `telemetry-sink.ts`), `src/adapters/` (`ctx-treesitter/`, `mcp-readonly/`, `blob/`, `telemetry/`, `fixture-providers/`, `output-filter/`), `src/application/` (`ctx-read.ts`, `output-gc.ts`, `benchmark.ts`, `window-control.ts`, `admit.ts`, `restore.ts`), `src/cli/` (`commands/ctx.ts`, `commands/mcp.ts`, `commands/output.ts`, `commands/window.ts`, `commands/contracts-validate.ts`, `shared.ts`), `contracts/`, `tests/fixtures/ctx-repo/`, `scripts/verify-pack.mjs`, `design/ADR-009-*.md` | Alinhado 100% à estrutura hexagonal consolidada em `R0–R4.1`. |
| **KB Domains & External Docs** | **Context7 MCP** (`web-tree-sitter`, pacotes oficiais de gramáticas WASM `tree-sitter-typescript`/`tree-sitter-python`/`tree-sitter-rust`/SQL WASM, especificação oficial MCP JSON-RPC 2.0 `stdio` e Node 24 `child_process`) + `design/ADR-001..008` locais | Sem KB nativa TS/WASM no AgentSpec; validar versões reais, licenças e APIs exatas de `web-tree-sitter` e gramáticas WASM no `/design` antes de definir `package.json`. |
| **IaC Impact** | `Modify existing` (`.github/workflows/ci.yml` — deduplicar `verify-linux` `BL-R4-11` e manter matriz Linux/Windows com `verify` + `verify:pack`) | Zero infraestrutura cloud; CLI 100% local-first. |

---

## Data Contract

### Source Inventory

| Source | Type | Volume | Freshness | Owner |
|--------|------|--------|-----------|-------|
| Repositório local (`--root`) | Filesystem local + Git metadata (`HEAD` + working tree) | Arquivos de código/docs sob teto de bytes (ex.: `<= 2 MiB` por arquivo) | Tempo real no instante da leitura (`git:<sha>` / `+dirty:<sha12>` / `fs:<sha12>`) | Operador / Workspace |
| `tests/fixtures/ctx-repo/` | Fixture determinística multi-linguagem (TS, JS, Python, SQL, Rust, MD, JSON, YAML, log) | `< 100 KB` (apenas em testes, **nunca** empacotado em `npm pack`) | Versionado no Git | Aether |
| SQLite local (`artifacts`, `artifacts_fts`, `context_items`) + Blob Store SHA-256 | Persistência local WAL `STRICT` + `.blob` imutáveis | Sessão local | Consistência transacional CAS | Aether |

### Schema Contract — `aether.CtxReadResult/v1` (Aditivo, Draft `2020-12`, `additionalProperties: false`)

| Field | Type | Constraints | PII / Untrusted? |
|-------|------|-------------|------------------|
| `schema` | `string` | `const: "aether.CtxReadResult/v1"` | No |
| `status` | `string` | `const: "ok"` | No |
| `uri` | `string` | `minLength: 7`, `pattern: "^ctx://"` | No |
| `path` | `string` | Caminho relativo normalizado (`/`), sem `..` | No |
| `symbol` | `string \| null` | Símbolo resolvido ou `null` | No |
| `language` | `string` | Enum/slug (`typescript`, `javascript`, `python`, `sql`, `rust`, `markdown`, `json`, `yaml`, `log`, `text`) | No |
| `extraction_mode` | `string` | Enum: `"treesitter_wasm" \| "structural_fallback" \| "line_range"` | No |
| `fallback_reason` | `string \| null` | Motivo explícito quando `extraction_mode === "structural_fallback"`, senão `null` | No |
| `source_revision` | `string` | `git:<sha>`, `git:<sha>+dirty:<sha12>` ou `fs:<sha12>` | No |
| `git_dirty` | `boolean` | Indica divergência no working tree vs `HEAD` | No |
| `content_digest` | `string` | `^sha256:[0-9a-f]{64}$` sobre `content` UTF-8 | No |
| `line_start` / `line_end` | `integer` | `>= 1`, `line_start <= line_end` | No |
| `byte_start` / `byte_end` | `integer` | `>= 0`, `byte_start <= byte_end` | No |
| `estimated_tokens` | `integer` | `>= 0`, `<= max_tokens` | No |
| `truncated` | `boolean` | Indica se o recorte foi truncado pelo teto `--max-tokens` | No |
| `untrusted_data` | `boolean` | `const: true` (invariante de contenção de repositório) | Yes (untrusted) |
| `ast_excluded_from_context` | `boolean` | `const: true` (invariante de isolamento AST) | No |
| `chunk` | `object` | Conforme `aether.ChunkDescriptor/v1` | Yes (provenance) |
| `content` | `string` | Recorte textual exato limitado a `max_tokens` | Yes (untrusted) |

### Freshness & Lineage Requirements

- Toda leitura `ctx://` produz `source_revision` + `content_digest` (`sha256:...`) + `ChunkDescriptor/v1` (`byte_start`, `byte_end`, `line_start`, `line_end`, `restore_uri`).
- Qualquer divergência entre `--expected-git-rev` e o estado real do repositório falha com exit `3` (`stale_git_revision`); qualquer modificação ou remoção integrada ao `reconciliation.ts` dispara `reconcile_newer_revision` ou `invalidate_revoked` com propagação transitiva para dependentes.
- Zero bytes de `tests/fixtures/` entram no tarball npm; apenas os arquivos `.wasm` estritamente necessários para TS/JS, Python, SQL e Rust (e o runtime `web-tree-sitter`) são distribuídos ou resolvidos via `dependencies` verificadas no `/design`.

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
|----|------------|------------------|------------|
| **A-301** | `web-tree-sitter` e as gramáticas WASM oficiais/compatíveis para TS/JS, Python, SQL e Rust funcionam em Node `v24.19.0` no Windows 11 e Linux sem `node-gyp` e com tamanho de tarball aceitável. | Exigiria selecionar pacote WASM alternativo compatível (ex.: `tree-sitter-wasms` ou gramáticas oficiais pré-compiladas) ou ajustar estratégia de empacotamento em `ADR-009`. | [ ] *(Validar no `/design` via Context7 MCP + probe Node 24)* |
| **A-302** | A gramática WASM de SQL disponível no ecossistema `web-tree-sitter` possui compatibilidade de ABI com a versão escolhida de `web-tree-sitter`. | Se houver mismatch de ABI da gramática SQL em relação à versão de `web-tree-sitter`, será necessário fixar versões compatíveis ou documentar extração SQL determinística de fallback em `ADR-009`. | [ ] *(Validar no `/design` via probe real)* |
| **A-303** | Um transporte JSON-RPC 2.0 `stdio` enxuto (ou SDK oficial `@modelcontextprotocol/sdk` se leve e compatível com cold start `< 500ms`) atende integralmente aos `5` métodos MCP necessários (`initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`). | Escolher SDK pesado sem lazy-import poderia degradar cold start ou inflar tarball; decisão formal será registrada em `ADR-009`. | [ ] *(Validar no `/design` via Context7 MCP)* |
| **A-304** | A migração de `window inspect\|maintain` para `isExactScopeEqual` (`BL-R4-06`) é compatível com os testes e smokes existentes desde que `--role` mantenha o padrão `'builder'` de `buildScope`. | Testes legados que omitissem `--role` com sessão criada sob outro `role` precisariam passar `--role` explicitamente. | [x] *(Verificado em `src/cli/shared.ts`: `buildScope` já adota `role = 'builder'` como default)* |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
|---------|-------------|-------|
| **Problem** | `3/3` | Lacuna `AE-03` pós-`R4.1`, ausência de plano `CTX`/MCP read-only e os `18` itens residuais de backlog estão precisamente delimitados sobre `v0.4.1-r4.1`. |
| **Users** | `3/3` | 4 perfis concretos (Operador Olimpo, Agente/Harness R5, Mantenedor Aether, Auditor CouncilCrew) com dores específicas e verificáveis. |
| **Goals** | `3/3` | 7 metas priorizadas (`G1..G7`, `6 MUST` + `1 SHOULD`) mapeando 1:1 todos os requisitos funcionais, não-funcionais, de segurança e de backlog. |
| **Success** | `3/3` | 9 critérios quantificados (`SC-01..SC-09`) e 20 testes de aceite testáveis (`AT-301..AT-320`) cobrindo happy paths, 7 cenários negativos, segurança, cold start, `npm pack`, MCP e `18/18` itens de backlog. |
| **Scope** | `3/3` | Fronteiras explícitas entre `R3` e `R5`, tabela de triagem completa `18/18` (`BL-R2`, `BL-R4`, `BL-R41`), contrato aditivo `aether.CtxReadResult/v1` e preservação total dos `13` schemas existentes. |
| **Total** | **`15/15`** | **Aprovado para Fase 2 (`/design`)** |

---

## Open Questions

None — ready for Design. *(As 3 validações técnicas empíricas `A-301`, `A-302` e `A-303` — versão exata de `web-tree-sitter`, compatibilidade ABI das gramáticas WASM TS/JS/Python/SQL/Rust e escolha entre SDK MCP vs transporte JSON-RPC 2.0 `stdio` enxuto — são formalmente endereçadas via Context7 MCP + probes Node 24 na Fase 2 `/design` e registradas em `ADR-009`.)*

---

## Revision History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | `2026-12-23` | `define-agent` | Especificação completa Fase 1 (`/define`) para `R3-CTX-DATA-PLANE` (`AE-03`): `Clarity Score 15/15`, `AT-301..AT-320`, contrato aditivo `aether.CtxReadResult/v1`, MCP read-only *opt-in* `stdio` e triagem `18/18` do backlog residual (`BL-R2-06, 11..15`, `BL-R4-03..11, 13..14`, `BL-R41-01`). |

---

## Next Step

**Ready for:** `/design .agents/sdd/features/DEFINE_R3_CTX_DATA_PLANE.md` (incluindo validação via Context7 MCP + probes Node `v24.19.0` e registro de `design/ADR-009-*.md`).
