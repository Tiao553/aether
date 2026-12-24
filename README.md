<h1 align="center">Aether</h1>

<p align="center">
  <a href="https://github.com/Tiao553/aether/actions/workflows/ci.yml"><img src="https://github.com/Tiao553/aether/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/Tiao553/aether/actions/workflows/docs.yml"><img src="https://github.com/Tiao553/aether/actions/workflows/docs.yml/badge.svg" alt="Docs" /></a>
  <img src="https://img.shields.io/badge/version-0.5.0-22d3ee?style=flat" alt="Version 0.5.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D24.0.0-10b981?style=flat&logo=node.js&logoColor=white" alt="Node.js >= 24.0.0" />
</p>

Aether is a local command-line tool that decides what goes into an AI coding agent's context window, and keeps those decisions stable from one turn to the next.

Aether is not an agent. It does not call an LLM and it does not send prompts anywhere. It works on JSON files and a local SQLite database, and the same input always leads to the same decision. The project calls this fully deterministic processing **D3**.

Not everything in a context window deserves the same treatment. Aether splits the window into four layers, so that required items are never dropped silently and the volatile ones can change without disturbing the rest.

<p align="center">
  <img src="docs/assets/aether-hero.jpg" alt="Aether banner: four stacked context layers feeding one deterministic core" width="100%" />
</p>

Look at the top layer first. L0, with the lock, holds the items the agent must always see. The three layers below hold stable knowledge, structured material, and a volatile tail. All four feed the same core, which stores each session in SQLite and checks every write.

## The problem

When an agent assembles its context by hand, four failures repeat:

- Required context disappears without an error. Aether marks some items as mandatory (L0). If they do not fit, the command stops with exit code 3 instead of dropping them.
- Small edits change the start of the prompt. Providers cache the work for an unchanged prompt prefix in a **KV cache**. Any change near the top throws that cache away.
- Two processes overwrite each other. Aether uses **compare-and-swap (CAS)**: a write succeeds only if the session is still at the revision you read. Otherwise the command exits with code 4.
- Text from another project, or from an untrusted tool, reaches the prompt. Aether isolates each workspace and project, and it marks external candidate items as untrusted.

## Where it fits

Aether belongs to **Olimpo**, a set of command-line tools. Themis supplies task handoffs and authorizations, Metis contributes knowledge, and Logos supplies ontology projections. Aether never imports their code. It reads their JSON files.

## Quick start

Aether is not published to npm. Install it from the repository. You need Node.js 24.0.0 or newer and npm 11 or newer.

```bash
git clone https://github.com/Tiao553/aether.git
cd aether
npm ci
npm run build
node dist/cli/bin.js doctor --json
node dist/cli/bin.js context admit assets/benchmarks/r1/request-valid.json --providers-dir assets/benchmarks/contracts/valid --json
```

The last command prints a projection. This is the output of the sample run, reformatted and with a few identifiers left out:

```json
{
  "status": "ok",
  "revision": 1,
  "window_state": "FLOW_NORMAL",
  "budget": { "available_b": 191808, "used_tokens": 263, "lacuna_free_tokens": 191545, "cache_prefix_intact": true },
  "admitted_items": [
    { "layer": "L0", "ref": "handoff:T-20261222-r0", "tokens": 105, "mode": "full" },
    { "layer": "L1", "ref": "contribution:mc-001", "tokens": 78, "mode": "full" },
    { "layer": "L1", "ref": "ontology:lp-001", "tokens": 80, "mode": "full" }
  ],
  "omissions": []
}
```

The command read a request and the provider files in the directory you passed, and saved the result in `.aether/aether.db` in the current directory. The projection lists what was admitted, the layer and token estimate of each item, and anything omitted with a reason. It does not contain the assembled prompt. The step-by-step tutorial is in [docs/getting-started/first-admission.md](docs/getting-started/first-admission.md).

## How it works

### Layers and budget

