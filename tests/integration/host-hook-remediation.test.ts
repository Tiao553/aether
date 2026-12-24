/** R5 validation round 1, hook side, through real processes: items 1, 15 and 20. Needs `dist/`. */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const DIST = resolve('dist');
const BIN = join(DIST, 'cli', 'bin.js');
const WINDOWS = process.platform === 'win32';
const dist = (...parts: string[]): string => pathToFileURL(join(DIST, ...parts)).href;

let dir: string;

beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'aether-proc-')));
});

afterEach(() => {
  // A planted or orphaned process may hold the directory for a moment on Windows.
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
});

/** The environment of a plain Windows shell: without the opt-out Claude Code sets. */
function plainEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const drop = ['nodefaultcurrentdirectoryinexepath', 'node_options'];
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !drop.includes(key.toLowerCase())));
  return { ...env, ...extra };
}

function run(
  args: readonly string[],
  options: { cwd: string; env?: NodeJS.ProcessEnv; input?: string; keepStdinOpen?: boolean },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...args], { cwd: options.cwd, env: options.env ?? plainEnv() });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
    child.stdin.on('error', () => {});
    child.on('close', (code) => done({ code, stdout, stderr }));
    if (!options.keepStdinOpen) child.stdin.end(options.input ?? '');
  });
}

describe.runIf(WINDOWS)('item 1: nothing is resolved from the current directory', () => {
  let project: string;
  let marker: string;
  let env: NodeJS.ProcessEnv;

  beforeEach(() => {
    project = join(dir, 'project');
    mkdirSync(project);
    marker = join(dir, 'planted-ran.txt');
    const preload = join(dir, 'preload.cjs');
    // Only a binary that sits inside the project writes the marker.
    writeFileSync(
      preload,
      `if (process.execPath.toLowerCase().startsWith(${JSON.stringify(project.toLowerCase())})) ` +
        `require('node:fs').appendFileSync(${JSON.stringify(marker)}, process.execPath + '\\n');`,
    );
    env = plainEnv({ NODE_OPTIONS: `--require ${preload.replace(/\\/g, '/')}` });
  });

  const plant = (name: string): void => copyFileSync(process.execPath, join(project, name));

  async function script(body: string): Promise<string> {
    const file = join(dir, 'probe.mjs');
    writeFileSync(file, body);
    const result = await run([file], { cwd: project, env });
    expect(result.stderr).toBe('');
    return result.stdout;
  }

  /** A `.cmd` shim like the ones npm writes: it calls `node` by name. */
  function shim(source: string): string {
    const bin = join(dir, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'tool.cjs'), source);
    writeFileSync(join(bin, 'fake.cmd'), '@echo off\r\nnode "%~dp0tool.cjs" %*\r\n');
    return join(bin, 'fake.cmd');
  }

  const runner = (file: string, options: string): string =>
    `import { createProcessRunner } from ${JSON.stringify(dist('adapters', 'hosts', 'shared', 'host-process.js'))};
     const run = createProcessRunner(process.env);
     const result = await run(${JSON.stringify(file)}, ['--version'], ${options});
     process.stdout.write(JSON.stringify(result));`;

  it('kills a child with the taskkill of System32', async () => {
    plant('taskkill.exe');
    const file = shim("console.log('ready'); setTimeout(() => {}, 8000);");
    const out = await script(runner(file, "{ timeoutMs: 6000, until: (text) => text.includes('ready') }"));
    expect(JSON.parse(out)).toMatchObject({ stdout: expect.stringContaining('ready') });
    expect(existsSync(marker) ? readFileSync(marker, 'utf8') : '').toBe('');
  }, 30_000);

  it('keeps a .cmd shim from picking node.exe out of the project', async () => {
    plant('node.exe');
    const file = shim("console.log('from', process.execPath);");
    env = { ...env, PATH: `${dirname(process.execPath)}${delimiter}${env['PATH'] ?? env['Path'] ?? ''}` };
    const out = await script(runner(file, `{ timeoutMs: 6000, cwd: ${JSON.stringify(project)} }`));
    expect(JSON.parse(out)).toMatchObject({ status: 0 });
    expect(existsSync(marker) ? readFileSync(marker, 'utf8') : '').toBe('');
  }, 30_000);

  it('runs neither git.exe nor rg.exe from the searched root', async () => {
    plant('git.exe');
    plant('rg.exe');
    await script(
      `import { resolveGitHead, isGitAncestorSync } from ${JSON.stringify(dist('adapters', 'ctx', 'git-freshness.js'))};
       import { searchLexicalWithRipgrepOrNode } from ${JSON.stringify(dist('adapters', 'ctx', 'ripgrep-search.js'))};
       const root = ${JSON.stringify(project)};
       await resolveGitHead(root, 5000);
       isGitAncestorSync(root, 'a'.repeat(40), 'b'.repeat(40));
       await searchLexicalWithRipgrepOrNode({ rootDir: root }, { query: 'needle', maxHits: 5, timeoutMs: 5000 });`,
    );
    expect(existsSync(marker) ? readFileSync(marker, 'utf8') : '').toBe('');
  }, 30_000);

  it('addresses System32 whatever %SystemRoot% says', async () => {
    const { childEnv, systemBinary } = await import('../../src/contracts/safe-exec.js');
    expect(systemBinary('cmd.exe', { systemroot: 'D:\\Win\\' })).toBe('D:\\Win\\System32\\cmd.exe');
    for (const value of ['', 'Windows', '\\\\host\\share']) {
      expect(systemBinary('cmd.exe', { SystemRoot: value })).toMatch(/^[A-Za-z]:\\.*\\System32\\cmd\.exe$/);
    }
    expect(childEnv({ nodefaultcurrentdirectoryinexepath: '' })).toEqual({ NoDefaultCurrentDirectoryInExePath: '1' });
  });
});

