/** Antigravity translator and installer against the native captures of both versions (1.5.32, 1.6.4). */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/antigravity/index.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type {
  HookIo,
  HookResponse,
  InstallContext,
  NormalizedHookEvent,
  ToolOutput,
} from '../../src/ports/host-bridge.js';

const ROOT = resolvePackageRoot();
const CAPTURES = join(ROOT, 'tests', 'fixtures', 'hosts', 'antigravity');
/** What differs between the captured sessions; the payload shapes are the same. */
const VERSIONS = [
  { version: '1.5.32', command: 'node gen.js small', head: 'HEAD-' },
  { version: '1.6.4', command: 'node emit-nonce.cjs', head: 'AETHER-BIGFIRST-' },
] as const;
let dir = join(CAPTURES, '1.6.4');
const captured = (version: string, name: string): boolean => existsSync(join(CAPTURES, version, name));
const { translator, installer, capabilities } = hostAdapter;
const IO: HookIo = { env: {}, homeDir: join('/home', 'user'), tmpDir: '/tmp' };

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(dir, name), 'utf8')) as Record<string, unknown>;

const invocation = (payload: Record<string, unknown>, nativeEventArg: string | null = null) => ({
  payload,
  nativeEventArg,
});

function normalizedPayload(payload: Record<string, unknown>, io: HookIo = IO): NormalizedHookEvent {
  const result = translator.normalize(invocation(payload), io);
  if (!result.ok) throw new Error(result.reason);
  return result.event;
}

const normalized = (name: string): NormalizedHookEvent => normalizedPayload(fixture(name));

const render = (response: HookResponse, name: string): string =>
  translator.render(response, invocation(fixture(name)), normalized(name));

const output = (payload: Record<string, unknown>): ToolOutput => normalizedPayload(payload).tool!.output!;

describe.each(VERSIONS)('antigravity translator (AT-523), $version', ({ version }) => {
  beforeAll(() => {
    dir = join(CAPTURES, version);
  });

  it.each([
    ['SessionStart', 'session.start'],
    ['PreInvocation', 'pre.prompt'],
    ['PreInvocation.resume', 'pre.prompt'],
    ['PreInvocation.follow-up', 'pre.model'],
    ['PreToolUse', 'pre.tool'],
    ['PostToolUse', 'post.tool'],
    ['PostToolUse.truncated', 'post.tool'],
    ['PostToolUse.read_file', 'post.tool'],
    ['PostToolUse.background', 'post.tool'],
  ].filter(([name]) => captured(version, `${name}.stdin.json`)))('%s normalizes into a valid envelope', (name, event) => {
    const result = normalized(`${name}.stdin.json`);
    expect(result).toMatchObject({ event, canInject: true, payloadRoot: 'C:\\work\\my project' });
    const validator = new ContractValidator(loadSchemaRegistry(ROOT), { eagerCompile: false });
    const envelope = validator.validate('aether.HookEnvelope/v1', {
      schema: 'aether.HookEnvelope/v1',
      event_id: 'he-1',
      session_id: `antigravity:${result.nativeSessionId}`,
      harness_id: 'antigravity',
      event: result.event,
      scope: { workspace_id: 'w', project_id: 'p', role: 'r' },
      timestamp: '2026-12-24T00:00:00.000Z',
      payload: { native_event: result.nativeEvent },
    });
    expect(envelope.valid).toBe(true);
  });

  it('rejects the events it does not install', () => {
    const names = ['Stop', 'Stop.error', 'PostInvocation'].filter((name) => captured(version, `${name}.stdin.json`));
    expect(names).toEqual(expect.arrayContaining(['Stop', 'PostInvocation']));
    for (const name of names) {
      expect(translator.normalize(invocation(fixture(`${name}.stdin.json`)), IO)).toEqual({
        ok: false,
        reason: 'unsupported_event',
      });
    }
  });

  it('takes the event from --event when given', () => {
    const payload = fixture('PreInvocation.stdin.json');
    delete payload['hookEventName'];
    expect(translator.normalize(invocation(payload, 'PreInvocation'), IO)).toMatchObject({ ok: true });
    expect(translator.normalize(invocation(payload), IO)).toMatchObject({ ok: false });
  });

  it('never throws on hostile payloads', () => {
    const post = { hookEventName: 'PostToolUse', conversationId: 'c' };
    const hostile: Record<string, unknown>[] = [
      {},
      { hookEventName: 'toString', conversationId: 'x' },
      { hookEventName: 'PreInvocation', conversationId: 'c', invocationNum: -1 },
      { hookEventName: 'PreInvocation', conversationId: 'c', invocationNum: 0, transcriptPath: 7, workspacePaths: 'x' },
      { hookEventName: 'SessionStart', conversationId: 'c', transcriptPath: '\\\\server\\share\\t.jsonl' },
      post,
      { ...post, toolCall: { name: 'run_command', id: 'i', args: [null] }, result: 'x', stepIdx: 1.5 },
      { ...post, toolCall: { name: 'run_command', id: 'i' }, result: 'x', artifactDirectoryPath: 3 },
      { ...post, toolCall: { name: 'run_command' }, result: 'x' },
    ];
    for (const payload of hostile) {
      expect(() => translator.normalize(invocation(payload), IO)).not.toThrow();
    }
    expect(translator.normalize(invocation(hostile.at(-1)!), IO)).toEqual({ ok: false, reason: 'missing_call_id' });
  });

  it('uses the native ids to tell deliveries apart (C-10)', () => {
    const post = fixture('PostToolUse.stdin.json');
    expect(normalized('PostToolUse.stdin.json')).toMatchObject({
      discriminator: `${(post['toolCall'] as { id: string }).id}:${String(post['stepIdx'])}`,
      dedupWindowMs: null,
    });
    expect(normalized('PreInvocation.follow-up.stdin.json')).toMatchObject({
      discriminator: `${String(fixture('PreInvocation.follow-up.stdin.json')['initialNumSteps'])}:1`,
      dedupWindowMs: null,
    });
    expect(normalized('SessionStart.stdin.json')).toMatchObject({
      discriminator: '00000000-0000-4000-8000-000000000001',
      dedupWindowMs: 5000,
      sessionSource: 'startup',
    });
  });
});

