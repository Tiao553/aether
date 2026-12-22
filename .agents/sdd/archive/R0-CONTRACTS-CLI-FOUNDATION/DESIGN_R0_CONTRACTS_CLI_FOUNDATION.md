# DESIGN: Round 0 — Contracts & CLI Foundation (`R0-CONTRACTS-CLI-FOUNDATION`)

> Especificação técnica e arquitetura para a fundação do **Aether CLI**: repositório Git independente, scaffold TypeScript strict em Node.js 24 LTS, contratos JSON Schema `2020-12` aderentes ao envelope `R05`, CLI determinística (`doctor`, `describe`, `contracts validate`) e suíte canônica de fixtures e testes.

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R0-CONTRACTS-CLI-FOUNDATION` (Round 0 — Onda 1 / MVP F1-A) |
| **Date** | `2026-12-22` |
| **Author** | `design-agent` |
| **DEFINE** | [DEFINE_R0_CONTRACTS_CLI_FOUNDATION.md](./DEFINE_R0_CONTRACTS_CLI_FOUNDATION.md) |
| **Status** | `✅ Shipped` |
| **Confidence** | `0.95` — validado via **Context7 MCP** (`Ajv2020`, `Node 24 node:sqlite`, `Vitest`, `fast-check`), probe local Windows 11 (`Node v24.19.0`, `SQLite 3.53.3` + FTS5) e KB `data-quality/patterns/schema-validation.md` |

---

## Architecture Overview

```text
┌──────────────────────────────────────────────────────────────────────┐
│                      AETHER CLI — ROUND 0 (D3)                       │
├──────────────────────────────────────────────────────────────────────┤
│                                                                      │
│  argv explícito (sem interpolação de shell)                          │
│         │                                                            │
│         ▼                                                            │
│  [src/cli/bin.ts] ──► [src/cli/index.ts (node:util parseArgs)]       │
│                              │                                       │
│        ┌─────────────────────┼──────────────────────┐                │
│        ▼                     ▼                      ▼                │
│  [doctor.ts]          [describe.ts]     [contracts-validate.ts]      │
│  • node:sqlite probe  • manifest.yaml   • path guard + JSON.parse    │
│  • schemas count      • commands/caps   • schema version check       │
│  • cold start health  • exit codes      • Ajv2020 strict validation  │
│        │                     │                      │                │
│        └─────────────────────┼──────────────────────┘                │
│                              ▼                                       │
│         [src/contracts/registry.ts] + [src/contracts/validator.ts]   │
│         • carrega 9 schemas JSON Schema 2020-12                      │
│         • Ajv2020({ strict: true, allErrors: true }) + ajv-formats   │
│                              │                                       │
│        ┌─────────────────────┴──────────────────────┐                │
│        ▼                                            ▼                │
│  [contracts/*.schema.json]          [src/contracts/exit-codes.ts]    │
│  • r05.Envelope/v1                  • 0 OK                           │
│  • aether.* (4 schemas)             • 2 INVALID_SCHEMA_OR_ARGS       │
│  • external/* (4 schemas)           • 3 BLOCKED_REQUIRED_CONTEXT     │
│                                     • 4 CAS_REVISION_CONFLICT        │
│                                     • 5 PROVIDER_UNAVAILABLE         │
│                                     • 6 OPERATIONAL_FAILURE          │
│                                                                      │
│  Saída Determinística:                                               │
│  • stdout → exatamente 1 JSON válido (codes 0, 3, 4) ou vazio (2,5,6)│
│  • stderr → vazio (codes 0, 3, 4) ou 1 JSON estruturado (2, 5, 6)    │
└──────────────────────────────────────────────────────────────────────┘
```

### Grafo de Dependências (Sem Ciclos)

```text
contracts/*.schema.json  (dados puros, zero imports)
          ▲
src/contracts/registry.ts ──► src/contracts/exit-codes.ts
          ▲
src/contracts/validator.ts
          ▲
src/cli/commands/{doctor,describe,contracts-validate}.ts
          ▲
src/cli/index.ts
          ▲
src/cli/bin.ts
```

---

## Components

| Component | Purpose | Technology |
| :--- | :--- | :--- |
| **CLI Entrypoint (`bin.ts` / `index.ts`)** | Parsing seguro de `argv` explícito, roteamento de subcomandos, escrita pura em `stdout`/`stderr` e mapeamento de exit code | Node.js `v24.19.0` ESM + `node:util` `parseArgs` |
| **Command: `doctor`** | Verifica versão Node LTS, disponibilidade real de `node:sqlite` + SQLite + FTS5 (`:memory:`), carregamento e compilação dos 9 schemas | `node:sqlite` + `SchemaRegistry` + `ContractValidator` |
| **Command: `describe`** | Publica metadados legíveis por máquina (`cli_version`, comandos ativos e planejados, schemas registrados e tabela canônica de exit codes) | `manifest.yaml` / constantes + `EXIT_CODES` |
| **Command: `contracts validate`** | Valida um arquivo JSON local contra qualquer schema registrado (`--schema <id>`), com *path guard* e checagem prévia de versão | `node:fs` + `ContractValidator` |
| **Schema Registry (`registry.ts`)** | Descobre e carrega os 9 arquivos JSON Schema `2020-12` em `contracts/` com mapeamento `schema_id → file` | `node:fs` + `node:url` (`fileURLToPath`) |
| **Contract Validator (`validator.ts`)** | Compila schemas em `Ajv2020` strict + `ajv-formats`, rejeita versão desconhecida antes de qualquer efeito e normaliza erros estruturados | `ajv` (`ajv/dist/2020.js`) + `ajv-formats` |
| **Exit Codes Taxonomy (`exit-codes.ts`)** | Define `EXIT_CODES`, `DomainDecisionError` e `ProcessError`, separando decisão de domínio de erro operacional | TypeScript strict |
| **Canonical Fixtures Suite (`tests/fixtures/`)** | Fixtures positivas e negativas para os 9 contratos, 3 logs `>= 25.000` tokens (`pytest`, `tsc`, `git`) e 2 traces de sessão | JSON / texto determinístico |

---

## Key Decisions (Inline ADRs)

### Decision 1: Envelope `R05` Local, JSON Schema `2020-12` (`Ajv2020` Strict) e Exit Codes `0/2/3/4/5/6`

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` — ver [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md) |
| **Date** | `2026-12-22` |

**Context:** Olimpo `v0.2` ainda mantém `R05` em aberto, mas o Round 0 exige contratos auto-contidos, compatíveis com Python/TS e separação inequívoca entre erro de processo e decisão de domínio.

**Choice:** Publicar `contracts/r05.envelope.v1.schema.json` e 8 schemas de domínio/fronteira em JSON Schema draft `2020-12`, validados via named import `{ Ajv2020 } from "ajv/dist/2020.js"` (`strict: true`, `allErrors: true`) + `ajv-formats`. Exit codes `0/3/4` entregam JSON em `stdout` (`stderr` vazio); exit codes `2/5/6` deixam `stdout` vazio e emitem JSON estruturado em `stderr`.

**Rationale:** Garante zero dependência bloqueante do Olimpo, elimina risco de `jq`/parsers consumirem stack traces como payload válido e segue a documentação oficial do Ajv (Context7 `/ajv-validator/ajv`).

**Alternatives Rejected:**
1. Congelar `R05` externamente antes do `R0` (bloqueia MVP F1-A).
2. Misturar erros em `stdout` (viola regra de canal máquina do Olimpo `v0.2`).
3. Draft-07 ou validação manual (perde `$defs`/`unevaluatedProperties` e interoperabilidade cross-language).

**Consequences:** Eventual reconciliação leve quando `R05` for promovido ao repositório `olympo-distribution`.

---

### Decision 2: `node:sqlite` (`DatabaseSync`) em Node.js 24 LTS como Driver SQLite

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` — ver [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md) |
| **Date** | `2026-12-22` |

**Context:** `R1` e `R2` requerem SQLite WAL + CAS + FTS5 em Windows 11 sem quebrar instalações por falta de MSVC/C++ Build Tools (`node-gyp`).

**Choice:** Padronizar `node:sqlite` (`DatabaseSync`) com `engines.node >= 24.0.0`, testado no `aether doctor --json` via `:memory:`.

**Rationale:** Probe empírico local em Node `v24.19.0` (Windows 11) confirmou **SQLite `3.53.3`**, **FTS5 operacional** e **zero `ExperimentalWarning` em `stderr`**. Documentação oficial (Context7 `/websites/nodejs_latest-v24_x_api`) confirma `defensive: true`, `enableForeignKeyConstraints: true` e `timeout` nativos.

**Alternatives Rejected:**
1. `better-sqlite3` (risco de compilação nativa no Windows 11; reservado como contingência atrás de port no `R1`).
2. `sql.js` (sem WAL real em disco nem semântica multi-processo de CAS).

**Consequences:** Zero dependências nativas no `package.json`; instalação rápida e determinística em Windows 11 e Linux.

---

### Decision 3: Parsing Nativo de CLI com `node:util` `parseArgs`

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |

**Context:** A CLI precisa ter cold start `< 500ms` (meta prática `< 100ms`), zero interpolação de shell e superfície mínima de dependências.

**Choice:** Usar `parseArgs` de `node:util` com `strict: true` e `allowPositionals: true`, passando `argv` explicitamente para a função pura `runCli(argv, io)`.

**Rationale:** Built-in do Node 24 LTS, tipagem estrita imediata, zero risco de supply-chain e testabilidade total injetando streams em memória (`stdout`/`stderr`) sem precisar spawnar subprocesso em cada teste unitário (subprocesso real fica para smoke tests de CLI).

**Alternatives Rejected:**
1. `commander` / `yargs` / `oclif` (overhead desnecessário para 3 subcomandos no R0 e até ~13 no produto final).

**Consequences:** Um pequeno helper de dispatch declarativo por subcomando (~40 linhas) com controle absoluto sobre mensagens de erro em JSON no `stderr`.

---

### Decision 4: ESM Nativo (`NodeNext`) e TypeScript Strict Máximo

| Attribute | Value |
| :--- | :--- |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |

**Context:** Node.js `v24.19.0`, `Vitest` e `fast-check` operam melhor em ESM puro; o `DEFINE` exige `strict: true`, `noUncheckedIndexedAccess: true` e `exactOptionalPropertyTypes: true`.

**Choice:** `package.json` com `"type": "module"`, `"bin": { "aether": "./dist/cli/bin.js" }`; `tsconfig.json` com `"target": "ES2023"`, `"module": "NodeNext"`, `"moduleResolution": "NodeNext"`, `"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`, `"verbatimModuleSyntax": true` e `"outDir": "dist"`. Para leitura de `manifest.yaml` em `describe`, preferir não adicionar parser YAML em runtime (ou usar metadados espelhados/gerados em TypeScript + `yaml` mínimo apenas se necessário — decisão de zero-parser extra: `src/contracts/manifest.ts` é a fonte compilada ou `yaml` leve dev-verified; adotaremos `yaml` apenas se for ler `manifest.yaml` dinamicamente no runtime; **recomendação:** incluir `yaml` como única dependência de runtime além de `ajv` e `ajv-formats` para manter `manifest.yaml` como *single source of truth*, sem duplicar valores).

**Rationale:** Config over code (`design-agent.md` principle) e tipagem rigorosa desde o commit zero.

**Alternatives Rejected:**
1. CommonJS (`require`) — gera atrito com Vitest e libs ESM modernas.
2. Rodar `.ts` via strip-types direto em produção sem `dist/` — quebra portabilidade `bin` para harnesses e ignora erros de tipo em runtime.

**Consequences:** Imports internos em TS usam extensão `.js` (padrão `NodeNext`), e `npm run build` compila para `dist/`.

---

## File Manifest

| # | File | Action | Purpose | Agent | Dependencies |
| :---: | :--- | :--- | :--- | :--- | :--- |
| 1 | `.gitignore` | Create | Ignorar `node_modules/`, `dist/`, `*.sqlite*`, cobertura e temporários | (general) | None |
| 2 | `package.json` | Create | Manifesto npm ESM (`engines.node >= 24`, scripts `build`, `typecheck`, `test`, `test:conformance`, `test:property`, `verify:r0`, deps `ajv`, `ajv-formats`, `yaml`, devDeps `typescript`, `@types/node`, `vitest`, `fast-check`) | (general) | None |
| 3 | `tsconfig.json` | Create | Configuração TypeScript strict (`NodeNext`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `verbatimModuleSyntax`) | (general) | 2 |
| 4 | `vitest.config.ts` | Create | Configuração Vitest ESM em ambiente `node` | `@test-generator` | 2, 3 |
| 5 | `manifest.yaml` | Create | Manifesto declarativo do Aether (nome, versão, capacidades R0–R5, schemas, exit codes, requisitos runtime) | `@data-contracts-engineer` | None |
| 6 | `contracts/r05.envelope.v1.schema.json` | Create | Envelope comum `R05` local (`schema`, `cli_version`, `request_id`, `producer`, `scope`, `outcome`, `timestamp`, `artifact_ref`) | `@data-contracts-engineer` | None |
| 7 | `contracts/aether.context-request.v1.schema.json` | Create | Contrato `aether.ContextRequest/v1` (scope, `model_profile`, `required_refs`, `expected_revision`) | `@data-contracts-engineer` | 6 |
| 8 | `contracts/aether.context-projection.v1.schema.json` | Create | Contrato `aether.ContextProjection/v1` (`window_state`, `budget`, `admitted_items`, `omissions`, `cache_prefix_intact`) | `@data-contracts-engineer` | 6 |
| 9 | `contracts/aether.hook-envelope.v1.schema.json` | Create | Contrato `aether.HookEnvelope/v1` para os 6 eventos lógicos de harness | `@data-contracts-engineer` | 6 |
| 10 | `contracts/aether.metric-event.v1.schema.json` | Create | Contrato `aether.MetricEvent/v1` append-only com suporte explícito a `"UNKNOWN"` | `@data-contracts-engineer` | 6 |
| 11 | `contracts/external/themis.task-handoff.v3.schema.json` | Create | Schema de fronteira `themis.TaskHandoff/v3` (`L0`, `write_scope`, revisão) | `@data-contracts-engineer` | 6 |
| 12 | `contracts/external/themis.task-authorization.v3.schema.json` | Create | Schema de fronteira `themis.TaskAuthorization/v3` (escopo, revisão, status ativo/revogado) | `@data-contracts-engineer` | 6 |
| 13 | `contracts/external/metis.contribution.v1.schema.json` | Create | Schema de fronteira `metis.Contribution/v1` (origem, vigência, revisão, flag `untrusted_data`) | `@data-contracts-engineer` | 6 |
| 14 | `contracts/external/logos.ontology-projection.v1.schema.json` | Create | Schema de fronteira `logos.OntologyProjection/v1` (contrato aprovado vs. estado observado) | `@data-contracts-engineer` | 6 |
| 15 | `src/contracts/exit-codes.ts` | Create | Constante `EXIT_CODES`, `DomainDecisionError`, `ProcessError`, `formatProcessError()` e helper `redaction` básico | `@data-contracts-engineer` | 2, 3 |
| 16 | `src/contracts/registry.ts` | Create | Registro e carregamento seguro dos 9 JSON Schemas em `contracts/` e metadados de `manifest.yaml` | `@data-contracts-engineer` | 5, 6–14, 15 |
| 17 | `src/contracts/validator.ts` | Create | `ContractValidator` usando `Ajv2020` strict + `ajv-formats` + checagem antecipada de versão de schema | `@data-contracts-engineer` | 15, 16 |
| 18 | `src/cli/commands/doctor.ts` | Create | Implementação de `aether doctor --json` (probe `node:sqlite`/FTS5 em `:memory:`, Node LTS, compilação dos 9 schemas) | (general) | 15, 16, 17 |
| 19 | `src/cli/commands/describe.ts` | Create | Implementação de `aether describe --json` (comandos, schemas, exit codes a partir de `manifest.yaml` + registry) | (general) | 15, 16 |
| 20 | `src/cli/commands/contracts-validate.ts` | Create | Implementação de `aether contracts validate <file> --schema <id> --json` com *path guard* e exit code `2` | (general) | 15, 16, 17 |
| 21 | `src/cli/index.ts` | Create | Função pura `runCli(argv, io)` usando `node:util` `parseArgs`, roteamento determinístico e separação estrita `stdout`/`stderr` | (general) | 15, 18, 19, 20 |
| 22 | `src/cli/bin.ts` | Create | Entrypoint executável `#!/usr/bin/env node` chamando `runCli(process.argv.slice(2), realIo)` e definindo `process.exitCode` | (general) | 21 |
| 23 | `tests/fixtures/generate-fixtures.ts` | Create | Script/factory determinístico (semente fixa, zero random) para materializar logs `>= 25.000` tokens (`pytest`, `tsc`, `git`) sem inflar diffs manuais | `@test-generator` | 2 |
| 24 | `tests/fixtures/contracts/valid/` | Create | 9 fixtures positivas (`*.valid.json`), uma por schema (`r05.Envelope`, 4 `aether.*`, 4 `external/*`) | `@test-generator` | 6–14 |
| 25 | `tests/fixtures/contracts/invalid/` | Create | `>= 18` fixtures negativas (`>= 2` por schema: campo obrigatório ausente, tipo/versão incompatível ou propriedade extra proibida) | `@test-generator` | 6–14 |
| 26 | `tests/fixtures/sessions/session-pressure-01.json` e `session-revocation-02.json` | Create | 2 traces determinísticos de sessão (pressão progressiva `L0–L3` e cenário de revogação de autorização para `R1`/`R2`/`R4`) | `@test-generator` | 6–14 |
| 27 | `tests/conformance/schemas.test.ts` | Create | `AT-003`, `AT-004`, `AT-005`: compilação strict `Ajv2020`, `100%` positivas aprovadas, `100%` negativas e versões desconhecidas rejeitadas com exit `2` | `@test-generator` | 17, 24, 25 |
| 28 | `tests/unit/exit-codes.test.ts` | Create | `AT-007` e `AT-010`: cobertura dos 6 exit codes (`0/2/3/4/5/6`), separação erro vs. decisão e checagem estática de isolamento entre CLIs do Olimpo | `@test-generator` | 15, 2 |
| 29 | `tests/unit/cli.test.ts` | Create | `AT-001`, `AT-002`, `AT-006`: testes de `doctor`, `describe`, `contracts validate`, pureza de `stdout`/`stderr`, tempo `< 500ms` e smoke via subprocesso `node dist/cli/bin.js` | `@test-generator` | 21, 22, 24, 25 |
| 30 | `tests/unit/fixtures-integrity.test.ts` | Create | `AT-008`: valida que os 3 logs (`pytest`, `tsc`, `git`) têm `>= 25.000` tokens estimados, traceback/erro, paths e exit code explícito, e que os 2 traces são JSON válidos | `@test-generator` | 23, 26 |
| 31 | `tests/property/envelope.property.test.ts` | Create | `AT-009`: propriedades `fast-check` (`>= 100` runs) — remoção de qualquer campo obrigatório do `r05.Envelope/v1` falha; round-trip JSON preserva validação e igualdade | `@test-generator` | 17 |

**Total Files / Fixture Sets:** `31` entradas no manifest (incluindo os 9 schemas, 8 módulos `src/` e 5 suítes de teste).
*(Nota: `tests/fixtures/outputs/{pytest-fail,tsc-fail,git-diff}.log` serão gerados deterministicamente por `tests/fixtures/generate-fixtures.ts` e verificados em `tests/unit/fixtures-integrity.test.ts`.)*

---

## Implementation Chunks

> **Chunking Topology:** 4 chunks mínimos, progressivos e independentemente verificáveis. Chunk 1 estabelece o repositório Git e a fundação compilável.

### Chunk 1: Environment, Git & Project Foundation
- **Files:** 1, 2, 3, 4, 5 (`.gitignore`, `package.json`, `tsconfig.json`, `vitest.config.ts`, `manifest.yaml`) + `git init` em `c:\Users\sebas\Documents\projetos\olimpo\aether`.
- **Verification:** `git status` confirma repo próprio; `npm install` conclui sem erros nativos; `npm run typecheck` passa com `0` erros.

### Chunk 2: JSON Schema `2020-12` Contracts (`contracts/`)
- **Files:** 6–14 (`r05.envelope.v1`, 4 schemas `aether.*`, 4 schemas `external/*`).
- **Verification:** todos os 9 arquivos são JSON válidos declarando `$schema: "https://json-schema.org/draft/2020-12/schema"` e `additionalProperties: false` nos objetos fechados.

### Chunk 3: Contracts Runtime & Deterministic CLI (`src/`)
- **Files:** 15–22 (`exit-codes.ts`, `registry.ts`, `validator.ts`, `doctor.ts`, `describe.ts`, `contracts-validate.ts`, `cli/index.ts`, `cli/bin.ts`).
- **Verification:** `npm run build` compila limpo para `dist/`; `node dist/cli/bin.js doctor --json` e `describe --json` retornam exit `0` com JSON único válido em `stdout` e `stderr` vazio em `< 500ms`.

### Chunk 4: Canonical Fixtures, Conformance, Unit & Property Tests (`tests/`)
- **Files:** 23–31 (gerador + logs `>= 25k` tokens, fixtures válidas/inválidas, 2 traces de sessão, 5 suítes Vitest/`fast-check`).
- **Verification:** `npm run verify:r0` (`tsc --noEmit` + conformance + unit + property + smoke CLI) retorna exit `0` com `100%` dos testes `AT-001..AT-010` aprovados.

---

## Agent Assignment Rationale

> Alinhado ao catálogo real de 63 especialistas do AgentSpec (`rules/routing.json`):

| Agent | Files Assigned | Why This Agent |
| :--- | :--- | :--- |
| `@data-contracts-engineer` | 5, 6–14, 15–17 | Especialista em contratos, versionamento de schema, governança produtor-consumidor e taxonomia de validação |
| `@test-generator` | 4, 23–31 | Especialista em fixtures determinísticas, suítes de conformidade, testes unitários/negativos e property-based testing |
| `(general)` | 1–3, 18–22 | O catálogo do AgentSpec não possui especialista dedicado a TypeScript/Node.js CLI; o `/build` implementa diretamente apoiado pelas decisões validadas no Context7 MCP |

---

## Code Patterns

### Pattern 1: `src/contracts/exit-codes.ts`

```ts
export const EXIT_CODES = {
  OK: 0,
  INVALID_SCHEMA_OR_ARGS: 2,
  BLOCKED_REQUIRED_CONTEXT: 3,
  CAS_REVISION_CONFLICT: 4,
  PROVIDER_UNAVAILABLE: 5,
  OPERATIONAL_FAILURE: 6,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
export type ExitCodeName = keyof typeof EXIT_CODES;

export class DomainDecisionError extends Error {
  readonly exitCode: typeof EXIT_CODES.BLOCKED_REQUIRED_CONTEXT | typeof EXIT_CODES.CAS_REVISION_CONFLICT;
  readonly code: ExitCodeName;
  readonly payload: Record<string, unknown>;

  constructor(
    exitCode: typeof EXIT_CODES.BLOCKED_REQUIRED_CONTEXT | typeof EXIT_CODES.CAS_REVISION_CONFLICT,
    code: ExitCodeName,
    message: string,
    payload: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainDecisionError';
    this.exitCode = exitCode;
    this.code = code;
    this.payload = payload;
  }
}

export class ProcessError extends Error {
  readonly exitCode:
    | typeof EXIT_CODES.INVALID_SCHEMA_OR_ARGS
    | typeof EXIT_CODES.PROVIDER_UNAVAILABLE
    | typeof EXIT_CODES.OPERATIONAL_FAILURE;
  readonly code: ExitCodeName;
  readonly details?: readonly Record<string, unknown>[];

  constructor(
    exitCode:
      | typeof EXIT_CODES.INVALID_SCHEMA_OR_ARGS
      | typeof EXIT_CODES.PROVIDER_UNAVAILABLE
      | typeof EXIT_CODES.OPERATIONAL_FAILURE,
    code: ExitCodeName,
    message: string,
    details?: readonly Record<string, unknown>[],
  ) {
    super(message);
    this.name = 'ProcessError';
    this.exitCode = exitCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export const SECRET_KEY_PATTERN = /(token|secret|password|api[_-]?key|authorization)/i;

export function redactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SECRET_KEY_PATTERN.test(k) ? '[REDACTED]' : redactValue(v);
    }
    return out;
  }
  return value;
}
```

### Pattern 2: `src/contracts/validator.ts` (`Ajv2020` Strict + Checagem Prévia de Versão)

```ts
import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { EXIT_CODES, ProcessError } from './exit-codes.js';
import type { SchemaRegistry } from './registry.js';

export interface ValidationIssue {
  readonly instancePath: string;
  readonly keyword: string;
  readonly message: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly schemaId: string;
  readonly errors: readonly ValidationIssue[];
}

export class ContractValidator {
  private readonly ajv: Ajv2020;
  private readonly registry: SchemaRegistry;

  constructor(registry: SchemaRegistry) {
    this.registry = registry;
    this.ajv = new Ajv2020({
      strict: true,
      allErrors: true,
      validateFormats: true,
    });
    // ajv-formats typed as CJS default; callable under ESM NodeNext
    (addFormats as unknown as (instance: Ajv2020) => void)(this.ajv);

    for (const entry of registry.list()) {
      this.ajv.addSchema(entry.schema, entry.id);
    }
  }

  validate(schemaId: string, payload: unknown): ValidationResult {
    const entry = this.registry.get(schemaId);
    if (!entry) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Schema não registrado ou versão não suportada: ${schemaId}`,
        [{ received: schemaId, supported: this.registry.list().map((s) => s.id) }],
      );
    }

    if (
      payload !== null &&
      typeof payload === 'object' &&
      'schema' in payload &&
      typeof (payload as { schema: unknown }).schema === 'string' &&
      (payload as { schema: string }).schema !== schemaId
    ) {
      const received = (payload as { schema: string }).schema;
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Incompatibilidade de versão/schema: esperado ${schemaId}, recebido ${received}`,
        [{ expected: schemaId, received }],
      );
    }

    const validateFn = this.ajv.getSchema(schemaId);
    if (!validateFn) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha interna ao recuperar validador compilado: ${schemaId}`,
      );
    }

    const valid = Boolean(validateFn(payload));
    const errors: ValidationIssue[] = (validateFn.errors ?? []).map((e: ErrorObject) => ({
      instancePath: e.instancePath,
      keyword: e.keyword,
      message: e.message ?? 'Erro de validação',
    }));

    return { valid, schemaId, errors };
  }
}
```

### Pattern 3: `src/cli/index.ts` (Dispatcher Puro Injetável)

```ts
import { parseArgs } from 'node:util';
import { EXIT_CODES, DomainDecisionError, ProcessError, type ExitCode } from '../contracts/exit-codes.js';

export interface CliIO {
  readonly writeStdout: (chunk: string) => void;
  readonly writeStderr: (chunk: string) => void;
}

export async function runCli(argv: readonly string[], io: CliIO): Promise<ExitCode> {
  try {
    const command = argv[0];
    if (command === 'doctor') {
      const { values } = parseArgs({
        args: argv.slice(1) as string[],
        options: { json: { type: 'boolean', default: false } },
        strict: true,
        allowPositionals: false,
      });
      // ... runDoctor({ json: values.json })
      void values;
      return EXIT_CODES.OK;
    }
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Comando desconhecido ou ausente: ${command ?? '(nenhum)'}`,
    );
  } catch (err: unknown) {
    if (err instanceof DomainDecisionError) {
      io.writeStdout(`${JSON.stringify(err.payload)}\n`);
      return err.exitCode;
    }
    if (err instanceof ProcessError) {
      io.writeStderr(
        `${JSON.stringify({
          code: err.code,
          exit_code: err.exitCode,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        })}\n`,
      );
      return err.exitCode;
    }
    const message = err instanceof Error ? err.message : String(err);
    io.writeStderr(
      `${JSON.stringify({
        code: 'OPERATIONAL_FAILURE',
        exit_code: EXIT_CODES.OPERATIONAL_FAILURE,
        message,
      })}\n`,
    );
    return EXIT_CODES.OPERATIONAL_FAILURE;
  }
}
```

### Pattern 4: `manifest.yaml`

```yaml
name: aether
cli_version: 0.1.0
ecosystem: olimpo
contract_standard: r05.local.v1
json_schema_draft: "https://json-schema.org/draft/2020-12/schema"
runtime:
  node_min: "24.0.0"
  sqlite_driver: "node:sqlite"
  determinism: "D3"
commands:
  active_r0:
    - id: doctor
      description: "Verifica ambiente Node LTS, node:sqlite/FTS5 e schemas carregados"
    - id: describe
      description: "Publica comandos, versões de schema e tabela canônica de exit codes"
    - id: "contracts validate"
      description: "Valida arquivo JSON local contra schema registrado em contracts/"
  planned:
    - id: "context admit"
      round: R1
    - id: "output filter|offload|restore"
      round: R2
    - id: "window inspect|maintain"
      round: R2
    - id: "session checkpoint|restore"
      round: R4
    - id: "benchmark run"
      round: R4
    - id: "ctx read"
      round: R3
exit_codes:
  0: OK
  2: INVALID_SCHEMA_OR_ARGS
  3: BLOCKED_REQUIRED_CONTEXT
  4: CAS_REVISION_CONFLICT
  5: PROVIDER_UNAVAILABLE
  6: OPERATIONAL_FAILURE
```

---

## Data Flow

```text
Fluxo A — `aether doctor --json` / `aether describe --json`:
1. Processo recebe `argv` explícito (`["doctor", "--json"]`)
   │
   ▼
2. `runCli` faz parse strict via `node:util` `parseArgs`
   │
   ▼
3. `SchemaRegistry` carrega `manifest.yaml` e os 9 `.schema.json`
   │
   ▼
4. `doctor`: testa `node:sqlite` (`:memory:` + FTS5) e compila schemas no `Ajv2020` strict
   │
   ▼
5. Emite exatamente 1 JSON válido em `stdout`, `stderr` vazio, exit code `0`

Fluxo B — `aether contracts validate <file> --schema <id> --json`:
1. Resolve caminho e valida contra *path guard* (impede falha opaca / leitura inesperada)
   │
   ▼
2. Faz `JSON.parse` (erro sintático → exit `2` em `stderr`, `stdout` vazio)
   │
   ▼
3. `ContractValidator.validate(schemaId, payload)` verifica existência/versão de `schema` ANTES de validar corpo
   │
   ▼
4. Se válido → `stdout`: `{ valid: true, schema_id, errors: [] }`, exit `0`
   Se inválido → `stderr`: `{ code: "INVALID_SCHEMA_OR_ARGS", exit_code: 2, message, details: errors }`, `stdout` vazio, exit `2`
```

---

## Integration Points

| External System | Integration Type | Authentication |
| :--- | :--- | :--- |
| **Themis (`TaskHandoff/v3`, `TaskAuthorization/v3`)** | Fixtures locais JSON em `tests/fixtures/` + schema de fronteira em `contracts/external/` | N/A no R0 (sem chamada de rede ou import) |
| **Metis (`Contribution/v1`)** | Fixtures locais JSON em `tests/fixtures/` + schema de fronteira | N/A no R0 (tratado como dado não confiável) |
| **Logos (`OntologyProjection/v1`)** | Fixtures locais JSON em `tests/fixtures/` + schema de fronteira | N/A no R0 |
| **Olimpo (`R05` futuro)** | Envelope local `contracts/r05.envelope.v1.schema.json` pronto para promoção | N/A |

---

## Testing Strategy

| Test Type | ATs Cobertos | Files | Tools | Goal |
| :--- | :--- | :--- | :--- | :--- |
| **Conformance** | `AT-003`, `AT-004`, `AT-005` | `tests/conformance/schemas.test.ts` | Vitest + `Ajv2020` + `ajv-formats` | `100%` dos 9 schemas compilam strict; `100%` positivas passam; `100%` negativas e versões inválidas falham com exit `2` |
| **Unit (Exit Codes & Isolation)** | `AT-007`, `AT-010` | `tests/unit/exit-codes.test.ts` | Vitest | `100%` dos 6 exit codes testados; `0` imports cruzados com repos irmãos; `.git` próprio verificado |
| **Unit + Smoke (CLI)** | `AT-001`, `AT-002`, `AT-006` | `tests/unit/cli.test.ts` | Vitest + `node:child_process` (`execFile` sem shell) | JSON único em `stdout`, pureza de `stderr`, `< 500ms` cold start real |
| **Fixture Integrity** | `AT-008` | `tests/unit/fixtures-integrity.test.ts` | Vitest | `>= 3` logs `>= 25.000` tokens estimados com traceback/path/exit code; `>= 2` traces válidos |
| **Property-Based** | `AT-009` | `tests/property/envelope.property.test.ts` | Vitest + `fast-check` | `numRuns: 100` por propriedade (remoção de campo obrigatório sempre falha; round-trip JSON idempotente) |

---

## Error Handling

| Error Type | Handling Strategy | Retry? |
| :--- | :--- | :---: |
| Argumento desconhecido / flag inválida (`parseArgs`) | Capturado em `runCli`, mapeado para `ProcessError(EXIT_CODES.INVALID_SCHEMA_OR_ARGS)` → JSON em `stderr`, exit `2` | No |
| JSON malformado ou schema/versão incompatível | Exit `2`, diagnóstico estruturado em `stderr`, zero efeitos colaterais | No |
| `BLOCKED_REQUIRED_CONTEXT` / `CAS_REVISION_CONFLICT` | `DomainDecisionError` → JSON completo em `stdout`, `stderr` vazio, exit `3` / `4` | No (exige ação explícita) |
| `PROVIDER_UNAVAILABLE` | `ProcessError` → JSON em `stderr`, `stdout` vazio, exit `5` | Caller decides |
| Exceção inesperada / falha de I/O | `ProcessError(OPERATIONAL_FAILURE)` → JSON em `stderr` (sem vazar segredos), `stdout` vazio, exit `6` | No |

---

## Configuration

| Config Key | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `engines.node` (`package.json`) | semver range | `>=24.0.0` | Garante `node:sqlite` + FTS5 + zero `ExperimentalWarning` |
| `contractsDir` (`SchemaRegistry`) | string | `<pkgRoot>/contracts` | Diretório base dos 9 JSON Schemas (resolvido via `import.meta.url`) |
| `Ajv2020.strict` | boolean | `true` | Rejeita qualquer violação strict nos schemas |
| `Ajv2020.allErrors` | boolean | `true` | Reporta todos os erros de contrato de uma vez |
| `fc.assert.numRuns` | number | `100` | Iterações mínimas por propriedade em `fast-check` |

---

## Security Considerations

- **Zero interpolação de shell:** CLI e smoke tests usam exclusivamente `argv` explícito (`execFile` / `parseArgs`).
- **Path traversal / input guard:** `aether contracts validate <file>` valida que o caminho existe e é arquivo regular (rejeita diretórios/arquivos ausentes com exit `2`).
- **Redaction de diagnósticos:** helper `redactValue()` em `exit-codes.ts` mascara chaves sensíveis (`token`, `secret`, `password`, `api_key`, `authorization`) antes de serializar detalhes em `stderr`.
- **SQLite defensivo (`ADR-002`):** `defensive: true`, `enableForeignKeyConstraints: true` e `allowUnknownNamedParameters: false` configurados já no probe e no padrão de `R1`.
- **Dados externos não confiáveis:** `metis.Contribution/v1` e `logos.OntologyProjection/v1` carregam metadados explícitos de origem, revisão e escopo; nenhuma fixture concede acesso automático.

---

## Observability

| Aspect | Implementation |
| :--- | :--- |
| **Logging** | Sem logs soltos em `stdout`; diagnósticos estruturados em JSON exclusivamente em `stderr` nos exit codes `2/5/6` |
| **Metrics** | Schema `aether.MetricEvent/v1` definido e validado em `R0` (com suporte explícito a `"UNKNOWN"`), pronto para emissão em `R4` |
| **Health** | `aether doctor --json` expõe versão Node, versão CLI, disponibilidade `node:sqlite`/SQLite/FTS5 e lista/contagem dos schemas carregados |

---

## Revision History

| Version | Date | Author | Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-22` | `design-agent` | Especificação completa do Round 0 (`R0-CONTRACTS-CLI-FOUNDATION`): 31 arquivos em 4 chunks, 4 decisões (`ADR-001` e `ADR-002` publicados em `design/`), Context7 MCP validado (`Ajv2020`, `Node 24 node:sqlite`, `Vitest`, `fast-check`) e probe local SQLite `3.53.3` + FTS5. |
| `1.1` | `2026-12-22` | `ship-agent` | Shipped e arquivado após `/validate` PASS (`96.91/100`); tags `r0-contracts-cli-foundation` e `v0.1.0-r0`. |

---

## Next Step

Arquivado em `.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION/`.
