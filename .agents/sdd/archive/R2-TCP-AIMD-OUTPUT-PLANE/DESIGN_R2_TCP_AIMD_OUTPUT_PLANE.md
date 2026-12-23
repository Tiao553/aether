# DESIGN: Round 2 — TCP/AIMD Window Controller & Output Plane (`R2-TCP-AIMD-OUTPUT-PLANE`)

> Especificação arquitetural e técnica de implementação para o Round 2 do Aether CLI (`AE-02` e `AE-05`), 100% determinístico (`D3`), com Blob Store atômico `SHA-256`, índice SQLite `STRICT` + `FTS5`, port único `OutputFilter` (`Snip` XOR `RTK`), controlador `TCP/AIMD + Lacuna` com histerese, `COMPACTION` `D3` puro, comandos CLI lazy `aether output` e `aether window`, e fechamento integral dos `11` itens `LOW` do Round 1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`).

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R2-TCP-AIMD-OUTPUT-PLANE` (Onda 1 / MVP F1-A, 100% `D3`) |
| **Date** | `2026-12-23` |
| **Author** | `design-agent` |
| **Status** | `✅ Shipped` *(2026-12-23, `v0.3.0-r2`)* |
| **Source DEFINE** | [DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md](./DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md) (`15/15`) |
| **ADRs** | [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md), [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md) |
| **Runtime Validado** | Node.js `v24.19.0`, SQLite `3.53.3` (FTS5 nativo, zero `ExperimentalWarning`), Windows 11 / PowerShell 5.1 + POSIX |
| **Validação Externa** | Context7 MCP (`/websites/nodejs_latest-v24_x_api`, `/websites/sqlite_docs`, `/dubzzz/fast-check`) + probes locais read-only |

---

## 1. Probes Empíricos e Descobertas Críticas (Node `v24.19.0` — `2026-12-23`)

Executados em memória via `stdin` (zero arquivos temporários deixados no repo):

| Verificação | Resultado Real (`v24.19.0` / Windows 11) | Impacto no Design |
| :--- | :--- | :--- |
| `sqlite_version()` | `3.53.3` | FTS5 nativo e tabelas `STRICT` disponíveis sem flags extras |
| `typeof stmt.close` | `"undefined"` *(apesar de constar em docs mais recentes da linha 24.x no Context7)* | **PROIBIDO** chamar `stmt.close()`; encerrar exclusivamente via `db.close()` |
| `stmtProtoKeys` | `iterate`, `all`, `get`, `run`, `columns`, `setAllow*`, `setReadBigInts`, `setReturnArrays` | Confirma ausência de `close()` no prototype |
| `typeof fs.constants.O_NOFOLLOW` | `"undefined"` (Windows) | Proteção contra symlinks/junctions deve usar `lstatSync` + `realpathSync` em todas as plataformas (e aplicar `O_NOFOLLOW` condicionalmente apenas se `typeof === 'number'`) |
| `typeof fs.constants.O_EXCL` | `"number"` | Usar `O_WRONLY \| O_CREAT \| O_EXCL` na criação exclusiva de `.tmp` |
| DDL `artifacts` `STRICT` + `artifacts_fts` (`content='artifacts'`, `content_rowid='rowid'`) + triggers `ai`/`ad`/`au` | `ok: true`; `MATCH '"PermissionError"'` retornou `rank: -0.000001`; query cross-scope `proj-b` retornou `[]`; `integrity-check` `changes: 1`; `UPDATE` sincronizou índice automaticamente | DDL 100% comprovado no runtime alvo antes do `/build` |

---

## 2. Arquitetura Hexagonal e Fluxo de Dados

```text
                       ┌───────────────────────────────────────────────┐
                       │         CLI (src/cli/index.ts — lazy)         │
                       │  output filter|offload|restore  window ins|mt │
                       └───────────────────────┬───────────────────────┘
                                               │
            ┌──────────────────────────────────┴──────────────────────────────────┐
            ▼                                                                     ▼
┌────────────────────────────────────┐                              ┌───────────────────────────────────┐
│   Application (Output Plane)       │                              │   Application (Window Plane)      │
│  - output-offload.ts               │                              │  - window-control.ts              │
│  - output-restore.ts               │                              │  - micro-fold.ts                  │
│  - output-filter-service.ts        │                              │  - compose.ts (evoluído R2)       │
└──────┬───────────────┬─────────────┘                              └──────┬──────────────┬─────────────┘
       │               │                                                   │              │
       ▼               ▼                                                   ▼              ▼
┌──────────────┐ ┌──────────────────┐                              ┌─────────────┐ ┌────────────────────┐
│    Ports     │ │      Ports       │                              │   Domain    │ │       Ports        │
│ BlobStorePort│ │   OutputFilter   │                              │ (100% puro) │ │ CompactionStrategy │
│ SqliteStore  │ │  (Snip XOR RTK)  │                              │ lacuna-pol  │ │ SqliteStorePort    │
└──────┬───────┘ └────────┬─────────┘                              │ tcp-aimd    │ │ TokenCounter       │
       │                  │                                        │ state-mach  │ └─────────┬──────────┘
       ▼                  ▼                                        └─────────────┘           │
┌────────────────────────────────────┐                                                       ▼
│              Adapters              │                                             ┌────────────────────┐
│ - blob/atomic-blob-store.ts        │                                             │ sqlite/            │
│ - output-filter/snip-adapter.ts    │                                             │  - schema.ts       │
│ - output-filter/rtk-adapter.ts     │                                             │  - sqlite-store.ts │
│ - output-filter/registry.ts        │                                             │ (sessions intacto, │
│ - token-counter/calibrated-lexical │                                             │  +window_states,   │
│ - fixture-providers/ (BL-R1-07..10)│                                             │  +artifacts, +fts) │
└────────────────────────────────────┘                                             └────────────────────┘
```

