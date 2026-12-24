# Contributing

From a clone to a change that passes the gate.

```mermaid
flowchart LR
  A["npm ci"] --> B["npm run build"] --> C["npm link"] --> D["Change something"] --> E["npm run verify"] --> F["Commit and push"]
```

```bash
npm ci
npm run build
npm link
npm run hooks:install
```

`hooks:install` needs [pre-commit](https://pre-commit.com), for example from `uv tool install pre-commit`. After each change in `src/`, run `npm run build` again: `aether` uses the built files.

## Find your way

| Path | Contains |
| :--- | :--- |
| `src/domain`, `src/application` | Rules and use cases. No adapters, no SQLite ([why](../concepts/architecture.md)) |
| `src/ports`, `src/adapters` | Interfaces, and the code that touches the outside world |
| `src/cli`, `src/contracts` | Commands, validation, exit codes |
| `contracts/` | The 14 JSON schemas |
| `tests/` | Unit, property, conformance, integration and negative tests |
| `assets/benchmarks/` | The sample files used in these docs |
| `design/`, `.agents/`, `CHANGELOG.md` | Decisions and history, in Portuguese |

## Check your change

| Command | Checks |
| :--- | :--- |
| `npm run typecheck` | Types |
| `npm test` | All tests. Narrow it with `test:unit`, `test:property` or `test:conformance` |
| `npm run verify` | **The gate:** types, build, tests, and real runs of the CLI. Also runs before each push |
| `npm run verify:pack` | The package, installed in an empty folder |
| `npm run changelog:check` | The changelog format |

Commit messages follow Conventional Commits, for example `fix(ctx): refuse links in the middle of a path`. The hooks also look for secrets, large files and broken YAML or JSON.

## Write docs

```bash
uvx --with mkdocs-material mkdocs serve
```

- **Tell the story.** Pages follow one session with real numbers. Start with a situation, show it, then explain.
- **Show before you tell.** A picture or an output first, and no sentence that repeats it. Say what to notice.
- **Run every command** you document, as `aether ...`, from the repository root. Mark shortened output.
- **Quote labels in Mermaid flowcharts only.** In sequence and state diagrams, the quotes are drawn.
- **Update the [asset list](../assets/ASSETS.md)** when you add an image.

Before you push, run `uvx --with mkdocs-material mkdocs build --strict`. It fails on broken links.
