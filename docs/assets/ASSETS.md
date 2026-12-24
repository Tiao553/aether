# Catálogo de Assets Visuais (`docs/assets/`)

Todos os diagramas e ilustrações abaixo foram gerados via **Nano Banana** com paleta editorial unificada (`#0B1120` obsidian-slate, ciano `#22D3EE`, âmbar `#F59E0B`, esmeralda `#10B981`, índigo `#3B82F6`, vermelho `#EF4444` para barreira de isolamento e slate `#94A3B8`), otimizados para respeitar o limite de `<= 500 KB` imposto pelo hook `check-added-large-files` em [`.pre-commit-config.yaml`](https://github.com/Tiao553/aether/blob/master/.pre-commit-config.yaml).

| Arquivo | Título | Dimensões | Tamanho | Origem | Onde é utilizado |
| :--- | :--- | :---: | :---: | :--- | :--- |
| [`aether-hero.jpg`](./aether-hero.jpg) | Aether CLI — Olimpo Context Control Plane (Hero Banner) | `1344×756` (16:9) | `112.6 KB` | Nano Banana (`q=88`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/index.md](../index.md) |
| [`aether-layers-budget.jpg`](./aether-layers-budget.jpg) | Aether `L0–L3` Context Window & Token Budget | `1344×756` (16:9) | `470.4 KB` | Nano Banana | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/overview.md](../overview.md), [docs/flows.md](../flows.md) |
| [`aether-architecture-hexagonal.jpg`](./aether-architecture-hexagonal.jpg) | Aether Hexagonal Architecture (`D3 — v0.5.0-r3`) | `1344×756` (16:9) | `157.7 KB` | Nano Banana (`q=88`, atualizado `v0.5.0-r3`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/architecture.md](../architecture.md) |
| [`aether-admit-flow.jpg`](./aether-admit-flow.jpg) | `aether context admit --json` — End-to-End Flow | `1344×756` (16:9) | `450.2 KB` | Nano Banana | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/flows.md](../flows.md) |
| [`aether-adaptive-aimd-cache.jpg`](./aether-adaptive-aimd-cache.jpg) | Adaptive Context Control Plane & 3-Level KV Cache (`R2 / R4.1`) | `1344×756` (16:9) | `165.1 KB` | Nano Banana (`q=88`, novo `v0.5.0-r3`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/overview.md](../overview.md), [docs/flows.md](../flows.md) |
| [`aether-ctx-wasm-mcp.jpg`](./aether-ctx-wasm-mcp.jpg) | `R3` CTX Data Plane (Zero `node-gyp` WASM) & Read-Only MCP | `1344×756` (16:9) | `139.6 KB` | Nano Banana (`q=88`, novo `v0.5.0-r3`) | [README.md](https://github.com/Tiao553/aether/blob/master/README.md), [docs/overview.md](../overview.md), [docs/architecture.md](../architecture.md), [docs/flows.md](../flows.md) |

## Diretrizes de Manutenção

- **Consistência visual:** novos diagramas gerados com Nano Banana devem preservar a proporção `16:9`, o fundo `#0B1120` e as cores semânticas das camadas (`L0` âmbar, `L1` ciano, `L2` azul/índigo, `L3` slate, `OK`/lacuna esmeralda, barreira de isolamento vermelho `#EF4444`).
- **Limite de tamanho:** manter todo arquivo em `docs/assets/` abaixo de `480 KB` para permanecer com folga sob o gate `check-added-large-files --maxkb=500`.
- **Rastreabilidade:** ao adicionar, renomear ou substituir uma imagem, atualize este catálogo e os respectivos links em `README.md` e `docs/`.
