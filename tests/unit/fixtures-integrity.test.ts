import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

const ROOT = resolvePackageRoot();

function estimateTokensByChars(text: string): number {
  return Math.ceil(text.length / 4);
}

describe('Fixtures integrity (AT-008)', () => {
  it('validates >= 3 large logs (>= 25,000 estimated tokens) with error/path/exit_code metadata', () => {
    const logs = [
      { file: 'tests/fixtures/outputs/pytest-fail.log', expectedExit: 'exit_code: 1', marker: 'Traceback' },
      { file: 'tests/fixtures/outputs/tsc-fail.log', expectedExit: 'exit_code: 2', marker: 'error TS2322' },
      { file: 'tests/fixtures/outputs/git-diff.log', expectedExit: 'exit_code: 0', marker: 'diff --git' },
    ];

    for (const log of logs) {
      const content = readFileSync(resolve(ROOT, log.file), 'utf8');
      expect(estimateTokensByChars(content), `${log.file} tokens`).toBeGreaterThanOrEqual(25000);
      expect(content).toContain(log.expectedExit);
      expect(content).toContain(log.marker);
      expect(content).toContain('cwd:');
    }
  });

  it('validates >= 2 deterministic session trace JSON files', () => {
    const pressure = JSON.parse(
      readFileSync(resolve(ROOT, 'tests/fixtures/sessions/session-pressure-01.json'), 'utf8'),
    ) as { trace_id: string; turns: unknown[] };
    expect(pressure.trace_id).toBe('session-pressure-01');
    expect(pressure.turns.length).toBeGreaterThanOrEqual(4);

    const revocation = JSON.parse(
      readFileSync(resolve(ROOT, 'tests/fixtures/sessions/session-revocation-02.json'), 'utf8'),
    ) as { trace_id: string; events: unknown[] };
    expect(revocation.trace_id).toBe('session-revocation-02');
    expect(revocation.events.length).toBeGreaterThanOrEqual(3);
  });
});
