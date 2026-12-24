/**
 * `aether hook run` as a process. Runs the built CLI from a throwaway copy of the package, with the
 * fake adapter transpiled where the real adapters live. Needs `npm run build` first.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import ts from 'typescript';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HOOK_DEADLINE_MS } from '../../src/cli/hook-entry.js';
import { hostFiles } from '../../src/adapters/hosts/shared/host-files.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import { FAKE_VERSION } from '../helpers/fake-host-adapter.js';

const ROOT = resolvePackageRoot();
const HOSTS = ['claude', 'codex', 'copilot', 'antigravity'] as const;
const SECRET = 'ghp_abcdefghijklmnopqrstuvwxyz0123';

let base: string;
let pkg: string;
let projects = 0;

function transpile(source: string): string {
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2023, verbatimModuleSyntax: true },
  }).outputText;
}

function copyPackage(name: string): string {
  const target = join(base, name);
  for (const entry of ['dist', 'contracts', 'manifest.yaml', 'package.json']) {
    cpSync(join(ROOT, entry), join(target, entry), { recursive: true });
  }
  symlinkSync(join(ROOT, 'node_modules'), join(target, 'node_modules'), 'junction');
  const fake = transpile(readFileSync(join(ROOT, 'tests/helpers/fake-host-adapter.ts'), 'utf8'));
  for (const host of HOSTS) {
    const dir = join(target, 'dist', 'adapters', 'hosts', host);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'index.js'), `${fake}\nexport const hostAdapter = createFakeAdapter('${host}');\n`);
  }
  return target;
}

function project(options: { handoff?: string } = {}): string {
  const root = join(base, `project-${(projects += 1)}`);
  mkdirSync(join(root, '.aether', 'hosts'), { recursive: true });
  const scope = { workspace_id: 'local', project_id: 'proj-a', role: 'builder' };
  for (const host of HOSTS) {
    writeFileSync(
      join(root, '.aether', 'hosts', `${host}.json`),
      JSON.stringify({ schema: 'aether.HostIntegrationManifest/v1', host, host_version: FAKE_VERSION, host_binary: hostFiles.binaryIdentity(process.execPath), scope }),
    );
  }
  if (options.handoff !== undefined) {
    mkdirSync(join(root, '.aether', 'providers'), { recursive: true });
    writeFileSync(
      join(root, '.aether', 'providers', 'handoff.json'),
      JSON.stringify({
        schema: 'themis.TaskHandoff/v3',
        task_id: 'T-1',
        revision: 'v1',
        digest: `sha256:${'1'.repeat(64)}`,
        scope,
        write_scope: ['src/'],
        objective: options.handoff,
        acceptance_criteria: ['works'],
        layer_hint: 'L0',
      }),
    );
  }
  return root;
}

interface Run {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly elapsedMs: number;
}

interface RunOptions {
  readonly stdin?: string | Buffer | null;
  readonly packageDir?: string;
  readonly closeStdout?: boolean;
  readonly closeStderr?: boolean;
  readonly env?: Record<string, string>;
}

/** `stdin: null` leaves the pipe open forever. */
function run(args: readonly string[], options: RunOptions = {}): Promise<Run> {
  const start = performance.now();
  const child = spawn(process.execPath, [join(options.packageDir ?? pkg, 'dist', 'cli', 'bin.js'), ...args], {
    env: { ...process.env, ...options.env },
    cwd: base,
  });
  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8').on('data', (c: string) => (stdout += c));
  child.stderr.setEncoding('utf8').on('data', (c: string) => (stderr += c));
  if (options.closeStdout) child.stdout.destroy();
  if (options.closeStderr) child.stderr.destroy();
  child.stdin.on('error', () => {});
  if (options.stdin !== null) child.stdin.end(options.stdin ?? '');
  return new Promise((done, reject) => {
    const guard = setTimeout(() => {
      child.kill();
      reject(new Error('hook run did not exit'));
    }, 15_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(guard);
      done({ code, stdout, stderr, elapsedMs: performance.now() - start });
    });
  });
}

const hook = (host: string, root: string, payload: unknown, options: RunOptions = {}): Promise<Run> =>
  run(['hook', 'run', '--host', host, '--root', root], {
    stdin: typeof payload === 'string' || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload),
    ...options,
  });

const neutral = (host: string): string => (host === 'antigravity' ? '{}' : '');

