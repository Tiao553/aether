/**
 * The one reader of `.aether/hosts/<host>.json`. It only gets the bytes and parses them: the install
 * trusts the document after its schema and path checks, the hook takes a few facts from it.
 */
import type { HostFiles } from '../ports/host-files.js';

export const MANIFEST_SCHEMA = 'aether.HostIntegrationManifest/v1';
export const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;

export type ManifestFile =
  | { readonly kind: 'absent' | 'not_file' | 'too_large' }
  | { readonly kind: 'invalid_json'; readonly error: unknown }
  | { readonly kind: 'ok'; readonly bytes: Buffer; readonly document: unknown };

/** The caller rejects links on the way first. Throws when the file cannot be read. */
export function readManifestFile(files: HostFiles, path: string): ManifestFile {
  const read = files.readBounded(path, MAX_MANIFEST_BYTES);
  if (read.kind !== 'ok') return read;
  try {
    return { kind: 'ok', bytes: read.bytes, document: JSON.parse(read.bytes.toString('utf8')) as unknown };
  } catch (error: unknown) {
    return { kind: 'invalid_json', error };
  }
}
