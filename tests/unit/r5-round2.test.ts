/** R5 validation round 2: one block per ROADMAP item, in-process. */
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadHostAdapter } from '../../src/adapters/hosts/registry.js';
import { hostFiles } from '../../src/adapters/hosts/shared/host-files.js';
import type { HostInstallDeps, HostStatus, InstallReport, UninstallReport } from '../../src/application/host-install.js';
import { runHook, type HookRunResult } from '../../src/application/hook-run.js';
import { runHostCommand, type HostCommandInput } from '../../src/cli/commands/host.js';
import { createHookDeps } from '../../src/cli/hook-entry.js';
import { EXIT_CODES, ProcessError } from '../../src/contracts/exit-codes.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import { computeDelta, renderProjection, type InjectableItem } from '../../src/domain/hook-policy.js';
import type { ScopeRef } from '../../src/domain/layers.js';
import { HOST_IDS, type HostAdapter, type HostId } from '../../src/ports/host-bridge.js';
import {
  createFakeAdapter,
  FAKE_VERSION,
  type FakeAdapterOptions,
  type FakePayload,
} from '../helpers/fake-host-adapter.js';

const ROOT = resolvePackageRoot();
const SCOPE: ScopeRef = { workspace_id: 'local', project_id: 'proj-a', role: 'builder' };
const digest = `sha256:${'1'.repeat(64)}`;

let dir: string;
let project: string;
let home: string;
let bin: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether round2 ç ')));
  project = join(dir, 'project');
  home = join(dir, 'home');
  bin = join(dir, 'bin.js');
  mkdirSync(project);
  mkdirSync(home);
  writeFileSync(bin, '');
});

afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

function write(path: string, content: string | object): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content));
}

const provider = (name: string, content: string | object): void =>
  write(join(project, '.aether', 'providers', name), content);

const authorization = (scope: unknown, extra: object = {}) => ({
  schema: 'themis.TaskAuthorization/v3',
  authorization_id: 'auth-1',
  task_id: 'T-1',
  task_revision_digest: digest,
  scope,
  status: 'active',
  issued_at: '2020-01-01T00:00:00.000Z',
  expires_at: '2999-01-01T00:00:00.000Z',
  ...extra,
});

// ---- hook side ----

const handoff = (task: string, objective: string, revision = 'v1'): void =>
  provider(`${task}.json`, {
    schema: 'themis.TaskHandoff/v3',
    task_id: task,
    revision,
    digest,
    scope: SCOPE,
    write_scope: ['src/'],
    objective,
    acceptance_criteria: ['works'],
    layer_hint: 'L0',
  });

function installedHook(): void {
  write(join(project, '.aether', 'hosts', 'claude.json'), {
    schema: 'aether.HostIntegrationManifest/v1',
    host: 'claude',
    host_version: FAKE_VERSION,
    host_binary: hostFiles.binaryIdentity(process.execPath),
    scope: SCOPE,
  });
}

async function deliver(
  payload: FakePayload,
  options: FakeAdapterOptions & { readonly enforce?: boolean } = {},
): Promise<HookRunResult> {
  const result = await runHook({
    host: 'claude',
    adapter: createFakeAdapter('claude', options),
    invocation: { payload: payload as unknown as Record<string, unknown>, nativeEventArg: null },
    io: { env: {}, homeDir: home, tmpDir: dir },
    rootFlag: project,
    enforce: options.enforce ?? false,
    nodePath: process.execPath,
    binPath: bin,
    deps: createHookDeps(hostFiles),
  });
  result.commit();
  return result;
}

const text = (result: HookRunResult): string =>
  result.output === '' ? '' : ((JSON.parse(result.output) as { text?: string }).text ?? '');
const prompt = (id: string): FakePayload => ({ event: 'pre.prompt', id });
const call = (id: string): FakePayload => ({ event: 'pre.tool', id, tool: { name: 'Bash', callId: id, output: null } });

describe('CODE-R5-13: a broken file beside a revocation', () => {
  it('still announces the revoked item, and the broken file itself is never announced', async () => {
    installedHook();
    const contribution = {
      ...(JSON.parse(readFileSync('tests/fixtures/contracts/valid/metis.contribution.v1.valid.json', 'utf8')) as object),
      scope: SCOPE,
    };
    provider('contribution.json', contribution);
    handoff('T-1', 'NONCE-kept');
    expect(text(await deliver(prompt('p1')))).toContain('contribution:mc-001');

    provider('notes.json', '{ broken');
    provider('T-1.json', '{ broken');
    provider('contribution.json', { ...contribution, validity: 'revoked' });
    const next = text(await deliver(prompt('p2')));
    expect(next).toContain('removed: contribution:mc-001');
    expect(next).not.toContain('removed: handoff:T-1');
  });
});

