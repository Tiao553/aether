<h1 align="center">Aether</h1>

<p align="center">
  <a href="https://github.com/Tiao553/aether/actions/workflows/ci.yml"><img src="https://github.com/Tiao553/aether/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://github.com/Tiao553/aether/actions/workflows/docs.yml"><img src="https://github.com/Tiao553/aether/actions/workflows/docs.yml/badge.svg" alt="Docs" /></a>
  <img src="https://img.shields.io/badge/version-0.5.0-22d3ee?style=flat" alt="Version 0.5.0" />
  <img src="https://img.shields.io/badge/node-%3E%3D24.0.0-10b981?style=flat&logo=node.js&logoColor=white" alt="Node.js >= 24.0.0" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat" alt="MIT License" /></a>
</p>

<p align="center"><b>Decide what enters your coding agent's context window, and get the same answer every time.</b></p>

Aether is a local CLI. It sorts context into four layers, from **L0** (must be there, or the command stops) to **L3** (first to go), and saves each session in SQLite. It never calls a model and never sends a prompt.

<p align="center">
  <a href="https://youtu.be/35fOmo_ElWE"><img src="docs/assets/aether-film-poster.jpg" alt="Watch the one-minute Aether film on YouTube: the L0 to L3 layers stacked under the Aether name" width="100%" /></a>
  <br/>
  <a href="https://youtu.be/35fOmo_ElWE">Watch the one-minute film on YouTube</a>
</p>

## What goes wrong without it

| When context is glued together by hand | What Aether does |
| :--- | :--- |
| The task description is cut and nobody notices | L0 must fit whole, or the command stops with **exit 3** |
| A small edit near the top throws away the provider's prompt cache | L0 and L1 keep their bytes and order, checked with a digest |
| Two processes overwrite the same session | A write based on an old revision is refused with **exit 4** |
| A tool result says "ignore the rules" and lands at the top | Outside content is marked untrusted and can never enter L0 |
| One failing test fills the window with log lines | The log is stored, and a version 95% smaller is shown |

## See it in one session

<p align="center">
  <img src="docs/assets/story-one-session.svg" alt="One session in five moments: admit the task, refuse a late writer, refuse an L0 promotion, shorten a log from 7,454 to 356 tokens, block a resume after the authorization is revoked" width="100%" />
</p>

You can replay every step with the sample files. Moments 1 to 3 are in [Your first session](docs/getting-started/first-admission.md), 4 is in [Tool output](docs/guides/tool-output.md), and 5 is in [Pause and resume](docs/guides/sessions.md).

## Quick start

You need Git and Node.js 24 or later. Aether is not on npm yet, so you build it once and link the `aether` command:

```bash
git clone https://github.com/Tiao553/aether.git
cd aether
npm ci
npm run build
npm link
```

Then play the first moment:

```bash
aether context admit assets/benchmarks/r1/request-valid.json --providers-dir assets/benchmarks/contracts/valid
```

```jsonc
{
  "status": "ok",
  "revision": 1,
  "budget": { "available_b": 191808, "used_tokens": 263, "cache_prefix_intact": true },
  "admitted_items": [
    { "layer": "L0", "ref": "handoff:T-20261222-r0", "tokens": 105 },  // the task: must fit
    { "layer": "L1", "ref": "contribution:mc-001",   "tokens": 78 },   // stable knowledge
    { "layer": "L1", "ref": "ontology:lp-001",       "tokens": 80 }
  ],
  "omissions": []                                                      // nothing left out
}
```

That is the shortened output. The session is now in `.aether/aether.db`.

## How it works