### Invariantes Arquiteturais
- `src/domain/` permanece **100% puro** (zero `node:fs`, `node:sqlite`, `node:crypto` aleatório ou rede).
- `node:sqlite` permanece restrito **exclusivamente** a `src/adapters/sqlite/`.
- `node:fs` do Blob Store permanece restrito **exclusivamente** a `src/adapters/blob/`.
- Zero imports de CLIs irmãs do Olimpo (`atlas`, `themis`, `metis`, `logos`, `olympo-distribution`), zero `graph.db`, zero daemon, zero SDK/chamada LLM (`D2`), zero código `R3`/`R5`.
- Roteamento *lazy* (`await import(...)`) preservado em `src/cli/index.ts` para manter cold start **`< 500ms`** em todos os comandos.
- **Line endings:** todos os arquivos criados/editados com **LF** e newline final; nenhum arquivo `> 500 KB`.
- **Ambiente CLI:** scripts/comandos compatíveis com **Windows PowerShell 5.1** (sem `&&`/`||`).

---

## 3. Inline Decisions Summary (Referência aos ADRs)

| Decisão | ADR | Resumo |
| :--- | :--- | :--- |
| `OutputFilter` único (`Snip` XOR `RTK`) | [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md) | Estratégias `D3` puras em TS; proíbe rewrites concorrentes/encadeados (exit `2`); preserva `cwd`, `command`, `exit_code`, tracebacks/erros, paths e `artifact_uri` (`D3_TCP_MICRO_FOLD`). |
| Blob Store SHA-256 atômico NTFS/POSIX | [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md) | `artifact://sha256/<64-hex>`; sharding `objects/<hh>/<64-hex>.blob`; temp same-volume `tmp/`; `O_CREAT \| O_EXCL` + `fsyncSync` + `renameSync` com retry bounded `EPERM`/`EBUSY` (`5x`, `[15,30,60,120,240]ms`); limpeza segura de órfãos; verificação SHA-256 em toda leitura; guard `lstatSync` + `realpathSync`. |
| Índice SQLite `STRICT` + FTS5 | [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md) | Tabela `artifacts` `STRICT` (`UNIQUE (workspace_id, project_id, sha256, filter_engine)`) + `artifacts_fts` externo sincronizado por triggers `ai`/`ad`/`au` + sanitização `buildSafeFts5Query()` + zero `stmt.close()`. |
| `COMPACTION` `D3` puro + seam `D2` | [ADR-005](../../../design/ADR-005-d3-compaction-seam.md) | `COMPACTION` sinaliza `checkpoint_renew_required: true`, `compaction_mode: "D3"` sem invocar LLM; port `CompactionStrategy` isola eventual extensão `D2` pós-MVP sem vazamento no MVP. |
| Tabela `window_states` separada de `sessions` | Inline | Mantém `sessions` do R1 100% intacta (zero `ALTER TABLE`, zero risco de quebrar bancos R1 existentes ou `parseSessionRow`). |
| Contratos R0 congelados (`9` schemas) | Inline | Zero mutação nos 9 schemas de `contracts/` (garante `40/40` testes R0/R1 verdes e `contracts.loaded === 9` em `doctor`/`describe`). Payloads de `output`/`window` usam contratos aditivos tipados e validados com `schema` tags versionadas (ver Seção 5). |

---

## 4. DDL Completo (SQLite `3.53.3`, `WAL`, `STRICT`, `FTS5`)

Todas as instruções adicionadas a `src/adapters/sqlite/schema.ts` são **idempotentes** (`IF NOT EXISTS`) e preservam compatibilidade total com bancos R1:

```sql
-- BL-R1-06: índices únicos defensivos em context_items (compatíveis com PK (session_id, item_id) do R1)
CREATE UNIQUE INDEX IF NOT EXISTS ux_context_items_session_layer_pos
  ON context_items (session_id, layer, position);

CREATE UNIQUE INDEX IF NOT EXISTS ux_context_items_session_ref
  ON context_items (session_id, ref);

-- Estado dinâmico do controlador TCP/AIMD + Lacuna (isolado para não alterar tabela sessions R1)
CREATE TABLE IF NOT EXISTS window_states (
  session_id TEXT PRIMARY KEY,
  cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
  ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
  stable_turns_under_exit INTEGER NOT NULL CHECK (stable_turns_under_exit >= 0),
  last_used_tokens INTEGER NOT NULL CHECK (last_used_tokens >= 0),
  lacuna_ratio REAL NOT NULL CHECK (lacuna_ratio >= 0.05 AND lacuna_ratio <= 0.8),
  checkpoint_renew_required INTEGER NOT NULL CHECK (checkpoint_renew_required IN (0, 1)),
  compaction_mode TEXT NOT NULL CHECK (compaction_mode IN ('D3')),
  compaction_reason TEXT,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (session_id) REFERENCES sessions (session_id)
) STRICT;

-- Registro de artifacts imutáveis e linhagem de transformação (AE-05)
CREATE TABLE IF NOT EXISTS artifacts (
  artifact_id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  byte_size INTEGER NOT NULL CHECK (byte_size >= 0),
  raw_tokens INTEGER NOT NULL CHECK (raw_tokens >= 0),
  filtered_tokens INTEGER NOT NULL CHECK (filtered_tokens >= 0),
  filter_engine TEXT NOT NULL CHECK (filter_engine IN ('none', 'snip', 'rtk')),
  transform_lineage TEXT NOT NULL CHECK (transform_lineage IN ('RAW_OFFLOAD', 'D3_TCP_MICRO_FOLD')),
  cwd TEXT NOT NULL,
  command TEXT NOT NULL,
  exit_code INTEGER NOT NULL,
  restore_uri TEXT NOT NULL,
  blob_rel_path TEXT NOT NULL,
  paths_text TEXT NOT NULL,
  diagnostics_text TEXT NOT NULL,
  summary_text TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (workspace_id, project_id, sha256, filter_engine)
) STRICT;

CREATE INDEX IF NOT EXISTS idx_artifacts_scope_session
  ON artifacts (workspace_id, project_id, session_id);

CREATE INDEX IF NOT EXISTS idx_artifacts_restore_uri
  ON artifacts (workspace_id, project_id, restore_uri);

-- Índice FTS5 de conteúdo externo (zero duplicação de texto; busca sempre filtrada por escopo)
CREATE VIRTUAL TABLE IF NOT EXISTS artifacts_fts USING fts5(
  artifact_id UNINDEXED,
  workspace_id UNINDEXED,
  project_id UNINDEXED,
  session_id UNINDEXED,
  command,
  cwd,
  paths_text,
  diagnostics_text,
  summary_text,
  content = 'artifacts',
  content_rowid = 'rowid',
  tokenize = "unicode61 remove_diacritics 0 tokenchars '_./-'"
);

CREATE TRIGGER IF NOT EXISTS artifacts_ai AFTER INSERT ON artifacts BEGIN
  INSERT INTO artifacts_fts (
    rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    new.rowid, new.artifact_id, new.workspace_id, new.project_id, new.session_id,
    new.command, new.cwd, new.paths_text, new.diagnostics_text, new.summary_text
  );
END;

CREATE TRIGGER IF NOT EXISTS artifacts_ad AFTER DELETE ON artifacts BEGIN
  INSERT INTO artifacts_fts (
    artifacts_fts, rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    'delete', old.rowid, old.artifact_id, old.workspace_id, old.project_id, old.session_id,
    old.command, old.cwd, old.paths_text, old.diagnostics_text, old.summary_text
  );
END;

CREATE TRIGGER IF NOT EXISTS artifacts_au AFTER UPDATE ON artifacts BEGIN
  INSERT INTO artifacts_fts (
    artifacts_fts, rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    'delete', old.rowid, old.artifact_id, old.workspace_id, old.project_id, old.session_id,
    old.command, old.cwd, old.paths_text, old.diagnostics_text, old.summary_text
  );
  INSERT INTO artifacts_fts (
    rowid, artifact_id, workspace_id, project_id, session_id,
    command, cwd, paths_text, diagnostics_text, summary_text
  ) VALUES (
    new.rowid, new.artifact_id, new.workspace_id, new.project_id, new.session_id,
    new.command, new.cwd, new.paths_text, new.diagnostics_text, new.summary_text
  );
END;
```

