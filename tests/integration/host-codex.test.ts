/** Codex adapter through the real `dist/` CLI. Needs `npm run build` first. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/codex/index.js';
import type { HostStatus, InstallReport } from '../../src/application/host-install.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import {
  DIST_BIN,
  createHostSandbox,
  describeHostBattery,
  snapshotTree,
  type HostSandbox,
  type LatencyCase,
  type ProcessRun,
} from '../helpers/host-harness.js';

const existingConfig = [
  '﻿{',
  '\t"description": "third party",',
  '\t"hooks": {',
  '\t\t"PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "third-party.sh" }] }],',
  '\t\t"Stop": [{ "hooks": [{ "type": "command", "command": "notify" }] }]',
  '\t}',
  '}',
  '',
].join('\r\n');

/** What a Codex hook receives for a long output: cut by the host, with its own notice. */
const truncated = (label: string): string =>
  `Warning: truncated output (original token count: 37511)\nTotal output lines: 1502\n\nBEGIN ${label}\n` +
  `${'a line of build output with several words in it\n'.repeat(420)}…27511 tokens truncated…\n` +
  `${'a line of build output with several words in it\n'.repeat(420)}END ${label}\n`;

const payloadFor = (
  box: HostSandbox,
  session: string,
  event: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  session_id: session,
  cwd: box.root,
  hook_event_name: event,
  turn_id: 'turn-1',
  model: 'gpt-5.6-luna',
  ...extra,
});

const toolCall = (id: string, command = 'make'): Record<string, unknown> => ({
  tool_name: 'Bash',
  tool_use_id: id,
  tool_input: { command },
});

function codexLatencyCases(): readonly LatencyCase[] {
  const context = (stdout: string): void => expect(stdout).toContain('NONCE-latency');
  return [
    {
      nativeEvent: 'SessionStart',
      effect: 'inject',
      payload: (box, attempt) => payloadFor(box, `start-${attempt}`, 'SessionStart', { source: 'startup' }),
      verify: context,
    },
    {
      nativeEvent: 'UserPromptSubmit',
      effect: 'inject',
      payload: (box, attempt) => payloadFor(box, `prompt-${attempt}`, 'UserPromptSubmit', { prompt: 'x' }),
      verify: context,
    },
    {
      nativeEvent: 'PreToolUse',
      enforce: true,
      effect: 'deny',
      prepare: (box, scope) => box.writeAuthorization(scope, { status: 'revoked' }),
      payload: (box, attempt) => payloadFor(box, 's', 'PreToolUse', toolCall(`pre-${attempt}`)),
      verify: (stdout) => expect(stdout).toContain('"permissionDecision":"deny"'),
    },
    {
      nativeEvent: 'PostToolUse',
      effect: 'pointer',
      payload: (box, attempt) =>
        payloadFor(box, 's', 'PostToolUse', { ...toolCall(`post-${attempt}`), tool_response: truncated(`${attempt}`) }),
      verify: (stdout) => expect(stdout).toContain('original_complete: false'),
    },
    {
      nativeEvent: 'PreCompact',
      effect: 'checkpoint',
      prepare: async (box) => {
        await box.hook(payloadFor(box, 'compact', 'SessionStart', { source: 'startup' }));
      },
      payload: (box, attempt) =>
        payloadFor(box, 'compact', 'PreCompact', { turn_id: `c-${attempt}`, trigger: 'auto' }),
      verify: (stdout) => expect(stdout).toBe(''),
    },
    {
      nativeEvent: 'PreModelRequest',
      effect: 'observe',
      payload: (box, attempt) =>
        payloadFor(box, 's', 'PreModelRequest', { request_id: `r-${attempt}`, kind: 'sampling' }),
      verify: (stdout) => expect(stdout).toBe(''),
    },
  ];
}

/** What `codex --version` prints; the fake host binary of the harness answers with it. */
const VERSION_OUTPUT = 'codex-cli 0.172.0';

