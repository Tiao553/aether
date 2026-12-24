# Contratos e Segurança (`v0.5.0-r3`)

## Inventário dos `14` Contratos JSON Schema Draft `2020-12`

Todos os schemas em `contracts/` usam `$schema: https://json-schema.org/draft/2020-12/schema`, **`additionalProperties: false`** e validação strict via `Ajv2020` + `ajv-formats` (`['date-time', 'uri']`). Os **`9` contratos R0** e os **`4` contratos R4.1** permanecem byte-a-byte intactos (com prova SHA-256 em `tests/conformance/`).

| ID Canônico | Arquivo | Fluxo (`Produtor → Consumidor`) | Origem |
| :--- | :--- | :--- | :---: |
| `r05.Envelope/v1` | `contracts/r05.envelope.v1.schema.json` | `any → olimpo` | `R0` (congelado) |
| `aether.ContextRequest/v1` | `contracts/aether.context-request.v1.schema.json` | `harness → aether` | `R0` (congelado) |
| `aether.ContextProjection/v1` | `contracts/aether.context-projection.v1.schema.json` | `aether` → `harness` | `R0` (congelado) |
| `aether.HookEnvelope/v1` | `contracts/aether.hook-envelope.v1.schema.json` | `harness → aether` | `R0` (congelado) |
| `aether.MetricEvent/v1` | `contracts/aether.metric-event.v1.schema.json` | `aether → telemetry` | `R0` (congelado) |
| `themis.TaskHandoff/v3` | `contracts/external/themis.task-handoff.v3.schema.json` | `themis → aether` | `R0` (congelado) |
| `themis.TaskAuthorization/v3` | `contracts/external/themis.task-authorization.v3.schema.json` | `themis → aether` | `R0` (congelado) |
| `metis.Contribution/v1` | `contracts/external/metis.contribution.v1.schema.json` | `metis → aether` | `R0` (congelado) |
| `logos.OntologyProjection/v1` | `contracts/external/logos.ontology-projection.v1.schema.json` | `logos → aether` | `R0` (congelado) |
| `aether.ChunkDescriptor/v1` | `contracts/aether.chunk-descriptor.v1.schema.json` | `aether → planner` | `R4.1` (aditivo) |
| `aether.ArtifactAdmissionPlan/v1` | `contracts/aether.artifact-admission-plan.v1.schema.json` | `aether → harness` | `R4.1` (aditivo) |
| `aether.MaterializedContext/v1` | `contracts/aether.materialized-context.v1.schema.json` | `aether → harness` | `R4.1` (aditivo) |
| `aether.ComparativeBenchmarkReport/v1` | `contracts/aether.comparative-benchmark-report.v1.schema.json` | `aether → telemetry` | `R4.1` (aditivo) |
| `aether.CtxReadResult/v1` | `contracts/aether.ctx-read-result.v1.schema.json` | `aether → harness` | `R3` (aditivo) |

> Em `aether.MaterializedContext/v1` e `aether.ComparativeBenchmarkReport/v1`, `cache_read` e `cache_write` são impostos via `const: "UNKNOWN"` até integração com hosts reais no `R5`.

---

## Modelo de Ameaças e Controles Implementados

