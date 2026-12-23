#!/usr/bin/env node
/**
 * Offline statistical calibration script for CalibratedLexicalTokenCounter (R4.1 GAP-03).
 *
 * Reference tokenizers (devDependencies only — NEVER imported in src/ or dist/):
 *   - js-tiktoken/lite (o200k_base, cl100k_base)
 *   - gpt-tokenizer (o200k_base, cl100k_base)
 *
 * Provider API observed token counts are explicitly recorded as literal "UNKNOWN".
 *
 * Usage:
 *   node scripts/calibrate-token-counter.mjs          # Markdown report
 *   node scripts/calibrate-token-counter.mjs --json   # Pure JSON report
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

import { encode as gptEncodeCl100k } from 'gpt-tokenizer/encoding/cl100k_base';
import { encode as gptEncodeO200k } from 'gpt-tokenizer/encoding/o200k_base';
import { Tiktoken } from 'js-tiktoken/lite';
import cl100kRanks from 'js-tiktoken/ranks/cl100k_base';
import o200kRanks from 'js-tiktoken/ranks/o200k_base';

import {
  CalibratedLexicalTokenCounter,
  ITEM_FRAMING_TOKENS,
  resolveFamilyMultiplier,
} from '../dist/adapters/token-counter/calibrated-lexical.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const CORPUS_DIR = join(ROOT_DIR, 'tests', 'fixtures', 'token-corpus');
const MANIFEST_PATH = join(CORPUS_DIR, 'manifest.json');

const MODEL_FAMILIES = [
  { family: 'claude-*', id: 'claude-sonnet-4', preferredRef: 'cl100k_base' },
  { family: 'gpt-4o/4.1/5/o*', id: 'gpt-4o', preferredRef: 'o200k_base' },
  { family: 'gpt-4/3.5', id: 'gpt-4-turbo', preferredRef: 'cl100k_base' },
  { family: 'gemini-*', id: 'gemini-2.5-pro', preferredRef: 'o200k_base' },
  { family: 'default', id: 'custom-unknown', preferredRef: 'o200k_base' },
];

function makeProfile(id) {
  return {
    id,
    input_limit: 200_000,
    output_reserve: 16_384,
    lacuna_ratio: 0.15,
  };
}

function round(val, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(val * factor) / factor;
}

function percentile(sortedAsc, p) {
  if (sortedAsc.length === 0) return 0;
  const idx = Math.ceil((p / 100) * sortedAsc.length) - 1;
  return sortedAsc[Math.max(0, Math.min(sortedAsc.length - 1, idx))];
}

function computeStats(rows) {
  const n = rows.length;
  if (n === 0) {
    return null;
  }
  const errors = rows.map((r) => r.error);
  const absErrors = rows.map((r) => Math.abs(r.error));
  const pctErrors = rows.map((r) => r.pct_error);
  const absPctErrors = rows.map((r) => Math.abs(r.pct_error));
  const underestimations = rows.map((r) => Math.max(0, -r.error));
  const underPct = rows.map((r) => Math.max(0, -r.pct_error));

  const sortedAbsErrors = [...absErrors].sort((a, b) => a - b);
  const sortedUnder = [...underestimations].sort((a, b) => a - b);
  const sortedUnderPct = [...underPct].sort((a, b) => a - b);
  const sortedAbsPct = [...absPctErrors].sort((a, b) => a - b);

  let worstUnder = rows[0];
  let worstOver = rows[0];
  let worstUnderPct = rows[0];
  let worstOverPct = rows[0];
  for (const r of rows) {
    if (r.error < worstUnder.error) worstUnder = r;
    if (r.error > worstOver.error) worstOver = r;
    if (r.pct_error < worstUnderPct.pct_error) worstUnderPct = r;
    if (r.pct_error > worstOverPct.pct_error) worstOverPct = r;
  }

  const meanError = errors.reduce((a, b) => a + b, 0) / n;
  const mae = absErrors.reduce((a, b) => a + b, 0) / n;
  const meanPctBias = pctErrors.reduce((a, b) => a + b, 0) / n;
  const mape = absPctErrors.reduce((a, b) => a + b, 0) / n;

  return {
    sample_count: n,
    mean_error: round(meanError, 2),
    mae: round(mae, 2),
    mean_pct_error: round(meanPctBias, 2),
    mape_pct: round(mape, 2),
    p95_abs_error: round(percentile(sortedAbsErrors, 95), 2),
    p99_abs_error: round(percentile(sortedAbsErrors, 99), 2),
    p95_abs_pct_error: round(percentile(sortedAbsPct, 95), 2),
    p99_abs_pct_error: round(percentile(sortedAbsPct, 99), 2),
    p95_underestimation: round(percentile(sortedUnder, 95), 2),
    p99_underestimation: round(percentile(sortedUnder, 99), 2),
    p95_underestimation_pct: round(percentile(sortedUnderPct, 95), 2),
    p99_underestimation_pct: round(percentile(sortedUnderPct, 99), 2),
    underestimated_count: rows.filter((r) => r.error < 0).length,
    underestimated_over_15pct_count: rows.filter((r) => r.pct_error < -15).length,
    worst_underestimation: {
      tokens: worstUnder.error,
      pct: round(worstUnder.pct_error, 2),
      sample_id: worstUnder.sample_id,
      domain: worstUnder.domain,
      estimated: worstUnder.estimated,
      reference: worstUnder.reference,
    },
    worst_underestimation_pct: {
      tokens: worstUnderPct.error,
      pct: round(worstUnderPct.pct_error, 2),
      sample_id: worstUnderPct.sample_id,
      domain: worstUnderPct.domain,
      estimated: worstUnderPct.estimated,
      reference: worstUnderPct.reference,
    },
    worst_overestimation: {
      tokens: worstOver.error,
      pct: round(worstOver.pct_error, 2),
      sample_id: worstOver.sample_id,
      domain: worstOver.domain,
      estimated: worstOver.estimated,
      reference: worstOver.reference,
    },
    worst_overestimation_pct: {
      tokens: worstOverPct.error,
      pct: round(worstOverPct.pct_error, 2),
      sample_id: worstOverPct.sample_id,
      domain: worstOverPct.domain,
      estimated: worstOverPct.estimated,
      reference: worstOverPct.reference,
    },
  };
}

function build100KbPayload(samples) {
  const joined = samples.map((s) => s.text).join('\n\n');
  let out = '';
  while (Buffer.byteLength(out, 'utf8') < 100 * 1024) {
    out += joined + '\n';
  }
  // Slice cleanly to ~100 KB on UTF-8 boundary via char length approximation
  const ratio = (100 * 1024) / Buffer.byteLength(out, 'utf8');
  return out.slice(0, Math.floor(out.length * ratio));
}

function measureLatency(fn, iterations = 50, warmup = 10) {
  for (let i = 0; i < warmup; i++) {
    fn();
  }
  const durations = [];
  for (let i = 0; i < iterations; i++) {
    const start = performance.now();
    fn();
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  return {
    iterations,
    median_ms: round(percentile(durations, 50), 3),
    p95_ms: round(percentile(durations, 95), 3),
    min_ms: round(durations[0], 3),
    max_ms: round(durations[durations.length - 1], 3),
  };
}

function measureColdStart(codeSnippet, runs = 5) {
  const durations = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    execFileSync(process.execPath, ['--input-type=module', '-e', codeSnippet], {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    durations.push(performance.now() - start);
  }
  durations.sort((a, b) => a - b);
  return {
    runs,
    median_ms: round(percentile(durations, 50), 1),
    p95_ms: round(percentile(durations, 95), 1),
    min_ms: round(durations[0], 1),
    max_ms: round(durations[durations.length - 1], 1),
  };
}

export function runCalibration({ skipColdStart = false } = {}) {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));
  const samples = manifest.samples.map((entry) => ({
    ...entry,
    text: readFileSync(join(CORPUS_DIR, entry.path), 'utf8'),
  }));

  const counter = new CalibratedLexicalTokenCounter();
  const jtO200k = new Tiktoken(o200kRanks);
  const jtCl100k = new Tiktoken(cl100kRanks);

  // Compute reference counts & verify js-tiktoken vs gpt-tokenizer agreement
  let crossLibDivergences = 0;
  const referenceCounts = new Map();
  for (const s of samples) {
    const jtO = jtO200k.encode(s.text, []).length;
    const gptO = gptEncodeO200k(s.text).length;
    const jtC = jtCl100k.encode(s.text, []).length;
    const gptC = gptEncodeCl100k(s.text).length;
    if (jtO !== gptO || jtC !== gptC) {
      crossLibDivergences += 1;
    }
    referenceCounts.set(s.id, { o200k_base: jtO, cl100k_base: jtC, gpt_o200k: gptO, gpt_cl100k: gptC });
  }

  // Evaluate every model family against both o200k_base and cl100k_base
  const familyResults = [];
  const allRowsPreferred = [];

  for (const mf of MODEL_FAMILIES) {
    const profile = makeProfile(mf.id);
    const multiplier = resolveFamilyMultiplier(mf.id);
    const rowsByRef = { o200k_base: [], cl100k_base: [] };

    for (const s of samples) {
      const estimated = counter.count(s.text, profile);
      const refs = referenceCounts.get(s.id);
      for (const enc of ['o200k_base', 'cl100k_base']) {
        const ref = refs[enc];
        const error = estimated - ref;
        const pctError = ref > 0 ? (error / ref) * 100 : 0;
        const row = {
          family: mf.family,
          model_id: mf.id,
          encoding: enc,
          sample_id: s.id,
          domain: s.domain,
          bytes_utf8: s.bytes_utf8,
          estimated,
          reference: ref,
          error,
          pct_error: pctError,
          observed: 'UNKNOWN',
        };
        rowsByRef[enc].push(row);
        if (enc === mf.preferredRef) {
          allRowsPreferred.push(row);
        }
      }
    }

    familyResults.push({
      family: mf.family,
      model_id: mf.id,
      multiplier,
      preferred_reference: mf.preferredRef,
      observed: 'UNKNOWN',
      metrics_by_encoding: {
        o200k_base: computeStats(rowsByRef.o200k_base),
        cl100k_base: computeStats(rowsByRef.cl100k_base),
      },
    });
  }

  // Breakdown by content domain (18 domains) using gpt-4o vs o200k_base and claude-* vs cl100k_base
  const domainBreakdown = [];
  const domains = [...new Set(samples.map((s) => s.domain))].sort((a, b) => (a === b ? 0 : a < b ? -1 : 1));
  const gpt4oProfile = makeProfile('gpt-4o');
  const claudeProfile = makeProfile('claude-sonnet-4');

  for (const domain of domains) {
    const domSamples = samples.filter((s) => s.domain === domain);
    const o200kRows = domSamples.map((s) => {
      const estimated = counter.count(s.text, gpt4oProfile);
      const ref = referenceCounts.get(s.id).o200k_base;
      const error = estimated - ref;
      return {
        sample_id: s.id,
        domain,
        estimated,
        reference: ref,
        error,
        pct_error: ref > 0 ? (error / ref) * 100 : 0,
      };
    });
    const cl100kRows = domSamples.map((s) => {
      const estimated = counter.count(s.text, claudeProfile);
      const ref = referenceCounts.get(s.id).cl100k_base;
      const error = estimated - ref;
      return {
        sample_id: s.id,
        domain,
        estimated,
        reference: ref,
        error,
        pct_error: ref > 0 ? (error / ref) * 100 : 0,
      };
    });

    domainBreakdown.push({
      domain,
      sample_count: domSamples.length,
      gpt4o_vs_o200k: computeStats(o200kRows),
      claude_vs_cl100k: computeStats(cl100kRows),
      observed: 'UNKNOWN',
    });
  }

  // Determinism check (100 runs on sample 0)
  const detSample = samples[0].text;
  const detProfile = makeProfile('claude-sonnet-4');
  const firstCount = counter.count(detSample, detProfile);
  let deterministic100Runs = true;
  for (let i = 0; i < 100; i++) {
    if (counter.count(detSample, detProfile) !== firstCount) {
      deterministic100Runs = false;
      break;
    }
  }

  // Structured framing check on structured_messages samples
  const structuredSamples = samples.filter((s) => s.structured);
  const structuredCheck = structuredSamples.map((s) => {
    const parsed = JSON.parse(s.text);
    const estRaw = counter.count(s.text, gpt4oProfile);
    const estStructured = counter.countStructured(parsed, gpt4oProfile);
    const refO200k = referenceCounts.get(s.id).o200k_base;
    return {
      sample_id: s.id,
      estimated_raw: estRaw,
      estimated_structured: estStructured,
      item_framing_tokens: ITEM_FRAMING_TOKENS,
      ref_o200k_raw: refO200k,
      observed: 'UNKNOWN',
    };
  });

  // Execution latency on deterministic 100 KB payload
  const payload100Kb = build100KbPayload(samples);
  const payloadBytes = Buffer.byteLength(payload100Kb, 'utf8');
  const latency = {
    payload_bytes: payloadBytes,
    lexical_claude_ms: measureLatency(() => counter.count(payload100Kb, claudeProfile), 50, 10),
    lexical_gpt4o_ms: measureLatency(() => counter.count(payload100Kb, gpt4oProfile), 50, 10),
    js_tiktoken_o200k_ms: measureLatency(() => jtO200k.encode(payload100Kb, []).length, 10, 2),
    gpt_tokenizer_o200k_ms: measureLatency(() => gptEncodeO200k(payload100Kb).length, 10, 2),
  };

  // Comparative cold start (fresh Node 24 subprocess)
  const coldStart = skipColdStart
    ? null
    : {
        lexical_ms: measureColdStart(
          `import { CalibratedLexicalTokenCounter } from './dist/adapters/token-counter/calibrated-lexical.js'; const c = new CalibratedLexicalTokenCounter(); c.count('hello world', { id: 'claude-sonnet-4', input_limit: 200000, output_reserve: 16384, lacuna_ratio: 0.15 });`,
          5,
        ),
        js_tiktoken_o200k_ms: measureColdStart(
          `import { Tiktoken } from 'js-tiktoken/lite'; import o200k from 'js-tiktoken/ranks/o200k_base'; const t = new Tiktoken(o200k); t.encode('hello world');`,
          5,
        ),
        gpt_tokenizer_o200k_ms: measureColdStart(
          `import { encode } from 'gpt-tokenizer/encoding/o200k_base'; encode('hello world');`,
          5,
        ),
      };

  return {
    schema: 'aether.TokenCalibrationReport/v1',
    strategy_id: counter.strategyId,
    node_version: process.version,
    platform: process.platform,
    arch: process.arch,
    corpus: {
      domain_count: manifest.domain_count,
      sample_count: manifest.sample_count,
      total_bytes_utf8: samples.reduce((acc, s) => acc + s.bytes_utf8, 0),
    },
    origins: {
      estimated: 'CalibratedLexicalTokenCounter (runtime D3 offline)',
      reference: 'js-tiktoken/lite & gpt-tokenizer (devDependencies offline, o200k_base & cl100k_base)',
      observed: 'UNKNOWN',
    },
    cross_library_divergences: crossLibDivergences,
    deterministic_100_runs: deterministic100Runs,
    overall_preferred_reference: computeStats(allRowsPreferred),
    by_model_family: familyResults,
    by_domain: domainBreakdown,
    structured_framing_check: structuredCheck,
    latency_100kb: latency,
    cold_start: coldStart,
  };
}

function formatMarkdown(report) {
  const lines = [];
  lines.push(`# TokenCounter Calibration Report (${report.strategy_id})`);
  lines.push('');
  lines.push(`- **Runtime:** Node \`${report.node_version}\` (\`${report.platform}/${report.arch}\`)`);
  lines.push(`- **Corpus:** \`${report.corpus.sample_count}\` samples across \`${report.corpus.domain_count}\` domains (\`${report.corpus.total_bytes_utf8}\` bytes UTF-8)`);
  lines.push(`- **Cross-lib divergences (\`js-tiktoken\` vs \`gpt-tokenizer\`):** \`${report.cross_library_divergences}\``);
  lines.push(`- **Deterministic (100 runs):** \`${report.deterministic_100_runs}\``);
  lines.push(`- **Observed Provider API counts:** \`"${report.origins.observed}"\``);
  lines.push('');
  lines.push('## By Model Family');
  lines.push('');
  lines.push('| Family | Mult | Ref Encoding | Mean Err | MAE | Bias % | MAPE % | P95 \|Err\| | P99 \|Err\| | Worst Under (tok / %) | Worst Over (tok / %) | Under >15% | Observed |');
  lines.push('| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const mf of report.by_model_family) {
    for (const enc of ['o200k_base', 'cl100k_base']) {
      const m = mf.metrics_by_encoding[enc];
      lines.push(
        `| \`${mf.family}\` | \`${mf.multiplier}\` | \`${enc}\` | ${m.mean_error} | ${m.mae} | ${m.mean_pct_error}% | ${m.mape_pct}% | ${m.p95_abs_error} | ${m.p99_abs_error} | ${m.worst_underestimation.tokens} (${m.worst_underestimation_pct.pct}%, \`${m.worst_underestimation_pct.domain}\`) | +${m.worst_overestimation.tokens} (+${m.worst_overestimation_pct.pct}%, \`${m.worst_overestimation_pct.domain}\`) | ${m.underestimated_over_15pct_count}/${m.sample_count} | \`"UNKNOWN"\` |`,
      );
    }
  }
  lines.push('');
  lines.push('## By Domain (18 Domains)');
  lines.push('');
  lines.push('| Domain | n | GPT-4o vs `o200k` Bias % | MAPE % | Worst Under % | Claude vs `cl100k` Bias % | MAPE % | Worst Under % | Observed |');
  lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
  for (const d of report.by_domain) {
    const g = d.gpt4o_vs_o200k;
    const c = d.claude_vs_cl100k;
    lines.push(
      `| \`${d.domain}\` | ${d.sample_count} | ${g.mean_pct_error}% | ${g.mape_pct}% | ${g.worst_underestimation_pct.pct}% | ${c.mean_pct_error}% | ${c.mape_pct}% | ${c.worst_underestimation_pct.pct}% | \`"UNKNOWN"\` |`,
    );
  }
  lines.push('');
  lines.push(`## Latency (${report.latency_100kb.payload_bytes} bytes payload) & Cold Start`);
  lines.push('');
  lines.push(`- **Lexical (\`claude-sonnet-4\`, 100 KB):** median \`${report.latency_100kb.lexical_claude_ms.median_ms} ms\`, P95 \`${report.latency_100kb.lexical_claude_ms.p95_ms} ms\``);
  lines.push(`- **Lexical (\`gpt-4o\`, 100 KB):** median \`${report.latency_100kb.lexical_gpt4o_ms.median_ms} ms\`, P95 \`${report.latency_100kb.lexical_gpt4o_ms.p95_ms} ms\``);
  lines.push(`- **\`js-tiktoken\` (\`o200k_base\`, 100 KB):** median \`${report.latency_100kb.js_tiktoken_o200k_ms.median_ms} ms\`, P95 \`${report.latency_100kb.js_tiktoken_o200k_ms.p95_ms} ms\``);
  lines.push(`- **\`gpt-tokenizer\` (\`o200k_base\`, 100 KB):** median \`${report.latency_100kb.gpt_tokenizer_o200k_ms.median_ms} ms\`, P95 \`${report.latency_100kb.gpt_tokenizer_o200k_ms.p95_ms} ms\``);
  if (report.cold_start) {
    lines.push(`- **Cold start lexical:** median \`${report.cold_start.lexical_ms.median_ms} ms\`, P95 \`${report.cold_start.lexical_ms.p95_ms} ms\``);
    lines.push(`- **Cold start \`js-tiktoken\` (\`o200k_base\`):** median \`${report.cold_start.js_tiktoken_o200k_ms.median_ms} ms\`, P95 \`${report.cold_start.js_tiktoken_o200k_ms.p95_ms} ms\``);
    lines.push(`- **Cold start \`gpt-tokenizer\` (\`o200k_base\`):** median \`${report.cold_start.gpt_tokenizer_o200k_ms.median_ms} ms\`, P95 \`${report.cold_start.gpt_tokenizer_o200k_ms.p95_ms} ms\``);
  }
  return lines.join('\n');
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = process.argv.slice(2);
  const asJson = args.includes('--json');
  const skipColdStart = args.includes('--no-cold-start');
  const report = runCalibration({ skipColdStart });
  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatMarkdown(report));
  }
}
