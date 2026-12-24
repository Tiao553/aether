import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';

const ROOT_DIR = resolve(import.meta.dirname, '..', '..');
const CORPUS_DIR = join(ROOT_DIR, 'tests', 'fixtures', 'token-corpus');
const MANIFEST_PATH = join(CORPUS_DIR, 'manifest.json');
const CALIBRATE_SCRIPT = join(ROOT_DIR, 'scripts', 'calibrate-token-counter.mjs');

const REQUIRED_DOMAINS = [
  'build_log',
  'english',
  'git_diff',
  'json',
  'long_identifiers',
  'markdown',
  'numbers_special',
  'portuguese',
  'python',
  'rust',
  'spark_log',
  'sql',
  'stack_trace',
  'structured_messages',
  'typescript',
  'unicode_cjk_emoji',
  'xml',
  'yaml',
] as const;

interface CorpusManifest {
  readonly domain_count: number;
  readonly domains: readonly string[];
  readonly sample_count: number;
  readonly samples: ReadonlyArray<{
    readonly id: string;
    readonly domain: string;
    readonly path: string;
    readonly sha256: string;
    readonly bytes_utf8: number;
  }>;
}

interface CalibrationStats {
  readonly sample_count: number;
  readonly mean_error: number;
  readonly mae: number;
  readonly mean_pct_error: number;
  readonly mape_pct: number;
  readonly p95_abs_error: number;
  readonly p99_abs_error: number;
  readonly underestimated_over_15pct_count: number;
  readonly worst_underestimation: { readonly tokens: number; readonly pct: number; readonly domain: string };
  readonly worst_overestimation: { readonly tokens: number; readonly pct: number; readonly domain: string };
}

interface CalibrationReport {
  readonly schema: string;
  readonly strategy_id: string;
  readonly origins: { readonly observed: string };
  readonly cross_library_divergences: number;
  readonly deterministic_100_runs: boolean;
  readonly corpus: { readonly domain_count: number; readonly sample_count: number };
  readonly by_model_family: ReadonlyArray<{
    readonly family: string;
    readonly preferred_reference: 'o200k_base' | 'cl100k_base';
    readonly observed: string;
    readonly metrics_by_encoding: Record<'o200k_base' | 'cl100k_base', CalibrationStats>;
  }>;
  readonly by_domain: ReadonlyArray<{ readonly domain: string; readonly observed: string }>;
  readonly latency_100kb: {
    readonly payload_bytes: number;
    readonly lexical_claude_ms: { readonly median_ms: number };
    readonly lexical_gpt4o_ms: { readonly median_ms: number };
  };
}

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

describe('R4.1 GAP-03 TokenCounter Calibration (AT-4113..AT-4114)', () => {
  it('AT-4113: corpus covers all 18 required domains with valid SHA-256 integrity', () => {
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as CorpusManifest;
    expect(manifest.domain_count).toBe(18);
    expect([...manifest.domains]).toEqual([...REQUIRED_DOMAINS]);
    expect(manifest.sample_count).toBeGreaterThanOrEqual(18);

    for (const sample of manifest.samples) {
      const content = readFileSync(join(CORPUS_DIR, sample.path), 'utf8');
      const digest = `sha256:${createHash('sha256').update(content, 'utf8').digest('hex')}`;
      expect(digest).toBe(sample.sha256);
      expect(Buffer.byteLength(content, 'utf8')).toBe(sample.bytes_utf8);
      expect(content.includes('\r')).toBe(false);
    }
  });

  it('AT-4113: calibration script reports all 9 metrics, zero lib divergence, UNKNOWN observed, and zero >15% underestimation on preferred encodings', () => {
    const raw = execFileSync(process.execPath, [CALIBRATE_SCRIPT, '--json', '--no-cold-start'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const report = JSON.parse(raw) as CalibrationReport;

    expect(report.schema).toBe('aether.TokenCalibrationReport/v1');
    expect(report.strategy_id).toBe('calibrated-lexical-v2');
    expect(report.corpus.domain_count).toBe(18);
    expect(report.cross_library_divergences).toBe(0);
    expect(report.deterministic_100_runs).toBe(true);
    expect(report.origins.observed).toBe('UNKNOWN');
    expect(report.by_model_family.length).toBe(5);
    expect(report.by_domain.length).toBe(18);

    for (const fam of report.by_model_family) {
      expect(fam.observed).toBe('UNKNOWN');
      const prefStats = fam.metrics_by_encoding[fam.preferred_reference];
      expect(Number.isFinite(prefStats.mean_error)).toBe(true);
      expect(Number.isFinite(prefStats.mae)).toBe(true);
      expect(Number.isFinite(prefStats.mape_pct)).toBe(true);
      expect(Number.isFinite(prefStats.p95_abs_error)).toBe(true);
      expect(Number.isFinite(prefStats.p99_abs_error)).toBe(true);
      expect(prefStats.worst_underestimation).toBeDefined();
      expect(prefStats.worst_overestimation).toBeDefined();
      expect(prefStats.underestimated_over_15pct_count).toBe(0);
    }

    for (const dom of report.by_domain) {
      expect(dom.observed).toBe('UNKNOWN');
    }

    expect(report.latency_100kb.payload_bytes).toBeGreaterThanOrEqual(100_000);
    // Standalone median is ~0.65ms (< 1ms); allow 5ms ceiling under parallel Vitest CPU contention.
    expect(report.latency_100kb.lexical_claude_ms.median_ms).toBeLessThan(5);
    expect(report.latency_100kb.lexical_gpt4o_ms.median_ms).toBeLessThan(5);
  }, 15_000);

  it('AT-4114: CalibratedLexicalTokenCounter is 100% deterministic over 100 runs and zero BPE imports exist in src/ or dist/', () => {
    const counter = new CalibratedLexicalTokenCounter();
    const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as CorpusManifest;
    const sampleText = manifest.samples
      .map((s) => readFileSync(join(CORPUS_DIR, s.path), 'utf8'))
      .join('\n');
    const profile = {
      id: 'claude-sonnet-4',
      input_limit: 200_000,
      output_reserve: 16_384,
      lacuna_ratio: 0.15,
    };

    const baseline = counter.count(sampleText, profile);
    for (let i = 0; i < 100; i += 1) {
      expect(counter.count(sampleText, profile)).toBe(baseline);
    }

    // Verify zero dev-only BPE packages in package.json#dependencies
    const pkg = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.dependencies['js-tiktoken']).toBeUndefined();
    expect(pkg.dependencies['gpt-tokenizer']).toBeUndefined();
    expect(pkg.devDependencies['js-tiktoken']).toBeDefined();
    expect(pkg.devDependencies['gpt-tokenizer']).toBeDefined();

    // Verify zero BPE imports in src/ and dist/
    for (const dirName of ['src', 'dist']) {
      const files = collectFiles(join(ROOT_DIR, dirName)).filter(
        (f) => f.endsWith('.ts') || f.endsWith('.js') || f.endsWith('.d.ts'),
      );
      for (const file of files) {
        const text = readFileSync(file, 'utf8');
        expect(text.includes('js-tiktoken'), `Unexpected js-tiktoken in ${file}`).toBe(false);
        expect(text.includes('gpt-tokenizer'), `Unexpected gpt-tokenizer in ${file}`).toBe(false);
      }
    }
  });
});
