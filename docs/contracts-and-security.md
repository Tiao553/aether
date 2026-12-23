# Contratos e Segurança

## Inventário dos 9 Contratos JSON Schema Draft `2020-12`

Todos os schemas em `contracts/` usam `$schema: https://json-schema.org/draft/2020-12/schema`, **`additionalProperties: false`** e validação strict via `Ajv2020` + `ajv-formats` (`['date-time', 'uri']`). Qualquer divergência de versão falha com **exit `2`** antes de qualquer efeito colateral.

| ID Canônico | Arquivo | Fluxo (`Produtor → Consumidor`) | Papel |
| :--- | :--- | :--- | :--- |
| `r05.Envelope/v1` | `contracts/r05.envelope.v1.schema.json` | `any → olimpo` | Envelope comum local (identidade, escopo, referência, versão e digest) |
| `aether.ContextRequest/v1` | `contracts/aether.context-request.v1.schema.json` | `harness → aether` | Requisição de admissão (`request_id`, `session_id`, `scope`, `model_profile`, `required_refs`, `expected_revision`) |
| `aether.ContextProjection/v1` | `contracts/aether.context-projection.v1.schema.json` | `aether → harness` | Resposta de admissão (`status`, `revision`, `window_state`, `budget`, `admitted_items`, `omissions`) |
| `aether.HookEnvelope/v1` | `contracts/aether.hook-envelope.v1.schema.json` | `harness → aether` | Envelope reservado para hooks de ciclo de vida (`R5`) |
| `aether.MetricEvent/v1` | `contracts/aether.metric-event.v1.schema.json` | `aether → telemetry` | Evento de telemetria append-only (`R4`, NDJSON/OTel) |
| `themis.TaskHandoff/v3` | `contracts/external/themis.task-handoff.v3.schema.json` | `themis → aether` | Fonte protegida de `L0` (`write_scope`, `objective`, `acceptance_criteria`) |
| `themis.TaskAuthorization/v3` | `contracts/external/themis.task-authorization.v3.schema.json` | `themis → aether` | Contrato de autorização para revalidação em `restore` (`R4`) |
| `metis.Contribution/v1` | `contracts/external/metis.contribution.v1.schema.json` | `metis → aether` | Contribuição federada em `L1`/`L2` com `validity` e `untrusted_data` |
| `logos.OntologyProjection/v1` | `contracts/external/logos.ontology-projection.v1.schema.json` | `logos → aether` | Projeção semântica delimitada em `L1`/`L2` com proveniência |

---

## Modelo de Ameaças e Controles Implementados

| Ameaça / Risco | Controle Implementado | Localização |
| :--- | :--- | :--- |
| **Prompt injection / promoção indevida a `L0`** | `enforceLayerTrust()` bloqueia promoção de artefatos externos a `L0`; `FixtureCandidatesProvider` força `untrusted_data: true` mesmo que o JSON traga `false`; itens `validity: "revoked"` são omitidos. | `src/domain/layers.ts`, `src/application/discover.ts`, `src/adapters/fixture-providers/fixture-providers.ts` |
| **Vazamento *cross-workspace* / *cross-project*** | Dupla barreira de escopo (`workspace_id` + `project_id`) em `discover` e `SqliteStorePort`. Mensagens de erro nunca vazam conteúdo ou revisão de outro projeto. | `src/application/discover.ts`, `src/adapters/sqlite/sqlite-store.ts` |
| **Path traversal e escape cross-drive (Windows)** | `assertPathWithinRoot()` verifica tanto `rel.startsWith('..')` quanto `isAbsolute(rel)` antes de ler qualquer schema. | `src/contracts/registry.ts` |
| **Exaustão de memória (DoS local)** | Cap explícito de **`10 MiB`** (`10485760` bytes) em `contracts validate`, arquivo de requisição, `stdin` (`readStdinWithCap`) e arquivos de candidatos/fixtures. | `src/cli/bin.ts`, `src/cli/commands/context-admit.ts`, `src/adapters/fixture-providers/fixture-providers.ts` |
| **Vazamento de segredos em logs / `stderr`** | `redactValue()` e `redactMessage()` aplicam `SECRET_KEY_PATTERN` (inclusive em folhas `string` planas), com proteção contra referências circulares (`WeakSet`) e chaves `__proto__`/`constructor`/`prototype`, preservando métricas `*tokens` (`active_tokens`, `used_tokens`, `lacuna_free_tokens`). | `src/contracts/exit-codes.ts` |
| **Injeção de SQL** | Queries parametrizadas com `allowUnknownNamedParameters: false`, `defensive: true`, `enableForeignKeyConstraints: true` e tabelas `STRICT`; zero interpolação SQL. | `src/adapters/sqlite/sqlite-store.ts`, `src/adapters/sqlite/schema.ts` |
| **Injeção de shell** | Invocação de CLI e testes usa `argv` explícito (`parseArgs` / `execFile`, nunca `shell: true`). | `src/cli/index.ts`, `scripts/run-gate.mjs` |
| **Acoplamento entre CLIs (Gate V9)** | Zero imports de `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`; `.git` próprio. | Validado por testes e revisão |
| **Commit acidental de segredos ou bancos WAL** | Hook local `aether-secret-scan` (`scripts/check-secrets.mjs`), `detect-private-key` e `.gitignore` (`*.db*`, `.aether/`). | `.pre-commit-config.yaml`, `.gitignore` |
