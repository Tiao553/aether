# CLI reference

This page lists every command and flag of the Aether CLI, with defaults and required flags.

Run every command from the repository root with `node dist/cli/bin.js`. The CLI works without `npm link`.

## Conventions

- `-h` and `--help` work on every command and group. They are not repeated in the tables below.
- `--json` prints one compact JSON document on stdout and nothing else. Most results carry a `schema` field, such as `aether.ContextProjection/v1`. Errors that stop a command are printed as JSON on stderr, with or without `--json`. See [Exit codes](exit-codes.md).
- Without `--json`, most commands print the same document, indented. `help`, `version` and `contracts list` print plain text. The CLI prints its help and error messages in Portuguese. Field names in JSON output are in English.
- A flag marked **yes** in the Required column must be passed. A dash in the Default column means there is no default value.
- `--now` takes an ISO-8601 UTC timestamp, such as `2026-12-23T12:00:00.000Z`. Pass the same value each time when you need a reproducible result. When you omit it, the CLI uses the current time.

## Top-level

Run `node dist/cli/bin.js` with no arguments to print the general help. `-v`, `-V` and `--version` print the version and exit.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `-h`, `--help` | no | — | Show help for the CLI, or for the command you pass. |
| `-v`, `-V`, `--version` | no | — | Print the CLI version and exit. |
| `--json` | no | — | Print structured output as JSON on stdout. |

## Diagnostics

### doctor

Usage: `node dist/cli/bin.js doctor [--strict-compile] [--json]`

Checks the runtime: the Node.js version (LTS, 24.0.0 or later), `node:sqlite` with FTS5, and the loaded schemas.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--strict-compile` | no | — | Compile all 14 schemas with Ajv2020 in strict mode. |
| `--json` | no | — | Print compact JSON on stdout. |

### describe

Usage: `node dist/cli/bin.js describe [--json]`

Prints the structured description of the CLI: its commands, its contracts, and the canonical exit codes.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--json` | no | — | Print compact JSON on stdout. |

## Contracts

### contracts list

Usage: `node dist/cli/bin.js contracts list [--json]`

Lists all JSON Schema Draft 2020-12 schemas registered in `contracts/`, with the producer, the consumer and the file of each one.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--json` | no | — | Print the list as JSON on stdout. |

### contracts validate

Usage: `node dist/cli/bin.js contracts validate <file> --schema <id> [--json]`

Validates a local JSON file against a registered schema. The file may be up to 10 MiB. Validation uses Ajv2020 in strict mode.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<file>` | yes | — | The JSON file to validate. |
| `--schema <id>` | yes | — | The canonical schema ID, for example `r05.Envelope/v1`. |
| `--json` | no | — | Print compact JSON on stdout. |

## Context

### context admit

Usage: `node dist/cli/bin.js context admit <request-file|-> [--providers-dir <path>] [--db <path>] [--candidates <file>] [--json]`

Reads a `ContextRequest` and the provider files, checks the budget, and commits the result to SQLite in WAL mode. It prints a `ContextProjection` that lists which items were admitted and which were omitted. It does not print the assembled prompt. The concepts behind it are in [Layers and budget](../concepts/layers-and-budget.md) and [Admission](../concepts/admission.md).

Pass `-` as the request file to read the request from stdin.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<request-file\|->` | yes | — | The `ContextRequest` file, or `-` for stdin. |
| `--providers-dir <path>` | yes, unless you pass `--fixtures-dir` or `--candidates` | — | The directory with the provider files. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--fixtures-dir <path>` | no | — | Compatibility alias for `--providers-dir`, for development use. |
| `--candidates <file>` | no | — | A JSON file with optional L2 and L3 candidate items. Candidates are always untrusted. |
| `--json` | no | — | Print the `ContextProjection` as compact JSON on stdout. |

## Output

