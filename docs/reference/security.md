# Security

What can go wrong when text from many places ends up in one prompt, and what Aether does about each case.

## Threats and answers

Most threats meet a gate before they reach the prompt. One gets through.

![Four threats approaching from outside, each stopped at a gate: injected text kept out of L0, revoked access checked on every restore, an edited checkpoint refused by SHA-256, and a path with .. or a link refused before opening. One arrow passes the gates: untrusted text can still reach L3, with a label](../assets/scene-threat-gates.svg)

Notice the arrow that passes. Untrusted text can still reach L3, and it carries a label. Read [what it does not protect you from](#what-it-does-not-protect-you-from) before you rely on the labels.

| If this happens | Aether | Exit |
| :--- | :--- | :---: |
| A tool result tells the agent to ignore its rules | Marks it untrusted. It can never enter L0 | 0, listed in `omissions` |
| Access is revoked while a session sleeps | Checks the authorization again on every restore | 3 |
| Someone edits a saved checkpoint | Compares its SHA-256 and refuses it | 3 |
| Code changed after the plan was made | Refuses the read, if you pass `--expected-git-rev` | 3 |
| A caller asks for another project's data | Says "not found", the same as for missing data | 6 |
| A path uses `..`, a link or a network share | Refuses it before opening any file | 2 |
| An MCP client tries to write | Has no tool for it. The server does not start without `--read-only` | 2 |
| A secret shows up in an error or in telemetry | Replaces known key and token patterns before printing | n/a |
| The machine stops during a write | SQLite rolls back, and blobs are renamed only when complete | n/a |

SQL always uses bound parameters, and `git` runs without a shell. A pre-commit hook scans this repository for secrets.

## What it does not protect you from

!!! warning "Read this part twice"
    - **Untrusted text can still reach the prompt.** It stays out of L0 and carries a label. Your harness must respect the label.
    - **Scope is a label, not a login.** Anyone who can run the command can name any workspace or role.
    - **Nothing is encrypted.** Anyone who can read `.aether/` can read your context and logs. Add it to `.gitignore`.
    - **A Themis handoff is believed.** Its format and scope are checked, not its content.
    - **An MCP client can read every file under `--root`.** Do not point it at your home folder.
    - **Redaction works on known patterns.** An unusual secret can pass.

## Size limits

| Input | Limit |
| :--- | ---: |
| A request, log, contract, candidate file or stored output | 10 MiB |
| All provider files together | 100 files, 20 MiB |
| A source file in `ctx read` | 2 MiB |
| One MCP message | 1 MiB |
| A full-text query | 1,024 characters, 32 terms |

??? info "Where each control is in the code"
    | Control | File |
    | :--- | :--- |
    | Layer trust | `src/domain/layers.ts`, `src/adapters/fixture-providers/fixture-providers.ts` |
    | Revocation, scope, authorization | `src/domain/reconciliation.ts`, `src/domain/authorization.ts`, `src/application/restore.ts` |
    | Paths | `src/contracts/path-safety.ts`, `src/adapters/ctx/uri-parser.ts` |
    | Redaction | `src/contracts/exit-codes.ts`, `src/adapters/telemetry/redactor.ts` |
    | MCP | `src/adapters/mcp/mcp-readonly-server.ts` |
    | Storage | `src/adapters/sqlite/sqlite-store.ts`, `src/adapters/blob/atomic-blob-store.ts` |
