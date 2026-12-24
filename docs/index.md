# Aether

**Decide what enters your coding agent's context window, and get the same answer every time.**

Aether is a local CLI. It sorts context into four layers, saves each session in SQLite, and tells you what got in, what stayed out and why. It never calls a model and never sends a prompt.

## One session, five moments

A plain script that glues text together carries on with everything in one block. Nothing is refused.

![Left: a script that glues all items into one undivided block. Right: Aether, with L0, L1 and L3 shelves, two items refused with a reason or exit code, and the log shortened to 356 tokens with its original stored aside](assets/scene-glue-vs-aether.svg)

The left panel is an illustration of a generic script, so it has no measured numbers. Look at the right panel: each accepted item lands on a shelf, and the refused ones leave with a reason.

These docs follow one session of a coding agent. Every number comes from the sample files, and you can replay each step. Here is that session, in five moments:

![One session in five moments: admit the task, refuse a late writer, refuse an L0 promotion, shorten a log from 7,454 to 356 tokens, block a resume after the authorization is revoked](assets/story-one-session.svg)

Two of the five commands are refused. In moment 3, only one item is.

<div class="grid cards" markdown>

-   :material-play-circle:{ .lg .middle } **Moments 1 to 3**

    ---

    Admit a task, watch a late writer fail, and see an injection attempt left out.

    [Your first session](getting-started/first-admission.md)

-   :material-text-box-remove:{ .lg .middle } **Moment 4**

    ---

    Turn a 7,454-token test log into 356 tokens, and get the original back.

    [Tool output](guides/tool-output.md)

-   :material-pause-circle:{ .lg .middle } **Moment 5**

    ---

    Pause the session, then try to resume after access is revoked.

    [Pause and resume](guides/sessions.md)

-   :material-download:{ .lg .middle } **Not installed yet?**

    ---

    Clone, build and link the `aether` command.

    [Installation](getting-started/installation.md)

</div>

## The four layers

Everything in the story depends on one idea: not all context deserves the same protection.

![Four stacked context layers feeding one deterministic core](assets/aether-hero.jpg)

The lock on L0 is the promise: it is never cut. Protection drops as you go down.

| Layer | Holds | When space runs out |
| :--- | :--- | :--- |
| **L0** | The task itself | The command stops with exit 3 |
| **L1** | Stable knowledge | Kept in the same order, so the provider can reuse its cache |
| **L2** | Useful structured material | Left out before L1 |
| **L3** | Recent turns and tool output | First to go |

[See the budget behind it](concepts/layers-and-budget.md)

## Other things you can do

| Goal | Page |
| :--- | :--- |
| See how full the window is, or move to a smaller model | [Context window](guides/context-window.md) |
| Plug Aether into Claude Code, Codex, Copilot CLI or Antigravity | [Agent hosts](guides/agent-hosts.md) |
| Read one function instead of a whole file | [Reading code](guides/reading-code.md) |
| Give an MCP client read-only access | [MCP server](guides/mcp-server.md) |
| Look up a flag or an exit code | [CLI](reference/cli.md), [exit codes](reference/exit-codes.md) |

!!! note "What Aether is not"
    It is not an agent, it does not summarize with a model, and it does not build the final prompt. With [agent hosts](guides/agent-hosts.md), your agent calls it through hooks.
