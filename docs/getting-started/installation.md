# Installation

This page shows how to get Aether running from a clone of the repository and how to check that the build works.

Aether is not published to npm. You install it by cloning the repository, installing its locked dependencies, and building it.

## Requirements

- Node.js 24.0.0 or newer. Check with `node -v`.
- npm, which comes with Node.js. Check with `npm -v`.
- Git.

Aether uses the SQLite module built into Node.js, with its FTS5 full-text index. There are no native addons to compile and no daemon to start. The continuous integration runs on Ubuntu and Windows with Node.js 24. macOS is not tested, so do not assume it works there.

## Clone and build

Run these commands from the directory where you want the repository:

```bash
git clone https://github.com/Tiao553/aether.git
cd aether
npm ci
npm run build
```

`npm ci` installs the exact versions in `package-lock.json`. `npm run build` compiles the source into `dist/` and copies the six tree-sitter grammars (WebAssembly files) into `dist/grammars/`.

All commands in this documentation start with `node dist/cli/bin.js` and run from the repository root. This works without installing anything globally.

## Check the setup

Run the health check:

```bash
node dist/cli/bin.js doctor --json --strict-compile
```

It prints one JSON report. Reformatted, with the list of contract ids left out, it looks like this on Windows:

```json
{
  "schema": "aether.DoctorReport/v1",
  "status": "ok",
  "cli_version": "0.5.0",
  "node_version": "v24.19.0",
  "node_min": "24.0.0",
  "node_version_supported": true,
  "platform": "win32",
  "arch": "x64",
  "determinism": "D3",
  "sqlite": { "driver": "node:sqlite", "version": "3.53.3", "fts5": true },
  "contracts": { "loaded": 14, "draft_2020_12_verified": true, "strict_compiled": true }
}
```

Check three things: `node_version_supported` is `true`, `sqlite.fts5` is `true` (output search needs it), and `contracts.loaded` is 14. `--strict-compile` compiles every contract schema, which confirms that the build is complete.

If the command exits with a code other than 0, look up the code in [exit codes](../reference/exit-codes.md).

## Optional: link the command

If you want to type `aether` instead of `node dist/cli/bin.js`, link the package from the repository root:

```bash
npm link
```

After that, `aether` runs the same commands. The examples in these docs keep the `node dist/cli/bin.js` form so they work without the link.

## Passing input from stdin

Some commands accept a request on stdin with a `-` argument. The way to pipe a file depends on your shell.

In Bash:

```bash
cat assets/benchmarks/r1/request-valid.json | node dist/cli/bin.js context admit - --providers-dir assets/benchmarks/contracts/valid --db .aether/stdin.db --json
```

In Windows PowerShell 5.1 or PowerShell 7, use `Get-Content -Raw` so the whole file is sent as one string:

```powershell
Get-Content -Raw assets/benchmarks/r1/request-valid.json | node dist/cli/bin.js context admit - --providers-dir assets/benchmarks/contracts/valid --db .aether/stdin.db --json
```

## Troubleshooting

| Symptom | Cause and fix |
| :--- | :--- |
| `node -v` shows a version below 24.0.0 | Aether requires Node.js 24.0.0 or newer. Install a current LTS release and open a new terminal. |
| `npm ci` fails on an old npm | Aether requires npm 11 or newer. Update npm and try again. |
| `context admit` exits with code 2 and asks for `--providers-dir` | There is no implicit provider directory. Pass `--providers-dir` (or `--candidates`) explicitly. The message is in Portuguese. |
| `context admit` exits with code 3 and `missing_required_ref` | The provider directory does not contain the files the request requires. Point `--providers-dir` at the `valid` directory of the sample contracts, as in the examples. |

## Next

- [Run your first admission](first-admission.md)
- [Read the CLI reference](../reference/cli.md)
- [Read the exit codes](../reference/exit-codes.md)
