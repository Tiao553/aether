/** Copilot translator and installer against the native 1.0.129 captures. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hostAdapter } from '../../src/adapters/hosts/copilot/index.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../src/contracts/registry.js';
import { ContractValidator } from '../../src/contracts/validator.js';
import type { HookResponse, InstallContext, NormalizedHookEvent } from '../../src/ports/host-bridge.js';

const ROOT = resolvePackageRoot();
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'hosts', 'copilot', '1.0.129');
const { translator, installer, capabilities } = hostAdapter;
const TMP = 'C:\\Users\\user\\AppData\\Local\\Temp';
const IO = { env: {}, homeDir: 'C:\\Users\\user', tmpDir: TMP };

const fixture = (name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(FIXTURES, `${name}.stdin.json`), 'utf8')) as Record<string, unknown>;
const invocation = (payload: Record<string, unknown>, nativeEventArg: string | null) => ({ payload, nativeEventArg });

function normalize(payload: Record<string, unknown>, event: string): NormalizedHookEvent {
  const result = translator.normalize(invocation(payload, event), IO);
  if (!result.ok) throw new Error(`${event}: ${result.reason}`);
  return result.event;
}

const postTool = (text: string, toolName = 'powershell', resultType = 'success', toolArgs: unknown = {}) => ({
  sessionId: 's',
  timestamp: 1,
  cwd: 'C:\\work\\project',
  toolCallId: 'c',
  toolName,
  toolArgs,
  toolResult: { resultType, textResultForLlm: text },
});
const output = (...args: Parameters<typeof postTool>) => normalize(postTool(...args), 'postToolUse').tool!.output!;

const SAVED = `${TMP}\\1798134580568-copilot-tool-output-53112-16e22c9d-e5eb.txt`;
const notice = (path = SAVED, size = '24.4 KB'): string =>
  `Output too large to read at once (${size}). Saved to: ${path}\nConsider using tools like grep.\n\n` +
  `Preview (first 500 chars):\n${'q'.repeat(500)}\n<shellId: 4 completed with exit code 0>`;

describe('copilot translator (AT-523)', () => {
  it.each([
    ['sessionStart', 'sessionStart', 'session.start', 'startup'],
    ['userPromptSubmitted', 'userPromptSubmitted', 'pre.prompt', null],
    ['preToolUse', 'preToolUse', 'pre.tool', null],
    ['postToolUse', 'postToolUse', 'post.tool', null],
    ['postToolUse.large-output', 'postToolUse', 'post.tool', null],
    ['preCompact', 'preCompact', 'compaction', null],
    ['preCompact.manual', 'preCompact', 'compaction', null],
  ])('%s normalizes into a valid envelope', (name, nativeEvent, event, source) => {
    const result = normalize(fixture(name), nativeEvent);
    expect(result).toMatchObject({ event, nativeEvent, sessionSource: source, payloadRoot: 'C:\\work\\project' });
    const validator = new ContractValidator(loadSchemaRegistry(ROOT), { eagerCompile: false });
    const envelope = validator.validate('aether.HookEnvelope/v1', {
      schema: 'aether.HookEnvelope/v1',
      event_id: 'he-1',
      session_id: `copilot:${result.nativeSessionId}`,
      harness_id: 'copilot',
      event: result.event,
      scope: { workspace_id: 'w', project_id: 'p', role: 'r' },
      timestamp: result.timestamp,
      payload: { native_event: result.nativeEvent },
    });
    expect(envelope.valid).toBe(true);
  });

  it('takes the event from --event only, and ignores the events it does not install', () => {
    for (const [name, event] of [
      ['agentStop', 'agentStop'],
      ['sessionEnd', 'sessionEnd'],
      ['preToolUse', null],
      ['preToolUse', 'toString'],
    ] as const) {
      expect(translator.normalize(invocation(fixture(name), event), IO)).toEqual({
        ok: false,
        reason: 'unsupported_event',
      });
    }
  });

  it('never throws on hostile payloads', () => {
    const hostile: Record<string, unknown>[] = [
      {},
      { sessionId: 's' },
      { sessionId: 's', toolName: 'powershell' },
      { sessionId: 's', toolName: 'powershell', toolCallId: 'c', toolResult: [null], toolArgs: 'not json' },
      { sessionId: 's', toolName: 'view', toolCallId: 'c', toolResult: { textResultForLlm: 1 }, timestamp: {} },
    ];
    for (const payload of hostile) {
      for (const event of ['sessionStart', 'preToolUse', 'postToolUse', 'preCompact']) {
        expect(() => translator.normalize(invocation(payload, event), IO)).not.toThrow();
      }
    }
  });

  it('uses the tool call id, else the timestamp, to tell deliveries apart (C-10)', () => {
    expect(normalize(fixture('postToolUse'), 'postToolUse')).toMatchObject({
      discriminator: 'call_TtOKjlNSqORGkmRD45flNWm9',
      dedupWindowMs: null,
    });
    expect(normalize(fixture('userPromptSubmitted'), 'userPromptSubmitted')).toMatchObject({
      discriminator: new Date(1798134833427).toISOString(),
      dedupWindowMs: null,
    });
  });

  it('reads the running version from the package directory, not from the launcher version', () => {
    const version = (env: Record<string, string>) => translator.runtimeVersion!({ ...IO, env });
    expect(
      version({
        COPILOT_CLI_RESOLVED_DIST_DIR: 'C:\\Users\\user\\AppData\\Local\\copilot\\pkg\\win32-x64\\1.0.129',
        COPILOT_CLI_BINARY_VERSION: '1.0.117',
      }),
    ).toBe('1.0.129');
    expect(version({ COPILOT_CLI_RESOLVED_DIST_DIR: '/home/u/.cache/copilot/pkg/linux-x64/1.0.130/' })).toBe('1.0.130');
    expect(version({ COPILOT_CLI_BINARY_VERSION: '1.0.129' })).toBeNull();
    expect(version({ COPILOT_CLI_RESOLVED_DIST_DIR: 'C:\\somewhere\\dist' })).toBeNull();
  });
});

describe('copilot tool output (AT-529, AT-530)', () => {
  it('a whole successful powershell result is replaceable, without the host trailer', () => {
    expect(normalize(fixture('postToolUse'), 'postToolUse').tool?.output).toEqual({
      inlineText: 'ORIG-OUT',
      external: null,
      inlineComplete: true,
      delivery: 'replace',
      command: "Write-Output ('ORIG-'+'OUT') # CASE_REPLACE",
      exitCode: 0,
    });
  });

  it('a saved output declares the host file for the core to validate, and only gets a pointer', () => {
    expect(normalize(fixture('postToolUse.large-output'), 'postToolUse').tool?.output).toMatchObject({
      delivery: 'inject',
      inlineComplete: false,
      external: {
        path: `${TMP}\\1798134580568-copilot-tool-output-53112-16e22c9d-e5eb-4bc7-bd1d-f345032b4b1a.txt`,
        allowedRoot: TMP,
        expectedBytes: { min: 24883, max: 25088 },
        expectedHead: 'q'.repeat(200),
        maxAgeMs: 600_000,
      },
    });
  });

  it.each([
    ['not at the start', `building...\n${notice()}`],
    ['another file name', notice(`${TMP}\\secrets.txt`)],
    ['a name that only ends like the host one', notice(`${TMP}\\x-copilot-tool-output-1.txt`)],
    ['a size the host would not have saved', notice(SAVED, '3.0 KB')],
    ['no preview', `Output too large to read at once (24.4 KB). Saved to: ${SAVED}\n`],
  ])('an imitated notice declares no file: %s', (_name, text) => {
    expect(output(text).external).toBeNull();
  });

  it('only powershell declares a file or is replaced', () => {
    expect(output(notice(), 'some-mcp-tool')).toMatchObject({ external: null, delivery: 'inject', inlineComplete: false });
    expect(output('text', 'view')).toMatchObject({ delivery: 'inject', exitCode: null });
    expect(output('text', 'powershell', 'failure')).toMatchObject({ delivery: 'inject' });
  });

  it('a range the model asked for is only observed; arguments may arrive as a string', () => {
    expect(output('text', 'view', 'success', { path: 'a.txt', view_range: [1, 9] })).toMatchObject({
      delivery: 'observe',
      command: 'a.txt',
    });
    expect(output('text', 'powershell', 'success', '{"command":"ls"}').command).toBe('ls');
  });
});

describe('copilot render', () => {
  const render = (response: HookResponse, name: string, event: string): string =>
    translator.render(response, invocation(fixture(name), event), normalize(fixture(name), event));
  const inject: HookResponse = { kind: 'inject', text: 'T' };
  const deny: HookResponse = { kind: 'deny', reason: 'R' };
  const replace: HookResponse = { kind: 'replace_output', text: 'NEW' };

  it('answers in the top-level shapes of the capture', () => {
    for (const event of ['sessionStart', 'userPromptSubmitted', 'postToolUse']) {
      expect(render(inject, event, event)).toBe('{"additionalContext":"T"}');
    }
    expect(JSON.parse(render(deny, 'preToolUse', 'preToolUse'))).toEqual({
      permissionDecision: 'deny',
      permissionDecisionReason: 'R',
    });
    expect(JSON.parse(render(replace, 'postToolUse', 'postToolUse'))).toEqual({
      modifiedResult: { resultType: 'success', textResultForLlm: 'NEW\n<shellId: 0 completed with exit code 0>' },
    });
  });

  it('stays neutral where the host cannot express the response', () => {
    expect(render(inject, 'preCompact', 'preCompact')).toBe('');
    expect(render(inject, 'preToolUse', 'preToolUse')).toBe('');
    expect(render(deny, 'postToolUse', 'postToolUse')).toBe('');
    expect(
      translator.render(replace, invocation(postTool('x', 'view'), 'postToolUse'), normalize(postTool('x'), 'postToolUse')),
    ).toBe('');
  });
});

describe('copilot installer', () => {
  const context: InstallContext = {
    scope: 'project',
    root: '/work/project',
    homeDir: '/home/user',
    env: {},
    nodePath: '/usr/bin/node',
    binPath: '/opt/aether/dist/cli/bin.js',
    enforce: false,
  };

  it('writes exec + args only: command, bash or powershell would void the file', () => {
    const entries = installer.entries({ ...context, enforce: true });
    expect(entries.map((e) => e.path.join('.'))).toEqual(
      ['sessionStart', 'userPromptSubmitted', 'preToolUse', 'postToolUse', 'preCompact'].map((e) => `hooks.${e}`),
    );
    for (const entry of entries) {
      const value = entry.value as Record<string, unknown>;
      expect(Object.keys(value).sort()).toEqual(['args', 'exec', 'timeoutSec', 'type']);
      expect(value['exec']).toBe('/usr/bin/node');
      const args = value['args'] as string[];
      expect(args[0]).toBe('-e');
      expect(args.slice(2)).toEqual([
        '/opt/aether/dist/cli/bin.js', 'hook', 'run', '--host', 'copilot', '--root', '/work/project',
        '--event', entry.path[1], '--enforce',
      ]);
    }
  });

  it('omits --root for user scope and refuses a filesystem root', () => {
    const [first] = installer.entries({ ...context, scope: 'user', root: null });
    expect((first!.value as { args: string[] }).args).not.toContain('--root');
    expect(() => installer.entries({ ...context, root: '/' })).toThrow(/Unsafe project root/);
  });

  it('targets the repository hooks directory or COPILOT_HOME', () => {
    expect(installer.configPath(context)).toBe(join('/work/project', '.github', 'hooks', 'aether.json'));
    const user = { ...context, scope: 'user' as const, root: null };
    expect(installer.configPath(user)).toBe(join('/home/user', '.copilot', 'hooks', 'aether.json'));
    expect(installer.configPath({ ...user, env: { COPILOT_HOME: '/x' } })).toBe(join('/x', 'hooks', 'aether.json'));
  });

  it('parses the version line and rejects a file the host would reject', () => {
    expect(installer.parseVersion("GitHub Copilot CLI 1.0.129.\nRun 'copilot update'.\n")).toBe('1.0.129');
    expect(installer.parseVersion('nothing')).toBeNull();
    expect(installer.validateConfig({ version: 1, hooks: {} })).toEqual([]);
    expect(installer.validateConfig({ version: 2 })).not.toEqual([]);
    expect(installer.validateConfig({ hooks: { preToolUse: {} } })).not.toEqual([]);
  });

  it('declares TRF only for post.tool and no per-request event (AT-507)', () => {
    expect(capabilities.filter((c) => c.capability === 'TRF').map((c) => c.event)).toEqual(['post.tool']);
    expect(capabilities.find((c) => c.event === 'pre.model')?.capability).toBe('N/D');
  });
});
