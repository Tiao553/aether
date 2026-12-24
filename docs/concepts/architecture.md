# Architecture

This page explains how the Aether code is divided into layers, which layer may depend on which, where session state is stored, and how the tool stays separate from the other Olimpo CLIs.

Aether follows a ports-and-adapters design, also called hexagonal architecture. The rules and decisions live in a core that does no input or output of its own. Everything that touches the outside world, such as the database, the file system, the parser or the terminal, sits at the edge behind an interface. This keeps the core testable with plain inputs and makes the same results come out on every machine.

Two terms are used on this page:

- **Port**: an interface the core defines for something it needs, such as a token counter or a store.
- **Adapter**: a concrete implementation of a port that talks to the real world, such as the SQLite store.

## The layers

The decision logic sits in a core that imports no database, file system or parser, and everything external is pushed to the edge.

![Aether hexagonal architecture with domain, application, ports and adapters](../assets/aether-architecture-hexagonal.jpg)

The picture shows four rings. The innermost orange ring is the pure domain, which holds the layer rules, the budget, reconciliation, the window state machine, authorization and the URI parser. The blue ring around it is the application, the use cases such as admit, compose, checkpoint, restore and ctx read. The cyan ring lists the ports, the interfaces the core asks for: the token counter, the context provider, the SQLite store, the blob store, the output filter, the telemetry sink and the code provider. The outermost grey ring holds the adapters and the command-line entry point, with each concrete implementation named next to its port, for example the SQLite store with STRICT tables and FTS5, the atomic blob store, the calibrated lexical counter, Snip or RTK for output filtering, and the WASM syntax parser. The two boxes at the bottom are the inputs that arrive from outside: the read-only MCP server and the simulated materializer used by the benchmark.

Read the picture from the centre outwards. The closer a ring is to the centre, the fewer things it may depend on: the domain depends on nothing, the application depends on the domain and the ports, and the adapters implement the ports. For you, this means that a change to how Aether stores data or reads files should stay in the adapters, and a change to a rule should stay in the domain. The table below states the rule for each folder.

| Layer | Folder | What it holds | What it may import |
| :--- | :--- | :--- | :--- |
| Domain | `src/domain/` | Layer rules, budget, reconciliation, window state machine, authorization, relevance, URI parsing. | Nothing from `node:sqlite`, `node:fs`, `src/adapters/` or `src/cli/`. |
| Ports | `src/ports/` | Interfaces and plain types only. | Pure types. |
| Application | `src/application/` | Use cases: admit, compose, output offload and restore, window control, checkpoint, restore, ctx read, benchmark. | No adapters and no `node:sqlite`. The benchmark receives its fixture loader through injection rather than reading the disk itself. |
| Adapters | `src/adapters/` | SQLite store, blob store, token counter, output filters, telemetry, code reading, MCP server. | `node:sqlite`, `web-tree-sitter` and file I/O are allowed only here. |
| Contracts | `src/contracts/` | Schema validation, path safety, redaction and exit codes. | Ajv, `yaml`, file reads for the schemas, and types from the domain and ports. |
| CLI | `src/cli/` | The `bin` entry point and one module per command group. | The layers above it, loaded on demand. |

A unit test scans the source for the main rule: no file in the domain or the application may import an adapter or `node:sqlite`. The release gate runs that test, so a forbidden import fails the gate.

## Startup and loading

The command-line entry point loads each command group only when it is used. The help text, the code-reading commands and the MCP server are imported on demand, so running `doctor` does not load the parser, and running `ctx read` does not load the MCP server. The gate checks the effect: `context admit`, for example, must finish in under 500 ms on the machine that runs it.

Aether also keeps other tools out of its code. The Olimpo CLIs are Themis, which supplies task handoffs and authorizations, Metis, which contributes knowledge, and Logos, which supplies ontology projections. Aether never imports code from them. It reads the JSON files they produce, and the schemas for those files are in the [contracts reference](../reference/contracts.md). A unit test checks that no sibling CLI is imported.

## Session state in SQLite

