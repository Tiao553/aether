# Decisions

Nine choices shaped Aether. Each row links to the full record: context, rejected options and consequences, in Portuguese.

| ADR | Decision | Status |
| :--- | :--- | :--- |
| [ADR-001](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md) | Validate every payload with JSON Schema 2020-12 in strict mode, use one common envelope, and return one of six fixed exit codes. | Accepted |
| [ADR-002](https://github.com/Tiao553/aether/blob/master/design/ADR-002-sqlite-driver-windows-node-lts.md) | Store state with the SQLite module built into Node, in WAL mode with FTS5, so no native module has to be compiled on Windows. | Accepted |
| [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) | Count tokens with a deterministic lexical counter instead of a provider's tokenizer, and calibrate it offline against public tokenizers. | Accepted, calibrated |
| [ADR-004](https://github.com/Tiao553/aether/blob/master/design/ADR-004-output-filter-and-atomic-blob-store.md) | Allow only one output filter at a time, Snip or RTK, and keep the raw output in a SHA-256 blob store written atomically. | Accepted |
| [ADR-005](https://github.com/Tiao553/aether/blob/master/design/ADR-005-d3-compaction-seam.md) | Make compaction fully deterministic, as checkpoint and renew with no LLM summary, and leave a seam for a possible future mode. | Accepted |
| [ADR-006](https://github.com/Tiao553/aether/blob/master/design/ADR-006-host-adapters-and-lifecycle-hooks.md) | Connect Claude Code, Codex, Copilot CLI and Antigravity through reversible lifecycle hooks, with one handler that never blocks on failure and claims only what was proven per host version. OpenCode is deferred. | Proposed |
| [ADR-007](https://github.com/Tiao553/aether/blob/master/design/ADR-007-reconciliation-invalidation-and-materialized-stability.md) | Reconcile items by revision using seven actions, invalidate revoked context in one transaction, and report cache stability at three levels. | Accepted |
| [ADR-008](https://github.com/Tiao553/aether/blob/master/design/ADR-008-proportional-budget-relevance-and-large-artifacts.md) | Scale the budget with the window size, score relevance with a versioned deterministic rule, and set explicit policies for large artifacts. | Accepted |
| [ADR-009](https://github.com/Tiao553/aether/blob/master/design/ADR-009-ctx-data-plane-wasm-treesitter-and-mcp-readonly.md) | Read code with a WASM syntax parser, fall back to text splitting, and expose reading through a read-only MCP server over stdio. | Accepted |

ADR-006 stays proposed until version 0.6.0 ships.

## Studies behind them

- **Host capability matrix** ([`CAPABILITY_MATRIX_HOSTS.md`](https://github.com/Tiao553/aether/blob/master/design/CAPABILITY_MATRIX_HOSTS.md)) records what each host can do, per proven version. It is the evidence behind ADR-006.
- **Scientific references assessment** ([`SCIENTIFIC_REFERENCES_ASSESSMENT.md`](https://github.com/Tiao553/aether/blob/master/design/SCIENTIFIC_REFERENCES_ASSESSMENT.md)) reviews the papers, official documentation and existing implementations behind the design, with the license of each one.

To add a decision, copy the structure of an existing record in `design/`, use the next free number, and add a row here.
