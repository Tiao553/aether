# Contracts

Every JSON document that enters or leaves Aether has a schema. Name it in the `schema` field, and Aether checks it before anything else.

```mermaid
flowchart LR
  T["Themis"] -->|"TaskHandoff, TaskAuthorization"| A(("Aether"))
  M["Metis"] -->|"Contribution"| A
  L["Logos"] -->|"OntologyProjection"| A
  H["Harness"] -->|"ContextRequest, HookEnvelope"| A
  A -->|"ContextProjection, CtxReadResult"| H
  A -->|"MetricEvent, benchmark report"| O["Telemetry"]
```

## Check a file

```bash
aether contracts validate tests/fixtures/contracts/valid/r05.envelope.v1.valid.json --schema r05.Envelope/v1
```

A valid file gives exit 0 and `"valid": true`. An invalid one gives exit 2, and `details` points at the problem:

```bash
aether contracts validate tests/fixtures/contracts/invalid/r05.envelope.v1.missing-scope.invalid.json --schema r05.Envelope/v1
```

```json5
{
  "code": "INVALID_SCHEMA_OR_ARGS",
  "exit_code": 2,
  "details": [ { "keyword": "required", "message": "must have required property 'scope'" } ]
}
```

## What Aether reads

| Contract | From | Carries |
| :--- | :--- | :--- |
| `aether.ContextRequest/v1` | Harness | Session, scope, model, required items, expected revision |
| `aether.HookEnvelope/v1` | Harness | One hook event, with scope and time |
| `themis.TaskHandoff/v3` | Themis | Objective, acceptance criteria, write scope. Goes to L0 |
| `themis.TaskAuthorization/v3` | Themis | Permission, status and expiry. Checked on every restore |
| `metis.Contribution/v1` | Metis | Shared knowledge, treated as untrusted data |
| `logos.OntologyProjection/v1` | Logos | A bounded view of an ontology |

## What Aether writes

| Contract | For | Carries |
| :--- | :--- | :--- |
| `aether.ContextProjection/v1` | Harness | What got in, what was left out and why |
| `aether.CtxReadResult/v1` | Harness | A code slice, its origin and freshness |
| `aether.MetricEvent/v1` | Telemetry | Tokens, cache counters and latency for one event |
| `aether.ComparativeBenchmarkReport/v1` | Telemetry | Benchmark strategies, each figure with its origin |
| `aether.MaterializedContext/v1` | Harness | A prompt layout, used by the benchmark |
| `aether.ArtifactAdmissionPlan/v1` | Harness | How to take in a large file |
| `aether.ChunkDescriptor/v1` | Planner | One piece of a file, with exact position |
| `aether.HostIntegrationManifest/v1` | `host uninstall` | What `host install` changed, and the file as it was before |

`r05.Envelope/v1` is shared by all Olimpo tools: a common wrapper with producer, scope and outcome. That makes 15. `aether contracts list` prints them with their files.

## Rules they share

- **Unknown fields are rejected**, so a typo never passes silently. The exceptions are free-form slots: `payload` in the hook envelope, and `data`, `details` and `diagnostics` in `r05.Envelope/v1`.
- **`UNKNOWN` is a value.** It means that Aether could not measure something. It is never written as zero.
- **Dialect:** JSON Schema 2020-12, validated in strict mode. The files are in [`contracts/`](https://github.com/Tiao553/aether/tree/master/contracts).
