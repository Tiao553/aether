# Contributing

This page explains how the repository is laid out, which npm scripts to run, what the gate checks, how the pre-commit hooks are set up, and how to preview and change these docs.

Aether is a TypeScript project. Its tests use Vitest and fast-check. The repository is public on GitHub at [Tiao553/aether](https://github.com/Tiao553/aether). Before you change code, read [Architecture](../concepts/architecture.md): it explains which folder may import which. A unit test fails if the domain or the application imports an adapter.

## Repository layout

Three of these locations hold records written in Portuguese: `design/`, `.agents/sdd/archive/` and `CHANGELOG.md`.

| Path | Contents |
| :--- | :--- |
| `src/` | TypeScript source, in six folders: `domain`, `application`, `ports`, `adapters`, `contracts` and `cli`. |
| `contracts/` | The JSON Schema contracts. The `external/` folder holds the payloads owned by Themis, Metis and Logos. |
| `tests/` | Unit, property-based and conformance tests, and the fixtures they use. |
| `assets/benchmarks/` | Sample inputs that ship with the package, used by the benchmark and the package check. |
| `scripts/` | The gate, the package check, the grammar copy, the changelog tool, the token calibration and the secret scan. |
| `design/` | The decision records and studies. |
| `docs/` | This documentation, built with MkDocs. |
| `.agents/sdd/archive/` | The records for each delivery round. |
| `manifest.yaml` | The inventory of commands and contracts. |
| `CHANGELOG.md` | Release notes, in Keep a Changelog format. |

## Set up

You need Node.js 24 or later, which includes npm. Install the dependencies and build the project from the repository root:

```bash
npm ci
npm run build
```

`npm ci` installs exactly the versions in the lock file. `npm run build` compiles the TypeScript into `dist/` and copies the WASM grammars next to it. After that, `node dist/cli/bin.js` runs the CLI from the repository.

## npm scripts

These are the scripts defined in `package.json`. The ones you will use most are at the top.

| Script | What it does |
| :--- | :--- |
| `npm run build` | Compiles TypeScript into `dist/` and copies the grammars. |
| `npm run typecheck` | Type-checks the source and the tests without writing files. |
| `npm test` | Runs every Vitest suite. |
| `npm run test:unit` | Runs the unit suites. |
| `npm run test:property` | Runs the property-based suites, which use `fast-check`. |
| `npm run test:conformance` | Checks that every contract validates the fixtures it should. |
| `npm run verify` | Runs the full gate: type-check, build, all tests, and smoke runs of the built CLI. See below. |
| `npm run verify:pack` | Packs the package, installs it into an empty folder without dev dependencies, and runs the CLI from there. See below. |
| `npm run changelog:check` | Checks `CHANGELOG.md` against the Keep a Changelog format. |
| `npm run changelog:draft` | Generates a draft changelog section with `scripts/changelog.mjs --draft`. |
| `npm run hooks:install` | Installs the pre-commit, commit-message and pre-push hooks. |
| `npm run hooks:run` | Runs every pre-commit hook against every file. |
| `npm run copy:grammars` | Copies the six WASM grammars into `dist/grammars/`. |
| `npm run calibrate:tokens` | Re-runs the token counter calibration. Run it only when you change the counter. |

`package.json` also has a few per-stage aliases that run the same typecheck, build and test steps. You do not need them for normal work.

## What the gate checks

`npm run verify` runs `scripts/run-gate.mjs verify`. It does these steps in order:

1. Type-checks the source and the tests.
2. Builds the project and copies the grammars.
3. Runs the full test suite.
4. Runs `doctor` in strict compile mode, which checks the Node version, the SQLite module and the schemas.
5. Runs the CLI against the sample files: `context admit`, the output commands, `window inspect` and `window maintain`, `session checkpoint` and `session restore`, `benchmark run`, and `ctx read` with the MCP server.

Each smoke run is checked for its exit status and for the shape of its JSON output. The gate stops at the first failing step.

`npm run verify:pack` checks the package that would be published, even though it is not published to npm yet. It does these things:

- packs the project and checks that the tarball has no test fixtures and no native `.node` files,
- checks that the WASM grammar files and the sample assets are present,
- installs the tarball into an empty folder with production dependencies only,
- scans the built code for imports of the token-count reference libraries or the `tree-sitter-wasm` package, which must not ship,
- runs the installed CLI for help, version, `doctor`, `describe`, `contracts list` (which must list 14 contracts), `contracts validate`, `context admit`, the output and window commands, the session commands, `benchmark run`, `ctx read` and the MCP server.

The gate is not a substitute for reading the code. It checks that the commands work on the sample inputs.

## Pre-commit hooks

The hooks are defined in `.pre-commit-config.yaml`. They run in three stages.

On commit, the hooks check file hygiene: trailing whitespace, a final newline, LF line endings, valid YAML and JSON, no merge-conflict markers, no file over 500 KB, and no private keys. They also check the commit message, scan text files for secrets with `scripts/check-secrets.mjs`, validate `CHANGELOG.md` when it changes, run the strict type-check, and run the contract conformance check when a contract, a fixture or the contract code changes.

On push, the full gate runs.

To set them up, install the pre-commit tool and then the repository hooks. The first command uses `uv`, a Python tool installer, but any way of putting `pre-commit` on the path works:

```bash
uv tool install pre-commit
```

Then, from the repository root:

```bash
npm run hooks:install
```

The hooks run automatically after that. To run them by hand against the whole repository, use `npm run hooks:run`.

## Commit messages

Commit messages follow the Conventional Commits format: a type, an optional scope in parentheses, a colon, and a short summary. The allowed types are `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore` and `revert`. For example:

```text
docs: rewrite the reference pages in English
```

The commit-message hook rejects a message whose type is not on that list.

## Changing the docs

These docs follow a few rules. Keep them when you edit a page.

- **Commands**: every command in a page is one that you have run. Start each command with `node dist/cli/bin.js` when it runs the CLI, and run it from the repository root. Put a command on one line. If a command is expected to fail, say so and give the exit code.
- **Images**: each image has a sentence before it that makes a claim, the image itself, and a paragraph after it that says what to look at and what it means for the reader. Never put two images in a row. Refer to images with a relative path, such as `../assets/aether-layers-budget.jpg`, in Markdown syntax.
- **Links**: links between pages are relative `.md` links. Links to files outside `docs/` point to the GitHub repository.
- **Page shape**: each page has one top-level heading, one sentence of purpose under it, the content, and a short Next section with one to three links. Do not use horizontal rules between sections.
- **Mermaid**: quote flowchart labels that contain punctuation. Do not quote labels in sequence or state diagrams, because the quotes are drawn.
- **Internal codes**: keep internal round codes out of every page except the roadmap.

## Preview the docs

The docs are built with MkDocs and the Material theme. To preview them locally, run this from the repository root:

```bash
uvx --with mkdocs-material mkdocs serve
```

Open the address that MkDocs prints. The preview rebuilds when you save a file.

`mkdocs.yml` uses a Python-specific tag that the YAML hook does not accept, so the hook skips that file. The docs build checks it in strict mode. To run the same check locally:

```bash
uvx --with mkdocs-material mkdocs build --strict
```

## Next

- [Architecture](../concepts/architecture.md) describes the folder rules you must respect.
- [Security](../reference/security.md) lists the controls that the tests and hooks protect.
- [Roadmap](roadmap.md) shows what is shipped and what is next.
