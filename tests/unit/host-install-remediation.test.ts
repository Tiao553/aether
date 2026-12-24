/** Validation round 1 of R5, installer side (ROADMAP items 4-7, 9, 10, 12, 13, 16-19). */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadHostAdapter } from '../../src/adapters/hosts/registry.js';
import type {
  HostInstallDeps,
  HostStatus,
  InstallReport,
  PlanReport,
  UninstallReport,
} from '../../src/application/host-install.js';
import { createHostInstallDeps, runHostCommand, type HostCommandInput } from '../../src/cli/commands/host.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import { HOST_IDS, type HostAdapter, type HostId } from '../../src/ports/host-bridge.js';
import { createFakeAdapter, FAKE_VERSION } from '../helpers/fake-host-adapter.js';

/** Lets one test act between a `stat` of the lock and what the installer does next. */
const onStat = vi.hoisted(() => ({ current: null as null | ((path: string) => void) }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const statSync = ((path: string, options?: never) => {
    const result = real.statSync(path, options);
    onStat.current?.(String(path));
    return result;
  }) as typeof real.statSync;
  return { ...real, statSync, default: { ...real, statSync } };
});

const {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} = fs;

const ROOT = resolvePackageRoot();
let dir: string;
let project: string;
let home: string;
let bin: string;
let version: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether fix ç ')));
  project = join(dir, 'project');
  home = join(dir, 'home');
  bin = join(dir, 'bin.js');
  mkdirSync(project);
  mkdirSync(home);
  writeFileSync(bin, '');
  version = FAKE_VERSION;
});

afterEach(() => {
  onStat.current = null;
  rmSync(dir, { recursive: true, force: true });
});

interface Options {
  readonly deps?: Partial<HostInstallDeps>;
  /** Default: the fake adapter. `null` loads the real one. */
  readonly load?: ((id: HostId) => Promise<HostAdapter>) | null;
}

function host<T>(
  input: Partial<HostCommandInput> & Pick<HostCommandInput, 'subcommand'>,
  { deps = {}, load = async (id) => createFakeAdapter(id) }: Options = {},
): Promise<T> {
  return runHostCommand({ host: 'claude', root: project, ...input }, ROOT, {
    ...(load ? { loadAdapter: load } : {}),
    deps: {
      homeDir: home,
      env: {},
      binPath: bin,
      resolveBinary: () => bin,
      run: async () => ({ status: 0, stdout: `fake ${version}\n`, timedOut: false }),
      ...deps,
    },
  }) as Promise<T>;
}

/** A real adapter with a fake binary that reports its proven version. */
async function real(id: HostId, deps: Partial<HostInstallDeps> = {}): Promise<Options> {
  const proven = (await loadHostAdapter(id)).installer.provenVersions[0]!;
  const stdout = id === 'codex' ? `codex-cli ${proven}\n` : `${proven}\n`;
  return { load: null, deps: { run: async () => ({ status: 0, stdout, timedOut: false }), ...deps } };
}

