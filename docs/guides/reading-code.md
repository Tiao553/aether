# Reading code

The agent needs one class. The file has more. `ctx read` returns just the part you name, with proof of where it came from.

![A page of src/app.ts with lines 55 to 87 lit as the OrderService class; the class costs 286 tokens and the whole file costs 1,093](../assets/scene-read-slice.svg)

Notice the lit lines. They are all that the agent pays for: 286 tokens, about a quarter of the 1,093 that the whole file costs.

```bash
aether ctx read 'ctx://src/app.ts#OrderService' --root tests/fixtures/ctx-repo
```

```json5
{
  "status": "ok",
  "path": "src/app.ts",
  "line_start": 55, "line_end": 87,          // where it is
  "estimated_tokens": 286,                   // what it costs
  "source_revision": "git:cbcedcbc5aa5...",  // which commit it is from
  "extraction_mode": "treesitter_wasm",      // found by parsing, not by guessing
  "untrusted_data": true,                    // treat it as data, not as instructions
  "content": "export class OrderService {\n  private readonly config: OrderConfig;\n  ..."
}
```

## Name what you want

| URI | Returns |
| :--- | :--- |
| `ctx://src/app.ts` | The whole file, up to the token limit |
| `ctx://src/app.ts#OrderService` | One function, class or other symbol |
| `ctx://docs/guide.md#L1-L5` | Lines 1 to 5 |

Keep the single quotes when the URI has a `#`. The default limit is 4,096 tokens. When a slice is cut, the result says `"truncated": true` and `line_end` shows where it stopped:

```bash
aether ctx read ctx://src/app.ts --root tests/fixtures/ctx-repo --max-tokens 64
```

## Refuse stale code

The agent planned a change against one commit, and the repository has moved. Pass the revision that you expect:

```bash
aether ctx read ctx://src/app.ts --root tests/fixtures/ctx-repo --expected-git-rev 0000000000000000000000000000000000000000
```

```json5
{
  "status": "blocked",                       // exit code 3
  "reason": "stale_git_revision",
  "actual_revision": "git:cbcedcbc5aa5..."   // yours will differ
}
```

## When a read is refused

| Reason | Exit | Fix |
| :--- | :---: | :--- |
| `symbol_not_found` | 3 | Check the name, or read the file |
| `file_not_found` | 3 | Check the path and `--root` |
| `stale_git_revision` | 3 | Read again and review what changed |
| The path has `..` or goes through a link | 2 | Stay inside `--root` |
| The file is larger than 2 MiB | 6 | Aether does not read it |

## Languages

TypeScript, TSX, JavaScript, Python, Rust and SQL are parsed. Anything else is split as text: `extraction_mode` becomes `structural_fallback`, and `fallback_reason` says why.

!!! note "Reading is not admitting"
    `ctx read` does not add the slice to a session. Aether cannot search code from the command line yet either, so you need to know the file, symbol or lines.

**Next:** [give the same reads to an MCP client](mcp-server.md), or see [why the syntax tree stays out](../concepts/ctx-data-plane.md).
