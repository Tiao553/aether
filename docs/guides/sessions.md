# Sessions

This guide shows how to save a session as a checkpoint, check later that it is safe to resume, and what happens when the authorization is expired or revoked.

A checkpoint is an immutable snapshot of a session: its revision, its window state, its prefix digest and the side effects already completed. `session restore` is the gate you pass before you resume work from it. It checks the snapshot's integrity, the authorization, the scope and the revision, and it tells you which side effects must not run again.

Restore does not roll a session back. If the session has moved past the checkpoint, restore blocks instead of undoing the newer work.

The authorization is a `themis.TaskAuthorization/v3` object. Themis, a sibling CLI in the Olimpo ecosystem, issues it. Aether reads the file and never creates it. The sample authorization in this repository expires at `2026-12-23T14:00:00.000Z`.

## Before you start

Finish the [first admission tutorial](../getting-started/first-admission.md) first. The session `sess-r1-01` must be at revision 2, which is what the two admissions leave it at. Check it with `window inspect`:

```bash
node dist/cli/bin.js window inspect --session sess-r1-01 --workspace ws-01 --project proj-a --json
```

Read the `revision` field. The checkpoint must name that exact value as `expected_revision`. If your session is at another revision, use that number instead. A different value makes the checkpoint exit with code 4.

## The checkpoint payload

Save this file as `.aether/checkpoint.json`:

```json
{
  "session_id": "sess-r1-01",
  "checkpoint_id": "cp-01",
  "expected_revision": 2,
  "scope": {
    "workspace_id": "ws-01",
    "project_id": "proj-a",
    "role": "builder"
  },
  "completed_side_effect_ids": [
    "write:src/app.ts"
  ],
  "authorization": {
    "schema": "themis.TaskAuthorization/v3",
    "authorization_id": "auth-20261222-01",
    "task_id": "T-20261222-r0",
    "task_revision_digest": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    "scope": {
      "workspace_id": "ws-01",
      "project_id": "proj-a",
      "role": "builder"
    },
    "status": "active",
    "issued_at": "2026-12-22T14:00:00.000Z",
    "expires_at": "2026-12-23T14:00:00.000Z"
  }
}
```

The fields:

| Field | Required | Meaning |
|-------|----------|---------|
| `session_id` | yes | The session to snapshot. |
| `expected_revision` | yes | An integer of 0 or more. Must equal the session's current revision, or the command exits with code 4. |
| `scope` | yes | `workspace_id`, `project_id` and `role`. Must match the session's scope. |
| `authorization` | yes | The `themis.TaskAuthorization/v3` object. |
| `checkpoint_id` | no | A unique ID. Aether generates one if you leave it out. Reusing an ID exits with code 6. |
| `completed_side_effect_ids` | no | A list of strings. Each one names an action already done, so restore will not repeat it. |

The `expected_revision` value is 2 here because the tutorial leaves the session at revision 2. If you followed the [context window guide](context-window.md) in between, the session is at revision 3: use 3 in both files below.

## Checkpoint

Run the checkpoint with a fixed clock and a telemetry file:

```bash
node dist/cli/bin.js session checkpoint .aether/checkpoint.json --now 2026-12-23T12:00:00.000Z --telemetry-path .aether/metrics.ndjson --json
```

The `--now` flag sets the clock used to check the authorization dates. The `--telemetry-path` flag appends one event to an NDJSON file.

The result, shortened:

```json
{"schema":"aether.CheckpointResult/v1","checkpoint_id":"cp-01","session_id":"sess-r1-01","revision":2,"window_state":"FLOW_NORMAL","prefix_digest":"sha256:62f511e1988f2a79329f887aae4d74ec069833ef1b6f051e4e9017ec8e76c612","context_items_digest":"sha256:efe0d37563f4baf2d9a8f2a9ccf4f103d6b8b7931c917f86d3bf0ddc0562bd1b","checkpoint_digest":"sha256:9378924abc770a81362ac2a489d0d5583d7c321edaa5fa3b237b66a02de11b08","cwnd_l3":134266,"ssthresh_l3":134266,"lacuna_ratio":0.3,"authorization_id":"auth-20261222-01","task_id":"T-20261222-r0","completed_side_effect_ids":["write:src/app.ts"],"compaction_mode":"D3","created_at":"2026-12-23T12:00:00.000Z"}
```

The `checkpoint_digest` is a SHA-256 over the snapshot's contents. Restore checks it before it does anything else. If the stored snapshot changes, restore blocks with `checkpoint_digest_corrupted`.

The telemetry file receives one line. It looks like this (your `latency_ms` will differ):

```json
{"schema":"aether.MetricEvent/v1","event_id":"met-cp-cp-01","session_id":"sess-r1-01","timestamp":"2026-12-23T12:00:00.000Z","active_tokens":290,"lacuna_tokens":191518,"cache_read":"UNKNOWN","cache_write":"UNKNOWN","latency_ms":50.955,"scope":{"workspace_id":"ws-01","project_id":"proj-a","role":"builder"},"restore_count":"UNKNOWN"}
```

`cache_read` and `cache_write` are `UNKNOWN` because Aether cannot see the provider's cache. See [Adaptive window](../concepts/adaptive-window.md) for the three levels of cache stability.

