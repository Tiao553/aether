# DESIGN: R4.1 Core Hardening & Adaptive Context (`R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT`)

> Technical design for implementing `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (`GAP-01..06`, Seções 8–10, `BL-R4-01/02/12/15`), preserving all `9` frozen R0 `v1` schemas, strict hexagonal isolation, `100% D3` determinism, and Node 24 LTS + Windows 11 compatibility.

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` |
| **Date** | `2026-12-23` |
| **Author** | `design-agent` |
| **DEFINE** | [DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md](./DEFINE_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md) |
| **ADRs** | [ADR-003](../../../design/ADR-003-deterministic-token-counter.md) (revisão pendente Chunk 2) · [ADR-007](../../../design/ADR-007-reconciliation-invalidation-and-materialized-stability.md) · [ADR-008](../../../design/ADR-008-proportional-budget-relevance-and-large-artifacts.md) |
| **Supporting Docs** | [CAPABILITY_MATRIX_HOSTS.md](../../../design/CAPABILITY_MATRIX_HOSTS.md) · [SCIENTIFIC_REFERENCES_ASSESSMENT.md](../../../design/SCIENTIFIC_REFERENCES_ASSESSMENT.md) |
| **Baseline** | `032a113` (`v0.4.0-r4`) · Node `v24.19.0` · SQLite `3.53.3` |
| **Status** | `✅ Shipped` |

---

