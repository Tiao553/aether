# Admission

This page explains what `context admit` does with a request, the order of its checks, and why each possible result has its own exit code.

Admission is the step where Aether decides which context items enter a session. You give it a `ContextRequest` as a JSON file, plus the folder of provider files it may read. Aether checks the request, reads the providers, compares them with what the session already holds, checks the budget, writes the result to SQLite, and prints a `ContextProjection`. The projection lists the items that were admitted and the ones that were left out, with reasons. It does not contain the assembled prompt, and Aether never sends anything to a model.

Two terms are used below:

- **CAS (compare-and-swap)**: a write succeeds only if the session is still at the revision you read. If another write happened in between, the write is refused.
- **Provider**: a folder of JSON files that describes what can be admitted, such as a handoff, a contribution or an ontology projection.

## The pipeline

Admission is a seven-step pipeline, and four of its steps can stop the command early with a different exit code.

![Admission flow for aether context admit with --json](../assets/aether-admit-flow.jpg)

The picture runs left to right in seven steps. The request is checked against its schema, the session lock is taken, the providers are read, the items are composed into the layers, the result is committed to SQLite, and the projection is printed. Four of the steps have a red or yellow exit below them: exit 2 for a bad request, exit 5 for a missing provider, exit 3 for an L0 that does not fit, and exits 4 and 6 for the commit. The caption at the bottom says no database file is created for some of these exits. The safe reading is narrower: exit 2 and exit 3 stop before anything is written, so no database is created by a command that stops there.

The steps in order:

1. Read the request. It must be valid JSON that matches `aether.ContextRequest/v1`, and the file must not be a UNC network path or larger than 10 MiB.
2. Validate the request with the strict JSON Schema validator.
3. Take the session lock, which queues calls for the same session inside one process.
4. Discover the providers. Required references that cannot be found stop the command.
5. Compose the layers. Each item is reconciled with the session, the L0 rule and the budget are applied, and the prefix digest is computed.
6. Commit in one transaction. The commit fails if the revision has moved.
7. Print the projection.

## Sequence

The diagram shows the same pipeline as a sequence of calls between the parts of the program. It is read from top to bottom.

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Harness or user
  participant CLI as context admit command
  participant Val as Ajv2020 validator
  participant Mutex as SessionMutex FIFO
  participant Disc as discover
  participant Comp as compose
  participant DB as SQLite WAL store

  Caller->>CLI: request file or -, --providers-dir, --db, --json
  CLI->>CLI: reject UNC paths, resolve database path
  CLI->>Val: validate ContextRequest
  alt Invalid request, UNC path or no provider directory
    Val-->>Caller: stderr JSON, exit 2, no database written
  end
  CLI->>Mutex: run exclusive for session_id
  Mutex->>DB: read session and window state
  Mutex->>Disc: discover artifacts for scope and required refs
  alt Required provider unavailable
    Disc-->>Caller: stderr JSON, exit 5
  end
  Disc->>Comp: valid artifacts, including revoked ones
  Comp->>Comp: reconcile, apply L3 budget, compute prefix digest
  alt L0 does not fit, conflict, or required ref missing
    Comp-->>Caller: stdout projection with status blocked, exit 3
  end
  Comp->>DB: commit: BEGIN IMMEDIATE, update rows, check revision
  alt expected_revision differs
    DB-->>Caller: rollback, stdout projection with status conflict, exit 4
  else I/O error or scope mismatch
    DB-->>Caller: rollback, stderr JSON, exit 6
  else Commit succeeded
    DB-->>Caller: stdout projection with status ok, exit 0
  end
```

## Exit codes

Every command exits with one of six codes. The codes tell a script what kind of result it got, and the output goes to stdout or stderr depending on the kind. The full table is in [Exit codes](../reference/exit-codes.md). The decision tree below shows how admission reaches each code.

```mermaid
flowchart TD
  START["context admit file or stdin, providers dir"] --> PARSE{"Not UNC, at most 10 MiB, valid JSON, providers dir given?"}
  PARSE -- "No" --> E2["Exit 2: stderr JSON, no database written"]
  PARSE -- "Yes" --> AJV{"Strict schema valid and available_b above 0?"}
  AJV -- "No" --> E2
  AJV -- "Yes" --> PROV{"Required providers readable?"}
  PROV -- "No" --> E5["Exit 5: stderr JSON, no database written"]
  PROV -- "Yes" --> BUDGET{"L0 fits, no conflict, all required refs admitted?"}
  BUDGET -- "No" --> E3["Exit 3: stdout blocked, no write"]
  BUDGET -- "Yes" --> CAS{"expected_revision equals session revision?"}
  CAS -- "No" --> E4["Exit 4: stdout conflict, no write"]
  CAS -- "Yes" --> IO{"Commit succeeded?"}
  IO -- "No" --> E6["Exit 6: stderr JSON, rollback"]
  IO -- "Yes" --> E0["Exit 0: stdout ok, revision goes up by one"]