### Notas de Migração e Segurança SQLite
- **Migração idempotente `BL-R1-06`:** antes de criar `ux_context_items_session_layer_pos` / `ux_context_items_session_ref`, se um banco R1 legado contiver duplicatas (improvável, pois `compose.ts` deduplica `ref` e incrementa `position`), o `ensureOpen()` deve falhar com erro operacional explícito e diagnóstico claro (nunca apagar dados silenciosamente). Em bancos novos e bancos R1 válidos, os índices são criados sem alteração de schema de colunas.
- **Sanitização FTS5 (`buildSafeFts5Query`):** divide a query por whitespace, remove `\0`, descarta tokens vazios, escapa `"` como `""`, envolve cada termo em `"..."` e une com ` AND `. Rejeita query vazia com exit `2`.
- **Busca determinística FTS5:** sempre usa `WHERE artifacts_fts MATCH $query AND a.workspace_id = $workspace_id AND a.project_id = $project_id` (e filtro opcional `AND a.session_id = $session_id`), com `ORDER BY rank ASC, a.artifact_id ASC`.
- **Nota de `UPDATE` em `context_items` para `micro_fold`:** o `commitWindowMaintain` em `SqliteStoreAdapter` executa dentro de `BEGIN IMMEDIATE ... COMMIT` com CAS `WHERE session_id = $session_id AND revision = $expected_revision`:
  - Atualiza `sessions.revision`, `sessions.window_state`, `sessions.prefix_digest`, `sessions.updated_at`.
  - Faz upsert em `window_states`.
  - Atualiza **apenas** linhas `L3` explicitamente dobradas (`mode = 'micro_folded_handle'`, `tokens`, `content_json`) ou remove linhas `L3` explicitamente omitidas (com registro em `omissions[]` na projeção); **nunca** emite `UPDATE`/`DELETE` para linhas `L0` ou `L1` (defesa em profundidade no SQL: `AND layer = 'L3'`).
  - Insere snapshot em `projections`.
- **Runtime `node:sqlite`:** **zero** chamadas a `stmt.close()`. Encerramento exclusivamente em `store.close()` -> `this.db.close()`.

---

## 5. Contratos e Compatibilidade Reversa (JSON Schema `2020-12`)

### 5.1. Contratos Congelados R0 (`contracts/` — Zero Mutação)
Todos os **9 schemas** em `contracts/` permanecem inalterados (`additionalProperties: false`, `contracts.loaded === 9`, `tests/conformance` 100% verde):
- `aether.ContextProjection/v1` já comporta integralmente o Round 2:
  - `window_state`: `"FLOW_NORMAL" | "MICRO_PRESSURE" | "COMPACTION" | "CRITICAL"` (agora dinâmico — `BL-R1-05`).
  - `admitted_items[].mode`: `"full"` (`L0` inviolável), `"micro_folded_handle"` (`L3` dobrado), `"summary_ref"`.
  - `omissions[].restore_uri`: `artifact://sha256/<64-hex>` para itens offloaded/dobrados/evictados.
  - `budget.cache_prefix_intact`: `true` em toda operação válida `FLOW_NORMAL`/`MICRO_PRESSURE`/`COMPACTION` D3.

### 5.2. Contratos Aditivos R2 dos Novos Comandos CLI (Draft `2020-12` — Referência Estrutural)

Para não quebrar as asserções `contracts.loaded === 9` existentes em `tests/unit/cli.test.ts` e `help.ts`, os payloads dos novos comandos `aether output` e `aether window` usam tags canônicas versionadas (`aether.*/v1`) validadas por helpers puros em TypeScript com contratos estruturais fechados (promoção formal para `contracts/` fica prevista apenas na reconciliação futura de `R05`):

