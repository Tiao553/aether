/**
 * Concrete reader of `.aether/providers` for the hook and `host status`. Same guards as the
 * admission loader (UNC, symlinks, containment, sizes), but a bad file only drops itself.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import {
  MAX_CANDIDATE_FILE_BYTES,
  MAX_FIXTURE_FILES,
  MAX_TOTAL_FIXTURE_BYTES,
} from '../adapters/fixture-providers/fixture-providers.js';
import type { ProviderFile, ProviderFilesResult } from '../application/authorization-source.js';
import { assertNotUncPath, isWithinRealRoot } from '../contracts/path-safety.js';
import { compareCodeUnits } from '../domain/prefix-stability.js';

export async function loadProviderFiles(dir: string): Promise<ProviderFilesResult> {
  const files: ProviderFile[] = [];
  const unreadable: string[] = [];
  assertNotUncPath(dir, 'providers');
  if (!existsSync(dir)) return { files, unreadable };
  const dirStat = lstatSync(dir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) throw new Error('providers_not_a_directory');
  const realDir = realpathSync(dir);
  const names = readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort(compareCodeUnits);
  if (names.length > MAX_FIXTURE_FILES) throw new Error('providers_too_many_files');

  let total = 0;
  for (const file of names) {
    const path = join(dir, file);
    try {
      const stats = lstatSync(path);
      if (stats.isSymbolicLink()) {
        unreadable.push(file);
        continue;
      }
      if (!stats.isFile()) continue;
      const real = realpathSync(path);
      if (
        stats.size > MAX_CANDIDATE_FILE_BYTES ||
        total + stats.size > MAX_TOTAL_FIXTURE_BYTES ||
        !isWithinRealRoot(realDir, real)
      ) {
        unreadable.push(file);
        continue;
      }
      total += stats.size;
      const payload = JSON.parse(readFileSync(real, 'utf8')) as unknown;
      if (payload !== null && typeof payload === 'object' && !Array.isArray(payload)) {
        files.push({ file, payload: payload as Record<string, unknown> });
      }
    } catch {
      unreadable.push(file);
    }
  }
  return { files, unreadable };
}
