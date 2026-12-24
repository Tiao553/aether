# Context window

This guide shows how to read the state of a session's context window, how to adjust it with `window maintain`, and what each window state asks you to do.

You need a session from the [first admission tutorial](../getting-started/first-admission.md). After its two admissions, the session `sess-r1-01` is at revision 2. The commands below use that session and the sample scope `ws-01` and `proj-a`.

Two terms are used throughout. The **window** is the budget of input tokens the model can take, split into layers. A **revision** is a counter that increases each time the session changes. Commands that change a session take an expected revision and refuse to run if it is out of date. This is a compare-and-swap (CAS) check.

## Inspect the window

`window inspect` reads the budget and the state of a session. It does not change anything.

```bash
node dist/cli/bin.js window inspect --session sess-r1-01 --workspace ws-01 --project proj-a --json
```

The result at revision 2, shortened:

```json
{"schema":"aether.WindowInspectReport/v1","session_id":"sess-r1-01","revision":2,"window_state":"FLOW_NORMAL","budget":{"available_b":191808,"lacuna_target":57542,"soft_ceiling":134266,"exit_ceiling":128512,"compaction_prefix_limit":163037,"used_tokens":290,"lacuna_free_tokens":191518,"l0_tokens":105,"l1_tokens":158,"l2_tokens":0,"l3_tokens":27,"l0_l1_ratio":0.001371},"cwnd_l3":134266,"ssthresh_l3":134266,"stable_turns_under_exit":2,"checkpoint_renew_required":false,"compaction_mode":"D3","compaction_reason":null,"prefix_digest":"sha256:62f511e1988f2a79329f887aae4d74ec069833ef1b6f051e4e9017ec8e76c612","cache_prefix_intact":true}
```

The window commands do not remember the model profile you used in `context admit`. They assume an input limit of 200000, an output reserve of 8192 and a lacuna ratio of 0.3, which match the sample. For another model, pass `--input-limit`, `--output-reserve` and `--lacuna-ratio`, or a `--profile` file, on every call.

These are the fields that matter:

| Field | Meaning |
|-------|---------|
| `window_state` | The current state. See the table below. |
| `available_b` | The input limit minus the output reserve. For the default profile, 200000 − 8192 = 191808. |
| `lacuna_target` | The headroom you want to keep empty: `floor(available_b × lacuna_ratio)`. With the default ratio of 0.3, that is 57542. A Lacuna is headroom deliberately left empty, so that a new turn can grow without a sudden overflow. |
| `soft_ceiling` | The limit for the used tokens: `available_b − lacuna_target`, which is 134266. Going over it puts the window under pressure. |
| `exit_ceiling` | The level the window must drop to before it leaves the pressure state. It is 128512. |
| `used_tokens` | The tokens used by all layers. |
| `l0_tokens` to `l3_tokens` | The tokens in each layer. See [Layers and budget](../concepts/layers-and-budget.md). |
| `l0_l1_ratio` | The L0 plus L1 tokens as a share of `available_b`. |
| `cwnd_l3` | The L3 budget, the size of the window for the volatile tail. It grows and shrinks by the rule described below. |
| `ssthresh_l3` | A record of the last cut: half of the L3 window at that moment. Until the first cut it equals `soft_ceiling`. |
| `stable_turns_under_exit` | How many turns the window has stayed under `exit_ceiling`. |
| `checkpoint_renew_required` | `true` when the session needs a new checkpoint. |
| `prefix_digest` | A SHA-256 of the L0 and L1 items, in order. |
| `cache_prefix_intact` | `true` when the prefix digest has not changed since the last admission. |

AIMD stands for additive increase, multiplicative decrease. It is the congestion rule from TCP: the window grows slowly and is cut quickly. Here, each growth step adds `max(128, floor(5% of lacuna_target))` to `cwnd_l3`, and a cut brings it to half or less.

The `cache_prefix_intact` field matters for cost. The provider caches the work for an unchanged prompt prefix in its KV cache. If the L0 and L1 prefix changes, that cached work is lost. Aether checks this on every admission.

## Maintain the window

`window maintain` runs one step of the adjustment. It can grow the L3 budget, or fold and evict L3 items when the window is under pressure. It never touches L0 or L1. It also keeps a tool call and its result together.

