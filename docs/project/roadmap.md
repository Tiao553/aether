# Roadmap

Seven rounds shipped. This is the only page that explains the internal codes R0 to R5.

```mermaid
flowchart TB
  R0["R0: contracts"] --> R1["R1: admission"] --> R2["R2: window and output"] --> R4["R4: pause and resume"] --> R41["R4.1: hardening"] --> R3["R3: code reading"] --> R5["R5: agent hosts, today"]
```

R3 came after R4.1. The code names the work, and the version shows the order.

## Released

| Round | Version | Released | What shipped |
| :--- | :--- | :--- | :--- |
| R0 | 0.1.0-r0 | 2026-12-22 | The contract schemas and the command foundation: `doctor`, `describe` and `contracts validate`, with the exit code table. |
| R1 | 0.2.0-r1 | 2026-12-22 | The control-plane core: the L0 to L3 layers, the budget formulas, a SQLite store with compare-and-swap, the session lock, and `context admit`. |
| R2 | 0.3.0-r2 | 2026-12-23 | The window controller with its states and the AIMD budget, output offload, filter and restore, the atomic blob store, and the `window` commands. |
| R4 | 0.4.0-r4 | 2026-12-23 | Session checkpoint and restore with authorization checks, append-only telemetry with redaction, and `benchmark run` over the sample fixtures. |
| R4.1 | 0.4.1-r4.1 | 2026-12-23 | Hardening: the seven-action reconciliation with transactional invalidation, a recalibrated token counter, the three cache-stability levels, the proportional budget and relevance ranking used by the benchmark, and the package check. |
| R3 | 0.5.0-r3 | 2026-12-24 | The code data plane: `ctx read` with WASM syntax parsing and Git freshness, the read-only MCP server, and `output gc`. |
| R5 | 0.6.0-r5 | 2026-12-24 | Lifecycle hooks for Claude Code, Codex, GitHub Copilot CLI and Antigravity: `aether host` to install and remove them and `aether hook run` to answer them. |

Each version is a Git tag with an entry in the [changelog](https://github.com/Tiao553/aether/blob/master/CHANGELOG.md).

## Agent hosts (0.6.0)

R5 connects Aether to Claude Code, Codex, GitHub Copilot CLI and Antigravity through their hooks, decided in [ADR-006](https://github.com/Tiao553/aether/blob/master/design/ADR-006-host-adapters-and-lifecycle-hooks.md). Each adapter passed its native test on the one version listed in [Agent hosts](../guides/agent-hosts.md), on Windows, headless; that page also lists the limits. Validation did not pass within the three planned rounds: the passing verdict comes from one extra check, restricted to the last open finding. OpenCode comes later.

??? info "Records of each round, in Portuguese"
    - [R0 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION)
    - [R1 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R1-CONTROL-PLANE-CORE)
    - [R2 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE)
    - [R4 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R4-CONTINUITY-TELEMETRY)
    - [R4.1 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT)
    - [R3 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R3-CTX-DATA-PLANE)
    - [R5 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R5-HARNESS-ADAPTERS)
    - [Round control](https://github.com/Tiao553/aether/blob/master/design/ROUND_CONTROL.md)
