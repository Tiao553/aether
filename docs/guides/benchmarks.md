# Benchmarks

This guide shows how to run Aether's bundled benchmark, how to read the origin label on each number, and what the numbers do and do not show.

The benchmark runs a fixed workload: five bundled fixtures, passed through admission, both output filters, a checkpoint, a restore and a revocation case. It runs in a temporary directory, so it does not touch your `.aether` store. The numbers come from those fixtures. They are not savings measured on your own projects.

The benchmark is deterministic (the project calls this D3): no model is called, and the token figures are the same on every run. Pass `--now` to fix the timestamps too. Latency and memory still vary.

## Run the default benchmark

```bash
node dist/cli/bin.js benchmark run --now 2026-12-23T12:00:00.000Z --json
```

The report has the schema `aether.BenchmarkReport/v1`. The fields that matter most:

| Field | Recorded value | What it is |
|-------|----------------|------------|
| `output_reduction.snip.raw_tokens` | 19838 | Tokens in the raw outputs of the workload. |
| `output_reduction.snip.filtered_tokens` | 1994 | Tokens after the `snip` filter. |
| `output_reduction.snip.reduction_ratio` | 0.899486 | The share removed by `snip`, which is 89.9%. |
| `output_reduction.rtk.filtered_tokens` | 2059 | Tokens after the `rtk` filter. |
| `output_reduction.rtk.reduction_ratio` | 0.896209 | The share removed by `rtk`, which is 89.6%. |
| `metrics.restore_rate` | 0.5 | The restore rate for the workload, with one restore counted in `restore_count`. |
| `metrics.revocation_blocked` | true | The revoked authorization in the workload was blocked. |
| `metrics.side_effects_replayed` | 0 | No side effect ran twice. |
| `metrics.cache_read` | UNKNOWN | Aether cannot see the provider's cache. |

The report also includes a `latency_ms` value and memory figures. Those depend on the machine you run on, so do not compare them with other machines or publish them as results.

The benchmark runs five fixtures, so its raw total of 19838 tokens is larger than the single log in [Tool output](tool-output.md), which is 7454 tokens. Do not compare the two directly.

## Run the comparison

Add `--comparative` to compare four strategies across twelve dimensions:

```bash
node dist/cli/bin.js benchmark run --comparative --now 2026-12-23T12:00:00.000Z --json
```

The report has the schema `aether.ComparativeBenchmarkReport/v1`. Each strategy has a `dimensions` object. The twelve dimensions are `active_tokens`, `layer_tokens`, `lacuna_and_pressure`, `output_reduction`, `restore_activity`, `freshness_and_revocation`, `internal_prefix_stability`, `materialized_prefix_stability`, `provider_cache_effectiveness`, `selection_quality`, `large_artifact_coverage` and `local_operational_cost`.

The estimated active tokens per strategy, from the recorded run:

| Strategy | Estimated active tokens |
|----------|-------------------------|
| `global_ceiling` | 110791 |
| `aimd_enforced` | 36072 |
| `proportional_budget` | 28291 |
| `proportional_plus_relevance` | 17553 |

The report names each strategy and gives its estimated totals. Two of them, `proportional_budget` and `proportional_plus_relevance`, depend on features that only the benchmark uses. The next section lists those features.

## Origin labels

Each dimension carries an `origin` label. It tells you how the value was obtained, which matters more than the number itself.

| Label | Meaning | Example in the recorded run |
|-------|---------|-----------------------------|
| `observed` | Measured while the benchmark ran. | `restore_activity`, with one restore and a restore rate of 0.5. |
| `estimated` | Computed by a formula or by the built-in token counter, not counted by a model provider. | `active_tokens`, `output_reduction`. |
| `simulated` | Produced by a stand-in component, not a real one. | `materialized_prefix_stability`, `selection_quality`. |
| `UNKNOWN` | Aether cannot observe the value. It reports the word instead of a number. | `provider_cache_effectiveness`, with `cache_read` and `cache_write` both `UNKNOWN`. |

Read the label before you read the value. An `estimated` token count is a good guide for comparing strategies. It is not the bill from a provider. A `simulated` value shows how the code behaves, but it has not been measured against a real model.

The `selection_quality` dimension includes `critical_recall`. It is `simulated`: 1 for `proportional_plus_relevance` and 0 for the other three strategies.

## Benchmark-only features

Some parts of the comparison run only inside `benchmark run`. The `context admit` command does not use them:

- Budgets that scale with the model window, from 32k to 1M tokens.
- A relevance ranking, `relevance-d3-v1`, with weights 35, 25, 15, 15 and 10. It is experimental.
- A policy for large artifacts that chooses one of four modes: full, selective, sequential or blocked.
- A simulated materializer that lays out the admitted items the way a prompt would, to test whether the prefix stays stable.

`context admit` keeps the order of the providers and the candidates. It does not rank them. If you read a benchmark figure that depends on ranking, that figure is not a property of the admission command you run in a session.

## What the numbers do not show

- They come from five fixtures in this repository. A log from your own project may shrink more or less.
- They use the built-in token counter. A provider's tokenizer may count differently.
- The cache numbers are `UNKNOWN`. The benchmark cannot tell you how much the provider cached.
- The latencies depend on the machine. Measure them yourself if you need them.

## Save the report

Pass `--output` to write the JSON report to a file, and `--telemetry-path` to add events to an NDJSON log:

```bash
node dist/cli/bin.js benchmark run --now 2026-12-23T12:00:00.000Z --output .aether/benchmark.json --json
```

To run the benchmark on another workload, pass `--workload-dir` with the path to its directory. The default is `assets/benchmarks`.

## Next

- [Tool output](tool-output.md): the filters measured here, on one log.
- [Adaptive window](../concepts/adaptive-window.md): the strategies and the cache levels.
- [CLI reference](../reference/cli.md): every `benchmark run` flag.
