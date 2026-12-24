# Tool output

<div class="story-bar" markdown>

1. [Admit](../getting-started/first-admission.md#1-admit-the-task)
2. [Late writer](../getting-started/first-admission.md#2-a-second-writer-arrives-late)
3. [Injection](../getting-started/first-admission.md#3-a-tool-result-asks-for-l0)
4. **[Long log](tool-output.md)**
5. [Revoked](sessions.md)

</div>

**Moment 4.** A test fails, and its log is 7,454 tokens. The agent needs about twenty lines of it. Keep those, and keep the rest within reach.

![Tokens for one failing test log: raw 7,454, snip 356, rtk 320](../assets/chart-log-tokens.svg)

## Shrink the log

```bash
aether output filter assets/benchmarks/outputs/pytest-fail.log --engine snip --workspace ws-01 --project proj-a
```

The raw log is 7,454 tokens, and `snip` collapses its passing lines into counts.

![Left: the raw log as a tall strip of 80 test lines, 79 pale and 1 red, with a traceback, 7,454 tokens. Middle: what the agent gets, 356 tokens, with the passing lines collapsed. Below: the full 20,910-byte original, stored under its artifact address, with an arrow back labelled output restore](../assets/scene-log-anatomy.svg)

The agent gets only the 356-token summary. The original stays stored, and `output restore` brings it back.

This is the `filtered_output` field, the part you give to the agent:

```text
[filter=snip lineage=D3_TCP_MICRO_FOLD restore_uri=artifact://sha256/f0c170dd0302...]
cwd: C:/workspace/sample-project
command: pytest -vv tests/
exit_code: 1
=== test session starts ===
platform win32 -- Python 3.12.7, pytest-8.3.3
collected 80 items
[snip: collapsed 78 passing lines]
tests/unit/test_auth_guard.py::test_revoked_authorization_blocks_restore FAILED [ 99%]
[snip: collapsed 1 passing lines]
================================== FAILURES ===================================
__________________ test_revoked_authorization_blocks_restore __________________
Traceback (most recent call last):
  File "src/auth/guard.py", line 88, in verify_authorization
    raise PermissionError("TaskAuthorization/v3 revoked for warm cache restore")
PermissionError: TaskAuthorization/v3 revoked for warm cache restore
========================= 1 failed, 79 passed in 1.42s ========================
```

The first line carries a `restore_uri`. The full log is already stored under that address.

| Engine | Passing lines become | Choose it when |
| :--- | :--- | :--- |
| `snip` | `[snip: collapsed 78 passing lines]`, in place | The order of events matters |
| `rtk` | `passed: 79`, `failed: 1` | You only need totals and failures |

Use one engine per call. Try both on your own logs, because one sample does not show which keeps more of what you need.

## Get the original back

```bash
aether output restore artifact://sha256/f0c170dd0302a26cdd4a2725d14d20e5fe7644f6068667741ead4673c3d7f0d9 --workspace ws-01 --project proj-a
```

You get all 20,910 bytes in `content`. `"verified": true` means that the bytes still match their SHA-256 address.

Lost the address? Search the stored outputs:

```bash
aether output restore --query PermissionError --workspace ws-01 --project proj-a
```

!!! warning "Same scope, or nothing"
    An output belongs to the workspace and project that stored it. From any other scope, restore gives exit 6, as if it did not exist.

## Use it in your own project

Pipe any command into the filter:

```bash
pytest 2>&1 | aether output filter - --engine snip
```

| Goal | Command |
| :--- | :--- |
| Store a log as it is | `aether output offload <file> --workspace ws-01 --project proj-a` |
| List stored files that nothing refers to | `aether output gc --dry-run` |
| Delete them | `aether output gc` |

Storing the same log twice keeps one copy, because the address is the hash of the content.

**Next:** [pause the session, and try to resume it](sessions.md). All flags are in the [CLI reference](../reference/cli.md#output).
