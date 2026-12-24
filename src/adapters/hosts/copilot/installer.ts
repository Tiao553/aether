/** Declarative install data for GitHub Copilot CLI. All file I/O lives in the host-install use case. */
import { join } from 'node:path';
import type { ConfigEntry, HostInstaller, InstallContext, JsonValue } from '../../../ports/host-bridge.js';
import { HOOK_TIMEOUT_SECONDS, hookPath, hooksProblems } from '../shared/install.js';

export const PROVEN_VERSION = '1.0.129';
export const EVENTS = ['sessionStart', 'userPromptSubmitted', 'preToolUse', 'postToolUse', 'preCompact'] as const;

/**
 * Any non-zero exit of a `preToolUse` hook denies the tool. `bin.js` is therefore imported instead
 * of executed: a missing or broken file is swallowed and `node` exits 0 with no output.
 */
export const LOADER = "import(require('node:url').pathToFileURL(process.argv[1]).href).catch(()=>{})";

/** `exec` + `args` involve no shell, so only paths that are no file or project at all are refused. */
const safePath = (path: string, label: string): string =>
  hookPath(path, label, 'a Copilot CLI hook', (trimmed) => /[\0\r\n]/.test(trimmed));

function entries(context: InstallContext): readonly ConfigEntry[] {
  const exec = safePath(context.nodePath, 'node path');
  const bin = safePath(context.binPath, 'bin.js path');
  const root = context.root !== null ? ['--root', safePath(context.root, 'project root')] : [];
  return EVENTS.map((event) => ({
    kind: 'array_item',
    path: ['hooks', event],
    value: {
      type: 'command',
      // Never add `command`, `bash` or `powershell` here: Copilot rejects the whole file.
      exec,
      args: [
        '-e',
        LOADER,
        bin,
        'hook',
        'run',
        '--host',
        'copilot',
        ...root,
        // The payload carries no event name.
        '--event',
        event,
        ...(context.enforce ? ['--enforce'] : []),
      ],
      timeoutSec: HOOK_TIMEOUT_SECONDS,
    },
  }));
}

function validateConfig(document: JsonValue): readonly string[] {
  const { version } = document as Record<string, unknown>;
  // Copilot rejects a file with any other version, so entries added to it would never run.
  if (version !== undefined && version !== 1) return ['version must be 1'];
  return hooksProblems(document);
}

export const installer: HostInstaller = {
  binaryNames: ['copilot'],
  provenVersions: [PROVEN_VERSION],
  skeleton: { version: 1, hooks: {} },
  // `GitHub Copilot CLI 1.0.129.` comes first; an update notice may follow.
  parseVersion: (stdout) => /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null,
  configPath: (context) =>
    context.root !== null
      ? join(context.root, '.github', 'hooks', 'aether.json')
      : join(context.env['COPILOT_HOME'] || join(context.homeDir, '.copilot'), 'hooks', 'aether.json'),
  validateConfig,
  entries,
  warnings: (context) => [
    ...(context.scope === 'project'
      ? [
          'copilot skips repository hooks until the folder is trusted (headless: --trust-folder)',
          '.github/hooks/aether.json holds absolute paths of this machine; do not commit it',
        ]
      : []),
    'if node is moved or removed, copilot may deny tools: run `aether host uninstall` or reinstall',
  ],
  trustStatus: async () => ({
    state: 'UNKNOWN',
    detail: 'open an interactive copilot session in the project and accept the folder trust prompt',
  }),
};
