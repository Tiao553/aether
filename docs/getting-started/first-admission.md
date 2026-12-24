# First admission

This tutorial walks through one session from start to finish: a first admission, a repeated request that is refused, a second turn with an untrusted candidate, a request that is blocked, and a reset.

Run every command from the repository root, after the build in [Installation](installation.md). Each command is one line. The Bash and PowerShell commands are the same, except where a step says otherwise.

## Before you start

Make sure there is no `.aether` directory from an earlier run. If there is one, remove it first as described in step 6. Aether stores its state there by default: the SQLite database `.aether/aether.db` and the blob store `.aether/blobs`.

## Step 1: Look at the request

A request is a JSON file that describes one call to the admission command. This is the sample request, `assets/benchmarks/r1/request-valid.json`:

```json
{
  "schema": "aether.ContextRequest/v1",
  "request_id": "req-r1-001",
  "session_id": "sess-r1-01",
  "harness": {
    "name": "copilot",
    "version": "1.0.0",
    "hook_event": "pre.model"
  },
  "scope": {
    "workspace_id": "ws-01",
    "project_id": "proj-a",
    "role": "builder"
  },
  "model_profile": {
    "id": "claude-sonnet-4",
    "input_limit": 200000,
    "output_reserve": 8192,
    "lacuna_ratio": 0.3
  },
  "required_refs": ["handoff:T-20261222-r0"],
  "expected_revision": 0
}
```

The fields that matter most here:

- `session_id` names the session. Every admission for `sess-r1-01` is stored in the same session.
- `scope` isolates the work. A session in one workspace and project is invisible from another.
- `model_profile` sets the budget. `input_limit` is the size of the input window and `output_reserve` is kept for the model's answer.
- `required_refs` lists items that must be admitted. Here it is one handoff, which Aether treats as L0.
- `expected_revision` is the revision of the session you read. A new session is at revision 0.

## Step 2: Admit the request

```bash
node dist/cli/bin.js context admit assets/benchmarks/r1/request-valid.json --providers-dir assets/benchmarks/contracts/valid --json
```

The command exits with 0 and prints a projection:

```json
{
  "schema": "aether.ContextProjection/v1",
  "request_id": "req-r1-001",
  "status": "ok",
  "revision": 1,
  "window_state": "FLOW_NORMAL",
  "budget": {
    "available_b": 191808,
    "used_tokens": 263,
    "lacuna_free_tokens": 191545,
    "cache_prefix_intact": true
  },
  "admitted_items": [
    {
      "item_id": "themis:T-20261222-r0",
      "layer": "L0",
      "ref": "handoff:T-20261222-r0",
      "tokens": 105,
      "mode": "full"
    },
    {
      "item_id": "metis:mc-001",
      "layer": "L1",
      "ref": "contribution:mc-001",
      "tokens": 78,
      "mode": "full"
    },
    {
      "item_id": "logos:lp-001",
      "layer": "L1",
      "ref": "ontology:lp-001",
      "tokens": 80,
      "mode": "full"
    }
  ],
  "omissions": []
}
```

Read it field by field:

- `status` is `ok`, and `revision` moved from 0 to 1. The write is committed.
- `available_b` is the input limit minus the output reserve: 200000 − 8192 = 191808.
- `used_tokens` is the sum of the admitted items: 105 + 78 + 80 = 263. These are estimates from a built-in counter, not provider counts.
- `lacuna_free_tokens` is what is left: 191808 − 263 = 191545. "Lacuna" is the project's word for headroom that is left empty on purpose.
- `cache_prefix_intact` is `true`. It says that the L0 and L1 items already in the session did not change. On a first admission there was nothing before, so it is always `true`. Aether cannot see the provider's own cache, so this field does not prove what the provider cached.
- `admitted_items` lists the items in the order they were admitted, with their layer and token count. `mode: full` means the whole item was included.
- `omissions` is empty. Anything that did not fit would appear here with a reason.

The projection lists the items. It does not contain the assembled prompt.

The command created `.aether/aether.db` in the current directory. Check with `ls .aether` in Bash or `Get-ChildItem .aether` in PowerShell.

## Step 3: Send the same request again

Run the same command a second time:

```bash
node dist/cli/bin.js context admit assets/benchmarks/r1/request-valid.json --providers-dir assets/benchmarks/contracts/valid --json
```

This time the command exits with 4, and the output is a conflict:

