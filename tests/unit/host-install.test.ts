import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createHostInstallDeps,
  runHostCommand,
  type HostCommandInput,
  type HostCommandOverrides,
} from '../../src/cli/commands/host.js';
import { runCli } from '../../src/cli/index.js';
import type {
  HostInstallDeps,
  HostStatus,
  InstallReport,
  PlanReport,
  UninstallReport,
} from '../../src/application/host-install.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import type { HostAdapter, HostId } from '../../src/ports/host-bridge.js';
import { createFakeAdapter, FAKE_VERSION } from '../helpers/fake-host-adapter.js';

const ROOT = resolvePackageRoot();
let dir: string;
let project: string;
let home: string;
let bin: string;
let version: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether host ç ')));
  project = join(dir, 'project');
  home = join(dir, 'home');
  bin = join(dir, 'bin.js');
  mkdirSync(project);
  mkdirSync(home);
  writeFileSync(bin, '');
  version = FAKE_VERSION;
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function overrides(deps: Partial<HostInstallDeps> = {}): HostCommandOverrides {
  return {
    loadAdapter: async (id: HostId): Promise<HostAdapter> => createFakeAdapter(id),
    deps: {
      homeDir: home,
      env: {},
      binPath: bin,
      resolveBinary: () => bin,
      run: async () => ({ status: 0, stdout: `fake ${version}\n`, timedOut: false }),
      ...deps,
    },
  };
}

function host<T>(input: Partial<HostCommandInput> & Pick<HostCommandInput, 'subcommand'>, deps: Partial<HostInstallDeps> = {}): Promise<T> {
  return runHostCommand({ host: 'claude', root: project, ...input }, ROOT, overrides(deps)) as Promise<T>;
}

const install = (extra: Partial<HostCommandInput> = {}, deps: Partial<HostInstallDeps> = {}) =>
  host<InstallReport>({ subcommand: 'install', ...extra }, deps);
const uninstall = (extra: Partial<HostCommandInput> = {}) =>
  host<UninstallReport>({ subcommand: 'uninstall', ...extra });
const status = async () => (await host<{ hosts: HostStatus[] }>({ subcommand: 'status' })).hosts[0]!;

/** Path -> digest and mtime of every file, so "nothing changed" means nothing. */
function snapshot(base: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        out[`${relative(base, path)}/`] = 'dir';
        walk(path);
      } else if (entry.isFile()) {
        const digest = createHash('sha256').update(readFileSync(path)).digest('hex');
        out[relative(base, path)] = `${digest}:${statSync(path).mtimeMs}`;
      }
    }
  };
  walk(base);
  return out;
}

const configPath = () => join(project, '.fake-claude', 'hooks.json');
const manifestPath = () => join(project, '.aether', 'hosts', 'claude.json');
const THIRD_PARTY =
  '﻿{\r\n\t"model": "x",\r\n\t"hooks": {\r\n\t\t"SessionStart": [\r\n\t\t\t{ "mine": true }\r\n\t\t]\r\n\t}\r\n}';

function seed(content: string): void {
  mkdirSync(dirname(configPath()), { recursive: true });
  writeFileSync(configPath(), content);
}

