/** Declarative install data for the Antigravity CLI. All file I/O lives in the host-install use case. */
import { join, parse } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../../contracts/exit-codes.js';
import type { ConfigEntry, HostInstaller, InstallContext, JsonValue } from '../../../ports/host-bridge.js';

/**
 * Only what the adapter itself ran against (`scripts/e2e/antigravity.mjs`). The 1.5.32 capture proves the
 * payload shapes, not this adapter.
 */
export const PROVEN_VERSIONS = ['1.6.4'] as const;
/** Our named hook: the only top-level member of hooks.json this adapter ever touches. */
const HOOK_NAME = 'aether';
const MARKER = 'hook run --host antigravity';
const HOOK_TIMEOUT_SECONDS = 10;
const MAX_COMMAND_CHARS = 8000;
/**
 * The host runs the string through `cmd /s /c` (`sh -c` elsewhere) after expanding `~`. Inside double
 * quotes space, `&`, `^`, `'` and parentheses stay literal; these do not, or depend on machine
 * settings (`!` with delayed expansion): quote, `%`, `!`, `$`, backtick, control characters, doubled
 * backslash and a segment starting with `~`.
 */
const UNQUOTABLE = /["%!$`]|\p{Cc}|\\\\|(?:^|[\\/ '=])~/u;

function quoted(path: string, label: string): string {
  const trimmed = path.replace(/(?<=[^\\/:])[\\/]+$/, '');
  if (UNQUOTABLE.test(trimmed) || trimmed === parse(trimmed).root || /^[A-Za-z]:[\\/]*$/.test(trimmed)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Unsafe ${label} for an Antigravity hook command: ${path}`,
    );
  }
  return `"${trimmed}"`;
}

function entries(context: InstallContext): readonly ConfigEntry[] {
  const prefix = [
    quoted(context.nodePath, 'node path'),
    quoted(context.binPath, 'bin.js path'),
    MARKER,
    ...(context.root !== null ? ['--root', quoted(context.root, 'project root')] : []),
    ...(context.enforce ? ['--enforce'] : []),
  ].join(' ');
  const handler = (event: string): JsonValue => {
    const command = `${prefix} --event ${event}`;
    if (command.length > MAX_COMMAND_CHARS) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Paths too long for an Antigravity hook command',
      );
    }
    return { type: 'command', command, timeout: HOOK_TIMEOUT_SECONDS };
  };
  const tools = (event: string): JsonValue => [{ matcher: '*', hooks: [handler(event)] }];
  return [
    {
      kind: 'object_member',
      path: [],
      key: HOOK_NAME,
      value: {
        SessionStart: [handler('SessionStart')],
        PreInvocation: [handler('PreInvocation')],
        PostToolUse: tools('PostToolUse'),
        // A decision hook only when the user asked for blocking.
        ...(context.enforce ? { PreToolUse: tools('PreToolUse') } : {}),
      },
    },
  ];
}

export const installer: HostInstaller = {
  binaryNames: ['agy'],
  provenVersions: PROVEN_VERSIONS,
  skeleton: {},
  parseVersion: (stdout) => /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null,
  configPath: (context) =>
    context.root !== null
      ? join(context.root, '.agents', 'hooks.json')
      : join(context.homeDir, '.gemini', 'config', 'hooks.json'),
  validateConfig: (document) => {
    const own = (document as Record<string, unknown>)[HOOK_NAME];
    if (own === undefined) return [];
    if (own === null || typeof own !== 'object' || Array.isArray(own) || !JSON.stringify(own).includes(MARKER)) {
      return [`the top-level "${HOOK_NAME}" hook is not an Aether entry; rename it first`];
    }
    return [];
  },
  entries,
  warnings: (context) => [
    ...(context.scope === 'project'
      ? ['.agents/hooks.json holds absolute paths of this machine; do not commit it']
      : []),
    'user and plugin hooks also run; agy has no flag to skip them',
    'behaviour of workspace hooks in interactive sessions (folder trust) is not tested',
    ...(context.enforce
      ? [
          'PreToolUse answers {} unless it denies, which keeps the normal permission checks (agy 1.5.30+; older ' +
            'versions deny every tool, so uninstall before downgrading); modes that approve on their own still do',
        ]
      : []),
  ],
  trustStatus: async () => ({
    state: 'UNKNOWN',
    detail: 'open agy in the project and check /hooks for the "aether" entry',
  }),
};
