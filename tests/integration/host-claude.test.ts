/** Claude adapter through the real `dist/` CLI. Needs `npm run build` first. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/claude/index.js';
import type { HostStatus, InstallReport } from '../../src/application/host-install.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import {
  DIST_BIN,
  createHostSandbox,
  describeHostBattery,
  type HostSandbox,
  type ProcessRun,
} from '../helpers/host-harness.js';

const existingConfig = [
  '﻿{',
  '\t"permissions": { "allow": ["Bash(npm test)"] },',
  '\t"hooks": {',
  '\t\t"PreToolUse": [{ "matcher": "Bash", "hooks": [{ "type": "command", "command": "third-party.sh" }] }],',
  '\t\t"Stop": [{ "hooks": [{ "type": "command", "command": "notify" }] }]',
  '\t}',
  '}',
  '',
].join('\r\n');

describeHostBattery({
  adapter: hostAdapter,
  existingConfig,
  userEdit: (document) => {
    document['userAfter'] = true;
    (document['hooks'] as Record<string, unknown[]>)['Stop']!.push({ hooks: [{ type: 'command', command: 'mine' }] });
  },
  uncUserEnv: { CLAUDE_CONFIG_DIR: '\\\\server\\share\\claude' },
  latency: {
    payload: (root, attempt) => ({
      hook_event_name: 'SessionStart',
      session_id: `latency-${attempt}`,
      source: 'startup',
      cwd: root,
    }),
  },
});

interface Response {
  readonly hookSpecificOutput: {
    readonly additionalContext?: string;
    readonly permissionDecision?: string;
    readonly permissionDecisionReason?: string;
    readonly updatedToolOutput?: Record<string, unknown> & { readonly stdout?: string; readonly file?: { content: string } };
  };
}

describe('claude: installed hooks, executed as the host would', () => {
  let box: HostSandbox;
  let scope: ScopeRef;
  beforeEach(async () => {
    box = createHostSandbox(hostAdapter);
    scope = (await box.install()).scope;
  });
  afterEach(() => box.dispose());

  interface Entry {
    command: string;
    args: string[];
    powershell: string;
    bash: string;
  }
  const entry = (event: string): Entry =>
    (JSON.parse(readFileSync(box.configPath(), 'utf8')) as { hooks: Record<string, [{ hooks: [Entry] }]> }).hooks[event]![0]
      .hooks[0];

  const fire = (
    event: string,
    payload: Record<string, unknown> = {},
    env: Record<string, string> = {},
  ): Promise<ProcessRun> => {
    const { command, args } = entry(event);
    const body = { session_id: 's-1', cwd: box.root, hook_event_name: event, ...payload };
    return box.run(command, args, JSON.stringify(body), env);
  };

  const answer = (run: ProcessRun): Response['hookSpecificOutput'] => (JSON.parse(run.stdout) as Response).hookSpecificOutput;
  const effects = (): unknown[] => box.telemetry().map((r) => r['effect']);
  const db = (sql: string): unknown[] => {
    const handle = new DatabaseSync(join(box.root, '.aether', 'aether.db'), { readOnly: true });
    try {
      return handle.prepare(sql).all();
    } finally {
      handle.close();
    }
  };
  const bash = (id: string): Record<string, unknown> => ({
    tool_name: 'Bash',
    tool_use_id: id,
    tool_input: { command: 'make' },
    prompt_id: 'p-1',
  });

  it('AT-503: exec form, absolute node and bin, plus the Copilot no-ops', () => {
    for (const event of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PreCompact']) {
      expect(entry(event), event).toMatchObject({
        command: process.execPath,
        args: [DIST_BIN, 'hook', 'run', '--host', 'claude', '--root', box.root],
        powershell: 'exit 0',
        bash: 'exit 0',
      });
    }
    expect(box.configPath()).toBe(join(box.root, '.claude', 'settings.local.json'));
  });

  it('AT-507: status reports capabilities, and downgrades them on another version', async () => {
    const report = await box.host<{ hosts: HostStatus[] }>({ subcommand: 'status' });
    expect(report.hosts[0]).toMatchObject({ installed: true, consistency: 'ok', verified: true, trust: { state: 'UNKNOWN' } });
    expect(report.hosts[0]!.capabilities.find((c) => c.event === 'post.tool')?.capability).toBe('TRF');
    const other = await box.host<{ hosts: HostStatus[] }>(
      { subcommand: 'status' },
      { run: async () => ({ status: 0, stdout: '2.9.0 (Claude Code)\n', timedOut: false }) },
    );
    expect(other.hosts[0]!.verified).toBe(false);
    expect(other.hosts[0]!.capabilities.map((c) => c.capability)).not.toContain('TRF');
  });

  it('AT-515/AT-522: empty stdin and unrelated events are silent; success is one JSON document', async () => {
    const { command, args } = entry('SessionStart');
    const empty = await box.run(command, args, '');
    expect([empty.code, empty.stdout]).toEqual([0, '']);
    const stop = await fire('SessionStart', { hook_event_name: 'Stop' });
    expect([stop.code, stop.stdout]).toEqual([0, '']);

    box.writeHandoff(scope, 'NONCE-claude');
    const start = await fire('SessionStart', { source: 'startup' });
    expect(start.stderr).toBe('');
    expect(JSON.stringify(JSON.parse(start.stdout))).toBe(start.stdout);
    expect(answer(start).additionalContext).toContain('NONCE-claude');
    expect((await fire('UserPromptSubmit', { prompt_id: 'p-1', prompt: 'x' })).stdout).toBe('');
  });

  it('a Copilot process running the Claude entry gets nothing and records no effect', async () => {
    box.writeHandoff(scope, 'NONCE-foreign');
    const run = await fire('SessionStart', { source: 'startup' }, { COPILOT_CLI: '1' });
    expect([run.code, run.stdout]).toEqual([0, '']);
    expect(box.telemetry()).toMatchObject([{ effect: 'neutral', reason: 'foreign_host_env' }]);
    expect(existsSync(join(box.root, '.aether', 'aether.db'))).toBe(false);
  });

  it('AT-527: without --enforce a revoked authorization is only observed', async () => {
    box.writeAuthorization(scope, { status: 'revoked' });
    const run = await fire('PreToolUse', bash('t-1'));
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
    const run = await fire('PreToolUse', bash('t-1'));
    expect(run.code).toBe(0);
    expect(answer(run)).toMatchObject({ permissionDecision: 'deny' });
    expect(answer(run).permissionDecisionReason).toContain('authorization_id auth-1');
  });

  const big = `HEAD-nonce\n${'filler line of output\n'.repeat(3000)}MIDDLE-nonce\n${'filler line of output\n'.repeat(3000)}TAIL-nonce\n`;

  const persisted = (id: string, path: string): Record<string, unknown> => ({
    ...bash(id),
    tool_response: {
      stdout: big.slice(0, 30_000),
      stderr: '',
      interrupted: false,
      isImage: false,
      persistedOutputPath: path,
      persistedOutputSize: Buffer.byteLength(big),
    },
  });

  function persist(dir: string): string {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, 'out.txt');
    writeFileSync(path, big);
    return path;
  }

  it('AT-529: the persisted file is stored whole and restores with the same SHA-256', async () => {
    const configDir = join(box.home, '.claude');
    const path = persist(join(configDir, 'projects', 'slug', 'tool-results'));
    const run = await fire('PostToolUse', persisted('t-big', path), { CLAUDE_CONFIG_DIR: configDir });
    const updated = answer(run).updatedToolOutput!;
    expect(Object.keys(updated).sort()).toEqual(['interrupted', 'isImage', 'stderr', 'stdout']);
    expect(updated.stdout).not.toContain('MIDDLE-nonce');
    expect(updated.stdout).toContain('original_complete: true');
    const uri = /artifact:\/\/sha256\/[0-9a-f]{64}/.exec(updated.stdout!)![0];
    expect(uri.endsWith(createHash('sha256').update(big).digest('hex'))).toBe(true);
    const restore = await box.run(
      process.execPath,
      [
        DIST_BIN, 'output', 'restore', uri, '--json',
        '--workspace', scope.workspace_id, '--project', scope.project_id,
        '--db', join(box.root, '.aether', 'aether.db'), '--blob-dir', join(box.root, '.aether', 'blobs'),
      ],
      '',
    );
    expect((JSON.parse(restore.stdout) as { content: string }).content).toBe(big);
  });

  it('AT-529: a persisted path outside the Claude projects directory is never read', async () => {
    const path = persist(join(box.dir, 'elsewhere'));
    const run = await fire('PostToolUse', persisted('t-out', path), { CLAUDE_CONFIG_DIR: join(box.home, '.claude') });
    expect(answer(run).updatedToolOutput!.stdout).toContain('original_complete: false');
    expect(box.telemetry()).toMatchObject([{ original_complete: false }]);
  });

  it('AT-529: Read is replaced in the shape of its own response', async () => {
    const run = await fire('PostToolUse', {
      tool_name: 'Read',
      tool_use_id: 't-read',
      tool_input: { file_path: join(box.root, 'big.txt') },
      tool_response: {
        type: 'text',
        file: { filePath: join(box.root, 'big.txt'), content: big, numLines: 6003, startLine: 1, totalLines: 6003 },
      },
    });
    const updated = answer(run).updatedToolOutput!;
    expect(updated['type']).toBe('text');
    expect(updated.file!.content).toContain('artifact_uri: artifact://sha256/');
    expect(updated.file!.content).not.toContain('MIDDLE-nonce');
  });

  it('AT-531/AT-532: PreCompact checkpoints silently; SessionStart(compact) restores and reinjects', async () => {
    box.writeHandoff(scope, 'NONCE-compact');
    box.writeAuthorization(scope);
    await fire('SessionStart', { source: 'startup' });
    const compact = await fire('PreCompact', { prompt_id: 'p-2', trigger: 'manual', custom_instructions: null });
    expect([compact.code, compact.stdout]).toEqual([0, '']);
    const [checkpoint] = db('SELECT checkpoint_id FROM checkpoints') as Array<{ checkpoint_id: string }>;
    const after = await fire('SessionStart', { source: 'compact', prompt_id: 'p-2' });
    expect(answer(after).additionalContext).toContain('NONCE-compact');
    expect(answer(after).additionalContext).toContain(`checkpoint: ${checkpoint!.checkpoint_id} restored`);
  });

  it('AT-535: the same delivery twice has one effect', async () => {
    const path = persist(join(box.home, '.claude', 'projects', 'slug'));
    const env = { CLAUDE_CONFIG_DIR: join(box.home, '.claude') };
    const runs = [
      await fire('PostToolUse', persisted('t-dup', path), env),
      await fire('PostToolUse', persisted('t-dup', path), env),
    ];
    expect(runs.map((r) => r.code)).toEqual([0, 0]);
    expect(runs[1]!.stdout).toBe('');
    expect(effects()).toEqual(['replace_output', 'duplicate']);
    expect(db('SELECT COUNT(*) AS n FROM artifacts')).toEqual([{ n: 1 }]);
  });

  it('a second install reports none', async () => {
    const report: InstallReport = await box.install();
    expect(report.action).toBe('none');
  });
});
