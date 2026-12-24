import { execFileSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { CtxTreesitterCodeProvider } from '../../src/adapters/ctx/ctx-provider.js';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
} from '../../src/contracts/exit-codes.js';
import { CtxUriSyntaxError, parseCtxUri } from '../../src/domain/ctx-uri.js';
import type { ScopeRef } from '../../src/domain/layers.js';

const REPO_ROOT = resolve(process.cwd());
const FIXTURE_REPO = join(REPO_ROOT, 'tests', 'fixtures', 'ctx-repo');
const TEST_SCOPE: ScopeRef = {
  workspace_id: 'ws-r3-neg',
  project_id: 'proj-sec',
  role: 'builder',
};

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(cwd: string, args: readonly string[]): string {
  return execFileSync('git', args, {
    cwd,
    shell: false,
    windowsHide: true,
    encoding: 'utf8',
  }).trim();
}

afterAll(() => {
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('R3 Chunk 1 Negative — CTX freshness, syntax, missing targets & path containment', () => {
  it('AT-309: mismatched --expected-git-rev (stale commit or dirty working tree) returns DomainDecisionError exit 3', async () => {
    const gitRepo = createTempDir('aether-r3-stale-');
    runGit(gitRepo, ['init']);
    runGit(gitRepo, ['config', 'user.email', 'aether-test@olimpo.local']);
    runGit(gitRepo, ['config', 'user.name', 'Aether Test']);

    const targetFile = join(gitRepo, 'app.ts');
    writeFileSync(targetFile, 'export function calc() { return 1; }\n', 'utf8');
    runGit(gitRepo, ['add', 'app.ts']);
    runGit(gitRepo, ['commit', '-m', 'C1']);
    const c1 = runGit(gitRepo, ['rev-parse', 'HEAD']);

    const provider = new CtxTreesitterCodeProvider({ rootDir: gitRepo });

    // Clean match succeeds (full sha, short prefix >= 7, git:<sha>).
    const okClean = await provider.resolveUri('ctx://app.ts#calc', {
      scope: TEST_SCOPE,
      timeoutMs: 2000,
      expectedRevision: c1.slice(0, 8),
    });
    expect(okClean.source_revision).toBe(`git:${c1}`);

    // Dirty working tree against expected clean C1 -> exit 3 stale_git_revision.
    writeFileSync(targetFile, 'export function calc() { return 2; }\n', 'utf8');
    let dirtyErr: unknown;
    try {
      await provider.resolveUri('ctx://app.ts#calc', {
        scope: TEST_SCOPE,
        timeoutMs: 2000,
        expectedRevision: `git:${c1}`,
      });
    } catch (err: unknown) {
      dirtyErr = err;
    }
    expect(dirtyErr).toBeInstanceOf(DomainDecisionError);
    const dirtyDecision = dirtyErr as DomainDecisionError;
    expect(dirtyDecision.exitCode).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
    expect(dirtyDecision.payload['status']).toBe('blocked');
    expect(dirtyDecision.payload['reason']).toBe('stale_git_revision');
    expect(dirtyDecision.payload['expected_revision']).toBe(`git:${c1}`);
    expect(String(dirtyDecision.payload['actual_revision'])).toContain('+dirty:');

    // Commit C2, then assert C1 -> exit 3 stale_git_revision.
    runGit(gitRepo, ['add', 'app.ts']);
    runGit(gitRepo, ['commit', '-m', 'C2']);
    const c2 = runGit(gitRepo, ['rev-parse', 'HEAD']);

    let commitErr: unknown;
    try {
      await provider.resolveUri('ctx://app.ts#calc', {
        scope: TEST_SCOPE,
        timeoutMs: 2000,
        expectedRevision: c1,
      });
    } catch (err: unknown) {
      commitErr = err;
    }
    expect(commitErr).toBeInstanceOf(DomainDecisionError);
    const commitDecision = commitErr as DomainDecisionError;
    expect(commitDecision.exitCode).toBe(EXIT_CODES.BLOCKED_REQUIRED_CONTEXT);
    expect(commitDecision.payload['status']).toBe('blocked');
    expect(commitDecision.payload['reason']).toBe('stale_git_revision');
    expect(commitDecision.payload['expected_revision']).toBe(c1);
    expect(commitDecision.payload['actual_revision']).toBe(`git:${c2}`);
  });

  it('AT-310: malformed ctx:// URIs & invalid flags throw exit 2; missing file/symbol throw exit 3', async () => {
    const provider = new CtxTreesitterCodeProvider({ rootDir: FIXTURE_REPO });

    // Group (a): malformed URIs -> CtxUriSyntaxError in domain & ProcessError exit 2 in provider
    const invalidUris = [
      'ctx://',
      'http://src/app.ts',
      'ctx://src/app.ts#',
      'ctx://src/app.ts#L30-L10',
      'ctx://src/app.ts#L0',
      'ctx://src/app.ts#L1-L0',
      'ctx://src/app.ts#L10-20',
      'ctx://src/app.ts?raw=1',
      'ctx://user@src/app.ts',
      'ctx://src/app.ts#bad symbol!',
      'ctx://src/app.ts\0.ts',
    ];

    for (const badUri of invalidUris) {
      expect(() => parseCtxUri(badUri), badUri).toThrow(CtxUriSyntaxError);
      let caught: unknown;
      try {
        await provider.resolveUri(badUri, { scope: TEST_SCOPE, timeoutMs: 2000 });
      } catch (err: unknown) {
        caught = err;
      }
      expect(caught, badUri).toBeInstanceOf(ProcessError);
      expect((caught as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    }

    // Invalid flags (timeoutMs: 0, maxTokens: 4) -> exit 2
    for (const badQuery of [
      { scope: TEST_SCOPE, timeoutMs: 0 },
      { scope: TEST_SCOPE, timeoutMs: 70_000 },
      { scope: TEST_SCOPE, timeoutMs: 2000, maxTokens: 4 },
      { scope: TEST_SCOPE, timeoutMs: 2000, maxTokens: 300_000 },
    ]) {
      let caught: unknown;
      try {
        await provider.resolveUri('ctx://src/app.ts', badQuery);
      } catch (err: unknown) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ProcessError);
      expect((caught as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    }

    // Group (b): missing file -> exit 3 (file_not_found)
    let missingFileErr: unknown;
    try {
      await provider.resolveUri('ctx://does-not-exist.ts', {
        scope: TEST_SCOPE,
        timeoutMs: 2000,
      });
    } catch (err: unknown) {
      missingFileErr = err;
    }
    expect(missingFileErr).toBeInstanceOf(DomainDecisionError);
    expect((missingFileErr as DomainDecisionError).exitCode).toBe(
      EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
    );
    expect((missingFileErr as DomainDecisionError).payload['reason']).toBe('file_not_found');

    // Missing symbol -> exit 3 (symbol_not_found)
    let missingSymErr: unknown;
    try {
      await provider.resolveUri('ctx://src/app.ts#MissingSymbol', {
        scope: TEST_SCOPE,
        timeoutMs: 3000,
      });
    } catch (err: unknown) {
      missingSymErr = err;
    }
    expect(missingSymErr).toBeInstanceOf(DomainDecisionError);
    expect((missingSymErr as DomainDecisionError).exitCode).toBe(
      EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
    );
    expect((missingSymErr as DomainDecisionError).payload['reason']).toBe('symbol_not_found');
  });

  it('AT-311: rejects path traversal, drive/absolute paths, UNC paths, and symlink/junction escapes with exit 2', async () => {
    const sandbox = createTempDir('aether-r3-sec-');
    const repoDir = join(sandbox, 'repo');
    const outsideDir = join(sandbox, 'outside');
    cpSync(FIXTURE_REPO, repoDir, { recursive: true });
    mkdirSync(outsideDir, { recursive: true });
    writeFileSync(join(outsideDir, 'secret.ts'), 'export const SECRET = "TOP_SECRET";\n', 'utf8');

    const linkDir = join(repoDir, 'escape-link');
    symlinkSync(outsideDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');

    const provider = new CtxTreesitterCodeProvider({ rootDir: repoDir });

    const escapeUris = [
      'ctx://../outside/secret.ts',
      'ctx://src/../../outside/secret.ts',
      'ctx:///etc/passwd',
      'ctx://C:\\Windows\\win.ini',
      'ctx://C:/Windows/win.ini',
      'ctx://\\\\server\\share\\x.ts',
      'ctx://escape-link/secret.ts',
    ];

    for (const uri of escapeUris) {
      let caught: unknown;
      try {
        await provider.resolveUri(uri, { scope: TEST_SCOPE, timeoutMs: 2000 });
      } catch (err: unknown) {
        caught = err;
      }
      expect(caught, uri).toBeInstanceOf(ProcessError);
      expect((caught as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
      expect(String((caught as ProcessError).message)).not.toContain('TOP_SECRET');
    }

    // UNC --root rejected with exit 2
    const uncProvider = new CtxTreesitterCodeProvider({
      rootDir: '\\\\server\\share\\repo',
    });
    let uncErr: unknown;
    try {
      await uncProvider.resolveUri('ctx://src/app.ts', {
        scope: TEST_SCOPE,
        timeoutMs: 2000,
      });
    } catch (err: unknown) {
      uncErr = err;
    }
    expect(uncErr).toBeInstanceOf(ProcessError);
    expect((uncErr as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);

    // Unsafe pathGlob in searchLexical rejected with exit 2
    for (const badGlob of ['../outside/**', '\\\\server\\share\\*.ts', '/etc/*']) {
      let globErr: unknown;
      try {
        await provider.searchLexical({
          scope: TEST_SCOPE,
          query: 'SECRET',
          pathGlob: badGlob,
          timeoutMs: 2000,
        });
      } catch (err: unknown) {
        globErr = err;
      }
      expect(globErr, badGlob).toBeInstanceOf(ProcessError);
      expect((globErr as ProcessError).exitCode).toBe(EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    }
  });
});
