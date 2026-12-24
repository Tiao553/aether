/**
 * Several hosts in one repository, duplicate deliveries, one writer and two projects. Everything runs
 * the built CLI in separate processes: `aether host install` with fake host binaries on PATH, then
 * the entries it wrote, launched the way each host launches them. Needs `npm run build` first.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runHostCommand } from '../../src/cli/commands/host.js';
import { HOOK_DEADLINE_MS } from '../../src/cli/hook-entry.js';
import { DIST_BIN, PACKAGE_ROOT, snapshotTree } from '../helpers/host-harness.js';

const HOSTS = ['claude', 'codex', 'copilot', 'antigravity'] as const;
type Host = (typeof HOSTS)[number];
type Kind = 'start' | 'prompt' | 'post' | 'compact';
type Scope = Record<'workspace_id' | 'project_id' | 'role', string>;

const WINDOWS = process.platform === 'win32';
const VERSIONS: Record<Host, readonly [binary: string, output: string]> = {
  claude: ['claude', '2.1.358'],
  codex: ['codex', 'codex-cli 0.172.0'],
  copilot: ['copilot', 'GitHub Copilot CLI 1.0.129.'],
  antigravity: ['agy', '1.6.4'],
};
const CONFIG: Record<Host, string> = {
  claude: '.claude/settings.local.json',
  codex: '.codex/hooks.json',
  copilot: '.github/hooks/aether.json',
  antigravity: '.agents/hooks.json',
};
const EVENT_NAMES: Record<Host, Partial<Record<Kind, string>>> = {
  claude: { start: 'SessionStart', prompt: 'UserPromptSubmit', post: 'PostToolUse', compact: 'PreCompact' },
  codex: { start: 'SessionStart', prompt: 'UserPromptSubmit', post: 'PostToolUse', compact: 'PreCompact' },
  copilot: { start: 'sessionStart', prompt: 'userPromptSubmitted', post: 'postToolUse', compact: 'preCompact' },
  antigravity: { start: 'SessionStart', prompt: 'PreInvocation', post: 'PostToolUse' },
};
/** Pre-existing third-party hooks, each in its own formatting. */
const THIRD_PARTY: Record<Host, string> = {
  claude: [
    '﻿{',
    '\t"permissions": { "allow": ["Bash(npm test)"] },',
    '\t"hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "notify" }] }] }',
    '}',
    '',
  ].join('\r\n'),
  codex: '{ "hooks": {\n    "Stop": [ { "hooks": [ { "type": "command", "command": "notify" } ] } ]\n} }\n',
  copilot: '{\n\t"version": 1,\n\t"hooks": { "agentStop": [{ "type": "command", "command": "notify" }] }\n}\n',
  antigravity: '{\r\n  "lint": { "PostToolUse": [{ "matcher": "x", "hooks": [{ "command": "lint" }] }] }\r\n}',
};

interface Run {
  readonly pid: number;
  /** Wall clock around the life of the process. */
  readonly life: Life;
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly elapsedMs: number;
}

interface Life {
  readonly from: number;
  readonly to: number;
}

interface Launch {
  readonly file: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly verbatim?: boolean;
}

interface Repo {
  readonly dir: string;
  readonly root: string;
  readonly home: string;
}

const tempDirs: string[] = [];

function tempDir(label: string): string {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), label)));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

function makeRepo(): Repo {
  const dir = tempDir('aether coex ç ');
  const repo = { dir, root: join(dir, 'project'), home: join(dir, 'home') };
  mkdirSync(repo.root);
  mkdirSync(repo.home);
  mkdirSync(join(dir, 'bin'));
  for (const [binary, output] of Object.values(VERSIONS)) {
    const path = join(dir, 'bin', WINDOWS ? `${binary}.cmd` : binary);
    writeFileSync(path, WINDOWS ? `@echo ${output}\r\n` : `#!/bin/sh\necho '${output}'\n`);
    if (!WINDOWS) chmodSync(path, 0o755);
  }
  return repo;
}

/** No marker of an outer agent, and a home that is not the real one. */
function hostEnv(repo: Repo, extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: repo.home, USERPROFILE: repo.home };
  for (const key of Object.keys(env)) {
    if (/^(AI_AGENT$|COPILOT_|CLAUDE|CODEX_)/i.test(key)) delete env[key];
  }
  return { ...env, ...extra };
}

