/** `HostFiles` on the local file system. */
import { randomUUID } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { HostBinaryIdentity } from '../../../ports/host-bridge.js';
import type { BoundedRead, HostFiles } from '../../../ports/host-files.js';

const LOCK_STALE_MS = 10_000;

function readBounded(path: string, maxBytes: number): BoundedRead {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' };
    throw err;
  }
  if (!stat.isFile()) return { kind: 'not_file' };
  if (stat.size > maxBytes) return { kind: 'too_large' };
  return { kind: 'ok', bytes: readFileSync(path) };
}

function binaryIdentity(path: string): HostBinaryIdentity | null {
  try {
    const stat = statSync(path);
    return stat.isFile() ? { path, size: stat.size, mtime_ms: Math.trunc(stat.mtimeMs) } : null;
  } catch {
    return null;
  }
}

function canonicalPath(path: string): string {
  let cursor = resolve(path);
  const missing: string[] = [];
  for (;;) {
    try {
      cursor = realpathSync.native(cursor);
      break;
    } catch {
      const parent = dirname(cursor);
      if (parent === cursor) break;
      missing.unshift(basename(cursor));
      cursor = parent;
    }
  }
  const full = join(cursor, ...missing);
  return process.platform === 'win32' ? full.toLowerCase() : full;
}

function isStale(path: string): boolean {
  try {
    return Date.now() - statSync(path).mtimeMs > LOCK_STALE_MS;
  } catch {
    return false;
  }
}

/**
 * How a file operation fails when contenders race for the same lock: taken, already gone, or (on
 * Windows) delete pending. A directory in its place is EPERM on Windows and EISDIR on Linux.
 */
const CONTENTION = new Set(['EEXIST', 'ENOENT', 'EPERM', 'EACCES', 'EISDIR']);

/** Removes a lock or claim; false when another process is in the way. */
function discard(path: string): boolean {
  try {
    unlinkSync(path);
    return true;
  } catch (err: unknown) {
    if (!CONTENTION.has((err as NodeJS.ErrnoException).code ?? '')) throw err;
    return false;
  }
}

/** Creates the file holding `token`; false when someone else already has it. */
function createExclusive(path: string, token: string): boolean {
  try {
    writeFileSync(path, token, { flag: 'wx', mode: 0o600 });
    return true;
  } catch (err: unknown) {
    if (!CONTENTION.has((err as NodeJS.ErrnoException).code ?? '')) throw err;
    return false;
  }
}

/** Removes the file only while it still holds `token`. */
function releaseOwn(path: string, token: string): void {
  try {
    if (readFileSync(path, 'utf8') === token) unlinkSync(path);
  } catch {
    // Already gone.
  }
}

/** Removes a dead lock. A second claim file keeps two contenders from removing each other's. */
function clearStaleLock(path: string, token: string): boolean {
  if (!existsSync(path)) return true;
  if (!isStale(path)) return false;
  const claim = `${path}.takeover`;
  // Left by a takeover that crashed: removed now and claimed by a later call, never both at once,
  // so two contenders that saw it stale cannot replace each other's claim.
  if (isStale(claim)) {
    discard(claim);
    return false;
  }
  if (!createExclusive(claim, token)) return false;
  try {
    // Looked at again under the claim: the lock may have been taken over in the meantime.
    if (existsSync(path)) {
      if (!isStale(path) || !discard(path)) return false;
    }
    return true;
  } finally {
    releaseOwn(claim, token);
  }
}

export const hostFiles: HostFiles = {
  exists: (path) => existsSync(path),
  isDirectory: (path) => {
    try {
      return statSync(path).isDirectory();
    } catch {
      return false;
    }
  },
  readBounded,
  read: (path) => readFileSync(path),
  mode: (path) => statSync(path).mode & 0o777,
  binaryIdentity,
  writeText: (path, text) => writeFileSync(path, text),
  appendText: (path, text) => appendFileSync(path, text),
  remove: (path) => unlinkSync(path),
  makeDirs: (path) => void mkdirSync(path, { recursive: true }),
  missingDirs: (base, path) => {
    const missing: string[] = [];
    let cursor = dirname(path);
    while (!existsSync(cursor) && cursor !== dirname(cursor)) {
      const rel = relative(base, cursor);
      if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) break;
      missing.unshift(cursor);
      cursor = dirname(cursor);
    }
    return missing;
  },
  removeEmptyDirs: (dirs) => {
    for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
      try {
        rmdirSync(dir);
      } catch {
        // Not empty or already gone: the user's files stay.
      }
    }
  },
  realPath: (path) => {
    const resolved = resolve(path);
    try {
      return realpathSync(resolved);
    } catch {
      return resolved;
    }
  },
  canonicalPath,
  lock: (path) => {
    const token = `${process.pid}.${randomUUID()}`;
    mkdirSync(dirname(path), { recursive: true });
    if (createExclusive(path, token) || (clearStaleLock(path, token) && createExclusive(path, token))) {
      return () => releaseOwn(path, token);
    }
    return null;
  },
};
