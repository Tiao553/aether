/** Declarative install data for Claude Code. All file I/O lives in the host-install use case. */
import { join, parse } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../../contracts/exit-codes.js';
import type { ConfigEntry, HostInstaller, InstallContext } from '../../../ports/host-bridge.js';

export const PROVEN_VERSION = '2.1.358';
const EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PreCompact'] as const;
const HOOK_TIMEOUT_SECONDS = 10;

/** Claude expands `${...}` inside args, and a filesystem root is not a project. */
function safePath(path: string, label: string): string {
  const trimmed = path.replace(/(?<=[^\\/:])[\\/]+$/, '');
  if (trimmed.includes('${') || trimmed === parse(trimmed).root || /^[A-Za-z]:[\\/]*$/.test(trimmed)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Unsafe ${label} for a Claude Code hook: ${path}`,
    );
  }
  return trimmed;
}

function entries(context: InstallContext): readonly ConfigEntry[] {
  const args = [
    safePath(context.binPath, 'bin.js path'),
    'hook',
    'run',
    '--host',
    'claude',
    ...(context.root !== null ? ['--root', safePath(context.root, 'project root')] : []),
    ...(context.enforce ? ['--enforce'] : []),
  ];
  const command = safePath(context.nodePath, 'node path');
  return EVENTS.map((event) => ({
    kind: 'array_item',
    path: ['hooks', event],
    value: {
      hooks: [
        {
          type: 'command',
          command,
          args,
          // Copilot also reads this file, ignores `args` and would run bare `node`; these win there.
          powershell: 'exit 0',
          bash: 'exit 0',
          timeout: HOOK_TIMEOUT_SECONDS,
        },
      ],
    },
  }));
}

export const installer: HostInstaller = {
  binaryNames: ['claude'],
  provenVersions: [PROVEN_VERSION],
  skeleton: { hooks: {} },
  parseVersion: (stdout) => /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null,
  configPath: (context) =>
    context.root !== null
      ? join(context.root, '.claude', 'settings.local.json')
      : join(context.env['CLAUDE_CONFIG_DIR'] || join(context.homeDir, '.claude'), 'settings.json'),
  validateConfig: (document) => {
    const hooks = (document as Record<string, unknown>)['hooks'];
    if (hooks === undefined) return [];
    if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) return ['hooks must be an object'];
    return Object.values(hooks).every(Array.isArray) ? [] : ['every hooks.<event> must be an array'];
  },
  entries,
  warnings: (context) => [
    ...(context.scope === 'project'
      ? [
          'claude reads settings.local.json only from the directory where the session starts',
          '.claude/settings.local.json holds absolute paths of this machine; do not commit it',
        ]
      : []),
    'interactive sessions run hooks only after the folder trust dialog; disableAllHooks turns them off',
    'the "powershell"/"bash" no-op fields are not documented by Claude Code; re-check them after upgrades',
  ],
  trustStatus: async () => ({
    state: 'UNKNOWN',
    detail: 'open an interactive claude session in the project and accept the folder trust dialog',
  }),
};
