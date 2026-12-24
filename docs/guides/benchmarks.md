# Benchmarks

What does each rule save? The benchmark runs the same small workload through four strategies.

![Estimated active tokens: global_ceiling 110,791, aimd_enforced 36,072, proportional_budget 28,291, proportional_plus_relevance 17,553](../assets/chart-benchmark.svg)

The highlighted bar is the rule that `context admit` follows. The two below it save more, but they exist **only inside the benchmark**, so your sessions do not get them today.

```bash
aether benchmark run --comparative --now 2026-12-23T12:00:00.000Z
```

It runs in a temporary folder and calls no model. Token figures are the same on every run. Latency and memory depend on your machine.

## Read the label before the number

Every figure says where it came from:

| `origin` | The number was | For example |
| :--- | :--- | :--- |
| `observed` | Measured during the run | One restore, one revocation blocked |
| `estimated` | Computed with the built-in token counter | All tokens in the chart |
| `simulated` | Produced by a stand-in part | `critical_recall`: 1 for the last strategy, 0 for the other three |
| `UNKNOWN` | Not visible to Aether | What the provider really cached |

## Output filters on five fixtures

Without `--comparative`, the report covers the filters and the pause-and-resume checks:

```bash
aether benchmark run --now 2026-12-23T12:00:00.000Z
```

| Engine | Before | After | Removed |
| :--- | ---: | ---: | ---: |
| `snip` | 19,838 | 1,994 | 89.9% |
| `rtk` | 19,838 | 2,059 | 89.6% |

## What this does not prove

- The data is five fixtures from this repository, not your project.
- Tokens are estimates, not a provider's bill.
- Fewer tokens does not mean better answers. No model was asked.

To test your own data, pass `--workload-dir <folder>` with the same layout as `assets/benchmarks`. Add `--output <file>` to save the report.

??? info "What the two benchmark-only strategies add"
    - **Proportional budget:** limits that scale with the model, from 32k to 1M tokens.
    - **Relevance ranking:** a fixed scoring rule, `relevance-d3-v1`, still experimental.
    - **Large-artifact policy:** full, selective, sequential or blocked.
    - **Simulated materializer:** lays items out as a prompt would, to test prefix stability.