| Comando | `schema` em `stdout` JSON | Campos Obrigatórios Principais |
| :--- | :--- | :--- |
| `aether output offload --json` | `aether.OutputOffloadResult/v1` | `schema`, `artifact_id`, `artifact_uri`, `sha256`, `byte_size`, `raw_tokens`, `filter_engine: "none"`, `transform_lineage: "RAW_OFFLOAD"`, `deduplicated`, `cwd`, `command`, `exit_code`, `scope`, `session_id`, `created_at` |
| `aether output filter --json` | `aether.OutputFilterResult/v1` | `schema`, `artifact_id`, `artifact_uri`, `sha256`, `byte_size`, `raw_tokens`, `filtered_tokens`, `tokens_saved`, `filter_engine: "snip" \| "rtk"`, `transform_lineage: "D3_TCP_MICRO_FOLD"`, `deduplicated`, `preserved: { cwd, command, exit_code, diagnostic_count, path_count }`, `filtered_output`, `scope`, `session_id`, `created_at` |
| `aether output restore --json` (por URI) | `aether.OutputRestoreResult/v1` | `schema`, `mode: "restore"`, `artifact_uri`, `sha256`, `verified: true`, `byte_size`, `cwd`, `command`, `exit_code`, `transform_lineage`, `content` |
| `aether output restore --json` (por `--query`) | `aether.OutputRestoreResult/v1` | `schema`, `mode: "search"`, `query`, `safe_fts_query`, `count`, `matches[]` (`artifact_id`, `artifact_uri`, `sha256`, `filter_engine`, `transform_lineage`, `cwd`, `command`, `exit_code`, `rank`, `summary_text`) |
| `aether window inspect --json` | `aether.WindowInspectReport/v1` | `schema`, `session_id`, `scope`, `revision`, `window_state`, `budget: { available_b, lacuna_target, soft_ceiling, exit_ceiling, compaction_prefix_limit, used_tokens, lacuna_free_tokens, l0_tokens, l1_tokens, l2_tokens, l3_tokens, l0_l1_ratio }`, `cwnd_l3`, `ssthresh_l3`, `stable_turns_under_exit`, `checkpoint_renew_required`, `compaction_mode: "D3"`, `compaction_reason`, `prefix_digest`, `cache_prefix_intact` |
| `aether window maintain --json` | `aether.WindowMaintainReport/v1` | `schema`, `status: "ok" \| "blocked" \| "conflict"`, `session_id`, `scope`, `revision`, `previous_window_state`, `window_state`, `action`, `checkpoint_renew_required`, `compaction_mode: "D3"`, `compaction_reason`, `budget`, `folded_items[]`, `omissions[]`, `prefix_digest`, `cache_prefix_intact`, `transform_lineage: "D3_TCP_MICRO_FOLD" \| null` |

---

## 6. Algoritmos Determinísticos Completos (`D3`, Zero I/O em `src/domain/`)

### 6.1. Política de Lacuna (`src/domain/lacuna-policy.ts`)

```ts
export interface LacunaThresholds {
  readonly available_b: number;
  readonly lacuna_target: number;
  readonly soft_ceiling: number;
  readonly exit_ceiling: number;
  readonly compaction_prefix_limit: number;
  readonly hysteresis_margin_tokens: number;
}

export const COMPACTION_PREFIX_RATIO = 0.85;
export const DEFAULT_HYSTERESIS_RATIO = 0.1;

export function computeLacunaThresholds(
  profile: ModelProfile,
  hysteresisRatio: number = DEFAULT_HYSTERESIS_RATIO,
): LacunaThresholds {
  const limits = computeBudgetLimits(profile); // reusa src/domain/token-budget.ts
  const rawMargin = Math.floor(limits.lacuna_target * hysteresisRatio);
  const margin = limits.soft_ceiling > 0 ? Math.max(1, Math.min(rawMargin, limits.soft_ceiling)) : 0;
  return {
    available_b: limits.available_b,
    lacuna_target: limits.lacuna_target,
    soft_ceiling: limits.soft_ceiling,
    exit_ceiling: Math.max(0, limits.soft_ceiling - margin),
    compaction_prefix_limit: Math.ceil(limits.available_b * COMPACTION_PREFIX_RATIO),
    hysteresis_margin_tokens: margin,
  };
}
```

**Verificação numérica com `tests/fixtures/sessions/session-pressure-01.json`:**
- `input_limit = 200000`, `output_reserve = 8192` → `available_b = 191808`
- `lacuna_ratio = 0.3` → `lacuna_target = 57542`, `soft_ceiling = 134266`
- `hysteresis_margin_tokens = floor(57542 * 0.1) = 5754` → `exit_ceiling = 128512`
- `compaction_prefix_limit = ceil(191808 * 0.85) = 163037`

### 6.2. Máquina de Estados com Histerese (`src/domain/state-machine.ts`)

| Prioridade | Condição de Entrada | Próximo Estado | `checkpoint_renew_required` | `compaction_reason` |
| :---: | :--- | :--- | :---: | :--- |
| `1` | `l0_tokens > available_b` | `CRITICAL` | `false` | `null` (exit `3`, `status: "blocked"`) |
| `2` | `l0_tokens + l1_tokens >= compaction_prefix_limit` | `COMPACTION` | `true` (`D3`) | `"l0_l1_prefix_saturated"` |
| `3` | `safe_boundary && l3_exhausted && used_tokens > soft_ceiling` | `COMPACTION` | `true` (`D3`) | `"l3_exhausted_at_safe_boundary"` |
| `4` | `used_tokens > soft_ceiling` | `MICRO_PRESSURE` | `false` | `null` |
| `5` | `prev === 'MICRO_PRESSURE' && used_tokens <= exit_ceiling && (prevStable + 1) >= min_stable_turns` | `FLOW_NORMAL` | `false` | `null` |
| `6` | `prev === 'MICRO_PRESSURE'` (banda morta `exit_ceiling < used_tokens <= soft_ceiling`, ou aguardando `min_stable_turns`) | `MICRO_PRESSURE` | `false` | `null` *(anti-oscilação!)* |
| `7` | `prev === 'COMPACTION' && l0_tokens + l1_tokens < compaction_prefix_limit && used_tokens <= exit_ceiling` | `FLOW_NORMAL` | `false` | `null` |
| `8` | Caso padrão (inclui `FLOW_NORMAL` na banda morta) | `FLOW_NORMAL` | `false` | `null` |

**Propriedade anti-oscilação:** qualquer oscilação arbitrária de `used_tokens` dentro de `(exit_ceiling, soft_ceiling]` mantém **estritamente** o estado anterior (`FLOW_NORMAL` permanece `FLOW_NORMAL`; `MICRO_PRESSURE` permanece `MICRO_PRESSURE`).
**Trace `session-pressure-01.json` (default `min_stable_turns = 1`):**
- Turno 1 (`1200`) → `FLOW_NORMAL`
- Turno 2 (`7600`) → `FLOW_NORMAL`
- Turno 3 (`35600`) → `FLOW_NORMAL`
- Turno 4 (`140600 > 134266`) → entra em `MICRO_PRESSURE` (neste turno `window_state = "MICRO_PRESSURE"` mesmo após o `micro_fold` reduzir `used_tokens` abaixo de `soft_ceiling`; a saída só ocorre em turno subsequente com `used_tokens <= exit_ceiling`)
- Turno 5 (`pre.model`, `tokens = 0`, `used_tokens <= 128512`) → transita de `MICRO_PRESSURE` → `FLOW_NORMAL` com `cache_prefix_intact: true`.

