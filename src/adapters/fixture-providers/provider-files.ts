/**
 * `.aether/providers` for the hook and `host status`: the admission reader with a lenient policy,
 * where a bad file only drops itself.
 */
import { assertNotUncPath } from '../../contracts/path-safety.js';
import { compareCodeUnits } from '../../domain/prefix-stability.js';
import type { ProviderFilesResult } from '../../ports/provider-files.js';
import {
  MAX_CANDIDATE_FILE_BYTES,
  MAX_FIXTURE_FILES,
  MAX_TOTAL_FIXTURE_BYTES,
  listJsonDirectory,
  readJsonDirectory,
  type JsonDirectory,
} from './fixture-providers.js';

/** Time left for the files past the admission cap; the hook answers within 1.5 s. */
const EXTRA_READ_MS = 500;
/** Read first, so neither the size nor the time limit can hide them behind other files. */
const AUTHORIZATION_NAME_RE = /authori[sz]ation/i;

export async function loadProviderFiles(dir: string): Promise<ProviderFilesResult> {
  assertNotUncPath(dir, 'providers');
  let directory: JsonDirectory | null;
  try {
    directory = listJsonDirectory(dir);
  } catch {
    throw new Error('providers_not_a_directory');
  }
  if (directory === null) return { files: [], unreadable: [] };

  const rank = (name: string): number => Number(!AUTHORIZATION_NAME_RE.test(name));
  const names = [...directory.names].sort((a, b) => rank(a) - rank(b));
  const deadline = Date.now() + EXTRA_READ_MS;
  const unreadable: string[] = [];
  const files = readJsonDirectory(dir, { realDir: directory.realDir, names }, {
    maxFileBytes: MAX_CANDIDATE_FILE_BYTES,
    maxTotalBytes: MAX_TOTAL_FIXTURE_BYTES,
    reject: (file) => unreadable.push(file),
    more: (index) => index < MAX_FIXTURE_FILES || Date.now() < deadline,
  });
  return {
    files: [...files].sort((a, b) => compareCodeUnits(a.file, b.file)),
    unreadable: unreadable.sort(compareCodeUnits),
    overLimit: names.length > MAX_FIXTURE_FILES,
  };
}
