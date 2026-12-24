/** `aether host …`: wires the install use case to the real process, filesystem and adapters. */
import { chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, relative, resolve, sep } from 'node:path';
import { HOST_BINARY_NAMES, loadHostAdapter } from '../../adapters/hosts/registry.js';
import { hostFiles } from '../../adapters/hosts/shared/host-files.js';
import { createProcessRunner, resolveBinary } from '../../adapters/hosts/shared/host-process.js';
import {
  assertStatusTarget,
  detectHost,
  hostStatus,
  installHost,
  planInstall,
  uninstallHost,
  unknownStatus,
  type HostInstallDeps,
  type HostTarget,
} from '../../application/host-install.js';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { safeErrorMessage } from '../../contracts/safe-error.js';
import { loadManifest, loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import {
  HOST_IDS,
  type HostAdapter,
  type HostId,
  type InstallScope,
} from '../../ports/host-bridge.js';
import { loadProviderFiles } from '../provider-files.js';
import { writeFileAtomicSync } from '../shared.js';

export const HOST_SUBCOMMANDS = ['detect', 'plan', 'install', 'status', 'uninstall'] as const;
export type HostSubcommand = (typeof HOST_SUBCOMMANDS)[number];

export interface HostCommandInput {
  readonly subcommand: HostSubcommand;
  readonly host?: string | undefined;
  readonly installScope?: string | undefined;
  readonly root?: string | undefined;
  readonly enforce?: boolean | undefined;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
}

export interface HostCommandOverrides {
  readonly loadAdapter?: (id: HostId) => Promise<HostAdapter>;
  readonly deps?: Partial<HostInstallDeps>;
}

function usage(message: string): ProcessError {
  return new ProcessError(EXIT_CODES.INVALID_SCHEMA_OR_ARGS, 'INVALID_SCHEMA_OR_ARGS', message);
}

const GIT_TIMEOUT_MS = 3000;

/**
 * Asks Git from the project root (which also sees a committed look-alike of a bare repository below
 * it) and from the file's own directory (which sees a submodule). No Git or no repository = not
 * tracked; a check that does not answer in time counts as tracked.
 */
async function isGitTracked(path: string): Promise<boolean> {
  const git = resolveBinary(['git'], process.env);
  if (git === null) return false;
  const run = createProcessRunner(process.env);
  for (const cwd of [dirname(dirname(dirname(path))), dirname(path)]) {
    // Any casing: a clone may spell the directory differently on a case-insensitive disk.
    const spec = `:(icase)${relative(cwd, path).split(sep).join('/')}`;
    const args = ['-c', 'core.fsmonitor=false', 'ls-files', '--error-unmatch', '--', spec];
    const result = await run(git, args, { cwd, timeoutMs: GIT_TIMEOUT_MS });
    if (result.status === 0 || result.timedOut) return true;
  }
  return false;
}

export function createHostInstallDeps(packageRoot: string): HostInstallDeps {
  const manifest = loadManifest(packageRoot);
  let validator: ContractValidator | undefined;
  const contracts = (): ContractValidator =>
    (validator ??= new ContractValidator(loadSchemaRegistry(packageRoot, manifest), { eagerCompile: false }));
  return {
    files: hostFiles,
    now: () => new Date(),
    aetherVersion: manifest.cli_version,
    homeDir: homedir(),
    env: process.env,
    nodePath: process.execPath,
    binPath: resolve(packageRoot, 'dist', 'cli', 'bin.js'),
    run: createProcessRunner(process.env),
    resolveBinary: (names) => resolveBinary(names, process.env),
    writeFile: (path, content) => writeFileAtomicSync(path, content, { label: 'host file' }),
    preserveMode: (path, mode) => {
      if (process.platform !== 'win32') chmodSync(path, mode);
    },
    isGitTracked,
    loadProviderFiles,
    validator: async () => contracts(),
    validateManifest: (document) => {
      const schema = 'aether.HostIntegrationManifest/v1';
      try {
        return contracts().validate(schema, document).errors.map((e) => `${e.instancePath} ${e.message}`);
      } catch (err: unknown) {
        return [err instanceof Error ? err.message : String(err)];
      }
    },
  };
}

function parseHost(raw: string | undefined): HostId {
  const host = HOST_IDS.find((id) => id === raw);
  if (!host) throw usage(`--host must be one of: ${HOST_IDS.join(', ')} (got ${raw ?? 'nothing'})`);
  return host;
}

async function requireAdapter(
  id: HostId,
  load: (id: HostId) => Promise<HostAdapter>,
): Promise<HostAdapter> {
  try {
    return await load(id);
  } catch (err: unknown) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Host adapter "${id}" is unavailable: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

export async function runHostCommand(
  input: HostCommandInput,
  packageRoot: string = resolvePackageRoot(),
  overrides: HostCommandOverrides = {},
): Promise<unknown> {
  const load = overrides.loadAdapter ?? loadHostAdapter;
  const deps: HostInstallDeps = { ...createHostInstallDeps(packageRoot), ...overrides.deps };
  const root = input.root ?? process.cwd();

  if (input.subcommand === 'detect') {
    const hosts = await Promise.all(
      HOST_IDS.map(async (id) => {
        const adapter = await load(id).catch(() => null);
        return detectHost(
          id,
          adapter?.installer.binaryNames ?? HOST_BINARY_NAMES[id],
          adapter
            ? (out) => adapter.installer.parseVersion(out)
            : (out) => /\d+\.\d+\.\d+/.exec(out)?.[0] ?? null,
          deps,
        );
      }),
    );
    return { schema: 'aether.HostDetectReport/v1', hosts };
  }

  if (input.subcommand === 'status') {
    const ids = input.host === undefined ? HOST_IDS : [parseHost(input.host)];
    assertStatusTarget(root, deps);
    const hosts = [];
    for (const id of ids) {
      try {
        hosts.push(await hostStatus(await requireAdapter(id, load), root, deps));
      } catch (err: unknown) {
        hosts.push(unknownStatus(id, `status_failed: ${safeErrorMessage(err)}`));
      }
    }
    return { schema: 'aether.HostStatusReport/v1', hosts };
  }

  const id = parseHost(input.host);
  const installScope = input.installScope ?? 'project';
  if (installScope !== 'project' && installScope !== 'user') {
    throw usage(`--scope must be "project" or "user" (got ${installScope})`);
  }
  const target: HostTarget = {
    adapter: await requireAdapter(id, load),
    installScope: installScope satisfies InstallScope,
    root,
    enforce: input.enforce,
    workspace: input.workspace,
    project: input.project,
    role: input.role,
  };
  if (input.subcommand === 'plan') return planInstall(target, deps);
  if (input.subcommand === 'install') return installHost(target, deps);
  return uninstallHost(target, deps);
}
