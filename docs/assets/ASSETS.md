# Visual asset catalogue

This page lists the images in `docs/assets/`, where each one is used, and the rules for adding or replacing one.

The six `.jpg` images in the first table were generated with Nano Banana, using one palette across the set: obsidian slate background `#0B1120`, cyan `#22D3EE`, amber `#F59E0B`, emerald `#10B981`, indigo `#3B82F6`, red `#EF4444` for the isolation barrier, and slate `#94A3B8`. Each file is kept under the 500 KB limit of the `check-added-large-files` hook in [`.pre-commit-config.yaml`](https://github.com/Tiao553/aether/blob/master/.pre-commit-config.yaml).

| File | Title | Dimensions | Size | Origin | Used in |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [`aether-hero.jpg`](./aether-hero.jpg) | Aether CLI, Olimpo context control plane (banner) | `1344×756` (16:9) | `112.6 KB` | Nano Banana (`q=88`) | [docs/index.md](../index.md) |
| [`aether-layers-budget.jpg`](./aether-layers-budget.jpg) | Aether L0–L3 context window and token budget | `1344×756` (16:9) | `470.4 KB` | Nano Banana | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [layers and budget](../concepts/layers-and-budget.md) |
| [`aether-admit-flow.jpg`](./aether-admit-flow.jpg) | `aether context admit --json`, end-to-end flow | `1344×756` (16:9) | `450.2 KB` | Nano Banana | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [admission](../concepts/admission.md) |
| [`aether-adaptive-aimd-cache.jpg`](./aether-adaptive-aimd-cache.jpg) | Adaptive context control plane and three-level KV cache | `1344×756` (16:9) | `165.1 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [adaptive window](../concepts/adaptive-window.md) |
| [`aether-ctx-wasm-mcp.jpg`](./aether-ctx-wasm-mcp.jpg) | CTX data plane (WASM parsing, no node-gyp) and read-only MCP | `1344×756` (16:9) | `139.6 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [CTX data plane](../concepts/ctx-data-plane.md) |
| [`aether-architecture-hexagonal.jpg`](./aether-architecture-hexagonal.jpg) | Aether hexagonal architecture (D3) | `1344×756` (16:9) | `157.7 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [architecture](../concepts/architecture.md) |

The film poster is the thumbnail of the [Aether film](https://youtu.be/35fOmo_ElWE) on YouTube, with a play label added:

| File | Title | Dimensions | Size | Origin | Used in |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [`aether-film-poster.jpg`](./aether-film-poster.jpg) | Poster that links to the one-minute film | `1280×720` (16:9) | `102.4 KB` | Frame from the film (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md) |

The 19 `.svg` visuals are drawn from recorded output or labelled as illustrations, with a dark background that works on both themes:

| File | Shows | Source of the numbers | Used in |
| :--- | :--- | :--- | :--- |
| [`story-one-session.svg`](./story-one-session.svg) | One session in five moments | The commands in the tutorial and guides | README, [home](../index.md) |
| [`scene-glue-vs-aether.svg`](./scene-glue-vs-aether.svg) | A script that glues text, next to Aether, with the same five arrivals | Illustration, no measured numbers on the script side | [home](../index.md) |
| [`scene-first-session.svg`](./scene-first-session.svg) | The session after the first three moments: shelves, a refused write, and an item that gets in at L3 | The commands in the first admission tutorial | [First admission](../getting-started/first-admission.md) |
| [`scene-log-anatomy.svg`](./scene-log-anatomy.svg) | A failing test log, before and after filtering, with its stored original | `aether output filter` on `pytest-fail.log` | [Tool output](../guides/tool-output.md) |
| [`scene-revoked-while-asleep.svg`](./scene-revoked-while-asleep.svg) | A checkpoint, a revoked authorization and a restore that is blocked | The commands in the sessions guide | [Sessions](../guides/sessions.md) |
| [`scene-read-slice.svg`](./scene-read-slice.svg) | One symbol's lines of a source file, next to the cost of the whole file | `aether ctx read` on `tests/fixtures/ctx-repo` | [Reading code](../guides/reading-code.md) |
| [`scene-window-fold.svg`](./scene-window-fold.svg) | Which turns stay full, which become handles, and which are left out as the window shrinks | A recorded run of `window maintain --input-limit 128000` | [Context window](../guides/context-window.md) |
| [`scene-seven-verdicts.svg`](./scene-seven-verdicts.svg) | The seven actions for an incoming item that the session already has | Illustration of the action names from `context admit` | [Admission](../concepts/admission.md) |
| [`chart-cwnd.svg`](./chart-cwnd.svg) | Recorded `cwnd_l3` values: a fast cut, then slow growth | A recorded run of `context admit` and `window maintain` | [Adaptive window](../concepts/adaptive-window.md) |
| [`scene-stale-code.svg`](./scene-stale-code.svg) | A read that is blocked when the code moved, and one that reports the new commit | Recorded `ctx read` runs, with and without `--expected-git-rev` | [CTX data plane](../concepts/ctx-data-plane.md) |
| [`scene-threat-gates.svg`](./scene-threat-gates.svg) | Four threats, each stopped by a gate, and the one that gets through | Illustration of the gates on the security page | [Security](../reference/security.md) |
| [`scene-exit-map.svg`](./scene-exit-map.svg) | One command moving through the exit codes to exit 0 | The exit codes table on the exit codes page | [Exit codes](../reference/exit-codes.md) |
| [`chart-log-tokens.svg`](./chart-log-tokens.svg) | Tokens of one log, raw and filtered | `aether output filter` on `pytest-fail.log` | [Tool output](../guides/tool-output.md) |
| [`chart-budget.svg`](./chart-budget.svg) | The token budget, to scale | `aether window inspect` on the sample session | [Layers and budget](../concepts/layers-and-budget.md) |
| [`chart-window-pressure.svg`](./chart-window-pressure.svg) | A session that moves to a smaller model | A recorded run: 14 turns of 10,323 tokens, with `window maintain --input-limit 128000` after turn 12 | [Context window](../guides/context-window.md) |
| [`chart-benchmark.svg`](./chart-benchmark.svg) | Active tokens by strategy | `aether benchmark run --comparative` | [Benchmarks](../guides/benchmarks.md) |
| [`scene-edge-and-centre.svg`](./scene-edge-and-centre.svg) | One run of `context admit`: three reads, one decision, one write | The order of the calls in `src/application/admit.ts` | [Architecture](../concepts/architecture.md) |
| [`scene-one-line-two-counts.svg`](./scene-one-line-two-counts.svg) | One log line counted by Aether and by `o200k_base` | The weights in `calibrated-lexical.ts`, and `gpt-tokenizer` | [Token counting](../concepts/token-counter.md) |
| [`chart-token-error.svg`](./chart-token-error.svg) | The error of the token estimate, one dot for each sample | `npm run calibrate:tokens -- --json`, `gpt-4o` against `o200k_base` | [Token counting](../concepts/token-counter.md) |

## Maintenance rules

- Keep the visual style. New diagrams should keep the `16:9` ratio, the `#0B1120` background, and the semantic colors of the layers: `L0` amber, `L1` cyan, `L2` blue and indigo, `L3` slate, `OK` and the lacuna in emerald, and the isolation barrier in red `#EF4444`.
- Keep the size down. Every file in `docs/assets/` must stay under 480 KB, which leaves room under the 500 KB gate of `check-added-large-files --maxkb=500`.
- Keep the catalogue current. When you add, rename or replace an image, update this table and every page and README that links to it.
- Give every image an argument. In the docs, an image is introduced by one or two sentences that make a claim, followed by a paragraph that says what to look at in the picture.
- Use relative paths in the docs. Pages in `docs/` reference images with Markdown syntax, such as `![alt](../assets/aether-hero.jpg)`.

## Next

- [Documentation home](../index.md)
- [Architecture](../concepts/architecture.md)
- [Installation](../getting-started/installation.md)
