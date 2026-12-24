import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AtomicBlobStore } from '../../src/adapters/blob/atomic-blob-store.js';
import { CtxTreesitterCodeProvider } from '../../src/adapters/ctx/ctx-provider.js';
import {
  isGitAncestor,
  isGitAncestorSync,
  isFileDirtyInGit,
  resolveGitDirtyFiles,
  resolveGitFreshness,
  resolveGitHead,
} from '../../src/adapters/ctx/git-freshness.js';
import { createFsBenchmarkFixtureLoader, runBenchmarkCli } from '../../src/cli/commands/benchmark.js';
import { runCli } from '../../src/cli/index.js';
import { assertValidBenchmarkReport } from '../../src/application/r4-schemas.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

const ROOT = resolvePackageRoot();
const NOW = '2026-12-24T12:00:00.000Z';
const WARNINGS_KEY = 'aether.telemetry_seed.warnings';
const read = (rel: string): string => readFileSync(resolve(ROOT, rel), 'utf8');

const tempDirs: string[] = [];
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aether-r5-hygiene-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});

describe('R5 chunk 0: SPEC-02', () => {
  it('AT-548: malformed NDJSON line is visible in the report, contract valid, stderr empty', async () => {
    const telemetryPath = join(tempDir(), 'telemetry.ndjson');
    writeFileSync(telemetryPath, '{not json\n{"no_event_id":true}\n', 'utf8');
    let out = '';
    let err = '';
    const code = await runCli(
      ['benchmark', 'run', '--telemetry-path', telemetryPath, '--now', NOW, '--json'],
      { writeStdout: (c) => (out += c), writeStderr: (c) => (err += c) },
      ROOT,
    );
    expect(code).toBe(0);
    expect(err).toBe('');
    const report = JSON.parse(out) as { otel_mapping: Record<string, string> };
    expect(report.otel_mapping[WARNINGS_KEY]).toBe('line 1: malformed_json; line 2: missing_event_id');
    expect(() => assertValidBenchmarkReport(report)).not.toThrow();
  });

  it('AT-548: clean telemetry adds no warning entry', async () => {
    const telemetryPath = join(tempDir(), 'telemetry.ndjson');
    writeFileSync(telemetryPath, '', 'utf8');
    const report = await runBenchmarkCli({ telemetryPath, now: NOW }, ROOT);
    expect('otel_mapping' in report && WARNINGS_KEY in report.otel_mapping).toBe(false);
  });
});

describe('R5 chunk 0: CODE-R3-02', () => {
  const countChars = (text: string): number => text.length;

  it('AT-549: shared helper keeps whole lines, else code points', async () => {
    const { truncateToTokenBound } = await import('../../src/domain/token-truncate.js');
    expect(truncateToTokenBound('aaaa\nbbbb\ncccc', 9, countChars)).toEqual({
      content: 'aaaa\nbbbb',
      lineCount: 2,
      tokens: 9,
    });
    expect(truncateToTokenBound('abcdefgh\nij', 3, countChars)).toEqual({
      content: 'abc',
      lineCount: 1,
      tokens: 3,
    });
    expect(truncateToTokenBound('abc', 0, countChars).content).toBe('a');
  });

  it('AT-549: ctx provider results are unchanged', async () => {
    const root = tempDir();
    writeFileSync(join(root, 'a.txt'), 'aaaaaaaaaa\nbbbbb\ncccc\n', 'utf8');
    const provider = new CtxTreesitterCodeProvider({
      rootDir: root,
      tokenCounter: { count: countChars } as never,
    });
    const slice = await provider.resolveUri('ctx://a.txt#L1-L3', { timeoutMs: 5000, maxTokens: 16 } as never);
    expect(slice).toMatchObject({
      content: 'aaaaaaaaaa\nbbbbb',
      line_start: 1,
      line_end: 2,
      byte_end: 16,
      estimated_tokens: 16,
      truncated: true,
    });
  });

  it('AT-549: only one implementation of the truncation loop exists', () => {
    for (const rel of ['src/adapters/ctx/ctx-provider.ts', 'src/application/ctx-read.ts']) {
      expect(read(rel)).toContain('truncateToTokenBound(');
      expect(read(rel)).not.toContain('Array.from(content)');
    }
  });
});

