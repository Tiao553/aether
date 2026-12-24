# Contracts

This page lists the 14 JSON Schema contracts that define the data crossing Aether's boundaries, groups them by direction, and shows how to validate a file against one.

A contract is a JSON Schema file in `contracts/` that describes one kind of payload: what fields it has, which are required, and what values they may take. Aether reads some payloads from other tools, such as a task handoff from Themis, and writes others for a harness or a telemetry sink to read. Each contract can be checked on its own, without running any other command.

The sources of truth are the files in `contracts/`, the `contracts/external/` folder for the payloads owned by the other Olimpo tools, and the list in [`manifest.yaml`](https://github.com/Tiao553/aether/blob/master/manifest.yaml). The list of decisions behind the contracts is in [ADR-001](https://github.com/Tiao553/aether/blob/master/design/ADR-001-r05-envelope-and-exit-codes.md), which is written in Portuguese.

## Rules every contract follows

- **Dialect**: JSON Schema draft 2020-12, declared in each file with `$schema`.
- **No extra fields**: objects set `additionalProperties: false`, so a misspelled field is rejected instead of being ignored. The exceptions are the free-form slots: `payload` in the hook envelope, and `data`, `details` and `diagnostics` in the `r05.Envelope/v1` outcome.
- **Strict validation**: Aether validates with Ajv in its 2020-12 mode, with the `date-time` and `uri` formats enabled.
- **Version in the payload**: every payload has a `schema` field that names the contract and its version, such as `aether.ContextRequest/v1`. The validator checks this field before anything else. An unknown or missing name is rejected with exit 2.
- **Additive changes only**: a new field or a new payload gets a new file and a new name. Released contracts are not edited in place, so a file that validated before still validates.

## Inputs: payloads Aether reads

These payloads come from a harness or from another Olimpo tool. Aether checks them before using them.

| Contract | File | Producer to consumer | What it carries |
| :--- | :--- | :--- | :--- |
| `aether.ContextRequest/v1` | `contracts/aether.context-request.v1.schema.json` | harness to Aether | A request to admit context into a session: the session, the scope, the model profile, the required references and the expected revision. |
| `aether.HookEnvelope/v1` | `contracts/aether.hook-envelope.v1.schema.json` | harness to Aether | One logical event from a harness hook, in a common envelope with its scope and timestamp. |
| `themis.TaskHandoff/v3` | `contracts/external/themis.task-handoff.v3.schema.json` | Themis to Aether | A task handoff: objective, acceptance criteria and write scope. It is protected and may be placed in L0. |
| `themis.TaskAuthorization/v3` | `contracts/external/themis.task-authorization.v3.schema.json` | Themis to Aether | An authorization with its status and expiry. Aether checks it again on every restore. |
| `metis.Contribution/v1` | `contracts/external/metis.contribution.v1.schema.json` | Metis to Aether | Shared knowledge with its origin and validity. Aether treats its content as untrusted data. |
| `logos.OntologyProjection/v1` | `contracts/external/logos.ontology-projection.v1.schema.json` | Logos to Aether | A bounded semantic projection that separates an approved contract from the observed state. |

## Outputs: payloads Aether writes

These payloads are printed by a command or written to a file for another tool to read.

| Contract | File | Producer to consumer | What it carries |
| :--- | :--- | :--- | :--- |
| `aether.ContextProjection/v1` | `contracts/aether.context-projection.v1.schema.json` | Aether to harness | What was admitted into each layer, the budget, and every omission with its reason. |
| `aether.ArtifactAdmissionPlan/v1` | `contracts/aether.artifact-admission-plan.v1.schema.json` | Aether to harness | The plan for a large artifact: `FULL`, `SELECTIVE`, `SEQUENTIAL` or `BLOCKED`, with coverage and batches. |
| `aether.ChunkDescriptor/v1` | `contracts/aether.chunk-descriptor.v1.schema.json` | Aether to planner | One chunk of a file, with the exact bytes, lines and revision it came from. |
| `aether.CtxReadResult/v1` | `contracts/aether.ctx-read-result.v1.schema.json` | Aether to harness | The result of `ctx read`: the slice, its provenance and its freshness. |
| `aether.MaterializedContext/v1` | `contracts/aether.materialized-context.v1.schema.json` | Aether to harness | The payload after materialization, with the internal prefix checked separately from the materialized prefix. Its provider-cache fields are fixed to `UNKNOWN`. |
| `aether.MetricEvent/v1` | `contracts/aether.metric-event.v1.schema.json` | Aether to telemetry | An append-only cost event: active tokens, lacuna tokens, cache counters and latency. Unmeasured values are `UNKNOWN`. |
| `aether.ComparativeBenchmarkReport/v1` | `contracts/aether.comparative-benchmark-report.v1.schema.json` | Aether to telemetry | The comparison of benchmark strategies. Each metric carries its origin label. Its provider-cache fields are fixed to `UNKNOWN`. |

## Shared

| Contract | File | Producer to consumer | What it carries |
| :--- | :--- | :--- | :--- |
| `r05.Envelope/v1` | `contracts/r05.envelope.v1.schema.json` | any to Olimpo | The common envelope proposed for the Olimpo ecosystem: schema, CLI version, request ID, producer, scope, outcome and timestamp. The ID is the name used in the manifest. |

The `UNKNOWN` value is a literal. Where a contract says a field is `UNKNOWN`, Aether has no measurement for it and says so rather than writing zero. This is the case for provider cache counters, which Aether cannot observe. See [Adaptive window](../concepts/adaptive-window.md#prefix-stability-and-the-three-cache-levels).

## Validating a file

Use `contracts validate` with the file and the schema ID. The schema flag takes the `schema` value the payload should carry:

```bash
node dist/cli/bin.js contracts validate tests/fixtures/contracts/valid/r05.envelope.v1.valid.json --schema r05.Envelope/v1 --json
```

A valid file exits 0 and prints a report with no errors:

```json
{"valid":true,"schema_id":"r05.Envelope/v1","file":"tests/fixtures/contracts/valid/r05.envelope.v1.valid.json","errors":[]}
```

A file that is missing a required field exits 2. Nothing is printed to stdout, and the error goes to stderr:

```bash
node dist/cli/bin.js contracts validate tests/fixtures/contracts/invalid/r05.envelope.v1.missing-scope.invalid.json --schema r05.Envelope/v1 --json
```

```json
{"code":"INVALID_SCHEMA_OR_ARGS","exit_code":2,"message":"...","details":[{"instancePath":"","keyword":"required","message":"must have required property 'scope'"}]}
```

The `message` field is replaced by `...` in this example. The `details` list is the part to read: it names the keyword that failed, the path inside the payload, and the message in English. The command exits 2 whenever the payload does not match its schema, and the exit code table is in [Exit codes](exit-codes.md).

To see every registered contract and the flow it belongs to, run `contracts list`. The command prints the same 14 rows as the tables above.

## Next

- [Security](security.md) explains how the contracts, the path checks and the redaction work together.
- [Exit codes](exit-codes.md) lists what each exit code means for a validation failure.
- [Architecture](../concepts/architecture.md) shows where the schemas are loaded in the layers.
