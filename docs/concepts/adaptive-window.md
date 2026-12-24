# Adaptive window

A context window behaves like a busy network: it is fine until everyone sends at once. Aether borrows the answer that TCP uses.

![Reconciliation, budget, window control and cache stability as four columns](../assets/aether-adaptive-aimd-cache.jpg)

The columns are a pipeline: what an item does, how much room there is, how the limit is enforced, and whether the cache still matches. The third column is this page. The second one, proportional budgets and relevance, runs only in [`benchmark run`](../guides/benchmarks.md).

## Grow slowly, cut fast

The rule is called **AIMD**, additive increase and multiplicative decrease. It moves one number, `cwnd_l3`, the share of the window that L3 may use.

| When | `cwnd_l3` | With the sample model |
| :--- | :--- | :--- |
| Calm, on each `window maintain` | Grows by `max(128, 5% of lacuna_target)`, up to the room left under the ceiling | +2,877 tokens per step |
| Under pressure | Falls to half, or lower if that is still too much | 134,266 → 67,133 |
| `COMPACTION` or `CRITICAL` | Falls to 0 | L3 closes |

Only `window maintain` moves the number. `context admit` respects it and never raises it. Here is a recorded session that moves to a 128,000-token model after turn 12:

![Line chart of cwnd_l3 over a recorded session: flat at 134,266 while turns are only added, a sharp drop to 67,133 when maintain runs, then ten small steps up to 83,603](../assets/chart-cwnd.svg)

One step down, ten steps back up. The steps here are 1,797 tokens, not 2,877, because 5% of a smaller lacuna is a smaller number.

The [context window guide](../guides/context-window.md#move-to-a-smaller-model) shows the same cut turn by turn. The oldest turns fold first, and the halved budget then applies to every admission that follows.

## Four states

```mermaid
stateDiagram-v2
  [*] --> FLOW_NORMAL
  FLOW_NORMAL --> MICRO_PRESSURE : above soft_ceiling
  MICRO_PRESSURE --> FLOW_NORMAL : at or below exit_ceiling
  FLOW_NORMAL --> COMPACTION : L0 and L1 reach 85 percent
  MICRO_PRESSURE --> COMPACTION : L3 has nothing left to give
  COMPACTION --> FLOW_NORMAL : prefix smaller, total below exit_ceiling
  MICRO_PRESSURE --> CRITICAL : L0 does not fit
```

Pressure starts at 134,266 but ends only at 128,512. That gap is **hysteresis**: without it, a session near the limit would flip state on every turn. Any state goes to `CRITICAL` when L0 alone is larger than `available_b`.

In `COMPACTION`, Aether sets `checkpoint_renew_required` and stops there. It never summarizes with a model: that decision belongs to your harness.

## Is the cache still good?

Providers charge less for a prompt that starts exactly like the last one. So Aether keeps L0 and L1 still, and checks three levels separately:

| Level | Question | Answer today |
| :--- | :--- | :--- |
| 1. Prefix | Are L0 and L1 the same as last turn? | Checked on every admission with a SHA-256, `prefix_digest` |
| 2. Payload | Would the final prompt start the same? | Benchmark only, with a simulated prompt |
| 3. Provider | Was the cache really used? | Always `UNKNOWN`: Aether cannot see it |

A new turn in L3 does not touch level 1. A changed task or note does, and the projection then says `"cache_prefix_intact": false`.

**Next:** [keep large files out in the first place](ctx-data-plane.md).
