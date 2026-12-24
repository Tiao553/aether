/** Copilot adapter through the real `dist/` CLI. Needs `npm run build` first. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/copilot/index.js';
import type { HostStatus } from '../../src/application/host-install.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import {
  DIST_BIN,
  createHostSandbox,
  describeHostBattery,
  type HostSandbox,
  type LatencyCase,
  type ProcessRun,
} from '../helpers/host-harness.js';

const existingConfig = [
  '﻿{',
  '\t"version": 1,',
  '\t"hooks": {',
  '\t\t"preToolUse": [{ "type": "command", "command": "third-party.sh" }],',
  '\t\t"agentStop": [{ "type": "command", "command": "notify" }]',
  '\t}',
  '}',
  '',
].join('\r\n');

let clock = 1_798_000_000_000;
const base = (box: HostSandbox, sessionId: string): Record<string, unknown> => ({
  sessionId,
  timestamp: (clock += 1000),
  cwd: box.root,
});

const bigText = (seed: string): string =>
  `HEAD-nonce ${seed}\n${'filler line of output\n'.repeat(3000)}MIDDLE-nonce\n${'filler line of output\n'.repeat(3000)}TAIL-nonce\n`;

/** What the host hands to the hook once it saved a long output to a file in the temp directory. */
function savedResult(box: HostSandbox, id: string, full: string): Record<string, unknown> {
  const path = join(box.dir, `${Date.now()}-copilot-tool-output-${id}.txt`);
  writeFileSync(path, full);
  const size = (Buffer.byteLength(full) / 1024).toFixed(1);
  return {
    resultType: 'success',
    textResultForLlm:
      `Output too large to read at once (${size} KB). Saved to: ${path}\nConsider using tools like grep.\n\n` +
      `Preview (first 500 chars):\n${full.slice(0, 500)}\n<shellId: 0 completed with exit code 0>`,
  };
}

const shell = (id: string, result?: Record<string, unknown>): Record<string, unknown> => ({
  toolCallId: id,
  toolName: 'powershell',
  toolArgs: { command: 'make' },
  ...(result ? { toolResult: result } : {}),
});

function latencyCases(): readonly LatencyCase[] {
  const context = (stdout: string): void => expect(stdout).toContain('NONCE-latency');
  return [
    {
      nativeEvent: 'sessionStart',
      eventArg: 'sessionStart',
      effect: 'inject',
      payload: (box, attempt) => ({ ...base(box, `start-${attempt}`), source: 'new' }),
      verify: context,
    },
    {
      nativeEvent: 'userPromptSubmitted',
      eventArg: 'userPromptSubmitted',
      effect: 'inject',
      payload: (box, attempt) => ({ ...base(box, `prompt-${attempt}`), prompt: 'x' }),
      verify: context,
    },
    {
      nativeEvent: 'preToolUse',
      eventArg: 'preToolUse',
      enforce: true,
      effect: 'deny',
      prepare: (box, scope) => box.writeAuthorization(scope, { status: 'revoked' }),
      payload: (box, attempt) => ({ ...base(box, 's'), ...shell(`pre-${attempt}`) }),
      verify: (stdout) => expect(stdout).toContain('"permissionDecision":"deny"'),
    },
    {
      nativeEvent: 'postToolUse',
      eventArg: 'postToolUse',
      effect: 'pointer',
      payload: (box, attempt) => ({
        ...base(box, 's'),
        ...shell(`post-${attempt}`, savedResult(box, `${attempt}`, bigText(`attempt ${attempt}`))),
      }),
      verify: (stdout) => expect(stdout).toContain('original_complete: true'),
    },
    {
      nativeEvent: 'preCompact',
      eventArg: 'preCompact',
      effect: 'checkpoint',
      prepare: async (box) => {
        await box.hook({ ...base(box, 'compact'), source: 'new' }, { eventArg: 'sessionStart' });
      },
      payload: (box) => ({ ...base(box, 'compact'), trigger: 'manual', customInstructions: '' }),
      verify: (stdout) => expect(stdout).toBe(''),
    },
  ];
}

describeHostBattery({
  adapter: hostAdapter,
  existingConfig,
  userEdit: (document) => {
    document['userAfter'] = true;
    (document['hooks'] as Record<string, unknown[]>)['agentStop']!.push({ type: 'command', command: 'mine' });
  },
  uncUserEnv: { COPILOT_HOME: '\\\\server\\share\\copilot' },
  latency: latencyCases(),
});

