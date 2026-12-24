import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveExclusiveOutputFilter } from '../../src/adapters/output-filter/registry.js';
import { CalibratedLexicalTokenCounter } from '../../src/adapters/token-counter/calibrated-lexical.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import { validateExclusiveEngine } from '../../src/contracts/sanitizers.js';

const ROOT = resolvePackageRoot();
const OUTPUTS_DIR = resolve(ROOT, 'tests/fixtures/outputs');
const PROFILE = {
  id: 'claude-sonnet-4',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
};

describe('OutputFilter (Snip XOR RTK — AT-202 and preservation invariants)', () => {
  it('AT-202: strictly forbids enabling Snip and RTK concurrently or unknown engines (exit 2)', () => {
    expect(validateExclusiveEngine({ snip: true })).toBe('snip');
    expect(validateExclusiveEngine({ rtk: true })).toBe('rtk');
    expect(validateExclusiveEngine({ engineFlag: 'snip', snip: true })).toBe('snip');
    expect(validateExclusiveEngine({ engineFlag: 'rtk', rtk: true })).toBe('rtk');

    const invalidCases = [
      { snip: true, rtk: true },
      { engineFlag: 'snip', rtk: true },
      { engineFlag: 'rtk', snip: true },
      { engineFlag: 'snip,rtk' },
      { engineFlag: 'snip+rtk' },
      { engines: ['snip', 'rtk'] },
      { engineFlag: 'unknown' },
      { engineFlag: '' },
    ];

    for (const bad of invalidCases) {
      let caught: ProcessError | undefined;
      try {
        resolveExclusiveOutputFilter(bad);
      } catch (err: unknown) {
        caught = err as ProcessError;
      }
      expect(caught).toBeInstanceOf(ProcessError);
      expect(caught?.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    }
  });

  it('reduces tokens significantly while preserving cwd, command, exit_code, tracebacks, and paths for both Snip and RTK', () => {
    const counter = new CalibratedLexicalTokenCounter();
    const pytestRaw = readFileSync(resolve(OUTPUTS_DIR, 'pytest-fail.log'), 'utf8');
    const tscRaw = readFileSync(resolve(OUTPUTS_DIR, 'tsc-fail.log'), 'utf8');
    const gitRaw = readFileSync(resolve(OUTPUTS_DIR, 'git-diff.log'), 'utf8');
    const uri = `artifact://sha256/${'a'.repeat(64)}`;

    for (const engine of ['snip', 'rtk'] as const) {
      const filter = resolveExclusiveOutputFilter({ engineFlag: engine });

      const pyRes = filter.filter({ rawText: pytestRaw, restoreUri: uri });
      expect(pyRes.transform_lineage).toBe('D3_TCP_MICRO_FOLD');
      expect(pyRes.filtered_output).toContain('cwd: C:/workspace/sample-project');
      expect(pyRes.filtered_output).toContain('command: pytest -vv tests/');
      expect(pyRes.filtered_output).toContain('exit_code: 1');
      expect(pyRes.filtered_output).toContain('PermissionError');
      expect(pyRes.filtered_output).toContain('src/auth/guard.py');
      expect(counter.count(pyRes.filtered_output, PROFILE)).toBeLessThan(
        counter.count(pytestRaw, PROFILE) * 0.2,
      );

      const tscRes = filter.filter({ rawText: tscRaw, restoreUri: uri });
      expect(tscRes.transform_lineage).toBe('D3_TCP_MICRO_FOLD');
      expect(tscRes.filtered_output).toContain('cwd: C:/workspace/sample-project');
      expect(tscRes.filtered_output).toContain('command: npx tsc --noEmit --pretty false');
      expect(tscRes.filtered_output).toContain('exit_code: 2');
      expect(tscRes.filtered_output).toContain('TS2322');
      expect(tscRes.metadata.paths.length).toBeGreaterThanOrEqual(750);
      expect(counter.count(tscRes.filtered_output, PROFILE)).toBeLessThan(
        counter.count(tscRaw, PROFILE) * 0.5,
      );

      const gitRes = filter.filter({ rawText: gitRaw, restoreUri: uri });
      expect(gitRes.transform_lineage).toBe('D3_TCP_MICRO_FOLD');
      expect(gitRes.filtered_output).toContain('cwd: C:/workspace/sample-project');
      expect(gitRes.filtered_output).toContain('command: git diff --unified=3 origin/main...HEAD');
      expect(gitRes.filtered_output).toContain('exit_code: 0');
      expect(gitRes.metadata.paths.length).toBe(260);
      expect(counter.count(gitRes.filtered_output, PROFILE)).toBeLessThan(
        counter.count(gitRaw, PROFILE) * 0.35,
      );
    }
  });
});
