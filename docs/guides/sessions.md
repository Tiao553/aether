# Pause and resume

<div class="story-bar" markdown>

1. [Admit](../getting-started/first-admission.md#1-admit-the-task)
2. [Late writer](../getting-started/first-admission.md#2-a-second-writer-arrives-late)
3. [Injection](../getting-started/first-admission.md#3-a-tool-result-asks-for-l0)
4. [Long log](tool-output.md)
5. **[Revoked](sessions.md)**

</div>

**Moment 5.** You pause the session. While it sleeps, someone revokes the task's authorization. The saved context is still perfect, and that is exactly the danger.

The checkpoint is taken at revision 2. Restore then asks three questions, in this order, and stops at the first "no".

![Timeline: checkpoint cp-01 at revision 2, a sleeping stretch in which the authorization is revoked, then restore. Restore asks: snapshot intact, yes; still authorized, no; same revision, not asked. Result: blocked with exit 3](../assets/scene-revoked-while-asleep.svg)

The snapshot passes, the authorization does not, and restore never gets to the revision.

A checkpoint is a sealed snapshot. Restore does not rewind anything: it is the gate that says whether it is still safe to continue.

## Pause

The session must be at revision 2, where [Your first session](../getting-started/first-admission.md) leaves it. Save this as `.aether/pause.json`:

```json
{
  "session_id": "sess-r1-01",
  "checkpoint_id": "cp-01",
  "expected_revision": 2,
  "scope": { "workspace_id": "ws-01", "project_id": "proj-a", "role": "builder" },
  "completed_side_effect_ids": ["write:src/app.ts"],
  "authorization": {
    "schema": "themis.TaskAuthorization/v3",
    "authorization_id": "auth-20261222-01",
    "task_id": "T-20261222-r0",
    "task_revision_digest": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    "scope": { "workspace_id": "ws-01", "project_id": "proj-a", "role": "builder" },
    "status": "active",
    "issued_at": "2026-12-22T14:00:00.000Z",
    "expires_at": "2026-12-23T14:00:00.000Z"
  }
}
```

`completed_side_effect_ids` lists what the agent already did, so that nobody does it twice. The authorization comes from Themis; Aether only reads it. This sample expired on 23 December 2026, so `--now` sets the clock to a moment when it was valid:

```bash
aether session checkpoint .aether/pause.json --now 2026-12-23T12:00:00.000Z
```

## Resume

The same file works for restore:

```bash
aether session restore .aether/pause.json --now 2026-12-23T12:00:00.000Z
```

```json5
{
  "status": "restored",
  "revision": 2,
  "authorization_status": "active",
  "cache_prefix_intact": true,
  "skipped_side_effect_ids": ["write:src/app.ts"]  // do not repeat
}
```

## Resume after access is revoked

Copy the file to `.aether/revoked.json`, change `"status": "active"` to `"status": "revoked"`, and try again:

```bash
aether session restore .aether/revoked.json --now 2026-12-23T12:00:00.000Z
```

```json5
{
  "status": "blocked",           // exit code 3
  "reason": "authorization_revoked",
  "cache_prefix_intact": true    // the context is fine, the permission is not
}
```

A warm cache is not a permission. The failing test from [moment 4](tool-output.md) was about the same rule.

## Why a resume can be blocked

| Reason | Exit | What happened | What to do |
| :--- | :---: | :--- | :--- |
| `authorization_revoked` | 3 | Access was withdrawn | Stop. Ask for a new authorization |
| `authorization_expired` | 3 | The clock is past `expires_at` | Get a current authorization |
| `scope_mismatch` | 3 | The authorization is for another scope | Use the right one |
| `revision_mismatch` | 3 | The session, its items or the task changed since | Take a new checkpoint |
| `prefix_digest_mismatch` | 3 | L0 or L1 changed since | Take a new checkpoint |
| `checkpoint_digest_corrupted` | 3 | The stored snapshot was altered | Do not trust it |
| `cas_revision_conflict` | 4 | `expected_revision` is wrong | Read it with `window inspect` |

??? info "Payload fields in detail"
    | Field | Checkpoint | Restore |
    | :--- | :--- | :--- |
    | `session_id` | Required | Or `checkpoint_id`. Uses the latest checkpoint of the session |
    | `checkpoint_id` | Optional, generated if missing. Reusing one gives exit 6 | Or `session_id` |
    | `expected_revision` | Required, must be the current revision | Optional, must be the checkpoint's revision |
    | `scope` | Required | Required. A different scope gives exit 6 |
    | `authorization` | Required | Required, and checked again |
    | `completed_side_effect_ids` | Optional | Not used: restore reads the list from the checkpoint |

    Add `--telemetry-path <file>` to append one `aether.MetricEvent/v1` line per command.

**Next:** [what fills the window, and what happens when it is full](context-window.md).
