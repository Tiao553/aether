# Exit codes

Branch on the exit code, then read the one stream that has content.

The exit code tells you where the command stopped. Here is `context admit`, door by door:

![One command moving left to right through doors for exit codes 2, 5, 3, 4 and 6, each with a short meaning, to exit 0 at the end](../assets/scene-exit-map.svg)

Only exit 0 writes. Behind any other door the session is exactly as it was, so you can fix the cause and call again.

| Code | Name | Read | What happened | What to do |
| :---: | :--- | :--- | :--- | :--- |
| **0** | `OK` | stdout | It worked | Check `omissions` for items left out |
| **2** | `INVALID_SCHEMA_OR_ARGS` | stderr | Bad input or flags | Fix the call |
| **3** | `BLOCKED_REQUIRED_CONTEXT` | stdout | Required context or permission is missing | Read `reason`, do not retry as is |
| **4** | `CAS_REVISION_CONFLICT` | stdout | Someone wrote first | Read the revision, then retry |
| **5** | `PROVIDER_UNAVAILABLE` | stderr | A provider did not answer | Retry later |
| **6** | `OPERATIONAL_FAILURE` | stderr | I/O failure, or not in your scope | Check IDs, scope and disk |

Codes 3 and 4 are decisions, so they come with a full report. Errors are JSON even without `--json`. Exit 5 is part of the contract, but the bundled providers do not cause it today.

## Hook handler and host commands

**`aether hook run` is the exception: it always exits `0`.** A host treats a failing hook in ways that can block your work, so an Aether failure is silent towards the host. The cause goes to stderr and to `.aether/telemetry/hooks.ndjson`. Blocking a tool is an explicit answer in the host's format, never an exit code.

The `host` commands use the table above: `2` for a host file that cannot be edited safely (invalid JSON, a link, a network share) or a bad flag, `6` when the manifest is corrupt, the entries are unknown to it, or another host operation holds the lock. In both cases nothing is written.

## In a script

=== "Bash"

    ```bash
    aether window maintain --session sess-r1-01 --expected-revision 2 --workspace ws-01 --project proj-a --json > /dev/null
    case $? in
      0) echo "done" ;;
      4) echo "revision changed: inspect and retry" ;;
      *) echo "failed: read stderr" ;;
    esac
    ```

=== "PowerShell"

    ```powershell
    aether window maintain --session sess-r1-01 --expected-revision 2 --workspace ws-01 --project proj-a --json | Out-Null
    switch ($LASTEXITCODE) {
      0 { "done" }
      4 { "revision changed: inspect and retry" }
      default { "failed: read stderr" }
    }
    ```

## Find your error

### Reasons, in `reason` or `omissions`

| Reason | Exit | Fix |
| :--- | :---: | :--- |
| `l0_budget_overflow` | 3 | Shorten the L0 item, or raise `input_limit` |
| `missing_required_ref` | 3 | Check `--providers-dir`: it does not contain the item, or does not exist |
| `authorization_expired` | 3 | Get a current authorization |
| `authorization_revoked` | 3 | Stop. Ask for a new authorization |
| `scope_mismatch` | 3 | Use the authorization for this scope |
| `revision_mismatch` | 3 | The session moved on. Take a new checkpoint |
| `prefix_digest_mismatch` | 3 | L0 or L1 changed since. Take a new checkpoint |
| `checkpoint_digest_corrupted` | 3 | The stored snapshot was altered. Do not trust it |
| `symbol_not_found`, `file_not_found` | 3 | Check the `ctx://` address and `--root` |
| `stale_git_revision` | 3 | The code moved. Read it again |
| `cas_revision_conflict` | 4 | Run `window inspect` and use its `revision` |
| `untrusted_l0_forbidden` | 0 | Expected: outside items cannot enter L0 |
| `cwnd_l3_exceeded`, `budget_exceeded` | 0 | [The window is full](../guides/context-window.md#when-the-window-is-full) |

### Messages, quoted as the CLI prints them

| Message | Exit | Fix |
| :--- | :---: | :--- |
| "Nenhum diretório de providers informado" | 2 | Add `--providers-dir <path>` |
| "Payload inválido para o schema" | 2 | Fix what `details` lists |
| "Segmento de caminho proibido em URI ctx://" | 2 | Remove `..` from the address |
| "Rewrites concorrentes proibidos" | 2 | Choose `--snip` or `--rtk`, not both |
| "Flag obrigatória --read-only ausente" | 2 | Add `--read-only` |
| "Sessão não encontrada no escopo autorizado" | 6 | Check `--session`, `--workspace` and `--project` |
| "Artifact não encontrado no escopo autorizado" | 6 | Use the scope that stored it |
| "UNIQUE constraint failed: checkpoints.checkpoint_id" | 6 | Choose a new `checkpoint_id` |

"Not found" and "not yours" share one message on purpose: it reveals nothing about other scopes.