## Architecture Overview

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│                         AETHER CLI — R4.1 ARCHITECTURE                       │
├──────────────────────────────────────────────────────────────────────────────┤
│                                                                              │
│  [CLI: src/cli/commands/]                                                    │
│    context-admit.ts (--providers-dir|--candidates|--fixtures-dir, exit 2)    │
│    benchmark.ts (assets/benchmarks/, BL-R4-15)                               │
│         │                                                                    │
│         ▼                                                                    │
│  [APPLICATION: src/application/]  (ZERO ../adapters/ | ZERO node:sqlite)     │
│    discover.ts ──► admit.ts ──► compose.ts ──► micro-fold.ts                 │
│    window-control.ts · restore.ts (lockKey=session_id) · benchmark.ts        │
│    context-materializer.ts (Seam MaterializedContext/v1)                     │
│         │                                                                    │
│         ├──► [DOMAIN (pure D3): src/domain/]                                 │
│         │      reconciliation.ts (7 estados + dep invalidation)              │
│         │      proportional-budget.ts (32k–1M, zero double-count)            │
│         │      relevance.ts (relevance-d3-v1 + pre-filter L0/scope/trust)    │
│         │      large-artifact.ts (FULL|SELECTIVE|SEQUENTIAL|BLOCKED)         │
│         │      structural-chunker.ts (ChunkDescriptor/v1, zero WASM)         │
│         │      tcp-aimd-window.ts · lacuna-policy.ts · state-machine.ts      │
│         │      prefix-stability.ts (compareCodeUnits, SHA-256)               │
│         │                                                                    │
│         └──► [PORTS: src/ports/]                                             │
│                sqlite-store.ts · token-counter.ts · context-provider.ts      │
│                output-filter.ts · blob-store.ts · compaction-strategy.ts     │
│                code-provider.ts (FROZEN R3) · context-materializer.ts        │
│                     ▲                                                        │
│                     │ implements                                             │
│  [ADAPTERS: src/adapters/]                                                   │
│    sqlite/ (schema.ts + sqlite-store.ts: CAS atomic + PRAGMA table_info)     │
│    token-counter/calibrated-lexical.ts (default D3, zero BPE in dist/)       │
│    materializer/simulated-materializer.ts (in-memory drift detector)         │
│    fixture-providers/ · blob/ · output-filter/ · telemetry/                  │
│                                                                              │
│  [OFFLINE DEV CALIBRATION (never imported by dist/)]                         │
│    devDependencies: js-tiktoken + gpt-tokenizer (MIT)                        │
│    scripts/calibrate-token-counter.mjs ──► tests/fixtures/token-corpus/      │
│                                                                              │
│  [PACKAGING & CI GATE]                                                       │
│    assets/benchmarks/ (in package.json#files) · scripts/verify-pack.mjs      │
│    .github/workflows/ci.yml (Linux + Windows npm pack isolated smoke)        │
│                                                                              │
└──────────────────────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart LR
  subgraph CLI["src/cli/commands/"]
    CA["context-admit.ts"]
    BM["benchmark.ts"]
  end

  subgraph APP["src/application/ (zero adapters/sqlite)"]
    DISC["discover.ts"]
    ADM["admit.ts"]
    CMP["compose.ts"]
    MF["micro-fold.ts"]
    WC["window-control.ts"]
    RES["restore.ts"]
    MAT["context-materializer.ts"]
    BMR["benchmark.ts"]
  end

  subgraph DOM["src/domain/ (pure D3)"]
    REC["reconciliation.ts"]
    PB["proportional-budget.ts"]
    REL["relevance.ts"]
    LA["large-artifact.ts"]
    SC["structural-chunker.ts"]
    TCP["tcp-aimd-window.ts"]
  end

  subgraph PORTS["src/ports/"]
    SP["sqlite-store.ts"]
    CP["code-provider.ts (R3 frozen)"]
    MP["context-materializer.ts"]
  end

  subgraph ADP["src/adapters/"]
    SQL["sqlite-store.ts + schema.ts"]
    SIM["simulated-materializer.ts"]
    TOK["calibrated-lexical.ts"]
  end

  CA --> ADM
  BM --> BMR
  ADM --> DISC --> CMP
  CMP --> REC
  CMP --> PB
  CMP --> REL
  CMP --> TCP
  MF --> REL
  MF --> TCP
  WC --> MF
  RES --> SP
  MAT --> MP
  LA --> SC
  BMR --> ADM
  BMR --> WC
  BMR --> MAT
  SQL -.-> SP
  SIM -.-> MP
  TOK -.->|"TokenCounter"| CMP
```

### Hexagonal & Runtime Guardrails
- **Zero `../adapters/` or `node:sqlite`** imports anywhere inside `src/application/` or `src/domain/`.
- **Gate V9:** zero imports from sibling Olimpo CLIs (`atlas`, `themis`, `metis`, `logos`).
- **Node `v24.19.0` + Windows 11:** zero `stmt.close()` (confirmed `StatementSync.prototype.close === "undefined"`), zero `O_NOFOLLOW`, zero `localeCompare` (always `compareCodeUnits`).
- **Determinism `D3`:** zero mandatory network/LLM calls at runtime; `cache_read` and `cache_write` remain literal `"UNKNOWN"`.
- **9 Frozen R0 `v1` schemas untouched** (byte-for-byte identical):
  1. `contracts/r05.envelope.v1.schema.json`
  2. `contracts/aether.context-request.v1.schema.json`
  3. `contracts/aether.context-projection.v1.schema.json`
  4. `contracts/aether.hook-envelope.v1.schema.json`
  5. `contracts/aether.metric-event.v1.schema.json`
  6. `contracts/external/themis.task-handoff.v3.schema.json`
  7. `contracts/external/themis.task-authorization.v3.schema.json`
  8. `contracts/external/metis.contribution.v1.schema.json`
  9. `contracts/external/logos.ontology-projection.v1.schema.json`

---

## Components

| Component | Purpose | Technology |
|-----------|---------|------------|
| `src/domain/reconciliation.ts` | Máquina de estados pura com 7 estados de frescor, comparação determinística de revisões e invalidação transitiva de dependentes | TypeScript strict (puro `D3`) |
| `src/adapters/sqlite/{schema,sqlite-store}.ts` | Migração idempotente `PRAGMA table_info` (`STRICT`-safe) para `available_b` e `depends_on_json`; `commitAdmission` atômico (`DELETE`/`UPDATE`/`INSERT`/recompactação de `position`) | `node:sqlite` (`DatabaseSync`, SQLite `3.53.3`) |
| `src/application/{discover,compose,admit,micro-fold,window-control,restore}.ts` | Propagação de `validity`/`depends_on_refs`, imposição de `effectiveL3Budget` (`cwnd_l3`), correção pós-fold em `micro-fold.ts`, `lockKey = session_id` em `restore.ts` | TypeScript strict ESM |
| `scripts/calibrate-token-counter.mjs` + `tests/fixtures/token-corpus/` | Corpus reproduzível (18 domínios) e benchmark estatístico offline (9 métricas) contra `js-tiktoken`/`gpt-tokenizer` | Node 24 ESM + `devDependencies` (`MIT`) |
| `src/domain/{proportional-budget,relevance,large-artifact,structural-chunker}.ts` | Orçamento proporcional `32k–1M` sem dupla contagem, scoring `relevance-d3-v1` com pré-filtro de segurança, admissão `FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED` e chunker estrutural leve | TypeScript strict (puro `D3`, zero WASM) |
| `src/ports/{code-provider,context-materializer}.ts` | Port congelado para `R3` (`ctx://path#symbol`, busca lexical, chunks) e seam de materialização pós-projeção | TypeScript interfaces |
| `contracts/aether.*.v1.schema.json` (4 novos aditivos) | `ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`, `MaterializedContext/v1`, `ComparativeBenchmarkReport/v1` | JSON Schema Draft `2020-12` (`additionalProperties: false`, `Ajv2020` strict) |
| `src/application/context-materializer.ts` + `src/adapters/materializer/simulated-materializer.ts` | Fingerprint pós-materialização, detecção dos 9 cenários de drift e preservação de cadeia `tool_use`/`tool_result` | TypeScript strict + SHA-256 canônico |
| `assets/benchmarks/` + `scripts/verify-pack.mjs` + `.github/workflows/ci.yml` | Runtime assets empacotados em `package.json#files` e gate de instalação isolada `npm pack` (11/11 grupos CLI em Linux e Windows) | Node 24 ESM + GitHub Actions |
| `src/application/benchmark.ts` | Replay real de 5 turnos de `session-pressure-01.json` (`BL-R4-01`) + comparativo `4` estratégias × `12` dimensões (Seção 10) | TypeScript strict + `Ajv2020` |

---

## Key Decisions

### Decision 1: Reconciliação Pura + Mutação Atômica CAS (Sem Soft-Delete em `context_items`)
- **Status:** Accepted ([ADR-007](../../../design/ADR-007-reconciliation-invalidation-and-materialized-stability.md))
- **Context:** `compose.ts` ignorava `source_revision`/`digest` via `seenRefs`; `commitAdmission` fazia somente `INSERT`, deixando itens revogados ou obsoletos sob `ux_context_items_session_ref`.
- **Choice:** Módulo puro `src/domain/reconciliation.ts` (7 estados) + mutação atômica `DELETE`/`UPDATE`/`INSERT` com recompactação determinística de `position` em duas fases dentro de `BEGIN IMMEDIATE`.
- **Rationale:** Mantém invariante pétreo `context_items === projection.admitted_items` e preserva os índices únicos defensivos do R1 sem reescrever tabelas.
- **Alternatives Rejected:** Soft-delete `active=0` (conflita com `ux_context_items_session_ref`); last-write-wins (mascara revisões obsoletas e conflitos).

### Decision 2: Enforcement Real de `cwnd_l3` e Correção Pós-Fold em `micro-fold.ts`
- **Status:** Accepted ([ADR-007](../../../design/ADR-007-reconciliation-invalidation-and-materialized-stability.md))
- **Context:** `admit.ts` não passava `cwnd_l3` para `compose.ts`, e `micro-fold.ts` recalculava `finalStep` após o fold caindo em `hold` e revertendo `cwnd_l3`/`ssthresh_l3`.
- **Choice:** `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` contabilizando `L3` existentes + novos; quando `appliedFold === true` em `micro-fold.ts`, preservar `cwnd_l3` e `ssthresh_l3` de `initialStep.next_state` (limitados a `maxL3` pós-fold, jamais revertidos para `prev.cwnd_l3` via `hold`).
- **Rationale:** Restaura a semântica formal AIMD (`RFC 5681`) com convergência anti-oscilação verificável por `fast-check`.

### Decision 3: Calibração Offline do `TokenCounter` Sem Impacto no Bundle `dist/`
- **Status:** Accepted (revisão experimental pendente em Chunk 2 em [ADR-003](../../../design/ADR-003-deterministic-token-counter.md))
- **Context:** `ADR-003` precisa de validação estatística multi-domínio sem penalizar cold start `< 500ms` no Windows 11.
- **Choice:** Instalar `js-tiktoken` e `gpt-tokenizer` (ambas `MIT`, JS puro, zero `node-gyp`) exclusivamente em `devDependencies`; executar `scripts/calibrate-token-counter.mjs` sobre `tests/fixtures/token-corpus/` (18 domínios) gerando as 9 métricas com `observed: "UNKNOWN"`.
- **Rationale:** Validado via Context7 MCP:
  - `js-tiktoken/lite` + `js-tiktoken/ranks/o200k_base` / `cl100k_base` → `new Tiktoken(ranks).encode(text).length`
  - `gpt-tokenizer/encoding/o200k_base` / `gpt-tokenizer/encoding/cl100k_base` → `encode(text).length` / `countTokens`
- **Alternatives Rejected:** Incluir libs BPE em `dependencies` (penaliza cold start CLI e continua aproximação para `claude-*`/`gemini-*`).

### Decision 4: Orçamento Proporcional, Relevância `D3` e Chunking Sem WASM
- **Status:** Accepted ([ADR-008](../../../design/ADR-008-proportional-budget-relevance-and-large-artifacts.md))
- **Choice:** Módulos puros em `src/domain/` + port congelado `src/ports/code-provider.ts` para o `R3`; zero embeddings, zero `web-tree-sitter`, zero `ripgrep` na `R4.1`.

### Decision 5: 4 Contratos Aditivos Draft `2020-12` + `manifest.yaml`
- **Status:** Accepted
- **Choice:** Adicionar os 4 schemas versionados aditivos em `contracts/` e registrá-los em `manifest.yaml#contracts`:
  - `contracts/aether.chunk-descriptor.v1.schema.json` (`aether.ChunkDescriptor/v1`)
  - `contracts/aether.artifact-admission-plan.v1.schema.json` (`aether.ArtifactAdmissionPlan/v1`)
  - `contracts/aether.materialized-context.v1.schema.json` (`aether.MaterializedContext/v1`)
  - `contracts/aether.comparative-benchmark-report.v1.schema.json` (`aether.ComparativeBenchmarkReport/v1`)
- **Note for `/build`:** `aether.BenchmarkReport/v1` (em `src/application/r4-schemas.ts`) permanece 100% retrocompatível; o comparativo 4×12 usa o novo contrato aditivo `aether.ComparativeBenchmarkReport/v1`. Atualizar eventuais asserções em `tests/` que assumam `schemas.length === 9` exato para validar que todos os 9 IDs R0 congelados permanecem presentes e com hash SHA-256 inalterado (total pós-R4.1: `13`).

### Decision 6: `assets/benchmarks/` Desacoplado de `tests/fixtures/` + Gate `npm pack`
- **Status:** Accepted
- **Choice:** Criar `assets/benchmarks/` enxuto (`< 500 KB`) incluído em `package.json#files`; `context admit` passa a exigir `--providers-dir`, `--candidates` ou `--fixtures-dir` explícito (exit `2` se omitido — zero fallback silencioso para `tests/fixtures/`); `scripts/verify-pack.mjs` empacota via `npm pack`, instala em `mkdtempSync` fora do repo e valida os 11 grupos de comandos públicos em Linux e Windows no CI.

---

## File Manifest

| # | File | Action | Chunk | Purpose | Dependencies |
|---|------|--------|-------|---------|--------------|
| 1 | `src/domain/reconciliation.ts` | Create | 1 | Máquina de estados pura (7 estados), comparação determinística de revisões e invalidação transitiva de dependentes | `layers.ts`, `prefix-stability.ts` |
| 2 | `src/domain/layers.ts` | Modify | 1 | Adicionar campo opcional `depends_on_refs?: readonly string[]` em `ContextItemDraft` e `AdmittedContextItem` | None |
| 3 | `src/ports/context-provider.ts` | Modify | 1 | Adicionar `depends_on_refs?: readonly string[]` opcional em `ProviderArtifact` | None |
| 4 | `src/ports/sqlite-store.ts` | Modify | 1 | Estender `StoredWindowState` & `StoredCheckpoint` com `available_b?: number \| null`; estender `CommitAdmissionInput` com `deletedItemIds`, `updatedItems`, `repackedPositions` | `layers.ts` |
| 5 | `src/adapters/sqlite/schema.ts` | Modify | 1 | Adicionar colunas `available_b` (`window_states`, `checkpoints`) e `depends_on_json` (`context_items`) no DDL base + lista declarativa `ADDITIVE_COLUMN_MIGRATIONS` | None |
| 6 | `src/adapters/sqlite/sqlite-store.ts` | Modify | 1 | Helper `ensureAdditiveColumns(db)` (`PRAGMA table_info` + `ALTER TABLE`, `STRICT`-safe); `commitAdmission` transacional atômico (`DELETE`/`UPDATE`/`INSERT`/recompactação de `position`); leitura/gravação de `available_b` e `depends_on_json` | 4, 5 |
| 7 | `src/application/discover.ts` | Modify | 1 | Preservar `validity: 'revoked'` como sinalização estruturada (`revokedRefs`) em vez de descartar antes de `reconciliation.ts`; propagar `depends_on_refs` | 2, 3 |
| 8 | `src/application/compose.ts` | Modify | 1 | Integrar `reconcileContextItems` (7 estados), `effectiveL3Budget = Math.min(cwnd_l3, Math.max(0, softCeiling - fixedTokens))` (L3 existentes + novos) e razões `obsolete_revision`, `revision_conflict`, `dependency_invalidated`, `cwnd_l3_exceeded`, `prefix_renewed_material_change` | 1, 7 |
| 9 | `src/application/admit.ts` | Modify | 1 | Repassar `storedWindow?.cwnd_l3` para `composeProjection`, persistir `available_b` em `window_states` e enviar `deletedItemIds`/`updatedItems` para `commitAdmission` | 4, 6, 8 |
| 10 | `src/application/micro-fold.ts` | Modify | 1 | Corrigir descarte pós-fold de `cwnd_l3`/`ssthresh_l3` (preservar redução de `initialStep`), adicionar hook opcional `scoreItem` (para integração Chunk 3/4) e preservação de pares `tool_use`/`tool_result` | None |
| 11 | `src/application/window-control.ts` | Modify | 1 | Persistir `available_b` em `window_states` ao chamar `commitWindowMaintain` | 4, 10 |
| 12 | `src/application/checkpoint.ts` | Modify | 1 | Persistir `available_b` em `checkpoints` (`BL-R4-12`) | 4 |
| 13 | `src/application/restore.ts` | Modify | 1 | Unificar `lockKey` em `cp.session_id` via lookup prévio read-only não-vazador antes do `mutex.runExclusive` (`BL-R4-02`) | 4 |
| 14 | `tests/unit/r41-gap01-reconciliation.test.ts` | Create | 1 | Cobertura `AT-4101..AT-4108` (7 estados, `handoff:TASK-001` `v1→v2`, conflito, revogação + dependentes, rollback CAS, `restore` pós-revogação, mutex unificado `session_id`) | 1–13 |
| 15 | `tests/unit/r41-gap02-aimd.test.ts` | Create | 1 | Cobertura `AT-4109..AT-4110` e `available_b` (`100k/50k/40k/15k`, preservação pós-fold em `micro-fold.ts`, migração idempotente `STRICT` em DB legado) | 6, 8–12 |
| 16 | `tests/property/r41-aimd-properties.test.ts` | Create | 1 | Cobertura `AT-4111` (`fast-check` 100 runs: AI/MD, histerese, anti-oscilação, pressão prolongada, `COMPACTION`, `L0+L1` intactos) | 8–11 |
| 17 | `package.json` (Chunk 2 part) | Modify | 2 | Adicionar `js-tiktoken` e `gpt-tokenizer` exclusivamente em `devDependencies` + script `calibrate:tokens` | None |
| 18 | `tests/fixtures/token-corpus/manifest.json` + `samples/*.txt` + `generate-corpus.mjs` | Create | 2 | Corpus determinístico versionado cobrindo os 18 domínios obrigatórios (zero segredos/rede) | None |
| 19 | `scripts/calibrate-token-counter.mjs` | Create | 2 | Script offline que executa `CalibratedLexicalTokenCounter` vs. `js-tiktoken`/`gpt-tokenizer` (`o200k_base`, `cl100k_base`), calcula as 9 métricas + latência `100 KB` + cold start comparativo e marca `observed: "UNKNOWN"` | 17, 18 |
| 20 | `src/adapters/token-counter/calibrated-lexical.ts` | Modify (if warranted) | 2 | Ajustar multiplicadores/heurística somente se o corpus revelar subestimação material (ou manter intacto com justificativa empírica) | 19 |
| 21 | `tests/unit/r41-gap03-calibration.test.ts` | Create | 2 | Cobertura `AT-4113..AT-4114` (18 domínios, 9 métricas, `observed === 'UNKNOWN'`, `100` execuções idênticas, `< 1ms` mediana `100 KB`, zero imports BPE em `dist/`) | 19, 20 |
| 22 | `design/ADR-003-deterministic-token-counter.md` | Modify (Chunk 2) | 2 | Preencher tabela experimental com números reais medidos no Chunk 2 e atualizar status para `Accepted (Calibrated R4.1)` | 19 |
| 23 | `contracts/aether.chunk-descriptor.v1.schema.json` | Create | 3 | Schema Draft `2020-12` (`additionalProperties: false`) para `aether.ChunkDescriptor/v1` | None |
| 24 | `contracts/aether.artifact-admission-plan.v1.schema.json` | Create | 3 | Schema Draft `2020-12` (`additionalProperties: false`) para `aether.ArtifactAdmissionPlan/v1` | 23 |
| 25 | `contracts/aether.materialized-context.v1.schema.json` | Create | 3 | Schema Draft `2020-12` (`additionalProperties: false`) para `aether.MaterializedContext/v1` (`cache_read`/`cache_write` `const: "UNKNOWN"`) | None |
| 26 | `contracts/aether.comparative-benchmark-report.v1.schema.json` | Create | 3 | Schema Draft `2020-12` (`additionalProperties: false`) para `aether.ComparativeBenchmarkReport/v1` (4 estratégias × 12 dimensões) | None |
| 27 | `manifest.yaml` | Modify | 3 | Registrar os 4 novos contratos aditivos em `contracts[]` preservando os 9 congelados | 23–26 |
| 28 | `src/domain/proportional-budget.ts` | Create | 3 | Cálculo de `available_b`, `pressure_ratio`, `layer_ratio`, `framing_mode` sem dupla contagem (`32k`, `128k`, `200k`, `1M`) | `token-budget.ts` |
| 29 | `src/domain/relevance.ts` | Create | 3 | Scoring `relevance-d3-v1` (10 sinais, pesos iniciais configuráveis `35/25/15/15/10`), pré-filtro obrigatório segurança/escopo/trust/validade/`L0`, desempate `compareCodeUnits`, justificativa | `layers.ts`, `prefix-stability.ts` |
| 30 | `src/domain/structural-chunker.ts` | Create | 3 | Chunker estrutural leve puro `D3` (10 `boundary_type`, `byte_start/end`, `line_start/end`, `content_digest`, `heading_path`, zero WASM) | `prefix-stability.ts`, `token-budget.ts` |
| 31 | `src/domain/large-artifact.ts` | Create | 3 | Planejador `FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`, `user_attachment != L0`, contenção de prompt injection, invalidação por revisão, cobertura `processed`/`pending`/`invalidated` | 28, 29, 30 |
| 32 | `src/ports/code-provider.ts` | Create | 3 | Port hexagonal congelado para `R3` (`ctx://path#symbol`, `searchLexical`, `listChunks`, `timeoutMs`, `sourceRevision`, `scope`) | `layers.ts`, 30 |
| 33 | `src/ports/context-materializer.ts` | Create | 3 | Port hexagonal para `ContextMaterializer` e contrato `MaterializedContextPayload` | `layers.ts` |
| 34 | `tests/fixtures/large-artifacts/*` | Create | 3 | Fixtures cobrindo os 9 cenários (10%, 50%, 100%, >100%, capítulo, 300 páginas, multi-doc, nova revisão, prompt injection) | None |
| 35 | `tests/unit/r41-gap06-adaptive.test.ts` + `tests/conformance/r41-schemas.test.ts` | Create | 3 | Cobertura `AT-4119..AT-4124` + conformance Ajv `2020-12` strict dos 4 novos schemas + prova de imutabilidade SHA-256 dos 9 congelados | 23–34 |
| 36 | `src/application/context-materializer.ts` | Create | 4 | Orquestra fingerprint pós-materialização, comparação de drift entre turnos e verificação da cadeia `tool_use`/`tool_result` | 33 |
| 37 | `src/adapters/materializer/simulated-materializer.ts` | Create | 4 | Materializador/adapter de host simulado em memória demonstrando delta lógico vs. materializado (`internal` vs. `materialized` vs. `UNKNOWN`) | 33, 36 |
| 38 | `tests/fixtures/cache-stability/*` | Create | 4 | Fixtures para os 9 cenários de drift/contrato (`AT-4116`) | None |
| 39 | `assets/benchmarks/*` | Create | 4 | Subconjunto enxuto (`< 500 KB`) de runtime: `session-pressure-01.json`, `session-revocation-02.json`, `r1/request-valid.json`, `contracts/valid/*`, `outputs/*.log` | None |
| 40 | `package.json` (Chunk 4 part) | Modify | 4 | Adicionar `"assets/benchmarks"` em `package.json#files` | 39 |
| 41 | `src/cli/commands/context-admit.ts` | Modify | 4 | Adicionar `--providers-dir`; remover fallback silencioso para `tests/fixtures/contracts/valid` (exit `2` se nenhum provider explícito informado) | None |
| 42 | `src/cli/commands/benchmark.ts` | Modify | 4 | Default para `join(rootDir, 'assets', 'benchmarks')`; remover `existsSync` redundante antes de `lstatSync` (`BL-R4-15`) | 39 |
| 43 | `src/application/benchmark.ts` | Modify | 4 | Executar replay real dos 5 turnos de `session-pressure-01.json` (`BL-R4-01`) + runner comparativo `4` estratégias × `12` dimensões (Seção 10) | 9, 11, 28, 29, 31, 36, 37 |
| 44 | `scripts/verify-pack.mjs` | Create | 4 | Empacota via `npm pack`, instala em `tmpdir` isolado, verifica `assets/benchmarks/` presente e `0` arquivos `tests/fixtures/`, executa os `11/11` grupos CLI + negativo `context admit` exit `2` | 40–42 |
| 45 | `.github/workflows/ci.yml` | Modify | 4 | Adicionar step `node scripts/verify-pack.mjs` em `verify-linux` e `verify-windows` | 44 |
| 46 | `tests/unit/r41-gap04-materializer.test.ts` + `tests/integration/r41-comparative-benchmark.test.ts` | Create | 4 | Cobertura `AT-4115..AT-4116`, `AT-4112` (replay 5 turnos), `AT-4118` (sem fallback), `AT-4125` (4×12 dimensões) e `AT-4126` (invariantes) | 36–43 |

**Total Files:** 46 entries (grouped across 4 clean, independent chunks)

---

## Implementation Chunks

> **Chunking Topology:** 4 independent, buildable chunks optimized for `sdd-chunk-builder`. Each chunk passes `npm run typecheck && npm run build && npm test` before advancing.

### Chunk 1: `GAP-01` & `GAP-02` Core Control Plane Hardening
- **Files:** `#1` – `#16`
- **Scope:** `reconciliation.ts` (7 estados), `discover.ts`, `compose.ts` (`effectiveL3Budget` + reconciliação), `admit.ts`, `micro-fold.ts` (fix pós-fold `cwnd_l3`/`ssthresh_l3`), `window-control.ts`, `checkpoint.ts` (`available_b`), `restore.ts` (`BL-R4-02` mutex `session_id`), `sqlite-store.ts` & `schema.ts` (migração `PRAGMA table_info` + CAS atômico `DELETE`/`UPDATE`/`INSERT`), regression + property tests (`AT-4101..AT-4111`, parcial `AT-4112`).
- **Verification:** `npm run typecheck && npm run build && npx vitest run tests/unit/r41-gap01-reconciliation.test.ts tests/unit/r41-gap02-aimd.test.ts tests/property/r41-aimd-properties.test.ts`

### Chunk 2: `GAP-03` TokenCounter Calibration
- **Files:** `#17` – `#22`
- **Scope:** `js-tiktoken` + `gpt-tokenizer` exclusivamente em `devDependencies`, corpus `tests/fixtures/token-corpus/` (18 domínios), `scripts/calibrate-token-counter.mjs` (9 métricas + latência `100 KB` + cold start comparativo), ajuste condicional de `calibrated-lexical.ts`, testes (`AT-4113..AT-4114`), atualização real de `design/ADR-003-deterministic-token-counter.md` com os números medidos.
- **Verification:** `node scripts/calibrate-token-counter.mjs && npm run typecheck && npm run build && npx vitest run tests/unit/r41-gap03-calibration.test.ts` (mais grep confirmando `0` imports de `js-tiktoken`/`gpt-tokenizer` em `dist/`).

### Chunk 3: `GAP-06` Adaptive Context Engine, Structural Chunking & Frozen R3 Ports/Contracts
- **Files:** `#23` – `#35`
- **Scope:** 4 schemas aditivos Draft `2020-12` (`ChunkDescriptor/v1`, `ArtifactAdmissionPlan/v1`, `MaterializedContext/v1`, `ComparativeBenchmarkReport/v1`) + `manifest.yaml`, `proportional-budget.ts`, `relevance.ts`, `structural-chunker.ts`, `large-artifact.ts`, ports `code-provider.ts` (congelado `R3`) e `context-materializer.ts`, fixtures `large-artifacts/`, testes unitários/conformance (`AT-4119..AT-4124`). Atualizar eventual asserção `=== 9` em testes existentes para validar presença + integridade dos 9 IDs R0 congelados (`total === 13`).
- **Verification:** `npm run typecheck && npm run build && npx vitest run tests/unit/r41-gap06-adaptive.test.ts tests/conformance/r41-schemas.test.ts`

### Chunk 4: `GAP-04` Materialization + `GAP-05` Clean Packaging + Section 10 Comparative Benchmark
- **Files:** `#36` – `#46`
- **Scope:** `context-materializer.ts` + `simulated-materializer.ts` + fixtures `cache-stability/` (9 cenários), `assets/benchmarks/` + `package.json#files`, `context-admit.ts` (`--providers-dir`, exit `2` sem fallback), `benchmark.ts` CLI (`BL-R4-15`) & application (replay 5 turnos `BL-R4-01` + comparativo 4×12), `scripts/verify-pack.mjs`, `.github/workflows/ci.yml` (Linux + Windows), testes finais (`AT-4112`, `AT-4115..AT-4118`, `AT-4125..AT-4126`).
- **Verification:** `npm run verify && node scripts/verify-pack.mjs`

---

## Agent Assignment Rationale

| Agent | Files Assigned | Why This Agent |
|-------|----------------|----------------|
| `@build-agent` (`sdd-chunk-builder`) | Chunks 1–4 (`src/`, `scripts/`, `assets/`, `contracts/`, `.github/`) | Implementação TypeScript strict hexagonal + `node:sqlite` + Ajv `2020-12` seguindo os seams definidos |
| `@data-contracts-engineer` | `#23`–`#27` | Schemas Draft `2020-12` aditivos (`additionalProperties: false`) e preservação dos 9 R0 congelados |
| `@test-generator` | `#14`–`#16`, `#21`, `#34`–`#35`, `#38`, `#46` | Cobertura unitária, *property-based* (`fast-check`), conformance Ajv e cenários negativos `AT-4101..AT-4126` |
| (general) | `#22` | Preenchimento factual das tabelas experimentais em `ADR-003` a partir do stdout real do script no Chunk 2 |

**Agent Discovery:**
- Scanned: `.agents/rules/**/*.md` (workspace local sem regras extras além do AgentSpec global; contratos e padrões ancorados em `design/ADR-001..008`).

---

## Code Patterns

### Pattern 1: Idempotent `STRICT`-Safe SQLite Migration (`PRAGMA table_info`)

```sql
-- Executado via ensureAdditiveColumns(db) em SqliteStoreAdapter.ensureOpen()
-- Probe confirmado em Node v24.19.0 / SQLite 3.53.3: preserva strict=1, rejeita negativos e texto.
ALTER TABLE window_states
  ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);

ALTER TABLE checkpoints
  ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);

ALTER TABLE context_items
  ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]';
```

```typescript
interface AdditiveColumnMigration {
  readonly table: 'window_states' | 'checkpoints' | 'context_items';
  readonly column: string;
  readonly alterSql: string;
}

const ADDITIVE_COLUMN_MIGRATIONS: readonly AdditiveColumnMigration[] = [
  {
    table: 'window_states',
    column: 'available_b',
    alterSql: 'ALTER TABLE window_states ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);',
  },
  {
    table: 'checkpoints',
    column: 'available_b',
    alterSql: 'ALTER TABLE checkpoints ADD COLUMN available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0);',
  },
  {
    table: 'context_items',
    column: 'depends_on_json',
    alterSql: "ALTER TABLE context_items ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]';",
  },
];

function ensureAdditiveColumns(db: DatabaseSync): void {
  const tableCols = new Map<string, Set<string>>();
  for (const mig of ADDITIVE_COLUMN_MIGRATIONS) {
    let cols = tableCols.get(mig.table);
    if (!cols) {
      const rows = db.prepare(`PRAGMA table_info(${mig.table});`).all() as Array<{ name: string }>;
      cols = new Set(rows.map((r) => r.name));
      tableCols.set(mig.table, cols);
    }
    if (!cols.has(mig.column)) {
      db.exec(mig.alterSql);
      cols.add(mig.column);
    }
  }
}
// ZERO stmt.close() — Node v24.19.0 confirmado: StatementSync.prototype.close === "undefined".
```

### Pattern 2: `src/domain/reconciliation.ts` — 7-State Pure Machine

```typescript
export type ReconciliationAction =
  | 'admit'
  | 'deduplicate'
  | 'reconcile_newer_revision'
  | 'reject_obsolete'
  | 'invalidate_revoked'
  | 'block_or_reconcile_conflict'
  | 'renew_prefix_material_change';

export interface ReconciliationCandidate {
  readonly draft: ContextItemDraft;
  readonly validity: ContributionValidity;
}

export interface ReconciliationPlan {
  readonly actions: ReadonlyArray<{
    readonly ref: string;
    readonly action: ReconciliationAction;
    readonly reason?: string;
    readonly affectedDependentRefs?: readonly string[];
  }>;
  readonly toInsert: readonly ContextItemDraft[];
  readonly toUpdate: readonly ContextItemDraft[];
  readonly toDeleteItemIds: readonly string[];
  readonly keepExisting: readonly AdmittedContextItem[];
  readonly omissions: readonly OmissionRecord[];
  readonly prefixRenewed: boolean;
  readonly prefixRenewalReason: string | null;
  readonly blockedReason: 'revoked_required_l0' | 'revision_conflict_required' | null;
}

// Regras:
// 1. Compare revisions via integer/vN -> SemVer (major,minor,patch) -> equal/ISO-UTC -> unorderable (conflict).
// 2. validity === 'revoked': delete item + BFS transitive dependents via depends_on_refs (omission: dependency_invalidated).
//    If item is L0 or in requiredRefs -> blockedReason = 'revoked_required_l0' (exit 3).
// 3. Same revision, different digest -> block_or_reconcile_conflict (never overwrite silently).
// 4. Newer valid revision or invalidation on L0/L1 -> renew_prefix_material_change + cache_prefix_intact = false.
```

### Pattern 3: `effectiveL3Budget` + Post-Fold Preservation (`GAP-02`)

```typescript
// src/application/compose.ts (L3 admission cap):
const fixedNonL3Tokens = l0Tokens + admittedL1Tokens + admittedL2Tokens;
const rawL3Headroom = Math.max(0, limits.soft_ceiling - fixedNonL3Tokens);
const effectiveL3Budget =
  input.cwndL3 !== undefined
    ? Math.min(Math.max(0, input.cwndL3), rawL3Headroom)
    : rawL3Headroom;

let l3UsedTokens = 0;
// Contabiliza L3 existentes + novos contra effectiveL3Budget.
// Excedente gera omissão: { ref, reason: 'cwnd_l3_exceeded', restore_uri }.

// src/application/micro-fold.ts (post-fold preservation):
const preservedCwnd =
  appliedFold && initialStep.action === 'multiplicative_decrease'
    ? Math.min(initialStep.next_state.cwnd_l3, Math.max(0, finalStep.thresholds.soft_ceiling - (finalTotals.l0 + finalTotals.l1 + finalTotals.l2)))
    : finalStep.next_state.cwnd_l3;
const preservedSsthresh =
  appliedFold && initialStep.action === 'multiplicative_decrease'
    ? initialStep.next_state.ssthresh_l3
    : finalStep.next_state.ssthresh_l3;
```

### Pattern 4: Unified `lockKey` in `src/application/restore.ts` (`BL-R4-02`)

```typescript
const lookupCp = hasCpId
  ? input.store.getCheckpoint?.(trimmedCpId)
  : input.store.getLatestCheckpointForSession?.(trimmedSessionId);
// Non-leaking lookup: exit 6 idêntico para inexistente ou cross-scope
if (!lookupCp || !isExactScopeEqual(lookupCp.scope, input.scope)) {
  throw new ProcessError(EXIT_CODES.OPERATIONAL_FAILURE, 'OPERATIONAL_FAILURE', 'Checkpoint não encontrado no escopo autorizado.');
}
// Adquire mutex EXCLUSIVAMENTE por session_id (elimina corrida com admit/checkpoint)
return input.mutex.runExclusive(lookupCp.session_id, async () => {
  const cp = input.store.getCheckpoint?.(lookupCp.checkpoint_id);
  if (!cp || !isExactScopeEqual(cp.scope, input.scope)) {
    throw new ProcessError(EXIT_CODES.OPERATIONAL_FAILURE, 'OPERATIONAL_FAILURE', 'Checkpoint não encontrado no escopo autorizado.');
  }
  // ... revalidação completa contra liveSession/liveItems/TaskAuthorization/v3
});
```

### Pattern 5: Frozen `R3` Port (`src/ports/code-provider.ts`)

```typescript
import type { ScopeRef } from '../domain/layers.js';
import type { ChunkDescriptor } from '../domain/structural-chunker.js';

export interface CodeResolveQuery {
  readonly scope: ScopeRef;
  readonly timeoutMs: number;
  readonly expectedRevision?: string;
}

export interface CodeSliceResult {
  readonly uri: string;
  readonly path: string;
  readonly symbol?: string;
  readonly source_revision: string;
  readonly content_digest: string;
  readonly line_start: number;
  readonly line_end: number;
  readonly content: string;
  readonly chunk?: ChunkDescriptor;
}

export interface LexicalSearchQuery {
  readonly scope: ScopeRef;
  readonly query: string;
  readonly pathGlob?: string;
  readonly maxHits?: number;
  readonly timeoutMs: number;
}

export interface LexicalSearchHit {
  readonly path: string;
  readonly line: number;
  readonly snippet: string;
  readonly source_revision: string;
}

export interface ListChunksRequest {
  readonly scope: ScopeRef;
  readonly path: string;
  readonly timeoutMs: number;
}

export interface CodeProvider {
  readonly providerId: string;
  resolveUri(uri: string, query: CodeResolveQuery): Promise<CodeSliceResult>;
  searchLexical(query: LexicalSearchQuery): Promise<readonly LexicalSearchHit[]>;
  listChunks(request: ListChunksRequest): Promise<readonly ChunkDescriptor[]>;
}
```

### Pattern 6: Additive Schema `aether.MaterializedContext/v1` (Key Excerpt)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://olimpo.aether/contracts/aether.materialized-context.v1.schema.json",
  "title": "aether.MaterializedContext/v1",
  "type": "object",
  "additionalProperties": false,
  "required": [
    "schema", "materialization_id", "session_id", "request_id",
    "projection_revision", "model_id", "system_instructions_digest",
    "tool_schemas_digest", "message_order_digest", "internal_prefix_digest",
    "materialized_prefix_digest", "full_payload_digest",
    "internal_prefix_intact", "materialized_prefix_intact",
    "drift_causes", "provider_cache_effectiveness", "messages", "simulated"
  ],
  "properties": {
    "schema": { "const": "aether.MaterializedContext/v1" },
    "provider_cache_effectiveness": {
      "type": "object",
      "additionalProperties": false,
      "required": ["cache_read", "cache_write"],
      "properties": {
        "cache_read": { "const": "UNKNOWN" },
        "cache_write": { "const": "UNKNOWN" }
      }
    }
  }
}
```

*(Note: `aether.ChunkDescriptor/v1`, `aether.ArtifactAdmissionPlan/v1` and `aether.ComparativeBenchmarkReport/v1` follow the identical Draft `2020-12` strict pattern with `additionalProperties: false`, explicit `required[]`, `sha256:` patterns, closed enums, and `cache_read`/`cache_write: "UNKNOWN"`.)*

### Pattern 7: Proportional Budget & `relevance-d3-v1` Config

```yaml
# Default experimental config (configurable, NOT dogma)
relevance:
  scoring_version: "relevance-d3-v1"
  weights:
    task_deps: 0.35          # task_relevance + task_spec_dependency + logos_relation
    lexical_entities: 0.25   # lexical_bm25 + entity_ref_match
    novelty_redundancy: 0.15 # novelty - redundancy_penalty
    recency_validity: 0.15   # recency + revision_validity
    cost_efficiency: 0.10    # estimated_cost
  tie_break: [total_score_desc, layer_rank_asc, source_revision_desc, estimated_tokens_asc, ref_code_units_asc, item_id_code_units_asc]
