/**
 * Host-neutral harness for the adapter integration tests. Needs `npm run build` (hooks run `dist/`).
 *
 * - `createHostSandbox(adapter)`: throwaway project + fake home and fake host binary, the `host`
 *   commands wired to them, provider writers, telemetry, `hook()` (`dist` hook run) and `run()`.
 * - `describeHostBattery(options)`: the install battery every adapter must pass (idempotency, exact
 *   restore, third-party content, user edits, invalid JSON, symlink, UNC, user scope) plus one cold
 *   latency case per installed event (`options.latency`), each with its effect verified.
 */
import { spawn } from 'node:child_process';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { performance } from 'node:perf_hooks';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasAetherMarker, type InstallReport, type HostInstallDeps, type UninstallReport } from '../../src/application/host-install.js';
import { runHostCommand, type HostCommandInput } from '../../src/cli/commands/host.js';
import { EXIT_CODES } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import type { HostAdapter, InstallScope } from '../../src/ports/host-bridge.js';

export const PACKAGE_ROOT = resolvePackageRoot();
export const DIST_BIN = join(PACKAGE_ROOT, 'dist', 'cli', 'bin.js');
export const LATENCY_LIMIT_MS = 500;
const LATENCY_ATTEMPTS = 3;

/** A bare `node -e 0` this fast means the machine is not busy with the rest of the suite. */
const IDLE_SPAWN_MS = 100;
const IDLE_WAIT_MS = 20_000;

/**
 * AT-539 is stated for a free machine and the suite runs files in parallel. Waits for that
 * condition (never skips, never changes the limit): after the wait the measurement runs anyway.
 */
async function waitForIdleMachine(): Promise<void> {
  const giveUp = performance.now() + IDLE_WAIT_MS;
  let quiet = 0;
  while (performance.now() < giveUp) {
    const start = performance.now();
    await new Promise((done) => spawn(process.execPath, ['-e', '0']).on('close', done));
    quiet = performance.now() - start < IDLE_SPAWN_MS ? quiet + 1 : 0;
    if (quiet >= 3) return;
    if (quiet === 0) await new Promise((done) => setTimeout(done, 500));
  }
}

export interface ProcessRun {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly elapsedMs: number;
}

export interface SandboxOptions {
  /** Environment the `host` commands see (e.g. a config-dir override). Default: empty. */
  readonly env?: (home: string) => Record<string, string>;
  /** Version the fake host binary reports. Default: the adapter's proven one. */
  readonly version?: string;
}

export interface HookCall {
  /** `--event`, for hosts whose payload has no event name. */
  readonly eventArg?: string;
  readonly enforce?: boolean;
  readonly env?: Record<string, string>;
}

export interface HostSandbox {
  /** The fake host executable the install records; touch it to simulate a host update. */
  readonly hostBinary: string;
  /** `aether hook run` from `dist/` against the sandbox project. */
  hook(payload: object, call?: HookCall): Promise<ProcessRun>;
  readonly dir: string;
  readonly root: string;
  readonly home: string;
  configPath(scope?: InstallScope): string;
  manifestPath(scope?: InstallScope): string;
  install(extra?: Partial<HostCommandInput>, deps?: Partial<HostInstallDeps>): Promise<InstallReport>;
  uninstall(extra?: Partial<HostCommandInput>): Promise<UninstallReport>;
  host<T>(input: Partial<HostCommandInput> & Pick<HostCommandInput, 'subcommand'>, deps?: Partial<HostInstallDeps>): Promise<T>;
  writeConfig(text: string, scope?: InstallScope): void;
  writeHandoff(scope: ScopeRef, objective: string, revision?: string): void;
  writeAuthorization(scope: ScopeRef, overrides?: Record<string, unknown>): void;
  telemetry(): Array<Record<string, unknown>>;
  /** Spawns `command args`, feeding `stdin`. The process cwd is outside the project. */
  run(command: string, args: readonly string[], stdin: string, env?: Record<string, string>): Promise<ProcessRun>;
  dispose(): void;
}

