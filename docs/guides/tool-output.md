# Tool output

This guide shows how to keep a long command output, such as a test log, out of the prompt while keeping the original available.

A failing test run can produce a large log. The sample log in this repository, `assets/benchmarks/outputs/pytest-fail.log`, is 20910 bytes and 7454 tokens. Most of those lines are passing tests. You need the failure, its traceback, and the command that produced it. You may need the rest later, but not in every turn.

Aether handles this in three steps: it stores the raw output, it produces a shorter version, and it lets you restore the original by its URI.

## Offload: store the raw output

`output offload` writes the file to the blob store under its SHA-256 hash, and it indexes the metadata in SQLite FTS5 so you can search it later.

```bash
node dist/cli/bin.js output offload assets/benchmarks/outputs/pytest-fail.log --workspace ws-01 --project proj-a --session sess-1 --json
```

The result, shortened:

```json
{"schema":"aether.OutputOffloadResult/v1","artifact_uri":"artifact://sha256/f0c170dd0302a26cdd4a2725d14d20e5fe7644f6068667741ead4673c3d7f0d9","byte_size":20910,"raw_tokens":7454,"filter_engine":"none","transform_lineage":"RAW_OFFLOAD","deduplicated":false,"command":"pytest -vv tests/","exit_code":1,"session_id":"sess-1"}
```

Two fields matter most. `artifact_uri` is the address you use later. `raw_tokens` is the cost of putting the whole log into the prompt.

The command reads `cwd`, `command` and `exit_code` from the log when it can. Use `--cwd`, `--command` and `--exit-code` to override them when the log does not contain them.

The store is scoped. An artifact is visible only under the workspace and project it was stored with. The sample is stored under `ws-01` and `proj-a`.

## Filter: produce a shorter version

`output filter` applies one of two built-in filters to the output. You choose one engine for each call:

- `snip` collapses runs of passing test lines into a single line, such as `[snip: collapsed 78 passing lines]`. It keeps failure lines, tracebacks and the metadata.
- `rtk` replaces the passing lines with counts, such as `passed: 79` and `failed: 1`. It keeps the failure lines and the traceback, indented. It also shortens repeated directory paths.

Both filters keep the command, the working directory, the exit code and the diagnostics. Passing both `--snip` and `--rtk` is an error (exit 2).

```bash
node dist/cli/bin.js output filter assets/benchmarks/outputs/pytest-fail.log --engine snip --workspace ws-01 --project proj-a --session sess-1 --json
```

The result, with `filtered_output` shortened:

```json
{"schema":"aether.OutputFilterResult/v1","artifact_uri":"artifact://sha256/f0c170dd0302a26cdd4a2725d14d20e5fe7644f6068667741ead4673c3d7f0d9","raw_tokens":7454,"filtered_tokens":356,"tokens_saved":7098,"filter_engine":"snip","deduplicated":true,"preserved":{"cwd":"C:/workspace/sample-project","command":"pytest -vv tests/","exit_code":1,"diagnostic_count":7,"path_count":2},"filtered_output":"[filter=snip lineage=D3_TCP_MICRO_FOLD restore_uri=artifact://sha256/f0c170dd0302a26cdd4a2725d14d20e5fe7644f6068667741ead4673c3d7f0d9]\ncwd: C:/workspace/sample-project\ncommand: pytest -vv tests/\nexit_code: 1\n=== test session starts ===\n...\n[snip: collapsed 78 passing lines]\ntests/unit/test_auth_guard.py::test_revoked_authorization_blocks_restore FAILED [ 99%]\n...\nPermissionError: TaskAuthorization/v3 revoked for warm cache restore\n========================= 1 failed, 79 passed in 1.42s ========================\n"}
```

Read the `filtered_output` field first. It is what you would put in the prompt. The `raw_tokens` and `filtered_tokens` fields show the difference: 7454 tokens became 356 with `snip`. The same log with `--rtk` became 320 tokens. The `preserved` object lists the fields the filter kept from the original.

`deduplicated: true` means the raw output was already stored, so the filter reused it. The `artifact_uri` is the same as the one from the offload step.

Token counts are estimates from the built-in counter, not counts from a model provider.

You can also pass an `artifact://` URI as the input to `output filter`, to filter an output that is already stored.

## Restore: get the original back

`filtered_output` always includes a `restore_uri`. Pass it to `output restore` to get the original text back.

```bash
node dist/cli/bin.js output restore artifact://sha256/f0c170dd0302a26cdd4a2725d14d20e5fe7644f6068667741ead4673c3d7f0d9 --workspace ws-01 --project proj-a --json
```

The result includes `"verified": true` and the `content` field. Aether checks the SHA-256 hash of the stored bytes before it returns them, so `verified` tells you the content matches what was offloaded. The `content` field holds the full 20910-byte log.

Restore only works inside the scope where the artifact was stored. The same URI under another workspace returns exit 6, with the message "Artifact não encontrado no escopo autorizado". See [Exit codes](../reference/exit-codes.md).

To find an artifact when you do not have its URI, search with FTS5:

```bash
node dist/cli/bin.js output restore --query PermissionError --workspace ws-01 --project proj-a --json
```

The search returns `count` and a `matches` list. Each match has an `artifact_uri`, the `filter_engine`, the command and a short `summary_text`. The `--limit` flag caps the number of matches. Its default is 50.

If your query contains special characters, the command quotes them for you. The `safe_fts_query` field shows the query that was run.

## Clean up: gc

Blobs that no record refers to are kept until you remove them. `output gc` finds and removes them. Run it with `--dry-run` first:

```bash
node dist/cli/bin.js output gc --dry-run --json
```

The sample run found one referenced blob and no orphans, so nothing was removed:

```json
{"schema":"aether.OutputGcResult/v1","dry_run":true,"scanned_blobs":1,"referenced_blobs":1,"preserved_blob_count":1,"orphan_blobs_found":0,"orphan_blobs_deleted":0,"bytes_reclaimed":0,"candidate_blob_paths":[],"deleted_blob_paths":[]}
```

Without `--dry-run`, the command deletes the orphan blobs and the temporary files older than `--max-temp-age-ms`, which defaults to 60000. Run `--dry-run` first to see what would be removed.

## Which engine to choose

Use `snip` when you want the test structure preserved, with passing runs collapsed. Use `rtk` when you want a compact count summary and the failure traces. Both reduce the sample to a few hundred tokens. The sample does not show that one keeps more of the evidence you need, so check the `filtered_output` of each on your own logs before you choose.

The benchmark measures both filters on a set of five bundled fixtures. The numbers are in [Benchmarks](benchmarks.md).

## Next

- [CLI reference](../reference/cli.md): all flags for the `output` commands.
- [Context window](context-window.md): how the filtered output fits in the window.
- [Reading code](reading-code.md): the other way to keep large inputs small.