proportional_budget:
  framing_mode: "per_item" # OR "global_envelope" (never both)
  profiles_tested: [32768, 131072, 200000, 1000000]
```

---

## Data Flow

```text
1. Operator/Harness invokes `aether context admit req.json --providers-dir <dir> --json`
   │ (if no explicit provider flag -> exit 2 INVALID_SCHEMA_OR_ARGS, zero tests/fixtures fallback)
   ▼
2. admit.ts validates Request/v1 + loads session + existingItems + storedWindow (including cwnd_l3, available_b)
   ▼
3. discover.ts fetches artifacts preserving validity ('current'|'stale'|'revoked') & depends_on_refs
   ▼
4. compose.ts runs:
     a) reconciliation.ts (7 states + transitive dependency invalidation)
     b) proportional-budget.ts (available_b, pressure_ratio, layer_ratio, zero double-count)
     c) relevance.ts (mandatory security/scope/trust/validity/L0 pre-filter -> scoring -> tie-break)
     d) effectiveL3Budget = min(cwnd_l3, max(0, softCeiling - fixedTokens)) (existing + new L3)
     e) tcp-aimd-window.ts + prefix-stability.ts (explicit prefix_renewed_material_change when L0/L1 changes)
   ▼
5. sqlite-store.ts commitAdmission (BEGIN IMMEDIATE CAS):
     DELETE invalidated/evicted -> UPDATE reconciled (temp position offset if needed) -> INSERT new ->
     UPSERT window_states (with available_b) -> INSERT projection (invariant: DB === admitted_items)
   ▼