Output commands store and retrieve the raw output of commands, such as test logs, so that a long log does not have to stay in the prompt. The guide is [Tool output](../guides/tool-output.md).

### output offload

Usage: `node dist/cli/bin.js output offload <file|-> [--workspace <id>] [--project <id>] [--session <id>] [--json]`

Stores the raw output in the blob store, keyed by its SHA-256 hash, and indexes the metadata in SQLite FTS5. It reads `cwd`, `command` and `exit_code` from the log when it can. The three override flags replace those values.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<file\|->` | yes | — | The raw output file, or `-` for stdin. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--session <id>` | no | `sess-default` | Session ID. |
| `--cwd <path>` | no | — | Overrides the working directory read from the log. |
| `--command <cmd>` | no | — | Overrides the command read from the log. |
| `--exit-code <int>` | no | — | Overrides the exit code read from the log. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |
| `--json` | no | — | Print the `aether.OutputOffloadResult/v1` result as JSON. |

### output filter

Usage: `node dist/cli/bin.js output filter <file|-|artifact_uri> --engine <snip|rtk> [--json]`

Shrinks a large output with one of two filters, `snip` or `rtk`. Both keep the diagnostics. The original stays in the blob store, so `output restore` can return it byte for byte. Choose one engine. Passing both is an error (exit 2). See [Tool output](../guides/tool-output.md) for what each filter keeps.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<file\|-\|artifact_uri>` | yes | — | A raw output file, `-` for stdin, or an `artifact://sha256/...` URI of an output already stored. |
| `--engine <snip\|rtk>` | yes, unless you pass `--snip` or `--rtk` | — | The filter engine. Cannot be combined with `--snip` or `--rtk`. |
| `--snip` | no | — | Use the `snip` engine. Cannot be combined with `--rtk`. |
| `--rtk` | no | — | Use the `rtk` engine. Cannot be combined with `--snip`. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--session <id>` | no | `sess-default` | Session ID. |
| `--cwd <path>` | no | — | Overrides the working directory read from the log. |
| `--command <cmd>` | no | — | Overrides the command read from the log. |
| `--exit-code <int>` | no | — | Overrides the exit code read from the log. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |
| `--json` | no | — | Print the `aether.OutputFilterResult/v1` result as JSON. |

### output restore

Usage: `node dist/cli/bin.js output restore [artifact_uri] [--query <term>] [--json]`

Restores a stored output by its URI, and checks its SHA-256 hash before it returns it. With `--query`, runs an FTS5 full-text search inside the scope you pass. Pass either a URI or `--query`, not both.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `[artifact_uri]` | one of this or `--query` | — | An `artifact://sha256/<64 hex characters>` URI. |
| `--query <term>` | one of this or `artifact_uri` | — | An FTS5 query restricted to the scope. Cannot be combined with `artifact_uri`. |
| `--limit <n>` | no | `50` | Maximum number of matches, from 1 to 200. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--session <id>` | no | — | Limits a search to one `session_id`. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |
| `--json` | no | — | Print the `aether.OutputRestoreResult/v1` result as JSON. |

### output gc

Usage: `node dist/cli/bin.js output gc [--dry-run] [--json]`

Removes blobs that no record refers to, and temporary files older than the age you set. Use `--dry-run` first to list the candidates without deleting anything.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--dry-run` | no | — | List the candidate blobs and temporary files without deleting them. |
| `--max-temp-age-ms <ms>` | no | `60000` | Minimum age in milliseconds before an orphaned temporary file is removed. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |
| `--json` | no | — | Print the `aether.OutputGcResult/v1` result as JSON. |

## Window

The window commands report and adjust the context window. The concepts are in [Adaptive window](../concepts/adaptive-window.md). The guide is [Context window](../guides/context-window.md).

### window inspect

Usage: `node dist/cli/bin.js window inspect --session <id> [--workspace <id>] [--project <id>] [--json]`