Running the same checkpoint again with the same `checkpoint_id` fails with exit 6 and the message "UNIQUE constraint failed: checkpoints.checkpoint_id". Give each checkpoint a new ID.

## The restore payload

Save this file as `.aether/restore.json`:

```json
{
  "checkpoint_id": "cp-01",
  "expected_revision": 2,
  "scope": {
    "workspace_id": "ws-01",
    "project_id": "proj-a",
    "role": "builder"
  },
  "authorization": {
    "schema": "themis.TaskAuthorization/v3",
    "authorization_id": "auth-20261222-01",
    "task_id": "T-20261222-r0",
    "task_revision_digest": "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    "scope": {
      "workspace_id": "ws-01",
      "project_id": "proj-a",
      "role": "builder"
    },
    "status": "active",
    "issued_at": "2026-12-22T14:00:00.000Z",
    "expires_at": "2026-12-23T14:00:00.000Z"
  }
}
```

The fields:

| Field | Required | Meaning |
|-------|----------|---------|
| `checkpoint_id` | one of this or `session_id` | The checkpoint to restore. |
| `session_id` | one of this or `checkpoint_id` | Uses the latest checkpoint of that session. |
| `scope` | yes | Must match the checkpoint's scope exactly, role included. Otherwise the command exits with code 6, as if the checkpoint did not exist. |
| `authorization` | yes | The authorization to check. Its `status`, `expires_at`, `scope` and `task_revision_digest` are checked. |
| `expected_revision` | no | If you pass it, it must equal the checkpoint's revision. Otherwise the command exits with code 4. |
| `allow_side_effects` | no | Boolean, `false` by default. Echoed in the result. Aether replays nothing either way. |

Run the restore with the same fixed clock:

```bash
node dist/cli/bin.js session restore .aether/restore.json --now 2026-12-23T12:00:00.000Z --telemetry-path .aether/metrics.ndjson --json
```

The result, shortened:

```json
{"schema":"aether.RestoreResult/v1","status":"restored","checkpoint_id":"cp-01","session_id":"sess-r1-01","revision":2,"window_state":"FLOW_NORMAL","checkpoint_digest":"sha256:9378924abc770a81362ac2a489d0d5583d7c321edaa5fa3b237b66a02de11b08","authorization_id":"auth-20261222-01","authorization_status":"active","cache_prefix_intact":true,"allow_side_effects":false,"side_effects_replayed":0,"skipped_side_effect_ids":["write:src/app.ts"],"restored_at":"2026-12-23T12:00:00.000Z"}
```

`side_effects_replayed` is always 0. The `skipped_side_effect_ids` field lists the actions the snapshot records as already done. Your harness should not repeat them.

Restore also checks the live session. If the session has moved on since the checkpoint, the restore is blocked with `revision_mismatch`. This is why a `window maintain` step after a checkpoint changes what restore will accept.

## Expired authorization

Run the restore again without `--now`:

```bash
node dist/cli/bin.js session restore .aether/restore.json --json
```

The command uses the current time. The sample authorization expired on 2026-12-23, so the restore is blocked. It exits with code 3:

```json
{"schema":"aether.RestoreResult/v1","status":"blocked","reason":"authorization_expired","checkpoint_id":"cp-01","session_id":"sess-r1-01","revision":2,"authorization_id":"auth-20261222-01","authorization_status":"active","side_effects_replayed":0,"skipped_side_effect_ids":["write:src/app.ts"]}
```

An expired authorization is not a corrupted checkpoint. To restore, get a current authorization from Themis and put it in the restore payload. Do not edit the `expires_at` date in the file to get past the check.

## Revoked authorization

Copy `restore.json` to `restore-revoked.json`, and change the `status` of its authorization to `revoked`:

```json
"status": "revoked",
```

Run it with the fixed clock:

```bash
node dist/cli/bin.js session restore .aether/restore-revoked.json --now 2026-12-23T12:00:00.000Z --json
```

The command exits with code 3 and reports the reason:

```json
{"schema":"aether.RestoreResult/v1","status":"blocked","reason":"authorization_revoked","checkpoint_id":"cp-01","session_id":"sess-r1-01","authorization_id":"auth-20261222-01","authorization_status":"revoked","side_effects_replayed":0}
```

## Every block reason

| Reason | Exit | Meaning |
|--------|------|---------|
| `authorization_expired` | 3 | The clock is after `expires_at`. |
| `authorization_revoked` | 3 | The authorization's `status` is `revoked`. |
| `scope_mismatch` | 3 | The scope inside the authorization does not match the checkpoint's scope. |
| `revision_mismatch` | 3 | The live session has a different revision from the checkpoint, its items changed, or the authorization is for another revision of the task. |
| `prefix_digest_mismatch` | 3 | The live prefix digest differs from the snapshot's. |
| `checkpoint_digest_corrupted` | 3 | The stored snapshot does not match its digest. |
| `cas_revision_conflict` | 4 | The `expected_revision` you passed does not match the checkpoint's revision. |

The codes are listed in [Exit codes](../reference/exit-codes.md).

## Next

- [Context window](context-window.md): read the revision before you checkpoint.
- [Exit codes](../reference/exit-codes.md): what each exit code means.
- [CLI reference](../reference/cli.md): every `session` flag.
