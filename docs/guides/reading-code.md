# Reading code

This guide shows how to read a file, a symbol or a range of lines from a repository with `ctx read`, in a bounded and repeatable way.

Reading a whole source file into a prompt costs many tokens, and most of it is not relevant to the question. `ctx read` returns only the slice you name. The same URI at the same revision of the code returns the same slice.

A `ctx://` URI names the slice. It has three forms:

| URI | Returns |
|-----|---------|
| `ctx://src/app.ts` | The whole file, within the token limit. |
| `ctx://src/app.ts#OrderService` | The definition of one symbol. |
| `ctx://docs/guide.md#L1-L5` | The lines 1 to 5. |

Paths cannot contain `..`. A URI with `..` fails with exit 2.

## Read a symbol

The sample repository for this guide is `tests/fixtures/ctx-repo`. Pass it with `--root`:

```bash
node dist/cli/bin.js ctx read 'ctx://src/app.ts#OrderService' --root tests/fixtures/ctx-repo --json
```

The result, shortened:

```json
{"schema":"aether.CtxReadResult/v1","status":"ok","uri":"ctx://src/app.ts#OrderService","path":"src/app.ts","symbol":"OrderService","language":"typescript","extraction_mode":"treesitter_wasm","fallback_reason":null,"source_revision":"git:cbcedcbc5aa519a555145a2125d2171828108ce3","git_dirty":false,"content_digest":"sha256:0d6a3fd10242859af797ed182cb843936fa0ad1c292a61b1e67a8d03e4fc20f4","line_start":55,"line_end":87,"estimated_tokens":286,"truncated":false,"untrusted_data":true,"ast_excluded_from_context":true,"content":"export class OrderService {\n  private readonly config: OrderConfig;\n  ..."}
```

Put the URI in single quotes so that the shell passes it through unchanged. The examples below do the same where a URI contains `#`.

The fields that matter:

- `content` is the code slice. Put only this in the prompt.
- `line_start` and `line_end` tell you where the slice is in the file.
- `estimated_tokens` is the size of the slice by the built-in counter.
- `extraction_mode` says how the slice was found. `treesitter_wasm` means the syntax tree was used. `line_range` means you asked for lines.
- `untrusted_data` is `true` for every result. The text came from the repository, so your harness should treat it as data, not as instructions.
- `ast_excluded_from_context` is `true`. The syntax tree is used internally to find the slice. It is never returned.

## Read a line range

```bash
node dist/cli/bin.js ctx read 'ctx://docs/guide.md#L1-L5' --root tests/fixtures/ctx-repo --json
```

The result, shortened:

```json
{"schema":"aether.CtxReadResult/v1","status":"ok","uri":"ctx://docs/guide.md#L1-L5","path":"docs/guide.md","symbol":null,"language":"markdown","extraction_mode":"line_range","line_start":1,"line_end":5,"estimated_tokens":29,"truncated":false,"content":"# Aether CTX Fixture Guide\n\nThis markdown document validates zero-WASM structural fallback in `ctx_treesitter`.\n\n## Architecture"}
```

Markdown has no grammar in this set, so the line range is returned as written. Use a range when you already know where the code is, for example from a search result or an error message.

## Limit the size

Pass `--max-tokens` to cap the slice. The default is 4096, and the range is 16 to 200000. Here the whole file is asked for, with a cap of 64 tokens:

```bash
node dist/cli/bin.js ctx read ctx://src/app.ts --root tests/fixtures/ctx-repo --max-tokens 64 --json
```

The result, shortened:

```json
{"schema":"aether.CtxReadResult/v1","status":"ok","uri":"ctx://src/app.ts","path":"src/app.ts","extraction_mode":"treesitter_wasm","line_start":1,"line_end":8,"estimated_tokens":58,"truncated":true,"content":"..."}
```

The `content` field holds the first 8 lines of the file, including an `OrderConfig` interface. It is shortened here.

`truncated: true` means the slice stops before the end of the file. The `line_end` field shows where it stopped. Ask for a narrower symbol or line range to get the rest.

Two other limits apply. The file itself cannot be larger than 2 MiB. The extraction stops after `--timeout-ms`, which defaults to 2000 and can be set between 1 and 60000.

## Languages and the fallback

The syntax tree is used for six languages: TypeScript, TSX, JavaScript, Python, Rust and SQL. The grammars are WebAssembly modules, loaded only when they are needed.

For any other file, or when a grammar is missing or the timeout is reached, `ctx read` uses a structural text fallback instead of a syntax tree. The `fallback_reason` field explains why the fallback was used. In the results above it is `null`. For `ctx://config/settings.json` it is `non_ast_language`, and `extraction_mode` is `structural_fallback`.

## Freshness with --expected-git-rev

Each result includes a `source_revision`. In a Git repository it has the form `git:<commit SHA>`, and with uncommitted changes `git:<commit SHA>+dirty:<hash>`. Outside Git it is `fs:<hash>`.

If you read code from a revision you have already reviewed, pass that revision with `--expected-git-rev`. If the repository has moved on, the read is blocked:

```bash
node dist/cli/bin.js ctx read ctx://src/app.ts --root tests/fixtures/ctx-repo --expected-git-rev 0000000000000000000000000000000000000000 --json
```

This exits with code 3, and the result names both revisions:

```json
{"status":"blocked","reason":"stale_git_revision","uri":"ctx://src/app.ts","expected_revision":"0000000000000000000000000000000000000000","actual_revision":"git:cbcedcbc5aa519a555145a2125d2171828108ce3"}
```

The `actual_revision` value comes from your repository, so it will differ from the sample. Read the revision from your own result, then decide whether the change matters before you continue.

## Blocked reads

A blocked read is a decision, not a crash. The result has `"status":"blocked"` and a `reason`:

| Reason | Exit | Example |
|--------|------|---------|
| `symbol_not_found` | 3 | `ctx://src/app.ts#Nope` names a symbol that is not in the file. |
| `file_not_found` | 3 | `ctx://src/missing.ts` names a file that does not exist under `--root`. |
| `stale_git_revision` | 3 | The `--expected-git-rev` value does not match the file's revision. |
| (invalid URI) | 2 | `ctx://../../../package.json` contains `..`. |

Exit codes are listed in [Exit codes](../reference/exit-codes.md).

## What this does not do yet

`ctx read` returns a slice. It does not admit the slice into a session, so the slice does not appear in a window's budget. Your harness decides whether to use it in a prompt.

The repository has a lexical search component for code, built on ripgrep or Node. No command or MCP tool exposes it yet, so you cannot search the code through Aether. Name the file or the symbol you need and read it directly.

## Next

- [MCP server](mcp-server.md): the same read, available to an MCP client.
- [CLI reference](../reference/cli.md): every `ctx read` flag.
- [Concepts: the CTX data plane](../concepts/ctx-data-plane.md): why the syntax tree stays out of the prompt.