describe.each(VERSIONS)('antigravity tool output (AT-529, AT-530), $version', ({ version, command, head }) => {
  beforeAll(() => {
    dir = join(CAPTURES, version);
  });

  it('run_command is replaced and points at the step file of the host', () => {
    const short = output(fixture('PostToolUse.stdin.json'));
    expect(short).toMatchObject({
      delivery: 'replace',
      inlineComplete: true,
      command,
      exitCode: 0,
    });
    const fixtureDir = String(fixture('PostToolUse.stdin.json')['artifactDirectoryPath']);
    expect(short.external).toMatchObject({
      path: join(fixtureDir, '.system_generated', 'steps', String(fixture('PostToolUse.stdin.json')['stepIdx']), 'output.txt'),
      allowedRoot: join(IO.homeDir, '.gemini', 'antigravity-cli', 'brain'),
      expectedBytes: null,
    });

    const long = output(fixture('PostToolUse.truncated.stdin.json'));
    expect(long).toMatchObject({ delivery: 'replace', inlineComplete: false, exitCode: 0 });
    // The head is the start of the file, which the preview repeats after its notice.
    expect(long.external!.expectedHead!.startsWith(`Command exited with code 0.\n\nCommand output:\n${head}`)).toBe(true);
  });

  if (captured(version, 'PostToolUse.read_file.stdin.json')) it('read_file is never replaced; a window the model asked for is only observed', () => {
    const whole = fixture('PostToolUse.read_file.stdin.json');
    expect(output(whole)).toMatchObject({ delivery: 'defer', external: null, inlineComplete: false });
    const call = whole['toolCall'] as { args: Record<string, unknown> };
    const window = { ...whole, toolCall: { ...call, args: { ...call.args, StartLine: 10, EndLine: 40 } } };
    expect(output(window).delivery).toBe('observe');
  });

  if (captured(version, 'PostToolUse.background.stdin.json')) it('a background command is deferred', () => {
    expect(output(fixture('PostToolUse.background.stdin.json'))).toMatchObject({ delivery: 'defer', exitCode: 0 });
  });

  it('other tools never declare a file', () => {
    const mcp = fixture('PostToolUse.stdin.json');
    mcp['toolCall'] = { id: 'call_1', name: 'call_mcp_tool', args: {} };
    expect(output(mcp)).toMatchObject({ delivery: 'defer', external: null });
    delete mcp['result'];
    expect(normalizedPayload(mcp).tool!.output).toBeNull();
  });
});

