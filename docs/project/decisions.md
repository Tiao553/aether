# Decisions

This page lists the design decisions behind Aether, each with its outcome in one sentence, and links to the full record.

Each significant decision is written up as an Architecture Decision Record (ADR) in the `design/` folder. An ADR records the context, the decision, the alternatives that were rejected and the consequences. Two studies in the same folder support the decisions. They are not decisions themselves, but they explain where the choices came from.

The records are written in Portuguese. The links below go to the files on GitHub, so you can read the full text there.

## Decision records

| ADR | Decision | Status |
| :--- | :--- | :--- |
| [ADR-001](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md) | Validate every payload with JSON Schema 2020-12 in strict mode, use one common envelope, and return one of six fixed exit codes. | Accepted |
| [ADR-002](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md) | Store state with the SQLite module built into Node, in WAL mode with FTS5, so no native module has to be compiled on Windows. | Accepted |
| [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) | Count tokens with a deterministic lexical counter instead of a provider's tokenizer, and calibrate it offline against public tokenizers. | Accepted, calibrated |
| [ADR-004](https://github.com/Tiao553/aether/blob/master/design/ADR-004-output-filter-and-atomic-blob-store.md) | Allow only one output filter at a time, Snip or RTK, and keep the raw output in a SHA-256 blob store written atomically. | Accepted |
| [ADR-005](https://github.com/Tiao553/aether/blob/master/design/ADR-005-d3-compaction-seam.md) | Make compaction fully deterministic, as checkpoint and renew with no LLM summary, and leave a seam for a possible future mode. | Accepted |
| ADR-006 | Choose the first real host to integrate from GitHub Copilot, Antigravity, Codex and Claude, with OpenCode deferred. | Planned |
| [ADR-007](https://github.com/Tiao553/aether/blob/master/design/ADR-007-reconciliation-invalidation-and-materialized-stability.md) | Reconcile items by revision using seven actions, invalidate revoked context in one transaction, and report cache stability at three levels. | Accepted |
| [ADR-008](https://github.com/Tiao553/aether/blob/master/design/ADR-008-proportional-budget-relevance-and-large-artifacts.md) | Scale the budget with the window size, score relevance with a versioned deterministic rule, and set explicit policies for large artifacts. | Accepted |
| [ADR-009](https://github.com/Tiao553/aether/blob/master/design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) | Read code with a WASM syntax parser, fall back to text splitting, and expose reading through a read-only MCP server over stdio. | Accepted |

ADR-006 is the one open decision. It is planned for the next step, host integration, and has no file yet. The other eight records describe what is built.

A few notes on the table:

- ADR-003 is marked as calibrated because the counter in use is the calibrated version, which was measured against the reference tokenizers after the first version was written.
- ADR-005 says the compaction in this release is deterministic and does not summarize with an LLM. The seam it describes is an interface that a later mode could plug into without changing the domain code.
- ADR-007 and ADR-008 supply the rules the [adaptive window](../concepts/adaptive-window.md) page describes.

## Studies

Two studies in the same folder inform the decisions above.

- **Host capability matrix** ([`CAPABILITY_MATRIX_HOSTS.md`](https://github.com/Tiao553/aether/blob/master/design/CAPABILITY_MATRIX_HOSTS.md)) compares the candidate hosts by what each one can do. It is the reference for the host choice in ADR-006.
- **Scientific references assessment** ([`SCIENTIFIC_REFERENCES_ASSESSMENT.md`](https://github.com/Tiao553/aether/blob/master/design/SCIENTIFIC_REFERENCES_ASSESSMENT.md)) reviews the papers, official documentation and existing implementations behind the design, with the license of each one.

## Adding a decision

Use the next free number and copy the structure of an existing record. Put the file in `design/`, add a row to the table above, and link it from the page that depends on it. Do not renumber existing records.

## Next

- [Architecture](../concepts/architecture.md) shows how the decisions are applied in the code.
- [Roadmap](roadmap.md) shows which decisions shipped in which release.
- [Contributing](contributing.md) explains how to propose a change.
