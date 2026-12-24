# MCP server

This guide shows how to run Aether's read-only MCP server, which exposes code reads and output restores to an MCP client.

The [Model Context Protocol](https://modelcontextprotocol.io) (MCP) lets a client call tools on a server over JSON-RPC 2.0. Aether's server speaks over stdin and stdout, runs as a child process of the client, and has no network access. It is read-only by design: it can read code and restore stored outputs, but it cannot write to the repository or to the store.

The server exposes two tools and nothing else:

| Tool | Purpose |
|------|---------|
| `ctx_read` | Reads a slice of code by its `ctx://` URI. The same behavior as [`ctx read`](reading-code.md). |
| `output_restore` | Restores a stored output by its `artifact://` URI, or searches stored outputs with FTS5. The same behavior as `output restore`. |

## Start the server

The server requires `--read-only`, `--workspace` and `--project`. Without `--read-only`, it exits immediately with code 2. The scope and the repository root are fixed when the server starts, and a client cannot change them.

```bash
node dist/cli/bin.js mcp serve --read-only --workspace ws-01 --project proj-a --root tests/fixtures/ctx-repo
```

The server waits for messages on stdin and writes responses to stdout. It exits cleanly when stdin reaches end of file.

## Configure a client

Most MCP clients take a JSON configuration with a `mcpServers` section. The example below is generic. Replace each placeholder with an absolute path on your machine. The command is `node`, and the arguments run the built CLI:

```json
{
  "mcpServers": {
    "aether": {
      "command": "node",
      "args": [
        "<absolute-path-to-aether>/dist/cli/bin.js",
        "mcp",
        "serve",
        "--read-only",
        "--workspace",
        "ws-01",
        "--project",
        "proj-a",
        "--root",
        "<absolute-path-to-your-repository>",
        "--db",
        "<absolute-path-to-your-repository>/.aether/aether.db",
        "--blob-dir",
        "<absolute-path-to-your-repository>/.aether/blobs"
      ]
    }
  }
}
```

Pass `--db` and `--blob-dir` explicitly, so that `output_restore` reads the same store that `output offload` wrote. Their defaults are `.aether/aether.db` and `.aether/blobs` in the current directory of the server process, and a client may start the process in a different directory.

This guide has not tested any particular MCP client. The configuration above follows the common shape of the `mcpServers` section. Check your client's documentation for where that file goes.

## The ctx_read tool

`ctx_read` takes one required argument and three optional ones:

| Argument | Required | Type and limits | Meaning |
|----------|----------|-----------------|---------|
| `uri` | yes | string, at least 7 characters | A `ctx://<path>`, `ctx://<path>#<symbol>` or `ctx://<path>#L<start>-L<end>` URI. |
| `expected_git_rev` | no | string | A commit SHA or `source_revision` you expect. A mismatch returns a blocked result. |
| `max_tokens` | no | integer, 16 to the server cap | The most estimated tokens to return. The server cap defaults to 4096. |
| `timeout_ms` | no | integer, 1 to the server cap | The extraction timeout in milliseconds. The server cap defaults to 2000. |

The tool's input schema lists no other arguments. The result has the same fields as `ctx read`, which are described in [Reading code](reading-code.md).

## The output_restore tool

`output_restore` takes either an `artifact_uri` or a `query`, not both:

| Argument | Required | Type and limits | Meaning |
|----------|----------|-----------------|---------|
| `artifact_uri` | one of this or `query` | string, at least 1 character | An `artifact://sha256/<64 hex characters>` URI. Restores the output and verifies its SHA-256 hash. |
| `query` | one of this or `artifact_uri` | string, at least 1 character | An FTS5 search, limited to the workspace and project the server started with. |
| `session_id` | no | string, at least 1 character | Limits a search to one session. |
| `limit` | no | integer, 1 to 50 | The most matches a search returns. |

The tool's input schema lists no other arguments.

## Check the protocol by hand

You can check the server without a client by sending it the messages from a file. Create the `.aether` directory if it does not exist, then create `.aether/mcp.jsonl` with these four lines:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"ctx_read","arguments":{"uri":"ctx://src/app.ts#OrderService"}}}
```

Pipe the file to the server:

```bash
node dist/cli/bin.js mcp serve --read-only --workspace ws-01 --project proj-a --root tests/fixtures/ctx-repo < .aether/mcp.jsonl
```

The server replies to the three requests, one JSON line each. It does not reply to the notification, because a notification has no `id`. The first reply, exactly as recorded:

```json
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"aether-mcp-readonly","version":"0.5.0"}}}
```

The reply to `tools/list` describes the two tools with their input schemas. The reply to `tools/call` wraps the `ctx read` result in a `content` array. The text of that item is the JSON result, so a client has to parse it once more.

The `initialize` request offers a protocol version. The server answers with a version it supports: `2025-06-18`, `2025-03-26` or `2024-11-05`. The first one is the default.

## Limits

- Each message is one line of JSON, and a line may be at most 1 MiB.
- The `limit` argument of `output_restore` accepts at most 50.
- `ctx_read` is capped by the server's `--max-tokens` and `--timeout-ms` values, which default to 4096 and 2000.
- The server does not open a network connection.
- The server exits when stdin reaches end of file. It does not run as a daemon.
- The server cannot write. Both tools are annotated as read-only and non-destructive.

## Next

- [Reading code](reading-code.md): what the `ctx_read` result means.
- [Tool output](tool-output.md): how the stored outputs that `output_restore` reads are created.
- [CLI reference](../reference/cli.md): every `mcp serve` flag.