describe('R5 chunk 0: CODE-R3-04', () => {
  it('AT-550: fixture loader rejects relPath escaping the root', () => {
    const base = tempDir();
    const root = join(base, 'fixtures');
    mkdirSync(join(root, 'sub'), { recursive: true });
    writeFileSync(join(base, 'secret.txt'), 'secret', 'utf8');
    writeFileSync(join(root, 'ok.txt'), 'ok', 'utf8');
    const loader = createFsBenchmarkFixtureLoader(root);
    expect(loader.readText('ok.txt')).toBe('ok');
    expect(loader.readText('sub/../ok.txt')).toBe('ok');
    for (const rel of ['../secret.txt', 'sub\\..\\..\\secret.txt']) {
      expect(() => loader.readText(rel)).toThrow(/fora do diretório raiz/);
    }
  });

  it('AT-550: fixture loader rejects a junction that leaves the root', () => {
    const base = tempDir();
    const root = join(base, 'fixtures');
    mkdirSync(root);
    mkdirSync(join(base, 'outside'));
    writeFileSync(join(base, 'outside', 'secret.txt'), 'secret', 'utf8');
    symlinkSync(join(base, 'outside'), join(root, 'link'), 'junction');
    expect(() => createFsBenchmarkFixtureLoader(root).readText('link/secret.txt')).toThrow(
      /fora do diretório raiz/,
    );
  });

  it('AT-550: blob store rejects a junction inside the blob dir via the shared helper', () => {
    const base = tempDir();
    const store = new AtomicBlobStore({ rootDir: join(base, 'blobs') });
    const put = store.put(Buffer.from('payload'));
    const shardDir = join(base, 'blobs', 'objects', put.sha256.slice(0, 2));
    rmSync(shardDir, { recursive: true, force: true });
    mkdirSync(join(base, 'outside'));
    writeFileSync(join(base, 'outside', `${put.sha256}.blob`), 'payload', 'utf8');
    symlinkSync(join(base, 'outside'), shardDir, 'junction');
    expect(() => store.get(put.artifact_uri)).toThrow(/fora do diretório raiz/);
    expect(() => store.put(Buffer.from('payload'))).toThrow();
  });

  it('AT-550: blob store has no private containment or UNC helper', () => {
    const source = read('src/adapters/blob/atomic-blob-store.ts');
    expect(source).toContain('contracts/path-safety.js');
    expect(source).not.toMatch(/function assert(ContainedRealPath|NotUnc)\b/);
  });
});

describe('R5 chunk 0: inherited DEL items', () => {
  const report = (): string => {
    const name = 'BUILD_REPORT_R5_HARNESS_ADAPTERS.md';
    const found = [`.agents/sdd/reports/${name}`, `.agents/sdd/archive/R5-HARNESS-ADAPTERS/${name}`]
      .map((rel) => resolve(ROOT, rel))
      .find((path) => existsSync(path));
    expect(found, `${name} not found`).toBeDefined();
    return readFileSync(found!, 'utf8');
  };

  for (const [at, id] of [
    ['AT-551', 'DEL-R3-02'],
    ['AT-552', 'DEL-R3-03'],
    ['AT-553', 'DEL-R3-05'],
  ] as const) {
    it(`${at}: ${id} is recorded as unrecoverable`, () => {
      const rows = report()
        .split(/\r?\n/)
        .filter((line) => line.startsWith('|') && line.includes(`\`${id}\``));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        expect(row).toMatch(/Irrecuperável/);
      }
    });
  }
});

