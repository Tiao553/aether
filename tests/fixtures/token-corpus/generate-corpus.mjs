#!/usr/bin/env node
/**
 * Deterministic multi-domain token calibration corpus generator (R4.1 GAP-03).
 * Produces 36 samples across all 18 required domains (2 variants per domain)
 * with UTF-8 LF line endings, zero network calls, and zero secrets.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SAMPLES_DIR = join(__dirname, 'samples');
const MANIFEST_PATH = join(__dirname, 'manifest.json');

function sha256(text) {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

const DOMAIN_SAMPLES = [
  // 1. python
  {
    id: 'python-01-async-service',
    domain: 'python',
    description: 'Python async context manager, dataclasses, typing, and list comprehension',
    structured: false,
    content: `from __future__ import annotations
from dataclasses import dataclass, field
from typing import Iterable, Optional
import hashlib


@dataclass(frozen=True, slots=True)
class ContextItem:
    ref: str
    layer: str
    revision: int
    payload: str
    tags: tuple[str, ...] = field(default_factory=tuple)

    @property
    def digest(self) -> str:
        return "sha256:" + hashlib.sha256(self.payload.encode("utf-8")).hexdigest()


def reconcile_batch(existing: dict[str, ContextItem], incoming: Iterable[ContextItem]) -> list[ContextItem]:
    result: list[ContextItem] = []
    for candidate in incoming:
        prev = existing.get(candidate.ref)
        if prev is None or candidate.revision > prev.revision:
            result.append(candidate)
        elif candidate.revision == prev.revision and candidate.digest != prev.digest:
            raise ValueError(f"Revision conflict for {candidate.ref}@{candidate.revision}")
    return sorted(result, key=lambda item: (item.layer, item.ref, item.revision))


def compute_budget_headroom(input_limit: int, output_reserve: int, used: int, safety_ratio: float = 0.15) -> Optional[int]:
    available = max(0, input_limit - output_reserve)
    soft_ceiling = int(available * (1.0 - safety_ratio))
    return max(0, soft_ceiling - used) if available > 0 else None
`,
  },
  {
    id: 'python-02-data-pipeline',
    domain: 'python',
    description: 'Python ETL transform with exception handling, regex parsing, and generators',
    structured: false,
    content: `import re
from collections import Counter
from typing import Iterator

LOG_LINE_RE = re.compile(
    r"^(?P<ts>\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z)\\s+"
    r"(?P<level>INFO|WARN|ERROR)\\s+(?P<component>[a-z0-9_.-]+):\\s+(?P<msg>.+)$"
)


def parse_events(lines: Iterator[str]) -> tuple[list[dict[str, str]], Counter[str]]:
    parsed: list[dict[str, str]] = []
    counts: Counter[str] = Counter()
    for line_no, raw in enumerate(lines, start=1):
        match = LOG_LINE_RE.match(raw.strip())
        if not match:
            counts["unparsed"] += 1
            continue
        record = match.groupdict()
        record["line_no"] = str(line_no)
        counts[record["level"]] += 1
        parsed.append(record)
    return parsed, counts


def chunk_records(items: list[dict[str, str]], size: int = 25) -> list[list[dict[str, str]]]:
    if size <= 0:
        raise ValueError("size must be positive")
    return [items[i : i + size] for i in range(0, len(items), size)]
`,
  },

  // 2. typescript
  {
    id: 'typescript-01-domain-types',
    domain: 'typescript',
    description: 'TypeScript strict discriminated unions, generics, and readonly interfaces',
    structured: false,
    content: `export type Layer = 'L0' | 'L1' | 'L2' | 'L3';

export interface ScopeRef {
  readonly workspace_id: string;
  readonly project_id: string;
  readonly role: string;
}

export type ReconciliationOutcome =
  | { readonly kind: 'admitted'; readonly ref: string; readonly nextRevision: number }
  | { readonly kind: 'deduplicated'; readonly ref: string; readonly digest: string }
  | { readonly kind: 'rejected_obsolete'; readonly ref: string; readonly persistedRev: number; readonly incomingRev: number }
  | { readonly kind: 'blocked_conflict'; readonly ref: string; readonly reason: string };

export function compareCodeUnits(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

export function partitionByLayer<T extends { readonly layer: Layer }>(
  items: readonly T[],
): Readonly<Record<Layer, readonly T[]>> {
  const buckets: Record<Layer, T[]> = { L0: [], L1: [], L2: [], L3: [] };
  for (const item of items) {
    buckets[item.layer].push(item);
  }
  return buckets;
}
`,
  },
  {
    id: 'typescript-02-async-runner',
    domain: 'typescript',
    description: 'TypeScript ESM async mutex, AbortSignal handling, and canonical sorting',
    structured: false,
    content: `export class KeyedMutex {
  private readonly queues = new Map<string, Promise<void>>();

  async runExclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => gate, () => gate);
    this.queues.set(key, chained);
    await previous.catch(() => undefined);
    try {
      return await task();
    } finally {
      release();
      if (this.queues.get(key) === chained) {
        this.queues.delete(key);
      }
    }
  }
}

export function stableUniqueSorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
}
`,
  },

  // 3. rust
  {
    id: 'rust-01-aimd-controller',
    domain: 'rust',
    description: 'Rust struct, trait implementation, match guards, and checked arithmetic',
    structured: false,
    content: `#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WindowState {
    FlowNormal,
    MicroPressure,
    Compaction,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AimdController {
    pub cwnd_l3: usize,
    pub ssthresh_l3: usize,
    pub floor_l3: usize,
    pub stable_turns: usize,
}

impl AimdController {
    pub fn on_turn(&mut self, used: usize, soft_ceiling: usize, min_stable: usize) -> WindowState {
        if used > soft_ceiling {
            self.ssthresh_l3 = (self.cwnd_l3 / 2).max(self.floor_l3);
            self.cwnd_l3 = self.ssthresh_l3;
            self.stable_turns = 0;
            return WindowState::MicroPressure;
        }
        self.stable_turns = self.stable_turns.saturating_add(1);
        if self.stable_turns >= min_stable {
            let step = if self.cwnd_l3 < self.ssthresh_l3 { 256 } else { 64 };
            self.cwnd_l3 = self.cwnd_l3.saturating_add(step).min(soft_ceiling);
        }
        WindowState::FlowNormal
    }
}
`,
  },
  {
    id: 'rust-02-error-handling',
    domain: 'rust',
    description: 'Rust lifetime annotations, Result propagation, and iterator pipelines',
    structured: false,
    content: `use std::collections::BTreeMap;
use std::fmt;

#[derive(Debug, Clone)]
pub enum StoreError {
    RevisionConflict { expected: u64, actual: u64 },
    NotFound(String),
}

impl fmt::Display for StoreError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::RevisionConflict { expected, actual } => {
                write!(f, "CAS mismatch: expected {expected}, got {actual}")
            }
            Self::NotFound(id) => write!(f, "missing item: {id}"),
        }
    }
}

pub fn total_tokens_by_layer<'a>(
    entries: impl Iterator<Item = (&'a str, usize)>,
) -> BTreeMap<&'a str, usize> {
    let mut totals = BTreeMap::new();
    for (layer, tokens) in entries {
        *totals.entry(layer).or_insert(0) += tokens;
    }
    totals
}
`,
  },

  // 4. sql
  {
    id: 'sql-01-strict-ddl',
    domain: 'sql',
    description: 'SQLite STRICT schema DDL with CHECK constraints and unique indexes',
    structured: false,
    content: `CREATE TABLE IF NOT EXISTS window_states (
  session_id TEXT PRIMARY KEY,
  revision INTEGER NOT NULL CHECK (revision >= 0),
  available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0),
  cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
  ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
  window_state TEXT NOT NULL CHECK (window_state IN ('FLOW_NORMAL', 'MICRO_PRESSURE', 'COMPACTION')),
  stable_turns_under_exit INTEGER NOT NULL DEFAULT 0 CHECK (stable_turns_under_exit >= 0),
  prefix_digest TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;

CREATE UNIQUE INDEX IF NOT EXISTS ux_context_items_session_ref
  ON context_items (session_id, ref);

ALTER TABLE context_items
  ADD COLUMN depends_on_json TEXT NOT NULL DEFAULT '[]';
`,
  },
  {
    id: 'sql-02-analytics-cte',
    domain: 'sql',
    description: 'SQL CTE with window functions, aggregations, and conditional CASE',
    structured: false,
    content: `WITH session_layer_totals AS (
  SELECT
    ci.session_id,
    ci.layer,
    COUNT(*) AS item_count,
    SUM(ci.estimated_tokens) AS layer_tokens,
    MAX(ci.admitted_revision) AS max_rev
  FROM context_items ci
  WHERE ci.admitted_revision <= :target_revision
  GROUP BY ci.session_id, ci.layer
),
ranked_sessions AS (
  SELECT
    session_id,
    layer,
    layer_tokens,
    SUM(layer_tokens) OVER (PARTITION BY session_id) AS total_tokens,
    ROW_NUMBER() OVER (PARTITION BY session_id ORDER BY layer_tokens DESC, layer ASC) AS rank_pos
  FROM session_layer_totals
)
SELECT
  session_id,
  layer,
  layer_tokens,
  total_tokens,
  ROUND(100.0 * layer_tokens / NULLIF(total_tokens, 0), 2) AS share_pct,
  CASE WHEN total_tokens > :soft_ceiling THEN 'PRESSURE' ELSE 'NORMAL' END AS status
FROM ranked_sessions
WHERE rank_pos <= 4
ORDER BY total_tokens DESC, session_id ASC, rank_pos ASC;
`,
  },

  // 5. portuguese
  {
    id: 'portuguese-01-arquitetura',
    domain: 'portuguese',
    description: 'Technical Portuguese prose with UTF-8 diacritics about determinism and context',
    structured: false,
    content: `A engenharia de contexto determinística no ecossistema Olimpo prioriza previsibilidade, rastreabilidade e segurança operacional. Em vez de depender de chamadas remotas para contar tokens ou decidir a admissão de itens, o plano de controle local executa uma reconciliação explícita baseada em revisões, digests SHA-256 e dependências declaradas entre artefatos.

Quando uma contribuição do Themis, Metis ou Logos é revogada durante uma sessão quente, a invalidação transacional em SQLite remove o item persistido e todos os seus dependentes transitivos na mesma operação atômica. Dessa forma, a projeção devolvida ao agente nunca diverge do estado gravado em disco, evitando o aparecimento de informações obsoletas após checkpoints ou restaurações.

Além disso, a separação entre estabilidade interna de prefixo, estabilidade materializada e efetividade real de cache do provedor impede conclusões enganosas: métricas que não podem ser observadas localmente permanecem explicitamente marcadas como UNKNOWN.
`,
  },
  {
    id: 'portuguese-02-calibracao',
    domain: 'portuguese',
    description: 'Portuguese specification text with diacritics, numbers, and bullet formatting',
    structured: false,
    content: `Protocolo de calibração empírica do contador léxico (R4.1):
- Avaliação reproduzível sobre dezoito domínios distintos, incluindo código-fonte, documentação técnica, logs distribuídos, dados estruturados e sequências multilíngues com acentuação (ç, ã, õ, é, ê, á, à, ô, ú).
- Comparação estatística offline contra o200k_base e cl100k_base sem incluir tabelas BPE no pacote de produção, preservando o início a frio inferior a 500 milissegundos no Windows 11.
- Registro honesto da origem das medições: estimativa léxica, referência BPE offline e contagem observada em API remota (UNKNOWN).
- Verificação da margem de segurança para impedir estouro silencioso dos requisitos selados (L0), mantendo a reserva de lacuna e o teto suave proporcionais à janela do modelo.
`,
  },

  // 6. english
  {
    id: 'english-01-control-plane',
    domain: 'english',
    description: 'Technical English specification prose on AIMD congestion control and caching',
    structured: false,
    content: `Deterministic context engineering treats the active model window as a strictly bounded resource rather than an append-only transcript. Sealed instructions and invariant requirements occupy the immutable prefix, while transient execution outputs, diffs, and external tool logs compete inside an elastic region governed by additive-increase, multiplicative-decrease congestion control.

When pressure exceeds the soft ceiling, the controller reduces the elastic window threshold, folds low-value artifacts into content-addressed blob handles, and persists the reduced state across turns to prevent oscillation. Preserving byte-for-byte prefix equality inside the control plane guarantees internal stability, though materialized payload stability ultimately depends on host-level prompt assembly, tool schema ordering, and model routing.
`,
  },
  {
    id: 'english-02-verification',
    domain: 'english',
    description: 'English operational review notes describing verification gates and tradeoffs',
    structured: false,
    content: `During calibration, overestimation margins act as a conservative safety buffer against silent context overflow. Conversely, severe underestimation on dense structured payloads, non-Latin scripts, or punctuation-heavy logs can push a prompt past the provider limit before pressure handling triggers. Tracking mean error, MAE, percentage error, P95, P99, worst-case underestimation, and worst-case overestimation separately across model families and content types ensures that tuning decisions rely on reproducible evidence rather than intuition.
`,
  },

  // 7. markdown
  {
    id: 'markdown-01-adr-table',
    domain: 'markdown',
    description: 'Markdown ADR excerpt with headings, table, callout, and fenced code',
    structured: false,
    content: `# ADR-003: Deterministic Token Counter

> [!NOTE]
> Calibration metrics compare \`CalibratedLexicalTokenCounter\` against offline BPE references.

| Model Family | Multiplier | Reference Encoding | Status |
| :--- | :---: | :--- | :--- |
| \`claude-*\` | \`1.12\` | \`o200k_base\` / \`cl100k_base\` | Measured |
| \`gpt-4o\` | \`1.05\` | \`o200k_base\` | Measured |
| \`gpt-4\` | \`1.08\` | \`cl100k_base\` | Measured |
| \`gemini-*\` | \`1.10\` | \`o200k_base\` / \`cl100k_base\` | Measured |

## Reproduction

\`\`\`powershell
node scripts/calibrate-token-counter.mjs
\`\`\`

- Zero runtime network dependencies.
- Provider API observed token counts remain \`"UNKNOWN"\`.
`,
  },
  {
    id: 'markdown-02-runbook',
    domain: 'markdown',
    description: 'Markdown operational checklist with inline links and nested bullets',
    structured: false,
    content: `## Release Checklist

1. **Contracts & Schemas**
   - Keep all 9 frozen R0 \`v1\` schemas untouched.
   - Validate additive Draft 2020-12 schemas with \`additionalProperties: false\`.
2. **Packaging Verification**
   - Run [verify-pack.mjs](file:///scripts/verify-pack.mjs) on Linux and Windows.
   - Confirm \`assets/benchmarks/\` is included and \`tests/fixtures/\` is excluded.
3. **Performance Budget**
   - Median tokenization latency for 100 KB input: \`< 1.0 ms\`.
   - CLI cold start budget on Windows 11: \`< 500 ms\`.
`,
  },

  // 8. json (dense + formatted)
  {
    id: 'json-01-dense',
    domain: 'json',
    description: 'Minified dense JSON projection payload with hashes and nested arrays',
    structured: false,
    content: '{"schema":"aether.ContextProjection/v1","session_id":"sess-2026-12-23-001","revision":14,"model_profile":{"id":"claude-sonnet-4","input_limit":200000,"output_reserve":16384,"lacuna_ratio":0.15},"budget":{"available_b":183616,"soft_ceiling":156073,"used_tokens":42190,"cwnd_l3":15000,"ssthresh_l3":24000},"prefix":{"prefix_digest":"sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08","cache_prefix_intact":true},"admitted_items":[{"item_id":"itm-01","ref":"handoff:TASK-001","layer":"L0","source_revision":"v2","estimated_tokens":312,"depends_on_refs":[]},{"item_id":"itm-02","ref":"spec:REQ-4103","layer":"L1","source_revision":"v1","estimated_tokens":845,"depends_on_refs":["handoff:TASK-001"]},{"item_id":"itm-03","ref":"tool:pytest-04","layer":"L3","source_revision":"rev-4","estimated_tokens":2190,"depends_on_refs":["spec:REQ-4103"]}],"omissions":[{"ref":"tool:build-01","reason":"cwnd_l3_exceeded","restore_uri":"blob://sha256/0123456789abcdef"}]}',
  },
  {
    id: 'json-02-formatted',
    domain: 'json',
    description: 'Pretty-printed JSON configuration with deep nesting and booleans',
    structured: false,
    content: `{
  "schema": "aether.CalibrationConfig/v1",
  "version": "1.0.0",
  "deterministic": true,
  "provider_observed": "UNKNOWN",
  "encodings": [
    "o200k_base",
    "cl100k_base"
  ],
  "model_families": {
    "claude": {
      "sample_id": "claude-sonnet-4",
      "multiplier": 1.12,
      "preferred_reference": "o200k_base"
    },
    "openai_o200k": {
      "sample_id": "gpt-4o",
      "multiplier": 1.05,
      "preferred_reference": "o200k_base"
    },
    "openai_cl100k": {
      "sample_id": "gpt-4-turbo",
      "multiplier": 1.08,
      "preferred_reference": "cl100k_base"
    },
    "gemini": {
      "sample_id": "gemini-2.5-pro",
      "multiplier": 1.1,
      "preferred_reference": "o200k_base"
    },
    "default": {
      "sample_id": "custom-model-v1",
      "multiplier": 1.15,
      "preferred_reference": "o200k_base"
    }
  }
}
`,
  },

  // 9. yaml
  {
    id: 'yaml-01-workflow',
    domain: 'yaml',
    description: 'YAML CI workflow definition with matrix strategy and env vars',
    structured: false,
    content: `name: verify-aether
on:
  push:
    branches: [main]
  pull_request:
    branches: [main]

permissions:
  contents: read

jobs:
  verify:
    strategy:
      fail-fast: false
      matrix:
        os: [ubuntu-latest, windows-latest]
        node-version: ['24']
    runs-on: \${{ matrix.os }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: \${{ matrix.node-version }}
          cache: npm
      - run: npm ci
      - run: npm run typecheck
      - run: npm run build
      - run: npm test
      - run: node scripts/verify-pack.mjs
`,
  },
  {
    id: 'yaml-02-manifest',
    domain: 'yaml',
    description: 'YAML contract manifest with anchors, descriptions, and paths',
    structured: false,
    content: `defaults: &contract_meta
  draft: "2020-12"
  additional_properties: false
  frozen: true

contracts:
  - <<: *contract_meta
    id: aether.ContextRequest/v1
    path: contracts/aether.context-request.v1.schema.json
    description: >
      Deterministic context admission request carrying session scope,
      model profile, and candidate references.
  - <<: *contract_meta
    id: aether.ContextProjection/v1
    path: contracts/aether.context-projection.v1.schema.json
    description: >
      Projected context layers, prefix digest, omissions, and window budget.
  - id: aether.MaterializedContext/v1
    draft: "2020-12"
    additional_properties: false
    frozen: false
    path: contracts/aether.materialized-context.v1.schema.json
`,
  },

  // 10. xml
  {
    id: 'xml-01-config',
    domain: 'xml',
    description: 'XML configuration document with namespaces, attributes, and nested tags',
    structured: false,
    content: `<?xml version="1.0" encoding="UTF-8"?>
<aether:config xmlns:aether="https://olimpo.aether/ns/config/v1" version="4.1">
  <aether:runtime deterministic="true" offline="true" platform="windows-11">
    <aether:node minVersion="24.0.0" sqliteMode="STRICT"/>
    <aether:coldStartBudgetMs max="500" target="350"/>
  </aether:runtime>
  <aether:layers>
    <aether:layer id="L0" mutable="false" evictionAllowed="false" description="Sealed requirements"/>
    <aether:layer id="L1" mutable="append-only" evictionAllowed="false" description="Stable spec"/>
    <aether:layer id="L2" mutable="true" evictionAllowed="false" description="Working state"/>
    <aether:layer id="L3" mutable="true" evictionAllowed="true" controlPolicy="TCP_AIMD"/>
  </aether:layers>
  <aether:telemetry cacheRead="UNKNOWN" cacheWrite="UNKNOWN"/>
</aether:config>
`,
  },
  {
    id: 'xml-02-cdata-report',
    domain: 'xml',
    description: 'XML JUnit-style test report with CDATA failure snippet',
    structured: false,
    content: `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="aether-r41" tests="3" failures="1" time="1.482">
  <testsuite name="r41-gap01-reconciliation" tests="2" failures="0" time="0.757">
    <testcase classname="reconciliation" name="AT-4101 7 states deterministic" time="0.112"/>
    <testcase classname="reconciliation" name="AT-4102 v1 to v2 update" time="0.184"/>
  </testsuite>
  <testsuite name="r41-gap02-aimd" tests="1" failures="1" time="0.398">
    <testcase classname="aimd" name="AT-4109 enforce cwnd_l3" time="0.095">
      <failure message="Expected 15000 but received 40000" type="AssertionError"><![CDATA[
AssertionError: expected 40000 to be less than or equal to 15000
    at composeProjection (src/application/compose.ts:242:11)
      ]]></failure>
    </testcase>
  </testsuite>
</testsuites>
`,
  },

  // 11. git_diff
  {
    id: 'git-diff-01-code-patch',
    domain: 'git_diff',
    description: 'Unified git diff modifying TypeScript admission logic',
    structured: false,
    content: `diff --git a/src/application/compose.ts b/src/application/compose.ts
index 4f2a9c1..8b7d3e2 100644
--- a/src/application/compose.ts
+++ b/src/application/compose.ts
@@ -231,12 +231,20 @@ export function composeProjection(input: ComposeInput): ComposeResult {
   const fixedNonL3Tokens = l0Tokens + admittedL1Tokens + admittedL2Tokens;
-  const l3Budget = Math.max(0, limits.soft_ceiling - fixedNonL3Tokens);
+  const rawL3Headroom = Math.max(0, limits.soft_ceiling - fixedNonL3Tokens);
+  const effectiveL3Budget =
+    input.cwndL3 !== undefined
+      ? Math.min(Math.max(0, input.cwndL3), rawL3Headroom)
+      : rawL3Headroom;
${' '}
   let l3UsedTokens = 0;
   for (const candidate of l3Candidates) {
-    if (l3UsedTokens + candidate.estimated_tokens > l3Budget) {
+    if (l3UsedTokens + candidate.estimated_tokens > effectiveL3Budget) {
       omissions.push({
         ref: candidate.ref,
-        reason: 'soft_ceiling_exceeded',
+        reason: 'cwnd_l3_exceeded',
         restore_uri: candidate.restore_uri,
       });
       continue;
     }
     l3UsedTokens += candidate.estimated_tokens;
     admittedL3.push(candidate);
   }
`,
  },
  {
    id: 'git-diff-02-multi-file',
    domain: 'git_diff',
    description: 'Unified git diff across SQL migration and package.json',
    structured: false,
    content: `diff --git a/src/adapters/sqlite/schema.ts b/src/adapters/sqlite/schema.ts
index 1122334..5566778 100644
--- a/src/adapters/sqlite/schema.ts
+++ b/src/adapters/sqlite/schema.ts
@@ -18,6 +18,7 @@ CREATE TABLE IF NOT EXISTS window_states (
   session_id TEXT PRIMARY KEY,
   revision INTEGER NOT NULL CHECK (revision >= 0),
+  available_b INTEGER CHECK (available_b IS NULL OR available_b >= 0),
   cwnd_l3 INTEGER NOT NULL CHECK (cwnd_l3 >= 0),
   ssthresh_l3 INTEGER NOT NULL CHECK (ssthresh_l3 >= 0),
   window_state TEXT NOT NULL
diff --git a/package.json b/package.json
index aabbcce..ddeeff0 100644
--- a/package.json
+++ b/package.json
@@ -19,6 +19,7 @@
     "typecheck": "tsc --noEmit && tsc -p tsconfig.test.json --noEmit",
     "fixtures:generate": "node tests/fixtures/generate-fixtures.ts",
+    "calibrate:tokens": "node scripts/calibrate-token-counter.mjs",
     "test": "vitest run",
   },
`,
  },

  // 12. stack_trace
  {
    id: 'stack-trace-01-node-esm',
    domain: 'stack_trace',
    description: 'Node.js 24 ESM error stack trace with Windows paths and SQLite error',
    structured: false,
    content: `Error: UNIQUE constraint failed: context_items.session_id, context_items.ref
    at DatabaseSync.prepare (node:internal/sqlite:412:19)
    at SqliteStoreAdapter.commitAdmission (file:///C:/Users/dev/olimpo/aether/dist/adapters/sqlite/sqlite-store.js:463:22)
    at admitContext (file:///C:/Users/dev/olimpo/aether/dist/application/admit.js:241:18)
    at async runContextAdmitCommand (file:///C:/Users/dev/olimpo/aether/dist/cli/commands/context-admit.js:158:20)
    at async main (file:///C:/Users/dev/olimpo/aether/dist/cli/bin.js:74:5) {
  code: 'ERR_SQLITE_ERROR',
  errcode: 2067,
  errstr: 'constraint failed'
}
`,
  },
  {
    id: 'stack-trace-02-python',
    domain: 'stack_trace',
    description: 'Python traceback with chained exception and async frames',
    structured: false,
    content: `Traceback (most recent call last):
  File "/srv/pipelines/etl/ingest.py", line 148, in transform_partition
    record = parse_envelope(raw_bytes)
  File "/srv/pipelines/etl/schema.py", line 82, in parse_envelope
    raise ValueError(f"Unsupported schema version: {payload.get('schema')}")
ValueError: Unsupported schema version: aether.ContextProjection/v99

During handling of the above exception, another exception occurred:

Traceback (most recent call last):
  File "/srv/pipelines/etl/runner.py", line 219, in main
    asyncio.run(execute_batch(batch_id="batch-20261223-09"))
  File "/usr/lib/python3.12/asyncio/runners.py", line 194, in run
    return runner.run(main)
  File "/srv/pipelines/etl/ingest.py", line 153, in transform_partition
    raise RuntimeError("Batch aborted cleanly with zero partial commits") from exc
RuntimeError: Batch aborted cleanly with zero partial commits
`,
  },

  // 13. build_log
  {
    id: 'build-log-01-tsc-vitest',
    domain: 'build_log',
    description: 'TypeScript compiler error and Vitest execution summary log',
    structured: false,
    content: `> @olimpo/aether@0.4.0 typecheck
> tsc --noEmit && tsc -p tsconfig.test.json --noEmit

src/application/compose.ts(248,14): error TS2345: Argument of type 'number | undefined' is not assignable to parameter of type 'number'.
  Type 'undefined' is not assignable to type 'number'.
src/adapters/sqlite/sqlite-store.ts(511,7): error TS2375: Type '{ available_b: number | undefined; }' is not assignable to type 'StoredWindowState' with 'exactOptionalPropertyTypes: true'.
Found 2 errors in 2 files.

 RUN  v3.1.1 C:/Users/dev/olimpo/aether
 ✓ tests/unit/r41-gap01-reconciliation.test.ts (8 tests) 757ms
 ✓ tests/unit/r41-gap02-aimd.test.ts (4 tests) 398ms
 ✓ tests/property/r41-aimd-properties.test.ts (1 test) 311ms
 Test Files  25 passed (25)
      Tests  102 passed (102)
   Duration  3.47s (transform 1.12s, setup 0ms, collect 2.84s, tests 15.47s)
`,
  },
  {
    id: 'build-log-02-cargo-npm',
    domain: 'build_log',
    description: 'Cargo/rustc compilation warnings and npm pack output log',
    structured: false,
    content: `   Compiling serde v1.0.217
   Compiling tokio v1.43.0
   Compiling aether-indexer v0.2.0 (/workspace/crates/indexer)
warning: unused import: \`std::collections::HashSet\`
 --> crates/indexer/src/chunker.rs:4:5
  |
4 | use std::collections::HashSet;
  |     ^^^^^^^^^^^^^^^^^^^^^^^^^
  |
  = note: \`#[warn(unused_imports)]\` on by default
    Finished \`release\` profile [optimized] target(s) in 18.42s
npm notice Tarball Contents
npm notice 4.2kB dist/adapters/token-counter/calibrated-lexical.js
npm notice 12.8kB dist/application/compose.js
npm notice 18.1kB dist/adapters/sqlite/sqlite-store.js
npm notice Total files: 68
npm notice package size: 94.3 kB
npm notice unpacked size: 412.6 kB
`,
  },

  // 14. spark_log
  {
    id: 'spark-log-01-stages',
    domain: 'spark_log',
    description: 'Apache Spark DAGScheduler and Executor shuffle stage logs',
    structured: false,
    content: `26/12/23 19:40:12 INFO DAGScheduler: Submitting ShuffleMapStage 14 (MapPartitionsRDD[42] at parquet at ingest.py:77), which has 128 missing partitions
26/12/23 19:40:12 INFO TaskSetManager: Starting task 0.0 in stage 14.0 (TID 1824) (10.24.8.15, executor 3, partition 0, NODE_LOCAL, 9482 bytes)
26/12/23 19:40:14 INFO TaskSetManager: Finished task 0.0 in stage 14.0 (TID 1824) in 1842 ms on 10.24.8.15 (executor 3) (1/128)
26/12/23 19:40:18 WARN BlockManager: Putting block rdd_42_19 failed due to memory pressure; spilling 142.6 MiB to disk
26/12/23 19:40:23 INFO ShuffleBlockFetcherIterator: Getting 64 (1.8 GiB) non-empty blocks including 12 (312.4 MiB) local and 52 (1.5 GiB) remote blocks
26/12/23 19:40:29 INFO DAGScheduler: ShuffleMapStage 14 finished in 17.314 s
26/12/23 19:40:29 INFO DAGScheduler: Job 7 finished: collect at validate_metrics.py:112, took 28.904122 s
`,
  },
  {
    id: 'spark-log-02-gc-executor',
    domain: 'spark_log',
    description: 'Spark executor JVM GC pause and skew warning diagnostics',
    structured: false,
    content: `26/12/23 19:41:02 INFO Executor: Running task 88.1 in stage 15.0 (TID 2049)
26/12/23 19:41:04 WARN Executor: GC pause (young) 812ms, heap used 6.8 GiB / 8.0 GiB (85.0%), task attempts=2
26/12/23 19:41:06 ERROR TransportRequestHandler: Error while invoking RpcHandler#receive() for one-way message FetchFailed(BlockManagerId(5, 10.24.8.22, 40911, None), shuffleId=3, mapId=41, reduceId=88)
26/12/23 19:41:07 INFO TaskSetManager: Lost task 88.1 in stage 15.0 (TID 2049) on 10.24.8.22, executor 5: FetchFailed (retries remaining: 3)
26/12/23 19:41:11 INFO AdaptiveSparkPlanExec: Optimizing skewed shuffle partition 88 (size=2.4 GiB, median=18.3 MiB, splitCount=16)
`,
  },

  // 15. long_identifiers
  {
    id: 'long-identifiers-01-symbols',
    domain: 'long_identifiers',
    description: 'Long camelCase, snake_case, and SCREAMING_SNAKE_CASE identifiers',
    structured: false,
    content: `CalibratedLexicalTokenCounterStrategyConfigurationFactory
reconcileTransitiveDependencyInvalidationAcrossPersistedWindowStates
AETHER_CONTROL_PLANE_MAX_CONSECUTIVE_STABLE_TURNS_BEFORE_ADDITIVE_INCREASE
enforceEffectiveLayerThreeCongestionWindowBudgetWithoutSilentTruncation
MaterializedPrefixStabilityDriftDetectionFingerprintComparatorV1
ux_context_items_session_ref_revision_integrity_constraint_idx
k8s-prod-us-east-1-aether-context-projection-reconciliation-worker-0042
`,
  },
  {
    id: 'long-identifiers-02-hashes-uris',
    domain: 'long_identifiers',
    description: 'SHA-256 digests, UUIDv4, URIs, and deep filesystem paths',
    structured: false,
    content: `sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08
sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855
550e8400-e29b-41d4-a716-446655440000
f47ac10b-58cc-4372-a567-0e02b2c3d479
ctx://packages/control-plane/src/application/reconciliation.ts#reconcileContextItems
blob://sha256/4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a
file:///C:/Users/developer/Documents/projetos/olimpo/aether/.agents/sdd/reports/BUILD_REPORT_R4_1_CORE_HARDENING_ADAPTIVE_CONTEXT.md
https://olimpo.aether/contracts/aether.comparative-benchmark-report.v1.schema.json?rev=20261223&strict=true
`,
  },

  // 16. numbers_special
  {
    id: 'numbers-special-01-numeric',
    domain: 'numbers_special',
    description: 'Dense integers, decimals, scientific notation, hex, and IPv6 addresses',
    structured: false,
    content: `0 1 42 1024 32768 131072 200000 1000000 999999999999 12345678901234567890
3.141592653589793 2.718281828459045 0.000412 -19.875 +0.15 1.25e-9 6.02214076e23
0xDEADBEEF 0x7fff5fbff8c0 0b10110101 0o755
192.168.100.254:54321 2001:0db8:85a3:0000:0000:8a2e:0370:7334
2026-12-23T19:51:00.123456Z 2026-12-23T20:00:00-03:00
100% $4,582.91 €1.234,56 42.5ms/op p95=0.842 p99=1.104
`,
  },
  {
    id: 'numbers-special-02-operators-regex',
    domain: 'numbers_special',
    description: 'Dense punctuation, operators, brackets, and complex regular expressions',
    structured: false,
    content: `const re = /^(?:(?:[a-zA-Z0-9._%+-]+)@(?:[a-zA-Z0-9-]+\\.)+[a-zA-Z]{2,}|sha256:[0-9a-f]{64})$/u;
x = (((a ?? b) !== c) && ((d >= e) || (f <= g))) ? (h << 2) ^ (i >>> 1) : ~j;
{{{[[[((()))]]]}}} ::: ;;; === !== <=> -> => :: ... ??= ||= &&=
!@#$%^&*()_+-=[]{}|;':",./<>?~\`
a/b/c\\d\\e|f*g+h?i$j^k@l#m%n&o
`,
  },

  // 17. unicode_cjk_emoji
  {
    id: 'unicode-01-cjk-multilingual',
    domain: 'unicode_cjk_emoji',
    description: 'Chinese, Japanese, Korean, Cyrillic, Greek, and Arabic multilingual text',
    structured: false,
    content: `中文测试：确定性上下文工程需要在本地离线环境中精确估算令牌数量。
日本語テスト：コンテキストウィンドウの制御は再帰的な依存関係の無効化を保証します。
한국어 테스트: 결정론적 토큰 카운터는 오프라인 환경에서 일관된 결과를 반환합니다.
Русский: Детерминированный подсчёт токенов без сетевых вызовов.
Ελληνικά: Ολυμπιακός έλεγχος πλαισίου και σταθερότητα προθέματος.
العربية: هندسة السياق الحتمية والتحكم في نافذة الرموز المميزة.
`,
  },
  {
    id: 'unicode-02-emojis-combining',
    domain: 'unicode_cjk_emoji',
    description: 'Emojis, ZWJ sequences, flags, skin tones, and combining diacritics',
    structured: false,
    content: `Status: ✅ Passed | ⏳ Pending | 🔄 In Progress | ❌ Failed | ⚠️ Warning
Symbols: 🚀🔥🧠🛡️⚡📦🔍🧪📊🎯🧩🔒
ZWJ & Modifiers: 👨‍👩‍👧‍👦 👩‍💻 👍🏽 🏳️‍🌈 🇧🇷 🇺🇸 🇯🇵
Combining marks: cafe\u0301 re\u0301sume\u0301 na\u0308ive A\u030a o\u0308 n\u0303
Math Unicode: ∀x ∈ ℝ, ∃ε > 0 : |f(x) − L| < ε · ∑ᵢ₌₁ⁿ xᵢ ≤ Ω
`,
  },

  // 18. structured_messages
  {
    id: 'structured-01-messages',
    domain: 'structured_messages',
    description: 'Structured chat messages with system, user, assistant tool_use, and tool_result',
    structured: true,
    content: JSON.stringify(
      [
        {
          role: 'system',
          content: 'You are a deterministic engineering assistant. Follow L0 invariants strictly.',
        },
        {
          role: 'user',
          content: 'Check why handoff:TASK-001 stayed on v1 after v2 arrived in session sess-01.',
        },
        {
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'toolu_01A09q90qw90lq917835lq9',
              name: 'inspect_context_item',
              input: { session_id: 'sess-01', ref: 'handoff:TASK-001', include_dependents: true },
            },
          ],
        },
        {
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'toolu_01A09q90qw90lq917835lq9',
              content: '{"ref":"handoff:TASK-001","source_revision":"v1","status":"stale","dependents":["spec:REQ-12"]}',
            },
          ],
        },
        {
          role: 'assistant',
          content: 'Found stale revision v1. Reconcile atomically via CAS and propagate invalidation to spec:REQ-12.',
        },
      ],
      null,
      2,
    ),
  },
  {
    id: 'structured-02-tool-schemas',
    domain: 'structured_messages',
    description: 'JSON Schema definitions for LLM function/tool declarations (tools[])',
    structured: true,
    content: JSON.stringify(
      [
        {
          name: 'context_admit',
          description: 'Admit candidate context items deterministically under TCP/AIMD and reconciliation rules.',
          input_schema: {
            type: 'object',
            additionalProperties: false,
            required: ['session_id', 'request_id', 'candidates'],
            properties: {
              session_id: { type: 'string', minLength: 1 },
              request_id: { type: 'string', minLength: 1 },
              expected_revision: { type: 'integer', minimum: 0 },
              candidates: {
                type: 'array',
                items: {
                  type: 'object',
                  additionalProperties: false,
                  required: ['ref', 'layer', 'source_revision', 'content_digest'],
                  properties: {
                    ref: { type: 'string' },
                    layer: { type: 'string', enum: ['L0', 'L1', 'L2', 'L3'] },
                    source_revision: { type: 'string' },
                    content_digest: { type: 'string', pattern: '^sha256:[0-9a-f]{64}$' },
                    validity: { type: 'string', enum: ['current', 'stale', 'revoked'] },
                    depends_on_refs: { type: 'array', items: { type: 'string' } },
                  },
                },
              },
            },
          },
        },
        {
          name: 'window_maintain',
          description: 'Run deterministic L3 micro-fold while preserving L0/L1 prefix and reduced cwnd_l3.',
          input_schema: {
            type: 'object',
            additionalProperties: false,
            required: ['session_id'],
            properties: {
              session_id: { type: 'string' },
              dry_run: { type: 'boolean', default: false },
            },
          },
        },
      ],
      null,
      2,
    ),
  },
];

// Write corpus atomically
rmSync(SAMPLES_DIR, { recursive: true, force: true });
mkdirSync(SAMPLES_DIR, { recursive: true });

const manifestEntries = [];
const seenDomains = new Set();

for (const sample of DOMAIN_SAMPLES) {
  const normalized = normalizeLf(sample.content);
  const relPath = `samples/${sample.id}.txt`;
  const absPath = join(__dirname, relPath);
  writeFileSync(absPath, normalized, 'utf8');
  seenDomains.add(sample.domain);
  manifestEntries.push({
    id: sample.id,
    domain: sample.domain,
    path: relPath,
    description: sample.description,
    structured: sample.structured,
    bytes_utf8: Buffer.byteLength(normalized, 'utf8'),
    chars_utf16: normalized.length,
    sha256: sha256(normalized),
  });
}

const manifest = {
  schema: 'aether.TokenCalibrationCorpus/v1',
  version: '1.0.0',
  generated_by: 'tests/fixtures/token-corpus/generate-corpus.mjs',
  domain_count: seenDomains.size,
  domains: [...seenDomains].sort((a, b) => (a === b ? 0 : a < b ? -1 : 1)),
  sample_count: manifestEntries.length,
  samples: manifestEntries,
};

writeFileSync(MANIFEST_PATH, normalizeLf(JSON.stringify(manifest, null, 2) + '\n'), 'utf8');
console.log(`Generated ${manifest.sample_count} samples across ${manifest.domain_count} domains.`);