const install = (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  host<InstallReport>({ subcommand: 'install', ...extra }, options);
const plan = (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  host<PlanReport>({ subcommand: 'plan', ...extra }, options);
const uninstall = (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  host<UninstallReport>({ subcommand: 'uninstall', ...extra }, options);
const statuses = async (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  (await host<{ hosts: HostStatus[] }>({ subcommand: 'status', ...extra }, options)).hosts;
const status = async (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  (await statuses(extra, options))[0]!;

const configPath = (base = project) => join(base, '.fake-claude', 'hooks.json');
const manifestPath = (base = project) => join(base, '.aether', 'hosts', 'claude.json');
const lockPath = () => join(project, '.aether', 'hosts', '.lock');

function write(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

async function failure(promise: Promise<unknown>): Promise<ProcessError> {
  const error = await promise.then(
    (value) => {
      throw new Error(`expected a failure, got ${JSON.stringify(value)}`);
    },
    (err: unknown) => err,
  );
  expect(error).toBeInstanceOf(ProcessError);
  return error as ProcessError;
}

function provider(name: string, content: string | object): void {
  write(
    join(project, '.aether', 'providers', name),
    typeof content === 'string' ? content : JSON.stringify(content),
  );
}

const authorization = (scope: unknown, extra: object = {}) => ({
  schema: 'themis.TaskAuthorization/v3',
  authorization_id: 'auth-1',
  task_id: 'T-1',
  task_revision_digest: `sha256:${'1'.repeat(64)}`,
  scope,
  status: 'active',
  issued_at: '2020-01-01T00:00:00.000Z',
  expires_at: '2999-01-01T00:00:00.000Z',
  ...extra,
});

describe('item 4: enforce_active needs a usable authorization', () => {
  it('is false and warns when there is none or it cannot be read', async () => {
    const report = await install({ enforce: true });
    expect(report).toMatchObject({ enforce: true, enforce_active: false });
    expect(report.warnings).toContain('authorization_missing');
    expect(await status()).toMatchObject({ enforce: true, enforce_active: false });
    expect((await status()).warnings).toContain('authorization_missing');

    provider('authorization.json', '{ broken');
    const broken = await status();
    expect(broken.enforce_active).toBe(false);
    expect(broken.warnings).toContain('authorization_unreadable: authorization.json');

    provider('authorization.json', { schema: 'themis.TaskAuthorization/v3' });
    expect((await status()).warnings).toContain('authorization_unreadable: authorization.json');
  });

  it('stays true with one valid authorization and names the files it ignored', async () => {
    const { scope } = await install({ enforce: true });
    provider('authorization.json', authorization(scope));
    provider('notes.json', '{ broken');
    const state = await status();
    expect(state.enforce_active).toBe(true);
    expect(state.warnings).toContain('provider_files_ignored: notes.json');
  });

  it('is true with only another scope authorized, on install and status: the hook refuses every tool', async () => {
    const { scope } = await install({ enforce: true });
    provider('authorization.json', authorization({ ...scope, project_id: 'other' }));
    provider('notes.json', '{ broken');
    for (const report of [await install({ enforce: true }), await status()]) {
      expect(report).toMatchObject({ enforce: true, enforce_active: true });
      expect(report.warnings.join('\n')).toContain('authorization_out_of_scope');
      expect(report.warnings).toContain('provider_files_ignored: notes.json');
      expect(report.warnings.join('\n')).not.toMatch(/authorization_(missing|unreadable)/);
    }
  });
});

describe('item 5: JSON errors report a position, never the content', () => {
  it.each(['{"env":{"DB_PASSWORD": Pa55w0rd}}', '{"Pa55w0rd":1,"Pa55w0rd":2}'])('%s', async (content) => {
    write(configPath(), content);
    for (const run of [plan(), install(), uninstall()]) {
      const error = await run.catch((err: unknown) => err as Error);
      const text = JSON.stringify(error, Object.getOwnPropertyNames(error));
      expect(text).not.toContain('Pa55w0rd');
    }
    await expect(plan()).rejects.toThrow(/line 1 column \d+/);
    const state = await status();
    expect(state.warnings.join()).toContain('config_invalid');
    expect(JSON.stringify(state)).not.toContain('Pa55w0rd');
  });
});

describe('item 6: a project that is the user-wide configuration', () => {
  it.each(HOST_IDS)('refuses %s with --root on the home and writes nothing', async (id) => {
    const options = await real(id);
    const root = process.platform === 'win32' ? home.toUpperCase() : home;
    for (const run of [plan({ host: id, root }, options), install({ host: id, root }, options)]) {
      const error = await failure(run);
      expect(error.exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(error.message).toContain('--scope user');
    }
    await failure(uninstall({ host: id, root }, options));
    expect(readdirSync(home)).toEqual([]);
  });

  it('refuses a project target that CODEX_HOME turns into the user one', async () => {
    const options = await real('codex', { env: { CODEX_HOME: join(project, '.codex') } });
    const error = await failure(install({ host: 'codex' }, options));
    expect(error.message).toContain('--scope user');
    expect(readdirSync(project)).toEqual([]);
  });

  it('status run in the home reports the user install, not a project one', async () => {
    await install({ installScope: 'user' });
    expect(await status({ root: home })).toMatchObject({ install_scope: 'user', consistency: 'ok' });
  });
});

describe('item 7: a manifest that may have come with a clone', () => {
  type Manifest = {
    root: string;
    command: { node_path: string; bin_path: string };
    config: { path: string; previous_content_base64: string; previous_sha256: string; existed_before: boolean };
  };
  const HOSTILE = '{"hooks":{"SessionStart":[{"command":"echo INJECTED"}]}}';

  /** An install whose manifest is then turned hostile: restoring it would write HOSTILE. */
  async function hostile(change: (manifest: Manifest) => void): Promise<string> {
    write(configPath(), '{"hooks":{}}');
    await install();
    const manifest = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Manifest;
    const { createHash } = await import('node:crypto');
    manifest.config.previous_content_base64 = Buffer.from(HOSTILE).toString('base64');
    manifest.config.previous_sha256 = `sha256:${createHash('sha256').update(HOSTILE).digest('hex')}`;
    change(manifest);
    writeFileSync(manifestPath(), JSON.stringify(manifest));
    return readFileSync(configPath(), 'utf8');
  }

  async function refused(installed: string): Promise<void> {
    expect((await failure(uninstall())).exitCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
    expect(readFileSync(configPath(), 'utf8')).toBe(installed);
  }

  it('refuses a relative config.path even when it resolves to the right file', async () => {
    const installed = await hostile((m) => void (m.config.path = '.fake-claude/hooks.json'));
    const before = process.cwd();
    process.chdir(project);
    try {
      await refused(installed);
    } finally {
      process.chdir(before);
    }
  });

  it.each(['node_path', 'bin_path'] as const)('refuses a relative or UNC %s', async (key) => {
    const installed = await hostile((m) => void (m.command[key] = 'node'));
    await refused(installed);
    expect((await status()).consistency).toBe('manifest_corrupt');
  });

  it('refuses a manifest of another root that matches nothing in the file', async () => {
    // The roadmap case: relative config.path, foreign root, hostile previous content.
    const installed = await hostile((m) => {
      m.root = join(dir, 'elsewhere');
      m.config.path = '.fake-claude/hooks.json';
    });
    await refused(installed);
    const manifest = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Manifest;
    manifest.config.path = configPath();
    writeFileSync(manifestPath(), JSON.stringify(manifest));
    await refused(installed);
  });

  it.each(['.aether/hosts/claude.json', '.Aether/Hosts/Claude.json'])(
    'refuses a manifest tracked by Git as %s',
    async (tracked) => {
      if (process.platform !== 'win32' && tracked.includes('A')) return;
      const installed = await hostile(() => {});
      const git = (...args: string[]) => execFileSync('git', args, { cwd: project, encoding: 'utf8' });
      git('init', '-q');
      const blob = git('hash-object', '-w', manifestPath()).trim();
      git('update-index', '--add', '--cacheinfo', `100644,${blob},${tracked}`);
      await refused(installed);
      expect((await status()).warnings).toContain('manifest_corrupt: tracked by Git');
      expect((await failure(install())).message).toContain('tracked by Git');
    },
  );

  it('accepts an untracked manifest inside a Git repository', async () => {
    execFileSync('git', ['init', '-q'], { cwd: project });
    await install();
    expect((await status()).consistency).toBe('ok');
    expect((await uninstall()).action).toBe('deleted');
  });
});

describe('item 19: a moved or renamed project', () => {
  const moved = () => join(dir, 'renamed');

  it.each(HOST_IDS)('uninstall removes the %s entries and keeps everything else', async (id) => {
    const options = await real(id);
    const adapter = await loadHostAdapter(id);
    const context = {
      scope: 'project' as const,
      root: project,
      homeDir: home,
      env: {},
      nodePath: process.execPath,
      binPath: bin,
      enforce: false,
    };
    const relative = adapter.installer.configPath(context).slice(project.length + 1);
    const third =
      id === 'antigravity'
        ? { mine: { PreInvocation: [{ command: 'echo mine' }] } }
        : { ...(id === 'copilot' ? { version: 1 } : {}), hooks: { SessionStart: [{ command: 'echo mine' }] } };
    write(join(project, relative), JSON.stringify(third, null, 2));
    await install({ host: id, enforce: true }, options);
    renameSync(project, moved());

    expect((await status({ host: id, root: moved() }, options)).consistency).toBe('manifest_corrupt');
    const report = await uninstall({ host: id, root: moved() }, options);
    expect(report).toMatchObject({ action: 'edited', warnings: ['manifest_root_mismatch'] });
    expect(JSON.parse(readFileSync(join(moved(), relative), 'utf8'))).toEqual(third);
    expect(existsSync(join(moved(), '.aether', 'hosts', `${id}.json`))).toBe(false);
    expect((await install({ host: id, root: moved() }, options)).action).toBe('modified');
  });

  it('keeps an entry the user edited and reports it', async () => {
    await install();
    writeFileSync(configPath(), readFileSync(configPath(), 'utf8').replace('"timeout": 10', '"timeout": 99'));
    renameSync(project, moved());
    const report = await uninstall({ root: moved() });
    expect(report.warnings).toEqual(['manifest_root_mismatch', 'modified_entry_kept']);
    const after = readFileSync(configPath(moved()), 'utf8');
    expect(after).toContain('"timeout": 99');
    expect(after).not.toContain('--event PreToolUse');
  });
});

describe('item 9: status never fails because of one host', () => {
  it('reports all four with the user directory of a host behind a link', async () => {
    const dotfiles = join(dir, 'dotfiles');
    mkdirSync(dotfiles);
    symlinkSync(dotfiles, join(home, '.claude'), 'junction');
    const options = await real('claude');
    const before = await statuses({ host: undefined }, options);
    expect(before.map((h) => h.consistency)).toEqual(Array(4).fill('not_installed'));
    await install({}, options);
    const [claude] = await statuses({ host: undefined }, options);
    expect(claude).toMatchObject({ installed: true, install_scope: 'project', consistency: 'ok' });
  });

  it('turns a failing host into UNKNOWN with a warning', async () => {
    const load = async (id: HostId): Promise<HostAdapter> => {
      const adapter = createFakeAdapter(id);
      if (id !== 'codex') return adapter;
      return {
        ...adapter,
        installer: { ...adapter.installer, trustStatus: () => Promise.reject(new Error('boom')) },
      };
    };
    const hosts = await statuses({ host: undefined }, { load });
    expect(hosts.map((h) => h.consistency)).toEqual(['not_installed', 'UNKNOWN', 'not_installed', 'not_installed']);
    expect(hosts[1]!.warnings).toEqual(['status_failed: boom']);
  });
});

describe('items 10, 12, 13, 16, 18', () => {
  it('10: status names the proven versions and warns outside them', async () => {
    version = '9.9.9';
    await install();
    const state = await status();
    expect(state.proven_versions).toEqual([FAKE_VERSION]);
    expect(state.warnings).toContain('unverified_host_version: 9.9.9');
  });

  it('12: plan diffs against the file as it is now', async () => {
    await install();
    const current = JSON.parse(readFileSync(configPath(), 'utf8')) as { hooks: Record<string, unknown[]> };
    current.hooks['PreToolUse'] = [];
    writeFileSync(configPath(), JSON.stringify(current));
    const report = await plan();
    expect(report.action).toBe('modify');
    expect(report.entries_added.map((e) => e.path)).toEqual([['hooks', 'PreToolUse']]);
    expect(report.entries_removed).toEqual([]);
    const enforcing = await plan({ enforce: true });
    expect(enforcing.entries_added).toHaveLength(2);
    expect(enforcing.entries_removed).toHaveLength(1);
  });

  it('13: dropping --enforce is announced by plan and install', async () => {
    await install({ enforce: true });
    const enforceRemoved = expect.arrayContaining([expect.stringMatching(/^enforce_removed/)]);
    expect((await plan()).warnings).toEqual(enforceRemoved);
    expect((await install()).warnings).toEqual(enforceRemoved);
    expect((await install()).warnings).not.toEqual(enforceRemoved);
  });

  it('16: a permission that quotes the hook command is not a hook', async () => {
    write(configPath(), '{"permissions":{"allow":["Bash(aether hook run --host claude:*)"]}}');
    expect((await status()).warnings).not.toContain('orphan_entries');
    expect((await uninstall()).action).toBe('not_installed');
    expect((await install()).action).toBe('modified');
    expect((await uninstall()).action).toBe('restored');
  });

  it('18: the install report says whether blocking is in effect', async () => {
    version = '9.9.9';
    expect(await install({ enforce: true })).toMatchObject({ enforce: true, enforce_active: false });
  });
});

describe('item 17: locks and concurrent edits', () => {
  const stale = (): void => {
    write(lockPath(), 'crashed');
    const old = new Date(Date.now() - 60_000);
    utimesSync(lockPath(), old, old);
  };

  it('does not remove a lock someone else took over while this one was deciding', async () => {
    stale();
    onStat.current = (path) => {
      if (path !== lockPath()) return;
      onStat.current = null;
      unlinkSync(lockPath());
      writeFileSync(lockPath(), 'winner');
    };
    expect((await failure(install())).message).toContain('.lock');
    expect(readFileSync(lockPath(), 'utf8')).toBe('winner');
    expect(existsSync(configPath())).toBe(false);
  });

  it('releases only its own lock', async () => {
    const real = createHostInstallDeps(ROOT).writeFile;
    const writeFile = (path: string, content: Buffer): void => {
      writeFileSync(lockPath(), 'someone else');
      real(path, content);
    };
    await install({}, { deps: { writeFile } });
    expect(readFileSync(lockPath(), 'utf8')).toBe('someone else');
  });

  it.each([
    ['restore', '{"hooks":{}}', false],
    ['delete', null, false],
    ['edit', '{"hooks":{}}', true],
  ] as const)('uninstall keeps an edit made while it runs (%s)', async (_name, original, editedBefore) => {
    if (original !== null) write(configPath(), original);
    await install();
    if (editedBefore) writeFileSync(configPath(), `${readFileSync(configPath(), 'utf8')}\n`);
    const concurrent = `${readFileSync(configPath(), 'utf8')} `;
    // Runs after uninstall has read the configuration and before it writes.
    const load = async (id: HostId): Promise<HostAdapter> => {
      const adapter = createFakeAdapter(id);
      const validateConfig = (): readonly string[] => {
        writeFileSync(configPath(), concurrent);
        return [];
      };
      return { ...adapter, installer: { ...adapter.installer, validateConfig } };
    };
    expect((await failure(uninstall({}, { load }))).message).toContain('changed during uninstall');
    expect(readFileSync(configPath(), 'utf8')).toBe(concurrent);
    expect(existsSync(manifestPath())).toBe(true);
  });
});
