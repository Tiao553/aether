/**
 * DEL-R5-18: a moved or renamed project keeps its scope and `--enforce` through `uninstall` and
 * `install`, using only what `uninstall` reports. Needs `npm run build`.
 */
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { loadHostAdapter } from '../../src/adapters/hosts/registry.js';
import type { HostInstallDeps, InstallReport, UninstallReport } from '../../src/application/host-install.js';
import type { HostCommandInput } from '../../src/cli/commands/host.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import { HOST_IDS, type HostId } from '../../src/ports/host-bridge.js';
import { createHostSandbox, DIST_BIN, PACKAGE_ROOT, type HostSandbox } from '../helpers/host-harness.js';

const OWN: ScopeRef = { workspace_id: 'team-ws', project_id: 'shop.api_1', role: 'reviewer' };
const OWN_INPUT = { workspace: OWN.workspace_id, project: OWN.project_id, role: OWN.role };

let box: HostSandbox;
afterEach(() => box.dispose());

async function sandbox(id: HostId): Promise<{ readonly deps: Partial<HostInstallDeps>; readonly version: string }> {
  const adapter = await loadHostAdapter(id);
  const version = adapter.installer.provenVersions[0]!;
  box = createHostSandbox(adapter);
  const stdout = id === 'codex' ? `codex-cli ${version}\n` : `${version}\n`;
  return { version, deps: { run: async () => ({ status: 0, stdout, timedOut: false }) } };
}

function rename(): string {
  const moved = join(box.dir, 'renamed');
  renameSync(box.root, moved);
  return moved;
}

/** The reported flags, parsed as strictly as the CLI parses them. */
function inputFrom(flags: string | null | undefined): Partial<HostCommandInput> {
  const { values } = parseArgs({
    args: flags ? flags.split(' ') : [],
    options: {
      workspace: { type: 'string' },
      project: { type: 'string' },
      role: { type: 'string' },
      enforce: { type: 'boolean' },
    },
  });
  return values;
}

const manifestOf = (root: string, id: HostId): string => join(root, '.aether', 'hosts', `${id}.json`);

const CASES = HOST_IDS.flatMap((id) =>
  [false, true].flatMap((enforce) => [false, true].map((own) => ({ id, enforce, own }))),
);

describe('DEL-R5-18: uninstall of a renamed project tells how to install the same again', () => {
  it.each(CASES)('$id, enforce=$enforce, own scope=$own', async ({ id, enforce, own }) => {
    const { deps } = await sandbox(id);
    const first = await box.install({ enforce, ...(own ? OWN_INPUT : {}) }, deps);
    const root = rename();

    const removed = await box.uninstall({ root });
    expect(removed).toMatchObject({ scope: first.scope, enforce, warnings: ['manifest_root_mismatch'] });
    expect(removed.reinstall_with).toBe(
      `--workspace ${first.scope.workspace_id} --project ${first.scope.project_id} --role ${first.scope.role}` +
        (enforce ? ' --enforce' : ''),
    );

    const again = await box.install({ root, ...inputFrom(removed.reinstall_with) }, deps);
    expect({ scope: again.scope, enforce: again.enforce }).toEqual({ scope: first.scope, enforce });
  });
});

/** The two hook calls of each host, with the environment that names the running version. */
function hookCalls(id: HostId, root: string, version: string) {
  const tool = { tool_name: 'Bash', tool_use_id: 't-1', tool_input: { command: 'make' } };
  if (id === 'claude' || id === 'codex') {
    const common = {
      session_id: 's-1',
      cwd: root,
      ...(id === 'codex' ? { turn_id: 'turn-1', model: 'm' } : {}),
    };
    const env = id === 'claude' ? { AI_AGENT: `claude-code_${version.replaceAll('.', '-')}_agent` } : {};
    return {
      env,
      start: { payload: { ...common, hook_event_name: 'SessionStart', source: 'startup' }, event: null },
      preTool: { payload: { ...common, hook_event_name: 'PreToolUse', ...tool }, event: null },
    };
  }
  if (id === 'copilot') {
    const common = { sessionId: 's-1', timestamp: 1000, cwd: root };
    return {
      env: { COPILOT_CLI_RESOLVED_DIST_DIR: join(box.dir, 'pkg', 'win32-x64', version) },
      start: { payload: { ...common, source: 'new' }, event: 'sessionStart' },
      preTool: { payload: { ...common, toolCallId: 't-1', toolName: 'powershell', toolArgs: {} }, event: 'preToolUse' },
    };
  }
  const common = { conversationId: 'c-1', cwd: root };
  return {
    env: {},
    start: { payload: { ...common, hookEventName: 'SessionStart' }, event: 'SessionStart' },
    preTool: {
      payload: {
        ...common,
        hookEventName: 'PreToolUse',
        stepIdx: 1,
        toolCall: { id: 'call_1', name: 'run_command', args: { CommandLine: 'dir' } },
      },
      event: 'PreToolUse',
    },
  };
}