```

Exit 5 is part of the contract, so a harness can handle it. The bundled file-based providers do not raise it from the command line today. A missing providers folder, for example, gives exit 3 with reason `missing_required_ref` when the request names required references. Plan for exit 5 without relying on it for now.

Exit 2 also covers a missing `--providers-dir`. Aether does not fall back to any default folder for providers.

## Reconciliation

When a provider offers an item that the session already holds, Aether reconciles the two. Each item gets exactly one of seven actions.

| Action | When it applies | Effect |
| :--- | :--- | :--- |
| `admit` | The item is new to the session. | Added to its layer. |
| `deduplicate` | The same reference at the same revision is already held. | Not added twice. |
| `reconcile_newer_revision` | A newer valid revision of a held item arrives. | The held item is replaced by the newer revision. |
| `reject_obsolete` | An older revision arrives after a newer one. | Rejected. Nothing is overwritten. |
| `invalidate_revoked` | The provider marks the item as revoked. | The item is removed from the session, and so is every item that depends on it, followed transitively. If that reaches L0 or a required reference, the command is blocked with exit 3. |
| `block_or_reconcile_conflict` | Two revisions cannot be ordered, or the same revision arrives with different content. | The held item is kept and the new one is listed in `omissions` with reason `revision_conflict`. If the item is in L0 or is a required reference, the command is blocked with exit 3. |
| `renew_prefix_material_change` | The content of L0 or L1 changed in a way that alters the stable prefix. | The prefix is renewed and the projection reports `cache_prefix_intact` as false. |

Revisions are compared in a fixed order. Integers are compared as integers, versions such as `v2` are compared by number, SemVer and ISO-8601 UTC timestamps are compared by value, and anything that cannot be ordered is treated as a conflict. The comparison never depends on the locale, so the same inputs give the same result on every machine.

## Compare-and-swap and the session lock

Each session has a revision number. A request carries `expected_revision`, the revision you read last. Admission succeeds only if the session is still at that revision. The sample runs in the [first admission tutorial](../getting-started/first-admission.md) show the effect. When the same request is run again with the same expected revision, the session has already moved on, so the command exits 4. The `restore_uri` in the omission names the revision the session is at now:

```json
{"status":"conflict","revision":1,"budget":{"available_b":191808,"used_tokens":0,"lacuna_free_tokens":191808,"cache_prefix_intact":true},"admitted_items":[],"omissions":[{"ref":"session:rev:0","reason":"cas_revision_conflict","restore_uri":"session:rev:1"}]}
```

Nothing is written on exit 4. The conflict protects you from silently replacing the work of another run.

Two layers of protection cover concurrent use:

- Inside one process, calls for the same session are queued first-in, first-out by `SessionMutex`.
- Across processes, the database does the work. The commit runs in `BEGIN IMMEDIATE`, a revision is unique per session, and `expected_revision` must match. A second writer that read the old revision is rolled back and gets exit 4.

## Untrusted data and scope

Every session has a scope made of a workspace, a project and a role. A session can be read only by a caller whose scope matches it exactly. A request for a session that does not exist, and a request for a session that belongs to another scope, both return exit 6 with the same message. A caller therefore cannot find out which sessions exist in other projects.

Items fall into two trust levels:

- **Trusted** items are Themis handoffs read from your providers directory. They are the only items placed in L0.
- **Untrusted** items are everything else: Metis contributions and Logos projections, which go to L1 or L2 as data, and everything passed with `--candidates`. These are always marked `untrusted_data: true`. An untrusted item that asks for L0 is not admitted there; it is listed in `omissions` with reason `untrusted_l0_forbidden`, and the rest of the request still succeeds. Here is a second turn from the sample files, where one candidate goes into L3 and another asks to be promoted to L0:

```json
{"status":"ok","revision":2,"window_state":"FLOW_NORMAL","admitted_items":[...,{"item_id":"cand-l3-01","layer":"L3","ref":"turn:r1-02","tokens":27,"mode":"full"}],"omissions":[{"ref":"cand:promote-l0","reason":"untrusted_l0_forbidden","restore_uri":"external-tool:cand:promote-l0@rev-1"}]}
```

The three items from the first turn (the L0 handoff and two L1 items) are shortened to `...` here. The candidate in L3 and the refused promotion are shown in full.

The command still exits 0, because a refused item is a normal result. The projection says what was refused and why.

## Next

- [Layers and budget](layers-and-budget.md) defines the layers that this pipeline fills.
- [Adaptive window](adaptive-window.md) explains what the window does across turns.
- [Security](../reference/security.md) lists every control and its limits.
