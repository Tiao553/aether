# Admission

Half a context is worse than none. `context admit` either saves one complete decision or changes nothing, and the exit code says why.

![The seven steps of context admit, with an exit below four of them](../assets/aether-admit-flow.jpg)

Follow the top row for the happy path. Each branch pointing down is a way to stop. Notice where they sit: every check runs before the write in step 6, so a refusal leaves the session as it was.

| It stops because | Exit | You get |
| :--- | :---: | :--- |
| The request is invalid, or no providers folder was given | 2 | An error on stderr |
| A provider does not answer (the bundled ones never cause this today) | 5 | An error on stderr |
| L0 does not fit, or a required item is missing or in conflict | 3 | A report on stdout |
| Someone else moved the session first | 4 | A report on stdout |
| The write itself failed, and was rolled back | 6 | An error on stderr |

Exits 3 and 4 are decisions, so they come with a full report. A missing providers folder counts as a missing item: exit 3, `missing_required_ref`.

## An item you already have arrives again

Turns repeat things. Aether compares each incoming item with the session and picks one of seven actions.

![Seven rows, each showing a held item, an incoming item and the result, for the actions admit, deduplicate, reconcile newer revision, reject obsolete, invalidate revoked, block or reconcile conflict, and renew prefix material change](../assets/scene-seven-verdicts.svg)

Read each row as held item, incoming item, then result. Notice that a repeat is not added twice, and that a revoked item is removed.

| The incoming item is | Action | Effect |
| :--- | :--- | :--- |
| New | `admit` | Added to its layer |
| Identical | `deduplicate` | Not added twice |
| A newer revision | `reconcile_newer_revision` | Replaces the old one |
| An older revision | `reject_obsolete` | Left out |
| Revoked | `invalidate_revoked` | Removed, with everything that depends on it |
| Impossible to order, or same revision with other content | `block_or_reconcile_conflict` | The held item stays, the new one is left out |
| A change to L0 or L1 | `renew_prefix_material_change` | Accepted, and `cache_prefix_intact` becomes `false` |

If a revocation or a conflict touches L0 or a required item, the whole command stops with exit 3. Revisions are compared as numbers, versions, dates or SemVer, never by locale.

## Two writers, one session

```mermaid
sequenceDiagram
  participant A as Writer A
  participant S as Session at revision 1
  participant B as Writer B
  A->>S: read revision 1
  B->>S: read revision 1
  A->>S: write, expecting 1
  S-->>A: exit 0, now revision 2
  B->>S: write, expecting 1
  S-->>B: exit 4, nothing written
```

This is **compare-and-swap**. It works across processes, because the check and the write share one SQLite transaction. Inside one process, calls for the same session also wait in line.

## Who is trusted

| Source | Trusted | Can reach L0 |
| :--- | :---: | :---: |
| Themis handoffs in the providers folder | Yes | Yes |
| Metis notes, Logos ontologies | No, used as data | No |
| Anything passed with `--candidates` | No | No |

A session also belongs to one workspace, project and role. Asking for someone else's session and asking for one that does not exist give the same exit 6, so nobody can probe for names.

**Next:** [what happens over many turns](adaptive-window.md).
