/** What the four installers do identically. Quoting rules stay with each host. */
import { parse } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../../contracts/exit-codes.js';

export const HOOK_TIMEOUT_SECONDS = 10;

/**
 * A path that goes into a hook command: without trailing separators, never a filesystem root, and
 * not something `unsafe` for the host that will read it.
 */
export function hookPath(
  path: string,
  label: string,
  target: string,
  unsafe: (trimmed: string) => boolean,
): string {
  const trimmed = path.replace(/(?<=[^\\/:])[\\/]+$/, '');
  if (unsafe(trimmed) || trimmed === parse(trimmed).root || /^[A-Za-z]:[\\/]*$/.test(trimmed)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Unsafe ${label} for ${target}: ${path}`,
    );
  }
  return trimmed;
}

/** Shape of the `hooks` member shared by Claude Code, Codex and Copilot. */
export function hooksProblems(document: unknown): readonly string[] {
  const hooks = (document as Record<string, unknown>)['hooks'];
  if (hooks === undefined) return [];
  if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) return ['hooks must be an object'];
  return Object.values(hooks).every(Array.isArray) ? [] : ['every hooks.<event> must be an array'];
}