async function expectExit(promise: Promise<unknown>, code: number): Promise<ProcessError> {
  const error = await promise.then(
    () => {
      throw new Error('expected a failure');
    },
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(ProcessError);
  expect((error as ProcessError).exitCode).toBe(code);
  return error as ProcessError;
}

describe('host detect, plan, install', () => {
  it('AT-501: detect lists the four hosts through a controlled PATH', async () => {
    const binDir = join(dir, 'path');
    mkdirSync(binDir);
    if (process.platform === 'win32') {
      writeFileSync(join(binDir, 'fake-codex.cmd'), '@echo off\r\necho fake 1.2.3\r\n');
    } else {
      writeFileSync(join(binDir, 'fake-codex'), '#!/bin/sh\necho fake 1.2.3\n');
      chmodSync(join(binDir, 'fake-codex'), 0o755);
    }
    const env = { ...process.env, PATH: binDir, Path: binDir };
    const { createProcessRunner, resolveBinary } = await import('../../src/adapters/hosts/shared/host-process.js');
    const report = await host<{ hosts: { host: string; present: boolean; version: string | null }[] }>(
      { subcommand: 'detect' },
      { env, run: createProcessRunner(env), resolveBinary: (names) => resolveBinary(names, env) },
    );
    expect(report.hosts.map((h) => [h.host, h.present, h.version])).toEqual([
      ['claude', false, null],
      ['codex', true, '1.2.3'],
      ['copilot', false, null],
      ['antigravity', false, null],
    ]);
  });

  it('AT-501: the runner feeds stdin, stops on a predicate and enforces its timeout', async () => {
    const { createProcessRunner } = await import('../../src/adapters/hosts/shared/host-process.js');
    const run = createProcessRunner(process.env);
    const echo = "process.stdin.on('data',d=>process.stdout.write(d));setInterval(()=>{},1000)";
    const answered = await run(process.execPath, ['-e', echo], {
      input: 'ping\n',
      timeoutMs: 10_000,
      until: (out) => out.includes('ping'),
    });
    expect(answered).toMatchObject({ timedOut: false, stdout: 'ping\n' });
    const slow = await run(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { timeoutMs: 200 });
    expect(slow.timedOut).toBe(true);
    expect(await run('no-such-binary-aether', [], { timeoutMs: 100 })).toMatchObject({ status: null });
  });

  it('AT-502: plan shows only Aether entries and writes nothing', async () => {
    seed('{ "apiKey": "third-party-value", "hooks": {} }\n');
    const before = snapshot(dir);
    const plan = await host<PlanReport>({ subcommand: 'plan' });
    expect(plan.action).toBe('modify');
    expect(plan.entries_added).toHaveLength(2);
    expect(JSON.stringify(plan)).not.toMatch(/apiKey|third-party-value/);
    expect(snapshot(dir)).toEqual(before);
  });

  it('AT-503: install writes entries, manifest and .gitignore in project scope', async () => {
    const report = await install();
    expect(report.action).toBe('created');
    expect(report.scope).toMatchObject({ workspace_id: 'local', role: 'builder' });
    expect(report.scope.project_id).toMatch(/^project-[0-9a-f]{8}$/);
    expect(readFileSync(configPath(), 'utf8')).toContain('hook run --host claude');
    const manifest = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Record<string, unknown>;
    expect(manifest['host_version']).toBe(FAKE_VERSION);
    expect(manifest['scope']).toEqual(report.scope);
    expect(readFileSync(join(project, '.aether', '.gitignore'), 'utf8')).toContain('/hosts/');
    expect(existsSync(join(project, '.aether', 'hosts', '.lock'))).toBe(false);
    if (process.platform !== 'win32') expect(statSync(manifestPath()).mode & 0o777).toBe(0o600);
  });

  it('AT-504: installing again changes no byte and no mtime, manifest included', async () => {
    seed(THIRD_PARTY);
    await install();
    const before = snapshot(dir);
    expect((await install()).action).toBe('none');
    expect(snapshot(dir)).toEqual(before);
  });

  it('AT-505: uninstall restores third-party content byte for byte', async () => {
    seed(THIRD_PARTY);
    await install();
    expect(readFileSync(configPath(), 'utf8')).not.toBe(THIRD_PARTY);
    expect((await uninstall()).action).toBe('restored');
    expect(readFileSync(configPath(), 'utf8')).toBe(THIRD_PARTY);
    expect(existsSync(manifestPath())).toBe(false);
    expect((await uninstall()).action).toBe('not_installed');
  });

  it('AT-505: a file Aether created disappears with the directory it created', async () => {
    await install();
    expect((await uninstall()).action).toBe('deleted');
    expect(existsSync(dirname(configPath()))).toBe(false);
  });

  it('AT-505: reinstalling with --enforce still rolls back to the first original', async () => {
    seed(THIRD_PARTY);
    await install();
    expect((await install({ enforce: true })).action).toBe('modified');
    const text = readFileSync(configPath(), 'utf8');
    expect(text.match(/--event SessionStart/g)).toHaveLength(1);
    expect(text).toContain('--enforce');
    await uninstall();
    expect(readFileSync(configPath(), 'utf8')).toBe(THIRD_PARTY);
  });

  it('AT-506: edits made after install survive uninstall; previous content is not replayed', async () => {
    seed(THIRD_PARTY);
    await install();
    const edited = readFileSync(configPath(), 'utf8')
      .replace('"model": "x"', '"model":   "y",\r\n\t"added": [1]')
      .replace('{ "mine": true },', '{ "mine": true },\r\n\t\t\t{ "later": 1 },');
    writeFileSync(configPath(), edited);
    expect((await uninstall()).action).toBe('edited');
    const after = readFileSync(configPath(), 'utf8');
    expect(after).not.toContain('hook run');
    expect(after).toContain('"model":   "y"');
    expect(after).toContain('"added": [1]');
    expect(after).toContain('{ "later": 1 }');
    expect(after).not.toContain('PreToolUse'); // the container Aether created
    expect(after.startsWith('﻿')).toBe(true);
  });

  it('AT-506: an Aether entry the user edited is kept and reported', async () => {
    await install();
    writeFileSync(configPath(), readFileSync(configPath(), 'utf8').replace('"timeout": 10', '"timeout": 99'));
    expect((await status()).consistency).toBe('entries_modified');
    const report = await uninstall();
    expect(report.warnings).toContain('modified_entry_kept');
    expect(readFileSync(configPath(), 'utf8')).toContain('"timeout": 99');
  });

  it('AT-507: status reports consistency, capabilities, trust and experimental cause', async () => {
    expect((await status()).consistency).toBe('not_installed');
    const { scope } = await install({ enforce: true });
    // Blocking is only announced with a usable authorization of this scope (DEL-R5-05).
    const providers = join(project, '.aether', 'providers');
    mkdirSync(providers, { recursive: true });
    writeFileSync(
      join(providers, 'authorization.json'),
      JSON.stringify({
        schema: 'themis.TaskAuthorization/v3',
        authorization_id: 'auth-1',
        task_id: 'T-1',
        task_revision_digest: `sha256:${'1'.repeat(64)}`,
        scope,
        status: 'active',
        issued_at: '2020-01-01T00:00:00.000Z',
        expires_at: '2999-01-01T00:00:00.000Z',
      }),
    );
    const installed = await status();
    expect(installed).toMatchObject({
      installed: true,
      consistency: 'ok',
      verified: true,
      enforce: true,
      enforce_active: true,
      install_scope: 'project',
      trust: { state: 'UNKNOWN' },
      experimental: null,
    });
    expect(installed.capabilities.map((c) => c.capability)).toEqual(['INJ', 'OBS', 'TRF', 'N/D']);
    const experimental = await runHostCommand({ subcommand: 'status', host: 'codex', root: project }, ROOT, {
      ...overrides(),
      loadAdapter: async (id) => ({
        ...createFakeAdapter(id),
        experimental: { cause: 'login required' },
        installer: {
          ...createFakeAdapter(id).installer,
          trustStatus: async () => ({ state: 'pending', detail: 'accept the hook' }),
        },
      }),
    });
    expect((experimental as { hosts: HostStatus[] }).hosts[0]).toMatchObject({
      trust: { state: 'pending' },
      experimental: { cause: 'login required' },
    });
    rmSync(bin);
    expect((await status()).warnings).toContain('broken_command');
    writeFileSync(configPath(), '{"hooks":{}}');
    expect((await status()).consistency).toBe('entries_missing');
  });

  it('AT-508: user scope touches only the fake home and returns it to the original', async () => {
    const userConfig = join(home, '.fake-claude', 'hooks.json');
    mkdirSync(dirname(userConfig));
    writeFileSync(userConfig, '{"hooks":{}}');
    const projectBefore = snapshot(project);
    const report = await install({ installScope: 'user' });
    expect(report.target).toBe(userConfig);
    expect(readFileSync(userConfig, 'utf8')).not.toContain('--root');
    expect(existsSync(join(home, '.aether', 'hosts', 'claude.json'))).toBe(true);
    expect((await status()).install_scope).toBe('user');
    await uninstall({ installScope: 'user' });
    expect(readFileSync(userConfig, 'utf8')).toBe('{"hooks":{}}');
    expect(snapshot(project)).toEqual(projectBefore);
  });
});

describe('host guards and recovery', () => {
  const each = ['plan', 'install', 'uninstall'] as const;

  it('AT-510: a junction or symlink anywhere on the way is refused before writing', async () => {
    const outside = join(dir, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'hooks.json'), '{}');
    const before = snapshot(outside);
    for (const link of ['.fake-claude', '.aether']) {
      symlinkSync(outside, join(project, link), 'junction');
      for (const subcommand of each) {
        await expectExit(host({ subcommand }), EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      }
      rmSync(join(project, link), { recursive: false, force: true });
    }
    // Dangling link.
    symlinkSync(join(dir, 'nowhere'), join(project, '.aether'), 'junction');
    await expectExit(install(), EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(existsSync(configPath())).toBe(false);
    expect(snapshot(outside)).toEqual(before);
    // The project root itself behind a link.
    symlinkSync(project, join(dir, 'alias'), 'junction');
    await expectExit(install({ root: join(dir, 'alias') }), EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
  });

  it('AT-511: UNC root, home or config home fail before any I/O', async () => {
    let touched = 0;
    const spies: Partial<HostInstallDeps> = {
      writeFile: () => void (touched += 1),
      run: async () => {
        touched += 1;
        return { status: 0, stdout: '1.2.3', timedOut: false };
      },
    };
    for (const subcommand of each) {
      await expectExit(host({ subcommand, root: '\\\\server\\share' }, spies), 2);
      await expectExit(host({ subcommand }, { ...spies, homeDir: '\\\\server\\home' }), 2);
      await expectExit(
        host({ subcommand, installScope: 'user' }, { ...spies, env: { FAKE_HOME: '\\\\server\\cfg' } }),
        2,
      );
    }
    expect(touched).toBe(0);
    expect(existsSync(join(project, '.aether'))).toBe(false);
  });

  it('AT-512: unsafe host configuration is rejected and nothing is written', async () => {
    const bad: readonly (string | Buffer)[] = [
      '{"hooks": {',
      '{"hooks": []}',
      '{"hooks": {"SessionStart": {}}}',
      '[]',
      '{"a":1,"a":1}',
      '// comment\n{}',
      `{"x":"${'x'.repeat(1024 * 1024)}"}`,
      Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]),
    ];
    for (const content of bad) {
      seed('{}');
      writeFileSync(configPath(), content);
      const before = snapshot(dir);
      await expectExit(install(), EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      await expectExit(uninstall(), EXIT_CODES.INVALID_SCHEMA_OR_ARGS).catch(async () => {
        expect((await uninstall()).action).toBe('not_installed');
      });
      expect(snapshot(dir)).toEqual(before);
    }
    // Installed, then broken by the user.
    seed('{}');
    await install();
    writeFileSync(configPath(), '{ broken');
    const before = snapshot(dir);
    await expectExit(uninstall(), EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    expect(snapshot(dir)).toEqual(before);
  });

  it('AT-513: missing or corrupt manifest changes no byte', async () => {
    seed(THIRD_PARTY);
    await install();
    const good = readFileSync(manifestPath(), 'utf8');
    const tampered = JSON.parse(good) as { config: { path: string; previous_content_base64: string } };
    const elsewhere = join(dir, 'victim.txt');
    writeFileSync(elsewhere, 'keep');
    const variants = [
      '{ nope',
      '{"schema":"aether.HostIntegrationManifest/v1"}',
      JSON.stringify({ ...tampered, config: { ...tampered.config, path: elsewhere } }),
      JSON.stringify({ ...tampered, config: { ...tampered.config, created_dirs: [join(dir, 'home')] } }),
      JSON.stringify({
        ...tampered,
        config: { ...tampered.config, previous_content_base64: Buffer.from('forged').toString('base64') },
      }),
    ];
    for (const variant of variants) {
      writeFileSync(manifestPath(), variant);
      const before = snapshot(dir);
      await expectExit(uninstall(), EXIT_CODES.OPERATIONAL_FAILURE);
      expect(snapshot(dir)).toEqual(before);
    }
    writeFileSync(manifestPath(), '{ nope');
    expect((await status()).consistency).toBe('manifest_corrupt');
    await expectExit(install(), EXIT_CODES.OPERATIONAL_FAILURE);

    rmSync(manifestPath());
    const before = snapshot(dir);
    await expectExit(uninstall(), EXIT_CODES.OPERATIONAL_FAILURE);
    await expectExit(install(), EXIT_CODES.OPERATIONAL_FAILURE); // orphan entries are not duplicated
    expect((await status()).warnings).toContain('orphan_entries');
    expect(snapshot(dir)['project' + (process.platform === 'win32' ? '\\' : '/') + '.fake-claude']).toBe(
      before['project' + (process.platform === 'win32' ? '\\' : '/') + '.fake-claude'],
    );
    expect(readFileSync(configPath(), 'utf8')).toContain('hook run');
  });

  it('AT-514: an unproven host version is unverified, downgraded and never enforced', async () => {
    version = '9.9.9';
    const report = await install({ enforce: true });
    expect(report.warnings).toEqual(
      expect.arrayContaining(['unverified_host_version: 9.9.9', 'enforce_inactive_unverified_version']),
    );
    expect(readFileSync(configPath(), 'utf8')).not.toContain('--enforce');
    const state = await status();
    expect(state).toMatchObject({ verified: false, enforce: true, enforce_active: false });
    expect(state.capabilities.map((c) => c.capability)).toEqual(['OBS', 'OBS', 'OBS', 'N/D']);
    expect(state.capabilities.every((c) => !c.blocks)).toBe(true);
  });

  it('AT-503: two installs racing leave exactly one set of entries', async () => {
    seed(THIRD_PARTY);
    const slow: Partial<HostInstallDeps> = {
      run: () => new Promise((done) => setTimeout(() => done({ status: 0, stdout: FAKE_VERSION, timedOut: false }), 100)),
    };
    const results = await Promise.allSettled([install({}, slow), install({}, slow)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(String((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason)).toContain('.lock');
    expect(readFileSync(configPath(), 'utf8').match(/hook run/g)).toHaveLength(2);
    expect((await install()).action).toBe('none');
  });

  it('AT-503: a stale lock is taken over', async () => {
    const lock = join(project, '.aether', 'hosts', '.lock');
    mkdirSync(dirname(lock), { recursive: true });
    writeFileSync(lock, '');
    await expectExit(install(), EXIT_CODES.OPERATIONAL_FAILURE);
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    expect((await install()).action).toBe('created');
  });

  it('AT-505: a configuration changed mid-install is left alone and the manifest undone', async () => {
    seed('{}');
    const real = createHostInstallDeps(ROOT).writeFile;
    await expectExit(
      install({}, {
        writeFile: (path, content) => {
          real(path, content);
          if (path === manifestPath()) writeFileSync(configPath(), '{"user":1}');
        },
      }),
      EXIT_CODES.OPERATIONAL_FAILURE,
    );
    expect(readFileSync(configPath(), 'utf8')).toBe('{"user":1}');
    expect(existsSync(manifestPath())).toBe(false);
  });

  it('AT-502: CLI usage errors exit 2 and help lists the group', async () => {
    let out = '';
    const io = { writeStdout: (c: string) => void (out += c), writeStderr: () => {} };
    expect(await runCli(['host', 'install', '--host', 'nope'], io, ROOT)).toBe(2);
    expect(await runCli(['host', 'frobnicate'], io, ROOT)).toBe(2);
    expect(await runCli(['host', 'install', '--bogus'], io, ROOT)).toBe(2);
    expect(await runCli(['hook', 'run', '--host', 'claude'], io, ROOT)).toBe(2);
    out = '';
    for (const argv of [['host'], ['host', 'install', '--help'], ['hook'], ['help', 'hook', 'run']]) {
      expect(await runCli(argv, io, ROOT)).toBe(0);
    }
    expect(out).toContain('sai sempre com 0');
  });
});

describe('review fixes (F2, F4, F11, F12)', () => {
  const read = (): Record<string, unknown> => JSON.parse(readFileSync(manifestPath(), 'utf8')) as Record<string, unknown>;

  it('F2: a reinstall records a new host version and binary, and keeps the config bytes', async () => {
    version = '9.9.9';
    await install();
    const config = readFileSync(configPath());
    version = FAKE_VERSION;
    expect((await install()).action).toBe('modified');
    expect(read()['host_version']).toBe(FAKE_VERSION);
    expect(readFileSync(configPath()).equals(config)).toBe(true);
    const settled = snapshot(dir);
    expect((await install()).action).toBe('none');
    expect(snapshot(dir)).toEqual(settled);

    writeFileSync(bin, 'host updated');
    expect((await status()).warnings.join()).toContain('host_binary_changed');
    expect((await install()).action).toBe('modified');
    expect(read()['host_binary']).toMatchObject({ path: bin, size: 12 });
  });

  it('F4: an existing .aether/.gitignore only gains the missing lines, in its own line endings', async () => {
    const path = join(project, '.aether', '.gitignore');
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, '*.tmp\r\n/blobs/');
    await install();
    expect(readFileSync(path, 'utf8')).toBe(
      '*.tmp\r\n/blobs/\r\n/.gitignore\r\n/hosts/\r\n/aether.db*\r\n/telemetry/\r\n',
    );
    const once = readFileSync(path, 'utf8');
    await install({ enforce: true });
    expect(readFileSync(path, 'utf8')).toBe(once);
  });

  it.each(['uninstall', 'install'] as const)('F11: a crash between the two writes of a reinstall leaves no orphan (%s)', async (next) => {
    seed(THIRD_PARTY);
    await install();
    const before = readFileSync(configPath());
    await install({ enforce: true });
    writeFileSync(configPath(), before); // the second write never happened
    if (next === 'uninstall') {
      await uninstall();
      expect(readFileSync(configPath(), 'utf8')).not.toContain('hook run');
    } else {
      await install({ enforce: true });
      expect(readFileSync(configPath(), 'utf8').match(/hook run/g)).toHaveLength(2);
      await uninstall();
      expect(readFileSync(configPath(), 'utf8')).not.toContain('hook run');
    }
    expect(existsSync(manifestPath())).toBe(false);
  });

  it.each(['restored', 'edited'] as const)('F12: uninstall re-applies the file mode (%s)', async (action) => {
    seed('{ "hooks": {} }\n');
    await install();
    if (action === 'edited') writeFileSync(configPath(), `${readFileSync(configPath(), 'utf8')}\n`);
    const mode = statSync(configPath()).mode & 0o777;
    const applied: unknown[] = [];
    const report = await host<UninstallReport>(
      { subcommand: 'uninstall' },
      { preserveMode: (path, value) => void applied.push([path, value]) },
    );
    expect(report.action).toBe(action);
    expect(applied).toEqual([[configPath(), mode]]);
  });
});
