/** Claude translator and installer against the native 2.1.358 captures. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/claude/index.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type {
  HookResponse,
  InstallContext,
  NormalizedHookEvent,
} from '../../src/ports/host-bridge.js';

const ROOT = resolvePackageRoot();
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'hosts', 'claude', '2.1.358');
const { translator, installer, capabilities } = hostAdapter;
const IO = { env: {}, homeDir: 'C:\\Users\\user', tmpDir: 'C:\\Temp' };

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as Record<string, unknown>;

const invocation = (payload: Record<string, unknown>) => ({ payload, nativeEventArg: null });

function normalized(name: string, env: Record<string, string> = {}): NormalizedHookEvent {
  const result = translator.normalize(invocation(fixture(name)), { ...IO, env });
  if (!result.ok) throw new Error(`${name}: ${result.reason}`);
  return result.event;
}

const render = (response: HookResponse, name: string): string =>
  translator.render(response, invocation(fixture(name)), normalized(name));

describe('claude translator (AT-523)', () => {
  it.each([
    ['SessionStart.startup', 'session.start', 'startup'],
    ['SessionStart.resume', 'session.start', 'resume'],
    ['SessionStart.compact', 'session.start', 'compact'],
    ['UserPromptSubmit', 'pre.prompt', null],
    ['PreToolUse.Bash', 'pre.tool', null],
    ['PreToolUse.Read', 'pre.tool', null],
    ['PostToolUse.Bash', 'post.tool', null],
    ['PostToolUse.Read', 'post.tool', null],
    ['PostToolUse.Bash-large', 'post.tool', null],
    ['PreCompact', 'compaction', null],
  ])('%s normalizes into a valid envelope', (name, event, source) => {
    const result = normalized(`${name}.stdin.json`);
    expect(result).toMatchObject({ event, sessionSource: source, canInject: true });
    expect(result.payloadRoot).toBe('C:\\work\\proj with space ç');
    const validator = new ContractValidator(loadSchemaRegistry(ROOT), { eagerCompile: false });
    const envelope = validator.validate('aether.HookEnvelope/v1', {
      schema: 'aether.HookEnvelope/v1',
      event_id: 'he-1',
      session_id: `claude:${result.nativeSessionId}`,
      harness_id: 'claude',
      event: result.event,
      scope: { workspace_id: 'w', project_id: 'p', role: 'r' },
      timestamp: '2026-12-24T00:00:00.000Z',
      payload: { native_event: result.nativeEvent },
    });
    expect(envelope.valid).toBe(true);
  });

  it('rejects events the adapter does not handle and the Copilot environment', () => {
    for (const name of ['Stop', 'SessionEnd', 'PostCompact', 'PostToolUseFailure.Bash']) {
      expect(translator.normalize(invocation(fixture(`${name}.stdin.json`)), IO)).toEqual({
        ok: false,
        reason: 'unsupported_event',
      });
    }
    const start = invocation(fixture('SessionStart.startup.stdin.json'));
    expect(translator.normalize(start, { ...IO, env: { COPILOT_CLI: '' } })).toEqual({
      ok: false,
      reason: 'foreign_host_env',
    });
  });

  it('never throws on hostile payloads', () => {
    const hostile: Record<string, unknown>[] = [
      {},
      { hook_event_name: 'toString', session_id: 'x' },
      { hook_event_name: 'PostToolUse' },
      { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash' },
      { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Read', tool_use_id: 't', tool_response: { file: 1 } },
      { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_use_id: 't', tool_response: [null] },
    ];
    for (const payload of hostile) {
      expect(() => translator.normalize(invocation(payload), IO)).not.toThrow();
    }
  });

  it('uses the native ids to tell deliveries apart (C-10)', () => {
    expect(normalized('PostToolUse.Bash.stdin.json')).toMatchObject({
      discriminator: 'toolu_000000000000000000000003',
      dedupWindowMs: null,
    });
    expect(normalized('UserPromptSubmit.stdin.json').dedupWindowMs).toBeNull();
    expect(normalized('PreCompact.stdin.json')).toMatchObject({
      discriminator: '00000000-0000-4000-8001-000000000001:manual',
      dedupWindowMs: 5000,
    });
    expect(normalized('SessionStart.resume.stdin.json')).toMatchObject({ discriminator: 'resume:', dedupWindowMs: 5000 });
  });
});

describe('claude tool output (AT-529, AT-530)', () => {
  it('Bash and Read are replaced; the persisted file is declared, not read', () => {
    expect(normalized('PostToolUse.Bash.stdin.json').tool?.output).toMatchObject({
      delivery: 'replace',
      inlineComplete: true,
      external: null,
      command: 'node emit-a.cjs',
      exitCode: 0,
    });
    expect(normalized('PostToolUse.Read.stdin.json').tool?.output).toMatchObject({
      delivery: 'replace',
      inlineText: 'AETHER-OR-eaf286\n',
      inlineComplete: true,
    });
    const large = normalized('PostToolUse.Bash-large.stdin.json').tool!.output!;
    expect(large.inlineComplete).toBe(false);
    expect(large.external).toMatchObject({
      allowedRoot: join(IO.homeDir, '.claude', 'projects'),
      expectedBytes: { min: 140051, max: 140051 },
      maxAgeMs: null,
    });
    expect(large.external!.path).toContain('tool-results');
    expect(large.external!.expectedHead).toContain('AETHER-BH-cf1bf3');
    const moved = normalized('PostToolUse.Bash-large.stdin.json', { CLAUDE_CONFIG_DIR: 'D:\\cfg' });
    expect(moved.tool!.output!.external!.allowedRoot).toBe(join('D:\\cfg', 'projects'));
  });

  it('other tools only ever get a pointer', () => {
    const payload = { ...fixture('PostToolUse.Bash.stdin.json'), tool_name: 'PowerShell' };
    const result = translator.normalize(invocation(payload), IO);
    expect(result.ok && result.event.tool?.output?.delivery).toBe('inject');
  });
});

describe('claude responses (AT-523, AT-528, AT-533)', () => {
  it('matches the shapes that had a native effect', () => {
    const inject = (name: string): void => {
      const expected = fixture(`${name}.stdout.json`) as { hookSpecificOutput: { additionalContext: string } };
      const text = expected.hookSpecificOutput.additionalContext;
      expect(JSON.parse(render({ kind: 'inject', text }, `${name}.stdin.json`))).toEqual(expected);
    };
    for (const name of ['SessionStart.startup', 'SessionStart.resume', 'SessionStart.compact', 'UserPromptSubmit']) {
      inject(name);
    }
    const deny = fixture('PreToolUse.Bash.stdout.json') as { hookSpecificOutput: { permissionDecisionReason: string } };
    expect(
      JSON.parse(
        render({ kind: 'deny', reason: deny.hookSpecificOutput.permissionDecisionReason }, 'PreToolUse.Bash.stdin.json'),
      ),
    ).toEqual(deny);
  });

  it('clones tool_response for Bash and Read, dropping the persisted pointer', () => {
    const bash = JSON.parse(render({ kind: 'replace_output', text: 'short' }, 'PostToolUse.Bash-large.stdin.json')) as {
      hookSpecificOutput: { updatedToolOutput: Record<string, unknown> };
    };
    expect(bash.hookSpecificOutput.updatedToolOutput).toEqual({
      stdout: 'short',
      stderr: '',
      interrupted: false,
      isImage: false,
      noOutputExpected: false,
    });
    const read = JSON.parse(render({ kind: 'replace_output', text: 'a\nb' }, 'PostToolUse.Read.stdin.json')) as {
      hookSpecificOutput: { updatedToolOutput: { type: string; file: Record<string, unknown> } };
    };
    expect(read.hookSpecificOutput.updatedToolOutput).toMatchObject({
      type: 'text',
      file: { content: 'a\nb', numLines: 2, totalLines: 2 },
    });
  });

  it('writes nothing where the host would not express it, and never on PreCompact', () => {
    expect(render({ kind: 'inject', text: 'x' }, 'PreCompact.stdin.json')).toBe('');
    expect(render({ kind: 'deny', reason: 'x' }, 'PostToolUse.Bash.stdin.json')).toBe('');
    expect(render({ kind: 'inject', text: 'x' }, 'PreToolUse.Bash.stdin.json')).toBe('');
    expect(render({ kind: 'none' }, 'SessionStart.startup.stdin.json')).toBe('');
  });

  it('declares only what was proven, and no pre.model', () => {
    expect(translator.injectionLimit).toEqual({ maxChars: 10000 });
    expect(capabilities.map((c) => [c.event, c.capability, c.blocks])).toEqual([
      ['session.start', 'INJ', false],
      ['pre.prompt', 'INJ', false],
      ['pre.tool', 'OBS', true],
      ['post.tool', 'TRF', false],
      ['compaction', 'OBS', false],
      ['pre.model', 'N/D', false],
    ]);
  });
});

describe('claude installer', () => {
  const context: InstallContext = {
    scope: 'project',
    root: '/work/proj with space ç/',
    homeDir: '/home/user',
    env: {},
    nodePath: '/usr/bin/node',
    binPath: '/opt/aether/bin.js',
    enforce: false,
  };
  const args = (extra: Partial<InstallContext>): string[] => {
    const [first] = installer.entries({ ...context, ...extra });
    return (first!.value as unknown as { hooks: [{ args: string[] }] }).hooks[0].args;
  };

  it('trims the root, adds --enforce only on request and omits --root for user scope', () => {
    expect(args({})).toEqual(['/opt/aether/bin.js', 'hook', 'run', '--host', 'claude', '--root', '/work/proj with space ç']);
    expect(args({ enforce: true }).at(-1)).toBe('--enforce');
    expect(args({ scope: 'user', root: null })).not.toContain('--root');
    expect(installer.entries(context).map((e) => e.path[1])).toEqual([
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'PostToolUse',
      'PreCompact',
    ]);
  });

  it('refuses paths Claude would expand, and filesystem roots', () => {
    for (const bad of [{ root: '/a/${HOME}' }, { binPath: '/a/${X}/bin.js' }, { root: '/' }, { root: 'C:\\' }]) {
      expect(() => installer.entries({ ...context, ...bad })).toThrow(/Unsafe/);
    }
  });

  it('targets the local project settings or the user settings', () => {
    expect(installer.configPath(context)).toBe(join(context.root!, '.claude', 'settings.local.json'));
    const user: InstallContext = { ...context, scope: 'user', root: null };
    expect(installer.configPath(user)).toBe(join('/home/user', '.claude', 'settings.json'));
    expect(installer.configPath({ ...user, env: { CLAUDE_CONFIG_DIR: '/cfg' } })).toBe(join('/cfg', 'settings.json'));
  });

  it('parses the version and validates the shape of hooks', () => {
    expect(installer.parseVersion('2.1.358 (Claude Code)\n')).toBe('2.1.358');
    expect(installer.parseVersion('unknown')).toBeNull();
    expect(installer.validateConfig({ hooks: { Stop: [] } })).toEqual([]);
    expect(installer.validateConfig({ hooks: [] })).not.toEqual([]);
    expect(installer.validateConfig({ hooks: { Stop: {} } })).not.toEqual([]);
  });

  it('holds no domain rule', () => {
    const dir = join(ROOT, 'src', 'adapters', 'hosts', 'claude');
    for (const file of readdirSync(dir)) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(/\/(domain|application)\//);
    }
  });
});

describe('claude review fixes (F2, F8, F10)', () => {
  it.each([
    ['claude-code_2-1-358_agent', '2.1.358'],
    ['claude-code_2-1-358_harness', '2.1.358'],
    ['claude-code_3-0-0', '3.0.0'],
    ['other-agent_9', null],
    ['claude-code_2-1', null],
    [undefined, null],
  ])('F2: AI_AGENT=%s gives runtime version %s', (value, version) => {
    const env: Record<string, string> = value === undefined ? {} : { AI_AGENT: value };
    expect(translator.runtimeVersion?.({ ...IO, env })).toBe(version);
  });

  const output = (payload: Record<string, unknown>) => {
    const result = translator.normalize(invocation(payload), IO);
    if (!result.ok) throw new Error(result.reason);
    return result.event.tool!.output;
  };

  it('F8: only Bash may point at a persisted file', () => {
    const large = fixture('PostToolUse.Bash-large.stdin.json');
    expect(output(large)!.external).not.toBeNull();
    expect(output({ ...large, tool_name: 'mcp__x__y' })!.external).toBeNull();
  });

  it('F9: a partial Read is only observed, a whole one is replaced', () => {
    const read = fixture('PostToolUse.Read.stdin.json');
    const response = read['tool_response'] as { file: Record<string, unknown> };
    const window = { ...response, file: { ...response.file, startLine: 101, numLines: 100, totalLines: 5000 } };
    expect(output({ ...read, tool_response: window })!.delivery).toBe('observe');
    expect(output(read)!.delivery).toBe('replace');
  });

  it('F10: an image answer is left alone', () => {
    const bash = fixture('PostToolUse.Bash.stdin.json');
    const response = { ...(bash['tool_response'] as object), isImage: true };
    expect(output({ ...bash, tool_response: response })).toBeNull();
  });
});