describe('antigravity compaction marker', () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'aether agy marker '));
    mkdirSync(join(home, '.gemini', 'antigravity-cli', 'brain', 'c', 'logs'), { recursive: true });
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  const transcript = (): string => join(home, '.gemini', 'antigravity-cli', 'brain', 'c', 'logs', 't.jsonl');
  const step = (index: number, type: string, content = 'x'): string =>
    JSON.stringify({ step_index: index, type, content });
  const marker = (path: string): string | null =>
    normalizedPayload(
      { ...fixture('PreInvocation.stdin.json'), transcriptPath: path },
      { ...IO, homeDir: home },
    ).compactionMarker;

  it('is the step of the last CHECKPOINT, read from the tail only', () => {
    writeFileSync(transcript(), `${step(1, 'USER_INPUT', 'the word "CHECKPOINT"')}\n`);
    expect(marker(transcript())).toBeNull();
    writeFileSync(
      transcript(),
      [step(3, 'CHECKPOINT'), step(4, 'GENERIC'), step(8, 'CHECKPOINT'), step(9, 'GENERIC'), '{"cut'].join('\n'),
    );
    expect(marker(transcript())).toBe('checkpoint:8');
    writeFileSync(transcript(), `${step(3, 'CHECKPOINT')}\n${step(4, 'GENERIC', 'y'.repeat(3 * 1024 * 1024))}\n`);
    expect(marker(transcript())).toBeNull();
  });

  it('only reads regular files inside the brain directory', () => {
    const outside = join(home, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 't.jsonl'), step(5, 'CHECKPOINT'));
    expect(marker(join(outside, 't.jsonl'))).toBeNull();
    const link = join(home, '.gemini', 'antigravity-cli', 'brain', 'link');
    symlinkSync(outside, link, 'junction');
    expect(marker(join(link, 't.jsonl'))).toBeNull();
    expect(marker(transcript())).toBeNull(); // does not exist
    expect(marker('relative.jsonl')).toBeNull();
  });
});

describe.each(VERSIONS)('antigravity responses (AT-523, AT-528, AT-533), $version', ({ version }) => {
  beforeAll(() => {
    dir = join(CAPTURES, version);
  });

  it('matches the shapes that had a native effect', () => {
    for (const name of ['SessionStart', 'PreInvocation']) {
      const expected = fixture(`${name}.stdout.json`) as {
        injectSteps: [{ systemMessage: { systemMessage: string } }];
      };
      const text = expected.injectSteps[0].systemMessage.systemMessage;
      expect(JSON.parse(render({ kind: 'inject', text }, `${name}.stdin.json`))).toEqual(expected);
    }
    const deny = fixture('PreToolUse.stdout.json') as { reason: string };
    expect(JSON.parse(render({ kind: 'deny', reason: deny.reason }, 'PreToolUse.stdin.json'))).toEqual(deny);
    // 1.6.4 only replaced the long output; 1.5.32 also a short one.
    const names = ['PostToolUse', 'PostToolUse.truncated'].filter((name) => captured(version, `${name}.stdout.json`));
    expect(names).toContain('PostToolUse.truncated');
    for (const name of names) {
      const replaced = fixture(`${name}.stdout.json`) as { overwriteResult: string };
      expect(JSON.parse(render({ kind: 'replace_output', text: replaced.overwriteResult }, `${name}.stdin.json`))).toEqual(replaced);
    }
  });

  it('answers {} wherever the host cannot express it, and never allows', () => {
    expect(render({ kind: 'none' }, 'PreToolUse.stdin.json')).toBe('{}');
    expect(render({ kind: 'inject', text: 'x' }, 'PreToolUse.stdin.json')).toBe('{}');
    expect(render({ kind: 'inject', text: 'x' }, 'PostToolUse.stdin.json')).toBe('{}');
    expect(render({ kind: 'deny', reason: 'x' }, 'PostToolUse.stdin.json')).toBe('{}');
    const other = { ...fixture('PostToolUse.stdin.json'), toolCall: { id: 'i', name: 'read_file', args: {} } };
    const response = { kind: 'replace_output', text: 'x' } as const;
    expect(translator.render(response, invocation(other), normalizedPayload(other))).toBe('{}');
  });

  it('declares only what was proven', () => {
    expect(translator.injectionLimit).toEqual({ maxChars: 10000 });
    expect(translator.runtimeVersion).toBeUndefined();
    expect(capabilities.map((c) => [c.event, c.capability, c.blocks])).toEqual([
      ['session.start', 'INJ', false],
      ['pre.prompt', 'INJ', false],
      ['pre.tool', 'OBS', true],
      ['post.tool', 'TRF', false],
      ['compaction', 'N/D', false],
      ['pre.model', 'OBS', false],
    ]);
  });
});

