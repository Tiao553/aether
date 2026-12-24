# Roadmap

This page explains how Aether is delivered in rounds, lists what each released round added, and shows what comes next.

This is the only page that uses the internal round codes, R0 to R5. Elsewhere in the docs, features are described by what they do, and releases by their version number. The codes are useful here because the design and ship records are filed under them.

## What a round is

A round is one bounded step of delivery. Each round has its own definition of scope, design, build, validation and ship record, and each released round is tagged with its version. The records for every round are kept under `.agents/sdd/archive/`, listed below.

Rounds do not have to be built in numeric order. The round codes name the work; the version numbers name the releases. The two orders differ here. R4 was released as 0.4.0, then R4.1 as 0.4.1, and R3 was built after R4.1 and released as 0.5.0. Read the version number to see what a user gets, and the code to find the record.

## Released rounds

| Round | Version | Released | What shipped |
| :--- | :--- | :--- | :--- |
| R0 | 0.1.0-r0 | 2026-12-22 | The contract schemas and the command foundation: `doctor`, `describe` and `contracts validate`, with the exit code table. |
| R1 | 0.2.0-r1 | 2026-12-22 | The control-plane core: the L0 to L3 layers, the budget formulas, a SQLite store with compare-and-swap, the session lock, and `context admit`. |
| R2 | 0.3.0-r2 | 2026-12-23 | The window controller with its states and the AIMD budget, output offload, filter and restore, the atomic blob store, and the `window` commands. |
| R4 | 0.4.0-r4 | 2026-12-23 | Session checkpoint and restore with authorization checks, append-only telemetry with redaction, and `benchmark run` over the sample fixtures. |
| R4.1 | 0.4.1-r4.1 | 2026-12-23 | Hardening: the seven-action reconciliation with transactional invalidation, a recalibrated token counter, the three cache-stability levels, the proportional budget and relevance ranking used by the benchmark, and the package check. |
| R3 | 0.5.0-r3 | 2026-12-24 | The code data plane: `ctx read` with WASM syntax parsing and Git freshness, the read-only MCP server, and `output gc`. |

The released versions are tagged in Git, and each one has an entry in [`CHANGELOG.md`](https://github.com/Tiao553/aether/blob/master/CHANGELOG.md).

## What comes next

The next round, R5, connects Aether to real agent hosts through a lifecycle bridge, and it starts with one first integration chosen under ADR-006. The candidates are GitHub Copilot, Antigravity, Codex and Claude, and OpenCode is deferred.

R5 has not started. It is optional, and the first step is to define its scope and write the decision record for the first host. The current release has no host integration.

## Records

Each round has its own folder in `.agents/sdd/archive/`. Every folder holds a runbook and a ship report, along with the definition, design, build and validation files for that round:

- [R0 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R0-CONTRACTS-CLI-FOUNDATION)
- [R1 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R1-CONTROL-PLANE-CORE)
- [R2 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R2-TCP-AIMD-OUTPUT-PLANE)
- [R4 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R4-CONTINUITY-TELEMETRY)
- [R4.1 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R4.1-CORE-HARDENING-ADAPTIVE-CONTEXT)
- [R3 records](https://github.com/Tiao553/aether/tree/master/.agents/sdd/archive/R3-CTX-DATA-PLANE)

The round control document, which tracks the status of every round in one table, is [`design/ROUND_CONTROL.md`](https://github.com/Tiao553/aether/blob/master/design/ROUND_CONTROL.md). The changelog, the round records and the control document are all written in Portuguese.

## Next

- [Decisions](decisions.md) lists the design records that the rounds implemented.
- [Contributing](contributing.md) explains how to work in the repository and run the gate.
- [Home](../index.md) returns to the overview.
