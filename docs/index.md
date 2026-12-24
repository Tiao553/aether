# Aether documentation

This page explains what Aether is, who it is for, and which page to read for your goal.

Aether is a local command-line tool that decides what goes into an AI coding agent's context window, and it keeps those decisions stable from one turn to the next. It works on JSON files and a local SQLite database. It does not call an LLM and it does not send prompts anywhere.

Items in a context window are not equally important, and treating them alike is how required ones get lost. Aether sorts them into four layers with different rules. Items in the top layer, L0, must always be present, and a command that cannot fit them stops rather than dropping them.

![Aether banner: four stacked context layers feeding one deterministic core](assets/aether-hero.jpg)

Look at the picture from top to bottom. The amber L0 layer carries a lock because nothing in it can be dropped. L1 is stable knowledge that keeps its content and order, so the provider's KV cache (stored work for an unchanged prompt prefix) can be reused. L2 is structured material, and L3 at the bottom is the volatile tail that can be folded or evicted. The lines on the right join all four layers to one core, labeled D3, WAL and CAS. D3 is the project's name for fully deterministic processing. WAL is the SQLite journaling mode it uses. CAS (compare-and-swap) means a write is accepted only when the session is still at the revision the caller read.

## Who it is for

Aether is for developers who build or operate agent tooling and need to know exactly what context a model received. It is useful when you want to:

- make sure required rules and handoffs are never dropped silently;
- keep the start of a prompt stable so the provider cache keeps working;
- stop two processes from overwriting each other's session;
- keep output from other projects, and untrusted text, out of the prompt;
- store large command output once and restore it byte for byte when needed.

## Start here

| I want to... | Read |
| :--- | :--- |
| Install Aether and check that it runs | [Installation](getting-started/installation.md) |
| Run one admission from start to finish | [First admission](getting-started/first-admission.md) |
| Understand the layers and the token budget | [Layers and budget](concepts/layers-and-budget.md) |
| Understand how a request is admitted or refused | [Admission](concepts/admission.md) |
| Understand how the window grows and shrinks | [Adaptive window](concepts/adaptive-window.md) |
| Read a slice of code without sending the syntax tree | [CTX data plane](concepts/ctx-data-plane.md) |
| Look up a command or a flag | [CLI reference](reference/cli.md) |
| Look up what an exit code means | [Exit codes](reference/exit-codes.md) |
| Check the JSON contracts | [Contracts](reference/contracts.md) |
| Review the threat model and limits | [Security](reference/security.md) |
| Store and restore command output | [Tool output guide](guides/tool-output.md) |
| Save a session and resume it safely | [Sessions guide](guides/sessions.md) |
| Connect a client through the read-only MCP server | [MCP server guide](guides/mcp-server.md) |
| Inspect or relieve a window under pressure | [Context window guide](guides/context-window.md) |
| Read one symbol or line range from the command line | [Reading code guide](guides/reading-code.md) |
| Read the benchmark output | [Benchmarks guide](guides/benchmarks.md) |
| Contribute or run the docs locally | [Contributing](project/contributing.md) |

## What Aether is not

- Aether is not an agent. It makes no decisions about what to do next and it runs no tools on its own.
- Aether does not call an LLM. It does not summarize, rank with a model, or count tokens with a provider's tokenizer.
- Aether does not send prompts or data to any network service. The read-only MCP server works over stdio and has no network access.
- Aether is not a daemon. Each command runs, writes its result, and exits.

## Next

- [Install Aether](getting-started/installation.md)
- [Read the layers and budget](concepts/layers-and-budget.md)
- [Read the limits in the README](https://github.com/Tiao553/aether/blob/master/README.md#current-limits)