describe('antigravity installer', () => {
  const context: InstallContext = {
    scope: 'project',
    root: '/work/proj & (x) ^ ç/',
    homeDir: '/home/user',
    env: {},
    nodePath: '/opt/my node/node',
    binPath: '/opt/aether/bin.js',
    enforce: false,
  };
  interface Hook {
    command: string;
    timeout: number;
  }
  const value = (extra: Partial<InstallContext> = {}) =>
    installer.entries({ ...context, ...extra })[0]!.value as unknown as Record<string, unknown> & {
      SessionStart: Hook[];
      PreToolUse?: unknown;
    };

  it('is one named hook; PreToolUse and --enforce only on request; no --root for user scope', () => {
    expect(installer.entries(context)).toMatchObject([{ kind: 'object_member', path: [], key: 'aether' }]);
    expect(Object.keys(value())).toEqual(['SessionStart', 'PreInvocation', 'PostToolUse']);
    expect(value().SessionStart[0]).toEqual({
      type: 'command',
      command:
        '"/opt/my node/node" "/opt/aether/bin.js" hook run --host antigravity --root "/work/proj & (x) ^ ç" ' +
        '--event SessionStart',
      timeout: 10,
    });
    expect(Object.keys(value({ enforce: true }))).toContain('PreToolUse');
    expect(value({ enforce: true }).SessionStart[0]!.command).toContain(' --enforce --event SessionStart');
    expect(value({ scope: 'user', root: null }).SessionStart[0]!.command).not.toContain('--root');
  });

  it('refuses what cmd or sh would expand, and filesystem roots', () => {
    const bad = ['/a/%TEMP%', '/a/!x!', '/a/$HOME', '/a/`x`', '/a/"q', '/a/line\nbreak', '/a/~/b', '~/x', '/', 'C:\\'];
    for (const root of bad) {
      expect(() => installer.entries({ ...context, root }), root).toThrow(/Unsafe/);
    }
    for (const key of ['nodePath', 'binPath'] as const) {
      expect(() => installer.entries({ ...context, [key]: '/a/%x%/y' })).toThrow(/Unsafe/);
    }
    // 8.3 short names carry a tilde in the middle of a segment.
    expect(() => installer.entries({ ...context, root: 'C:\\Users\\RUNNER~1\\p' })).not.toThrow();
  });

  it('targets the workspace hooks.json or the user one', () => {
    expect(installer.configPath(context)).toBe(join(context.root!, '.agents', 'hooks.json'));
    expect(installer.configPath({ ...context, scope: 'user', root: null })).toBe(
      join('/home/user', '.gemini', 'config', 'hooks.json'),
    );
  });

  it('parses the version and refuses a foreign "aether" hook', () => {
    expect(installer.parseVersion('1.6.4\n')).toBe('1.6.4');
    expect(installer.parseVersion('unknown')).toBeNull();
    expect(installer.validateConfig({ other: { Stop: [] } })).toEqual([]);
    expect(installer.validateConfig({ aether: value() as never })).toEqual([]);
    expect(installer.validateConfig({ aether: { Stop: [{ command: 'mine' }] } })).not.toEqual([]);
    expect(installer.validateConfig({ aether: [] })).not.toEqual([]);
  });

  it('declares only the version the adapter ran against', () => {
    expect(installer.provenVersions).toEqual(['1.6.4']);
  });

  it('warns about PreToolUse only with --enforce', () => {
    expect(installer.warnings(context).join()).not.toContain('PreToolUse');
    expect(installer.warnings({ ...context, enforce: true }).join()).toContain('keeps the normal permission checks');
  });

  it('holds no domain rule', () => {
    const dir = join(ROOT, 'src', 'adapters', 'hosts', 'antigravity');
    for (const file of readdirSync(dir)) {
      expect(readFileSync(join(dir, file), 'utf8'), file).not.toMatch(/\/(domain|application)\//);
    }
  });
});
