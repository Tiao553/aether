# Adaptive window

This page explains how Aether follows a session across turns, which state the window can be in, and how the L3 budget grows and shrinks to keep the stable prefix intact.

A single admission tells you what fits now. Real sessions run for many turns, and each turn adds material. Aether keeps a small state for each session, updates it on every admission and on `window maintain`, and tells you which state the window is in and what to do next. The controller is deterministic, so the same sequence of turns always produces the same states.

Three terms are used here:

- **AIMD (additive increase, multiplicative decrease)**: the rule TCP uses for congestion control. The window grows by a small step while things are calm and is cut sharply when pressure appears. Aether applies the same rule to the L3 budget.
- **cwnd_l3**: the current size of the L3 budget, the "congestion window" for the volatile tail.
- **KV cache**: the provider-side cache that reuses work for a prompt prefix that has not changed. Keeping the prefix stable keeps that cache useful.

## The four parts

Four parts work together: reconciliation decides what each item does, the budget bounds it, the window controller enforces the bound, and the cache report says whether the prefix stayed stable.

![Adaptive context control plane and three-level KV cache](../assets/aether-adaptive-aimd-cache.jpg)

The picture has four columns, left to right. The first column lists the reconciliation actions that decide what a new item does to what is already held. The second column is the budget: a proportional budget, a relevance score and a policy for large artifacts. The third column is the AIMD enforcement, with its four window states. The fourth column is the three levels of cache stability. Read it as a pipeline: reconciliation feeds the budget, the budget feeds the window controller, and the controller reports how stable the cache prefix is.

Two parts shown in the picture run only in the benchmark today. The second column, which holds the proportional budget and relevance ranking, is used only by `benchmark run`. The middle cache level, the materialized payload, is also exercised only by the benchmark, with a simulated materializer. The other parts run in `context admit` and `window maintain`. The reconciliation actions are described on [Admission](admission.md#reconciliation). The levels are described below.

## Window states

The window is always in one of four states. The state is shown by `window inspect` and stored with the session.

```mermaid
stateDiagram-v2
  [*] --> FLOW_NORMAL
  FLOW_NORMAL --> MICRO_PRESSURE : used tokens above soft_ceiling
  MICRO_PRESSURE --> FLOW_NORMAL : used at or below exit_ceiling
  FLOW_NORMAL --> COMPACTION : L0 plus L1 at least 85 percent of available_b
  MICRO_PRESSURE --> COMPACTION : L3 exhausted at a safe boundary while above soft_ceiling
  COMPACTION --> FLOW_NORMAL : prefix below 85 percent and used at or below exit_ceiling
  FLOW_NORMAL --> CRITICAL : L0 larger than available_b
  MICRO_PRESSURE --> CRITICAL : L0 larger than available_b
  COMPACTION --> CRITICAL : L0 larger than available_b
```

| State | Meaning | What to do |
| :--- | :--- | :--- |
| `FLOW_NORMAL` | Everything fits under the soft ceiling. | Nothing. Keep admitting turns. |
| `MICRO_PRESSURE` | The total is above `soft_ceiling`. Aether folds or evicts the tail of L3 to get back under it. | Run `window maintain` and watch the window. |
| `COMPACTION` | L0 and L1 together reached 85 percent of `available_b`, or the L3 tail is used up while the window is still above the soft ceiling. | Take a checkpoint and renew the prefix in your harness. Aether sets `checkpoint_renew_required: true`. It does not summarize the conversation with an LLM. |
| `CRITICAL` | L0 alone is larger than `available_b`. Nothing can be admitted. | The command exits 3. Shorten L0 or move the item out of it. |

The state moves back to `FLOW_NORMAL` only after the total has dropped to `exit_ceiling` or lower. By default one such turn is enough. The gap between the entry and exit levels is called hysteresis: it stops the window from flipping between states when the total hovers near the limit. The exit level is `soft_ceiling - max(1, 10% of lacuna_target)`.

## Growing and cutting the L3 budget

The L3 budget is the part of the window that a volatile tail can use. Its size is `cwnd_l3`. The effective budget is limited by what is left after the fixed layers:

`effectiveL3Budget = min(cwnd_l3, max(0, soft_ceiling - fixed tokens))`

Fixed tokens are the tokens in L0, L1 and L2. The controller applies the AIMD rule to `cwnd_l3`:

- **Additive increase**: when the window is in `FLOW_NORMAL` and the total is at or below the exit level, `cwnd_l3` grows by `max(128, floor(5% of lacuna_target))`. In the sample session the lacuna target is 57542, so each step is 2877 tokens.
- **Multiplicative decrease**: under pressure, `cwnd_l3` is cut to half, or lower if half is still too much to get back under the soft ceiling. In `COMPACTION` and `CRITICAL` it drops to 0.

A real sequence from the sample files shows the cap at work. Before maintenance, the sample session has `cwnd_l3` at 134266, which equals `soft_ceiling`. At that point it holds 263 fixed tokens: 105 in L0 and 158 in L1. After `window maintain`, `cwnd_l3` reads 134003:

| Quantity | Value | Where it comes from |
| :--- | ---: | :--- |
| `soft_ceiling` | 134266 | 191808 - 57542 |
| Fixed tokens (L0 + L1) | 263 | 105 + 158 |
| `cwnd_l3` after `window maintain` | 134003 | 134266 - 263 |

The window does not grow past the room that is left after the fixed layers, so `cwnd_l3` is capped at `soft_ceiling - fixed tokens`. The maintenance step reports `additive_increase` as its action, and the value it stores is the capped one.

`window maintain` is a write, so it also takes an expected revision. Running it with a stale revision returns exit 4, as admission does.

## Prefix stability and the three cache levels

The stable prefix is L0 and L1 together, in their order. Aether computes a SHA-256 digest over the canonical JSON of that prefix, called `prefix_digest`. The digest is checked on every admission. Here is the digest for the sample session after its second turn:

```text
sha256:62f511e1988f2a79329f887aae4d74ec069833ef1b6f051e4e9017ec8e76c612
```

If the digest matches the previous turn, the projection reports `cache_prefix_intact: true`. A new L3 item at the tail does not change the prefix, so the cache can still be reused. A material change to L0 or L1 changes the digest, and admission reports `renew_prefix_material_change` with `cache_prefix_intact: false`. The old cache cannot be reused after that.

Stability is measured at three levels, and Aether reports each one separately:

| Level | What it checks | Status in Aether |
| :--- | :--- | :--- |
| 1. Internal prefix | The `prefix_digest` of L0 and L1, on every admission. | Measured and reported. |
| 2. Materialized payload | The payload as it would be sent to a model, compared across turns for drift. | Exercised only by `benchmark run`, with a simulated materializer. |
| 3. Provider cache | What the provider actually cached and reused. | Not observable by Aether. It is always reported as the literal `UNKNOWN`. |

Level 3 is `UNKNOWN` because the provider's cache counters are not available to Aether. The value is written as the literal string, not as zero, so a report never claims a cache hit that was not observed.

## Next

- [Layers and budget](layers-and-budget.md) defines the layers and the budget formulas used here.
- [Admission](admission.md) explains how each turn is admitted and reconciled.
- [Context window guide](../guides/context-window.md) shows how to inspect and maintain a live session.
