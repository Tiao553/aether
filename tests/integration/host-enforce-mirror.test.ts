/**
 * SPEC-R5-09: `host status` says `enforce_active` exactly when the installed hook refuses a tool, on
 * the four hosts. Needs `npm run build`. Also runs the commands the docs print (DEL-R5-15 and 16).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadHostAdapter } from '../../src/adapters/hosts/registry.js';
import type { HostInstallDeps, HostStatus, InstallReport } from '../../src/application/host-install.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import { HOST_IDS, type HostAdapter, type HostId } from '../../src/ports/host-bridge.js';
import { createHostSandbox, DIST_BIN, PACKAGE_ROOT, type HostSandbox } from '../helpers/host-harness.js';

const UNPROVEN = '9.9.9';

/** The pre-tool call of each host, with the environment that names the running version. */
function preTool(
  id: HostId,
  box: HostSandbox,
  version: string,
): { payload: object; eventArg?: string; env: Record<string, string> } {
  const call = { tool_name: 'Bash', tool_use_id: 't-1', tool_input: { command: 'make' } };
  const native = { session_id: 's-1', cwd: box.root, hook_event_name: 'PreToolUse', ...call };
  if (id === 'claude') return { payload: native, env: { AI_AGENT: `claude-code_${version.replaceAll('.', '-')}_agent` } };
  if (id === 'codex') return { payload: { ...native, turn_id: 'turn-1', model: 'm' }, env: {} };
  if (id === 'copilot') {
    return {
      payload: { sessionId: 's-1', timestamp: 1000, cwd: box.root, toolCallId: 't-1', toolName: 'powershell', toolArgs: {} },
      eventArg: 'preToolUse',
      env: { COPILOT_CLI_RESOLVED_DIST_DIR: join(box.dir, 'pkg', 'win32-x64', version) },
    };
  }
  return {
    payload: {
      conversationId: 'c-1',
      hookEventName: 'PreToolUse',
      workspacePaths: [box.root],
      cwd: box.root,
      stepIdx: 1,
      toolCall: { id: 'call_1', name: 'run_command', args: { CommandLine: 'dir' } },
    },
    eventArg: 'PreToolUse',
    env: {},
  };
}

interface Scenario {
  readonly name: string;
  /** Version the host reports at install time and afterwards. */
  readonly installed?: 'unproven';
  readonly after?: (box: HostSandbox, scope: ScopeRef) => void;
  readonly authorization?: (box: HostSandbox, scope: ScopeRef) => void;
  /** Expected on claude and copilot, whose hook names the running version; then codex and antigravity. */
  readonly active: readonly [named: boolean, recorded: boolean];
}

const revoked = (box: HostSandbox, scope: ScopeRef): void => box.writeAuthorization(scope, { status: 'revoked' });
const touched = (box: HostSandbox): void => {
  const later = new Date(Date.now() + 60_000);
  utimesSync(box.hostBinary, later, later);
};

const SCENARIOS: readonly Scenario[] = [
  { name: 'intact binary', authorization: revoked, active: [true, true] },
  { name: 'changed binary', authorization: revoked, after: touched, active: [true, false] },
  { name: 'unproven version', installed: 'unproven', authorization: revoked, active: [false, false] },
  { name: 'no authorization', active: [false, false] },
  { name: 'revoked authorization', authorization: revoked, active: [true, true] },
  {
    name: 'authorization of another scope',
    authorization: (box, scope) => box.writeAuthorization({ ...scope, project_id: 'other' }),
    active: [true, true],
  },
  {
    name: 'broken file beside',
    authorization: revoked,
    after: (box) => writeFileSync(join(box.root, '.aether', 'providers', 'notes.json'), '{ broken'),
    active: [true, true],
  },
];

describe('SPEC-R5-09: enforce_active mirrors the hook', () => {
  let box: HostSandbox;
  afterEach(() => box.dispose());

  const cases = HOST_IDS.flatMap((id) => SCENARIOS.map((scenario) => [id, scenario.name, scenario] as const));
  it.each(cases)('%s: %s', async (id, _name, scenario) => {
    const adapter: HostAdapter = await loadHostAdapter(id);
    const version = scenario.installed === 'unproven' ? UNPROVEN : adapter.installer.provenVersions[0]!;
    box = createHostSandbox(adapter);
    const stdout = id === 'codex' ? `codex-cli ${version}\n` : `${version}\n`;
    const deps: Partial<HostInstallDeps> = { run: async () => ({ status: 0, stdout, timedOut: false }) };
    const { scope } = await box.install({ enforce: true }, deps);
    mkdirSync(join(box.root, '.aether', 'providers'), { recursive: true });
    scenario.authorization?.(box, scope);
    scenario.after?.(box, scope);

    const state = (await box.host<{ hosts: HostStatus[] }>({ subcommand: 'status' }, deps)).hosts[0]!;
    const call = preTool(id, box, version);
    const run = await box.hook(call.payload, {
      enforce: true,
      env: call.env,
      ...(call.eventArg ? { eventArg: call.eventArg } : {}),
    });
    const expected = scenario.active[id === 'claude' || id === 'copilot' ? 0 : 1];
    expect({ status: state.enforce_active, hookDenies: run.stdout.includes('"deny"') }).toEqual({
      status: expected,
      // With a valid authorization of this scope blocking is on but nothing is refused.
      hookDenies: expected,
    });
  });
});

describe('DEL-R5-15 and 16: the commands the documents print', () => {
  let dir: string;
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const validate = (args: readonly string[]) =>
    spawnSync(process.execPath, [DIST_BIN, 'contracts', 'validate', ...args], { cwd: dir, encoding: 'utf8' });

  it('never repeats the content of a broken file', () => {
    dir = mkdtempSync(join(tmpdir(), 'aether cmd '));
    writeFileSync(join(dir, 'broken.json'), '{"password": Pa55w0rd}');
    const run = validate(['broken.json', '--schema', 'themis.TaskAuthorization/v3']);
    expect(run.status).toBe(2);
    expect(run.stdout + run.stderr).not.toContain('Pa55');
    expect(run.stdout + run.stderr).toContain('invalid JSON');
  });

  it.each([
    'docs/guides/agent-hosts.md',
    '.agents/sdd/archive/R5-HARNESS-ADAPTERS/RUNBOOK_R5_HARNESS_ADAPTERS.md',
  ])('every `contracts validate` of %s runs as written', (document) => {
    const commands = [...readFileSync(join(PACKAGE_ROOT, document), 'utf8').matchAll(/aether contracts validate ([^`\n|]+)/g)];
    expect(commands.length).toBeGreaterThan(0);
    for (const [line, rest] of commands) {
      const args = rest!.trim().split(/\s+/);
      dir = mkdtempSync(join(tmpdir(), 'aether cmd '));
      mkdirSync(join(dir, '.aether', 'providers'), { recursive: true });
      writeFileSync(join(dir, args[0]!), '{}');
      const run = validate(args);
      // Exit 2 with a schema report, not with a usage error.
      expect(run.stdout + run.stderr, line).not.toContain('obrigatória');
      expect(run.stdout + run.stderr, line).not.toContain('<');
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