A token budget only helps if everyone knows what gives way when it runs out. In Aether, required context never gives way: the volatile tail shrinks first, and part of the window stays empty on purpose.

<p align="center">
  <img src="docs/assets/aether-layers-budget.jpg" alt="Aether L0-L3 context window and token budget" width="100%" />
</p>

Read the picture from left to right. L0 holds required items; it must fit whole, or the command stops with exit code 3. L0 and L1 together form the prefix that the KV cache can reuse, so Aether keeps their content and order stable. L2 and L3 take what is left, and L3 is the volatile tail. The dashed line is the soft ceiling. The hatched block is the **lacuna**, headroom left empty on purpose. The output reserve sits outside the input budget.

### Admission

A half-applied context is worse than none. Admission either commits the whole result or stops with an exit code that says why.

<p align="center">
  <img src="docs/assets/aether-admit-flow.jpg" alt="End-to-end flow of aether context admit --json" width="100%" />
</p>

Follow the arrows from left to right. Each branch pointing down ends in an exit code: 2 for invalid input, 5 for a required provider that is unavailable, 3 for context that does not fit, 4 for a revision conflict, and 6 for an I/O failure. Only a successful commit reaches exit 0. The picture also says that no database file is created when a command stops early. The sample runs confirm this for exit 2 and exit 3. The exit 5 branch is part of the contract, but the bundled file-based providers do not trigger it from the command line.

### Adaptive window

Across turns, Aether tracks how full the window is and adjusts the budget for volatile content. It grows that budget slowly and cuts it fast. This is **AIMD** (additive increase, multiplicative decrease), the rule TCP uses for network congestion.

<p align="center">
  <img src="docs/assets/aether-adaptive-aimd-cache.jpg" alt="Adaptive context control plane and three-level KV cache stability" width="100%" />
</p>

Read the four columns from left to right. The first column lists the reconciliation actions that decide what happens to an item that is new, duplicated, newer, obsolete, revoked or in conflict. The second column covers proportional budgets, relevance ranking and the large-artifact policy. These run only in `benchmark run`, not in `context admit`. The third column shows the window states and the enforced L3 budget. The fourth column shows three levels of cache stability. Level 1, the internal prefix digest, is checked on every admission. Level 2, the materialized payload check, runs only in the benchmark. Level 3, what the provider actually cached, is reported as `UNKNOWN`, because Aether cannot observe it.

### Reading code

An agent usually needs one function, not the whole file, and never the parser's syntax tree. Aether returns a slice of a source file, selected by symbol or by line range, and keeps the tree out of the context.

<p align="center">
  <img src="docs/assets/aether-ctx-wasm-mcp.jpg" alt="CTX data plane with WASM parsing and read-only MCP server" width="100%" />
</p>

The left column shows three inputs: URI resolution with WASM parsers, a search block with a fallback, and a Git freshness check. The red line marks the boundary. Syntax indexes stay outside the L0–L3 window. Only a bounded chunk, described by a `ChunkDescriptor`, crosses the line to the `ctx read` command or to the read-only MCP server. The picture shows search as active, but no command or MCP tool exposes it yet, and `ctx read` does not use it. Parsers exist for TypeScript, TSX, JavaScript, Python, Rust and SQL. Other files get a plain structural fallback.

### Architecture

Decisions are only reproducible if the code that makes them cannot touch the outside world. The code is organized in rings, dependencies point inward, and the pure domain does not know about SQLite, the file system or the CLI.

<p align="center">
  <img src="docs/assets/aether-architecture-hexagonal.jpg" alt="Aether hexagonal architecture, D3" width="100%" />
</p>

The center holds the pure domain: layers, reconciliation, budget math and the AIMD rule. The application ring runs use cases such as admit, checkpoint and restore. Ports describe what the core needs, such as a token counter or a SQLite store. Adapters implement those ports: the SQLite store, the blob store that uses SHA-256, the token counter, the output filters, and the read-only MCP server. The CLI sits in the outer ring. The simulated materializer shown at the bottom of the picture is used only by the benchmark.

