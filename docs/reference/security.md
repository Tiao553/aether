# Security

This page lists the threats Aether is designed against, the control that addresses each one, the size limits on its inputs, and what it does not protect you from.

Aether is a command-line tool that runs on your machine. It reads the files you point it at, writes a local SQLite database and a blob folder, and prints JSON. It has no daemon and no server of its own, apart from the optional read-only MCP server, which runs only while a client is connected. The threats below are the ones that matter for that setting: data that should not reach the prompt, stale or revoked context, data crossing project boundaries, unsafe file paths, and secrets in output.

## Trust levels

Every input falls into one of two groups:

- **Trusted** inputs are the Themis handoffs in your providers directory. Aether checks their schema and scope, and then uses them as given.
- **Untrusted** inputs are everything else: candidate files passed with `--candidates`, Metis contributions, Logos projections, any slice returned by `ctx read`, and user attachments. These carry `untrusted_data: true`, and they cannot be promoted to L0.

## Threats and controls

Each row names a threat, what Aether does about it, and the source files where the control lives, so you can read the code that enforces it.

| Threat | What Aether does | Where |
| :--- | :--- | :--- |
| Prompt injection, or untrusted text promoted into the stable L0 layer | Blocks promotion of external artifacts, user attachments and code slices into L0. Candidate files are always marked untrusted. A scan for injection patterns exists for large artifacts, but only `benchmark run` uses it today. | `src/domain/layers.ts`, `src/adapters/fixture-providers/fixture-providers.ts`, `src/domain/large-artifact.ts` |
| Stale or revoked context reused from a warm cache | Reconciliation removes revoked items and everything that depends on them. Restore checks the authorization and the checkpoint digest again before it returns anything. `ctx read` can require an expected Git revision. | `src/domain/reconciliation.ts`, `src/domain/authorization.ts`, `src/application/restore.ts`, `src/application/ctx-read.ts` |
| Data crossing workspace, project or role boundaries | Scope must match exactly. A session that does not exist and a session in another scope return exit 6 with the same message, so the caller cannot find out which sessions exist elsewhere. | `src/domain/layers.ts` (`isScopeEqual`), `src/domain/authorization.ts` (`isExactScopeEqual`), `src/adapters/sqlite/sqlite-store.ts` |
| Path traversal, UNC paths, and symbolic links or junctions | UNC paths are refused. Links are refused whether they are live or broken, and this is checked before any read or write. A path with `..` in it is refused with exit 2. | `src/contracts/path-safety.ts`, `src/cli/shared.ts` |
| Over-broad access through the MCP server | The server refuses to start without `--read-only`, which exits 2. It has no network access and no daemon, and it exposes exactly two tools, both marked read-only. The root and scope are fixed at startup. | `src/adapters/mcp/mcp-readonly-server.ts`, `src/cli/commands/mcp.ts` |
| Memory exhaustion from large inputs | Every input has a size cap. See the table below. | `src/cli/shared.ts`, `src/adapters/blob/atomic-blob-store.ts`, `src/adapters/ctx/`, `src/adapters/mcp/mcp-readonly-server.ts` |
| Secrets in messages, telemetry or errors | Messages and values are redacted before they are printed or written. Known token and key patterns, and keys with names such as `client_secret` or `private_key`, are replaced. Telemetry events are validated before and after redaction. | `src/contracts/exit-codes.ts` (`redactMessage`, `redactValue`), `src/adapters/telemetry/redactor.ts`, `src/adapters/telemetry/telemetry-ndjson.ts` |
| Corrupt blobs after a crash or a concurrent write | Blobs are written to a temporary file, flushed, and renamed into place on the same volume, with retries on Windows file locks. Database writes run in `BEGIN IMMEDIATE` transactions and roll back on error. | `src/adapters/blob/atomic-blob-store.ts`, `src/adapters/sqlite/sqlite-store.ts` |
| SQL or shell injection | SQL uses bound parameters, and the driver rejects unknown named parameters. Subprocesses, such as `git` and `rg`, run without a shell. | `src/adapters/sqlite/sqlite-store.ts`, `src/adapters/ctx/git-freshness.ts`, `src/adapters/ctx/ripgrep-search.ts` |
| Native code, or reference libraries, shipping in the installed package | Token-count reference libraries are development dependencies only. The package check fails if the package contains native `.node` files, or if the build output imports the token-count reference libraries or the `tree-sitter-wasm` package. | `package.json`, `scripts/verify-pack.mjs` |
| Committing secrets or database files | A pre-commit hook scans for secrets and private keys, and another blocks files over 500 KB. `.gitignore` excludes database files and the `.aether/` folder. | `.pre-commit-config.yaml`, `.gitignore` |

