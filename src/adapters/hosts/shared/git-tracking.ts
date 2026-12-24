/** Read-only question to Git: did this file come with the repository? */
import { existsSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import type { GitTracking } from '../../../ports/host-bridge.js';
import { createProcessRunner, resolveBinary } from './host-process.js';

const GIT_TIMEOUT_MS = 3000;

function insideRepository(dir: string): boolean {
  return existsSync(join(dir, '.git')) || (dirname(dir) !== dir && insideRepository(dirname(dir)));
}

/**
 * Asks from the project root (which also sees a committed look-alike of a bare repository below it)
 * and from the file's own directory (which sees a submodule). No `.git` anywhere above = untracked.
 * Where there is one, only exit 1 of `--error-unmatch` means untracked: no Git, a refused or broken
 * repository and a timeout are all `unverifiable`.
 */
export async function gitTracking(
  path: string,
  env: Readonly<Record<string, string | undefined>>,
): Promise<GitTracking> {
  const git = resolveBinary(['git'], env);
  // REQ-555: a read must never leave .git/index.lock behind.
  const run = createProcessRunner({ ...env, GIT_OPTIONAL_LOCKS: '0' });
  let unverifiable = false;
  for (const cwd of [dirname(dirname(dirname(path))), dirname(path)]) {
    if (!insideRepository(cwd)) continue;
    if (git === null) {
      unverifiable = true;
      continue;
    }
    // Any casing: a clone may spell the directory differently on a case-insensitive disk.
    const spec = `:(icase)${relative(cwd, path).split(sep).join('/')}`;
    const args = ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', spec];
    const result = await run(git, args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
    if (result.status === 0) return 'tracked';
    if (result.status !== 1) unverifiable = true;
  }
  return unverifiable ? 'unverifiable' : 'untracked';
}