### 6.3. Controlador `tcp_window_step` (`src/domain/tcp-aimd-window.ts`)

```ts
export interface TcpWindowConfig {
  readonly beta: number; // default 0.5 (multiplicative decrease)
  readonly additive_increase_ratio: number; // default 0.05 of lacuna_target
  readonly hysteresis_ratio: number; // default 0.10 of lacuna_target
  readonly min_stable_turns: number; // default 1
}

export interface TcpWindowState {
  readonly window_state: WindowState;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly stable_turns_under_exit: number;
  readonly last_used_tokens: number;
}

export interface TcpWindowMetrics {
  readonly l0_tokens: number;
  readonly l1_tokens: number;
  readonly l2_tokens: number;
  readonly l3_tokens: number;
  readonly safe_boundary: boolean;
  readonly l3_exhausted: boolean;
}
```

Regras puras de atualização de `cwnd_l3` / `ssthresh_l3`:
1. Calcula `used_tokens = l0 + l1 + l2 + l3`, `max_l3 = Math.max(0, soft_ceiling - (l0 + l1 + l2))`.
2. Calcula `next_state` via `evaluateWindowState(...)` (Seção 6.2).
3. Se `CRITICAL` → `action = 'critical_blocked'`, `deficit_tokens = l0 - available_b`, `next_cwnd_l3 = 0`.
4. Se `COMPACTION` → `action = 'compaction_required'`, `next_cwnd_l3 = 0`, `ssthresh_l3 = Math.max(0, Math.floor(prev.cwnd_l3 * beta))`.
5. Se `used_tokens > soft_ceiling` (redução multiplicativa AIMD **exclusivamente em `L3`**):
   - `action = 'multiplicative_decrease'`
   - `deficit_tokens = used_tokens - soft_ceiling`
   - `target_l3 = Math.min(max_l3, Math.floor(Math.max(0, l3_tokens - deficit_tokens) * 1))`
   - `next_ssthresh = Math.max(0, Math.floor(Math.max(prev.cwnd_l3, l3_tokens) * beta))`
   - `next_cwnd_l3 = Math.min(max_l3, Math.min(next_ssthresh, target_l3))`
6. Se `next_state === 'FLOW_NORMAL'` e `used_tokens <= exit_ceiling` (crescimento aditivo suave):
   - `action = 'additive_increase'`
   - `step_ai = Math.max(128, Math.floor(lacuna_target * additive_increase_ratio))`
   - `next_cwnd_l3 = Math.min(max_l3, prev.cwnd_l3 + step_ai)`
7. Caso contrário (banda morta / hold):
   - `action = 'hold'`
   - `next_cwnd_l3 = Math.min(max_l3, prev.cwnd_l3)`

### 6.4. Pipeline `micro_fold` (`src/application/micro-fold.ts`)

1. Captura `previousPrefixItems = extractPrefixItems(items)` (`L0` + `L1`) e `previousPrefixDigest = computePrefixDigest(items)`.
2. Ordena apenas itens com `layer === 'L3'` de forma determinística: `(position ASC, compareCodeUnits(item_id) ASC)`.
3. Enquanto `used_tokens > thresholds.soft_ceiling`:
   - Seleciona o próximo item `L3` elegível:
     - **Passo A (`mode === 'full'`):** extrai payload bruto UTF-8 (ou JSON canônico) → `blobStore.put(raw)` → obtém `artifact_uri = "artifact://sha256/<64-hex>"` → aplica `outputFilter.filter({ engine, rawText, metadata })` (`snip` XOR `rtk`, default `'snip'`) → registra linha em `artifacts` (`D3_TCP_MICRO_FOLD`) → substitui o item `L3` por `mode: 'micro_folded_handle'` com handle compacto preservando `cwd`/`command`/`exit_code`/diagnósticos/paths/`restore_uri`, **se** `foldedTokens < item.tokens` → adiciona registro em `omissions[]`: `{ ref: item.ref, reason: 'micro_folded_l3', restore_uri: artifact_uri }`.
     - **Passo B (já em `micro_folded_handle` ou `foldedTokens >= item.tokens`):** garante offload no Blob Store (`artifact_uri`) → remove o item `L3` da janela ativa → adiciona registro em `omissions[]`: `{ ref: item.ref, reason: 'l3_evicted_to_blob', restore_uri: artifact_uri }`.
4. **Invariante inviolável verificado antes do retorno:**
   - `verifyPrefixStability(previousPrefixItems, nextItems) === true`
   - Todos os itens `L0` mantêm `mode === 'full'`
   - `l0_tokens + l1_tokens` inalterados byte-a-byte (`prefix_digest` idêntico).
5. Recalcula `tcp_window_step` final; se `l3` restante estiver esgotado e `used_tokens > soft_ceiling` em `safe_boundary === true`, sinaliza `COMPACTION` (`D3`, `checkpoint_renew_required: true`).

---

## 7. Roteamento CLI Lazy (`src/cli/index.ts`, Cold Start `< 500ms`)

Todos os comandos suportam `--json` (stdout puro JSON, `stderr` vazio em `0/3/4`, `stderr` JSON redigido em `2/5/6`), `-h/--help`, `--db <path>` (default `.aether/aether.db`) e `--blob-dir <path>` (default `.aether/blobs`):