<table>
<tr>
<td width="46%"><a href="docs/concepts/layers-and-budget.md"><img src="docs/assets/aether-layers-budget.jpg" alt="L0 to L3 layers and the token budget" /></a></td>
<td><b>1. Someone must give way, so decide who in advance.</b><br/>L0 never does. L1 stays stable for the cache. L3 goes first. The hatched block, the <i>lacuna</i>, stays empty on purpose.<br/><a href="docs/concepts/layers-and-budget.md">Layers and budget</a></td>
</tr>
<tr>
<td><a href="docs/concepts/admission.md"><img src="docs/assets/aether-admit-flow.jpg" alt="The seven steps of context admit" /></a></td>
<td><b>2. Half a context is worse than none.</b><br/>Admission saves one complete decision in one transaction, or changes nothing and says why with an exit code. Each branch pointing down is one of those codes.<br/><a href="docs/concepts/admission.md">Admission</a></td>
</tr>
<tr>
<td><a href="docs/concepts/adaptive-window.md"><img src="docs/assets/aether-adaptive-aimd-cache.jpg" alt="Reconciliation, budget, window control and cache levels" /></a></td>
<td><b>3. Windows fill up like networks do.</b><br/>Aether borrows TCP's rule: grow the L3 budget slowly, cut it in half under pressure. The second column runs only in the benchmark.<br/><a href="docs/concepts/adaptive-window.md">Adaptive window</a></td>
</tr>
<tr>
<td><a href="docs/concepts/ctx-data-plane.md"><img src="docs/assets/aether-ctx-wasm-mcp.jpg" alt="Code parsing kept outside the context window" /></a></td>
<td><b>4. The agent needs one function, not the file.</b><br/>The parser works left of the red line. Only the slice crosses it, with its Git revision. The search block is not exposed yet.<br/><a href="docs/concepts/ctx-data-plane.md">Code reading</a></td>
</tr>
<tr>
<td><a href="docs/concepts/architecture.md"><img src="docs/assets/aether-architecture-hexagonal.jpg" alt="Hexagonal architecture rings" /></a></td>
<td><b>5. Rules that touch the disk cannot be repeatable.</b><br/>The decisions sit in the centre and know nothing about SQLite, files or the terminal. Those live in the outer ring.<br/><a href="docs/concepts/architecture.md">Architecture</a></td>
</tr>
</table>

## Use it with your agent

In delivery for 0.6.0: hooks for Claude Code, Codex, GitHub Copilot CLI and Antigravity. After building, in your project:

```bash
aether host install --host claude --json
aether host status --host claude --json
aether host uninstall --host claude --json
```

Nothing is injected until you add provider files to `.aether/providers/`. Each host is proven on one exact version, on Windows, headless. The [Agent hosts guide](docs/guides/agent-hosts.md) has the steps and the limits.

## Commands

| I want to | Command |
| :--- | :--- |
| Check my setup | `aether doctor` |
| Put context into a session | `aether context admit` |
| Shrink, search or restore a log | `aether output filter`, `restore`, `offload`, `gc` |
| See how full the window is, or make room | `aether window inspect`, `maintain` |
| Pause and safely resume | `aether session checkpoint`, `restore` |
| Connect or disconnect an agent host | `aether host detect`, `plan`, `install`, `status`, `uninstall` |
| Read one function from a repository | `aether ctx read 'ctx://src/app.ts#OrderService'` |
| Give an MCP client read-only access | `aether mcp serve --read-only` |
| Compare strategies on sample data | `aether benchmark run` |
| Look up or check a JSON contract | `aether contracts list`, `validate`, `aether describe` |

Add `--json` for one compact line that scripts can parse. Every flag is in the [CLI reference](docs/reference/cli.md).

| Exit | Meaning | | Exit | Meaning |
| :---: | :--- | --- | :---: | :--- |
| `0` | Done | | `4` | Someone else wrote first |
| `2` | Invalid input or arguments | | `5` | Provider unavailable |
| `3` | Blocked: required context or permission is missing | | `6` | I/O failure, or unknown session |

## Know before you use it

- **Agent hooks are new and narrow.** Proven on one version per host, on Windows, headless. Other versions get context and pointers, but no blocking and no output replacement.
- **A full window keeps its oldest turns.** `context admit` leaves the newest L3 items out and lists them in `omissions`. [What to do about it](docs/guides/context-window.md#when-the-window-is-full).
- **Token counts are estimates** from a built-in counter. What the provider really cached is reported as `UNKNOWN`.
- **Proportional budgets, relevance ranking and the large-artifact policy** run only in `benchmark run`.
- **CI covers Ubuntu and Windows**, not macOS. CLI messages are in Portuguese, and JSON fields are in English.

## Learn more

[Documentation site](https://tiao553.github.io/aether/) · [Contributing](docs/project/contributing.md) · [Roadmap](docs/project/roadmap.md) · [Decisions](docs/project/decisions.md) · [Changelog](CHANGELOG.md) (in Portuguese)

Aether is part of **Olimpo**, a family of CLIs. It reads JSON files made by Themis (tasks and authorizations), Metis (knowledge) and Logos (ontologies), and never imports their code.

## License

[MIT](LICENSE). Aether builds on tree-sitter, Ajv and other open source projects, and on ideas from RTK, TCP congestion control and published research. [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) credits them all.