Session state is stored in one SQLite file. By default it is `.aether/aether.db` in the current directory, next to a blob folder at `.aether/blobs`. When you run Aether inside your own project, add `.aether/` to its `.gitignore`. The file uses the built-in `node:sqlite` module with WAL (write-ahead log) journal mode, so a reader and a writer can work at the same time, and with STRICT tables, so each column keeps its declared type. Full-text search uses FTS5. The decision to use the built-in module is recorded in [ADR-002](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md).

| Table | Purpose |
| :--- | :--- |
| `sessions` | Session metadata, scope, the revision used for compare-and-swap, the window state and the prefix digest. |
| `context_items` | Admitted items with their provenance and dependencies. Unique per session and position, and per session and reference. |
| `projections` | One immutable record per projection, with its budget. Unique per session and revision. |
| `window_states` | The persisted window controller: `cwnd_l3`, `ssthresh_l3`, the compaction reason and the available budget. |
| `artifacts` and `artifacts_fts` | Metadata for stored output, and an FTS5 index over it. Triggers keep the index in step, and searches are limited to one workspace and project. |
| `checkpoints` | Snapshots with SHA-256 digests and the list of side effects already completed. |
| `telemetry_events_seen` | Event IDs already written, so a repeated run does not write the same event twice. |

Every admission writes its changes inside one transaction, so a failed command leaves the database as it was. The revision check happens inside the same transaction, which is what makes compare-and-swap reliable across processes.

## Output storage

Raw command output is kept in a blob store. Each blob is named by the SHA-256 of its bytes, so identical output is stored once. A blob is written to a temporary file in the same folder, flushed to disk, and then renamed into place, so a crash cannot leave a half-written file under the final name. On Windows, a rename can fail briefly while a virus scanner or indexer holds the file, so the store retries a few times before giving up. A blob is limited to 10 MiB.

Blobs are addressed by a URI of the form `artifact://sha256/<64 hex characters>`. The URI is what you pass to `output restore` to get the original bytes back. `output gc` removes blobs that nothing refers to, and it supports `--dry-run` to show what it would remove.

## The token counter

Admission needs a token count for each item, and the count has to be the same every time. Aether uses a built-in lexical counter, `calibrated-lexical-v2`, which has no runtime dependencies and makes no network calls. Its rules were calibrated offline against two public tokenizers, `js-tiktoken` and `gpt-tokenizer`. Those two are development dependencies only, so they are not part of the installed package. Counts from remote APIs are never estimated here; where a provider count would go, the report says `UNKNOWN`.

The calibration used 36 samples from 18 domains, which include Portuguese text, CJK characters and emoji, numbers and special characters, and structured messages. The table shows the error before and after the second version of the counter, where a positive bias means the counter over-counts:

| Family | Reference tokenizer | Bias, v1 to v2 | Mean absolute percentage error, v1 to v2 | Worst under-count, v1 to v2 | Samples under by more than 15%, v1 to v2 |
| :--- | :--- | :---: | :---: | :---: | :---: |
| Claude | `cl100k_base` | +39.29% to +15.71% | 42.17% to 17.2% | -30.77% to -9.29% | 2 of 36 to 0 of 36 |
| GPT-4o | `o200k_base` | +33.11% to +11.62% | 34.71% to 12.97% | -24.1% to -7.55% | 1 of 36 to 0 of 36 |
| GPT-4 and GPT-3.5 | `cl100k_base` | +34.32% to +11.64% | 37.6% to 14.22% | -33.33% to -12.39% | 2 of 36 to 0 of 36 |
| Gemini | `o200k_base` | +39.48% to +16.87% | 40.62% to 17.26% | -20.48% to -3.3% | 1 of 36 to 0 of 36 |

The counter is still an estimate, and the table shows its remaining error. What it guarantees is determinism: the same request always gets the same count. The methodology and the full measurements are in [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md), which is written in Portuguese.

## Next

- [Layers and budget](layers-and-budget.md) uses the counts this page describes.
- [Code reading](ctx-data-plane.md) shows the code provider in use.
- [Decisions](../project/decisions.md) lists every design record and its outcome.