| Ameaça / Risco | Controle Implementado | Localização |
| :--- | :--- | :--- |
| **Prompt injection / promoção indevida a `L0`** | `enforceLayerTrust()` bloqueia promoção de artefatos externos, `user_attachment` e slices `ctx://` a `L0`; `FixtureCandidatesProvider` força `untrusted_data: true`; detecção determinística de injection em `large-artifact.ts`. | `src/domain/{layers,relevance,large-artifact}.ts`, `src/adapters/ctx/ctx-provider.ts` |
| **Contexto obsoleto ou revogado com cache quente** | Reconciliação 7 estados com deleção transitiva BFS (`reconciliation.ts`), `restore` revalidando `TaskAuthorization/v3` + `checkpoint_digest` (mutex unificado em `cp.session_id`, `side_effects_replayed: 0`) e `--expected-git-rev` em `ctx read`. | `src/domain/{reconciliation,authorization}.ts`, `src/application/{restore,ctx-read}.ts` |
| **Vazamento *cross-workspace* / *cross-project* / *role*** | Isolamento `isScopeEqual` / `isExactScopeEqual` com resposta **exit `6` não-vazadora** idêntica para inexistente ou *cross-scope* (`admit`, `window`, `checkpoint`, `restore`, `mcp`). | `src/application/`, `src/adapters/sqlite/sqlite-store.ts` |
| **Path traversal, UNC e *dangling symlinks*/junctions (NTFS)** | `assertNotUncPath` e `assertNoSymlinkAncestors` (sem `existsSync()` antes de `lstatSync()`, capturando tanto symlinks vivos quanto quebrados mesmo com `O_NOFOLLOW === 0` no Windows) em `path-safety.ts`, `shared.ts`, `telemetry-ndjson.ts`, `context-admit`, `window`, `contracts-validate`, `ctx` e `fixture-providers`. | `src/contracts/path-safety.ts`, `src/cli/shared.ts`, `src/adapters/telemetry/telemetry-ndjson.ts` |
| **Superfície de ataque MCP** | Flag `--read-only` obrigatória (exit `2` se ausente), zero daemon, zero rede, exatamente 2 ferramentas (`ctx_read` e `output_restore` com `readOnlyHint: true`), `limit <= 50`, escopo/root fixados no startup, `1 MiB` frame cap, redação e `EPIPE` seguro. | `src/adapters/mcp/mcp-readonly-server.ts`, `src/cli/commands/mcp.ts` |
| **Exaustão de memória (DoS local)** | Caps rígidos: `10 MiB` (contratos, requisições, `stdin`, blobs), `2 MiB` (`ctx read`), `1 MiB` (MCP line), `8 MiB` (`rg` stdout), `20 MiB` (`seedSeenTelemetryEvents` streaming em lotes de `250`/tx) e caps FTS5 (`1024` chars / `32` termos). | `src/cli/`, `src/adapters/` |
| **Vazamento de segredos em logs / NDJSON / `stderr`** | `redactMessage()` e `redactValue()` (SSOT em `exit-codes.ts`) cobrem headers Auth/cookies/PEM/tokens e chaves prefixadas (`client_secret=`, `db_password=`, `aws_secret_access_key=`, `service_api_key=`, `oauth_access_token=`, `private_key=`), preservando métricas `*tokens`. Validação Ajv strict executada antes e depois da *redaction* no sink NDJSON. | `src/contracts/exit-codes.ts`, `src/adapters/telemetry/telemetry-ndjson.ts` |
| **Corrupção em rollback NTFS / escrita concorrente** | Blob Store same-volume `temp + fsync + rename` (retry bounded `EPERM`/`EBUSY`), `writeFileAtomicSync` em `benchmark --output`, `BEGIN IMMEDIATE` + rollback `db.isTransaction` e `.rollback.lock` cooperativo no fallback `truncateSync` Windows. | `src/adapters/blob/atomic-blob-store.ts`, `src/adapters/telemetry/telemetry-ndjson.ts`, `src/cli/shared.ts` |
| **Injeção de SQL e de shell** | Queries SQLite parametrizadas (`allowUnknownNamedParameters: false`, `defensive: true`, `STRICT`); subprocessos (`git`, `rg`, CLI gates) exclusivamente com `shell: false` e separador `--`. | `src/adapters/sqlite/sqlite-store.ts`, `src/adapters/ctx/` |
| **Supply chain e licenças** | `js-tiktoken`, `gpt-tokenizer` e `tree-sitter-wasm` estritamente em `devDependencies`; `web-tree-sitter` (`MIT`, `0` deps transitivas) em runtime; gate `verify:pack` garante `0` `.node`, `0` `tests/fixtures/`, `0` imports BPE/`tree-sitter-wasm` em `dist/`. Zero código `AGPL-3.0` (`DCP`) ou `BUSL-1.1` (`RTK`). | `package.json`, `scripts/verify-pack.mjs`, `design/SCIENTIFIC_REFERENCES_ASSESSMENT.md` |
| **Acoplamento entre CLIs (Gate V9)** | Zero imports de `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`; arquitetura hexagonal validada estaticamente. | `tests/unit/` |
| **Commit acidental de segredos ou bancos WAL** | Hook local `aether-secret-scan` (`scripts/check-secrets.mjs`), `detect-private-key`, `check-added-large-files` (`<= 500 KB`) e `.gitignore` (`*.db*`, `.aether/`). | `.pre-commit-config.yaml`, `.gitignore` |