describe('DEL-R5-18: after the procedure the built hook still injects and does not refuse', () => {
  it.each(HOST_IDS.flatMap((id) => [false, true].map((enforce) => ({ id, enforce }))))(
    '$id, enforce=$enforce',
    async ({ id, enforce }) => {
      const { deps, version } = await sandbox(id);
      const { scope } = await box.install({ enforce }, deps);
      box.writeHandoff(scope, 'NONCE-moved');
      box.writeAuthorization(scope);
      const root = rename();
      const removed = await box.uninstall({ root });
      await box.install({ root, ...inputFrom(removed.reinstall_with) }, deps);

      const calls = hookCalls(id, root, version);
      const fire = (call: { payload: object; event: string | null }) =>
        box.run(
          process.execPath,
          [
            DIST_BIN, 'hook', 'run', '--host', id, '--root', root,
            ...(call.event ? ['--event', call.event] : []),
            ...(enforce ? ['--enforce'] : []),
          ],
          JSON.stringify(call.payload),
          calls.env,
        );
      const start = await fire(calls.start);
      expect([start.code, start.stderr]).toEqual([0, '']);
      expect(start.stdout).toContain('NONCE-moved');
      const preTool = await fire(calls.preTool);
      expect([preTool.code, preTool.stderr]).toEqual([0, '']);
      expect(preTool.stdout).not.toContain('deny');
    },
  );
});

describe('DEL-R5-18: the other uninstall and refusal reports', () => {
  const uninstalled = { scope: null, enforce: false, reinstall_with: null };

  it('carries scope and enforce on a plain uninstall, and nothing when not installed', async () => {
    const { deps } = await sandbox('claude');
    expect(await box.uninstall()).toMatchObject({ action: 'not_installed', ...uninstalled });
    await box.install({ enforce: true, ...OWN_INPUT }, deps);
    expect(await box.uninstall()).toMatchObject({
      action: 'deleted',
      scope: OWN,
      enforce: true,
      reinstall_with: null,
    });
  });

  it.each([false, true])('carries them when the host file is gone (renamed=%s)', async (renamed) => {
    const { deps } = await sandbox('claude');
    await box.install({ enforce: true, ...OWN_INPUT }, deps);
    rmSync(box.configPath());
    const report = await box.uninstall(renamed ? { root: rename() } : {});
    expect(report).toMatchObject({ action: 'manifest_only', scope: OWN, enforce: true });
    expect(report.reinstall_with).toBe(
      renamed ? '--workspace team-ws --project shop.api_1 --role reviewer --enforce' : null,
    );
  });

  it('gives the flags in the error when no entry is recognized', async () => {
    const { deps } = await sandbox('claude');
    await box.install({ enforce: true, ...OWN_INPUT }, deps);
    const root = rename();
    writeFileSync(join(root, '.claude', 'settings.local.json'), '{}');
    await expect(box.uninstall({ root })).rejects.toMatchObject({
      exitCode: EXIT_CODES.OPERATIONAL_FAILURE,
      message: expect.stringContaining(
        'reinstall_with: --workspace team-ws --project shop.api_1 --role reviewer --enforce',
      ) as string,
    });
  });

  it.each(['install', 'plan'] as const)('%s on a renamed project says to uninstall first', async (subcommand) => {
    const { deps } = await sandbox('codex');
    await box.install({}, deps);
    const root = rename();
    await expect(box.host({ subcommand, root }, deps)).rejects.toMatchObject({
      exitCode: EXIT_CODES.OPERATIONAL_FAILURE,
      message: expect.stringMatching(/root mismatch.*run `aether host uninstall --host codex` first/) as string,
    });
  });

  it('writes a value that starts with a dash so that the CLI still reads it', async () => {
    const { deps } = await sandbox('claude');
    const first: InstallReport = await box.install({ project: '-dir-1a2b' }, deps);
    const root = rename();
    const removed: UninstallReport = await box.uninstall({ root });
    expect(removed.reinstall_with).toContain('--project=-dir-1a2b');
    expect((await box.install({ root, ...inputFrom(removed.reinstall_with) }, deps)).scope).toEqual(first.scope);
  });

  // The manifest schema only asks for non-empty strings, so the report has to filter them itself.
  it.each(['a b', 'a"b', "a'b", 'a;calc', 'a\nb', 'proj\n', '$(calc)'])(
    'never repeats the scope value %j of a moved manifest',
    async (hostile) => {
      const { deps } = await sandbox('claude');
      await box.install({ enforce: true }, deps);
      const root = rename();
      const path = manifestOf(root, 'claude');
      const manifest = JSON.parse(readFileSync(path, 'utf8')) as { scope: ScopeRef };
      writeFileSync(path, JSON.stringify({ ...manifest, scope: { ...manifest.scope, project_id: hostile } }));
      const forged = readFileSync(path);
      const config = join(root, '.claude', 'settings.local.json');
      const installed = readFileSync(config);

      writeFileSync(config, '{}');
      const refusal = await box.uninstall({ root }).then(
        () => '',
        (err: unknown) => (err as Error).message,
      );
      expect(refusal).toContain('holds no entry Aether recognizes');
      expect(refusal).not.toContain('reinstall_with');
      expect(refusal).not.toContain(hostile);
      expect(readFileSync(path).equals(forged)).toBe(true);

      writeFileSync(config, installed);
      const report = await box.uninstall({ root });
      expect(report).toMatchObject({ scope: null, enforce: true, reinstall_with: null });
      expect(report.warnings).toEqual(['manifest_root_mismatch']);
    },
  );

  it.each(['docs/guides/agent-hosts.md', '.agents/sdd/archive/R5-HARNESS-ADAPTERS/RUNBOOK_R5_HARNESS_ADAPTERS.md', 'docs/reference/cli.md'])(
    '%s names the field that keeps the scope',
    async (document) => {
      await sandbox('claude');
      expect(readFileSync(join(PACKAGE_ROOT, document), 'utf8')).toContain('reinstall_with');
    },
  );
});