Reads the budget, the window state, the Lacuna thresholds and the L0+L1 ratio of a session. A Lacuna is the headroom deliberately left empty in the window. The command does not change the session.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--session <id>` | yes | — | Session ID. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--profile <file>` | no | — | A JSON file with a model profile. It needs `id`, `input_limit`, `output_reserve` and `lacuna_ratio`. |
| `--input-limit <int>` | no | `200000` | The model input limit. |
| `--output-reserve <int>` | no | `8192` | Tokens reserved for the output. |
| `--lacuna-ratio <num>` | no | `0.3` | The target Lacuna ratio. |
| `--safe-boundary` | no | — | Evaluates the COMPACTION transition at a safe boundary. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--json` | no | — | Print the `aether.WindowInspectReport/v1` report as JSON. |

### window maintain

Usage: `node dist/cli/bin.js window maintain --session <id> --expected-revision <int> [--json]`

Runs one adjustment step on the window: it grows or cuts the L3 budget, and folds or evicts L3 items when needed. It uses `--expected-revision` as a compare-and-swap check. If the session has moved on, the command exits with code 4 and changes nothing. It never changes L0 or L1.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--session <id>` | yes | — | Session ID. |
| `--expected-revision <int>` | yes | — | The revision you expect the session to be at. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--profile <file>` | no | — | A JSON file with a model profile. It needs `id`, `input_limit`, `output_reserve` and `lacuna_ratio`. |
| `--input-limit <int>` | no | `200000` | The model input limit. |
| `--output-reserve <int>` | no | `8192` | Tokens reserved for the output. |
| `--lacuna-ratio <num>` | no | `0.3` | The target Lacuna ratio. |
| `--engine <snip\|rtk>` | no | `snip` | The filter engine used when L3 items are folded. |
| `--snip`, `--rtk` | no | — | Shorthand for `--engine snip` and `--engine rtk`. Pass only one. |
| `--safe-boundary` | no | — | Allows the COMPACTION transition when L3 is exhausted. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |
| `--json` | no | — | Print the `aether.WindowMaintainReport/v1` report as JSON. |

## Session

The session commands save and restore a snapshot of a session. The guide is [Sessions](../guides/sessions.md).

### session checkpoint

Usage: `node dist/cli/bin.js session checkpoint <payload-file|-> [--db <path>] [--now <iso>] [--json]`

Saves an immutable snapshot of the session. The payload's `expected_revision` must match the session's current revision, or the command exits with code 4.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<payload-file\|->` | yes | — | The checkpoint payload file, or `-` for stdin. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--now <iso>` | no | — | The fixed clock, as an ISO-8601 UTC timestamp, used to check the authorization dates. |
| `--telemetry-path <path>` | no | — | An append-only NDJSON file where a `aether.MetricEvent/v1` line is added. |
| `--json` | no | — | Print the `aether.CheckpointResult/v1` result as compact JSON. |

### session restore

Usage: `node dist/cli/bin.js session restore <payload-file|-> [--db <path>] [--now <iso>] [--json]`

Restores a checkpoint after checking its integrity, its authorization, its scope and its revision. The restore never runs the side effects again. The result lists the side effects that were already done in `skipped_side_effect_ids`.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<payload-file\|->` | yes | — | The restore payload file, or `-` for stdin. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--now <iso>` | no | — | The fixed clock, as an ISO-8601 UTC timestamp, used to check expiry. |
| `--telemetry-path <path>` | no | — | An append-only NDJSON file where a `aether.MetricEvent/v1` line is added. |
| `--json` | no | — | Print the `aether.RestoreResult/v1` result as compact JSON. |

## Benchmark

### benchmark run

Usage: `node dist/cli/bin.js benchmark run [--comparative] [--now <iso>] [--json]`

Runs the bundled workload: admission, both filters, a checkpoint, a restore, and a revocation case, all in a temporary directory. With `--comparative`, it compares four strategies across twelve dimensions. Read the numbers as described in [Benchmarks](../guides/benchmarks.md).

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--workload-dir <path>` | no | `assets/benchmarks` | The root directory of the workload. |
| `--fixtures-dir <path>` | no | — | Compatibility alias for `--workload-dir`. |
| `--comparative` | no | — | Runs the comparison of four strategies and prints `aether.ComparativeBenchmarkReport/v1`. |
| `--now <iso>` | no | — | The fixed clock, as an ISO-8601 UTC timestamp, for reproducible output. |
| `--telemetry-path <path>` | no | — | An append-only NDJSON file where `aether.MetricEvent/v1` events are added. |
| `--output <path>` | no | — | Also writes the JSON report to this file. |
| `--json` | no | — | Print the report as compact JSON. |

