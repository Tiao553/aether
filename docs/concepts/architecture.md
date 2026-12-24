# Architecture

A rule that reads the clock or the disk cannot promise the same answer twice. So Aether pushes both to the edge, and decides in the middle.

![One run of context admit. At the edge: read the request, load the session, collect the items. In the centre: decide. Back at the edge: save once](../assets/scene-edge-and-centre.svg)

Follow the numbers. Everything is read before step 4, and there is a single write after it. That is why a refusal leaves the session as it was: until step 5, nothing has been written.

## The folders

Dependencies point towards the centre, never out.

| Folder | Holds | May import |
| :--- | :--- | :--- |
| `src/domain/` | The rules: layers, budget, revisions, window states | Only hashing from Node.js |
| `src/application/` | The use cases: admit, checkpoint, restore, read | Domain, ports, contracts |
| `src/ports/` | The interfaces between centre and edge | Types from the domain |
| `src/contracts/` | JSON schema validation, exit codes | Domain, ports, the schema files |
| `src/adapters/` | SQLite, blobs, parser, Git, MCP | Anything except the CLI |
| `src/cli/` | Commands and output | Anything |

Use cases that need the time accept it as an input, so a test can fix the clock.

!!! note "What the tests enforce"
    One test reads every file in `src/` and fails if it imports a sibling CLI: Aether uses the JSON of Themis, Metis and Logos, never their code. For adapters and `node:sqlite`, a test covers two files in `src/application/`. The rest of the table is kept by review.

## Change a part, keep the rules

The centre never names SQLite or tree-sitter. It asks a port, and an adapter answers. You can see it with one log and two filters:

```bash
aether output filter assets/benchmarks/outputs/pytest-fail.log --snip
aether output filter assets/benchmarks/outputs/pytest-fail.log --rtk
```

Both answer the same interface. The first returns 356 tokens, the second 320, and nothing else in Aether has to know which one ran.

| The centre asks | Port | Who answers today |
| :--- | :--- | :--- |
| What is in this session? Save this decision | `sqlite-store` | SQLite, built into Node.js |
| Which items exist for this task? | `context-provider` | JSON files in the providers folder |
| How many tokens is this? | `token-counter` | [A built-in estimate](token-counter.md) |
| Shorten this log | `output-filter` | Snip or RTK |
| Keep these bytes | `blob-store` | Files named by SHA-256 |
| Give me this function | `code-provider` | tree-sitter, Git and ripgrep |
| Record what happened | `telemetry-sink` | An NDJSON file |
| Build the final messages | `context-materializer` | A simulation, used only by the benchmark |

The picture below puts the same parts on one map. The centre is orange, the ports sit on the cyan ring, and the green boxes outside are the adapters.

![Map of the modules: domain in the centre, then application, ports, and adapters outside](../assets/aether-architecture-hexagonal.jpg)

## What is on your disk

Everything is in one folder, `.aether/`, where you run the command. Delete it and Aether forgets every session.

```text
.aether/
├── aether.db                      sessions, items, checkpoints, log search
└── blobs/
    ├── objects/f0/f0c170dd….blob  one stored log, named by its content
    └── tmp/                       files still being written
```

- **One admission is one transaction.** It is saved whole or not at all.
- **A blob's name is the SHA-256 of its content.** Storing the same log twice takes the space of one, and a changed byte is noticed on restore.
- **A blob is written in `tmp/`, then renamed.** A crash never leaves half a file under a valid name.

**Next:** [how tokens are counted](token-counter.md), or [the decisions behind this](../project/decisions.md).