export function createHostSandbox(adapter: HostAdapter, options: SandboxOptions = {}): HostSandbox {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether host ç ')));
  const root = join(dir, 'project');
  const home = join(dir, 'home');
  mkdirSync(root);
  mkdirSync(home);
  const env = options.env?.(home) ?? {};
  const hostBinary = join(dir, 'bin', adapter.installer.binaryNames[0] ?? adapter.id);
  mkdirSync(dirname(hostBinary));
  writeFileSync(hostBinary, 'fake host binary');
  const version = options.version ?? adapter.installer.provenVersions[0] ?? 'UNKNOWN';

  const host = <T>(
    input: Partial<HostCommandInput> & Pick<HostCommandInput, 'subcommand'>,
    deps: Partial<HostInstallDeps> = {},
  ): Promise<T> =>
    runHostCommand({ host: adapter.id, root, ...input }, PACKAGE_ROOT, {
      loadAdapter: async () => adapter,
      deps: {
        homeDir: home,
        env,
        resolveBinary: () => hostBinary,
        run: async () => ({ status: 0, stdout: `${version}\n`, timedOut: false }),
        ...deps,
      },
    }) as Promise<T>;

  const context = (scope: InstallScope) => ({
    scope,
    root: scope === 'project' ? root : null,
    homeDir: home,
    env,
    nodePath: process.execPath,
    binPath: DIST_BIN,
    enforce: false,
  });
  const configPath = (scope: InstallScope = 'project'): string => adapter.installer.configPath(context(scope));
  const provider = (name: string, body: object): void => {
    const target = join(root, '.aether', 'providers');
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, name), JSON.stringify(body));
  };

  const run: HostSandbox['run'] = (command, args, stdin, extraEnv = {}) =>
    new Promise((done, reject) => {
      const childEnv: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
      // Markers of an outer agent must not reach the adapter under test.
      for (const key of Object.keys(childEnv)) {
        if (/^(AI_AGENT$|COPILOT_|CLAUDE|CODEX_)/i.test(key)) delete childEnv[key];
      }
      const start = performance.now();
      const child = spawn(command, [...args], { env: { ...childEnv, ...extraEnv }, cwd: dir });
      let stdout = '';
      let stderr = '';
      child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
      child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
      child.stdin.on('error', () => {});
      child.stdin.end(stdin);
      const guard = setTimeout(() => {
        child.kill();
        reject(new Error('hook did not exit'));
      }, 15_000);
      child.on('error', reject);
      child.on('close', (code) => {
        clearTimeout(guard);
        done({ code, stdout, stderr, elapsedMs: performance.now() - start });
      });
    });

  return {
    dir,
    root,
    home,
    hostBinary,
    run,
    hook: (payload, call = {}) =>
      run(
        process.execPath,
        [
          DIST_BIN, 'hook', 'run', '--host', adapter.id, '--root', root,
          ...(call.eventArg ? ['--event', call.eventArg] : []),
          ...(call.enforce ? ['--enforce'] : []),
        ],
        JSON.stringify(payload),
        call.env,
      ),
    configPath,
    manifestPath: (scope = 'project') =>
      join(scope === 'project' ? root : home, '.aether', 'hosts', `${adapter.id}.json`),
    host,
    install: (extra = {}, deps = {}) => host<InstallReport>({ subcommand: 'install', ...extra }, deps),
    uninstall: (extra = {}) => host<UninstallReport>({ subcommand: 'uninstall', ...extra }),
    writeConfig: (text, scope = 'project') => {
      mkdirSync(dirname(configPath(scope)), { recursive: true });
      writeFileSync(configPath(scope), text);
    },
    writeHandoff: (scope, objective, revision = 'v1') =>
      provider('handoff.json', {
        schema: 'themis.TaskHandoff/v3',
        task_id: 'T-1',
        revision,
        digest: `sha256:${'1'.repeat(64)}`,
        scope,
        write_scope: ['src/'],
        objective,
        acceptance_criteria: ['works'],
        layer_hint: 'L0',
      }),
    writeAuthorization: (scope, overrides = {}) =>
      provider('authorization.json', {
        schema: 'themis.TaskAuthorization/v3',
        authorization_id: 'auth-1',
        task_id: 'T-1',
        task_revision_digest: `sha256:${'1'.repeat(64)}`,
        scope,
        status: 'active',
        issued_at: '2020-01-01T00:00:00.000Z',
        expires_at: '2999-01-01T00:00:00.000Z',
        ...overrides,
      }),
    telemetry: () => {
      const path = join(root, '.aether', 'telemetry', 'hooks.ndjson');
      if (!existsSync(path)) return [];
      return readFileSync(path, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Record<string, unknown>);
    },
    dispose: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** Every file (with content) and directory under `dir`, to prove nothing changed. */
export function snapshotTree(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const path = join(current, name);
      const stat = lstatSync(path);
      const key = relative(dir, path);
      if (stat.isSymbolicLink()) out[key] = 'link';
      else if (stat.isDirectory()) {
        out[key] = 'dir';
        walk(path);
      } else out[key] = readFileSync(path).toString('base64');
    }
  };
  walk(dir);
  return out;
}

