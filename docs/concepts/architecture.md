# Architecture

A rule that reads the clock or the disk cannot give the same answer twice. So Aether keeps its rules where neither exists.

![Four rings: domain, application, ports and adapters](../assets/aether-architecture-hexagonal.jpg)

Read from the centre outwards. The orange core holds the rules as plain functions. The outer grey ring holds everything that can change or fail: SQLite, files, the parser, the terminal. Dependencies point inward only, so you can test every rule with plain inputs.

| Ring | Folder | May import |
| :--- | :--- | :--- |
| Domain: layers, budget, window states | `src/domain/` | Nothing external, only hashing from Node.js |
| Application: admit, checkpoint, restore, read | `src/application/` | Domain, ports, contracts |
| Ports: interfaces | `src/ports/` | Types only |
| Adapters: SQLite, blobs, parser, MCP | `src/adapters/` | Anything |
| CLI | `src/cli/` | All of the above, loaded on demand |

A test fails if the domain or the application imports an adapter or `node:sqlite`. Another check keeps sibling CLIs out: Aether reads the JSON of Themis, Metis and Logos, never their code.

## Where a session lives

```mermaid
flowchart LR
  A["aether command"] --> B[("aether.db")]
  A --> C["blobs folder"]
  B --> B1["sessions, context_items"]
  B --> B2["projections, window_states"]
  B --> B3["checkpoints, telemetry_events_seen"]
  B --> B4["artifacts, with full-text search"]
  B4 -.->|"SHA-256 address"| C
```

Both are in `.aether/`, in the folder where you run the command.

- **SQLite** is the one built into Node.js, so there is nothing native to compile. Each admission is one transaction.
- **Blobs** are named by the SHA-256 of their content. The same log stored twice takes the space of one, and a changed byte is noticed on restore. A file is written aside and then renamed, so a crash never leaves half of it.

## The token counter

Aether counts tokens itself, offline, so that the same request always costs the same. It leans towards over-counting, because the opposite mistake overflows the window. Measured on 36 samples from 18 domains:

| Model family | Average bias | Worst under-count |
| :--- | ---: | ---: |
| Claude | +15.71% | -9.29% |
| GPT-4o | +11.62% | -7.55% |
| GPT-4, GPT-3.5 | +11.64% | -12.39% |
| Gemini | +16.87% | -3.3% |

These compare against OpenAI's public tokenizers, also for Claude and Gemini, so read those two rows as approximations. [ADR-003](https://github.com/Tiao553/aether/blob/master/design/ADR-003-deterministic-token-counter.md) has the full method, in Portuguese.

**Next:** [the decisions behind this](../project/decisions.md).
