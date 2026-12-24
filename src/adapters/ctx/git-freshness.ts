import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
} from '../../contracts/exit-codes.js';
import { childEnv, resolveTool } from '../../contracts/safe-exec.js';

export interface GitFreshnessResult {
  readonly sourceRevision: string;
  readonly gitDirty: boolean;
  readonly headSha: string | null;
  readonly contentDigest: string;
}

export interface GitExecOptions {
  readonly gitBin?: string | undefined;
}

const SHA40_RE = /^[0-9a-f]{40}$/;
const EXPECTED_HEX_RE = /^[0-9a-f]{7,40}$/;
const EXPECTED_GIT_HEX_RE = /^git:([0-9a-f]{7,40})$/;

/** REQ-555: a read killed by timeout must not leave .git/index.lock behind. */
function gitEnv(): NodeJS.ProcessEnv {
  return childEnv({ ...process.env, GIT_OPTIONAL_LOCKS: '0' });
}

function runGitAsync(
  rootReal: string,
  args: readonly string[],
  timeoutMs: number,
  gitBin: string,
): Promise<{ ok: boolean; stdout: string }> {
  return new Promise((resolvePromise) => {
    const file = resolveTool(gitBin);
    if (file === null) return resolvePromise({ ok: false, stdout: '' });
    execFile(
      file,
      args,
      {
        cwd: rootReal,
        env: gitEnv(),
        shell: false,
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 1024 * 1024,
        encoding: 'utf8',
      },
      (err, stdout) => {
        if (err) {
          resolvePromise({ ok: false, stdout: '' });
          return;
        }
        resolvePromise({ ok: true, stdout: stdout ?? '' });
      },
    );
  });
}

export function sha256Hex(rawBytes: Uint8Array): string {
  return createHash('sha256').update(rawBytes).digest('hex');
}

export async function resolveGitHead(
  rootReal: string,
  timeoutMs: number,
  options: GitExecOptions = {},
): Promise<string | null> {
  const gitBin = options.gitBin ?? 'git';
  const res = await runGitAsync(rootReal, ['rev-parse', 'HEAD'], timeoutMs, gitBin);
  if (!res.ok) return null;
  const trimmed = res.stdout.trim().toLowerCase();
  return SHA40_RE.test(trimmed) ? trimmed : null;
}