| Comando | Flags Principais | Exit Codes |
| :--- | :--- | :--- |
| `aether output offload <file\|->` | `--workspace`, `--project`, `--role`, `--session`, `--cwd`, `--command`, `--exit-code`, `--db`, `--blob-dir`, `--json` | `0`, `2`, `6` |
| `aether output filter <file\|-\|artifact_uri>` | `--engine <snip\|rtk>` **XOR** `--snip` **XOR** `--rtk` (ambos ⇒ exit `2`), `--workspace`, `--project`, `--role`, `--session`, `--cwd`, `--command`, `--exit-code`, `--db`, `--blob-dir`, `--json` | `0`, `2`, `6` |
| `aether output restore [artifact_uri]` | `--query <fts_term>` (mutuamente exclusivo com URI posicional), `--workspace`, `--project`, `--role`, `--session`, `--db`, `--blob-dir`, `--json` | `0`, `2`, `6` |
| `aether window inspect` | `--session`, `--workspace`, `--project`, `--role`, `--profile <json-file>` (ou `--input-limit`/`--output-reserve`/`--lacuna-ratio`), `--db`, `--json` | `0`, `2`, `6` |
| `aether window maintain` | `--session`, `--workspace`, `--project`, `--role`, `--expected-revision <int>`, `--profile <json-file>`, `--engine <snip\|rtk>`, `--safe-boundary`, `--db`, `--blob-dir`, `--json` | `0`, `2`, `3`, `4`, `6` |

- **Exclusividade `--snip` / `--rtk` / `--engine`:** se `--snip` e `--rtk` forem passados juntos, ou `--engine` diferir da flag booleana, ou `--engine` não estiver em `{'snip', 'rtk'}`, lança `ProcessError(EXIT_CODES.INVALID_SCHEMA_OR_ARGS, ...)` (**exit `2`**) **antes** de abrir SQLite ou Blob Store.
- **Proteção contra path/symlink em `<file>` CLI:** usa `lstatSync` (rejeita symlink e diretório) + teto `MAX_OUTPUT_FILE_BYTES = 10 * 1024 * 1024` (10 MiB).

---

## 8. Mapeamento Exato do Backlog `LOW` do Round 1 (`11/11` Itens)

| ID | Ação Concreta no R2 | Arquivo(s) Alvo | Prova de Fechamento |
| :--- | :--- | :--- | :--- |
| **`BL-R1-01`** | Substituir `a.id.localeCompare(b.id)` por `compareCodeUnits(a.id, b.id)` (importado de `../domain/prefix-stability.js`) | `src/contracts/registry.ts` | Teste unitário UTF-16 + scan estático `localeCompare` = `0` em `src/` |
| **`BL-R1-03`** | Emitir reason `'required_ref_budget_overflow'` quando `evictedRequiredRefs` bloquear `required_ref` não-`L0` (preservando exit `3` e `ContextProjection/v1`) | `src/application/compose.ts` | Teste unitário validando reason distinto + exit `3` |
| **`BL-R1-04`** | Espelhar `untrusted_data: true` dentro de `content` em `FixtureCandidatesProvider` somente quando `content` for plain object (sem quebrar `prefix_digest` R1 quando `content` já tem o campo ou não é `L0/L1` do teste R1) | `src/adapters/fixture-providers/fixture-providers.ts` | Teste unitário/integração verificando `artifact.untrusted_data === true` e `content.untrusted_data === true` |
| **`BL-R1-05`** | Conectar `evaluateWindowState` / `computeLacunaThresholds` em `compose.ts` (emitindo `FLOW_NORMAL`/`MICRO_PRESSURE`/`COMPACTION`/`CRITICAL` dinamicamente) | `src/application/compose.ts`, `src/application/admit.ts` | Testes unitários, `fast-check` e integração R2 |
| **`BL-R1-06`** | Adicionar `ux_context_items_session_layer_pos` e `ux_context_items_session_ref` em `INIT_SCHEMA_SQL` (mantendo PK `(session_id, item_id)` intacta) | `src/adapters/sqlite/schema.ts` | Teste SQLite garantindo rejeição de duplicata de `ref` e `(layer, position)` e compatibilidade R1 |
| **`BL-R1-07`** | Extrair helper interno `runFixtureDiscovery(...)` compartilhado por `FixtureThemisProvider`, `FixtureMetisProvider` e `FixtureLogosProvider` | `src/adapters/fixture-providers/fixture-providers.ts` | Suíte R1 existente verde + redução de código duplicado |
| **`BL-R1-08`** | Adicionar asserção explícita de redaction (`expect(formatted.message).not.toContain('tok-leak-abc')`) no teste `SQLITE_IOERR` | `tests/integration/context-admit.test.ts` | Teste de integração passando com `formatProcessError` / `stderr` redigido |
| **`BL-R1-09`** | Adicionar teto agregado (`MAX_FIXTURE_FILES = 100`, `MAX_TOTAL_FIXTURE_BYTES = 20 * 1024 * 1024`) em `loadJsonFiles()` | `src/adapters/fixture-providers/fixture-providers.ts` | Teste negativo disparando exit `2` ao exceder contagem ou bytes agregados |
| **`BL-R1-10`** | Usar `lstatSync` + verificação de contenção `realpathSync` em `loadJsonFiles()` e `FixtureCandidatesProvider` (rejeitando symlinks/junctions) | `src/adapters/fixture-providers/fixture-providers.ts` | Teste negativo com symlink recusado |
| **`BL-R1-11`** | Substituir `execFileSync` por `spawnSync` em `runContextAdmitSmoke()` para validar explicitamente `result.status === 0` e `result.stderr === ''` | `scripts/run-gate.mjs` | Execução de `node scripts/run-gate.mjs verify` confirmando `status === 0` e `stderr === ''` |
| **`BL-R1-12`** | Documentar `eagerCompile: false` na tabela de configuração de runtime | `DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md` (abaixo) + `README.md` / `RUNBOOK_R2` | Inspeção documental no `/validate` |

### Configuração de Runtime Documentada (`BL-R1-12`)

| Opção | Valor Default | Descrição |
| :--- | :---: | :--- |
| `ContractValidator({ eagerCompile })` | `true` (`doctor --strict-compile` / testes); `false` em comandos CLI operacionais (`context admit`, etc.) | Evita compilar os 9 schemas Draft `2020-12` na partida de comandos efêmeros, mantendo cold start `< 500ms` no Windows 11 sem perder validação strict no schema efetivamente invocado. |
| `SqliteStoreAdapter({ lazy })` | `false` (`true` em comandos CLI) | Evita criar `.db`/diretórios quando validação/CAS/bloqueio `L0` encerra sem mutação. |
| `AtomicBlobStore({ maxRetries, retryDelaysMs })` | `5`, `[15, 30, 60, 120, 240]` | Retry curto bounded apenas para `EPERM`/`EBUSY` transitórios no NTFS. |
| `TcpWindowConfig` | `beta: 0.5`, `additive_increase_ratio: 0.05`, `hysteresis_ratio: 0.10`, `min_stable_turns: 1` | Parâmetros determinísticos `D3` do controlador `TCP/AIMD + Lacuna`. |