The hook that scans for secrets is described in [Contributing](../project/contributing.md#pre-commit-hooks). The design record for the code-reading and MCP controls is [ADR-009](https://github.com/Tiao553/aether/blob/master/design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md), which is written in Portuguese.

## Size limits

These limits protect memory and disk use. A request over a limit is refused before it is processed.

| Input | Limit | Where it is set |
| :--- | :--- | :--- |
| Request, output, contract or stdin input to the CLI | 10 MiB | `src/cli/shared.ts` (`MAX_CLI_INPUT_BYTES`) |
| One blob stored by the output store | 10 MiB | `src/adapters/blob/atomic-blob-store.ts` |
| Candidate file or provider fixture file | 10 MiB per file | `src/adapters/fixture-providers/fixture-providers.ts` |
| Provider fixtures read in total | 100 files and 20 MiB in total | `src/adapters/fixture-providers/fixture-providers.ts` |
| Source file read by `ctx read` | 2 MiB | `src/adapters/ctx/uri-parser.ts` |
| One line of MCP input | 1 MiB | `src/adapters/mcp/mcp-readonly-server.ts` |
| Output captured from `rg` | 8 MiB | `src/adapters/ctx/ripgrep-search.ts` |
| Existing telemetry file read when seeding `benchmark run` | 20 MiB | `src/cli/commands/benchmark.ts` |
| Full-text query | 1024 characters and 32 terms | `src/contracts/sanitizers.ts` |
| `max_tokens` for `ctx_read` over MCP | 16 to 4096, or the `--max-tokens` cap set at startup | MCP tool schema |
| `timeout_ms` for `ctx_read` over MCP | 1 to 2000 ms, or the `--timeout-ms` cap set at startup | MCP tool schema |
| `limit` for `output_restore` over MCP | At most 50 | `src/adapters/mcp/mcp-readonly-server.ts` |

## What Aether does not protect you from

These are limits of the design, not bugs to report.

- **Trusted inputs are used as given.** A Themis handoff placed in L0 passes the schema and scope checks and is then used. Aether does not re-verify what the producer claimed.
- **Scope is a label, not an identity.** The `--workspace`, `--project` and role values are passed by the caller. Aether checks that they match the stored scope; it does not check who is calling. Anyone who can run the command can name any scope.
- **The database is a plain file.** `.aether/aether.db` and the blob folder are not encrypted. Anyone with read access to that folder can read every admitted item and every stored output. Do not commit it. This repository ignores `.aether/`, but your own project will not until you add it to `.gitignore`.
- **Token counts are estimates.** Nothing is sent to a provider to check them. See [Architecture](../concepts/architecture.md#the-token-counter).
- **Provider cache effects are not visible.** Aether reports the provider's cache counters as `UNKNOWN`. It cannot tell you whether the provider used its cache.
- **The MCP server shares the files under its root.** A connected client can read any file under the root passed at startup. Choose a root that you are willing to share with that client, and not your home folder.

## Next

- [Contracts](contracts.md) lists the payloads these controls protect and how to validate them.
- [Exit codes](exit-codes.md) explains the exit codes used for refusals.
- [MCP server guide](../guides/mcp-server.md) shows how to start the read-only server and what it exposes.