const parse = (text: string): unknown => JSON.parse(text.replace(/^﻿/, '')) as unknown;

/** True when everything in `original` is still present in `current`. */
function contains(current: unknown, original: unknown): boolean {
  if (Array.isArray(original)) {
    return Array.isArray(current) && original.every((item) => current.some((other) => contains(other, item)));
  }
  if (original !== null && typeof original === 'object') {
    return (
      current !== null &&
      typeof current === 'object' &&
      Object.entries(original).every(([key, value]) => contains((current as Record<string, unknown>)[key], value))
    );
  }
  return current === original;
}

export interface HostBatteryOptions extends SandboxOptions {
  readonly adapter: HostAdapter;
  /** A pre-existing host config with third-party hooks and keys, in any formatting. */
  readonly existingConfig: string;
  /** What the user edits after install; applied to the parsed document. */
  readonly userEdit: (document: Record<string, unknown>) => void;
  /** Environment that points the user-scope config at a UNC path, when the host has such a variable. */
  readonly uncUserEnv?: Record<string, string>;
  /** One case per native event the adapter installs (the battery checks none is missing). */
  readonly latency: readonly LatencyCase[];
}

export interface LatencyCase {
  readonly nativeEvent: string;
  readonly eventArg?: string;
  readonly enforce?: boolean;
  /** Effect the telemetry must record: a fast neutral answer proves nothing. */
  readonly effect: string;
  /** Runs once, after install and after a handoff and an active authorization were written. */
  readonly prepare?: (box: HostSandbox, scope: ScopeRef) => void | Promise<void>;
  /** A payload that is new for each attempt. */
  readonly payload: (box: HostSandbox, attempt: number) => object;
  readonly verify?: (stdout: string) => void;
}

