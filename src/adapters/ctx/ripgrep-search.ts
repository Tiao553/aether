import { spawn } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { isUncPath, isWithinRealRoot } from '../../contracts/path-safety.js';
import { childEnv, resolveTool } from '../../contracts/safe-exec.js';
import { compareCodeUnits } from '../../domain/prefix-stability.js';
import type { LexicalSearchHit, LexicalSearchQuery } from '../../ports/code-provider.js';
import {
  resolveGitDirtyFiles,
  resolveGitHead,
  sha256Hex,
} from './git-freshness.js';
import { MAX_CTX_FILE_BYTES, resolveValidatedRootDir } from './uri-parser.js';

export interface RipgrepSearchOptions {
  readonly rootDir: string;
  readonly rgBin?: string | undefined;
  readonly rgArgsPrefix?: readonly string[] | undefined;
  readonly gitBin?: string | undefined;
  readonly maxFileBytes?: number | undefined;
}

const DEFAULT_MAX_HITS = 50;
const MAX_ALLOWED_HITS = 500;
const MAX_QUERY_CHARS = 1000;
const MAX_SNIPPET_CHARS = 240;
const IGNORED_DIRS = new Set(['.git', 'node_modules']);

interface RawHit {
  readonly path: string;
  readonly line: number;
  readonly snippet: string;
}