export async function resolveGitDirtyFiles(
  rootReal: string,
  timeoutMs: number,
  options: GitExecOptions = {},
): Promise<ReadonlySet<string>> {
  const gitBin = options.gitBin ?? 'git';
  const res = await runGitAsync(
    rootReal,
    ['status', '--porcelain', '--untracked-files=all'],
    timeoutMs,
    gitBin,
  );
  if (!res.ok || res.stdout.length === 0) {
    return new Set<string>();
  }
  const dirty = new Set<string>();
  for (const rawLine of res.stdout.split(/\r?\n/)) {
    if (rawLine.length < 4) continue;
    let filePart = rawLine.slice(3).trim();
    const renameIdx = filePart.indexOf(' -> ');
    if (renameIdx !== -1) {
      filePart = filePart.slice(renameIdx + 4).trim();
    }
    if (filePart.startsWith('"') && filePart.endsWith('"')) {
      filePart = filePart.slice(1, -1);
    }
    const normalized = filePart.replace(/\\/g, '/').replace(/^\.\//, '');
    if (normalized.length > 0) {
      dirty.add(normalized);
    }
  }
  return dirty;
}

export async function isFileDirtyInGit(
  rootReal: string,
  relPosixPath: string,
  timeoutMs: number,
  options: GitExecOptions = {},
): Promise<boolean> {
  const gitBin = options.gitBin ?? 'git';
  const res = await runGitAsync(
    rootReal,
    ['status', '--porcelain', '--untracked-files=all', '--', relPosixPath],
    timeoutMs,
    gitBin,
  );
  if (!res.ok) return false;
  return res.stdout.trim().length > 0;
}

export async function resolveGitFreshness(
  rootReal: string,
  relPosixPath: string,
  rawBytes: Uint8Array,
  timeoutMs: number,
  options: GitExecOptions = {},
): Promise<GitFreshnessResult> {
  const hex = sha256Hex(rawBytes);
  const sha12 = hex.slice(0, 12);
  const contentDigest = `sha256:${hex}`;
  const gitBin = options.gitBin ?? 'git';

  // Fast path: 1 single git subprocess returns both HEAD oid and path dirty status.
  const combined = await runGitAsync(
    rootReal,
    ['status', '--porcelain=v2', '--branch', '--untracked-files=all', '--', relPosixPath],
    timeoutMs,
    gitBin,
  );
  if (!combined.ok) {
    return {
      sourceRevision: `fs:${sha12}`,
      gitDirty: false,
      headSha: null,
      contentDigest,
    };
  }

  let headSha: string | null | undefined;
  let dirty = false;
  for (const rawLine of combined.stdout.split(/\r?\n/)) {
    if (rawLine.length === 0) continue;
    if (rawLine.startsWith('# branch.oid ')) {
      const oid = rawLine.slice('# branch.oid '.length).trim().toLowerCase();
      if (oid === '(initial)') {
        headSha = null;
      } else if (SHA40_RE.test(oid)) {
        headSha = oid;
      }
      continue;
    }
    if (!rawLine.startsWith('#')) {
      dirty = true;
    }
  }

  if (headSha === undefined) {
    headSha = await resolveGitHead(rootReal, timeoutMs, options);
    if (headSha !== null && !dirty) {
      dirty = await isFileDirtyInGit(rootReal, relPosixPath, timeoutMs, options);
    }
  }

  if (headSha === null) {
    return {
      sourceRevision: `fs:${sha12}`,
      gitDirty: false,
      headSha: null,
      contentDigest,
    };
  }

  if (dirty) {
    return {
      sourceRevision: `git:${headSha}+dirty:${sha12}`,
      gitDirty: true,
      headSha,
      contentDigest,
    };
  }

  return {
    sourceRevision: `git:${headSha}`,
    gitDirty: false,
    headSha,
    contentDigest,
  };
}

export async function isGitAncestor(
  rootReal: string,
  ancestorSha: string,
  descendantSha: string,
  timeoutMs: number,
  options: GitExecOptions = {},
): Promise<boolean> {
  if (!SHA40_RE.test(ancestorSha) || !SHA40_RE.test(descendantSha)) {
    return false;
  }
  const gitBin = options.gitBin ?? 'git';
  const res = await runGitAsync(
    rootReal,
    ['merge-base', '--is-ancestor', ancestorSha, descendantSha],
    timeoutMs,
    gitBin,
  );
  return res.ok;
}

export function isGitAncestorSync(
  rootReal: string,
  ancestorSha: string,
  descendantSha: string,
  timeoutMs: number = 2000,
  options: GitExecOptions = {},
): boolean {
  if (!SHA40_RE.test(ancestorSha) || !SHA40_RE.test(descendantSha)) {
    return false;
  }
  const gitBin = options.gitBin ?? 'git';
  const file = resolveTool(gitBin);
  if (file === null) return false;
  try {
    execFileSync(file, ['merge-base', '--is-ancestor', ancestorSha, descendantSha], {
      cwd: rootReal,
      env: gitEnv(),
      shell: false,
      timeout: timeoutMs,
      windowsHide: true,
      stdio: 'ignore',
    });
    return true;
  } catch {
    return false;
  }
}

export function matchesExpectedRevision(
  expectedRaw: string,
  actual: GitFreshnessResult,
): boolean {
  const expected = expectedRaw.trim();
  if (expected.length === 0) return false;
  if (expected === actual.sourceRevision) return true;

  const lower = expected.toLowerCase();
  const gitHexMatch = EXPECTED_GIT_HEX_RE.exec(lower);
  if (gitHexMatch?.[1]) {
    return !actual.gitDirty && actual.headSha !== null && actual.headSha.startsWith(gitHexMatch[1]);
  }
  if (EXPECTED_HEX_RE.test(lower)) {
    return !actual.gitDirty && actual.headSha !== null && actual.headSha.startsWith(lower);
  }
  return false;
}

export function assertExpectedRevision(
  expectedRaw: string,
  actual: GitFreshnessResult,
  uri: string,
): void {
  const expected = expectedRaw.trim();
  if (expected.length === 0 || /[\0\r\n]/.test(expected)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Valor inválido para --expected-git-rev: "${expectedRaw}"`,
    );
  }
  if (!matchesExpectedRevision(expected, actual)) {
    throw new DomainDecisionError(
      EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
      'BLOCKED_REQUIRED_CONTEXT',
      `Revisão Git divergente para ${uri}: esperado "${expected}", atual "${actual.sourceRevision}".`,
      {
        status: 'blocked',
        reason: 'stale_git_revision',
        uri,
        expected_revision: expected,
        actual_revision: actual.sourceRevision,
      },
    );
  }
}
