# CLI

Every command and flag. Find the command here, then jump to its table.

| I want to | Command |
| :--- | :--- |
| Check the setup | [`doctor`](#doctor), [`describe`](#describe), [`version`](#version), [`help`](#help) |
| Admit context into a session | [`context admit`](#context-admit) |
| Store, shrink, find or clean up output | [`output offload`](#output-offload), [`filter`](#output-filter), [`restore`](#output-restore), [`gc`](#output-gc) |
| See or adjust the window | [`window inspect`](#window-inspect), [`maintain`](#window-maintain) |
| Pause and resume | [`session checkpoint`](#session-checkpoint), [`restore`](#session-restore) |
| Read code | [`ctx read`](#ctx-read) |
| Serve an MCP client | [`mcp serve`](#mcp-serve) |
| Connect an agent host | [`host detect`, `plan`, `install`, `status`, `uninstall`](#host), [`hook run`](#hook-run) |
| Compare strategies | [`benchmark run`](#benchmark-run) |
| Check a JSON file | [`contracts list`](#contracts-list), [`contracts validate`](#contracts-validate) |

## Rules for every command

- **`--json`** prints one compact line for scripts. Without it, most commands print the same document, indented. All commands accept it except `mcp serve` and `hook run`. Errors are always JSON, on stderr.
- **`-h`, `--help`** shows help, in Portuguese. `aether --version` (`-v`, `-V`) prints the version.
- **`--now <iso>`** fixes the clock, for example `2026-12-23T12:00:00.000Z`, so that a run can be repeated.
- **`-`** reads from stdin, where the usage line shows it.
- A dash in the Default column means that there is no default.

## Diagnostics

### doctor

```text
aether doctor [--strict-compile]
```

Checks the runtime: the Node.js version (LTS, 24.0.0 or later), `node:sqlite` with FTS5, and the loaded schemas.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--strict-compile` | no | — | Compile all 15 schemas with Ajv2020 in strict mode. |

### describe

```text
aether describe
```

Prints the structured description of the CLI: its commands, its contracts, and the canonical exit codes.

## Contracts

### contracts list

```text
aether contracts list
```

Lists all JSON Schema Draft 2020-12 schemas registered in `contracts/`, with the producer, the consumer and the file of each one.

### contracts validate

```text
aether contracts validate <file> --schema <id>
```

Validates a local JSON file against a registered schema. The file may be up to 10 MiB. Validation uses Ajv2020 in strict mode.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `<file>` | yes | — | The JSON file to validate. |
| `--schema <id>` | yes | — | The canonical schema ID, for example `r05.Envelope/v1`. |

## Context

### context admit

```text
aether context admit <request-file|-> [--providers-dir <path>] [--db <path>] [--candidates <file>]
```

Reads a `ContextRequest` and the provider files, checks the budget, and commits the result to SQLite in WAL mode. It prints a `ContextProjection` that lists which items were admitted and which were omitted. It does not print the assembled prompt. The concepts behind it are in [Layers and budget](../concepts/layers-and-budget.md) and [Admission](../concepts/admission.md).

Pass `-` as the request file to read the request from stdin.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| <code>&lt;request-file&#124;-&gt;</code> | yes | — | The `ContextRequest` file, or `-` for stdin. |
| `--providers-dir <path>` | yes, unless you pass `--fixtures-dir` or `--candidates` | — | The directory with the provider files. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--fixtures-dir <path>` | no | — | Compatibility alias for `--providers-dir`, for development use. |
| `--candidates <file>` | no | — | A JSON file with optional L2 and L3 candidate items. Candidates are always untrusted. |

## Output

Output commands store and retrieve the raw output of commands, such as test logs, so that a long log does not have to stay in the prompt. The guide is [Tool output](../guides/tool-output.md).

### output offload

```text
aether output offload <file|-> [--workspace <id>] [--project <id>] [--session <id>]
```

Stores the raw output in the blob store, keyed by its SHA-256 hash, and indexes the metadata in SQLite FTS5. It reads `cwd`, `command` and `exit_code` from the log when it can. The three override flags replace those values.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| <code>&lt;file&#124;-&gt;</code> | yes | — | The raw output file, or `-` for stdin. |
| `--workspace <id>` | no | `default` | Workspace ID. |
| `--project <id>` | no | `default` | Project ID. |
| `--role <role>` | no | `builder` | Agent role. |
| `--session <id>` | no | `sess-default` | Session ID. |
| `--cwd <path>` | no | — | Overrides the working directory read from the log. |
| `--command <cmd>` | no | — | Overrides the command read from the log. |
| `--exit-code <int>` | no | — | Overrides the exit code read from the log. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |

### output filter

```text
aether output filter <file|-|artifact_uri> --engine <snip|rtk>
```

Shrinks a large output with one of two filters, `snip` or `rtk`. Both keep the diagnostics. The original stays in the blob store, so `output restore` can return it byte for byte. Choose one engine. Passing both is an error (exit 2). See [Tool output](../guides/tool-output.md) for what each filter keeps.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| <code>&lt;file&#124;-&#124;artifact_uri&gt;</code> | yes | — | A raw output file, `-` for stdin, or an `artifact://sha256/...` URI of an output already stored. |
| <code>--engine &lt;snip&#124;rtk&gt;</code> | yes, unless you pass `--snip` or `--rtk` | — | The filter engine. Cannot be combined with `--snip` or `--rtk`. |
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

### output restore

```text
aether output restore [artifact_uri] [--query <term>]
```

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

### output gc

```text
aether output gc [--dry-run]
```

Removes blobs that no record refers to, and temporary files older than the age you set. Use `--dry-run` first to list the candidates without deleting anything.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--dry-run` | no | — | List the candidate blobs and temporary files without deleting them. |
| `--max-temp-age-ms <ms>` | no | `60000` | Minimum age in milliseconds before an orphaned temporary file is removed. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |

## Window

The window commands report and adjust the context window. The concepts are in [Adaptive window](../concepts/adaptive-window.md). The guide is [Context window](../guides/context-window.md).

### window inspect

```text
aether window inspect --session <id> [--workspace <id>] [--project <id>]
```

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

### window maintain

```text
aether window maintain --session <id> --expected-revision <int>
```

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
| <code>--engine &lt;snip&#124;rtk&gt;</code> | no | `snip` | The filter engine used when L3 items are folded. |
| `--snip`, `--rtk` | no | — | Shorthand for `--engine snip` and `--engine rtk`. Pass only one. |
| `--safe-boundary` | no | — | Allows the COMPACTION transition when L3 is exhausted. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--blob-dir <path>` | no | `.aether/blobs` | The root directory of the blob store. |

## Session

The session commands save and restore a snapshot of a session. The guide is [Sessions](../guides/sessions.md).

### session checkpoint

```text
aether session checkpoint <payload-file|-> [--db <path>] [--now <iso>]
```

Saves an immutable snapshot of the session. The payload's `expected_revision` must match the session's current revision, or the command exits with code 4.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| <code>&lt;payload-file&#124;-&gt;</code> | yes | — | The checkpoint payload file, or `-` for stdin. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--now <iso>` | no | — | The fixed clock, as an ISO-8601 UTC timestamp, used to check the authorization dates. |
| `--telemetry-path <path>` | no | — | An append-only NDJSON file where a `aether.MetricEvent/v1` line is added. |

### session restore

```text
aether session restore <payload-file|-> [--db <path>] [--now <iso>]
```

Restores a checkpoint after checking its integrity, its authorization, its scope and its revision. The restore never runs the side effects again. The result lists the side effects that were already done in `skipped_side_effect_ids`.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| <code>&lt;payload-file&#124;-&gt;</code> | yes | — | The restore payload file, or `-` for stdin. |
| `--db <path>` | no | `.aether/aether.db` | The SQLite WAL database. |
| `--now <iso>` | no | — | The fixed clock, as an ISO-8601 UTC timestamp, used to check expiry. |
| `--telemetry-path <path>` | no | — | An append-only NDJSON file where a `aether.MetricEvent/v1` line is added. |

## Benchmark

### benchmark run

```text
aether benchmark run [--comparative] [--now <iso>]
```

Runs the bundled workload: admission, both filters, a checkpoint, a restore, and a revocation case, all in a temporary directory. With `--comparative`, it compares four strategies across twelve dimensions. Read the numbers as described in [Benchmarks](../guides/benchmarks.md).

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--workload-dir <path>` | no | `assets/benchmarks` | The root directory of the workload. |
| `--fixtures-dir <path>` | no | — | Compatibility alias for `--workload-dir`. |
| `--comparative` | no | — | Runs the comparison of four strategies and prints `aether.ComparativeBenchmarkReport/v1`. |
| `--now <iso>` | no | — | The fixed clock, as an ISO-8601 UTC timestamp, for reproducible output. |
| `--telemetry-path <path>` | no | — | An append-only NDJSON file where `aether.MetricEvent/v1` events are added. |
| `--output <path>` | no | — | Also writes the JSON report to this file. |

## Code context

### ctx read

```text
aether ctx read <uri> [--root <dir>] [--max-tokens <n>]
```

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

## MCP server

### mcp serve

```text
aether mcp serve --read-only --workspace <id> --project <id> [--root <dir>]
```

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

## Agent hosts

The guide is [Agent hosts](../guides/agent-hosts.md).

### host

```text
aether host detect
aether host plan      --host <id> [--scope project|user] [--enforce] [--root <dir>]
aether host install   --host <id> [--scope project|user] [--enforce] [--root <dir>] [--workspace <id>] [--project <id>] [--role <role>]
aether host status    [--host <id>] [--root <dir>]
aether host uninstall --host <id> [--scope project|user] [--root <dir>]
```

`detect` lists the four hosts and their versions. `plan` shows the change against the current file and writes nothing. `install` writes the hooks and a reversible manifest; repeating it changes no byte. `status` reports installation, proven versions, trust and capabilities. `uninstall` removes Aether's entries.

`plan`, `install` and `uninstall` refuse project scope when it would hit the user-wide configuration: `--root` is the home directory, or the host's global directory variable (such as `CODEX_HOME`) points into the project. Use `--scope user` there.

A JSON error in a host configuration reports line and column only, never the content.

The `uninstall` report carries the `scope` and `enforce` of the install it removed (`null` and `false` for `not_installed`). `reinstall_with` is `null` except for a moved or renamed project, where it holds the `install` flags that keep both, such as `--workspace local --project my-app-1a2b3c4d --role builder --enforce`. Pass them to `install`: the default `project_id` comes from the path, so a plain `install` there changes the scope. If the old manifest holds a scope `install` would not accept, `scope` and `reinstall_with` are `null`.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--host <id>` | yes, except `detect` and `status` | — | `claude`, `codex`, `copilot` or `antigravity`. |
| `--scope <scope>` | no | `project` | `project` or `user` (the host's global settings). |
| `--root <dir>` | no | the current directory | The project. |
| `--enforce` | no | off | Let `pre.tool` refuse tools. Inactive on an unproven host version. |
| `--workspace <id>` | no | `local` | Scope written by `install`. |
| `--project <id>` | no | folder name plus 8 hex digits | Scope written by `install`. |
| `--role <role>` | no | `builder` | Scope written by `install`. |

The reports are `aether.HostDetectReport/v1`, `aether.HostPlanReport/v1`, `aether.HostInstallReport/v1`, `aether.HostStatusReport/v1` and `aether.HostUninstallReport/v1`.

| Field | Report | Meaning |
|-------|--------|---------|
| `enforce` | install, status | `--enforce` was asked for. |
| `enforce_active` | install, status | What the hook would do: tools can be refused. Needs enforcing entries, a readable, valid `TaskAuthorization`, a proven version by the hook's own rule (the running version on Claude Code and Copilot; the installed one, while the executable is unchanged, on Codex and Antigravity) and no pending trust. A revoked, expired or other-scope authorization counts too: it refuses every tool. |
| `proven_versions` | status | Host versions the adapter was run against. |
| `consistency` | status | `ok`, `entries_missing`, `entries_modified`, `manifest_corrupt`, `not_installed`, or `UNKNOWN` when the host could not be checked. |

`status` exits `0` even when one host cannot be checked; the reason is in its `warnings`.

| Warning | Meaning |
|---------|---------|
| `authorization_missing` | `--enforce` is installed and no valid authorization of this scope exists. |
| `authorization_unreadable` | The same, and the named provider files could not be read or are invalid. |
| `authorization_out_of_scope` | Only authorizations of other scopes exist: blocking is active and every tool is refused. |
| `provider_files_ignored` | A valid authorization decides; the named files were skipped. |
| `provider_files_over_limit` | More than 100 provider files: authorizations are still read, nothing new is injected. |
| `enforce_pending_trust` | The host still waits for you to approve the hooks, so `enforce_active` is `false`. |
| `enforce_trust_unverified` | Aether could not check the trust: check it by hand. `enforce_active` stays as computed. |
| `previous_content_not_restored` | `uninstall` removed only Aether's entries: the saved copy did not match the rest of the file. |
| `unverified_host_version` | The host is not a proven version. |
| `enforce_removed` | `install` or `plan` without `--enforce` over an install that had it. |
| `manifest_root_mismatch` | `uninstall` of a moved project removed the entries it recognized. Install again with the flags in `reinstall_with`. |

A manifest is not trusted when Git tracks it, when there is a `.git` folder but Git cannot answer, when a path in it is relative, UNC or under `/proc`, or when it points elsewhere: `plan` and `install` exit `6`, and `uninstall` changes nothing. The one exception is a project that was moved or renamed, where `uninstall` removes only the entries Aether itself would have written and deletes the stale manifest.

### hook run

```text
aether hook run --host <id> [--root <dir>] [--event <native>] [--enforce]
```

The handler the hosts call. It reads one hook event as JSON on stdin and writes only the host's answer to stdout. It **always exits 0**, with diagnostics on stderr. You normally do not type it: `host install` writes the call.

| Flag | Required | Default | Description |
|------|----------|---------|-------------|
| `--host <id>` | yes | — | Which host format to read and write. |
| `--root <dir>` | no | the directory in the payload | Project that holds `.aether/`. |
| `--event <native>` | no | the name in the payload | For hosts whose payload has no event name. |
| `--enforce` | no | off | Allow `pre.tool` to refuse. |

## Version and help

### version

```text
aether version
```

Prints the CLI version and the Node.js runtime details. `aether --version` does the same.

### help

```text
aether help [command] [subcommand]
```

Prints the general help, or the help for one command or subcommand. `aether <command> --help` shows the same help.