It requires `--expected-revision`, the revision you expect the session to be at. After the tutorial, that is 2:

```bash
node dist/cli/bin.js window maintain --session sess-r1-01 --expected-revision 2 --workspace ws-01 --project proj-a --json
```

The result, shortened:

```json
{"schema":"aether.WindowMaintainReport/v1","status":"ok","session_id":"sess-r1-01","revision":3,"previous_window_state":"FLOW_NORMAL","window_state":"FLOW_NORMAL","action":"additive_increase","checkpoint_renew_required":false,"folded_items":[],"omissions":[],"prefix_digest":"sha256:62f511e1988f2a79329f887aae4d74ec069833ef1b6f051e4e9017ec8e76c612","cache_prefix_intact":true}
```

The revision went from 2 to 3, and the action was `additive_increase`. Running `window inspect` afterward shows `cwnd_l3` at 134003, down from 134266. The L3 budget is capped at `soft_ceiling` minus the fixed L0 and L1 tokens: 134266 − 263 = 134003. That cap is why the value dropped in this step.

### The conflict case

Run the same command with an old revision, such as 1, and the command refuses to change the session:

```bash
node dist/cli/bin.js window maintain --session sess-r1-01 --expected-revision 1 --workspace ws-01 --project proj-a --json
```

This exits with code 4. The result, shortened:

```json
{"schema":"aether.WindowMaintainReport/v1","status":"conflict","session_id":"sess-r1-01","revision":3,"window_state":"FLOW_NORMAL","action":"cas_revision_conflict","omissions":[{"ref":"session:rev:1","reason":"cas_revision_conflict","restore_uri":"session:rev:3"}]}
```

The session is at revision 3 and nothing was changed. Read the current revision with `window inspect`, check that the state still suits your step, and send the new value. Exit 4 is described in [Exit codes](../reference/exit-codes.md).

## What each state asks you to do

`window_state` tells you what to do next.

| State | When it happens | What to do |
|-------|-----------------|------------|
| `FLOW_NORMAL` | Used tokens are at or below `soft_ceiling`. | Nothing. Continue. |
| `MICRO_PRESSURE` | Used tokens are above `soft_ceiling`. | Run `window maintain`, which folds L3 items. The window leaves this state only when used tokens fall to `exit_ceiling` or below, so it does not switch back and forth on every turn. |
| `COMPACTION` | L0 and L1 together reach 85% of `available_b`, or L3 is exhausted at a safe boundary while the window is above `soft_ceiling`. | Renew the checkpoint. `checkpoint_renew_required` is `true` in this state. Aether only signals this. It does not summarize the content with a model. |
| `CRITICAL` | The L0 items alone are larger than `available_b`. | Reduce the L0 items, or raise `input_limit` in the request's `model_profile`. Admission in this state is blocked (exit 3, `l0_budget_overflow`). |

`--safe-boundary` tells the window that the current point is a safe place to compact. Pass it to `window inspect` to evaluate the transition, and to `window maintain` to allow it when L3 is exhausted.

## Reading the window across turns

After a `window maintain` that succeeds, `window inspect` shows the new revision:

```bash
node dist/cli/bin.js window inspect --session sess-r1-01 --workspace ws-01 --project proj-a --json
```

At revision 3, the sample shows `cwnd_l3` at 134003 and `stable_turns_under_exit` at 3. The `prefix_digest` is still the same value, so the L0 and L1 prefix did not change.

## Troubleshooting

| Message or reason | Exit | Fix |
|-------------------|------|-----|
| "Sessão não encontrada no escopo autorizado." | 6 | Check the session ID, and the `--workspace` and `--project` values. |
| "Flag obrigatória ausente: --session <session_id>" | 2 | Add `--session`. |
| "Flag obrigatória ausente: --expected-revision <int>" | 2 | Add `--expected-revision`. |
| `cas_revision_conflict` | 4 | Read the revision again and retry. |

## Next

- [Adaptive window](../concepts/adaptive-window.md): the states, the AIMD rule and the cache levels in full.
- [Sessions](sessions.md): save and restore the session at a known revision.
- [CLI reference](../reference/cli.md): every `window` flag.
