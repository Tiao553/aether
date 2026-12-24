/** `scripts/e2e-hosts.mjs` with a fake host executor: no host and no model is ever called. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
interface Ctx {
  readonly root: string;
}
interface Check {
  readonly name: string;
  readonly ok: boolean;
  readonly event?: string;
  readonly proof?: string;
}
interface Step {
  readonly name: string;
  readonly free?: boolean;
  invoke(ctx: Ctx): object;
  verify(ctx: Ctx, result: Result): { performed?: boolean; checks: Check[] };
}
interface Scenario {
  readonly host: string;
  readonly pilot?: boolean;
  version(): string;
  prepare(): void;
  readonly steps: Step[];
}
interface Proof {
  readonly host: string;
  readonly ok: boolean;
  readonly before?: string;
  readonly after?: string;
  readonly installed?: string;
  readonly reinstalled?: string;
}
interface Run {
  readonly exitCode: number;
  readonly summary: {
    readonly changed: string[];
    readonly inRepository: string[];
    readonly hosts: Array<{ host: string; status: string; ok: boolean; calls: number; line: string }>;
  };
}
interface Module {
  readonly HOSTS: string[];
  runHosts(options: object): Promise<Run>;
  plannedHosts(host?: string): string[];
  parseArgs(argv: string[]): { installProof: boolean; host?: string };
  installProof(host: string): Proof;
  formatProof(proof: Proof): string;
  repositoryHooks(root: string): string[];
}

let e2e: Module;
let dir: string;
let printed: string[];

beforeAll(async () => {
  e2e = (await import(pathToFileURL(join(resolvePackageRoot(), 'scripts', 'e2e-hosts.mjs')).href)) as Module;
});
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'aether-e2e-hosts-test-'));
  mkdirSync(join(dir, 'home'));
  mkdirSync(join(dir, 'repo'));
  printed = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const ok: Result = { status: 0, stdout: 'done', stderr: '', timedOut: false };
const loginError: Result = { status: 1, stdout: '', stderr: 'Error: not logged in', timedOut: false };

interface Fake {
  /** What the fake host answers. Default: success. */
  readonly result?: Result;
  readonly steps?: number;
  readonly proof?: string;
  /** Runs inside the fake model call. */
  readonly during?: (ctx: Ctx) => void;
}

/** Spawned host names, in order. */
async function run(fakes: Record<string, Fake> = {}, options: object = {}) {
  const spawned: string[] = [];
  const scenarios = Object.fromEntries(
    e2e.HOSTS.map((host) => [
      host,
      async (): Promise<Scenario> => ({
        host,
        pilot: host === 'claude',
        version: () => `9.9.9-${host}`,
        prepare: () => {},
        steps: Array.from({ length: fakes[host]?.steps ?? 1 }, (_, i) => ({
          name: `call${i + 1}`,
          invoke: () => ({ host }),
          verify: (_ctx: Ctx, result: Result) => ({
            checks: [{ name: 'effect', ok: result.status === 0, event: 'post.tool', proof: fakes[host]?.proof ?? 'model' }],
          }),
        })),
      }),
    ]),
  );
  const result = await e2e.runHosts({
    scenarios,
    exec: async (spec: { host: string }, meta: { ctx: Ctx }) => {
      spawned.push(spec.host);
      fakes[spec.host]?.during?.(meta.ctx);
      return fakes[spec.host]?.result ?? ok;
    },
    proof: (host: string) => ({ host, ok: true, before: 'a', installed: 'b', reinstalled: 'b', after: 'a' }),
    print: (line: string) => printed.push(line),
    logDir: join(dir, 'logs'),
    home: join(dir, 'home'),
    repoRoot: join(dir, 'repo'),
    ...options,
  });
  return { ...result, spawned };
}

const lineOf = (host: string): string => printed.find((l) => l.startsWith(`${host} | version`)) ?? '';

describe('one line per host (AT-542)', () => {
  it('runs claude first, then one host at a time, and prints what report.json says', async () => {
    const telemetry = (ctx: Ctx): void => {
      mkdirSync(join(ctx.root, '.aether', 'telemetry'), { recursive: true });
      writeFileSync(
        join(ctx.root, '.aether', 'telemetry', 'hooks.ndjson'),
        `${JSON.stringify({ host: 'copilot', event: 'post.tool', effect: 'replace_output' })}\n`,
      );
    };
    const { exitCode, spawned } = await run({
      claude: { steps: 2 },
      copilot: { proof: 'host-stub', during: telemetry },
    });
    expect(exitCode).toBe(0);
    expect(spawned).toEqual(['claude', 'claude', 'codex', 'copilot', 'antigravity']);
    expect(lineOf('claude')).toBe(
      'claude | version 9.9.9-claude | events: post.tool[model] | effects: none | checks 4/4 | model calls 2/3 | PASS',
    );
    // A stubbed proof stays labelled, and the effect comes from the telemetry of the run.
    expect(lineOf('copilot')).toContain('events: post.tool[host-stub] | effects: post.tool=replace_output |');
    const report = JSON.parse(readFileSync(join(dir, 'logs', 'codex', 'report.json'), 'utf8')) as { version: string };
    expect(lineOf('codex')).toContain(report.version);
    expect(printed.filter((l) => l.includes('| install-proof |'))).toHaveLength(4);
    expect(existsSync(join(dir, 'logs', 'summary.json'))).toBe(true);
  });

  it('a claude failure stops the other hosts before any model call', async () => {
    const { exitCode, spawned, summary } = await run({ claude: { result: { ...ok, status: 1 } } });
    expect(exitCode).toBe(1);
    expect(new Set(spawned)).toEqual(new Set(['claude']));
    expect(summary.hosts.map((h) => h.status)).toEqual(['FAIL', 'NOT_TESTED', 'NOT_TESTED', 'NOT_TESTED']);
  });

  it('--host runs the pilot first, and claude alone when asked for claude', async () => {
    expect(e2e.plannedHosts('copilot')).toEqual(['claude', 'copilot']);
    expect((await run({}, { host: 'claude' })).spawned).toEqual(['claude']);
    expect((await run({}, { host: 'antigravity' })).spawned).toEqual(['claude', 'antigravity']);
    expect(() => e2e.plannedHosts('opencode')).toThrow(/--host/);
    expect(() => e2e.parseArgs(['--max-calls', '9'])).toThrow(/unknown/);
    expect(() => e2e.parseArgs(['--host'])).toThrow(/incomplete/);
  });

  it('refuses a log directory inside the repository', async () => {
    await expect(run({}, { logDir: join(dir, 'repo', 'logs') })).rejects.toThrow(/outside the repository/);
  });
});

