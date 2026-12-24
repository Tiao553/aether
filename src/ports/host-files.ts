/**
 * The file access of the hook and install use cases. Paths are guarded (UNC, links) by the caller
 * before any of these run.
 */
import type { HostBinaryIdentity } from './host-bridge.js';

export type BoundedRead =
  | { readonly kind: 'ok'; readonly bytes: Buffer }
  | { readonly kind: 'absent' }
  | { readonly kind: 'not_file' }
  | { readonly kind: 'too_large' };

export interface HostFiles {
  exists(path: string): boolean;
  /** False when absent or unreadable. */
  isDirectory(path: string): boolean;
  /** Reads a regular file (a link is `not_file`) of at most `maxBytes`. */
  readBounded(path: string, maxBytes: number): BoundedRead;
  read(path: string): Buffer;
  /** Permission bits. */
  mode(path: string): number;
  /** One stat of an executable; null when it cannot be read. */
  binaryIdentity(path: string): HostBinaryIdentity | null;

  /** Plain writes, only for `.aether/.gitignore`. */
  writeText(path: string, text: string): void;
  appendText(path: string, text: string): void;
  remove(path: string): void;

  makeDirs(path: string): void;
  /** Directories between `base` and the file that do not exist yet, outermost first. */
  missingDirs(base: string, path: string): readonly string[];
  /** Removes those of `dirs` that are empty; the rest stay. */
  removeEmptyDirs(dirs: readonly string[]): void;

  /** Real path, or the resolved one when it cannot be realpath'ed. */
  realPath(path: string): string;
  /** Real path of the nearest existing ancestor plus the rest; case-folded on Windows. */
  canonicalPath(path: string): string;

  /**
   * Exclusive lock file holding a token of this process; returns the release, or null while another
   * holder is alive. A dead lock is taken over.
   */
  lock(path: string): (() => void) | null;
}

/** Replaces of a host file that keep it whole and keep its permissions. */
export interface HostFileWriter {
  readonly writeFile: (path: string, content: Buffer) => void;
  /** Re-applies the permission bits an atomic replace loses (POSIX). */
  readonly preserveMode: (path: string, mode: number) => void;
}