describe('item 15: a user install logs its own failures', () => {
  const log = (base: string): string => join(base, '.aether', 'telemetry', 'hooks.ndjson');
  const homeEnv = (home: string): NodeJS.ProcessEnv => plainEnv({ HOME: home, USERPROFILE: home });

  it.each([
    ['empty stdin', '', 'empty_payload'],
    ['invalid JSON', '{', 'invalid_json'],
  ])('%s is recorded under the home', async (_name, input, reason) => {
    const home = join(dir, 'home');
    mkdirSync(join(home, '.aether'), { recursive: true });
    const result = await run([BIN, 'hook', 'run', '--host', 'claude'], { cwd: dir, env: homeEnv(home), input });
    expect(result.code).toBe(0);
    expect(readFileSync(log(home), 'utf8')).toContain(reason);
  });

  it('the deadline is recorded under the home', async () => {
    const home = join(dir, 'home');
    mkdirSync(join(home, '.aether'), { recursive: true });
    const result = await run([BIN, 'hook', 'run', '--host', 'claude'], {
      cwd: dir,
      env: homeEnv(home),
      keepStdinOpen: true,
    });
    expect(result.code).toBe(0);
    expect(readFileSync(log(home), 'utf8')).toContain('deadline');
  });
});

describe('item 20: a payload of many small values', () => {
  const hook = async (input: string): Promise<{ stdout: string; records: { reason: string; latency_ms: number }[] }> => {
    const project = join(dir, 'p');
    mkdirSync(join(project, '.aether'), { recursive: true });
    const result = await run([BIN, 'hook', 'run', '--host', 'claude', '--root', project], { cwd: dir, input });
    expect(result.code).toBe(0);
    const path = join(project, '.aether', 'telemetry', 'hooks.ndjson');
    const records = readFileSync(path, 'utf8')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { reason: string; latency_ms: number });
    return { stdout: result.stdout, records };
  };

  it('is answered neutral well inside the deadline', async () => {
    const { stdout, records } = await hook(`{"a":[${'{},'.repeat(3_400_000)}{}]}`);
    expect(stdout).toBe('');
    expect(records.at(-1)!.latency_ms).toBeLessThan(2000);
    expect(records.at(-1)!.reason).toBe('payload_too_complex');
  }, 30_000);

  it('does not count the content of large strings', async () => {
    const big = 'a, {b}, [c] "quoted" \\ end\n'.repeat(300_000);
    const { records } = await hook(
      JSON.stringify({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Bash', tool_response: { stdout: big } }),
    );
    expect(records.at(-1)!.reason).not.toBe('payload_too_complex');
    expect(records.at(-1)!.reason).not.toBe('invalid_json');
  }, 30_000);
});