describe('call ceiling (AT-543)', () => {
  it('spawns a host that always fails at most 3 times per execution', async () => {
    const failing: Fake = { steps: 6, result: loginError };
    const { spawned, summary } = await run({ claude: { steps: 3 }, codex: failing, copilot: { steps: 6 } });
    for (const host of e2e.HOSTS) expect(spawned.filter((h) => h === host).length).toBeLessThanOrEqual(3);
    for (const host of summary.hosts) expect(host.calls).toBe(spawned.filter((h) => h === host.host).length);
    // Six passing steps on copilot: three run, and what did not fit under the ceiling is not a pass.
    expect(spawned.filter((h) => h === 'copilot')).toHaveLength(3);
    expect(summary.hosts.find((h) => h.host === 'copilot')?.status).toBe('INCONCLUSIVE');
  });
});

describe('experimental and exit code (AT-544)', () => {
  it('a login error twice makes a non-pilot host experimental, with the cause, and exit 0', async () => {
    const { exitCode, spawned } = await run({ codex: { result: loginError } });
    expect(spawned.filter((h) => h === 'codex')).toHaveLength(2);
    expect(lineOf('codex')).toContain('| experimental: not logged in');
    expect(exitCode).toBe(0);
  });

  it('the same error on claude is a failure', async () => {
    const { exitCode } = await run({ claude: { result: loginError } });
    expect(exitCode).toBe(1);
    expect(lineOf('claude')).toMatch(/\| FAIL$/);
  });

  it('a wrong effect is a defect: FAIL and exit 1', async () => {
    const { exitCode } = await run({ antigravity: { result: { ...ok, status: 1 } } });
    expect(exitCode).toBe(1);
    expect(lineOf('antigravity')).toContain('(failed: effect)');
  });
});

describe('order evidence and global files (AT-545, AT-546)', () => {
  it('fails when a global hook file changes, and prints both digests', async () => {
    const { exitCode, summary } = await run({
      codex: {
        during: () => {
          mkdirSync(join(dir, 'home', '.codex'), { recursive: true });
          writeFileSync(join(dir, 'home', '.codex', 'hooks.json'), '{}');
        },
      },
    });
    expect(exitCode).toBe(1);
    expect(summary.changed).toEqual(['.codex/hooks.json']);
    expect(printed.join('\n')).toMatch(/\.codex\/hooks\.json: ABSENT -> [0-9a-f]{64} CHANGED/);
    expect(printed.join('\n')).toContain('.claude/settings.json: ABSENT -> ABSENT equal');
    expect(printed.join('\n')).not.toContain('{}');
  });

  it('fails when an Aether hook exists inside the repository', async () => {
    mkdirSync(join(dir, 'repo', '.claude'));
    const settings = join(dir, 'repo', '.claude', 'settings.local.json');
    // A permission rule that quotes the command is not a hook.
    writeFileSync(settings, JSON.stringify({ permissions: { allow: ['Bash(aether hook run --host claude)'] } }));
    expect(e2e.repositoryHooks(join(dir, 'repo'))).toEqual([]);
    writeFileSync(settings, JSON.stringify({ hooks: { Stop: [{ args: ['bin.js', 'hook', 'run', '--host', 'claude'] }] } }));
    const { exitCode, summary } = await run();
    expect(exitCode).toBe(1);
    expect(summary.inRepository).toEqual(['.claude/settings.local.json']);
  });
});

describe('install proof with the built binary (needs dist/)', () => {
  it.each(['claude', 'codex', 'copilot', 'antigravity'])(
    '%s: same bytes on reinstall, original back on uninstall, third-party kept',
    (host) => {
      const proof = e2e.installProof(host);
      expect(proof).toMatchObject({ host, ok: true, preserved: true, idempotent: true, planWroteNothing: true });
      expect(proof.after).toBe(proof.before);
      expect(proof.reinstalled).toBe(proof.installed);
      expect(proof.installed).not.toBe(proof.before);
      expect(e2e.formatProof(proof)).toMatch(/\| PASS$/);
    },
    60_000,
  );
});