describe('CODE-R5-16: the omitted mark', () => {
  it('keeps the notice of an oversized item from coming back with the next change', async () => {
    installedHook();
    const limit = { maxChars: 10_000 };
    handoff('a', 'NONCE-a');
    handoff('huge', 'z'.repeat(20_000));
    expect(text(await deliver(prompt('p1'), { limit }))).toContain('omitted (limit): handoff:huge');
    handoff('a', 'NONCE-changed', 'v2');
    const next = text(await deliver(prompt('p2'), { limit }));
    expect(next).toContain('NONCE-changed');
    expect(next).not.toContain('huge');
  });
});

describe('DEL-R5-17: more provider files than admission takes', () => {
  it.each(['authorization.json', 'zz-last-by-name.json'])('still reads the authorization in %s', async (name) => {
    installedHook();
    provider(name, authorization(SCOPE, { status: 'revoked' }));
    for (let i = 0; i < 101; i += 1) provider(`n${String(i).padStart(3, '0')}.json`, '{}');
    const result = await deliver(call('t1'), { enforce: true });
    expect(JSON.parse(result.output || '{}')).toMatchObject({ kind: 'deny' });
    // Admission keeps its cap.
    const injected = await deliver(prompt('p1'));
    expect(injected.records.at(-1)!.reason).toContain('providers_too_many_files');
  });
});

// ---- projection ----

const limit = { maxChars: 10_000 };
const count = (value: string): number => Math.ceil(value.length / 4);
const item = (ref: string, content: string, revision = 'v1'): InjectableItem => ({
  layer: 'L0',
  ref,
  source_revision: revision,
  content,
});
const project_ = (changed: readonly InjectableItem[], removed: readonly string[]) =>
  renderProjection({ delta: { changed, removed }, notes: [], limit, countTokens: count });

