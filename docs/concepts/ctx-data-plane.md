# Code reading (ctx data plane)

This page explains how `ctx read` returns a bounded, dated slice of a file or a symbol, why the syntax tree never enters the context window, and what the freshness check protects you from.

Reading code is the job of the `ctx` data plane. You give it a `ctx://` address, such as a whole file, one function or class by name, or a range of lines. It returns exactly that slice, with the lines and bytes it covers, a content digest and the Git revision it came from. The slice is a result, not an admission. `ctx read` does not put anything into a session. Your harness decides whether to admit the slice later.

Two terms are used below:

- **Tree-sitter**: a parser library that builds a syntax tree from source code. It knows where functions, classes and other named parts start and end.
- **WASM**: WebAssembly, a compiled format that runs inside Node without a native build step. Aether uses the WASM build of the parser, so Windows users do not need a C++ toolchain.

## Addresses

A `ctx://` address names a file and optionally a part of it:

| Form | Returns |
| :--- | :--- |
| `ctx://src/app.ts` | The whole file, up to the token limit. |
| `ctx://src/app.ts#OrderService` | The class or function called `OrderService`. |
| `ctx://docs/guide.md#L1-L5` | Lines 1 to 5 of the file. |

Paths are checked before anything is read. A path that climbs out of the root with `..` is refused with exit 2, and so are UNC paths and any path that goes through a symbolic link or junction. Files larger than 2 MiB are not read and give exit 6.

## Why the syntax tree stays out of context

The code-reading path keeps the syntax tree outside the window: only a bounded, dated slice crosses the line.

![Code reading data plane, with WASM tree-sitter, search fallback, Git freshness and read-only MCP](../assets/aether-ctx-wasm-mcp.jpg)

The picture is split by a red dashed line. Everything left of the line is the data plane, where Aether does the work: the `ctx://` resolver and the WASM syntax index, a search and fallback block, and the Git freshness and trust gate. Everything right of the line is the bounded context, which holds only a `ChunkDescriptor` and the two read-only interfaces, the `ctx read` command and the MCP server. The label on the red line reads AST indices strictly outside L0 to L3. In practice this means the parse tree is built, used to find the slice, and thrown away before anything is returned. The search block in the picture is not reachable from the command line or the MCP server yet, so the reading you can do today is by path, by symbol and by line range.

Only the slice crosses the line. The result says so in its fields: `untrusted_data` is `true`, because file content is data and not instructions, and `ast_excluded_from_context` is `true`, because the tree itself is never returned. Tree objects and symbol tables are built inside the adapter and released before the result is returned.

## Parsing and the fallback

Aether ships six grammars: TypeScript, TSX, JavaScript, Python, Rust and SQL. The grammars are copied into the build output, so an installed copy does not need them from elsewhere.

Parsing is not always possible, so the reader has a fallback. The fallback is a structural text splitter. It works on plain text and does not need a grammar. It is used when:

- the file type has no grammar, such as Markdown, JSON, YAML or log files,
- the grammar for the file is missing, or
- parsing takes longer than the timeout.

The result records which path was used in `extraction_mode` and `fallback_reason`, so you can see whether a slice came from the syntax tree or from text splitting. The default token limit is 4096 and the default timeout is 2000 ms. You can change both with `--max-tokens` and `--timeout-ms`. On the MCP server those flags set the cap, and a client can only ask for less.

## Freshness with Git

A slice is always tied to a revision. The `source_revision` field takes one of three forms:

- `git:<sha>` for a clean working tree,
- `git:<sha>+dirty:<hash>` when there are uncommitted changes, and
- `fs:<hash>` when the file is outside a Git repository.

You can ask for a specific revision with `--expected-git-rev`. If the current revision differs, the read is blocked with `stale_git_revision` and exit 3. That check stops a harness from reasoning over an old copy of a file it thinks is current.

```mermaid
sequenceDiagram
  autonumber
  participant Client as CLI or MCP client
  participant Guard as Path checks
  participant Git as Git freshness
  participant AST as tree-sitter WASM, loaded on demand
  participant Rec as Revision check

  Client->>Guard: ctx URI with optional expected revision
  Guard->>Guard: reject traversal, UNC paths, links, files over 2 MiB
  par Run concurrently
    Guard->>Git: git status --porcelain=v2 --branch
  and
    Guard->>AST: parse in memory, extract slice, free tree
  end
  Git->>Rec: current revision, git sha with dirty state
  alt Expected revision differs
    Rec-->>Client: blocked, stale_git_revision, exit 3
  else Fresh
    Rec-->>Client: slice with untrusted_data true, exit 0
  end
```

The sequence shows the two checks that run before a slice is returned: the path checks and the revision check. The Git query and the parse run at the same time, and the revision check waits for the Git result.

## Reading a slice

A symbol read from the fixture folder returns the source of the class, with its position and digest:

```bash
node dist/cli/bin.js ctx read 'ctx://src/app.ts#OrderService' --root tests/fixtures/ctx-repo --json
```

The result, shortened to the fields that matter here. The `content` value is replaced by a placeholder:

```json
{"status":"ok","uri":"ctx://src/app.ts#OrderService","path":"src/app.ts","symbol":"OrderService","language":"typescript","extraction_mode":"treesitter_wasm","fallback_reason":null,"source_revision":"git:cbcedcbc5aa519a555145a2125d2171828108ce3","git_dirty":false,"line_start":55,"line_end":87,"estimated_tokens":286,"truncated":false,"untrusted_data":true,"ast_excluded_from_context":true,"content":"export class OrderService { ... }"}
```

The `source_revision` is the commit your clone of Aether is on, because the fixture folder is part of this repository. Yours will differ from this example.

When a read cannot be completed, the result carries a `status` of `blocked` and a `reason`. These are the cases the sample files exercise:

| Command | Reason | Exit code |
| :--- | :--- | :---: |
| `ctx://src/app.ts#Nope` | `symbol_not_found` | 3 |
| `ctx://src/missing.ts` | `file_not_found` | 3 |
| `ctx://src/app.ts` with an expected revision that does not match | `stale_git_revision` | 3 |
| `ctx://../../../package.json` | Refused: the path contains `..`. | 2 |

Exit 2 means the request was malformed. Exit 3 means the request was valid and the file or symbol could not be returned as asked.

## Search

Aether includes a lexical search over files, using ripgrep when it is installed and a Node implementation when it is not. The search sits behind the code-provider port. At the moment no command and no MCP tool exposes it, and `ctx read` does not use it. Ripgrep is not a prerequisite for anything you can run today.

## Next

- [Reading code guide](../guides/reading-code.md) lists every `ctx read` option with examples.
- [MCP server guide](../guides/mcp-server.md) shows the two read-only tools and how a client connects.
- [Architecture](architecture.md) shows where the code provider sits in the layers.
