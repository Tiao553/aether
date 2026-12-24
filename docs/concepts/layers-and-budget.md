# Layers and budget

This page explains how Aether divides a model's input window into four layers, how it sizes each one, and what happens when something does not fit.

Aether does not treat the context window as one pile of text. It sorts every item into a layer, and each layer has its own rule for whether the item must fit, how much room it may use, and whether it can be trimmed. The rules are deterministic: D3, the project's name for fully deterministic processing, means the same input always gives the same output, with no LLM call in the loop.

The sizes come from a small set of formulas. Two terms are used throughout the docs:

- **Lacuna**: headroom that Aether deliberately leaves empty in the window, so the model has room to think and the window does not fill to the edge.
- **KV cache**: the provider-side cache that reuses computed work for a prompt prefix that has not changed. A stable prefix is cheaper to process again.

## The four layers

Each item goes into one of four layers, and only the first one must fit whole.

![Aether L0 to L3 context window and token budget](../assets/aether-layers-budget.jpg)

The picture shows the input window as one bar. Left to right, the orange L0 block is the only layer that must fit whole. The cyan L1 block is the KV-cache prefix, marked as byte- and order-stable. L2 and L3 follow, with L3 as the volatile tail. The dashed line is the soft ceiling. The hatched green block after it is the lacuna target, and the grey block at the right end is the output reserve. What to take from it: if L0 does not fit, the command stops; the layers after it can be trimmed or moved out.

| Layer | What it holds | Rule |
| :--- | :--- | :--- |
| L0 | Trusted items that must be present. For example, a task handoff from Themis. | Must fit whole. If it does not, the command is blocked with exit code 3. Only trusted items are allowed here. |
| L1 | Stable knowledge. For example, a contribution from Metis or an ontology projection from Logos. | May use up to `available_b`. Its bytes and order are part of the prefix that must stay stable. |
| L2 | Structured material that is useful but not required. | May use up to `soft_ceiling`. |
| L3 | The volatile tail, such as the most recent turns. | Limited to the smaller of `cwnd_l3` and the room left after L0, L1 and L2. |

Olimpo is the ecosystem of command-line tools that Aether belongs to. Themis supplies task handoffs and authorizations, Metis contributes knowledge, and Logos supplies ontology projections. Aether never imports their code. It reads the JSON files they produce.

Items in L3 are the first to be dropped when space runs out. Items in L0 are never dropped; if they cannot fit, the command fails.

## The budget formulas

Aether starts from the model's input limit and works down to three numbers:

- `available_b = input_limit - output_reserve`
- `lacuna_target = floor(available_b * lacuna_ratio)`
- `soft_ceiling = available_b - lacuna_target`

`lacuna_ratio` must be between 0.05 and 0.8. `input_limit` must be at least 1024. The lacuna is the part of `available_b` that is kept empty on purpose.

A worked example, using a 200000-token input limit, an 8192-token output reserve and a lacuna ratio of 0.3:

| Value | Calculation | Result |
| :--- | :--- | ---: |
| `available_b` | 200000 - 8192 | 191808 |
| `lacuna_target` | floor(191808 * 0.3) | 57542 |
| `soft_ceiling` | 191808 - 57542 | 134266 |

The same numbers appear in the output of `window inspect` for a sample session. There, `exit_ceiling` is 128512. It is the level the window must drop to before it leaves the pressure state, and it is computed as `soft_ceiling - max(1, 10% of lacuna_target)`, which is 134266 - 5754 in this example. The states are explained on [Adaptive window](adaptive-window.md).

Token counts are estimates. Aether uses a built-in deterministic lexical counter, not the provider's own tokenizer, so a count can differ from what the provider reports. The counter and its offline calibration are described in [Architecture](architecture.md).

## What happens when something does not fit

Admission checks the layers in order, and the result depends on the layer.

| Situation | Result | Exit code |
| :--- | :--- | :---: |
| L0 is larger than `available_b`, or does not fit whole | Command is blocked. Nothing is written. The window state is `CRITICAL`. | 3 |
| An L1, L2 or L3 item does not fit | The item is listed in `omissions` with a reason and a `restore_uri`. Admission continues with the items that fit. | 0 |
| An untrusted item asks to go into L0 | The item is listed in `omissions` with reason `untrusted_l0_forbidden`. The rest of the request is admitted. | 0 |

A real case from the sample files: a request whose L0 handoff costs 105 tokens, against 44 available. The projection is blocked and names the item that overflowed.

```json
{"status":"blocked","window_state":"CRITICAL","budget":{"available_b":44,"used_tokens":105,"lacuna_free_tokens":0,"cache_prefix_intact":true},"admitted_items":[],"omissions":[{"ref":"handoff:T-20261222-r0","reason":"l0_budget_overflow","restore_uri":"themis:handoff:T-20261222-r0@rev-003"}]}
```

The `restore_uri` in an omission tells you where the full item can be fetched from, so a harness can decide whether to bring it back in a later turn.

## Where the budget rules do and do not apply

The proportional budget, which scales the rules to windows from 32k up to 1M tokens, and the relevance ranking that orders candidates by score are used only by `benchmark run`. `context admit` does not use them. It keeps the order in which the providers supply items and does not rank them. The benchmark figures are described on [Benchmarks](../guides/benchmarks.md).

## Next

- [Admission](admission.md) shows how these layers are filled in a single command.
- [Adaptive window](adaptive-window.md) shows how the window changes across turns.
- [First admission](../getting-started/first-admission.md) runs the sample request end to end.
