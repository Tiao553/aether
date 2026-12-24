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

## Agent hosts

[Hooks](../guides/agent-hosts.md) run inside your agent, so they read untrusted payloads and edit host settings.

| If this happens | Aether |
| :--- | :--- |
| A hook payload is huge, malformed or hostile | Caps stdin at 10 MiB and 200,000 JSON values, accepts only a JSON object, validates ids, never turns a payload value into a command, and exits `0` without a decision |
| A host settings file holds hooks of others | Edits only its own entries, byte for byte reversible; invalid JSON, links and network shares are refused before any write |
| A tool output points at a file outside the host's output folder | Does not read it; keeps the native output. Network (UNC) and device paths are refused before any file access |
| A project plants `taskkill.exe`, `node.exe`, `git.exe` or `rg.exe` | Never runs a program from the current directory: system tools are called by full path, others are found on `PATH`, and child processes get `NoDefaultCurrentDirectoryInExePath=1` |
| A provider or settings file is broken | Reports the file name and position, never its content |
| An install manifest arrives with the project | Refuses it when Git tracks it, or when there is a `.git` and Git cannot say. `uninstall` removes only Aether hook commands, and writes the saved copy of your settings back only when it says the same as the file without them |
| Injected context tries to close its own block | Escapes the delimiter and labels the block as untrusted data |
| A secret is in a prompt, argument or output | Keeps prompts out of telemetry and redacts known patterns in it |

!!! warning "A cloned repository brings its own context"
    The hooks use whatever is already in `.aether/providers/` and `.aether/aether.db`, also when they came with a clone. Those files are injected into the prompt, and an authorization file committed there, with a newer `issued_at`, wins over yours. Before you install in a repository you did not create, look at its `.aether/` folder.

What the hooks do **not** do:

- **The restore command in a pointer says `node`, not a full path.** The model runs it in its own shell. If that shell is `cmd.exe` and its folder holds a `node.exe`, as a cloned repository may, that file runs instead of Node.js. PowerShell does not search the current folder. Look for a `node.exe` in a repository you did not create, and read a command before you approve it.
- **Offloading is not redaction.** `.aether/blobs/` keeps the original output, secrets included, and Antigravity keeps its own copy.
- **`--enforce` is not a sandbox.** It applies only to proven host versions and when the authorization file can be read. When the hook cannot decide (an error or its internal deadline), the tool runs. If Node.js itself cannot start, Copilot refuses tools. Modes that approve tools on their own are not all covered.
- **Project hook files hold absolute paths of your machine.** Do not commit them.
- **The install manifest keeps a copy of your host settings** in `.aether/hosts/`, kept out of Git by `.aether/.gitignore`. In a folder without Git (a ZIP, a copy) Aether cannot tell where a manifest came from. It can then make `uninstall` remove Aether hooks, or nothing, but it cannot add content to your settings.

## Size limits

| Input | Limit |
| :--- | ---: |
| A request, log, contract, candidate file or stored output | 10 MiB |
| All provider files together | 100 files, 20 MiB (authorizations are also read past 100 files) |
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
