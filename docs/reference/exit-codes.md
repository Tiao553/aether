# Exit codes

This page lists the exit codes the CLI returns, which stream each one writes to, and how to handle each one in a script.

Every command uses the same six codes. Check `$?` in Bash or `$LASTEXITCODE` in PowerShell after each call.

## Code table

| Code | Name | stdout | stderr | Meaning |
|------|------|--------|--------|---------|
| 0 | `OK` | one JSON document | empty | The command succeeded. |
| 2 | `INVALID_SCHEMA_OR_ARGS` | empty | JSON error | The input is invalid, the schema version does not match, or the arguments are wrong. Nothing was written. |
| 3 | `BLOCKED_REQUIRED_CONTEXT` | JSON report | empty | A required item does not fit the budget, a required reference is missing, or a restore was blocked. |
| 4 | `CAS_REVISION_CONFLICT` | JSON report | empty | The revision you expected does not match the session's current revision. |
| 5 | `PROVIDER_UNAVAILABLE` | empty | JSON error | A required provider is unavailable. See the note below. |
| 6 | `OPERATIONAL_FAILURE` | empty | JSON error | An I/O, environment or internal failure. It also covers unknown sessions and artifacts outside your scope. |

Exit codes 2, 5 and 6 are process errors. Exit codes 3 and 4 are decisions about the request. The command prints the report that explains the decision, so your harness can read it.

Exit codes 0, 3 and 4 print their result on stdout. Exit codes 2, 5 and 6 print one JSON error object on stderr, with or without `--json`. The other stream stays empty, so a script can parse whichever one has content.

## Why exit 6 does not reveal other scopes

For a session, exit 6 uses the same message whether the session does not exist or belongs to another workspace or project. A caller cannot use that message to learn which sessions exist outside its scope. For an artifact, `output restore` returns exit 6 with "Artifact não encontrado no escopo autorizado" when you ask for it under another workspace.

## Exit 5 in practice

Exit 5 is part of the contract, so scripts should handle it. The bundled file-based providers do not return exit 5 from the CLI. A missing providers directory returns exit 3 with `missing_required_ref` when the request lists required references.

## Writes on failure

A command that ends with exit 2 or exit 3 before it writes anything does not create the database file. You can use this to check whether a run touched the store. The `.aether/` directory may still exist if an earlier command created it.

## Troubleshooting

Find the reason or message in the first column, then follow the fix in the second.

| Reason or message | Exit | What it means | Fix |
|-------------------|------|---------------|-----|
| "Nenhum diretório de providers informado" | 2 | `context admit` got no providers directory. Each run needs one. | Add `--providers-dir <path>`, for example `--providers-dir assets/benchmarks/contracts/valid`. |
| `missing_required_ref` | 3 | A required reference, such as `handoff:T-...`, is not in the providers directory. A missing directory produces the same result. | Check the `--providers-dir` path. The directory must hold the provider files, such as `assets/benchmarks/contracts/valid`. |
| `l0_budget_overflow` | 3 | The L0 items do not fit in the available budget. L0 must fit whole. | Reduce the L0 items, or raise `input_limit` in the model profile. |
| `cas_revision_conflict` | 4 | The `expected_revision` in your request or payload is not the session's current revision. | Read the current revision with `window inspect`, then send that value. |
| `untrusted_l0_forbidden` | 0 (listed in `omissions`) | A candidate item asked for L0, which only trusted items may use. The item is omitted. | Leave the candidate in L2 or L3. This is not an error. |
| `authorization_expired` | 3 | The authorization's `expires_at` is before the clock you passed to `--now`, or the current time if you passed none. | Pass a `--now` inside the authorization's validity period, or issue a new authorization. |
| `authorization_revoked` | 3 | The authorization's `status` is `revoked`. | Do not restore this checkpoint. Use a current authorization. |
| `revision_mismatch` | 3 | The session has moved on since the checkpoint was saved. | Create a new checkpoint from the current session. |
| `scope_mismatch` | 3 | The scope inside the authorization does not match the checkpoint. (A wrong scope in the payload itself gives exit 6.) | Use the same `workspace_id`, `project_id` and `role` in every file. |
| `symbol_not_found` | 3 | `ctx read` found no symbol with that name in the file. | Check the symbol name, or read the whole file instead. |
| `file_not_found` | 3 | `ctx read` found no file at that path under `--root`. | Check the path and the `--root` value. |
| `stale_git_revision` | 3 | The `--expected-git-rev` value is not the file's current revision. | Pass the revision that `ctx read` reports, or update the expected value. |
| "Segmento de caminho proibido em URI ctx://" | 2 | The `ctx://` URI contains `..`. | Use a path inside the root, with no `..`. |
| "Flag obrigatória --read-only ausente" | 2 | `mcp serve` was started without `--read-only`. | Add `--read-only`. |
| "Rewrites concorrentes proibidos" | 2 | `output filter` got both `--snip` and `--rtk`. | Pass only one engine. |
| "Payload inválido para o schema" | 2 | `contracts validate` found a violation, such as a missing required field. | Fix what the `details` list names. |
| "Sessão não encontrada no escopo autorizado" | 6 | The session does not exist, or it belongs to another scope. | Check the session ID and the `--workspace` and `--project` values. |
| "Artifact não encontrado no escopo autorizado" | 6 | The artifact does not exist in this scope. | Check the URI, and the `--workspace` and `--project` values. |
| "UNIQUE constraint failed: checkpoints.checkpoint_id" | 6 | The `checkpoint_id` was already used. | Give the new checkpoint a new `checkpoint_id`. |

The Portuguese messages are quoted exactly as the CLI prints them.

## Handling codes in a shell

Bash:

```bash
node dist/cli/bin.js context admit assets/benchmarks/r1/request-valid.json --providers-dir assets/benchmarks/contracts/valid --json
echo $?
```

PowerShell:

```powershell
node dist/cli/bin.js context admit assets/benchmarks/r1/request-valid.json --providers-dir assets/benchmarks/contracts/valid --json
$LASTEXITCODE
```

A script can branch on the code:

```bash
node dist/cli/bin.js window maintain --session sess-r1-01 --expected-revision 2 --workspace ws-01 --project proj-a --json > /dev/null
case $? in
  0) echo "maintained" ;;
  4) echo "revision changed; run window inspect and retry" ;;
  *) echo "failed; read stderr" ;;
esac
```

Exit 4 means the call changed nothing, so you can read the revision again and retry.

## Next

- [CLI reference](cli.md): every command and flag.
- [Sessions](../guides/sessions.md): the checkpoint and restore cases that return exit 3 and exit 6.
- [Security](security.md): what the scope checks protect against.