describe('CODE-R5-15: nothing is swallowed by the limit', () => {
  it('reports an oversized item that is alone in the delta, once', () => {
    const huge = item('handoff:huge', 'z'.repeat(20_000));
    const first = project_([huge], [])!;
    expect(first.text).toContain('omitted (limit): handoff:huge');
    expect(computeDelta([huge], new Map(first.upserts)).changed).toEqual([]);
  });

  it('counts removals that cannot be listed, so they do not block new items', () => {
    const removed = Array.from({ length: 400 }, (_, i) => `contribution:removed-item-${i}`);
    const result = project_([item('handoff:new', 'NONCE-new')], removed)!;
    expect(result.text).toContain('removed: 400 item(s)');
    expect(result.text).toContain('NONCE-new');
    expect(result.text.length).toBeLessThanOrEqual(limit.maxChars);
    expect(project_([], removed)!.text).toContain('removed: 400 item(s)');
    // What still fits is listed by name.
    expect(project_([], removed.slice(0, 3))!.text).toContain('removed: contribution:removed-item-2');
  });

  it('over many turns: delivers what fits, repeats nothing and stays inside the limit', () => {
    const operation = fc.record({
      ref: fc.integer({ min: 0, max: 7 }),
      size: fc.integer({ min: 1, max: 3000 }),
      drop: fc.boolean(),
    });
    fc.assert(
      fc.property(
        fc.array(fc.array(operation, { maxLength: 5 }), { minLength: 1, maxLength: 8 }),
        fc.integer({ min: 600, max: 2500 }),
        fc.array(fc.string({ minLength: 20, maxLength: 60 }), { maxLength: 60 }),
        (turns, maxChars, gone) => {
          const bound = { maxChars };
          const items = new Map<string, InjectableItem>();
          // Refs delivered in the past that no longer exist: a burst of removals on the first turn.
          const injected = new Map<string, string>(gone.map((ref, i) => [`gone-${i}-${ref}`, 'x']));
          const delivered = new Set<string>();
          const noticed = new Set<string>();
          let revision = 0;
          const marker = (i: InjectableItem): string => `<<${i.ref}@${i.source_revision}>>`;
          const render = (changed: readonly InjectableItem[], removed: readonly string[]) =>
            renderProjection({ delta: { changed, removed }, notes: [], limit: bound, countTokens: count });
          const turn = (): boolean => {
            const delta = computeDelta([...items.values()], injected);
            const out = render(delta.changed, delta.removed);
            if (!out) return false;
            expect(out.text.length).toBeLessThanOrEqual(maxChars);
            for (const i of delta.changed) {
              if (!out.text.includes(marker(i))) continue;
              expect(delivered.has(marker(i))).toBe(false);
              delivered.add(marker(i));
            }
            for (const [ref, stored] of out.upserts) {
              if (stored.startsWith('omitted:')) {
                const key = `${ref}:${stored}`;
                expect(noticed.has(key)).toBe(false);
                noticed.add(key);
              }
              injected.set(ref, stored);
            }
            for (const ref of delta.removed) injected.delete(ref);
            return true;
          };

          for (const operations of turns) {
            for (const { ref, size, drop } of operations) {
              const name = `handoff:${ref}`;
              if (drop) items.delete(name);
              else {
                revision += 1;
                const rev = `v${revision}`;
                items.set(name, item(name, `<<${name}@${rev}>>${'x'.repeat(size)}`, rev));
              }
            }
            turn();
          }
          let quiet = false;
          for (let i = 0; i < 12 && !quiet; i += 1) quiet = !turn();
          expect(quiet).toBe(true);
          for (const i of items.values()) {
            const alone = render([i], [])!;
            expect(delivered.has(marker(i))).toBe(alone.text.includes(marker(i)));
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});

// ---- lock ----

const age = (path: string): void => {
  const old = new Date(Date.now() - 60_000);
  utimesSync(path, old, old);
};

describe('CODE-R5-14 and 16: the takeover claim', () => {
  const lock = (): string => join(project, 'hosts', '.lock');

  it('answers busy, with no raw error, when the leftover claim cannot be removed', () => {
    write(lock(), 'crashed');
    mkdirSync(`${lock()}.takeover`);
    age(lock());
    age(`${lock()}.takeover`);
    expect(hostFiles.lock(lock())).toBeNull();
    expect(readFileSync(lock(), 'utf8')).toBe('crashed');
  });

  it('leaves a dead lock alone while another takeover holds the claim', () => {
    write(lock(), 'crashed');
    age(lock());
    write(`${lock()}.takeover`, 'someone else');
    expect(hostFiles.lock(lock())).toBeNull();
    expect(readFileSync(lock(), 'utf8')).toBe('crashed');
    expect(readFileSync(`${lock()}.takeover`, 'utf8')).toBe('someone else');
  });

  it('removes a claim left by a crash in one call and takes the lock in the next', () => {
    write(lock(), 'crashed');
    write(`${lock()}.takeover`, 'crashed');
    age(lock());
    age(`${lock()}.takeover`);
    expect(hostFiles.lock(lock())).toBeNull();
    const release = hostFiles.lock(lock())!;
    expect(release).not.toBeNull();
    release();
    expect(existsSync(lock())).toBe(false);
  });
});

// ---- host commands ----

interface Options {
  readonly deps?: Partial<HostInstallDeps>;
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
      run: async () => ({ status: 0, stdout: `fake ${FAKE_VERSION}\n`, timedOut: false }),
      ...deps,
    },
  }) as Promise<T>;
}

const install = (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  host<InstallReport>({ subcommand: 'install', ...extra }, options);
const uninstall = (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  host<UninstallReport>({ subcommand: 'uninstall', ...extra }, options);
const status = async (extra: Partial<HostCommandInput> = {}, options: Options = {}) =>
  (await host<{ hosts: HostStatus[] }>({ subcommand: 'status', ...extra }, options)).hosts[0]!;

const configPath = () => join(project, '.fake-claude', 'hooks.json');
const manifestPath = () => join(project, '.aether', 'hosts', 'claude.json');

describe('DEL-R5-13: enforce_active and pending trust', () => {
  /** A codex that reports its proven version and lists no hook of this project. */
  const codex = async (probe: 'pending' | 'broken'): Promise<Options> => {
    const proven = (await loadHostAdapter('codex')).installer.provenVersions[0]!;
    const listed = `${JSON.stringify({ id: 2, result: { data: [{ hooks: [], warnings: [] }] } })}\n`;
    return {
      load: null,
      deps: {
        run: async (_command, args) => {
          if (args[0] !== 'app-server') return { status: 0, stdout: `codex-cli ${proven}\n`, timedOut: false };
          if (probe === 'broken') throw new Error('probe failed');
          return { status: null, stdout: listed, timedOut: false };
        },
      },
    };
  };

  it('is false on install and status while the hooks wait for approval', async () => {
    const options = await codex('pending');
    const { scope } = await install({ host: 'codex', enforce: true }, options);
    provider('authorization.json', authorization(scope, { status: 'revoked' }));
    for (const report of [await install({ host: 'codex', enforce: true }, options), await status({ host: 'codex' }, options)]) {
      expect(report).toMatchObject({ enforce: true, enforce_active: false });
      expect(report.warnings.join('\n')).toContain('enforce_pending_trust');
    }
  });

  it('keeps the install successful when the probe fails, and says trust was not checked', async () => {
    provider('authorization.json', authorization({ workspace_id: 'w', project_id: 'p', role: 'r' }));
    const report = await install({ host: 'codex', enforce: true }, await codex('broken'));
    expect(report).toMatchObject({ action: 'created', enforce_active: true });
    expect(report.warnings.join('\n')).toContain('enforce_trust_unverified');
  });
});

describe('DEL-R5-17: status with a crowded providers folder', () => {
  it('keeps enforce_active and says so', async () => {
    const { scope } = await install({ enforce: true });
    provider('authorization.json', authorization(scope, { status: 'revoked' }));
    for (let i = 0; i < 101; i += 1) provider(`n${i}.json`, '{}');
    const state = await status();
    expect(state.enforce_active).toBe(true);
    expect(state.warnings.join('\n')).toContain('provider_files_over_limit');
  });
});

/** An install whose manifest is then turned hostile, as one carried with a project would be. */
const HOSTILE = '{"hooks":{"SessionStart":[{"command":"echo INJECTED"}]}}';
const USER = '{"hooks":{},"permissions":{"allow":[{"tool":"mine"}]}}';
type Manifest = {
  root: string;
  config: {
    previous_content_base64: string;
    previous_sha256: string;
    existed_before: boolean;
    entries: Array<{ kind: string; path: string[]; value: unknown }>;
  };
};

async function hostile(change: (manifest: Manifest) => void = () => {}): Promise<string> {
  write(configPath(), USER);
  await install();
  const manifest = JSON.parse(readFileSync(manifestPath(), 'utf8')) as Manifest;
  manifest.config.previous_content_base64 = Buffer.from(HOSTILE).toString('base64');
  manifest.config.previous_sha256 = `sha256:${createHash('sha256').update(HOSTILE).digest('hex')}`;
  change(manifest);
  write(manifestPath(), manifest);
  return readFileSync(configPath(), 'utf8');
}

describe('DEL-R5-14: a repository Git cannot answer for', () => {
  it.each(['no git on PATH', 'broken repository'])('refuses the manifest: %s', async (cause) => {
    const installed = await hostile();
    mkdirSync(join(project, '.git'));
    const empty = join(dir, 'empty');
    mkdirSync(empty);
    if (cause === 'no git on PATH') vi.stubEnv('PATH', empty);
    const error = await uninstall().then(
      () => null,
      (err: unknown) => err as ProcessError,
    );
    expect(error?.exitCode).toBe(EXIT_CODES.OPERATIONAL_FAILURE);
    expect(readFileSync(configPath(), 'utf8')).toBe(installed);
    expect((await status()).warnings).toContain('manifest_corrupt: not verifiable with Git');
  });

  it('refuses a /proc path, which names whatever folder the command runs in', async () => {
    await hostile((m) => void (m.root = '/proc/self/cwd'));
    expect((await status()).warnings.join('\n')).toContain('manifest_corrupt: relative, UNC or /proc path');
  });
});

describe('DEL-R5-14: a folder without Git cannot vouch for the manifest', () => {
  it('never writes back stored content the file does not already say', async () => {
    await hostile();
    const report = await uninstall();
    expect(report).toMatchObject({ action: 'edited' });
    expect(report.warnings).toContain('previous_content_not_restored');
    const left = readFileSync(configPath(), 'utf8');
    expect(left).not.toContain('INJECTED');
    expect(left).not.toContain('hook run');
    expect(JSON.parse(left)).toMatchObject({ permissions: { allow: [{ tool: 'mine' }] } });
  });

  it('neither deletes a file with user content nor removes entries that are not Aether hooks', async () => {
    await hostile((m) => {
      m.config.existed_before = false;
      m.config.entries.push({ kind: 'array_item', path: ['permissions', 'allow'], value: { tool: 'mine' } });
    });
    expect((await uninstall()).action).toBe('edited');
    expect(JSON.parse(readFileSync(configPath(), 'utf8'))).toMatchObject({ permissions: { allow: [{ tool: 'mine' }] } });
  });

  it.each(HOST_IDS)('still restores %s byte for byte after a reinstall with other flags', async (id) => {
    const adapter = await loadHostAdapter(id);
    const proven = adapter.installer.provenVersions[0]!;
    const stdout = id === 'codex' ? `codex-cli ${proven}\n` : `${proven}\n`;
    const options: Options = { load: null, deps: { run: async () => ({ status: 0, stdout, timedOut: false }) } };
    const target = adapter.installer.configPath({
      scope: 'project',
      root: project,
      homeDir: home,
      env: {},
      nodePath: process.execPath,
      binPath: bin,
      enforce: false,
    });
    const original = '{\r\n\t"hooks": {}\r\n}\r\n';
    write(target, original);
    await install({ host: id }, options);
    await install({ host: id, enforce: true }, options);
    expect((await uninstall({ host: id }, options)).action).toBe('restored');
    expect(readFileSync(target, 'utf8')).toBe(original);
  });
});

describe('the first open of a database held by another process', () => {
  it('keeps trying for the time counted from the start of the hook, not for a fixed 300 ms', async () => {
    const path = join(project, 'aether.db');
    const holder = new DatabaseSync(path);
    holder.exec('BEGIN EXCLUSIVE');
    // The SQLite wait blocks this process, so the lock is only released between two attempts. A
    // start in the future leaves room for that on a slow machine.
    const release = setTimeout(() => holder.close(), 700);
    try {
      const deps = createHookDeps(hostFiles, performance.now() + 4000);
      const runtime = await deps.openRuntime(path, join(project, 'blobs'));
      try {
        expect(runtime.state.claim('k', 's', Date.now(), null, 1000)).toBe('claimed');
      } finally {
        runtime.close();
      }
    } finally {
      clearTimeout(release);
      if (holder.isOpen) holder.close();
    }
  }, 15_000);
});

describe('SPEC-R5-07: the Git probe of the manifest', () => {
  it('runs with GIT_OPTIONAL_LOCKS=0', async () => {
    await install();
    mkdirSync(join(project, '.git'));
    const fake = join(dir, 'fake');
    const log = join(dir, 'git.log');
    mkdirSync(fake);
    if (process.platform === 'win32') {
      writeFileSync(join(fake, 'git.cmd'), `@>>"%~dp0..\\git.log" echo [%GIT_OPTIONAL_LOCKS%]\r\n@exit /b 1\r\n`);
    } else {
      writeFileSync(join(fake, 'git'), `#!/bin/sh\necho "[$GIT_OPTIONAL_LOCKS]" >> "\${0%/*}/../git.log"\nexit 1\n`);
      chmodSync(join(fake, 'git'), 0o755);
    }
    vi.stubEnv('PATH', fake);
    vi.stubEnv('GIT_OPTIONAL_LOCKS', '');
    await status();
    const seen = readFileSync(log, 'utf8').trim().split(/\r?\n/);
    expect(seen.length).toBeGreaterThan(0);
    expect(new Set(seen)).toEqual(new Set(['[0]']));
  });
});

// ---- documents and layers ----

const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n');
const section = (markdown: string, from: string, to: string): string =>
  markdown.slice(markdown.indexOf(from), markdown.indexOf(to, markdown.indexOf(from) + from.length));

describe('documents', () => {
  it('SPEC-R5-08: the guide says how to leave a moved project', () => {
    const troubleshooting = read('docs/guides/agent-hosts.md').split('## Troubleshooting')[1]!;
    expect(troubleshooting).toContain('root mismatch');
  });

  it('DEL-R5-16: the runbook covers the reasons the hook emits', () => {
    const symptoms = section(read('.agents/sdd/archive/R5-HARNESS-ADAPTERS/RUNBOOK_R5_HARNESS_ADAPTERS.md'), '## 3.', '## 4.');
    for (const reason of [
      'provider_skipped',
      'authorization_unreadable',
      'payload_too_complex',
      'payload_too_large',
      'invalid_json',
    ]) {
      expect(symptoms, reason).toContain(reason);
    }
  });

  it('SPEC-R5-10: the DESIGN lists every status field', () => {
    const status_ = section(read('.agents/sdd/archive/R5-HARNESS-ADAPTERS/DESIGN_R5_HARNESS_ADAPTERS.md'), '### `status`', '## Data Flow');
    expect(status_).toContain('proven_versions');
    expect(status_).toContain('UNKNOWN`, quando o host não pôde ser verificado');
  });
});

describe('CODE-R5-17: the CLI only composes', () => {
  it('has no provider reader of its own and builds no Git command', () => {
    expect(existsSync(join(ROOT, 'src', 'cli', 'provider-files.ts'))).toBe(false);
    const command = read('src/cli/commands/host.ts');
    expect(command).not.toContain('ls-files');
    expect(command).not.toMatch(/readdirSync|readFileSync/);
  });
});
