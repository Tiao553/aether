/** The E2E runner with a fake host: call ceiling, classification, environment and global files. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

interface Result {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}
interface Check {
  readonly name: string;
  readonly ok: boolean;
}
interface Step {
  readonly name: string;
  readonly free?: boolean;
  invoke(): object;
  verify(ctx: { root: string }, result: Result): { performed?: boolean; checks: Check[] };
}
interface Report {
  readonly status: string;
  readonly calls: number;
  readonly experimental: { readonly cause: string } | null;
  readonly globalChanges: readonly string[];
  readonly steps: ReadonlyArray<{ readonly name: string; readonly status: string }>;
}
interface Lib {
  readonly MAX_HEADLESS_CALLS: number;
  createCallBudget(host: string): { take(): number; readonly used: number };
  cleanEnv(env: Record<string, string>): Record<string, string>;
  spawnHost(spec: {
    command: string;
    args: string[];
    turns: string[];
    turnDone(line: string): boolean;
    timeoutMs: number;
  }): Promise<Result>;
  snapshotGlobalConfigs(home: string): Record<string, string>;
  changedFiles(a: Record<string, string>, b: Record<string, string>): string[];
  formatReport(report: Report): string;
  runScenario(
    scenario: { host: string; pilot?: boolean; version(): string; prepare(): void; steps: Step[] },
    options: {
      exec: (spec: object, meta: { ctx: { root: string } }) => Promise<Result>;
      logDir: string;
      home: string;
    },
  ): Promise<Report>;
}

let lib: Lib;
let dir: string;

beforeAll(async () => {
  lib = (await import(pathToFileURL(join(resolvePackageRoot(), 'scripts', 'e2e', 'lib.mjs')).href)) as Lib;
});
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aether-e2e-lib-'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const ok: Result = { status: 0, stdout: 'done', stderr: '', timedOut: false };
const loginError: Result = { status: 1, stdout: '', stderr: 'Error: not logged in', timedOut: false };

const step = (name: string, verify: Step['verify']): Step => ({ name, invoke: () => ({}), verify });
const passes = (name: string): Step => step(name, () => ({ checks: [{ name: 'effect', ok: true }] }));
const needsSuccess = (name: string): Step =>
  step(name, (_ctx, result) => ({ checks: [{ name: 'effect', ok: result.status === 0 }] }));

async function run(steps: Step[], results: Result | (() => Result), pilot = false) {
  let spawned = 0;
  const report = await lib.runScenario(
    { host: 'claude', pilot, version: () => '1.0.0', prepare: () => {}, steps },
    {
      exec: async () => {
        spawned += 1;
        return typeof results === 'function' ? results() : results;
      },
      logDir: join(dir, 'logs'),
      home: join(dir, 'home'),
    },
  );
  return { report, spawned };
}

describe('call ceiling (AT-543)', () => {
  it('is 3 and the budget refuses the fourth call', () => {
    expect(lib.MAX_HEADLESS_CALLS).toBe(3);
    const budget = lib.createCallBudget('x');
    expect([budget.take(), budget.take(), budget.take()]).toEqual([1, 2, 3]);
    expect(() => budget.take()).toThrow(/no model call left/);
    expect(budget.used).toBe(3);
  });

  it('a host that always fails is called at most 3 times, retries included', async () => {
    const steps = ['a', 'b', 'c', 'd', 'e'].map(needsSuccess);
    for (const failure of [loginError, { ...loginError, stderr: 'boom' }]) {
      const { report, spawned } = await run(steps, failure);
      expect(spawned).toBeLessThanOrEqual(3);
      expect(report.calls).toBe(spawned);
    }
  });

  it('steps without a model do not spend the budget, and what does not fit is NOT_TESTED', async () => {
    const free: Step = { ...passes('load'), free: true };
    const { report } = await run([free, ...['a', 'b', 'c', 'd'].map(passes)], ok);
    expect(report.calls).toBe(3);
    expect(report.steps.map((s) => s.status)).toEqual(['PASS', 'PASS', 'PASS', 'PASS', 'NOT_TESTED']);
    expect(report.status).toBe('INCONCLUSIVE');
  });
});

describe('classification (AT-544)', () => {
  it('two external failures make a host experimental, with the cause', async () => {
    const { report } = await run([needsSuccess('a'), needsSuccess('b')], loginError);
    expect(report.status).toBe('EXPERIMENTAL');
    expect(report.experimental?.cause).toBe('not logged in');
    expect(report.steps.map((s) => s.status)).toEqual(['EXTERNAL', 'NOT_TESTED']);
    expect(lib.formatReport(report)).toContain('experimental: not logged in');
  });

  it('the pilot is never experimental', async () => {
    const { report } = await run([needsSuccess('a')], loginError, true);
    expect(report.status).toBe('FAIL');
    expect(report.experimental).toBeNull();
  });

  it('a wrong effect on a successful call is a defect', async () => {
    const wrong = await run([step('a', () => ({ checks: [{ name: 'effect', ok: false }] }))], ok);
    expect(wrong.report.status).toBe('FAIL');
  });

  it('an Aether error in the telemetry turns an external-looking failure into FAIL', async () => {
    const report = await lib.runScenario(
      { host: 'claude', version: () => '1.0.0', prepare: () => {}, steps: [needsSuccess('a')] },
      {
        exec: async (_spec, meta) => {
          const telemetry = join(meta.ctx.root, '.aether', 'telemetry');
          mkdirSync(telemetry, { recursive: true });
          writeFileSync(join(telemetry, 'hooks.ndjson'), '{"effect":"error","reason":"x"}\n');
          return loginError;
        },
        logDir: join(dir, 'logs-defect'),
        home: join(dir, 'home'),
      },
    );
    expect(report.status).toBe('FAIL');
    expect(report.experimental).toBeNull();
  });

  it.each(['deadline', 'commit_failed: database is locked'])('F13: %s counts as an Aether error', async (reason) => {
    const report = await lib.runScenario(
      { host: 'claude', version: () => '1.0.0', prepare: () => {}, steps: [needsSuccess('a')] },
      {
        exec: async (_spec, meta) => {
          const telemetry = join(meta.ctx.root, '.aether', 'telemetry');
          mkdirSync(telemetry, { recursive: true });
          writeFileSync(join(telemetry, 'hooks.ndjson'), `${JSON.stringify({ effect: 'neutral', reason })}\n`);
          return loginError;
        },
        logDir: join(dir, 'logs-f13'),
        home: join(dir, 'home'),
      },
    );
    expect(report.status).toBe('FAIL');
  });

  it('F13: words in the general output are not an external cause', async () => {
    const chatty = { status: 1, stdout: 'the rate limit docs mention 429 and login', stderr: '', timedOut: false };
    const { report } = await run([needsSuccess('a')], chatty);
    expect(report.status).toBe('FAIL');
    expect(report.experimental).toBeNull();
  });

  it('a model that skipped the step is INCONCLUSIVE, never PASS', async () => {
    const skipped = step('a', () => ({ performed: false, checks: [{ name: 'effect', ok: false }] }));
    expect((await run([skipped], ok)).report.status).toBe('INCONCLUSIVE');
  });
});

describe('isolation (AT-546)', () => {
  it('removes outer-agent markers and tokens from the child environment', () => {
    const env = lib.cleanEnv({
      PATH: 'p',
      CODEX_HOME: 'h',
      CLAUDECODE: '1',
      CLAUDE_CONFIG_DIR: 'c',
      AI_AGENT: 'a',
      COPILOT_CLI: '1',
      GH_TOKEN: 't',
      GITHUB_TOKEN: 't',
      CODEX_SANDBOX: 'x',
    });
    expect(Object.keys(env).sort()).toEqual(['CODEX_HOME', 'GIT_OPTIONAL_LOCKS', 'PATH']);
  });

  it('any change in a global hook file fails the run', async () => {
    const home = join(dir, 'home');
    mkdirSync(join(home, '.claude'), { recursive: true });
    const before = lib.snapshotGlobalConfigs(home);
    const { report } = await run([passes('a')], () => {
      writeFileSync(join(home, '.claude', 'settings.json'), '{}');
      return ok;
    });
    expect(report.globalChanges).toEqual(['.claude/settings.json']);
    expect(report.status).toBe('FAIL');
    expect(lib.changedFiles(before, lib.snapshotGlobalConfigs(home))).toEqual(['.claude/settings.json']);
  });
});

describe('turns', () => {
  it('writes each turn only after the previous one finished', async () => {
    const echo = "require('node:readline').createInterface({input:process.stdin}).on('line',(l)=>console.log('got '+l+'\\ndone'))";
    const result = await lib.spawnHost({
      command: process.execPath,
      args: ['-e', echo],
      turns: ['one\n', 'two\n'],
      turnDone: (line) => line === 'done',
      timeoutMs: 10_000,
    });
    expect(result).toMatchObject({ status: 0, timedOut: false });
    expect(result.stdout).toBe('got one\ndone\ngot two\ndone\n');
  });
});

describe('PreCompact observation', () => {
  it('accepts only a PreCompact report with nothing after "completed successfully"', async () => {
    const { preCompactSilent } = (await import(
      pathToFileURL(join(resolvePackageRoot(), 'scripts', 'e2e', 'claude.mjs')).href
    )) as { preCompactSilent(events: object[]): boolean };
    const report = (tail: string): object[] => [
      {
        type: 'user',
        message: {
          content: `<local-command-stdout>Compacted PreCompact [node x/bin.js hook run --host claude --root r] completed successfully${tail}</local-command-stdout>`,
        },
      },
    ];
    expect(preCompactSilent(report(''))).toBe(true);
    expect(preCompactSilent(report(': summarize differently'))).toBe(false);
    expect(preCompactSilent([])).toBe(false);
  });
});