6. context-materializer.ts (simulated in R4.1) computes materialized_prefix_digest, drift_causes[],
   tool_use/tool_result integrity, and keeps provider_cache_effectiveness = { cache_read: 'UNKNOWN', cache_write: 'UNKNOWN' }
```

---

## Integration Points

| External System | Integration Type | Authentication |
|-----------------|-----------------|----------------|
| `js-tiktoken` / `gpt-tokenizer` | Offline `devDependencies` calibration script only (zero runtime import) | None (local `MIT` packages) |
| GitHub Actions CI (`ubuntu-latest`, `windows-latest`) | `npm pack` + isolated temp install smoke (`scripts/verify-pack.mjs`) | None (`contents: read`) |
| Future `R3-CTX-DATA-PLANE` | Frozen `src/ports/code-provider.ts` + `aether.ChunkDescriptor/v1` | Local scope/path containment |
| Future `R5-HARNESS-ADAPTERS` | `aether.MaterializedContext/v1` + `design/CAPABILITY_MATRIX_HOSTS.md` | Host-specific (deferred to `R5`) |

---

## Testing Strategy

Complete traceability matrix for **`AT-4101..AT-4126`**:

| AT IDs | Type | File | Scope & Assertions |
|--------|------|------|--------------------|
| `AT-4101..AT-4108` | Unit + Integration SQLite | `tests/unit/r41-gap01-reconciliation.test.ts` | 7 estados, `handoff:TASK-001` `v1→v2`, deduplicate, obsolete, conflict (same rev, diff digest), revocation + transitive dependents, explicit `L0`/`L1` renewal, rollback CAS, `restore` blocked after revocation, `BL-R4-02` mutex `session_id` |
| `AT-4109..AT-4110` | Unit + Migration | `tests/unit/r41-gap02-aimd.test.ts` | `100k/50k/40k/15k` → `effectiveL3Budget === 15_000` (`cwnd_l3_exceeded`), post-fold `cwnd_l3`/`ssthresh_l3` preservation, idempotent `PRAGMA table_info` migration on legacy `STRICT` DB |
| `AT-4111` | Property-based | `tests/property/r41-aimd-properties.test.ts` | `fast-check` (100 runs): AI/MD bounds, `minStableTurns`, hysteresis, anti-oscillation, prolonged pressure → `COMPACTION`, `L0+L1` intact |
| `AT-4112` | Integration | `tests/integration/r41-comparative-benchmark.test.ts` | Full 5-turn replay of `session-pressure-01.json` (`BL-R4-01`) + `available_b` persisted (`BL-R4-12`) |
| `AT-4113..AT-4114` | Calibration + Perf | `tests/unit/r41-gap03-calibration.test.ts` | 18-domain corpus, 9 metrics vs. `js-tiktoken`/`gpt-tokenizer`, `observed === 'UNKNOWN'`, 100 identical runs, `< 1ms` median `100 KB`, zero BPE imports in `dist/` |
| `AT-4115..AT-4116` | Conformance + Unit | `tests/unit/r41-gap04-materializer.test.ts` | `MaterializedContext/v1` strict Ajv, 9 drift scenarios, `tool_use`/`tool_result` orphan prevention, `cache_read`/`cache_write === 'UNKNOWN'` |
| `AT-4117..AT-4118` | Packaging E2E | `scripts/verify-pack.mjs` (CI Linux + Windows) | `npm pack` tarball has `assets/benchmarks/` and `0` `tests/fixtures/`; 11/11 CLI groups exit `0` + `stderr === ''`; `context admit` without provider flag exits `2` |
| `AT-4119..AT-4124` | Unit + Conformance | `tests/unit/r41-gap06-adaptive.test.ts` + `tests/conformance/r41-schemas.test.ts` | Proportional budget (`32k/128k/200k/1M`, zero double-count), `relevance-d3-v1` pre-filter/tie-break (100 runs), 9 large-artifact scenarios (`FULL`/`SELECTIVE`/`SEQUENTIAL`/`BLOCKED`), revision invalidation, prompt injection containment, structural chunking, `CodeProvider` frozen, adaptive `micro-fold` |
| `AT-4125` | Benchmark 4×12 | `tests/integration/r41-comparative-benchmark.test.ts` | `global_ceiling` vs. `aimd_enforced` vs. `proportional_budget` vs. `proportional_plus_relevance` × 12 dimensions with origin labels (`estimated`/`simulated`/`observed`/`UNKNOWN`) |
| `AT-4126` | Static + Full Gate | `npm run verify` + `tests/conformance/r41-schemas.test.ts` | 9 R0 schemas SHA-256 unchanged, zero `../adapters/`/`node:sqlite` in `src/application/`/`src/domain/`, Gate V9, zero `stmt.close()`/`O_NOFOLLOW`/`localeCompare`, cold starts `< 500ms` |

---

## Error Handling

| Error Type | Handling Strategy | Exit Code / Retry? |
|------------|-------------------|--------------------|
| `context admit` missing explicit provider flag | Reject before touching SQLite or `tests/fixtures/` | Exit `2` (`INVALID_SCHEMA_OR_ARGS`) / No |
| Revoked `L0` or `revision_conflict` on `L0`/`required_ref` | Block transaction atomically; emit explicit omission & `prefix_renewal_reason` | Exit `3` (`BLOCKED_REQUIRED_CONTEXT`) / No |
| `cwnd_l3` exceeded on admission | Omit excess `L3` with `cwnd_l3_exceeded` + `restore_uri`; never admit silently | Exit `0` (projected omission) / No |
| `expected_revision` mismatch in SQLite CAS | Rollback `BEGIN IMMEDIATE`, return conflict projection | Exit `4` (`CAS_REVISION_CONFLICT`) / Caller retries with new rev |
| `restore` on checkpoint invalidated by revocation/revision drift | Block with `side_effects_replayed: 0` | Exit `3` (`BLOCKED_REQUIRED_CONTEXT`) / No |
| `restore` non-existent or cross-scope checkpoint | Non-leaking error before acquiring session lock | Exit `6` (`OPERATIONAL_FAILURE`) / No |
| Corrupted legacy DB duplicate or migration error | Abort connection cleanly via `db.close()` without swallowing error | Exit `6` (`OPERATIONAL_FAILURE`) / No |

---

## Configuration

| Config Key | Type | Default | Description |
|------------|------|---------|-------------|
| `--providers-dir` (`context admit`) | string | *(required unless `--candidates`/`--fixtures-dir`)* | Diretório explícito de providers |
| `--fixtures-dir` (`context admit`) | string | *(none — alias explícito)* | Compatibilidade/dev (sem fallback oculto para `tests/fixtures/`) |
| `--fixtures-dir` (`benchmark run`) | string | `<pkgRoot>/assets/benchmarks` | Workload empacotado fora do repositório fonte |
| `framing_mode` (`proportional-budget`) | `'per_item' \| 'global_envelope'` | `'per_item'` | Garante zero dupla contagem de framing overhead |
| `relevance.weights` | record | `35 / 25 / 15 / 15 / 10` | Pesos experimentais configuráveis de `relevance-d3-v1` |

---

## Security Considerations

- **Pre-filter before ranking:** scope isolation, authorization, `untrusted_data` trust rule (`user_attachment != L0`), and `revoked`/`obsolete`/`conflict` checks execute **before** any relevance score calculation.
- **Prompt injection containment:** imperative override patterns in large artifacts never alter layer, scope, or score; artifacts stay `untrusted_data: true`.
- **Non-leaking lookups:** `restore.ts` resolves `session_id` read-only with identical exit `6` error for missing vs. cross-scope checkpoints.
- **Supply-chain / license compliance:** zero copying of `AGPL-3.0-or-later` (`DCP`) or `BUSL-1.1` (`rtk` engine/proxy); `js-tiktoken`/`gpt-tokenizer` (`MIT`) strictly in `devDependencies` (verified absent from `dist/` and npm tarball).
- **Path containment & UTF-8 LF:** all file loads reject symlinks/UNC/traversal; `assets/benchmarks/` contains zero secrets or personal data.

---

## Observability

| Aspect | Implementation |
|--------|----------------|
| Logging | Pure JSON on `stdout` for machine mode (`stderr === ''` on success); structured errors on `stderr` |
| Metrics | `aether.ComparativeBenchmarkReport/v1` (12 dimensions labeled `estimated` / `simulated` / `observed` / `UNKNOWN`); `cache_read` & `cache_write` literally `"UNKNOWN"` |
| Calibration Report | Offline JSON + markdown table generated by `scripts/calibrate-token-counter.mjs` (9 metrics × 18 domains × model families + latency/cold start) |
| Tracing / Lineage | `prefix_digest`, `materialized_prefix_digest`, `drift_causes[]`, `prefix_renewal_reason`, `scoring_version`, `tie_break_key`, `content_digest` |

---

## Revision History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| `1.0` | `2026-12-23` | `design-agent` | Design completo da `R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT` (46 entradas em 4 chunks, `ADR-007`/`ADR-008`, Context7 MCP validado para `js-tiktoken`/`gpt-tokenizer`/`Ajv2020`/SQLite `STRICT`, probe empírico Node `v24.19.0`, `AT-4101..AT-4126`). |

---

## Next Step

**Ready for:** `/build .agents/sdd/features/DESIGN_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md` (executing Chunks 1 → 2 → 3 → 4 via `sdd-chunk-builder`).