## Commands

Every command starts with `node dist/cli/bin.js`, runs from the repository root, and most accept `--json`. The full flag tables are in [docs/reference/cli.md](docs/reference/cli.md).

| Group | Commands | What it does |
| :--- | :--- | :--- |
| Setup | `doctor`, `describe`, `contracts list`, `contracts validate` | Checks the environment, describes the CLI, lists the 14 JSON Schema contracts, and validates a file against one |
| Context | `context admit` | Admits a request into a session and prints a projection |
| Outputs | `output offload`, `output filter`, `output restore`, `output gc` | Stores command output in a blob store, filters it, restores it byte for byte, and removes unreferenced blobs |
| Code | `ctx read` | Returns a bounded slice of a file, by symbol or line range |
| MCP | `mcp serve --read-only` | Serves two read-only tools over stdio |
| Window | `window inspect`, `window maintain` | Shows the budget and pressure state, and applies one maintenance step |
| Continuity | `session checkpoint`, `session restore` | Saves a snapshot of a session, and checks later that it is safe to resume from it |
| Benchmarks | `benchmark run` | Runs the benchmark on bundled sample fixtures |

## Exit codes

Exit codes tell you what happened without parsing the output. Codes 3 and 4 are decisions, so their result goes to stdout. Other failures go to stderr. The full table, with channels and troubleshooting, is in [docs/reference/exit-codes.md](docs/reference/exit-codes.md).

| Code | Name | Meaning |
| :---: | :--- | :--- |
| `0` | OK | The command succeeded |
| `2` | INVALID_SCHEMA_OR_ARGS | Invalid input or arguments |
| `3` | BLOCKED_REQUIRED_CONTEXT | Required context does not fit, or a required reference is missing |
| `4` | CAS_REVISION_CONFLICT | `expected_revision` does not match the session |
| `5` | PROVIDER_UNAVAILABLE | A required provider is unavailable (part of the contract; not triggered by the bundled providers) |
| `6` | OPERATIONAL_FAILURE | Internal or I/O failure, or an unknown session |

## Current limits

- Aether is not on npm. Install it from the repository.
- CI runs on Ubuntu and Windows with Node.js 24. macOS is not tested.
- CLI help and error messages are in Portuguese. JSON field names are in English.
- Token counts are estimates from a built-in lexical counter, not provider counts.
- Aether does not summarize. When a window needs compaction, it sets `checkpoint_renew_required` to `true` and leaves the summary to the caller.
- Provider cache effects are not observable. Aether reports `cache_read` and `cache_write` as `UNKNOWN`.
- Proportional budgets, relevance ranking, the large-artifact policy and the materializer run only in `benchmark run`. `context admit` keeps the order it receives and does not rank.
- Code search exists in the code base, but no command or MCP tool exposes it yet.
- Benchmark numbers come from bundled sample fixtures. They are not measurements of real work.

## Documentation

- Site: [tiao553.github.io/aether](https://tiao553.github.io/aether/)
- Start here: [docs/index.md](docs/index.md)
- Install and first run: [docs/getting-started/installation.md](docs/getting-started/installation.md)
- Concepts: [layers and budget](docs/concepts/layers-and-budget.md), [admission](docs/concepts/admission.md), [adaptive window](docs/concepts/adaptive-window.md), [CTX data plane](docs/concepts/ctx-data-plane.md), [architecture](docs/concepts/architecture.md)
- Reference: [CLI](docs/reference/cli.md), [contracts](docs/reference/contracts.md), [security](docs/reference/security.md)
- Project: [decisions](docs/project/decisions.md), [roadmap](docs/project/roadmap.md), [contributing](docs/project/contributing.md)
- [CHANGELOG.md](CHANGELOG.md). The changelog, the design records in `design/` and the workflow files in `.agents/` are written in Portuguese.

## Contributing

The repository layout, npm scripts, and pre-commit setup are described in [docs/project/contributing.md](docs/project/contributing.md).