describe('R5 chunk 0: cold start retry', () => {
  it('AT-554: cli.test.ts keeps the 500 ms limit with at most 3 attempts', () => {
    const source = read('tests/unit/cli.test.ts');
    expect(source).toContain('const COLD_START_LIMIT_MS = 500;');
    expect(source).toContain('const COLD_START_ATTEMPTS = 3;');
    expect(source.match(/await execWithinColdStartLimit\(/g)).toHaveLength(2);
  });
});

describe('R5 chunk 0: git without optional locks', () => {
  const SUBCOMMANDS = ['status', 'rev-parse', 'merge-base'] as const;
  const SHA = 'a'.repeat(40);

  /** Fake git: gitBin=node runs the script named after the subcommand found in cwd. */
  function fakeGit(sleepMs: number): { root: string; seen: () => string[] } {
    const root = tempDir();
    const log = join(root, 'env.log');
    for (const name of SUBCOMMANDS) {
      writeFileSync(
        join(root, name),
        `require('node:fs').appendFileSync(${JSON.stringify(log)}, '${name}=' + process.env.GIT_OPTIONAL_LOCKS + '\\n');\n` +
          `setTimeout(() => {}, ${sleepMs});\n`,
        'utf8',
      );
    }
    return {
      root,
      seen: () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n') : []),
    };
  }

  it('AT-555: every git subprocess runs with GIT_OPTIONAL_LOCKS=0', async () => {
    const { root, seen } = fakeGit(0);
    const options = { gitBin: process.execPath };
    await resolveGitHead(root, 10_000, options);
    await resolveGitDirtyFiles(root, 10_000, options);
    await isFileDirtyInGit(root, 'a.txt', 10_000, options);
    await resolveGitFreshness(root, 'a.txt', Buffer.from('a'), 10_000, options);
    await isGitAncestor(root, SHA, SHA, 10_000, options);
    isGitAncestorSync(root, SHA, SHA, 10_000, options);
    expect(seen().length).toBeGreaterThanOrEqual(6);
    expect(new Set(seen().map((line) => line.split('=')[0]))).toEqual(new Set(SUBCOMMANDS));
    expect(seen().filter((line) => !line.endsWith('=0'))).toEqual([]);
  });

  it('AT-555: a git that exceeds the timeout also ran without optional locks', async () => {
    const { root, seen } = fakeGit(30_000);
    const result = await resolveGitFreshness(root, 'a.txt', Buffer.from('a'), 2_000, {
      gitBin: process.execPath,
    });
    expect(result.sourceRevision).toMatch(/^fs:/);
    expect(seen()).toEqual(['status=0']);
  }, 20_000);

  it('AT-555: real repository keeps the index untouched and no index.lock after timeouts', async () => {
    const root = tempDir();
    const git = (...args: string[]): void => {
      execFileSync('git', args, { cwd: root, stdio: 'ignore' });
    };
    git('init');
    for (let i = 0; i < 200; i += 1) writeFileSync(join(root, `f${i}.txt`), `${i}\n`, 'utf8');
    git('add', '.');
    git('-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', 'commit', '-m', 'init');
    const makeStatStale = (): void => {
      const past = new Date('2020-01-01T00:00:00Z');
      for (const file of readdirSync(root)) {
        if (file.endsWith('.txt')) utimesSync(join(root, file), past, past);
      }
    };
    const index = join(root, '.git', 'index');
    makeStatStale();
    const before = readFileSync(index);
    await resolveGitDirtyFiles(root, 30_000);
    expect(readFileSync(index).equals(before)).toBe(true);

    for (const timeoutMs of [1, 5, 15, 30, 60]) {
      await resolveGitFreshness(root, 'f0.txt', Buffer.from('0\n'), timeoutMs);
      await resolveGitDirtyFiles(root, timeoutMs);
    }
    expect(existsSync(join(root, '.git', 'index.lock'))).toBe(false);
  }, 60_000);
});
