/** Antigravity adapter through the real `dist/` CLI. Needs `npm run build` first. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/antigravity/index.js';
import type { HostStatus, InstallReport } from '../../src/application/host-install.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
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
  '\t"lint": { "PostToolUse": [{ "matcher": "run_command", "hooks": [{ "command": "lint.cmd" }] }] },',
  '\t"reminder": { "enabled": false, "Stop": [{ "type": "command", "command": "notify" }] }',
  '}',
  '',
].join('\r\n');

const CONVERSATION = '00000000-0000-4000-8000-00000000000a';

const common = (box: HostSandbox, event: string, conversation = CONVERSATION): Record<string, unknown> => ({
  conversationId: conversation,
  hookEventName: event,
  workspacePaths: [box.root],
  cwd: box.root,
  artifactDirectoryPath: join(box.home, '.gemini', 'antigravity-cli', 'brain', conversation),
  transcriptPath: join(box.home, '.gemini', 'antigravity-cli', 'brain', conversation, 'transcript.jsonl'),
});

const HEADER = 'Command exited with code 0.\n\nCommand output:\n';
const BIG = `HEAD-nonce\n${'filler line of output\n'.repeat(3000)}MIDDLE-nonce\n${'filler line of output\n'.repeat(3000)}TAIL-nonce\n`;
/** What the host hands to the hook for a long output: a notice and the start of the file. */
const preview = (full: string): string =>
  "The tool's output was truncated due to being too long. You can find the full output in a file at " +
  `file:///x/output.txt.\n\nHere is a preview with the middle of the output truncated:\n${full.slice(0, 10_000)}`;

/** A truncated run_command whose step file holds `full`, as the host would have written it. */
function postTool(box: HostSandbox, step: number, full: string, dir?: string): Record<string, unknown> {
  const payload = common(box, 'PostToolUse');
  const steps = join(dir ?? String(payload['artifactDirectoryPath']), '.system_generated', 'steps', String(step));
  mkdirSync(steps, { recursive: true });
  writeFileSync(join(steps, 'output.txt'), full);
  return {
    ...payload,
    ...(dir ? { artifactDirectoryPath: dir } : {}),
    stepIdx: step,
    toolCall: { id: `call_${step}`, name: 'run_command', args: { CommandLine: 'make' } },
    result: preview(full),
  };
}

const preTool = (box: HostSandbox, id: number): Record<string, unknown> => ({
  ...common(box, 'PreToolUse'),
  stepIdx: id,
  toolCall: { id: `call_${id}`, name: 'run_command', args: { CommandLine: 'dir' } },
});

const invocation = (box: HostSandbox, num: number, steps: number, conversation?: string): Record<string, unknown> => ({
  ...common(box, 'PreInvocation', conversation),
  invocationNum: num,
  initialNumSteps: steps,
});

function latencyCases(): readonly LatencyCase[] {
  const context = (stdout: string): void => expect(stdout).toContain('NONCE-latency');
  return [
    {
      nativeEvent: 'SessionStart',
      eventArg: 'SessionStart',
      effect: 'inject',
      payload: (box, attempt) => common(box, 'SessionStart', `start-${attempt}`),
      verify: context,
    },
    {
      nativeEvent: 'PreInvocation',
      eventArg: 'PreInvocation',
      effect: 'inject',
      payload: (box, attempt) => invocation(box, 0, 1, `prompt-${attempt}`),
      verify: context,
    },
    {
      nativeEvent: 'PreToolUse',
      eventArg: 'PreToolUse',
      enforce: true,
      effect: 'deny',
      prepare: (box, scope) => box.writeAuthorization(scope, { status: 'revoked' }),
      payload: (box, attempt) => preTool(box, attempt),
      verify: (stdout) => expect(stdout).toContain('"decision":"deny"'),
    },
    {
      nativeEvent: 'PostToolUse',
      eventArg: 'PostToolUse',
      effect: 'replace_output',
      payload: (box, attempt) => postTool(box, attempt, `${HEADER}attempt ${attempt}\n${BIG}`),
      verify: (stdout) => expect(stdout).toContain('original_complete: true'),
    },
  ];
}

describeHostBattery({
  adapter: hostAdapter,
  existingConfig,
  userEdit: (document) => {
    document['userAfter'] = { Stop: [{ type: 'command', command: 'mine' }] };
  },
  latency: latencyCases(),
});

/** The installed command string through the shell the host uses, from the directory of hooks.json. */
function asHost(command: string, cwd: string, stdin: string, home: string): Promise<ProcessRun> {
  const windows = process.platform === 'win32';
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
  for (const key of Object.keys(env)) if (/^(AI_AGENT$|COPILOT_|CLAUDE|CODEX_)/i.test(key)) delete env[key];
  return new Promise((done, reject) => {
    const child = windows
      ? spawn(env['ComSpec'] ?? 'cmd.exe', ['/s', '/c', `"${command}"`], { cwd, env, windowsVerbatimArguments: true })
      : spawn('sh', ['-c', command], { cwd, env });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
    child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
    child.on('error', reject);
    child.on('close', (code) => done({ code, stdout, stderr, elapsedMs: 0 }));
  });
}

