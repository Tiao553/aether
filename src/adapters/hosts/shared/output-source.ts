/** Validates a file a host claims holds the full output, then reads it. Every check must pass. */
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync, type Stats } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { isUncPath, isWithinRealRoot } from '../../../contracts/path-safety.js';
import type { ExternalOutput } from '../../../ports/host-bridge.js';

export const MAX_EXTERNAL_OUTPUT_BYTES = 10 * 1024 * 1024;

export type ExternalReadResult =
  | { readonly ok: true; readonly content: Buffer }
  | { readonly ok: false; readonly reason: string };

function fail(reason: string): ExternalReadResult {
  return { ok: false, reason };
}

/**
 * Walks up from the file to the allowed root (compared by real path, so 8.3 names and casing do not
 * matter); nothing on the way may be a symlink or junction.
 */
function containedWithoutLinks(path: string, rootReal: string): 'ok' | 'symlink' | 'outside' {
  let cursor = path;
  for (;;) {
    const parent = dirname(cursor);
    if (parent === cursor) return 'outside';
    if (lstatSync(cursor).isSymbolicLink()) return 'symlink';
    if (realpathSync.native(parent) === rootReal) return 'ok';
    cursor = parent;
  }
}

function normalizeEol(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

export function readExternalOutput(source: ExternalOutput, nowMs: number): ExternalReadResult {
  const { path, allowedRoot } = source;
  if (!isAbsolute(path) || !isAbsolute(allowedRoot)) return fail('not_absolute');
  if (isUncPath(path) || isUncPath(allowedRoot) || path.includes('\0')) return fail('unc_path');
  let fd: number | undefined;
  try {
    const target = resolve(path);
    const root = resolve(allowedRoot);
    if (isUncPath(target) || isUncPath(root)) return fail('unc_path');
    // Nothing touches the untrusted path before it is lexically under the root. The real form of
    // the root also counts, for 8.3 names.
    if (!isWithinRealRoot(root, target) && !isWithinRealRoot(realpathSync.native(root), target)) {
      return fail('outside_allowed_root');
    }
    const link: Stats = lstatSync(target);
    if (link.isSymbolicLink()) return fail('symlink');
    if (!link.isFile()) return fail('not_regular_file');
    const containment = containedWithoutLinks(target, realpathSync.native(root));
    if (containment !== 'ok') return fail(containment === 'symlink' ? 'symlink' : 'outside_allowed_root');

    fd = openSync(target, 'r');
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.ino !== link.ino) return fail('changed_during_read');
    if (stat.size > MAX_EXTERNAL_OUTPUT_BYTES) return fail('too_large');
    const expected = source.expectedBytes;
    if (expected && (stat.size < expected.min || stat.size > expected.max)) return fail('size_mismatch');
    if (source.maxAgeMs !== null && nowMs - stat.mtimeMs > source.maxAgeMs) return fail('too_old');

    const content = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const read = readSync(fd, content, offset, stat.size - offset, offset);
      if (read === 0) return fail('changed_during_read');
      offset += read;
    }
    if (source.expectedHead !== null) {
      const head = normalizeEol(source.expectedHead);
      // Enough bytes to cover the head even with CRLF and multi-byte characters.
      const window = content.subarray(0, Buffer.byteLength(head, 'utf8') * 2 + 8).toString('utf8');
      if (!normalizeEol(window).startsWith(head)) return fail('head_mismatch');
    }
    return { ok: true, content };
  } catch {
    return fail('unreadable');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
