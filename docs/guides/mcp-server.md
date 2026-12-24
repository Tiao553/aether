# MCP server

Let an MCP client read code and stored outputs through Aether, and nothing else. The story session `sess-r1-01` runs in `ws-01` and `proj-a`, so those are the scope values below.

```mermaid
flowchart LR
  A["MCP client"] <-->|"stdin and stdout"| B["aether mcp serve --read-only"]
  B -->|"ctx_read"| C["Code under --root"]
  B -->|"output_restore"| D["Outputs stored in this workspace and project"]
```

The client starts the server as a child process. There is no network and no write access. The root and the scope are fixed at startup, and the client cannot change them.

## Connect a client

Most clients read an `mcpServers` section. Replace `/path/to/your/repo` with an absolute path:

=== "macOS and Linux"

    ```json
    {
      "mcpServers": {
        "aether": {
          "command": "aether",
          "args": [
            "mcp", "serve", "--read-only",
            "--workspace", "ws-01", "--project", "proj-a",
            "--root", "/path/to/your/repo",
            "--db", "/path/to/your/repo/.aether/aether.db",
            "--blob-dir", "/path/to/your/repo/.aether/blobs"
          ]
        }
      }
    }
    ```

=== "Windows"

    ```json
    {
      "mcpServers": {
        "aether": {
          "command": "cmd",
          "args": [
            "/c", "aether", "mcp", "serve", "--read-only",
            "--workspace", "ws-01", "--project", "proj-a",
            "--root", "C:/path/to/your/repo",
            "--db", "C:/path/to/your/repo/.aether/aether.db",
            "--blob-dir", "C:/path/to/your/repo/.aether/blobs"
          ]
        }
      }
    }
    ```

    On Windows, `aether` is a script, and a client that starts programs without a shell cannot run it directly. `cmd /c` solves that.

Set `--db` and `--blob-dir` to the store your sessions use. A client may start the server in another folder, where the defaults would point to an empty store. We have not tested specific clients, so check yours for where this file goes.

## The two tools

| Tool | Argument | Limits |
| :--- | :--- | :--- |
| **`ctx_read`** | `uri` (required) | A [`ctx://` address](reading-code.md#name-what-you-want) |
| | `expected_git_rev` | Blocks the read if the code has moved |
| | `max_tokens` | 16 to 4,096 by default |
| | `timeout_ms` | 1 to 2,000 by default |
| **`output_restore`** | `artifact_uri` or `query` (one of them) | An address, or a text search |
| | `session_id` | Limits a search to one session |
| | `limit` | 1 to 50 matches |

`--max-tokens` and `--timeout-ms` at startup set the caps for `ctx_read`.

## Try it without a client

Save these four lines as `.aether/mcp.jsonl`:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{}}}
{"jsonrpc":"2.0","method":"notifications/initialized"}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"ctx_read","arguments":{"uri":"ctx://src/app.ts#OrderService"}}}
```

```bash
aether mcp serve --read-only --workspace ws-01 --project proj-a --root tests/fixtures/ctx-repo < .aether/mcp.jsonl
```

Three replies come back, one JSON line each. The notification gets none, because it has no `id`. The first reply starts like this:

```json
{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{"listChanged":false}},"serverInfo":{"name":"aether-mcp-readonly","version":"0.5.0"}}}
```

The server also speaks protocol versions `2025-03-26` and `2024-11-05`. It exits when stdin closes. A message line can have up to 1 MiB.

**Next:** [what the security model covers](../reference/security.md).
