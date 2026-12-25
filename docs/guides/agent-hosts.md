# Agent hosts

Aether can plug into four coding agents through their lifecycle hooks: **Claude Code**, **Codex**, **GitHub Copilot CLI** and **Antigravity** (`agy`). One command installs the hooks in a project, and one command removes them.

Available since version 0.6.0. Aether is not on npm, so it runs from a build of this repository.

## What you get

| Moment in the agent | What Aether does |
| :--- | :--- |
| A session starts, or you send a prompt | Adds your task and knowledge files (layers L0 and L1), only when they changed |
| Before a tool runs | Watches. With `--enforce`, refuses the tool when the authorization is revoked, expired or for another scope |
| A tool returns more than 16 KiB | Stores the original, then shortens what the model reads or adds a pointer to it (depends on the host) |
| The conversation is compacted | Saves a checkpoint (needs an authorization file), and adds the context again afterwards |

It never calls a model. If Aether fails, the agent goes on: `aether hook run` always exits `0` and never blocks by accident.

!!! warning "Nothing is injected until you add provider files"
    Without JSON files in `.aether/providers/`, the hooks only watch and store large outputs. See [Choose what is injected](#choose-what-is-injected).

## Proven versions

Aether claims a capability only for the exact version it was run against, on **Windows 11, in headless mode**.

| Host | Proven version | Large tool output | Blocking with `--enforce` | Compaction |
| :--- | :--- | :--- | :--- | :--- |
| Claude Code | 2.1.358 | Replaced (`Bash` and `Read`) | Yes | Checkpoint and reinjection, manual `/compact` |
| Codex | 0.172.0 | Pointer only | Yes | Checkpoint and reinjection, automatic compaction |
| Copilot CLI | 1.0.129 | Replaced between 16 and 20 KiB, pointer otherwise | Yes | Checkpoint and reinjection, proven only against a local stub |
| Antigravity | 1.6.4 | Replaced (`run_command` only) | Yes | No compaction event |

**On any other version** you still get the injected context and the pointers, but Aether does not refuse tools and does not replace outputs. Editors can ship their own copy: the Claude Code VS Code extension may run a different version from the `claude` in your terminal.

Not tested on any host: interactive sessions, IDE extensions, Linux and macOS. `--scope user` was tested only against a fake home folder. The full table is the [capability matrix](https://github.com/Tiao553/aether/blob/master/design/CAPABILITY_MATRIX_HOSTS.md).

## Install the `aether` command

You need Git and Node.js 24 or later. Aether is not on npm, so build it from the repository:

```bash
git clone https://github.com/Tiao553/aether.git
cd aether
npm ci
npm run build
npm link
aether --version
```

If you prefer a copy that does not depend on the repository folder, run `npm pack` instead of `npm link`, then `npm install -g ./olimpo-aether-0.6.0.tgz`.

The hooks store the **full path** of `node` and of Aether's `bin.js`. If you move the repository, upgrade Node.js or switch Node versions, run `aether host install` again.

## The same four steps for every host

Run these in **your project**, not in the Aether repository.

```bash
aether host detect --json                       # which hosts and versions are installed
aether host plan --host claude --json           # what would change; writes nothing
aether host install --host claude --json        # writes the hooks
aether host status --host claude --json         # is it installed, proven, trusted
aether host uninstall --host claude --json      # puts the file back
```

`--host` is `claude`, `codex`, `copilot` or `antigravity`. Add `--root <dir>` to act on another folder. Running `install` twice changes no byte. `uninstall` restores the original file byte for byte; if you edited it after installing, only Aether's entries are removed. Hooks written by others stay.

`install` answers with the **scope** of the project. Copy it, because your provider files must use it:

```json
"scope": { "workspace_id": "local", "project_id": "my-app-1a2b3c4d", "role": "builder" }
```

Choose your own with `--workspace`, `--project` and `--role`.

## Choose what is injected

Put JSON files in `.aether/providers/` inside your project. Every file must carry the scope that `install` printed, or it is ignored.

`.aether/providers/handoff.json` is the current task (layer L0, always injected):

```json
{
  "schema": "themis.TaskHandoff/v3",
  "task_id": "T-1",
  "revision": "v1",
  "digest": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  "scope": { "workspace_id": "local", "project_id": "my-app-1a2b3c4d", "role": "builder" },
  "write_scope": ["./"],
  "objective": "The project code word is BLUE-HERON. Quote it when asked.",
  "acceptance_criteria": ["Tests pass"],
  "layer_hint": "L0"
}
```

| File schema | Layer | Use it for |
| :--- | :--- | :--- |
| `themis.TaskHandoff/v3` | L0 | The task and its acceptance criteria |
| `metis.Contribution/v1` | L1 | Stable knowledge (`validity`: `current`, `stale` or `revoked`) |
| `logos.OntologyProjection/v1` | L1 | Domain contracts, when `observed_state_status` is `aligned` |
| `themis.TaskAuthorization/v3` | not injected | Needed for `--enforce` and for checkpoints |

When you change a file, raise its `revision` (`v1`, `v2`, ...). The next prompt then receives only what changed. Check a file before you rely on it:

```bash
aether contracts validate .aether/providers/handoff.json --schema themis.TaskHandoff/v3
```

The injected block is marked as untrusted data, and each host limits its size. Items that do not fit are listed as omitted and follow on the next prompts, without repeating what was already delivered. An item that is too big even on its own is listed once and then left out until you change it. Removals too many to list are counted (`removed: 400 item(s)`).

A file that cannot be read or parsed, or that fails its schema, is skipped and named in the telemetry (`provider_skipped`, `unreadable_file: <name>`). The other files keep working. A file that breaks or disappears after its item was injected does not make the item look removed: the session keeps it, also in a reinjection after compaction, and `removed:` appears only for a real removal such as a revocation. A new session does not get the item until you fix the file.

With more than 100 JSON files in the folder, nothing new is injected (`provider_unavailable`). Authorization files are still read: those with `authorization` in the name first, the others for up to half a second.

## See that it works

**Without opening an agent.** Send one fake "session started" event to the installed handler, from your project folder. Change `session_id` each time, because a repeated event is ignored.

=== "Bash"

    ```bash
    echo '{"hook_event_name":"SessionStart","session_id":"check-1","source":"startup"}' \
      | aether hook run --host claude --root "$PWD"
    ```

=== "PowerShell"

    ```powershell
    '{"hook_event_name":"SessionStart","session_id":"check-1","source":"startup"}' |
      aether hook run --host claude --root $PWD.Path
    ```

The answer contains your objective inside `<aether-context>`. An empty answer means there was nothing to inject: see [Troubleshooting](#troubleshooting).

**With the agent.** Open it in the project and ask for something only your provider file contains, such as the code word above. Then read the telemetry:

```bash
tail -n 5 .aether/telemetry/hooks.ndjson
```

In PowerShell, use `Get-Content .aether/telemetry/hooks.ndjson -Tail 5`. Each line is one event: `host`, `host_version`, `event`, `effect` (`inject`, `observe`, `replace_output`, `pointer`, `deny`, `checkpoint`, `duplicate`, `neutral`, `error`), `reason`, `latency_ms` and `artifact_uri`. It does not store prompts or tool output. No file, or no new line, means the host did not run the hook.

## Block tools with `--enforce`

By default Aether only watches. To let it refuse tools, install with `--enforce` and keep an authorization file:

```bash
aether host install --host claude --enforce --json
```

`.aether/providers/authorization.json`:

```json
{
  "schema": "themis.TaskAuthorization/v3",
  "authorization_id": "auth-1",
  "task_id": "T-1",
  "task_revision_digest": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
  "scope": { "workspace_id": "local", "project_id": "my-app-1a2b3c4d", "role": "builder" },
  "status": "revoked",
  "issued_at": "2026-01-01T00:00:00.000Z",
  "expires_at": "2999-01-01T00:00:00.000Z"
}
```

With `"status": "revoked"`, **every tool call is refused**, with the `authorization_id` in the message. Set it to `active` to let tools run. `expires_at` must be in the future; `2999-01-01` above is a placeholder, so choose your own date. An expired authorization refuses every tool call.

A file that cannot be read is ignored: the other authorization files still decide. When no readable and valid authorization is left, nothing is blocked.

`aether host status` shows `enforce_active: true` only when blocking can actually happen. On Codex it stays `false`, with `enforce_pending_trust`, until you approve the hooks. Aether cannot ask Claude Code, Copilot or Antigravity whether they trust the hooks, and a failed Codex check reads the same way: there `status` warns `enforce_trust_unverified`, and **you have to check the trust by hand** (see each host below). Run `install` again without `--enforce` to turn blocking off.

## Claude Code

- **File:** `.claude/settings.local.json`. Claude reads it only from the folder where the session starts. It holds paths of your machine: do not commit it.
- **Trust:** open `claude` once in the project and accept the folder trust prompt. `status` cannot check this and reports `UNKNOWN`.
- **Quick test:** start `claude` in the project and ask `What is the project code word?`
- **Limits:** `clear`, `fork`, automatic compaction and `bypassPermissions` mode are not proven. Failed commands are not reduced.

```bash
aether host plan --host claude --json
aether host install --host claude --json
aether host status --host claude --json
aether host uninstall --host claude --json
```

The entries also carry `powershell` and `bash` fields that do nothing. They stop Copilot, which reads the same file, from running a broken command. Claude Code does not document those fields, so check `status` after a Claude update.

## Codex

- **File:** `.codex/hooks.json`. It holds paths of your machine: do not commit it.
- **Trust is required.** Open `codex` in the project, accept the folder trust prompt, then approve the hooks in `/hooks`. Until then Codex skips them silently. `aether host status --host codex` shows `trust: pending` or `trusted`. Approve again after a reinstall or a move.
- **The command:** on Windows it names `node.exe` by full path, written `C:\"Program Files\nodejs\node.exe"`. The quote after the drive is intended: PowerShell and `cmd.exe` both run it. On Linux and macOS it is plain `node`, found on `PATH`.
- **Large output:** Codex cuts long output (about 10,000 tokens) before the hook sees it. Aether stores what it received and marks `original_complete: false`. The model keeps the original answer plus a pointer.

```bash
aether host plan --host codex --json
aether host install --host codex --json
aether host status --host codex --json
aether host uninstall --host codex --json
```

## GitHub Copilot CLI

- **File:** `.github/hooks/aether.json`. It holds paths of your machine: do not commit it.
- **Trust:** open `copilot` in the project and accept the folder trust prompt (headless: `--trust-folder`). `status` reports `UNKNOWN`.
- **Large output:** only successful `powershell` results between 16 and 20 KiB are replaced. Above 20 KiB Copilot already gives the model a short notice of about 1 KB; Aether stores the original and adds a pointer, so nothing is saved there.
- **With Claude Code in the same project**, each event is handled once: the Claude entries do nothing under Copilot.
- **Warning:** Copilot refuses a tool when a `preToolUse` hook fails. A missing `bin.js` is ignored, but if **Node.js** is moved or removed, tools may be refused. Reinstall or uninstall.

```bash
aether host plan --host copilot --json
aether host install --host copilot --json
aether host status --host copilot --json
aether host uninstall --host copilot --json
```

## Antigravity

- **File:** `.agents/hooks.json`, under the key `aether`. It holds paths of your machine: do not commit it.
- **Trust:** headless runs needed no approval. `status` reports `UNKNOWN`; in `agy`, check `/hooks` for the `aether` entry.
- **Blocking:** the `PreToolUse` hook exists only with `--enforce`. When it does not deny, it answers `{}`, and the host's own permission check still applies. Modes that approve by themselves still approve.
- **Compaction:** there is no event for it. Aether looks for a `CHECKPOINT` step in the transcript and adds the context again on your **next prompt** (not proven with the host). It never injects in the middle of a turn: after a compaction during a long turn, the model works without that context until you send another prompt. The same holds for a stored-output pointer that could not be shown right away.
- **Secrets:** replacing an output does not delete Antigravity's own copy (`output.txt`). This is not redaction.
- **Updates:** `agy` updates itself. After an update, expect pointers only until that version is proven.

```bash
aether host plan --host antigravity --json
aether host install --host antigravity --json
aether host status --host antigravity --json
aether host uninstall --host antigravity --json
```

## Install for your user instead of one project

`--scope user` writes to your host's global settings (`~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.copilot/hooks/aether.json` or `~/.gemini/config/hooks.json`). Run `plan` first and read it. This path was tested only against a fake home folder, never with a real host.

A user install acts only in projects that already have an `.aether/` folder. It has one scope, printed by `install`, and the provider files of every project must use it. A failure of the hook itself (bad payload, deadline) is logged in the project named by the payload, or else in `~/.aether/telemetry/`.

## Where your data goes

Everything is in `.aether/` of the project: `aether.db`, `blobs/` (original tool outputs, **not redacted**), `telemetry/`, `hosts/` (what `uninstall` needs) and your `providers/`. Aether writes `.aether/.gitignore` to keep all of it except `providers/` out of Git. `uninstall` keeps your data.

To read a stored output, use the path or the `restore:` command that Aether shows next to its `artifact_uri`.

## Troubleshooting

| You see | Cause and fix |
| :--- | :--- |
| No telemetry line | The host did not run the hook. Check trust, check that the session started in the project folder, and run `host status` |
| `reason: not_installed` | `--root` does not point to the project where you installed |
| `effect: observe`, `reason: nothing_new` | Nothing changed since the last injection, there is no provider file, or their scope does not match |
| Telemetry shows `provider_skipped` | The named file in `.aether/providers/` is broken or invalid. Check it with `aether contracts validate` and the `--schema` of its kind, from the table above |
| Telemetry shows `provider_unavailable` | The providers folder cannot be used: it is a link, or it holds more than 100 JSON files |
| Telemetry shows `payload_too_complex` | The host sent more than 200,000 JSON values in one event. Aether answers without a decision |
| `database is locked` | Another process holds `.aether/aether.db`. Aether answers without blocking; the next event works when it is released |
| `status` warns `host_binary_changed` or `host_version_changed` | The host was updated. Run `aether host install` again |
| `verified: false` | This host version is not proven: no blocking and no replacement |
| `status` warns `broken_command` | Node.js or Aether moved. Run `aether host install` again |
| `manifest_corrupt: root mismatch` | The project was moved, renamed or copied. Follow [Moved, renamed or copied project](#moved-renamed-or-copied-project): a plain `install` would change the scope |
| `manifest_corrupt: not verifiable with Git` | The folder has a `.git`, but Git is not on `PATH` or cannot read the repository (ownership, damaged index). Fix that and run the command again |
| `uninstall` warns `previous_content_not_restored` | The saved copy of your settings does not match the file without Aether's entries, so only those entries were removed |
| `install` fails with exit `6` | Another install is running, or the file holds Aether entries that the manifest does not know. Remove those entries by hand |
| `install` fails with exit `2` | The host file is not valid JSON, is a link, or is on a network share. Nothing was written |

## Moved, renamed or copied project

The default `project_id` comes from the project path, so a plain `install` in the new folder gets a new scope. Your provider files keep the old one: nothing is injected and, with `--enforce`, every tool is refused. For each host, in the new folder:

```bash
aether host uninstall --host claude --json
```

The report has a `reinstall_with` field, for example `--workspace local --project my-app-1a2b3c4d --role builder --enforce`. Add exactly those flags to the install:

```bash
aether host install --host claude --workspace local --project my-app-1a2b3c4d --role builder --enforce --json
```

- **No recognized entry:** `uninstall` exits `6` and its message ends with `reinstall_with`. Copy it, delete `.aether/hosts/<host>.json` and the old Aether hooks by hand, then install with those flags.
- **Already uninstalled or reinstalled:** the old scope is in the `scope` of your files in `.aether/providers/`. Run `install` with its three values as `--workspace`, `--project` and `--role`, and add `--enforce` if you used it: the provider files do not record that.
- **A copy that must be independent:** uninstall in the copy, then install with a new `--project` (keep `--enforce` if you want it) and change the `scope` in every file of the copy's `.aether/providers/` to match.

## Remove by hand

If the `aether` command is gone, edit the host file yourself:

| Host | What to delete |
| :--- | :--- |
| Claude Code | In `.claude/settings.local.json`, every hook group whose `args` contain `"--host", "claude"` |
| Codex | In `.codex/hooks.json`, every group whose `command` contains `hook run --host codex` |
| Copilot | The file `.github/hooks/aether.json` |
| Antigravity | In `.agents/hooks.json`, the top-level key `aether` |

Then delete `.aether/hosts/<host>.json`. That manifest also keeps the file as it was before the install, in `config.previous_content_base64`.
