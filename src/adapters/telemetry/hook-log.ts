/** Append-only hook diagnostics (`<root>/.aether/telemetry/hooks.ndjson`). Independent of SQLite. */
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { redactMessage } from '../../contracts/exit-codes.js';
import { assertNoSymlinkAncestors } from '../../contracts/path-safety.js';

export const HOOK_LOG_ROTATE_BYTES = 5 * 1024 * 1024;
const MAX_FIELD_CHARS = 500;

export function hookLogPath(root: string): string {
  return join(root, '.aether', 'telemetry', 'hooks.ndjson');
}

/** String fields are redacted; the field set is fixed by the caller, never copied from a payload. */
export function redactRecord(record: object): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    out[key] = typeof value === 'string' ? redactMessage(value).slice(0, MAX_FIELD_CHARS) : value;
  }
  return out;
}

export function appendHookLog(
  root: string,
  record: object,
  rotateBytes: number = HOOK_LOG_ROTATE_BYTES,
): void {
  const path = hookLogPath(root);
  assertNoSymlinkAncestors(path, 'hook telemetry');
  mkdirSync(dirname(path), { recursive: true });
  try {
    if (statSync(path).size > rotateBytes) renameSync(path, `${path}.1`);
  } catch {
    // Missing log, or another process rotated it first.
  }
  appendFileSync(path, `${JSON.stringify(redactRecord(record))}\n`, { mode: 0o600 });
}