## Code context

### ctx read

Usage: `node dist/cli/bin.js ctx read <uri> [--root <dir>] [--max-tokens <n>] [--json]`

Reads a slice of a file through a `ctx://` URI. The URI can name a whole file, a symbol (`#Symbol`), or a line range (`#L10-L40`). The result is marked as untrusted data, and the syntax tree is never part of it. See [Reading code](../guides/reading-code.md).

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<uri>` | yes | — | A `ctx://<path>`, `ctx://<path>#<symbol>` or `ctx://<path>#L<start>-L<end>` URI. |
| `--root <dir>` | no | the current directory | The repository root that reads are allowed in. |
| `--timeout-ms <ms>` | no | `2000` | Hard timeout in milliseconds for the parser and Git, from 1 to 60000. |
| `--max-tokens <n>` | no | `4096` | Maximum estimated tokens in the slice, from 16 to 200000. |
| `--expected-git-rev <rev>` | no | — | A commit SHA or `source_revision` you expect. A mismatch exits with code 3. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--json` | no | — | Print the `aether.CtxReadResult/v1` result as compact JSON. |

## MCP server

### mcp serve

Usage: `node dist/cli/bin.js mcp serve --read-only --workspace <id> --project <id> [--root <dir>]`

Starts a read-only MCP server over stdin and stdout. It exposes two tools, `ctx_read` and `output_restore`. The scope and the root are fixed when the server starts. The server exits when stdin reaches end of file. The guide is [MCP server](../guides/mcp-server.md).

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--read-only` | yes | — | Confirms that you want the read-only server. Without it, the command exits with code 2. |
| `--workspace <id>` | yes | — | Workspace ID, fixed at startup. |
| `--project <id>` | yes | — | Project ID, fixed at startup. |
| `--role <role>` | no | `builder` | Agent role, fixed at startup. |
| `--root <dir>` | no | the current directory | Repository root for `ctx_read`, fixed at startup. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database used by `output_restore`. |
| `--blob-dir <dir>` | no | `.aether/blobs` | The blob store used by `output_restore`. |
| `--timeout-ms <ms>` | no | `2000` | Upper limit for the `timeout_ms` argument of `ctx_read`, from 1 to 60000. |
| `--max-tokens <n>` | no | `4096` | Upper limit for the `max_tokens` argument of `ctx_read`, from 16 to 200000. |

## Version and help

### version

Usage: `node dist/cli/bin.js version [--json]`

Prints the CLI version and the Node.js runtime details. `node dist/cli/bin.js --version` does the same.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--json` | no | — | Print the `aether.VersionReport/v1` report as JSON. |

### help

Usage: `node dist/cli/bin.js help [command] [subcommand] [--json]`

Prints the general help, or the help for one command or subcommand. `node dist/cli/bin.js <command> --help` shows the same help.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--json` | no | — | Print the `aether.HelpReport/v1` report as JSON. |

## Next

- [Exit codes](exit-codes.md): what each exit code means and how to handle it.
- [Contracts](contracts.md): the JSON schemas behind the results.
- [Context window](../guides/context-window.md): a walk-through of the window commands.