export function describeHostBattery(options: HostBatteryOptions): void {
  const { adapter } = options;

  describe(`${adapter.id}: install battery`, () => {
    let box: HostSandbox;
    beforeEach(() => {
      box = createHostSandbox(adapter, options);
    });
    afterEach(() => box.dispose());

    const config = (scope: InstallScope = 'project'): Buffer => readFileSync(box.configPath(scope));

    it('AT-502: plan writes nothing and leaves the existing config alone', async () => {
      box.writeConfig(options.existingConfig);
      const before = snapshotTree(box.dir);
      await box.host({ subcommand: 'plan' });
      expect(snapshotTree(box.dir)).toEqual(before);
    });

    it('AT-503: install writes recognizable entries and a manifest', async () => {
      const report = await box.install();
      expect(report.action).toBe('created');
      expect(report.target).toBe(box.configPath());
      expect(hasAetherMarker(parse(config().toString('utf8')), adapter.id)).toBe(true);
      expect(existsSync(box.manifestPath())).toBe(true);
    });

    it.each([false, true])('AT-504: a second install changes no byte (enforce=%s)', async (enforce) => {
      box.writeConfig(options.existingConfig);
      await box.install({ enforce });
      const before = snapshotTree(box.dir);
      const mtime = statSync(box.configPath()).mtimeMs;
      expect((await box.install({ enforce })).action).toBe('none');
      expect(snapshotTree(box.dir)).toEqual(before);
      expect(statSync(box.configPath()).mtimeMs).toBe(mtime);
    });

    it('AT-505: uninstall restores the original bytes; third-party content survives meanwhile', async () => {
      box.writeConfig(options.existingConfig);
      const original = config();
      await box.install();
      expect(contains(parse(config().toString('utf8')), parse(options.existingConfig))).toBe(true);
      await box.install({ enforce: true });
      expect((await box.uninstall()).action).toBe('restored');
      expect(config().equals(original)).toBe(true);
      expect(existsSync(box.manifestPath())).toBe(false);
    });

    it('AT-505: a config created by install is removed again, with its directory', async () => {
      await box.install();
      expect((await box.uninstall()).action).toBe('deleted');
      expect(existsSync(box.configPath())).toBe(false);
      const parent = dirname(box.configPath());
      if (parent !== box.root) expect(existsSync(parent)).toBe(false);
    });

    it('AT-506: uninstall keeps what the user changed afterwards', async () => {
      box.writeConfig(options.existingConfig);
      await box.install();
      const edited = parse(config().toString('utf8')) as Record<string, unknown>;
      options.userEdit(edited);
      box.writeConfig(JSON.stringify(edited, null, 4));
      expect((await box.uninstall()).action).toBe('edited');
      const expected = parse(options.existingConfig) as Record<string, unknown>;
      options.userEdit(expected);
      expect(parse(config().toString('utf8'))).toEqual(expected);
    });

    it('AT-512: invalid JSON fails before anything is written', async () => {
      box.writeConfig('{ "hooks": { ');
      const before = snapshotTree(box.dir);
      for (const subcommand of ['install', 'uninstall'] as const) {
        const run = box.host({ subcommand });
        await expect(run).rejects.toMatchObject({ exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS });
        expect(snapshotTree(box.dir)).toEqual(before);
      }
    });

    it('AT-510: a linked config directory fails before anything is written', async () => {
      const first = relative(box.root, box.configPath()).split(sep)[0] as string;
      const outside = join(box.dir, 'outside');
      mkdirSync(outside);
      symlinkSync(outside, join(box.root, first), 'junction');
      const before = snapshotTree(box.dir);
      await expect(box.install()).rejects.toMatchObject({ exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS });
      expect(snapshotTree(box.dir)).toEqual(before);
    });

    it('AT-511: UNC paths fail before anything is written', async () => {
      const before = snapshotTree(box.dir);
      const unc = '\\\\server\\share\\project';
      await expect(box.install({ root: unc })).rejects.toMatchObject({ exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS });
      await expect(box.install({}, { homeDir: unc })).rejects.toMatchObject({
        exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      });
      if (options.uncUserEnv) {
        await expect(box.install({ installScope: 'user' }, { env: options.uncUserEnv })).rejects.toMatchObject({
          exitCode: EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        });
      }
      expect(snapshotTree(box.dir)).toEqual(before);
    });

    it('AT-508: user scope only touches the fake home, and restores it', async () => {
      box.writeConfig(options.existingConfig, 'user');
      const original = config('user');
      const project = snapshotTree(box.root);
      await box.install({ installScope: 'user' });
      expect(box.configPath('user').startsWith(box.home)).toBe(true);
      expect(hasAetherMarker(parse(config('user').toString('utf8')), adapter.id)).toBe(true);
      expect((await box.uninstall({ installScope: 'user' })).action).toBe('restored');
      expect(config('user').equals(original)).toBe(true);
      expect(snapshotTree(box.root)).toEqual(project);
    });

    it('AT-539: every installed event has a latency case', () => {
      const installed = adapter.capabilities.filter((c) => c.capability !== 'N/D').flatMap((c) => c.nativeEvents);
      expect([...new Set(options.latency.map((c) => c.nativeEvent))].sort()).toEqual([...new Set(installed)].sort());
    });

    it.each(options.latency)(
      `AT-539: a cold $nativeEvent hook answers in under ${LATENCY_LIMIT_MS} ms ($effect)`,
      async (latency) => {
        const { scope } = await box.install({ enforce: latency.enforce ?? false });
        box.writeHandoff(scope, 'NONCE-latency');
        box.writeAuthorization(scope);
        await latency.prepare?.(box, scope);
        const times: number[] = [];
        for (let attempt = 0; attempt < LATENCY_ATTEMPTS; attempt += 1) {
          await waitForIdleMachine();
          const result = await box.hook(latency.payload(box, attempt), {
            ...(latency.eventArg ? { eventArg: latency.eventArg } : {}),
            ...(latency.enforce ? { enforce: true } : {}),
          });
          expect([result.code, result.stderr]).toEqual([0, '']);
          expect(box.telemetry().at(-1)).toMatchObject({ native_event: latency.nativeEvent, effect: latency.effect });
          latency.verify?.(result.stdout);
          times.push(Math.round(result.elapsedMs));
          if (result.elapsedMs < LATENCY_LIMIT_MS) break;
        }
        expect(Math.min(...times), `cold runs: ${times.join(', ')} ms`).toBeLessThan(LATENCY_LIMIT_MS);
      },
      90_000,
    );
  });
}