---

## 9. Manifesto Completo de Arquivos (4 Chunks Ordenados)

### Chunk 1 — Domínio Puro, Ports e Higiene `BL-R1-*`
| # | Arquivo | Ação | Propósito |
| :---: | :--- | :--- | :--- |
| 1 | `src/domain/lacuna-policy.ts` | Create | `computeLacunaThresholds`, `COMPACTION_PREFIX_RATIO = 0.85`, banda morta `exit_ceiling` |
| 2 | `src/domain/state-machine.ts` | Create | Máquina de estados com histerese (`FLOW_NORMAL`/`MICRO_PRESSURE`/`COMPACTION`/`CRITICAL`) |
| 3 | `src/domain/tcp-aimd-window.ts` | Create | `tcp_window_step` puro (AI/MD restrito a `L3`) |
| 4 | `src/ports/output-filter.ts` | Create | Port único `OutputFilter` + `OutputFilterEngine` (`'snip' \| 'rtk'`) + `validateExclusiveEngine` |
| 5 | `src/ports/blob-store.ts` | Create | Port `BlobStorePort`, regex/parser `artifact://sha256/<64-hex>` |
| 6 | `src/ports/compaction-strategy.ts` | Create | Seam `CompactionStrategy` (`ADR-005`: `'D3'` no MVP, `'D2'` apenas tipo futuro) |
| 7 | `src/contracts/registry.ts` | Modify | `BL-R1-01`: substituir `localeCompare` por `compareCodeUnits` |
| 8 | `src/adapters/fixture-providers/fixture-providers.ts` | Modify | `BL-R1-04`, `BL-R1-07`, `BL-R1-09`, `BL-R1-10` |

### Chunk 2 — Adapters (`BlobStore`, `OutputFilter`, `SQLite STRICT + FTS5`)
| # | Arquivo | Ação | Propósito |
| :---: | :--- | :--- | :--- |
| 9 | `src/adapters/blob/atomic-blob-store.ts` | Create | Escrita atômica same-volume `O_CREAT \| O_EXCL` + `fsyncSync` + `renameSync` (retry bounded `EPERM`/`EBUSY`), dedup, limpeza órfãos, check SHA-256 e `lstatSync`/`realpathSync` |
| 10 | `src/adapters/output-filter/metadata-extractor.ts` | Create | Extração determinística de `cwd`, `command`, `exit_code`, tracebacks/erros (`TS\d{4}`, `PermissionError`, `Traceback`, `FAILED`) e paths |
| 11 | `src/adapters/output-filter/snip-adapter.ts` | Create | Engine `Snip` `D3` puro (colapso de repetições + preservação integral de falhas) |
| 12 | `src/adapters/output-filter/rtk-adapter.ts` | Create | Engine `RTK` `D3` puro (strip ANSI + legenda lexical + agrupamento de erros/diffs) |
| 13 | `src/adapters/output-filter/registry.ts` | Create | Seleção exclusiva `Snip` XOR `RTK` (`exit 2` se ambos/inválido) |
| 14 | `src/adapters/sqlite/schema.ts` | Modify | `BL-R1-06` (`ux_context_items_*`), `window_states`, `artifacts`, `artifacts_fts` + triggers `ai`/`ad`/`au` |
| 15 | `src/ports/sqlite-store.ts` | Modify | Tipos `StoredWindowState`, `StoredArtifact`, `ArtifactSearchMatch`, `CommitWindowMaintainInput`, métodos em `SqliteStorePort` |
| 16 | `src/adapters/sqlite/sqlite-store.ts` | Modify | CRUD `window_states`, `artifacts`, busca `artifacts_fts` (`buildSafeFts5Query`, escopo estrito), `commitWindowMaintain` com CAS (zero `stmt.close()`) |

### Chunk 3 — Application Layer & CLI Lazy
| # | Arquivo | Ação | Propósito |
| :---: | :--- | :--- | :--- |
| 17 | `src/application/output-offload.ts` | Create | Offload bruto (`RAW_OFFLOAD`) e filtro (`D3_TCP_MICRO_FOLD`) + indexação SQLite/FTS5 |
| 18 | `src/application/output-restore.ts` | Create | Restore byte-a-byte verificado (`SHA-256`) + busca lexical FTS5 no escopo |
| 19 | `src/application/micro-fold.ts` | Create | Pipeline `micro_fold` exclusivo em `L3` preservando `L0+L1` e `restore_uri` |
| 20 | `src/application/window-control.ts` | Create | `DeterministicD3CompactionStrategy`, `inspectWindow`, `maintainWindow` (CAS) |
| 21 | `src/application/compose.ts` | Modify | `BL-R1-03` (`required_ref_budget_overflow`) + `BL-R1-05` (`window_state` dinâmico) |
| 22 | `src/cli/commands/output.ts` | Create | Handlers `output offload|filter|restore` com validação `lstatSync` e 10 MiB |
| 23 | `src/cli/commands/window.ts` | Create | Handlers `window inspect|maintain` |
| 24 | `src/cli/index.ts` | Modify | Roteamento *lazy* de `output` e `window` |
| 25 | `src/cli/commands/help.ts` | Modify | Tópicos `output`, `output offload|filter|restore`, `window`, `window inspect|maintain` |
| 26 | `src/contracts/registry.ts` | Modify | Campo opcional `active_r2` no tipo `AetherManifest` |
| 27 | `manifest.yaml` | Modify | Mover `output filter|offload|restore` e `window inspect|maintain` de `planned` → `active_r2` |

