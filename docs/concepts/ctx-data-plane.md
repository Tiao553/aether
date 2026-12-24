# Code reading

To find one function, you have to parse the whole file. The agent should pay for the function, not for the parsing.

![Data plane on the left, bounded context on the right, and a red line between them](../assets/aether-ctx-wasm-mcp.jpg)

The red line is the whole design. On its left, Aether parses the file, finds the symbol and asks Git which revision this is. Only the finished slice crosses to the right, through `ctx read` or the MCP server. The syntax tree is freed and never returned. The search block exists in the code, but no command exposes it yet.

## What happens in one read

```mermaid
sequenceDiagram
  participant C as CLI or MCP client
  participant G as Path checks
  participant P as Parser
  participant V as Git
  C->>G: ctx URI
  G->>G: refuse .., links, UNC paths, over 2 MiB
  par At the same time
    G->>P: find the symbol, cut the slice
  and
    G->>V: which revision is this?
  end
  V-->>C: other revision than expected: exit 3
  P-->>C: slice with its lines, digest and revision
```

Checking the path comes first, so a bad address never opens a file.

## When the code moves

A read can go stale in one step.

![Commit line: the agent plans at commit A, the repository moves to commit B, and a read that expects A is blocked with exit 3 and stale_git_revision](../assets/scene-stale-code.svg)

The agent plans a change at one commit, and the repository then moves to a newer one. Pass `--expected-git-rev` and the read is blocked with exit 3 and `stale_git_revision`. Without the flag, the same read succeeds and reports the new commit.

## When there is no parser

| Situation | `extraction_mode` |
| :--- | :--- |
| TypeScript, TSX, JavaScript, Python, Rust, SQL | `treesitter_wasm` |
| Any other file, a missing grammar, or a timeout | `structural_fallback`, with a `fallback_reason` |
| You asked for lines | `line_range` |

The parser is [tree-sitter](https://tree-sitter.github.io/tree-sitter/) compiled to WebAssembly. That is why installing Aether on Windows needs no C++ compiler.

## Every slice has a birth certificate

| `source_revision` | Meaning |
| :--- | :--- |
| `git:<sha>` | Exactly this commit |
| `git:<sha>+dirty:<hash>` | This commit plus uncommitted changes |
| `fs:<hash>` | Not in a Git repository |

Code is also input: a comment can hold an instruction aimed at the agent. So every slice says `"untrusted_data": true`, and your harness should treat it as data.

**Next:** [use it](../guides/reading-code.md), or see [how the code is organized](architecture.md).
