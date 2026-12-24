/** Declarative install data for Codex CLI, plus the read-only trust probe. */
import { existsSync, realpathSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../../contracts/exit-codes.js';
import type {
  ConfigEntry,
  HostInstaller,
  InstallContext,
  JsonValue,
  ProcessRunner,
  TrustStatus,
} from '../../../ports/host-bridge.js';
import { asRecord, parseJsonObject, readString } from '../shared/payload.js';

export const PROVEN_VERSION = '0.172.0';
const EVENTS = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'PreCompact',
  'PreModelRequest',
] as const;
const HOOK_TIMEOUT_SECONDS = 10;
const TRUST_TIMEOUT_MS = 10_000;
/** Any other top-level key makes Codex discard the whole file. */
const TOP_LEVEL_KEYS = new Set(['description', 'hooks']);

/**
 * Codex hands the command string to the session shell (PowerShell on Windows, a POSIX shell
 * elsewhere), so every path goes inside double quotes. Refused: what stays special there (`"`, the
 * typographic double quotes PowerShell treats alike, `$`, backtick), `%` for the cmd.exe fallback,
 * control characters, a backslash in a POSIX path and filesystem roots.
 */
const UNQUOTABLE_RE = /["“”„$`%\u0000-\u001f]/;

function quoted(path: string, label: string): string {
  const trimmed = path.replace(/(?<=[^\\/:])[\\/]+$/, '');
  if (
    UNQUOTABLE_RE.test(trimmed) ||
    (trimmed.startsWith('/') && trimmed.includes('\\')) ||
    trimmed === parse(trimmed).root ||
    /^[A-Za-z]:[\\/]*$/.test(trimmed)
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Unsafe ${label} for a Codex hook command: ${path}`,
    );
  }
  return `"${trimmed}"`;
}

function entries(context: InstallContext): readonly ConfigEntry[] {
  // `node` by name: a quoted executable as first token would need `&` in PowerShell and break cmd.
  const command = [
    'node',
    quoted(context.binPath, 'bin.js path'),
    'hook run --host codex',
    ...(context.root !== null ? ['--root', quoted(context.root, 'project root')] : []),
    ...(context.enforce ? ['--enforce'] : []),
  ].join(' ');
  return EVENTS.map((event) => ({
    kind: 'array_item',
    path: ['hooks', event],
    value: { hooks: [{ type: 'command', command, timeout: HOOK_TIMEOUT_SECONDS }] },
  }));
}

function configPath(context: InstallContext): string {
  return context.root !== null
    ? join(context.root, '.codex', 'hooks.json')
    : join(context.env['CODEX_HOME'] || join(context.homeDir, '.codex'), 'hooks.json');
}

function validateConfig(document: JsonValue): readonly string[] {
  const unknown = Object.keys(document as Record<string, unknown>)
    .filter((key) => !TOP_LEVEL_KEYS.has(key))
    .map((key) => `unknown top-level key "${key}": codex discards the whole file`);
  const hooks = (document as Record<string, unknown>)['hooks'];
  if (hooks === undefined) return unknown;
  if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) {
    return [...unknown, 'hooks must be an object'];
  }
  return Object.values(hooks).every(Array.isArray)
    ? unknown
    : [...unknown, 'every hooks.<event> must be an array'];
}

/** Codex reports absolute paths that may differ in casing, separators or 8.3 names. */
function samePath(a: string, b: string): boolean {
  const canonical = (path: string): string => {
    let real = resolve(path.replace(/^\\\\\?\\/, ''));
    try {
      real = realpathSync.native(real);
    } catch {
      // Compare the resolved path when it cannot be realpath'ed.
    }
    return process.platform === 'win32' ? real.toLowerCase() : real;
  };
  return canonical(a) === canonical(b);
}

/** The response to request `id` among the newline-delimited messages, or null. */
function rpcResponse(stdout: string, id: number): Readonly<Record<string, unknown>> | null {
  // The last element is an unfinished line (or empty).
  for (const line of stdout.split('\n').slice(0, -1)) {
    const message = parseJsonObject(line);
    if (message?.['id'] === id) return message;
  }
  return null;
}

const HOW_TO_APPROVE =
  'open `codex` in the project, accept the folder trust prompt, then approve the hooks in `/hooks`';

/**
 * Asks `codex app-server` which hooks it loads and whether they are approved (no model call, nothing
 * written by us). An untrusted project silently drops its hooks from the list.
 */
async function trustStatus(context: InstallContext, run: ProcessRunner): Promise<TrustStatus> {
  const unknown = (why: string): TrustStatus => ({
    state: 'UNKNOWN',
    detail: `${why}; to check by hand, ${HOW_TO_APPROVE}`,
  });
  const cwd = context.root ?? context.homeDir;
  const input = [
    { id: 1, method: 'initialize', params: { clientInfo: { name: 'aether', version: '1' } } },
    { method: 'initialized' },
    { id: 2, method: 'hooks/list', params: { cwds: [cwd] } },
  ]
    .map((message) => `${JSON.stringify(message)}\n`)
    .join('');
  const result = await run('codex', ['app-server', '--disable', 'plugins'], {
    cwd,
    input,
    until: (stdout) => rpcResponse(stdout, 2) !== null,
    timeoutMs: TRUST_TIMEOUT_MS,
  });
  const data = asRecord(rpcResponse(result.stdout, 2)?.['result'])?.['data'];
  const listed = Array.isArray(data) ? asRecord(data[0]) : null;
  const hooks = listed?.['hooks'];
  if (!Array.isArray(hooks)) return unknown('codex app-server did not answer hooks/list');

  const target = configPath(context);
  const ours = hooks.map(asRecord).filter((hook) => {
    const source = readString(hook, 'sourcePath');
    const command = readString(hook, 'command');
    return source !== null && command?.includes('hook run --host codex') === true && samePath(source, target);
  });
  if (ours.length === 0) {
    if (!existsSync(target)) return unknown(`${target} does not exist`);
    const notes = Array.isArray(listed?.['warnings']) ? listed['warnings'].map(String).join('; ') : '';
    return {
      state: 'pending',
      detail:
        `codex lists no Aether hook from ${target}: the project is not trusted or the file was rejected` +
        `${notes ? ` (${notes.slice(0, 300)})` : ''}; ${HOW_TO_APPROVE}`,
    };
  }
  const waiting = ours.filter((hook) => hook?.['trustStatus'] !== 'trusted' || hook['enabled'] === false);
  if (waiting.length === 0 && ours.length >= EVENTS.length) {
    return { state: 'trusted', detail: `codex reports ${ours.length} Aether hooks as trusted` };
  }
  const states = waiting.map(
    (hook) =>
      `${readString(hook, 'eventName')}=${hook?.['enabled'] === false ? 'disabled' : readString(hook, 'trustStatus')}`,
  );
  return {
    state: 'pending',
    detail:
      `${ours.length - waiting.length} of ${EVENTS.length} Aether hooks approved` +
      `${states.length > 0 ? ` (${states.join(', ')})` : ''}; ${HOW_TO_APPROVE}`,
  };
}

export const installer: HostInstaller = {
  binaryNames: ['codex'],
  provenVersions: [PROVEN_VERSION],
  skeleton: { hooks: {} },
  parseVersion: (stdout) => /^codex-cli (\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)\s*$/m.exec(stdout)?.[1] ?? null,
  configPath,
  validateConfig,
  entries,
  warnings: (context) => [
    `codex runs these hooks only after you approve them: ${HOW_TO_APPROVE}; until then they are silently skipped`,
    'approval is tied to the file path, hook position and command: approve again after a reinstall, a move or a reorder',
    'the hook command runs `node` from the PATH of the codex session',
    ...(context.scope === 'project'
      ? ['.codex/hooks.json holds absolute paths of this machine: do not commit it']
      : []),
  ],
  trustStatus,
};
