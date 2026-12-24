# Context window

The story so far used 290 tokens. Real sessions run for hours. This page shows how to see the window filling, what Aether does about it, and what it leaves to you.

## See where you are

```bash
aether window inspect --session sess-r1-01 --workspace ws-01 --project proj-a
```

```json5
{
  "revision": 2,
  "window_state": "FLOW_NORMAL",
  "budget": {
    "used_tokens": 290,        // now
    "soft_ceiling": 134266,    // above this: pressure
    "exit_ceiling": 128512,    // below this: pressure ends
    "available_b": 191808      // the hard limit
  },
  "cwnd_l3": 134266,           // how much L3 may use
  "cache_prefix_intact": true  // L0 and L1 have not moved
}
```

Five numbers and one state tell you everything. `inspect` never changes the session.

| State | It means | Do this |
| :--- | :--- | :--- |
| `FLOW_NORMAL` | Below the soft ceiling | Carry on |
| `MICRO_PRESSURE` | Above it | Run `window maintain` |
| `COMPACTION` | L0 and L1 alone reach 85% of the limit, or L3 has nothing left to give | Checkpoint, then start again with a shorter prefix |
| `CRITICAL` | L0 alone does not fit | Shorten the task, or use a larger model |

## Move to a smaller model

The clearest case of pressure is switching models in the middle of a session. In this recorded run, each turn added 10,323 tokens. After turn 12, the session moved from a 200,000-token model to a 128,000-token one.

![Tokens used per turn: growth to 124,139, then 83,651 after maintain and 63,005 from turn 13](../assets/chart-window-pressure.svg)

One command made it fit:

```bash
aether window maintain --session sess-r1-01 --expected-revision 12 --input-limit 128000 --workspace ws-01 --project proj-a
```

```json5
{
  "previous_window_state": "FLOW_NORMAL",
  "window_state": "MICRO_PRESSURE",
  "action": "multiplicative_decrease",
  "budget": { "used_tokens": 83651, "soft_ceiling": 83866 },
  "folded_items": [  // turns 1 to 4
    { "item_id": "c1", "tokens": 203, "mode": "micro_folded_handle" }
  ],
  "omissions": [
    { "ref": "turn:1", "restore_uri": "artifact://sha256/1f2c69b4..." }
  ]
}
```

Here is what happened to each turn:

![Three rows of turn blocks: after turn 12 all twelve are full; after maintain, turns 1 to 4 are thin handles and turns 5 to 12 are full; after the next admission, turns 11 to 13 are left out](../assets/scene-window-fold.svg)

Turns 1 to 4 fold into thin handles. Turns 5 to 12 stay full until the next admission, which leaves out turns 11 to 13.

- **The oldest turns fold first.** Each becomes a short handle. [`output restore`](tool-output.md#get-the-original-back) brings it back from its `restore_uri`.
- **L0 and L1 are never touched**, and a tool call always stays with its result.
- **The L3 budget is cut in half**, from 134,266 to 67,133, and grows back a little on each later `window maintain`. That is why turn 13 sits lower than the ceiling allows.

On the sample session, use `--expected-revision 2`. With 290 tokens there is nothing to fold, so it only moves the revision to 3. If the revision is wrong, you get exit 4 and nothing changes.

!!! warning "Say which model you use, every time"
    The `window` commands do not remember the model from `context admit`. Without flags they assume 200,000 tokens, a reply reserve of 8,192 and a lacuna ratio of 0.3. Pass `--input-limit`, `--output-reserve` and `--lacuna-ratio`, or a `--profile` file.

## When the window is full

Without a model change, the same session never reaches pressure. `context admit` keeps the total under the ceiling by itself, and it does so by **leaving out the newest turns**:

| Turn | What happened | Tokens used |
| :---: | :--- | ---: |
| 12 | Admitted | 124,139 |
| 13 | Left out: `cwnd_l3_exceeded` | 124,139 |
| 14 to 24 | Left out, one after the other | 124,139 |

The same rule explains turn 13 in the chart: with the L3 budget at 67,133, turns 11, 12 and 13 did not fit, and turns 1 to 10 stayed.

Aether tells you, but it does not choose for you, and the command still exits 0. So in your harness:

1. **Watch `omissions`.** `cwnd_l3_exceeded` or `budget_exceeded` on a recent turn means that the agent is about to miss it.
2. **Admit less.** Pass long logs through [`output filter`](tool-output.md), and code through [`ctx read`](reading-code.md).
3. **Start a new session** from a checkpoint and your own summary. Aether does not summarize.

**Next:** [why the budget moves this way](../concepts/adaptive-window.md).