```json
{"schema":"aether.ContextProjection/v1","request_id":"req-r1-001","status":"conflict","revision":1,"window_state":"FLOW_NORMAL","budget":{"available_b":191808,"used_tokens":0,"lacuna_free_tokens":191808,"cache_prefix_intact":true},"admitted_items":[],"omissions":[{"ref":"session:rev:0","reason":"cas_revision_conflict","restore_uri":"session:rev:1"}]}
```

The request still says `expected_revision` is 0, but the session is now at revision 1. Aether refused the write, so nothing was admitted twice and the first admission is not overwritten. The `restore_uri` tells you the revision that is current.

To continue the session, read the current revision and send it as `expected_revision`. The next step does this.

Check the exit code with `echo $?` in Bash, or `$LASTEXITCODE` in PowerShell. The full list is in [exit codes](../reference/exit-codes.md).

## Step 4: Add a second turn with a candidate

The second turn uses a request that expects revision 1, and a file of candidate items:

```bash
node dist/cli/bin.js context admit tests/fixtures/r1/request-turn2.json --providers-dir assets/benchmarks/contracts/valid --candidates tests/fixtures/r1/candidates-l3.json --json
```

The command exits with 0 and the session moves to revision 2:

```json
{"schema":"aether.ContextProjection/v1","request_id":"req-r1-002","status":"ok","revision":2,"window_state":"FLOW_NORMAL","budget":{"available_b":191808,"used_tokens":290,"lacuna_free_tokens":191518,"cache_prefix_intact":true},"admitted_items":[{"item_id":"themis:T-20261222-r0","layer":"L0","ref":"handoff:T-20261222-r0","tokens":105,"mode":"full"},{"item_id":"metis:mc-001","layer":"L1","ref":"contribution:mc-001","tokens":78,"mode":"full"},{"item_id":"logos:lp-001","layer":"L1","ref":"ontology:lp-001","tokens":80,"mode":"full"},{"item_id":"cand-l3-01","layer":"L3","ref":"turn:r1-02","tokens":27,"mode":"full"}],"omissions":[{"ref":"cand:promote-l0","reason":"untrusted_l0_forbidden","restore_uri":"external-tool:cand:promote-l0@rev-1"}]}
```

Two things to notice:

- `cache_prefix_intact` is still `true`. The L0 and L1 items from turn one are unchanged, so the prefix a provider cached is still valid. The new item went into L3, the volatile tail.
- The file had two candidates. `cand-l3-01` was admitted to L3. `cand:promote-l0`, which asked to be placed in L0, was refused with `untrusted_l0_forbidden`. Candidate files are always untrusted, and an untrusted item can never become required context.

## Step 5: Trigger a block

Now send a request whose required item cannot fit. The sample request has an input limit of 1024 and an output reserve of 980:

```bash
node dist/cli/bin.js context admit tests/fixtures/r1/request-overflow-l0.json --providers-dir assets/benchmarks/contracts/valid --json
```

The command exits with 3:

```json
{"schema":"aether.ContextProjection/v1","request_id":"req-r1-overflow","status":"blocked","revision":0,"window_state":"CRITICAL","budget":{"available_b":44,"used_tokens":105,"lacuna_free_tokens":0,"cache_prefix_intact":true},"admitted_items":[],"omissions":[{"ref":"handoff:T-20261222-r0","reason":"l0_budget_overflow","restore_uri":"themis:handoff:T-20261222-r0@rev-003"}]}
```

The budget is 1024 − 980 = 44 tokens. The required handoff needs 105 tokens. L0 must fit whole, so Aether does not drop it and does not admit anything else for this request. The reason is `l0_budget_overflow`, and the state is `CRITICAL`.

This request uses its own session, `sess-r1-overflow`, so it does not touch the session from steps 2 to 4. Because the command stopped before it wrote anything, the database was not changed.

## Step 6: Start over

To reset, delete the `.aether` directory.

In Bash:

```bash
rm -rf .aether
```

In PowerShell:

```powershell
Remove-Item -Recurse -Force .aether
```

This deletes the SQLite database, with every session it holds, and the blob store. It also deletes any checkpoint or telemetry files you wrote into that directory. Aether has no undo. Run the tutorial again from step 2 to get a fresh session at revision 0.

## Next

- [Admission](../concepts/admission.md) explains the pipeline behind each exit code.
- [Layers and budget](../concepts/layers-and-budget.md) explains the arithmetic in the budget fields.
- [Exit codes](../reference/exit-codes.md) lists every code and where its output goes.
