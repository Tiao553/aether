/** Codex translator and installer against the native 0.172.0 captures. */
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/codex/index.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type {
  HookResponse,
  InstallContext,
  NormalizedHookEvent,
  ProcessOptions,
  ProcessRunner,
} from '../../src/ports/host-bridge.js';

const ROOT = resolvePackageRoot();
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'hosts', 'codex', '0.172.0');
const { translator, installer, capabilities } = hostAdapter;
const IO = { env: {}, homeDir: 'C:\\Users\\user', tmpDir: 'C:\\Temp' };

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(FIXTURES, name), 'utf8')) as Record<string, unknown>;

const invocation = (payload: Record<string, unknown>) => ({ payload, nativeEventArg: null });

function normalizedPayload(payload: Record<string, unknown>): NormalizedHookEvent {
  const result = translator.normalize(invocation(payload), IO);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

const normalized = (name: string): NormalizedHookEvent => normalizedPayload(fixture(`${name}.stdin.json`));

const render = (response: HookResponse, name: string): string =>
  translator.render(response, invocation(fixture(`${name}.stdin.json`)), normalized(name));

describe('codex translator (AT-523)', () => {
  it.each([
    ['SessionStart', 'session.start', 'startup'],
    ['SessionStart.compact', 'session.start', 'compact'],
    ['UserPromptSubmit', 'pre.prompt', null],
    ['PreToolUse', 'pre.tool', null],
    ['PreToolUse.apply_patch', 'pre.tool', null],
    ['PostToolUse', 'post.tool', null],
    ['PostToolUse.apply_patch', 'post.tool', null],
    ['PostToolUse.nonzero_exit', 'post.tool', null],
    ['PreCompact', 'compaction', null],
    ['PreModelRequest', 'pre.model', null],
    ['PreModelRequest.foreground_compaction', 'pre.model', null],
  ])('%s normalizes into a valid envelope', (name, event, source) => {
    const result = normalized(name);
    expect(result).toMatchObject({ event, sessionSource: source, payloadRoot: 'C:\\work\\project dir' });
    const validator = new ContractValidator(loadSchemaRegistry(ROOT), { eagerCompile: false });
    const envelope = validator.validate('aether.HookEnvelope/v1', {
      schema: 'aether.HookEnvelope/v1',
      event_id: 'he-1',
      session_id: `codex:${result.nativeSessionId}`,
      harness_id: 'codex',
      event: result.event,
      scope: { workspace_id: 'w', project_id: 'p', role: 'r' },
      timestamp: '2026-12-24T00:00:00.000Z',
      payload: { native_event: result.nativeEvent },
    });
    expect(envelope.valid).toBe(true);
  });

  it('rejects the events it does not handle and never throws on hostile payloads', () => {
    for (const name of ['Stop', 'SessionEnd', 'PostCompact', 'PostModelRequest']) {
      expect(translator.normalize(invocation(fixture(`${name}.stdin.json`)), IO)).toEqual({
        ok: false,
        reason: 'unsupported_event',
      });
    }
    const hostile: Record<string, unknown>[] = [
      {},
      { hook_event_name: 'toString', session_id: 'x' },
      { hook_event_name: 'PostToolUse' },
      { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash' },
      { hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_use_id: 't', tool_response: { a: 1 } },
      { hook_event_name: 'PreModelRequest', session_id: 's', request_id: 7 },
    ];
    for (const payload of hostile) {
      expect(() => translator.normalize(invocation(payload), IO)).not.toThrow();
    }
  });

  it('uses the native ids to tell deliveries apart (C-10)', () => {
    expect(normalized('PostToolUse')).toMatchObject({
      discriminator: 'exec-0a4cc403-ef76-4914-96c8-a76119b87b48',
      dedupWindowMs: null,
    });
    expect(normalized('UserPromptSubmit')).toMatchObject({ dedupWindowMs: null });
    expect(normalized('PreModelRequest')).toMatchObject({
      discriminator: '4e31e2f7-5029-40e4-bff0-4d06fba69375',
      dedupWindowMs: null,
    });
    expect(normalized('SessionStart.compact')).toMatchObject({ discriminator: 'compact', dedupWindowMs: 5000 });
    expect(normalized('PreCompact').dedupWindowMs).toBe(5000);
  });
});

describe('codex tool output (AT-529, AT-530)', () => {
  const output = (overrides: Record<string, unknown>) =>
    normalizedPayload({ ...fixture('PostToolUse.stdin.json'), ...overrides }).tool!.output;

  it('only ever gets a pointer, and has no file to point at', () => {
    expect(output({})).toMatchObject({
      delivery: 'inject',
      external: null,
      inlineComplete: true,
      command: 'node tool.js block',
      exitCode: null,
    });
    expect(normalized('PostToolUse.apply_patch').tool?.output?.command).toBeNull();
  });

  it('marks the text the host truncated before the hook as incomplete', () => {
    for (const text of [
      'Warning: truncated output (original token count: 37511)\nTotal output lines: 1502\n\nBEGIN',
      'BEGIN\nLLL…27511 tokens truncated…LLL\nEND',
    ]) {
      expect(output({ tool_response: text })!.inlineComplete).toBe(false);
    }
    expect(output({ tool_response: 'the output was not truncated' })!.inlineComplete).toBe(true);
  });

  it('leaves a non-text result alone', () => {
    expect(output({ tool_response: { content: [] } })).toBeNull();
  });
});

describe('codex responses (AT-523, AT-528, AT-533)', () => {
  it('matches the shapes that had a native effect', () => {
    for (const name of ['SessionStart', 'SessionStart.compact', 'UserPromptSubmit', 'PostToolUse.additionalContext']) {
      const expected = fixture(`${name}.stdout.json`) as { hookSpecificOutput: { additionalContext: string } };
      const text = expected.hookSpecificOutput.additionalContext;
      const stdin = name === 'PostToolUse.additionalContext' ? 'PostToolUse.additionalContext' : name;
      expect(JSON.parse(render({ kind: 'inject', text }, stdin))).toEqual(expected);
    }
    const deny = fixture('PreToolUse.stdout.json') as { hookSpecificOutput: { permissionDecisionReason: string } };
    const reason = deny.hookSpecificOutput.permissionDecisionReason;
    expect(JSON.parse(render({ kind: 'deny', reason }, 'PreToolUse'))).toEqual(deny);
  });

  it('never blocks a finished tool call, and stays silent where nothing can be said', () => {
    expect(render({ kind: 'replace_output', text: 'x' }, 'PostToolUse')).toBe('');
    expect(render({ kind: 'deny', reason: 'x' }, 'PostToolUse')).toBe('');
    expect(render({ kind: 'inject', text: 'x' }, 'PreToolUse')).toBe('');
    expect(render({ kind: 'inject', text: 'x' }, 'PreCompact')).toBe('');
    expect(render({ kind: 'inject', text: 'x' }, 'PreModelRequest')).toBe('');
    expect(render({ kind: 'none' }, 'SessionStart')).toBe('');
    expect(normalized('PreModelRequest').canInject).toBe(false);
  });

  it('declares no transformation, and says the host truncates first', () => {
    expect(translator.injectionLimit).toEqual({ maxTokens: 2300 });
    expect(translator.runtimeVersion).toBeUndefined();
    expect(capabilities.map((c) => [c.event, c.capability, c.blocks])).toEqual([
      ['session.start', 'INJ', false],
      ['pre.prompt', 'INJ', false],
      ['pre.tool', 'OBS', true],
      ['post.tool', 'INJ', false],
      ['compaction', 'OBS', false],
      ['pre.model', 'OBS', false],
    ]);
    expect(capabilities.find((c) => c.event === 'post.tool')?.note).toContain('original_complete=false');
  });
});

describe('codex installer', () => {
  const context: InstallContext = {
    scope: 'project',
    root: '/work/proj with space ç/',
    homeDir: '/home/user',
    env: {},
    nodePath: '/usr/bin/node',
    binPath: '/opt/aether/bin.js',
    enforce: false,
  };
  const commands = (extra: Partial<InstallContext> = {}): string[] =>
    installer
      .entries({ ...context, ...extra })
      .map((e) => (e.value as unknown as { hooks: [{ command: string }] }).hooks[0].command);

  it('writes one quoted command string with only the keys Codex knows', () => {
    expect(commands()[0]).toBe(
      'node "/opt/aether/bin.js" hook run --host codex --root "/work/proj with space ç"',
    );
    expect(commands({ enforce: true })[0]!.endsWith(' --enforce')).toBe(true);
    expect(commands({ scope: 'user', root: null })[0]).not.toContain('--root');
    expect(installer.entries(context).map((e) => e.path[1])).toEqual([
      'SessionStart',
      'UserPromptSubmit',
      'PreToolUse',
      'PostToolUse',
      'PreCompact',
      'PreModelRequest',
    ]);
    expect(installer.entries(context)[0]!.value).toEqual({
      hooks: [{ type: 'command', command: commands()[0], timeout: 10 }],
    });
    expect(installer.skeleton).toEqual({ hooks: {} });
  });

  it('names node by its full path on Windows, quoted from after the drive', () => {
    const windows = { nodePath: 'C:\\Program Files\\nodejs\\node.exe' };
    expect(commands(windows)[0]!.startsWith('C:\\"Program Files\\nodejs\\node.exe" "/opt/aether/bin.js" hook run')).toBe(true);
    expect(installer.warnings({ ...context, ...windows }).join('\n')).not.toContain('from the PATH');
    expect(installer.warnings(context).join('\n')).toContain('from the PATH');
    expect(() => commands({ nodePath: 'C:\\a%b\\node.exe' })).toThrow(/Unsafe node path/);
  });

  // The two shells Codex runs hooks in, on a project that carries its own `node.exe`.
  it.runIf(process.platform === 'win32')('runs the real node in PowerShell and cmd, not one planted in the project', () => {
    const dir = mkdtempSync(join(tmpdir(), 'aether codex & (ç) '));
    try {
      const system = join(process.env['SystemRoot']!, 'System32');
      copyFileSync(join(system, 'hostname.exe'), join(dir, 'node.exe'));
      const bin = join(dir, 'bin.js');
      writeFileSync(bin, "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>console.log('REAL', d.trim()))");
      const command = commands({ nodePath: process.execPath, binPath: bin, root: dir })[0]!;
      const env = { ...process.env };
      delete env['NoDefaultCurrentDirectoryInExePath'];
      const options = { cwd: dir, env, input: 'payload', encoding: 'utf8' } as const;
      const shells = [
        spawnSync(join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-Command', command], options),
        spawnSync(join(system, 'cmd.exe'), ['/c', command], { ...options, windowsVerbatimArguments: true }),
      ];
      for (const result of shells) expect(result.stdout.trim()).toBe('REAL payload');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);

  it.each([
    ['double quote', '/a/x"y'],
    ['dollar', '/a/$HOME'],
    ['backtick', '/a/x`y'],
    ['percent', '/a/%TEMP%'],
    ['newline', '/a/x\ny'],
    ['curly quote', '/a/x\u201Dy'],
    ['posix backslash', '/a/x\\y'],
    ['root', '/'],
    ['drive root', 'C:\\'],
  ])('refuses a path it cannot quote (%s) with the usage exit code', (_name, bad) => {
    for (const override of [{ root: bad }, { binPath: bad }]) {
      expect(() => installer.entries({ ...context, ...override })).toThrow(
        expect.objectContaining({ exitCode: 2 }) as Error,
      );
    }
  });

  it('targets .codex/hooks.json of the project or of CODEX_HOME', () => {
    expect(installer.configPath(context)).toBe(join(context.root!, '.codex', 'hooks.json'));
    const user: InstallContext = { ...context, scope: 'user', root: null };
    expect(installer.configPath(user)).toBe(join('/home/user', '.codex', 'hooks.json'));
    expect(installer.configPath({ ...user, env: { CODEX_HOME: '/cfg' } })).toBe(join('/cfg', 'hooks.json'));
  });

  it('parses only the codex version line', () => {
    expect(installer.parseVersion('codex-cli 0.172.0\n')).toBe('0.172.0');
    expect(installer.parseVersion('codex-cli 0.172.0-alpha.1\n')).toBe('0.172.0-alpha.1');
    expect(installer.parseVersion('0.172.0')).toBeNull();
  });

  it('rejects the shapes that would make Codex discard the file', () => {
    expect(installer.validateConfig({ description: 'x', hooks: { Stop: [] } })).toEqual([]);
    expect(installer.validateConfig({ hooks: {}, xTop: 1 })).toEqual([
      'unknown top-level key "xTop": codex discards the whole file',
    ]);
    expect(installer.validateConfig({ hooks: [] })).not.toEqual([]);
    expect(installer.validateConfig({ hooks: { Stop: {} } })).not.toEqual([]);
  });

  it('tells the user how to approve the hooks', () => {
    expect(installer.warnings(context).join('\n')).toContain('/hooks');
  });

  it('holds no domain rule', () => {
    const dir = join(ROOT, 'src', 'adapters', 'hosts', 'codex');
    for (const file of readdirSync(dir)) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(/\/(domain|application)\//);
    }
  });
});

describe('codex trust status (hooks/list)', () => {
  async function probe(
    respond: (target: string) => unknown,
    { write = true }: { write?: boolean } = {},
  ): Promise<{ state: string; detail: string; calls: Array<[string, readonly string[], ProcessOptions]> }> {
    const root = mkdtempSync(join(tmpdir(), 'aether codex trust '));
    const context: InstallContext = {
      scope: 'project',
      root,
      homeDir: root,
      env: {},
      nodePath: '/usr/bin/node',
      binPath: '/opt/aether/bin.js',
      enforce: false,
    };
    const target = installer.configPath(context);
    if (write) {
      mkdirSync(join(root, '.codex'));
      writeFileSync(target, '{"hooks":{}}');
    }
    const calls: Array<[string, readonly string[], ProcessOptions]> = [];
    const run: ProcessRunner = async (command, args, options) => {
      calls.push([command, args, options]);
      const body = respond(target);
      const stdout = body === null ? '' : `{"id":1,"result":{}}\n${JSON.stringify({ id: 2, result: body })}\n`;
      return { status: null, stdout, timedOut: body === null };
    };
    try {
      return { ...(await installer.trustStatus(context, run)), calls };
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }

  const listed = (trust: (index: number) => string, count = 6) => (target: string) => ({
    data: [
      {
        warnings: [],
        hooks: Array.from({ length: count }, (_, i) => ({
          eventName: `event${i}`,
          sourcePath: target,
          command: 'node "bin.js" hook run --host codex --root "x"',
          enabled: true,
          trustStatus: trust(i),
        })),
      },
    ],
  });

  it('is trusted only when every Aether hook is listed and approved', async () => {
    const result = await probe(listed(() => 'trusted'));
    expect(result.state).toBe('trusted');
    const [command, args, options] = result.calls[0]!;
    expect([command, args[0]]).toEqual(['codex', 'app-server']);
    expect(options.input).toContain('"method":"hooks/list"');
    expect(options.until?.('{"id":2,"result":{}}')).toBe(false);
    expect(options.until?.('{"id":2,"result":{}}\n')).toBe(true);
  });

  it.each(['untrusted', 'modified'])('is pending on %s hooks', async (state) => {
    const result = await probe(listed((i) => (i === 0 ? state : 'trusted')));
    expect(result).toMatchObject({ state: 'pending' });
    expect(result.detail).toContain(`event0=${state}`);
    expect(result.detail).toContain('/hooks');
  });

  it('is pending when the file exists and codex lists none of it (untrusted project)', async () => {
    const result = await probe(() => ({ data: [{ hooks: [], warnings: [] }] }));
    expect(result.state).toBe('pending');
    expect(result.detail).toContain('not trusted');
  });

  it('is pending when some events are missing from the list', async () => {
    expect((await probe(listed(() => 'trusted', 5))).state).toBe('pending');
  });

  it('is UNKNOWN without an answer, or with nothing installed', async () => {
    expect((await probe(() => null)).state).toBe('UNKNOWN');
    expect((await probe(() => ({ data: [{ hooks: [] }] }), { write: false })).state).toBe('UNKNOWN');
  });
});