function validatePathGlob(pathGlob: string): void {
  if (
    pathGlob.length === 0 ||
    pathGlob.length > 256 ||
    pathGlob.includes('\0') ||
    isUncPath(pathGlob) ||
    pathGlob.startsWith('/') ||
    pathGlob.startsWith('\\') ||
    /^[A-Za-z]:/.test(pathGlob) ||
    pathGlob.split(/[\\/]/).some((seg) => seg === '..')
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Glob inválido ou inseguro para searchLexical: "${pathGlob}"`,
    );
  }
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/');
  let regexStr = '^';
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i] as string;
    if (ch === '*') {
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regexStr += '(?:.*/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }
    if ('^$.|+()[]{}\\'.includes(ch)) {
      regexStr += `\\${ch}`;
    } else {
      regexStr += ch;
    }
    i += 1;
  }
  regexStr += '$';
  return new RegExp(regexStr);
}

function sanitizeSnippet(rawLine: string): string {
  const cleaned = rawLine.replace(/\r?\n$/, '').trimEnd();
  if (cleaned.length <= MAX_SNIPPET_CHARS) return cleaned;
  return cleaned.slice(0, MAX_SNIPPET_CHARS);
}

function isBinaryBuffer(buf: Buffer): boolean {
  const probeLen = Math.min(buf.length, 8192);
  for (let i = 0; i < probeLen; i += 1) {
    if (buf[i] === 0) return true;
  }
  return false;
}

/**
 * Valida que um caminho relativo retornado por rg não contém travessia,
 * não passa por nenhum symlink/junction e permanece estritamente dentro de rootReal.
 */
function verifyContainedRelativeFile(rootReal: string, rawRel: string): string | null {
  const normalized = rawRel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (
    normalized.length === 0 ||
    normalized.startsWith('/') ||
    /^[A-Za-z]:/.test(normalized) ||
    isUncPath(rawRel)
  ) {
    return null;
  }
  const segments = normalized.split('/');
  let cursor = rootReal;
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] as string;
    if (seg.length === 0 || seg === '.' || seg === '..' || IGNORED_DIRS.has(seg)) {
      return null;
    }
    cursor = join(cursor, seg);
    let stat;
    try {
      stat = lstatSync(cursor);
    } catch {
      return null;
    }
    if (stat.isSymbolicLink()) {
      return null;
    }
    const isLast = i === segments.length - 1;
    if (isLast && !stat.isFile()) return null;
    if (!isLast && !stat.isDirectory()) return null;
  }

  let realTarget: string;
  try {
    realTarget = realpathSync(cursor);
  } catch {
    return null;
  }
  if (!isWithinRealRoot(rootReal, realTarget)) {
    return null;
  }
  const relBack = relative(rootReal, realTarget).replace(/\\/g, '/');
  if (relBack.length === 0 || relBack.startsWith('..')) {
    return null;
  }
  return relBack;
}

async function runRipgrep(
  rootReal: string,
  query: string,
  pathGlob: string | undefined,
  timeoutMs: number,
  rgBin: string,
  rgArgsPrefix: readonly string[],
): Promise<{ readonly ok: true; readonly hits: RawHit[] } | { readonly ok: false }> {
  const args: string[] = [
    ...rgArgsPrefix,
    '--json',
    '--no-follow',
    '--fixed-strings',
    '--no-heading',
    '--color',
    'never',
    '--glob',
    '!.git/**',
    '--glob',
    '!node_modules/**',
  ];
  if (pathGlob !== undefined) {
    args.push('--glob', pathGlob);
  }
  args.push('--', query, '.');

  return new Promise((resolvePromise) => {
    let settled = false;
    let timedOut = false;
    let stdoutBuf = '';
    const MAX_STDOUT_BYTES = 8 * 1024 * 1024;
    let stdoutBytes = 0;

    const file = resolveTool(rgBin);
    if (file === null) {
      resolvePromise({ ok: false });
      return;
    }
    let child;
    try {
      child = spawn(file, args, {
        cwd: rootReal,
        env: childEnv(process.env),
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      resolvePromise({ ok: false });
      return;
    }

    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const clearKillTimer = (): void => {
      if (killTimer !== undefined) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    };

    const finish = (result: { readonly ok: true; readonly hits: RawHit[] } | { readonly ok: false }): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (!timedOut) {
        clearKillTimer();
      }
      resolvePromise(result);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill();
      } catch {
        // Processo já encerrado.
      }
      killTimer = setTimeout(() => {
        try {
          if (!child.killed) child.kill('SIGKILL');
        } catch {
          // Processo já encerrado.
        }
      }, 50);
      killTimer.unref();
      finish({ ok: false });
    }, timeoutMs);
    timer.unref();

    child.on('error', () => {
      clearKillTimer();
      finish({ ok: false });
    });

    child.stdout.on('data', (chunk: Buffer) => {
      if (settled) return;
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_STDOUT_BYTES) {
        try {
          child.kill();
        } catch {
          // Ignorado.
        }
        finish({ ok: false });
        return;
      }
      stdoutBuf += chunk.toString('utf8');
    });

    child.on('close', (code) => {
      clearKillTimer();
      if (settled || timedOut) {
        finish({ ok: false });
        return;
      }
      if (code === 1) {
        finish({ ok: true, hits: [] });
        return;
      }
      if (code !== 0) {
        finish({ ok: false });
        return;
      }

      const hits: RawHit[] = [];
      for (const line of stdoutBuf.split(/\r?\n/)) {
        if (line.trim().length === 0) continue;
        let parsed: unknown;
        try {
          parsed = JSON.parse(line) as unknown;
        } catch {
          continue;
        }
        if (parsed === null || typeof parsed !== 'object') continue;
        const rec = parsed as Record<string, unknown>;
        if (rec['type'] !== 'match') continue;
        const data = rec['data'] as Record<string, unknown> | undefined;
        if (!data) continue;
        const pathObj = data['path'] as Record<string, unknown> | undefined;
        const linesObj = data['lines'] as Record<string, unknown> | undefined;
        const lineNum = data['line_number'];
        const rawPath = typeof pathObj?.['text'] === 'string' ? pathObj['text'] : undefined;
        const rawText = typeof linesObj?.['text'] === 'string' ? linesObj['text'] : undefined;
        if (!rawPath || typeof lineNum !== 'number' || !Number.isInteger(lineNum) || lineNum < 1 || rawText === undefined) {
          continue;
        }
        const safeRel = verifyContainedRelativeFile(rootReal, rawPath);
        if (safeRel === null) continue;
        hits.push({
          path: safeRel,
          line: lineNum,
          snippet: sanitizeSnippet(rawText),
        });
      }
      finish({ ok: true, hits });
    });
  });
}

function runPureNodeFallbackSearch(
  rootReal: string,
  query: string,
  pathGlob: string | undefined,
  maxFileBytes: number,
  deadlineMs: number,
): RawHit[] {
  const globRe = pathGlob !== undefined ? globToRegExp(pathGlob) : undefined;
  const hits: RawHit[] = [];
  const dirStack: string[] = [rootReal];

  while (dirStack.length > 0) {
    if (Date.now() > deadlineMs) break;
    const currentDir = dirStack.pop() as string;

    let entries;
    try {
      entries = readdirSync(currentDir, { withFileTypes: true });
    } catch {
      continue;
    }

    const sortedNames = entries.map((e) => e.name).sort(compareCodeUnits);
    const subdirs: string[] = [];

    for (const name of sortedNames) {
      if (Date.now() > deadlineMs) break;
      if (IGNORED_DIRS.has(name)) continue;

      const fullPath = join(currentDir, name);
      let stat;
      try {
        stat = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (stat.isSymbolicLink()) continue;

      let realEntry: string;
      try {
        realEntry = realpathSync(fullPath);
      } catch {
        continue;
      }
      if (!isWithinRealRoot(rootReal, realEntry)) continue;

      if (stat.isDirectory()) {
        subdirs.push(realEntry);
        continue;
      }
      if (!stat.isFile() || stat.size > maxFileBytes) continue;

      const relPosix = relative(rootReal, realEntry).replace(/\\/g, '/');
      if (globRe && !globRe.test(relPosix)) continue;

      let rawBuf: Buffer;
      try {
        rawBuf = readFileSync(realEntry);
      } catch {
        continue;
      }
      if (isBinaryBuffer(rawBuf)) continue;

      const text = rawBuf.toString('utf8');
      const lines = text.split('\n');
      for (let idx = 0; idx < lines.length; idx += 1) {
        const rawLine = lines[idx] ?? '';
        const cleanLine = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        if (cleanLine.includes(query)) {
          hits.push({
            path: relPosix,
            line: idx + 1,
            snippet: sanitizeSnippet(cleanLine),
          });
        }
      }
    }

    for (let i = subdirs.length - 1; i >= 0; i -= 1) {
      dirStack.push(subdirs[i] as string);
    }
  }

  return hits;
}

export async function searchLexicalWithRipgrepOrNode(
  options: RipgrepSearchOptions,
  query: LexicalSearchQuery,
): Promise<readonly LexicalSearchHit[]> {
  const rootReal = resolveValidatedRootDir(options.rootDir);

  if (
    typeof query.query !== 'string' ||
    query.query.length === 0 ||
    query.query.length > MAX_QUERY_CHARS ||
    query.query.includes('\0')
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Query lexical inválida para searchLexical.',
    );
  }

  if (!Number.isInteger(query.timeoutMs) || query.timeoutMs < 1 || query.timeoutMs > 60_000) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `timeoutMs inválido para searchLexical: ${String(query.timeoutMs)}`,
    );
  }

  const maxHits =
    query.maxHits === undefined
      ? DEFAULT_MAX_HITS
      : Math.max(1, Math.min(MAX_ALLOWED_HITS, Math.trunc(query.maxHits)));

  if (query.pathGlob !== undefined) {
    validatePathGlob(query.pathGlob);
  }

  const maxFileBytes = options.maxFileBytes ?? MAX_CTX_FILE_BYTES;
  const rgBin = options.rgBin ?? 'rg';
  const rgArgsPrefix = options.rgArgsPrefix ?? [];

  const rgResult = await runRipgrep(
    rootReal,
    query.query,
    query.pathGlob,
    query.timeoutMs,
    rgBin,
    rgArgsPrefix,
  );

  let rawHits: RawHit[];
  if (rgResult.ok) {
    rawHits = rgResult.hits;
  } else {
    const fallbackDeadline = Date.now() + Math.max(50, query.timeoutMs);
    rawHits = runPureNodeFallbackSearch(
      rootReal,
      query.query,
      query.pathGlob,
      maxFileBytes,
      fallbackDeadline,
    );
  }

  rawHits.sort(
    (a, b) =>
      compareCodeUnits(a.path, b.path) ||
      a.line - b.line ||
      compareCodeUnits(a.snippet, b.snippet),
  );

  const bounded = rawHits.slice(0, maxHits);
  if (bounded.length === 0) {
    return [];
  }

  const gitOpts = { gitBin: options.gitBin };
  const headSha = await resolveGitHead(rootReal, Math.min(query.timeoutMs, 2000), gitOpts);
  const dirtyFiles =
    headSha !== null
      ? await resolveGitDirtyFiles(rootReal, Math.min(query.timeoutMs, 2000), gitOpts)
      : new Set<string>();

  const revByPath = new Map<string, string | null>();
  const resolvePathRev = (relPosix: string): string | null => {
    const cached = revByPath.get(relPosix);
    if (cached !== undefined) return cached;
    let rev: string | null;
    if (headSha !== null && !dirtyFiles.has(relPosix)) {
      rev = `git:${headSha}`;
    } else {
      const fullPath = join(rootReal, ...relPosix.split('/'));
      try {
        const stat = lstatSync(fullPath);
        if (stat.isSymbolicLink() || !stat.isFile() || stat.size > maxFileBytes) {
          rev = null;
        } else {
          const bytes = readFileSync(fullPath);
          const sha12 = sha256Hex(bytes).slice(0, 12);
          rev = headSha !== null ? `git:${headSha}+dirty:${sha12}` : `fs:${sha12}`;
        }
      } catch {
        rev = null;
      }
    }
    revByPath.set(relPosix, rev);
    return rev;
  };

  const results: LexicalSearchHit[] = [];
  for (const hit of bounded) {
    const rev = resolvePathRev(hit.path);
    if (rev === null) continue;
    results.push({
      path: hit.path,
      line: hit.line,
      snippet: hit.snippet,
      source_revision: rev,
    });
  }
  return results;
}