describeHostBattery({
  version: VERSION_OUTPUT,
  adapter: hostAdapter,
  existingConfig,
  userEdit: (document) => {
    document['description'] = 'edited by the user';
    (document['hooks'] as Record<string, unknown[]>)['Stop']!.push({ hooks: [{ type: 'command', command: 'mine' }] });
  },
  uncUserEnv: { CODEX_HOME: '\\\\server\\share\\codex' },
  latency: codexLatencyCases(),
});

/** The shells Codex hands the command string to. */
const SHELLS: ReadonlyArray<readonly [string, readonly string[]]> =
  process.platform === 'win32'
    ? [
        ['pwsh', ['-NoProfile', '-Command']],
        ['powershell', ['-NoProfile', '-Command']],
      ].filter(([shell]) => spawnSync(shell as string, ['-NoProfile', '-Command', 'exit 0']).status === 0) as Array<
        [string, string[]]
      >
    : [['sh', ['-c']]];

describe('codex: the installed command through the real shell', () => {
  it.each(SHELLS)('%s passes paths with spaces, accents and metacharacters through unchanged', (shell, flags) => {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether codex quote ')));
    try {
      const odd = join(dir, "d' & (x) ç ã ; , ^ ! # @ {y}");
      mkdirSync(odd);
      const bin = join(odd, 'argv.js');
      writeFileSync(bin, 'process.stdout.write(JSON.stringify(process.argv.slice(1)));\n');
      const [entry] = hostAdapter.installer.entries({
        scope: 'project',
        root: odd,
        homeDir: dir,
        env: {},
        nodePath: process.execPath,
        binPath: bin,
        enforce: true,
      });
      const { command } = (entry!.value as unknown as { hooks: [{ command: string }] }).hooks[0];
      const run = spawnSync(shell, [...flags, command], { encoding: 'utf8', cwd: dir });
      expect(run.stderr).toBe('');
      expect(JSON.parse(run.stdout)).toEqual([bin, 'hook', 'run', '--host', 'codex', '--root', odd, '--enforce']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

interface Response {
  readonly hookSpecificOutput: {
    readonly additionalContext?: string;
    readonly permissionDecision?: string;
    readonly permissionDecisionReason?: string;
  };
}

describe('codex: installed hooks, executed as the host would', () => {
  let box: HostSandbox;
  let scope: ScopeRef;
  beforeEach(async () => {
    box = createHostSandbox(hostAdapter, { version: VERSION_OUTPUT });
    scope = (await box.install()).scope;
  });
  afterEach(() => box.dispose());

  const command = (event: string): string =>
    (
      JSON.parse(readFileSync(box.configPath(), 'utf8')) as {
        hooks: Record<string, [{ hooks: [{ command: string }] }]>;
      }
    ).hooks[event]![0].hooks[0].command;

  /** Runs exactly the installed string, the way Codex does. */
  const fire = (event: string, extra: Record<string, unknown> = {}): Promise<ProcessRun> => {
    const [shell, flags] = SHELLS[0]!;
    return box.run(shell, [...flags, command(event)], JSON.stringify(payloadFor(box, 's-1', event, extra)));
  };

  const answer = (run: ProcessRun): Response['hookSpecificOutput'] =>
    (JSON.parse(run.stdout) as Response).hookSpecificOutput;
  const db = (sql: string): unknown[] => {
    const handle = new DatabaseSync(join(box.root, '.aether', 'aether.db'), { readOnly: true });
    try {
      return handle.prepare(sql).all();
    } finally {
      handle.close();
    }
  };

  it('AT-503: one command string per event, and nothing else at the top level', () => {
    const document = JSON.parse(readFileSync(box.configPath(), 'utf8')) as Record<string, unknown>;
    expect(Object.keys(document)).toEqual(['hooks']);
    // Windows: node by full path, so that cmd.exe cannot take one from the project.
    const node =
      process.platform === 'win32' ? `${process.execPath.slice(0, 3)}"${process.execPath.slice(3)}"` : 'node';
    expect(command('SessionStart')).toBe(`${node} "${DIST_BIN}" hook run --host codex --root "${box.root}"`);
    expect(box.configPath()).toBe(join(box.root, '.codex', 'hooks.json'));
  });

  it('a path that cannot be quoted, or an unknown top-level key, fails with exit 2 and writes nothing', async () => {
    const bad = join(box.dir, 'bad $dir');
    mkdirSync(bad);
    const before = snapshotTree(box.dir);
    await expect(box.install({ root: bad })).rejects.toMatchObject({ exitCode: 2 });
    expect(snapshotTree(box.dir)).toEqual(before);
    box.writeConfig('{ "hooks": {}, "owner": "x" }');
    const edited = snapshotTree(box.dir);
    await expect(box.install()).rejects.toMatchObject({ exitCode: 2 });
    expect(snapshotTree(box.dir)).toEqual(edited);
  });

  it('AT-515/AT-522: empty stdin and unrelated events are silent; success is one JSON document', async () => {
    const [shell, flags] = SHELLS[0]!;
    const empty = await box.run(shell, [...flags, command('SessionStart')], '');
    expect([empty.code, empty.stdout]).toEqual([0, '']);
    const stop = await fire('SessionStart', { hook_event_name: 'Stop' });
    expect([stop.code, stop.stdout]).toEqual([0, '']);

    box.writeHandoff(scope, 'NONCE-codex');
    const start = await fire('SessionStart', { source: 'startup' });
    expect(start.stderr).toBe('');
    expect(answer(start).additionalContext).toContain('NONCE-codex');
    expect((await fire('UserPromptSubmit', { prompt: 'x' })).stdout).toBe('');
  });

  it('AT-507: status reports pending, trusted or UNKNOWN, and downgrades another version', async () => {
    const status = async (version: string, trust: string | null): Promise<HostStatus> => {
      const run = async (_command: string, args: readonly string[]) => {
        if (args.includes('--version')) return { status: 0, stdout: `codex-cli ${version}\n`, timedOut: false };
        const hooks = Array.from({ length: 6 }, () => ({
          eventName: 'e',
          sourcePath: box.configPath(),
          command: command('SessionStart'),
          enabled: true,
          trustStatus: trust,
        }));
        const stdout = trust === null ? '' : `${JSON.stringify({ id: 2, result: { data: [{ hooks }] } })}\n`;
        return { status: null, stdout, timedOut: trust === null };
      };
      const report = await box.host<{ hosts: HostStatus[] }>({ subcommand: 'status' }, { run });
      return report.hosts[0]!;
    };
    const pending = await status('0.172.0', 'untrusted');
    expect(pending).toMatchObject({ installed: true, consistency: 'ok', verified: true, trust: { state: 'pending' } });
    expect(pending.warnings.join('\n')).toContain('approve');
    expect(pending.capabilities.find((c) => c.event === 'post.tool')?.capability).toBe('INJ');
    expect((await status('0.172.0', 'trusted')).trust.state).toBe('trusted');
    const other = await status('0.200.0', null);
    expect(other).toMatchObject({ verified: false, trust: { state: 'UNKNOWN' } });
    expect(other.capabilities.map((c) => c.capability)).not.toContain('INJ');
  });

  it('AT-527: without --enforce a revoked authorization is only observed', async () => {
    box.writeAuthorization(scope, { status: 'revoked' });
    const run = await fire('PreToolUse', toolCall('t-1'));
    expect([run.code, run.stdout]).toEqual([0, '']);
    expect(box.telemetry()).toMatchObject([{ effect: 'observe', authorization_id: 'auth-1' }]);
  });

  it.each([
    ['revoked', { status: 'revoked' }],
    ['expired', { expires_at: '2020-01-02T00:00:00.000Z' }],
    ['out of scope', { scope: { workspace_id: 'other', project_id: 'p', role: 'builder' } }],
  ])('AT-528: with --enforce, %s authorization is denied by JSON and exit 0', async (_name, overrides) => {
    await box.install({ enforce: true });
    box.writeAuthorization(scope, overrides);
    const run = await fire('PreToolUse', toolCall('t-1'));
    expect(run.code).toBe(0);
    expect(answer(run)).toMatchObject({ permissionDecision: 'deny' });
    expect(answer(run).permissionDecisionReason).toContain('authorization_id auth-1');
  });

  const restore = async (uri: string): Promise<string> => {
    const run = await box.run(
      process.execPath,
      [
        DIST_BIN, 'output', 'restore', uri, '--json',
        '--workspace', scope.workspace_id, '--project', scope.project_id,
        '--db', join(box.root, '.aether', 'aether.db'), '--blob-dir', join(box.root, '.aether', 'blobs'),
      ],
      '',
    );
    return (JSON.parse(run.stdout) as { content: string }).content;
  };

  it('AT-529: what the hook received is stored and restores with the same SHA-256, marked incomplete', async () => {
    const received = truncated('same-ç');
    const run = await fire('PostToolUse', { ...toolCall('t-big'), tool_response: received });
    expect(run.stdout).not.toContain('"decision"');
    const context = answer(run).additionalContext!;
    expect(context).toContain('original_complete: false');
    const uri = /artifact:\/\/sha256\/[0-9a-f]{64}/.exec(context)![0];
    expect(uri.endsWith(createHash('sha256').update(received).digest('hex'))).toBe(true);
    expect(await restore(uri)).toBe(received);
    const [record] = box.telemetry();
    expect(record).toMatchObject({ effect: 'pointer', original_complete: false });
    expect(Object.keys(record!).filter((key) => /sav|econom/i.test(key))).toEqual([]);
  });

  it('AT-529: long output the host did not cut is stored as complete', async () => {
    const whole = 'a line of build output\n'.repeat(2000);
    const run = await fire('PostToolUse', { ...toolCall('t-whole'), tool_response: whole });
    expect(answer(run).additionalContext).toContain('original_complete: true');
  });

  it('AT-531/AT-532: PreCompact checkpoints silently; SessionStart(compact) restores and reinjects', async () => {
    box.writeHandoff(scope, 'NONCE-compact');
    box.writeAuthorization(scope);
    await fire('SessionStart', { source: 'startup' });
    const compact = await fire('PreCompact', { trigger: 'auto' });
    expect([compact.code, compact.stdout]).toEqual([0, '']);
    const [checkpoint] = db('SELECT checkpoint_id FROM checkpoints') as Array<{ checkpoint_id: string }>;
    // Observe only: the pending reinjection waits for an event that takes context.
    expect((await fire('PreModelRequest', { request_id: 'r-1', kind: 'sampling' })).stdout).toBe('');
    const after = await fire('SessionStart', { source: 'compact' });
    expect(answer(after).additionalContext).toContain('NONCE-compact');
    expect(answer(after).additionalContext).toContain(`checkpoint: ${checkpoint!.checkpoint_id} restored`);
  });

  it('AT-535: the same delivery twice has one effect', async () => {
    const extra = { ...toolCall('t-dup'), tool_response: truncated('dup') };
    const runs = [await fire('PostToolUse', extra), await fire('PostToolUse', extra)];
    expect(runs.map((r) => r.code)).toEqual([0, 0]);
    expect(runs[1]!.stdout).toBe('');
    expect(box.telemetry().map((r) => r['effect'])).toEqual(['pointer', 'duplicate']);
    expect(db('SELECT COUNT(*) AS n FROM artifacts')).toEqual([{ n: 1 }]);
  });

  it('a changed host binary stops enforcement (no version in the hook environment)', async () => {
    await box.install({ enforce: true });
    box.writeAuthorization(scope, { status: 'revoked' });
    writeFileSync(box.hostBinary, 'a newer host binary');
    expect((await fire('PreToolUse', toolCall('t-1'))).stdout).toBe('');
    expect(box.telemetry()).toMatchObject([{ host_version: 'UNKNOWN', effect: 'observe' }]);
  });

  it('a second install reports none', async () => {
    const report: InstallReport = await box.install();
    expect(report.action).toBe('none');
  });
});
