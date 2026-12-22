# ADR-001: Envelope Comum `R05` Local, JSON Schema `2020-12` (`Ajv2020` Strict) e Taxonomia de Exit Codes

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-001` |
| **Status** | `Accepted` |
| **Date** | `2026-12-22` |
| **Round** | `R0-CONTRACTS-CLI-FOUNDATION` |
| **Deciders** | `design-agent` + aprovação arquitetural do usuário (Brainstorm Q2) |
| **Validação Externa** | Context7 MCP (`/ajv-validator/ajv`) + KB `data-quality/patterns/schema-validation.md` |

---

## Contexto

O ecossistema **Olimpo (`v0.2`)** ainda não congelou formalmente o protocolo compartilhado `R05` (identidade, escopo, referência, provider, versão, resposta e erro), mas exige que o **Aether** possa evoluir de forma independente (`F1-A`) sem criar dependência de implementação nem esperar releases coordenados (`R01`, `R03`, Gates V9).

Além disso, a CLI `aether` precisa operar de forma determinística (`D3`) em pipelines e hooks de hosts (OpenCode, Antigravity, GitHub Copilot), onde qualquer ambiguidade entre **erro de processo**, **erro de contrato/uso** e **decisão de domínio**, ou qualquer ruído de log em `stdout`, quebra consumidores automatizados.

---

## Decisão

### 1. Motor de Validação de Contratos: JSON Schema Draft `2020-12` + `Ajv2020` Strict

- Todos os contratos em `contracts/` usam `$schema: "https://json-schema.org/draft/2020-12/schema"` e `additionalProperties: false` nos objetos fechados de contrato.
- A validação em runtime usa **`Ajv2020`** importado de `"ajv/dist/2020.js"` com:
  ```ts
  import { Ajv2020 } from 'ajv/dist/2020.js';
  import addFormats from 'ajv-formats';

  const ajv = new Ajv2020({
    strict: true,
    allErrors: true,
    validateFormats: true,
  });
  addFormats(ajv);
  ```
- **Nota ESM / `NodeNext` (validada via Context7):** `lib/2020.ts` do Ajv exporta explicitamente `export class Ajv2020` além de `export default Ajv2020`. Usar o *named export* `{ Ajv2020 }` evita divergências entre CommonJS interop e ESM strict sob `moduleResolution: "NodeNext"`.
- A versão do pacote `ajv` deve permanecer alinhada com a dependência interna de `ajv-formats` (conforme aviso oficial da documentação do Ajv sobre `instanceof` checks).

### 2. Envelope Comum `r05.Envelope/v1` (Local em `contracts/`)

Todos os payloads de fronteira compartilham (por composição ou `$ref` ao meta-schema local) os seguintes campos obrigatórios:

| Campo | Tipo | Restrição | Finalidade |
| :--- | :--- | :--- | :--- |
| `schema` | `string` | `pattern: "^[a-z][a-z0-9-]*\\.[A-Z][A-Za-z0-9]*/v[1-9][0-9]*$"` | Identificador canônico com major version explícita |
| `cli_version` | `string` | SemVer | Versão da CLI produtora |
| `request_id` | `string` | `minLength: 1` | Correlação fim-a-fim |
| `producer` | `string` | `minLength: 1` (`aether`, `themis`, `metis`, `logos`, `fixture`, etc.) | Autoridade emissora |
| `scope` | `object` | Obrigatório: `workspace_id`, `project_id`, `role` (`additionalProperties: false`) | Isolamento contra vazamento cross-project |
| `outcome` | `object` | `oneOf` estrito por `kind`: `"ok"`, `"domain_decision"` ou `"process_error"` | Impede misturar erro de processo com decisão de domínio |
| `timestamp` | `string` | `format: "date-time"` (ISO-8601 UTC) | Auditoria e linhagem |
| `artifact_ref` | `object` (opcional) | `uri`, `revision`, `digest` (`^sha256:[0-9a-f]{64}$`) | Proveniência verificável |

### 3. Checagem Antecipada de Versão de Schema

Antes de executar qualquer lógica de domínio ou efeito colateral, o validador inspeciona o campo `schema` do payload:
- Se `schema` estiver ausente, malformado ou não registrado no `SchemaRegistry` local (ex.: `aether.ContextRequest/v99`), a operação falha imediatamente com exit code `2` (`INVALID_SCHEMA_OR_ARGS`) e mensagem discriminando `received` vs. `supported`.

### 4. Taxonomia Canônica de Exit Codes e Separação `stdout` / `stderr`

| Exit Code | Código Simbólico | Categoria | `stdout` (modo `--json`) | `stderr` |
| :---: | :--- | :--- | :--- | :--- |
| `0` | `OK` | Sucesso | Exatamente **1** documento JSON válido | Vazio (`0` bytes) |
| `2` | `INVALID_SCHEMA_OR_ARGS` | Erro de contrato / uso | Vazio (`0` bytes) | **1** JSON estruturado de erro (`code`, `exit_code`, `message`, `details?`) |
| `3` | `BLOCKED_REQUIRED_CONTEXT` | Decisão de domínio | **1** JSON válido (`outcome.kind: "domain_decision"`) | Vazio (`0` bytes) |
| `4` | `CAS_REVISION_CONFLICT` | Decisão de domínio | **1** JSON válido (`outcome.kind: "domain_decision"`) | Vazio (`0` bytes) |
| `5` | `PROVIDER_UNAVAILABLE` | Erro de dependência | Vazio (`0` bytes) | **1** JSON estruturado de erro (`code`, `exit_code`, `message`, `details?` com `provider`) |
| `6` | `OPERATIONAL_FAILURE` | Erro de processo / I/O | Vazio (`0` bytes) | **1** JSON estruturado de erro (`code`, `exit_code`, `message`, `details?`) |

> **Regra de ouro:** pipes downstream (`aether ... --json | jq ...`) nunca correm risco de interpretar um stack trace ou erro de uso como payload válido; decisões legítimas de domínio (`3` e `4`) entregam envelope JSON completo e auditável em `stdout`.

---

## Alternativas Rejeitadas

1. **Aguardar congelamento externo do `R05` no Olimpo antes do Round 0:** rejeitada porque violaria o Gate V9 (nenhuma dependência bloqueante para iniciar o MVP F1-A do Aether).
2. **Emitir erros de processo/uso em `stdout`:** rejeitada porque mistura canais de controle e dados, quebrando consumidores POSIX/JSON e violando a Seção 3 do `Olimpo v0.2` (*"stdout em modo máquina reservado ao resultado JSON; stderr para diagnósticos"*).
3. **Usar JSON Schema draft-07 ou validação manual com `if`/`typeof`:** rejeitada porque a Arquitetura `v0.4` fixa JSON Schema `2020-12` + Ajv para interoperabilidade entre Python (`Themis`, `Metis`, `Logos`) e TypeScript (`Aether`, `Atlas`).

---

## Consequências

- **Benefícios:** validação estrita e compilada com zero ambiguidade; interoperabilidade imediata com Python/TS via JSON Schema `2020-12`; testes *property-based* (`fast-check`) diretos sobre o envelope; separação limpa entre erro de processo e decisão de domínio.
- **Trade-offs aceitos:** quando o Olimpo congelar oficialmente o `R05`, será necessária uma rodada pontual de reconciliação (mapeamento ou promoção direta dos schemas de `contracts/r05.envelope.v1.schema.json`).
- **Ações decorrentes:** implementar `src/contracts/exit-codes.ts`, `src/contracts/registry.ts`, `src/contracts/validator.ts`, `contracts/*.schema.json` e `tests/conformance/schemas.test.ts` no Round 0.