function logRecords(root: string): Array<Record<string, unknown>> {
  const path = join(root, '.aether', 'telemetry', 'hooks.ndjson');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((l) => l !== '')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

function expectNeutral(result: Run, host = 'claude'): void {
  expect(result.code).toBe(0);
  expect(result.stdout).toBe(neutral(host));
}

beforeAll(() => {
  base = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether-entry-')));
  pkg = copyPackage('pkg');
});

afterAll(() => {
  // Drop the junction first so the removal never walks into the real node_modules.
  for (const name of ['pkg', 'broken', 'slow']) rmSync(join(base, name, 'node_modules'), { force: true, recursive: false });
  rmSync(base, { recursive: true, force: true });
});

describe('hook run never blocks the host', () => {
  it.each(HOSTS)('AT-515: empty stdin on %s', async (host) => {
    const result = await hook(host, project(), '');
    expectNeutral(result, host);
    expect(result.stderr).toContain('empty_payload');
  });

  it.each(HOSTS)('AT-516: truncated JSON on %s', async (host) => {
    const root = project();
    const result = await hook(host, root, '{"event":"pre.tool",');
    expectNeutral(result, host);
    expect(result.stderr).toContain('invalid_json');
    expect(logRecords(root).map((r) => r['reason'])).toEqual(['invalid_json']);
  });

  it('AT-517: more than 10 MiB leaves no database and no blob', async () => {
    const root = project();
    const result = await hook('claude', root, Buffer.alloc(10 * 1024 * 1024 + 1024, 'a'));
    expectNeutral(result);
    expect(result.stderr).toContain('payload_too_large');
    expect(existsSync(join(root, '.aether', 'aether.db'))).toBe(false);
    expect(existsSync(join(root, '.aether', 'blobs'))).toBe(false);
  });

  it.each(['stop', 'invented'])('AT-518: event %s', async (event) => {
    const result = await hook('claude', project(), { event });
    expectNeutral(result);
  });

  it.each([
    ['unknown host', ['--host', 'x']],
    ['missing host', []],
    ['invalid flag', ['--host', 'claude', '--nope']],
    ['flag without value', ['--host']],
    ['positional', ['--host', 'claude', 'extra']],
  ])('AT-518: %s', async (_name, args) => {
    const result = await run(['hook', 'run', ...args], { stdin: '{"event":"pre.tool"}' });
    expectNeutral(result);
  });

  it.each([['--host', 'antigravity'], ['--host=antigravity']])(
    'AT-518: an invalid flag still answers {} on antigravity (%s)',
    async (...flag) => {
      const result = await run(['hook', 'run', ...flag, '--nope'], { stdin: '{}' });
      expectNeutral(result, 'antigravity');
    },
  );

  it.each(['claude', 'antigravity'])('AT-521: stdin that never closes on %s', async (host) => {
    const result = await run(['hook', 'run', '--host', host, '--root', project()], { stdin: null });
    expectNeutral(result, host);
    expect(result.stderr).toContain('deadline');
    expect(result.elapsedMs).toBeGreaterThanOrEqual(1450);
    expect(result.elapsedMs).toBeLessThan(5000);
  });

  it('AT-521: the deadline holds while an import is still pending', async () => {
    const broken = copyPackage('broken');
    writeFileSync(
      join(broken, 'dist', 'adapters', 'hosts', 'claude', 'index.js'),
      'await new Promise(() => {});\nexport const hostAdapter = {};\n',
    );
    const result = await hook('claude', project(), { event: 'pre.tool' }, { packageDir: broken });
    expectNeutral(result);
    expect(result.stderr).toContain('deadline');
    expect(result.elapsedMs).toBeLessThan(5000);

    writeFileSync(join(broken, 'dist', 'adapters', 'hosts', 'claude', 'index.js'), 'not javascript {{{');
    const adapter = await hook('claude', project(), { event: 'pre.tool' }, { packageDir: broken });
    expectNeutral(adapter);
    expect(adapter.stderr).toContain('adapter_unavailable');

    writeFileSync(join(broken, 'dist', 'application', 'hook-run.js'), 'not javascript {{{');
    expectNeutral(await hook('claude', project(), { event: 'pre.tool' }, { packageDir: broken }));

    writeFileSync(join(broken, 'dist', 'cli', 'hook-entry.js'), 'not javascript {{{');
    expectNeutral(await hook('claude', project(), {}, { packageDir: broken }));
    expectNeutral(await hook('antigravity', project(), {}, { packageDir: broken }), 'antigravity');
  }, 30_000);

  it('AT-521: a corrupted database is neutral', async () => {
    const root = project({ handoff: 'ship it' });
    writeFileSync(join(root, '.aether', 'aether.db'), 'this is not a database'.repeat(100));
    const result = await hook('claude', root, { event: 'session.start', source: 'startup' });
    expectNeutral(result);
    expect(result.stderr).toContain('aether_hook');
  });

  it('AT-521: a closed stdout or stderr still exits 0', async () => {
    const payload = { event: 'session.start', source: 'startup' };
    const closedOut = await hook('claude', project({ handoff: 'ship it' }), payload, { closeStdout: true });
    expect(closedOut.code).toBe(0);
    const closedErr = await hook('claude', project(), '', { closeStderr: true });
    expectNeutral(closedErr);
  });
});

/** Holds an exclusive lock on the database from another process until killed. */
async function lockDatabase(db: string): Promise<() => Promise<void>> {
  const script =
    "const { DatabaseSync } = require('node:sqlite');" +
    "const db = new DatabaseSync(process.argv[1]); db.exec('BEGIN EXCLUSIVE');" +
    "process.stdout.write('locked'); setTimeout(() => {}, 60000);";
  const child = spawn(process.execPath, ['-e', script, db], { stdio: ['ignore', 'pipe', 'ignore'] });
  await new Promise<void>((done, reject) => {
    child.stdout.once('data', () => done());
    child.once('exit', () => reject(new Error('lock holder exited')));
  });
  return () =>
    new Promise((done) => {
      child.once('close', () => done());
      child.kill();
    });
}

/** Processes still alive that were started by `parent` (Windows keeps the id of a dead parent). */
function childProcesses(parent: number): string[] {
  if (process.platform === 'win32') {
    const found = spawnSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "ParentProcessId=${parent}" | ForEach-Object Name`],
      { encoding: 'utf8' },
    );
    expect(found.status).toBe(0);
    return found.stdout.split(/\r?\n/).filter((name) => name !== '' && name !== 'conhost.exe');
  }
  return readdirSync('/proc')
    .filter((pid) => /^\d+$/.test(pid))
    .filter((pid) => {
      try {
        const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
        return Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]) === parent;
      } catch {
        return false;
      }
    });
}

describe('claimed deliveries, locks and leftovers', () => {
  const big = (id: string): object => ({
    event: 'post.tool',
    id,
    tool: {
      name: 'Bash',
      callId: id,
      output: {
        inlineText: 'line of output\n'.repeat(3000),
        external: null,
        inlineComplete: true,
        delivery: 'replace',
        command: 'make',
        exitCode: 0,
      },
    },
  });

  it('F7: a use case cut by the deadline gives the claim back, and the redelivery acts once', async () => {
    const slow = copyPackage('slow');
    const dir = join(slow, 'dist', 'application');
    cpSync(join(dir, 'hook-post-tool.js'), join(dir, 'hook-post-tool.real.js'));
    writeFileSync(
      join(dir, 'hook-post-tool.js'),
      "import { runPostTool as real } from './hook-post-tool.real.js';\n" +
        'export const runPostTool = (input) =>\n' +
        "  process.env.AETHER_TEST_SLOW === '1' ? new Promise(() => {}) : real(input);\n",
    );
    const root = project();
    const cut = await hook('claude', root, big('slow-1'), { packageDir: slow, env: { AETHER_TEST_SLOW: '1' } });
    expectNeutral(cut);
    expect(cut.stderr).toContain('deadline');
    expect(cut.elapsedMs).toBeLessThan(5000);
    const again = await hook('claude', root, big('slow-1'), { packageDir: slow });
    expect(again.stdout).toContain('replace_output');
    expect((await hook('claude', root, big('slow-1'), { packageDir: slow })).stdout).toBe('');
    expect(logRecords(root).map((r) => r['effect'])).toEqual(['neutral', 'replace_output', 'duplicate']);
  }, 30_000);

  it('AT-519: another process holding the database lock never blocks the host', async () => {
    const root = project({ handoff: 'NONCE-lock' });
    await hook('claude', root, { event: 'session.start', source: 'startup' });
    const release = await lockDatabase(join(root, '.aether', 'aether.db'));
    try {
      for (const payload of [
        { event: 'session.start', source: 'resume', id: 'r' },
        big('locked'),
        { event: 'compaction', id: 'c' },
      ]) {
        const result = await hook('claude', root, payload);
        expectNeutral(result);
        expect(result.stderr).toMatch(/locked|busy/i);
        expect(result.elapsedMs).toBeLessThan(HOOK_DEADLINE_MS + 1000);
      }
    } finally {
      await release();
    }
  }, 30_000);

  it('AT-540: nothing the hook started outlives it', async () => {
    const root = project({ handoff: 'ship it' });
    const child = spawn(process.execPath, [join(pkg, 'dist', 'cli', 'bin.js'), 'hook', 'run', '--host', 'claude', '--root', root]);
    child.stdout.resume();
    child.stderr.resume();
    child.stdin.end(JSON.stringify(big('leftover')));
    await new Promise((done) => child.on('close', done));
    expect(childProcesses(child.pid!)).toEqual([]);
  }, 30_000);

  it('AT-540: adapters import only Node built-ins and their own package', () => {
    const base = join(ROOT, 'src', 'adapters', 'hosts');
    const files = readdirSync(base, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(3);
    for (const file of files) {
      const imports = [...readFileSync(join(base, file), 'utf8').matchAll(/(?:from|import\()\s*'([^']+)'/g)];
      expect(imports.map((m) => m[1]!).filter((m) => !/^(node:|\.)/.test(m)), file).toEqual([]);
      if (!file.endsWith('host-process.ts')) {
        expect(readFileSync(join(base, file), 'utf8'), file).not.toMatch(/child_process|detached|setInterval|\bfetch\(/);
      }
    }
  });
});

describe('output separation and process behaviour', () => {
  it('AT-522: success writes one JSON document to stdout and nothing to stderr', async () => {
    const root = project({ handoff: 'NONCE-entry' });
    const first = await hook('claude', root, { event: 'session.start', source: 'startup' });
    expect(first.code).toBe(0);
    expect(first.stderr).toBe('');
    expect(JSON.stringify(JSON.parse(first.stdout))).toBe(first.stdout);
    expect(first.stdout).toContain('NONCE-entry');
    const silent = await hook('claude', root, { event: 'pre.tool', tool: { name: 'x', callId: 'c', output: null } });
    expect(silent.code).toBe(0);
    expect(silent.stderr).toBe('');
  });

  it('AT-522: the other commands keep their exit codes', async () => {
    const described = await run(['describe', '--json']);
    expect(described.code).toBe(0);
    expect(described.stderr).toBe('');
    expect(() => JSON.parse(described.stdout) as unknown).not.toThrow();
    for (const args of [['no-such-command'], ['host', 'nope'], ['hook', 'nope']]) {
      const result = await run(args);
      expect(result.code, args.join(' ')).toBe(2);
      expect(result.stdout).toBe('');
      expect(() => JSON.parse(result.stderr) as unknown).not.toThrow();
    }
  });

  it('AT-535: two concurrent processes with the same payload produce one effect', async () => {
    for (let round = 0; round < 4; round += 1) {
      const root = project();
      const payload = {
        event: 'post.tool',
        id: `call-${round}`,
        tool: {
          name: 'Bash',
          callId: `call-${round}`,
          output: {
            inlineText: 'line of output\n'.repeat(3000),
            external: null,
            inlineComplete: true,
            delivery: 'replace',
            command: 'make',
            exitCode: 0,
          },
        },
      };
      const both = await Promise.all([hook('claude', root, payload), hook('claude', root, payload)]);
      expect(both.map((r) => r.code)).toEqual([0, 0]);
      expect(both.filter((r) => r.stdout !== '')).toHaveLength(1);
      expect(logRecords(root).map((r) => r['effect']).sort()).toEqual(['duplicate', 'replace_output']);
      const db = new DatabaseSync(join(root, '.aether', 'aether.db'), { readOnly: true });
      try {
        expect(db.prepare('SELECT COUNT(*) AS n FROM hook_events').get()).toEqual({ n: 1 });
      } finally {
        db.close();
      }
    }
  }, 30_000);

  it('AT-537: secrets in the payload reach neither stderr nor telemetry', async () => {
    const root = project({ handoff: 'ship it' });
    const results = [
      await hook('claude', root, { event: 'pre.prompt', prompt: SECRET, session: `bad ${SECRET}` }),
      await hook('claude', root, `{"prompt":"${SECRET}"`),
      await run(['hook', 'run', '--host', 'claude', '--root', root, `--${SECRET}`], { stdin: '{}' }),
    ];
    for (const result of results) {
      expect(result.code).toBe(0);
      expect(result.stderr).not.toContain(SECRET);
      expect(result.stdout).not.toContain(SECRET);
    }
    expect(JSON.stringify(logRecords(root))).not.toContain(SECRET);
  });

  it('AT-540: no new dependency, and the hook path starts no detached or long-lived process', () => {
    const json = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
    };
    expect(Object.keys(json.dependencies).sort()).toEqual(['ajv', 'ajv-formats', 'web-tree-sitter', 'yaml']);
    for (const file of ['cli/bin.js', 'cli/hook-entry.js', 'application/hook-run.js', 'application/hook-post-tool.js']) {
      expect(readFileSync(resolve(ROOT, 'dist', file), 'utf8'), file).not.toMatch(
        /child_process|detached|setInterval|\bfetch\(|node:https?|node:net/,
      );
    }
  });
});