/** The process cwd is outside every project unless the host itself would set one. */
function launch(repo: Repo, spec: Launch, stdin: string, env: Record<string, string> = {}): Promise<Run> {
  const start = performance.now();
  const from = Date.now();
  const child = spawn(spec.file, [...spec.args], {
    cwd: spec.cwd ?? repo.dir,
    env: hostEnv(repo, env),
    // On POSIX each launched process leads its own group, which its descendants inherit.
    detached: !WINDOWS,
    ...(spec.verbatim ? { windowsVerbatimArguments: true } : {}),
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
  child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
  child.stdin.on('error', () => {});
  child.stdin.end(stdin);
  return new Promise((done, reject) => {
    const guard = setTimeout(() => {
      child.kill();
      reject(new Error('process did not exit'));
    }, 20_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(guard);
      done({ pid: child.pid!, life: { from, to: Date.now() }, code, stdout, stderr, elapsedMs: performance.now() - start });
    });
  });
}

async function aether(repo: Repo, args: readonly string[]): Promise<Record<string, unknown>> {
  const system = WINDOWS ? join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32') : '/bin';
  const path = [join(repo.dir, 'bin'), system].join(delimiter);
  const run = await launch(repo, { file: process.execPath, args: [DIST_BIN, ...args] }, '', {
    PATH: path,
    ...(WINDOWS ? { PATHEXT: '.EXE;.CMD' } : {}),
  });
  expect([run.code, run.stderr], args.join(' ')).toEqual([0, '']);
  return JSON.parse(run.stdout) as Record<string, unknown>;
}

async function install(repo: Repo, host: Host, extra: readonly string[] = []): Promise<Scope> {
  const report = await aether(repo, ['host', 'install', '--host', host, '--root', repo.root, ...extra, '--json']);
  expect(report['host_version'], host).toBe(/\d+\.\d+\.\d+/.exec(VERSIONS[host][1])![0]);
  return report['scope'] as Scope;
}

/**
 * The same install without starting the CLI, for the tests whose subject is the hooks. It writes the
 * same entries (they point at `dist/`); only the CLI start and the version probe are skipped.
 */
async function installFast(repo: Repo, host: Host): Promise<Scope> {
  const [binary, output] = VERSIONS[host];
  const report = (await runHostCommand({ subcommand: 'install', host, root: repo.root }, PACKAGE_ROOT, {
    deps: {
      homeDir: repo.home,
      env: {},
      resolveBinary: () => join(repo.dir, 'bin', WINDOWS ? `${binary}.cmd` : binary),
      run: async () => ({ status: 0, stdout: `${output}\n`, timedOut: false }),
    },
  })) as { scope: Scope };
  return report.scope;
}

const uninstall = (repo: Repo, host: Host): Promise<unknown> =>
  aether(repo, ['host', 'uninstall', '--host', host, '--root', repo.root, '--json']);

const configPath = (repo: Repo, host: Host): string => join(repo.root, CONFIG[host]);

interface ClaudeEntry {
  readonly command: string;
  readonly args: readonly string[];
  readonly bash?: string;
  readonly powershell?: string;
}

function installed(repo: Repo, host: Host, event: string, base = repo.root): Record<string, unknown> {
  const path = base === repo.root ? configPath(repo, host) : join(base, '.claude', 'settings.json');
  const doc = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')) as Record<string, unknown>;
  if (host === 'antigravity') {
    const [first] = (doc['aether'] as Record<string, Array<Record<string, unknown>>>)[event]!;
    return (first!['hooks'] as Array<Record<string, unknown>> | undefined)?.[0] ?? first!;
  }
  const list = (doc['hooks'] as Record<string, Array<Record<string, unknown>>>)[event]!;
  const ours = list.find((item) => JSON.stringify(item).includes('"run"') || JSON.stringify(item).includes('hook run'))!;
  return (ours['hooks'] as Array<Record<string, unknown>> | undefined)?.[0] ?? ours;
}

const codexShell = WINDOWS && spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status !== 0 ? 'powershell' : 'pwsh';

/** The installed entry, launched the way the host that owns the file launches it. */
function hostLaunch(repo: Repo, host: Host, event: string, base = repo.root): Launch {
  const entry = installed(repo, host, event, base);
  if (host === 'claude') {
    const { command, args } = entry as unknown as ClaudeEntry;
    return { file: command, args };
  }
  if (host === 'copilot') return { file: entry['exec'] as string, args: entry['args'] as string[] };
  const command = entry['command'] as string;
  if (host === 'codex') {
    return WINDOWS
      ? { file: codexShell, args: ['-NoProfile', '-Command', command] }
      : { file: 'sh', args: ['-c', command] };
  }
  const cwd = join(repo.root, '.agents');
  return WINDOWS
    ? { file: process.env['ComSpec'] ?? 'cmd.exe', args: ['/s', '/c', `"${command}"`], cwd, verbatim: true }
    : { file: 'sh', args: ['-c', command], cwd };
}

/**
 * The Claude entry as Copilot reads it: `args` is ignored and the per-platform field wins over
 * `command` (CAPTURE.md of Copilot 1.0.129, "Convivência").
 */
function asCopilotReadsIt(entry: ClaudeEntry): Launch {
  const command = (WINDOWS ? entry.powershell : entry.bash) ?? entry.command;
  return WINDOWS
    ? { file: 'powershell.exe', args: ['-NoProfile', '-Command', command] }
    : { file: 'bash', args: ['-c', command] };
}

const bigText = (nonce: string): string => `${nonce}\n${'a line of build output with words\n'.repeat(700)}`;

let clock = 1_798_000_000_000;

/** One native delivery. The same object delivered twice is a duplicate; a new `id` is a new event. */
function payload(repo: Repo, host: Host, kind: Kind, session: string, id = 'x1'): Record<string, unknown> {
  const text = bigText(`NONCE-out-${host}-${session}-${id}`);
  const name = EVENT_NAMES[host][kind]!;
  if (host === 'copilot') {
    return {
      sessionId: session,
      timestamp: (clock += 1000),
      cwd: repo.root,
      ...(kind === 'start' ? { source: 'new' } : {}),
      ...(kind === 'prompt' ? { prompt: 'x' } : {}),
      ...(kind === 'compact' ? { trigger: 'manual', customInstructions: '' } : {}),
      ...(kind === 'post'
        ? {
            toolCallId: id,
            toolName: 'powershell',
            toolArgs: { command: 'make' },
            toolResult: { resultType: 'success', textResultForLlm: text },
          }
        : {}),
    };
  }
  if (host === 'antigravity') {
    const brain = join(repo.home, '.gemini', 'antigravity-cli', 'brain', session);
    const base = {
      conversationId: session,
      workspacePaths: [repo.root],
      artifactDirectoryPath: brain,
      transcriptPath: join(brain, 'transcript.jsonl'),
    };
    if (kind === 'prompt') return { ...base, invocationNum: 0, initialNumSteps: 1 };
    if (kind !== 'post') return base;
    const step = [...id].reduce((sum, c) => sum * 31 + c.charCodeAt(0), 7) % 100_000;
    const output = join(brain, '.system_generated', 'steps', String(step), 'output.txt');
    mkdirSync(dirname(output), { recursive: true });
    writeFileSync(output, text);
    return {
      ...base,
      stepIdx: step,
      toolCall: { id, name: 'run_command', args: { CommandLine: 'make' } },
      result: text,
    };
  }
  return {
    session_id: session,
    cwd: repo.root,
    hook_event_name: name,
    ...(host === 'codex' ? { turn_id: 'turn-1' } : {}),
    ...(kind === 'start' ? { source: 'startup' } : {}),
    ...(kind === 'prompt' ? { prompt: 'x' } : {}),
    ...(kind === 'compact' ? { trigger: 'manual' } : {}),
    ...(kind === 'post'
      ? {
          tool_name: 'Bash',
          tool_use_id: id,
          tool_input: { command: 'make' },
          tool_response:
            host === 'codex' ? text : { stdout: text, stderr: '', interrupted: false, isImage: false },
        }
      : {}),
  };
}

const fire = (repo: Repo, host: Host, kind: Kind, body: object, env: Record<string, string> = {}): Promise<Run> =>
  launch(repo, hostLaunch(repo, host, EVENT_NAMES[host][kind]!), JSON.stringify(body), env);

const neutral = (host: Host): string => (host === 'antigravity' ? '{}' : '');

function writeProviders(repo: Repo, scope: Scope, objective: string): void {
  const dir = join(repo.root, '.aether', 'providers');
  mkdirSync(dir, { recursive: true });
  const digest = `sha256:${'1'.repeat(64)}`;
  writeFileSync(
    join(dir, 'handoff.json'),
    JSON.stringify({
      schema: 'themis.TaskHandoff/v3',
      task_id: 'T-1',
      revision: 'v1',
      digest,
      scope,
      write_scope: ['src/'],
      objective,
      acceptance_criteria: ['works'],
      layer_hint: 'L0',
    }),
  );
  writeFileSync(
    join(dir, 'authorization.json'),
    JSON.stringify({
      schema: 'themis.TaskAuthorization/v3',
      authorization_id: 'auth-1',
      task_id: 'T-1',
      task_revision_digest: digest,
      scope,
      status: 'active',
      issued_at: '2020-01-01T00:00:00.000Z',
      expires_at: '2999-01-01T00:00:00.000Z',
    }),
  );
}

function telemetry(repo: Repo): Array<Record<string, unknown>> {
  const path = join(repo.root, '.aether', 'telemetry', 'hooks.ndjson');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

/** `host:effect` of every record, sorted. */
const effects = (records: ReadonlyArray<Record<string, unknown>>): string[] =>
  records.map((r) => `${String(r['host'])}:${String(r['effect'])}`).sort();

function query(repo: Repo, sql: string): Array<Record<string, unknown>> {
  const db = new DatabaseSync(join(repo.root, '.aether', 'aether.db'), { readOnly: true, timeout: 2000 });
  try {
    return db.prepare(sql).all() as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
}

const count = (repo: Repo, from: string): number => Number(query(repo, `SELECT COUNT(*) AS n FROM ${from}`)[0]!['n']);

describe('AT-534: Claude Code and Copilot CLI installed in the same repository', () => {
  let repo: Repo;
  let scope: Scope;
  beforeEach(async () => {
    repo = makeRepo();
    scope = await install(repo, 'claude', ['--enforce']);
    await install(repo, 'copilot');
    writeProviders(repo, scope, 'NONCE-shared');
  });

  const CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PreCompact'];

  it('the Claude entry read by Copilot exits 0, denies nothing and leaves no trace of an effect', async () => {
    const authorization = join(repo.root, '.aether', 'providers', 'authorization.json');
    writeFileSync(authorization, readFileSync(authorization, 'utf8').replace('"active"', '"revoked"'));
    await Promise.all(
      CLAUDE_EVENTS.map(async (event) => {
      const entry = installed(repo, 'claude', event) as unknown as ClaudeEntry;
      // The PascalCase payload Copilot builds for a Claude-format entry.
      const body = JSON.stringify({
        ...payload(repo, 'claude', 'post', 's-cop', `c-${event}`),
        hook_event_name: event,
      });
      const read = await launch(repo, asCopilotReadsIt(entry), body, { COPILOT_CLI: '1' });
      expect([read.code, read.stdout], `${event} as Copilot reads it`).toEqual([0, '']);
      // And should a later Copilot honour `args`, the adapter still refuses its environment.
      const whole = await launch(repo, { file: entry.command, args: entry.args }, body, { COPILOT_CLI: '1' });
      expect([whole.code, whole.stdout], `${event} with args`).toEqual([0, '']);
      }),
    );
    expect(telemetry(repo).map((r) => [r['effect'], r['reason']])).toEqual(
      CLAUDE_EVENTS.map(() => ['neutral', 'foreign_host_env']),
    );
    expect(existsSync(join(repo.root, '.aether', 'aether.db'))).toBe(false);
    expect(existsSync(join(repo.root, '.aether', 'blobs'))).toBe(false);

    // Why the per-platform fields are there: without them and without `args`, a non-zero exit denies.
    const entry = installed(repo, 'claude', 'PreToolUse') as unknown as ClaudeEntry;
    const bare = await launch(repo, { file: entry.command, args: [] }, '{"hook_event_name":"PreToolUse"}');
    expect(bare.code).not.toBe(0);
  });

  it('each event has one persistent effect and each active host gets one injection', async () => {
    /** What Copilot runs for one event: its own entry and, at the same time, the Claude one. */
    const copilot = async (kind: Kind, id = 'x1'): Promise<string> => {
      const own = payload(repo, 'copilot', kind, 'shared', id);
      const claudeFormat = payload(repo, 'claude', kind, 'shared', id);
      const entry = installed(repo, 'claude', EVENT_NAMES.claude[kind]!) as unknown as ClaudeEntry;
      const env = { COPILOT_CLI: '1' };
      const [mine, theirs, forced] = await Promise.all([
        fire(repo, 'copilot', kind, own, env),
        launch(repo, asCopilotReadsIt(entry), JSON.stringify(claudeFormat), env),
        launch(repo, { file: entry.command, args: entry.args }, JSON.stringify(claudeFormat), env),
      ]);
      expect([mine.code, theirs.code, theirs.stdout, forced.code, forced.stdout]).toEqual([0, 0, '', 0, '']);
      return mine.stdout;
    };

    const outputs = [await copilot('start'), await copilot('prompt'), await copilot('post'), await copilot('compact')];
    expect(outputs.filter((o) => o.includes('NONCE-shared'))).toHaveLength(1);
    const records = telemetry(repo);
    expect(effects(records.filter((r) => r['effect'] !== 'neutral'))).toEqual([
      'copilot:checkpoint',
      'copilot:inject',
      'copilot:observe',
      'copilot:replace_output',
    ]);
    expect(records.filter((r) => r['host'] === 'claude').map((r) => r['reason'])).toEqual(
      Array(4).fill('foreign_host_env'),
    );
    expect(query(repo, 'SELECT session_id FROM sessions')).toEqual([{ session_id: 'copilot:shared' }]);
    expect([count(repo, 'artifacts'), count(repo, 'checkpoints'), count(repo, 'hook_events')]).toEqual([1, 1, 4]);

    // A Claude Code session in the same repository reads only `.claude/` and gets its own injection.
    const mine = [
      await fire(repo, 'claude', 'start', payload(repo, 'claude', 'start', 'own')),
      await fire(repo, 'claude', 'prompt', payload(repo, 'claude', 'prompt', 'own')),
    ];
    expect(mine.map((r) => r.code)).toEqual([0, 0]);
    expect(mine.filter((r) => r.stdout.includes('NONCE-shared'))).toHaveLength(1);
    expect(count(repo, 'sessions')).toBe(2);
  }, 30_000);
});

describe('the four hosts installed in the same repository', () => {
  let repo: Repo;
  let originals: Record<string, string>;

  /** Everything in the project except Aether's own state directory. */
  const project = (): Record<string, string> =>
    Object.fromEntries(Object.entries(snapshotTree(repo.root)).filter(([path]) => !path.startsWith('.aether')));
  const bytes = (host: Host): string => readFileSync(configPath(repo, host), 'base64');
  const manifest = (host: Host): string => join(repo.root, '.aether', 'hosts', `${host}.json`);

  beforeEach(() => {
    repo = makeRepo();
    for (const host of HOSTS) {
      mkdirSync(dirname(configPath(repo, host)), { recursive: true });
      writeFileSync(configPath(repo, host), THIRD_PARTY[host]);
    }
    writeFileSync(join(repo.root, '.claude', 'settings.json'), '{ "hooks": {} }\n');
    writeFileSync(join(repo.root, '.github', 'hooks', 'other.json'), '{ "version": 1, "hooks": {} }\n');
    originals = project();
  });

  it('install order does not matter, a reinstall changes no byte, uninstalling all restores', async () => {
    const orders: ReadonlyArray<readonly Host[]> = [HOSTS, ['copilot', 'antigravity', 'codex', 'claude']];
    let first: Record<string, string> | undefined;
    for (const order of orders) {
      for (const host of order) await install(repo, host);
      const after = project();
      for (const host of HOSTS) expect(after[join(CONFIG[host])], host).not.toBe(originals[join(CONFIG[host])]);
      first ??= after;
      expect(after, order.join()).toEqual(first);

      const whole = snapshotTree(repo.root);
      for (const host of order) await install(repo, host);
      expect(snapshotTree(repo.root)).toEqual(whole);

      for (const host of order) await uninstall(repo, host);
      expect(project(), `restore after ${order.join()}`).toEqual(originals);
      expect(HOSTS.filter((host) => existsSync(manifest(host)))).toEqual([]);
    }
  }, 30_000);

  it('uninstalling one host leaves the other three byte for byte and working', async () => {
    let scope!: Scope;
    for (const host of HOSTS) scope = await installFast(repo, host);
    writeProviders(repo, scope, 'NONCE-four');
    for (const [round, gone] of HOSTS.entries()) {
      const kept = HOSTS.filter((host) => host !== gone);
      const before = kept.map((host) => [bytes(host), readFileSync(manifest(host), 'base64')]);
      await uninstall(repo, gone);
      expect(bytes(gone), gone).toBe(originals[join(CONFIG[gone])]);
      expect(existsSync(manifest(gone))).toBe(false);
      expect(kept.map((host) => [bytes(host), readFileSync(manifest(host), 'base64')])).toEqual(before);

      const runs = await Promise.all(
        kept.map((host) => fire(repo, host, 'prompt', payload(repo, host, 'prompt', `round-${round}`))),
      );
      for (const [i, run] of runs.entries()) {
        expect([run.code, run.stderr], kept[i]).toEqual([0, '']);
        expect(run.stdout, `${kept[i]} after removing ${gone}`).toContain('NONCE-four');
      }
      await installFast(repo, gone);
    }
    for (const host of HOSTS) await uninstall(repo, host);
    expect(project()).toEqual(originals);
  }, 40_000);
});

describe('AT-535 and the single writer', () => {
  let repo: Repo;
  let scope: Scope;
  beforeEach(async () => {
    repo = makeRepo();
    for (const host of HOSTS) scope = await installFast(repo, host);
    writeProviders(repo, scope, 'NONCE-dup');
  });

  const COPIES = 5;

  /** `COPIES` processes with one payload at once, then one more. Exactly one of them acts. */
  async function deliver(host: Host, kind: Kind, session: string): Promise<Run> {
    const body = payload(repo, host, kind, session);
    const before = telemetry(repo).length;
    const runs = await Promise.all(Array.from({ length: COPIES }, () => fire(repo, host, kind, body)));
    runs.push(await fire(repo, host, kind, body));
    expect(runs.map((r) => [r.code, r.stderr]), `${host} ${kind}`).toEqual(runs.map(() => [0, '']));
    const answered = runs.filter((r) => r.stdout !== neutral(host));
    expect(answered.length, `${host} ${kind} answers`).toBeLessThanOrEqual(1);
    const records = telemetry(repo).slice(before);
    expect(records.filter((r) => r['effect'] === 'duplicate'), `${host} ${kind}`).toHaveLength(COPIES);
    expect(records).toHaveLength(COPIES + 1);
    return answered[0] ?? runs[0]!;
  }

  it.each(HOSTS)('%s: a repeated delivery makes one admission, one artifact and one checkpoint', async (host) => {
    const admitted = await deliver(host, 'prompt', 'dup');
    expect(admitted.stdout).toContain('NONCE-dup');
    expect(query(repo, 'SELECT session_id, revision FROM sessions')).toEqual([
      { session_id: `${host}:dup`, revision: 1 },
    ]);
    expect(count(repo, 'projections')).toBe(1);

    await deliver(host, 'post', 'dup');
    expect(count(repo, 'artifacts')).toBe(1);

    if (EVENT_NAMES[host].compact) {
      await deliver(host, 'compact', 'dup');
      expect(count(repo, 'checkpoints')).toBe(1);
    }
    expect(query(repo, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  }, 30_000);

  it('distinct events of two hosts in parallel on one database are all kept', async () => {
    for (const [a, b] of [['claude', 'copilot'], ['codex', 'antigravity']] as const) {
      const before = telemetry(repo).length;
      const artifacts = existsSync(join(repo.root, '.aether', 'aether.db')) ? count(repo, 'artifacts') : 0;
      const deliveries = [a, b].flatMap((host) => [
        { host, kind: 'prompt' as const, id: 'p' },
        { host, kind: 'post' as const, id: 't1' },
        { host, kind: 'post' as const, id: 't2' },
        { host, kind: 'post' as const, id: 't3' },
      ]);
      const runs = await Promise.all(
        deliveries.map((d) => fire(repo, d.host, d.kind, payload(repo, d.host, d.kind, 'par', d.id))),
      );
      expect(runs.map((r) => [r.code, r.stderr])).toEqual(runs.map(() => [0, '']));
      const records = telemetry(repo).slice(before);
      expect(records).toHaveLength(deliveries.length);
      expect(records.filter((r) => ['error', 'neutral', 'duplicate'].includes(String(r['effect'])))).toEqual([]);
      expect(records.filter((r) => r['artifact_uri'] !== null)).toHaveLength(6);
      expect(count(repo, 'artifacts')).toBe(artifacts + 6);
    }
    expect(query(repo, 'SELECT session_id FROM sessions ORDER BY session_id').map((r) => r['session_id'])).toEqual(
      ['antigravity:par', 'claude:par', 'codex:par', 'copilot:par'],
    );
    expect(query(repo, "SELECT COUNT(*) AS n FROM hook_events WHERE state = 'done'")).toEqual([{ n: 16 }]);
    expect(query(repo, 'PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
  }, 30_000);
});

/** Holds an exclusive lock on the database from another process until released. */
async function lockDatabase(database: string): Promise<() => Promise<void>> {
  const script =
    "const { DatabaseSync } = require('node:sqlite');" +
    "const db = new DatabaseSync(process.argv[1]); db.exec('BEGIN EXCLUSIVE');" +
    "process.stdout.write('locked'); process.stdin.resume();";
  const child = spawn(process.execPath, ['-e', script, database], { stdio: ['pipe', 'pipe', 'ignore'] });
  await new Promise<void>((done, reject) => {
    child.stdout.once('data', () => done());
    child.once('exit', () => reject(new Error('lock holder exited')));
  });
  return () =>
    new Promise((done) => {
      child.once('close', () => done());
      child.stdin.end();
    });
}

describe('AT-519: the database is locked by another process', () => {
  it('every installed entry exits 0 with no decision in time, and a redelivery does the work', async () => {
    const repo = makeRepo();
    let scope!: Scope;
    for (const host of HOSTS) scope = await installFast(repo, host);
    writeProviders(repo, scope, 'NONCE-lock');
    await fire(repo, 'claude', 'start', payload(repo, 'claude', 'start', 'seed'));
    const bodies = HOSTS.map((host) => ({
      host,
      prompt: payload(repo, host, 'prompt', 'locked'),
      post: payload(repo, host, 'post', 'locked'),
    }));

    const release = await lockDatabase(join(repo.root, '.aether', 'aether.db'));
    const before = telemetry(repo).length;
    try {
      for (const { host, prompt, post } of bodies) {
        const runs = await Promise.all([fire(repo, host, 'prompt', prompt), fire(repo, host, 'post', post)]);
        for (const run of runs) {
          expect([run.code, run.stdout], host).toEqual([0, neutral(host)]);
          expect(run.stderr, host).toMatch(/locked|busy/i);
          // Internal deadline plus the start of the shell and of node.
          expect(run.elapsedMs, host).toBeLessThan(HOOK_DEADLINE_MS + 2000);
        }
      }
    } finally {
      await release();
    }
    expect(telemetry(repo).slice(before).map((r) => r['effect'])).toEqual(Array(8).fill('error'));
    const retried = await fire(repo, 'claude', 'post', bodies[0]!.post);
    expect(retried.stdout).toContain('artifact://sha256/');
    expect(count(repo, 'artifacts')).toBe(1);
  }, 40_000);
});

/** Every byte Aether holds or printed for a project. */
function everything(repo: Repo, runs: readonly Run[]): string {
  const state = Object.values(snapshotTree(join(repo.root, '.aether')))
    .map((content) => Buffer.from(content, 'base64').toString('utf8'))
    .join('\n');
  return [state, ...runs.map((r) => r.stdout + r.stderr)].join('\n');
}

describe('AT-536: two projects, processes started outside both', () => {
  /** Alternated in pairs, so A and B are always running at the same time. */
  async function sessions(
    a: Repo,
    b: Repo,
    run: (repo: Repo, host: Host, kind: Kind, id: string) => Promise<Run>,
    hosts: readonly Host[],
  ): Promise<readonly [Run[], Run[]]> {
    const out: [Run[], Run[]] = [[], []];
    for (const kind of ['prompt', 'post', 'compact'] as const) {
      for (const host of hosts) {
        const [first, second] = await Promise.all([run(a, host, kind, 'A'), run(b, host, kind, 'B')]);
        out[0].push(first);
        out[1].push(second);
      }
    }
    return out;
  }

  /** The same session and call ids in both, so only the project tells them apart. */
  const body = (repo: Repo, host: Host, kind: Kind, mark: string): Record<string, unknown> => {
    const made = payload(repo, host, kind, 'same');
    if (kind !== 'post') return made;
    return JSON.parse(JSON.stringify(made).replaceAll('a line of build output', `a line of build output secret-of-${mark}`)) as Record<
      string,
      unknown
    >;
  };

  function assertSeparate(a: Repo, b: Repo, runs: readonly [Run[], Run[]], hosts: number): void {
    for (const run of runs.flat()) expect([run.code, run.stderr]).toEqual([0, '']);
    const [inA, inB] = [everything(a, runs[0]), everything(b, runs[1])];
    // Positive control: each project did keep and print its own text.
    for (const [text, own, other] of [[inA, 'A', 'B'], [inB, 'B', 'A']] as const) {
      expect(text).toContain(`NONCE-project-${own}`);
      expect(text).toContain(`secret-of-${own}`);
      expect(text).not.toContain(`NONCE-project-${other}`);
      expect(text).not.toContain(`secret-of-${other}`);
    }
    for (const repo of [a, b]) {
      expect([count(repo, 'sessions'), count(repo, 'artifacts'), count(repo, 'checkpoints')]).toEqual([
        hosts,
        hosts,
        hosts,
      ]);
    }
    expect(inA).not.toContain(basename(b.dir));
    expect(inB).not.toContain(basename(a.dir));
  }

  it('project installs: nothing of one appears in the other', async () => {
    const hosts = ['claude', 'copilot'] as const;
    const [a, b] = [makeRepo(), makeRepo()];
    for (const [repo, mark] of [[a, 'A'], [b, 'B']] as const) {
      let scope!: Scope;
      for (const host of hosts) scope = await installFast(repo, host);
      writeProviders(repo, scope, `NONCE-project-${mark}`);
    }
    const runs = await sessions(a, b, (repo, host, kind, mark) => fire(repo, host, kind, body(repo, host, kind, mark)), hosts);
    assertSeparate(a, b, runs, 2);
  }, 30_000);

  it('a user install, one entry for both: the payload alone picks the project', async () => {
    const user = makeRepo();
    const report = await aether(user, ['host', 'install', '--host', 'claude', '--scope', 'user', '--json']);
    const scope = report['scope'] as Scope;
    const [a, b] = [makeRepo(), makeRepo()];
    writeProviders(a, scope, 'NONCE-project-A');
    writeProviders(b, scope, 'NONCE-project-B');
    const run = (repo: Repo, _host: Host, kind: Kind, mark: string): Promise<Run> =>
      launch(
        user,
        hostLaunch(user, 'claude', EVENT_NAMES.claude[kind]!, user.home),
        JSON.stringify(body(repo, 'claude', kind, mark)),
      );
    const runs = await sessions(a, b, run, ['claude']);
    assertSeparate(a, b, runs, 1);
    expect(existsSync(join(user.home, '.aether', 'aether.db'))).toBe(false);
  }, 30_000);
});

interface Proc {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number;
  /** Creation time; null on POSIX, where pids are handed out in sequence and not reused at once. */
  readonly born: number | null;
}

function processTable(): Proc[] {
  const run = WINDOWS
    ? spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-Command',
          'Get-CimInstance Win32_Process | Where-Object { $_.Name -ne "conhost.exe" -and $_.CreationDate } | ' +
            'ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) 0 $(([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds())" }',
        ],
        { encoding: 'utf8' },
      )
    : spawnSync('ps', ['-A', '-o', 'pid=,ppid=,pgid='], { encoding: 'utf8' });
  expect(run.status).toBe(0);
  return run.stdout
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((row) => row.length >= 3)
    .map(([pid, ppid, pgid, born]) => ({ pid: pid!, ppid: ppid!, pgid: pgid!, born: born ?? null }));
}

/** Live processes carrying `marker` in their environment (Linux only; a reparented child keeps it). */
function marked(marker: string): number[] {
  if (!existsSync('/proc/self/environ')) return [];
  return readdirSync('/proc')
    .filter((pid) => /^\d+$/.test(pid))
    .filter((pid) => {
      try {
        return readFileSync(`/proc/${pid}/environ`, 'utf8').includes(marker);
      } catch {
        return false;
      }
    })
    .map(Number);
}

/** Room for the difference between the clock reading here and the creation time of the system. */
const CLOCK_SLACK_MS = 250;

/**
 * Live processes left by any of `roots`. Windows keeps the id of a dead parent, so its children are
 * found after the fact; a pid only counts when the creation time fits the life of the root, since
 * Windows hands a free pid to the next process. Elsewhere orphans are reparented and are found by
 * process group and environment.
 */
function leftovers(roots: ReadonlyMap<number, Life>, marker: string): number[] {
  const family = new Map(roots);
  const found = new Set<number>();
  const table = processTable();
  const within = (born: number | null, from: number, to: number): boolean =>
    born === null || (born >= from - CLOCK_SLACK_MS && born <= to + CLOCK_SLACK_MS);
  for (let grew = true; grew; ) {
    grew = false;
    for (const { pid, ppid, pgid, born } of table) {
      if (found.has(pid)) continue;
      const self = roots.get(pid);
      const parent = family.get(ppid) ?? family.get(pgid);
      // The root itself still alive, or something born while its parent lived.
      if (!(self && within(born, self.from, self.from)) && !(parent && within(born, parent.from, parent.to))) continue;
      found.add(pid);
      family.set(pid, { from: born ?? 0, to: Number.MAX_SAFE_INTEGER });
      grew = true;
    }
  }
  return [...new Set([...found, ...marked(marker)])];
}

describe('AT-540: no resident process and no new dependency', () => {
  it('after each installed entry exits, no process it started is alive', async () => {
    const repo = makeRepo();
    let scope!: Scope;
    for (const host of HOSTS) scope = await installFast(repo, host);
    writeProviders(repo, scope, 'NONCE-leftover');

    // Every node process in the tree records itself, so a shell in between hides nothing.
    const log = join(repo.dir, 'pids.txt');
    const preload = join(repo.dir, 'pids.cjs');
    writeFileSync(
      preload,
      `const fs = require('node:fs'); const born = Math.round(Date.now() - process.uptime() * 1000);\n` +
        `process.on('exit', () => fs.appendFileSync(${JSON.stringify(log)}, process.pid + ' ' + born + ' ' + Date.now() + '\\n'));\n`,
    );
    const marker = `aether-leftover-${process.pid}-${Date.now()}`;
    const env = { NODE_OPTIONS: `--require "${preload.replace(/\\/g, '/')}"`, AETHER_TEST_MARKER: marker };

    const roots = new Map<number, Life>();
    for (const host of HOSTS) {
      for (const kind of ['prompt', 'post'] as const) {
        const run = await fire(repo, host, kind, payload(repo, host, kind, 'left'), env);
        expect([run.code, run.stderr], `${host} ${kind}`).toEqual([0, '']);
        roots.set(run.pid, run.life);
      }
    }
    const nodes = readFileSync(log, 'utf8').split('\n').filter(Boolean);
    expect(nodes.length).toBeGreaterThanOrEqual(8);
    for (const line of nodes) {
      const [pid, from, to] = line.split(' ').map(Number);
      // A launched root keeps its own life: it was measured around the whole process.
      if (!roots.has(pid!)) roots.set(pid!, { from: from!, to: to! });
    }
    expect(leftovers(roots, marker)).toEqual([]);

    // The detector does see a process that outlives its parent.
    const parent = await launch(
      repo,
      {
        file: process.execPath,
        // Not the sandbox: the control must not hold the directory the cleanup removes.
        cwd: tmpdir(),
        args: [
          '-e',
          "const c = require('node:child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)']," +
            " { detached: process.platform === 'win32', stdio: 'ignore' }); c.unref(); process.stdout.write(String(c.pid));",
        ],
      },
      '',
      { AETHER_TEST_MARKER: `${marker}-control` },
    );
    const orphan = Number(parent.stdout);
    try {
      expect(leftovers(new Map([[parent.pid, parent.life]]), `${marker}-control`)).toContain(orphan);
    } finally {
      process.kill(orphan);
    }
  }, 40_000);

  it('package.json still has the same four production dependencies', () => {
    const json = JSON.parse(readFileSync(join(PACKAGE_ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(json.dependencies).sort()).toEqual(['ajv', 'ajv-formats', 'web-tree-sitter', 'yaml']);
  });
});
