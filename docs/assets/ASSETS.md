# Visual asset catalogue

This page lists the images in `docs/assets/`, where each one is used, and the rules for adding or replacing one.

All images were generated with Nano Banana, using one palette across the set: obsidian slate background `#0B1120`, cyan `#22D3EE`, amber `#F59E0B`, emerald `#10B981`, indigo `#3B82F6`, red `#EF4444` for the isolation barrier, and slate `#94A3B8`. Each file is kept under the 500 KB limit of the `check-added-large-files` hook in [`.pre-commit-config.yaml`](https://github.com/Tiao553/aether/blob/master/.pre-commit-config.yaml).

| File | Title | Dimensions | Size | Origin | Used in |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [`aether-hero.jpg`](./aether-hero.jpg) | Aether CLI, Olimpo context control plane (banner) | `1344×756` (16:9) | `112.6 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/index.md](../index.md) |
| [`aether-layers-budget.jpg`](./aether-layers-budget.jpg) | Aether L0–L3 context window and token budget | `1344×756` (16:9) | `470.4 KB` | Nano Banana | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [layers and budget](../concepts/layers-and-budget.md) |
| [`aether-admit-flow.jpg`](./aether-admit-flow.jpg) | `aether context admit --json`, end-to-end flow | `1344×756` (16:9) | `450.2 KB` | Nano Banana | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [admission](../concepts/admission.md) |
| [`aether-adaptive-aimd-cache.jpg`](./aether-adaptive-aimd-cache.jpg) | Adaptive context control plane and three-level KV cache | `1344×756` (16:9) | `165.1 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [adaptive window](../concepts/adaptive-window.md) |
| [`aether-ctx-wasm-mcp.jpg`](./aether-ctx-wasm-mcp.jpg) | CTX data plane (WASM parsing, no node-gyp) and read-only MCP | `1344×756` (16:9) | `139.6 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [CTX data plane](../concepts/ctx-data-plane.md) |
| [`aether-architecture-hexagonal.jpg`](./aether-architecture-hexagonal.jpg) | Aether hexagonal architecture (D3) | `1344×756` (16:9) | `157.7 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [architecture](../concepts/architecture.md) |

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