interface Config {
  readonly aether: {
    readonly SessionStart: [{ command: string }];
    readonly PreInvocation: [{ command: string }];
    readonly PreToolUse?: [{ matcher: string; hooks: [{ command: string }] }];
    readonly PostToolUse: [{ matcher: string; hooks: [{ command: string }] }];
  };
}

describe('antigravity: installed hooks, executed as the host would', () => {
  let box: HostSandbox;
  let scope: ScopeRef;
  beforeEach(async () => {
    box = createHostSandbox(hostAdapter);
    scope = (await box.install()).scope;
  });
  afterEach(() => box.dispose());

  const config = (): Config['aether'] => (JSON.parse(readFileSync(box.configPath(), 'utf8')) as Config).aether;
  const commandOf = (event: keyof Config['aether']): string => {
    const [first] = config()[event]!;
    return 'hooks' in first! ? first.hooks[0].command : (first as { command: string }).command;
  };
  const fire = (event: keyof Config['aether'], payload: object): Promise<ProcessRun> =>
    asHost(commandOf(event), join(box.root, '.agents'), JSON.stringify(payload), box.home);
  const db = (sql: string): unknown[] => {
    const handle = new DatabaseSync(join(box.root, '.aether', 'aether.db'), { readOnly: true });
    try {
      return handle.prepare(sql).all();
    } finally {
      handle.close();
    }
  };
  const injected = (run: ProcessRun): string =>
    (JSON.parse(run.stdout) as { injectSteps: [{ systemMessage: { systemMessage: string } }] }).injectSteps[0]
      .systemMessage.systemMessage;

  it('AT-503: .agents/hooks.json, no PreToolUse without --enforce', () => {
    expect(box.configPath()).toBe(join(box.root, '.agents', 'hooks.json'));
    expect(Object.keys(config())).toEqual(['SessionStart', 'PreInvocation', 'PostToolUse']);
    expect(commandOf('PostToolUse')).toBe(
      `"${process.execPath}" "${DIST_BIN}" hook run --host antigravity --root "${box.root}" --event PostToolUse`,
    );
  });

  it('a foreign top-level "aether" hook is refused before anything is written', async () => {
    await box.uninstall();
    box.writeConfig('{ "aether": { "Stop": [{ "command": "mine" }] } }');
    const before = snapshotTree(box.dir);
    await expect(box.install()).rejects.toMatchObject({ exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS });
    expect(snapshotTree(box.dir)).toEqual(before);
  });

  it('AT-507: status reports capabilities, and downgrades them on another version', async () => {
    const report = await box.host<{ hosts: HostStatus[] }>({ subcommand: 'status' });
    expect(report.hosts[0]).toMatchObject({ installed: true, consistency: 'ok', verified: true, trust: { state: 'UNKNOWN' } });
    expect(report.hosts[0]!.capabilities.find((c) => c.event === 'post.tool')?.capability).toBe('TRF');
    const other = await box.host<{ hosts: HostStatus[] }>(
      { subcommand: 'status' },
      { run: async () => ({ status: 0, stdout: '2.0.0\n', timedOut: false }) },
    );
    expect(other.hosts[0]!.verified).toBe(false);
    expect(other.hosts[0]!.capabilities.map((c) => c.capability)).not.toContain('TRF');
  });

  it('AT-515/AT-522: the command runs through the host shell; neutral is {} and success is one document', async () => {
    const empty = await asHost(commandOf('SessionStart'), join(box.root, '.agents'), '', box.home);
    expect([empty.code, empty.stdout]).toEqual([0, '{}']);
    box.writeHandoff(scope, 'NONCE-agy');
    const start = await fire('SessionStart', common(box, 'SessionStart'));
    expect([start.code, start.stderr]).toEqual([0, '']);
    expect(injected(start)).toContain('NONCE-agy');
    // Already delivered: the first invocation of the same turn adds nothing.
    expect((await fire('PreInvocation', invocation(box, 0, 1))).stdout).toBe('{}');
    expect((await fire('PreInvocation', invocation(box, 1, 4))).stdout).toBe('{}');
  });

  it('a resumed conversation gets only what changed', async () => {
    box.writeHandoff(scope, 'NONCE-first');
    await fire('SessionStart', common(box, 'SessionStart'));
    expect((await fire('PreInvocation', invocation(box, 0, 19))).stdout).toBe('{}');
    box.writeHandoff(scope, 'NONCE-second', 'v2');
    const resumed = await fire('PreInvocation', invocation(box, 0, 25));
    expect(injected(resumed)).toContain('NONCE-second');
    expect(injected(resumed)).not.toContain('NONCE-first');
  });

  it('a new CHECKPOINT in the transcript reinjects once', async () => {
    box.writeHandoff(scope, 'NONCE-compact');
    await fire('SessionStart', common(box, 'SessionStart'));
    const path = String(common(box, 'PreInvocation')['transcriptPath']);
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, `${JSON.stringify({ step_index: 8, type: 'CHECKPOINT' })}\n`);
    // Mid-turn the hook only observes; the context comes back with the next prompt.
    expect((await fire('PreInvocation', invocation(box, 1, 9))).stdout).toBe('{}');
    expect(injected(await fire('PreInvocation', invocation(box, 0, 12)))).toContain('NONCE-compact');
    expect((await fire('PreInvocation', invocation(box, 0, 15))).stdout).toBe('{}');
  });

  it('AT-528: with --enforce, a revoked authorization is denied; a valid one answers {}', async () => {
    await box.install({ enforce: true });
    box.writeAuthorization(scope, { status: 'revoked' });
    const denied = await fire('PreToolUse', preTool(box, 1));
    expect(denied.code).toBe(0);
    const answer = JSON.parse(denied.stdout) as { decision: string; reason: string };
    expect(answer.decision).toBe('deny');
    expect(answer.reason).toContain('authorization_id auth-1');
    box.writeAuthorization(scope);
    expect((await fire('PreToolUse', preTool(box, 2))).stdout).toBe('{}');
  });

  it('AT-529: the step file is stored whole and restores with the same SHA-256', async () => {
    const full = `${HEADER}${BIG}`;
    const run = await fire('PostToolUse', postTool(box, 5, full));
    const shown = (JSON.parse(run.stdout) as { overwriteResult: string }).overwriteResult;
    expect(shown).not.toContain('MIDDLE-nonce');
    expect(shown).toContain('original_complete: true');
    const uri = /artifact:\/\/sha256\/[0-9a-f]{64}/.exec(shown)![0];
    expect(uri.endsWith(createHash('sha256').update(full).digest('hex'))).toBe(true);
    const restore = await box.run(
      process.execPath,
      [
        DIST_BIN, 'output', 'restore', uri, '--json',
        '--workspace', scope.workspace_id, '--project', scope.project_id,
        '--db', join(box.root, '.aether', 'aether.db'), '--blob-dir', join(box.root, '.aether', 'blobs'),
      ],
      '',
    );
    expect((JSON.parse(restore.stdout) as { content: string }).content).toBe(full);
  });

  it('AT-529: a step file outside the brain directory is never read nor hidden', async () => {
    mkdirSync(join(box.home, '.gemini', 'antigravity-cli', 'brain'), { recursive: true });
    const run = await fire('PostToolUse', postTool(box, 5, `${HEADER}${BIG}`, join(box.dir, 'elsewhere')));
    expect(run.stdout).toBe('{}');
    // The host preview is already under the offload threshold, so nothing else is stored.
    expect(box.telemetry()).toMatchObject([{ effect: 'observe', reason: 'external_outside_allowed_root' }]);
    expect(db('SELECT COUNT(*) AS n FROM artifacts')).toEqual([{ n: 0 }]);
  });

  it('AT-535: the same delivery twice has one effect', async () => {
    const payload = postTool(box, 7, `${HEADER}${BIG}`);
    const runs = [await fire('PostToolUse', payload), await fire('PostToolUse', payload)];
    expect(runs[1]!.stdout).toBe('{}');
    expect(box.telemetry().map((r) => r['effect'])).toEqual(['replace_output', 'duplicate']);
    expect(db('SELECT COUNT(*) AS n FROM artifacts')).toEqual([{ n: 1 }]);
  });

  it('cmd and sh metacharacters in the project path stay literal', async () => {
    const root = join(box.dir, "a & b ^ (c) 'd' ç");
    mkdirSync(root);
    const report = await box.host<InstallReport>({ subcommand: 'install', root });
    expect(report.action).toBe('created');
    const installed = JSON.parse(readFileSync(join(root, '.agents', 'hooks.json'), 'utf8')) as Config;
    const run = await asHost(
      installed.aether.SessionStart[0].command,
      join(root, '.agents'),
      JSON.stringify({ ...common(box, 'Unknown'), workspacePaths: [root] }),
      box.home,
    );
    expect([run.code, run.stdout]).toEqual([0, '{}']);
    // The telemetry line proves the path reached `--root` intact.
    expect(existsSync(join(root, '.aether', 'telemetry', 'hooks.ndjson'))).toBe(true);
  });
});