describe('copilot: installed hooks, executed as the host would', () => {
  let box: HostSandbox;
  let scope: ScopeRef;
  beforeEach(async () => {
    box = createHostSandbox(hostAdapter);
    scope = (await box.install()).scope;
  });
  afterEach(() => box.dispose());

  interface Entry {
    exec: string;
    args: string[];
  }
  const entry = (event: string): Entry =>
    (JSON.parse(readFileSync(box.configPath(), 'utf8')) as { hooks: Record<string, [Entry]> }).hooks[event]![0];

  const fire = (
    event: string,
    payload: Record<string, unknown> = {},
    env: Record<string, string> = {},
  ): Promise<ProcessRun> => {
    const { exec, args } = entry(event);
    return box.run(exec, args, JSON.stringify({ ...base(box, 's-1'), ...payload }), env);
  };
  const json = (run: ProcessRun): Record<string, unknown> => JSON.parse(run.stdout) as Record<string, unknown>;
  const context = (run: ProcessRun): string => String(json(run)['additionalContext']);
  const db = (sql: string): unknown[] => {
    const handle = new DatabaseSync(join(box.root, '.aether', 'aether.db'), { readOnly: true });
    try {
      return handle.prepare(sql).all();
    } finally {
      handle.close();
    }
  };

  it('AT-503: exec form with absolute node, the loader and the event name', () => {
    expect(entry('preToolUse')).toMatchObject({ exec: process.execPath });
    expect(entry('preToolUse').args.slice(2)).toEqual([
      DIST_BIN, 'hook', 'run', '--host', 'copilot', '--root', box.root, '--event', 'preToolUse',
    ]);
    expect(box.configPath()).toBe(join(box.root, '.github', 'hooks', 'aether.json'));
  });

  it('AT-515: a missing bin.js exits 0 with no output, so preToolUse never denies by accident', async () => {
    await box.install({ enforce: true });
    const { exec, args } = entry('preToolUse');
    const gone = join(box.dir, 'gone', 'bin.js');
    const broken = args.map((a) => (a === DIST_BIN ? gone : a));
    expect(broken).toContain(gone);
    const run = await box.run(exec, broken, JSON.stringify({ ...base(box, 's'), ...shell('t') }));
    expect([run.code, run.stdout, run.stderr]).toEqual([0, '', '']);
    // Without the loader the same call would exit non-zero, which Copilot reads as a deny.
    expect((await box.run(exec, broken.slice(2), '{}')).code).not.toBe(0);
  });

  it('AT-525: the prompt hook runs before sessionStart and the context arrives exactly once', async () => {
    box.writeHandoff(scope, 'NONCE-copilot');
    const prompt = await fire('userPromptSubmitted', { prompt: 'x' });
    expect(prompt.stderr).toBe('');
    expect(context(prompt)).toContain('NONCE-copilot');
    expect((await fire('sessionStart', { source: 'new' })).stdout).toBe('');
    expect((await fire('userPromptSubmitted', { prompt: 'y' })).stdout).toBe('');
  });

  it('AT-527: without --enforce a revoked authorization is only observed', async () => {
    box.writeAuthorization(scope, { status: 'revoked' });
    const run = await fire('preToolUse', shell('t-1'));
    expect([run.code, run.stdout]).toEqual([0, '']);
    expect(box.telemetry()).toMatchObject([{ effect: 'observe', authorization_id: 'auth-1' }]);
  });

  it('AT-528: with --enforce the call is denied by JSON and exit 0', async () => {
    await box.install({ enforce: true });
    box.writeAuthorization(scope, { status: 'revoked' });
    const run = await fire('preToolUse', shell('t-1'));
    expect(run.code).toBe(0);
    expect(json(run)).toMatchObject({ permissionDecision: 'deny' });
    expect(json(run)['permissionDecisionReason']).toContain('authorization_id auth-1');
  });

  it('a newer running version is not denied, whatever the manifest says', async () => {
    await box.install({ enforce: true });
    box.writeAuthorization(scope, { status: 'revoked' });
    const env = { COPILOT_CLI_RESOLVED_DIST_DIR: join(box.dir, 'pkg', 'win32-x64', '1.0.999') };
    expect((await fire('preToolUse', shell('t-1'), env)).stdout).toBe('');
    expect(box.telemetry()).toMatchObject([{ host_version: '1.0.999', effect: 'observe' }]);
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

  it('AT-529: a whole large result is replaced and restores as delivered', async () => {
    const delivered = `HEAD-nonce\n${'filler line of output\n'.repeat(400)}MIDDLE-nonce\n${'filler line of output\n'.repeat(400)}TAIL-nonce`;
    const run = await fire('postToolUse', shell('t-mid', {
      resultType: 'success',
      textResultForLlm: `${delivered}\n<shellId: 0 completed with exit code 0>`,
    }));
    const replaced = (json(run)['modifiedResult'] as { resultType: string; textResultForLlm: string });
    expect(replaced.resultType).toBe('success');
    expect(replaced.textResultForLlm).toContain('original_complete: true');
    expect(replaced.textResultForLlm).not.toContain('MIDDLE-nonce');
    expect(replaced.textResultForLlm).toContain('<shellId: 0 completed with exit code 0>');
    const uri = /artifact:\/\/sha256\/[0-9a-f]{64}/.exec(replaced.textResultForLlm)![0];
    expect(await restore(uri)).toBe(delivered);
  });

  it('AT-529: a saved output is stored whole from the host file and announced by pointer', async () => {
    const full = bigText('saved');
    const run = await fire('postToolUse', shell('t-big', savedResult(box, 'big', full)));
    expect(json(run)['modifiedResult']).toBeUndefined();
    const uri = /artifact:\/\/sha256\/[0-9a-f]{64}/.exec(context(run))![0];
    expect(uri.endsWith(createHash('sha256').update(full).digest('hex'))).toBe(true);
    expect(await restore(uri)).toBe(full);
  });

  it('AT-531/AT-532: preCompact checkpoints silently; the next prompt restores and reinjects once', async () => {
    box.writeHandoff(scope, 'NONCE-compact');
    box.writeAuthorization(scope);
    await fire('userPromptSubmitted', { prompt: 'x' });
    await fire('sessionStart', { source: 'new' });
    const compact = await fire('preCompact', { trigger: 'auto', customInstructions: '' });
    expect([compact.code, compact.stdout]).toEqual([0, '']);
    const [checkpoint] = db('SELECT checkpoint_id FROM checkpoints') as Array<{ checkpoint_id: string }>;
    const after = await fire('userPromptSubmitted', { prompt: 'y' });
    expect(context(after)).toContain('NONCE-compact');
    expect(context(after)).toContain(`checkpoint: ${checkpoint!.checkpoint_id} restored`);
    expect((await fire('userPromptSubmitted', { prompt: 'z' })).stdout).toBe('');
  });

  it('AT-535: the same delivery twice has one effect', async () => {
    const payload = { ...base(box, 's-1'), ...shell('t-dup', savedResult(box, 'dup', bigText('dup'))) };
    const { exec, args } = entry('postToolUse');
    const runs = [
      await box.run(exec, args, JSON.stringify(payload)),
      await box.run(exec, args, JSON.stringify(payload)),
    ];
    expect(runs.map((r) => r.code)).toEqual([0, 0]);
    expect(runs[1]!.stdout).toBe('');
    expect(box.telemetry().map((r) => r['effect'])).toEqual(['pointer', 'duplicate']);
    expect(db('SELECT COUNT(*) AS n FROM artifacts')).toEqual([{ n: 1 }]);
  });

  it('AT-507: status reports capabilities, and downgrades them on another version', async () => {
    const report = await box.host<{ hosts: HostStatus[] }>({ subcommand: 'status' });
    expect(report.hosts[0]).toMatchObject({ installed: true, consistency: 'ok', verified: true, trust: { state: 'UNKNOWN' } });
    expect(report.hosts[0]!.capabilities.find((c) => c.event === 'post.tool')?.capability).toBe('TRF');
    const other = await box.host<{ hosts: HostStatus[] }>(
      { subcommand: 'status' },
      { run: async () => ({ status: 0, stdout: 'GitHub Copilot CLI 2.0.0.\n', timedOut: false }) },
    );
    expect(other.hosts[0]!.verified).toBe(false);
    expect(other.hosts[0]!.capabilities.map((c) => c.capability)).not.toContain('TRF');
    expect(existsSync(box.manifestPath())).toBe(true);
  });
});
