# Layers and budget

When space runs out, something has to go. Aether decides what, before it happens. In session `sess-r1-01`, the task handoff sits in L0, and a tool result that asks for L0 stays out.

![L0 to L3 context window and token budget](../assets/aether-layers-budget.jpg)

Read the bar from left to right: protection falls as you move. L0 is whole or nothing. L1 keeps its bytes and order, so the provider's cache still matches. L1, L2 and L3 can each be left out, with a reason. The hatched block is never filled on purpose.

| Layer | Example | May use | If it does not fit |
| :--- | :--- | :--- | :--- |
| **L0** | The task handoff from Themis | `available_b` | The command stops: exit 3, nothing written |
| **L1** | A knowledge note from Metis, an ontology from Logos | `available_b` | Listed in `omissions` |
| **L2** | Structured material that helps | `soft_ceiling` | Listed in `omissions` |
| **L3** | Recent turns, tool output | The smaller of `cwnd_l3` and what is left | Listed in `omissions` |

Only trusted items can enter L0. An omission always has a reason and a `restore_uri`, so the harness can bring the item back later.

## The numbers

![Token budget to scale: 134,266 for context, 57,542 lacuna, 8,192 for the reply. The sample session uses 290](../assets/chart-budget.svg)

A third of the window is out of reach by design. The **lacuna** is what lets a long answer or a large tool result arrive without pushing something else out.

| Name | Formula | Sample |
| :--- | :--- | ---: |
| `available_b` | `input_limit - output_reserve` | 191,808 |
| `lacuna_target` | `floor(available_b * lacuna_ratio)` | 57,542 |
| `soft_ceiling` | `available_b - lacuna_target` | 134,266 |
| `exit_ceiling` | `soft_ceiling - max(1, 10% of lacuna_target)` | 128,512 |

You set three values in the request: `input_limit` (at least 1,024), `output_reserve`, and `lacuna_ratio` (0.05 to 0.8). The sample uses 200,000, 8,192 and 0.3.

!!! note "Estimates, and in arrival order"
    Tokens come from a [built-in counter](architecture.md#the-token-counter), not from the provider. `context admit` also keeps items in the order it receives them. It does not rank them by relevance.

**Next:** [how one command fills these layers](admission.md).