### Chunk 4 — Testes, Gate e Documentação
| # | Arquivo | Ação | Propósito |
| :---: | :--- | :--- | :--- |
| 28 | `scripts/run-gate.mjs` | Modify | `BL-R1-11`: `spawnSync` em `runContextAdmitSmoke()` validando `stderr === ''` + smokes `output`/`window` `< 500ms` |
| 29 | `tests/unit/tcp-window-domain.test.ts` | Create | `lacuna-policy`, `state-machine`, `tcp-aimd-window`, trace `session-pressure-01.json` (`AT-209..AT-211`), `BL-R1-01/03` |
| 30 | `tests/unit/blob-store.test.ts` | Create | Escrita atômica, dedup, retry bounded `EPERM`/`EBUSY`, falha após limite, limpeza órfãos, symlink/traversal, corrupção SHA-256 (`AT-203`, `AT-204`) |
| 31 | `tests/unit/output-filter.test.ts` | Create | Exclusividade `Snip` XOR `RTK` (`AT-202`), preservação `cwd`/`command`/`exit_code`/tracebacks/paths |
| 32 | `tests/unit/fts5-artifacts.test.ts` | Create | `artifacts` `STRICT`, `artifacts_fts` triggers, sanitização query, isolamento cross-scope (`AT-205`), `BL-R1-06` |
| 33 | `tests/property/tcp-window.property.test.ts` | Create | `fast-check` `>= 100` runs por propriedade (`AT-206`, `AT-207`, `AT-208`) |
| 34 | `tests/integration/output-window-cli.test.ts` | Create | Stress `25k+` tokens (`pytest-fail.log`, `tsc-fail.log`, `git-diff.log`) offload→filter→restore SHA-256 idêntico (`AT-201`), CLI exit codes/CAS/cold start (`AT-212`) |
| 35 | `tests/integration/context-admit.test.ts` | Modify | `BL-R1-08` (redaction explícita em `SQLITE_IOERR`) + `BL-R1-04/09/10` |
| 36 | `package.json` | Modify | Adicionar script `verify:r2` |
| 37 | `README.md` | Modify | Documentar comandos R2 e `eagerCompile: false` (`BL-R1-12`) |

---

## 10. Estratégia de Testes e Gates

| Tipo | Escopo / Propriedade | Cobertura de Aceite |
| :--- | :--- | :--- |
| **Unit** | `lacuna-policy`, `state-machine`, `tcp-aimd-window`, `OutputFilter` (`Snip` XOR `RTK`), `AtomicBlobStore` (com injeção de `rename` falhando `EPERM`/`EBUSY`), `artifacts_fts` triggers/query escaping, `BL-R1-01/03/04/06/09/10` | `AT-202`, `AT-203`, `AT-204`, `AT-205`, `AT-209`, `AT-210`, `AT-214` |
| **Property (`fast-check`, `numRuns >= 100`)** | (1) Convergência `used_tokens <= soft_ceiling` quando `L0+L1 < 85%` e `L3` suficiente; (2) Redução restrita a `L3` preservando `L0` (`mode: "full"`) e `prefix_digest` (`cache_prefix_intact === true`); (3) Histerese sem oscilação em sequências dentro de `(exit_ceiling, soft_ceiling]` | `AT-206`, `AT-207`, `AT-208` |
| **Integration & Stress `25k+`** | 3 fixtures em `tests/fixtures/outputs/` (`pytest-fail.log`, `tsc-fail.log`, `git-diff.log`) passando por `offload` → `filter` (`snip` e `rtk` separados) → `restore` com `SHA-256` idêntico byte-a-byte e preservação de `cwd`/`command`/`exit_code`/`PermissionError`/`TS2322`/paths; trace `session-pressure-01.json` Turnos `1→5`; CLI exit codes `0/2/3/4/5/6` | `AT-201`, `AT-211`, `AT-212` |
| **Negative & Security** | `Snip`+`RTK` simultâneos (exit `2`); corrupção de 1 byte no blob (exit `6`); busca FTS5 e restore cross-scope (zero vazamento); symlink/junction em blob e `loadJsonFiles`; query FTS5 com metacaracteres; redaction de segredo sintético em `SQLITE_IOERR` (`BL-R1-08`); `L0 > available_b` (exit `3`); CAS conflitante em `window maintain` (exit `4`) | `AT-202`, `AT-204`, `AT-205`, `AT-210`, `AT-212`, `AT-214` |
| **Cold Start & Gate V9** | `doctor`, `describe`, `context admit`, `output offload/filter/restore`, `window inspect/maintain` `< 500ms` via `spawnSync` (`stderr === ''`); `0` `stmt.close()`, `0` `localeCompare()` em `src/`, `0` imports de `node:sqlite` fora de `src/adapters/sqlite/`, `0` imports de CLIs irmãs do Olimpo, `0` `ExperimentalWarning`, `40/40` testes R0/R1 preservados | `AT-212`, `AT-213`, `AT-214` |

### Comandos de Verificação (Windows PowerShell 5.1 — sem `&&`/`||`)
```powershell
npm run typecheck; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run build; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm run test; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
node scripts/run-gate.mjs verify
```

---

## 11. Checklist de Qualidade da Fase 2 (`/design`)

- [x] Arquitetura hexagonal clara sem dependências circulares nem vazamento de adapters
- [x] Probes empíricos executados em Node `v24.19.0` (SQLite `3.53.3`, `stmt.close` ausente, `O_NOFOLLOW` ausente no Windows, DDL `STRICT` + FTS5 + triggers validado)
- [x] Context7 MCP consultado para `node:fs`, `node:sqlite`, SQLite FTS5 e `fast-check`
- [x] `ADR-004` e `ADR-005` publicados em `design/` com status `Accepted`
- [x] DDL completo (`artifacts`, `artifacts_fts`, `window_states`, índices `BL-R1-06`) sem mutar `sessions` R1
- [x] Zero mutação nos 9 schemas congelados R0 em `contracts/`
- [x] Algoritmos determinísticos completos (`lacuna-policy`, `state-machine`, `tcp-aimd-window`, `micro-fold`) verificados contra `session-pressure-01.json`
- [x] Todos os `11` itens `LOW` do R1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`) mapeados com arquivo e prova
- [x] Manifesto completo de 37 entradas em 4 chunks ordenados + estratégia de testes completa
- [x] Próximo passo: `/build .agents/sdd/features/DESIGN_R2_TCP_AIMD_OUTPUT_PLANE.md`
