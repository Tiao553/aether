/**
 * host detect | plan | install | status | uninstall. Every byte of host configuration is read and
 * written here; adapters only declare which entries exist and where.
 */
import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import { assertNoSymlinkAncestors, assertNotUncPath, isUncPath, isWithinRealRoot } from '../contracts/path-safety.js';
import { safeErrorMessage } from '../contracts/safe-error.js';
import type { ContractValidator } from '../contracts/validator.js';
import { effectiveCapabilities, selectAuthorization } from '../domain/hook-policy.js';
import {
  JsonEditError,
  hasEntry,
  insertEntry,
  parseJsonDocument,
  pruneContainers,
  removeEntry,
} from '../domain/json-edit.js';
import type { ScopeRef } from '../domain/layers.js';
import { canonicalJson } from '../domain/prefix-stability.js';
import type {
  ConfigEntry,
  EventCapability,
  GitTracking,
  HostAdapter,
  HostBinaryIdentity,
  HostId,
  InstallContext,
  InstallScope,
  JsonValue,
  ProcessRunner,
  TrustStatus,
} from '../ports/host-bridge.js';
import type { HostFiles, HostFileWriter } from '../ports/host-files.js';
import { readAuthorizations, type ProviderFilesResult } from './authorization-source.js';
import { ensureAetherGitignore, hookHostVersion, isSameBinary } from './hook-run.js';
import { MANIFEST_SCHEMA, readManifestFile } from './host-manifest.js';

export const MAX_HOST_CONFIG_BYTES = 1024 * 1024;
const VERSION_TIMEOUT_MS = 5000;
const SCOPE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
export const UNKNOWN_VERSION = 'UNKNOWN';

export interface HostInstallManifest {
  readonly schema: typeof MANIFEST_SCHEMA;
  readonly host: HostId;
  readonly install_scope: InstallScope;
  readonly root: string | null;
  readonly aether_version: string;
  readonly host_version: string;
  readonly host_binary: HostBinaryIdentity | null;
  readonly scope: ScopeRef;
  readonly enforce: boolean;
  readonly installed_at: string;
  readonly updated_at: string;
  readonly command: { readonly node_path: string; readonly bin_path: string };
  readonly config: {
    readonly path: string;
    readonly existed_before: boolean;
    readonly previous_sha256: string | null;
    readonly previous_content_base64: string | null;
    readonly installed_sha256: string;
    readonly exact_restore: boolean;
    readonly created_dirs: readonly string[];
    readonly created_containers: readonly (readonly string[])[];
    readonly entries: readonly ConfigEntry[];
    /** Entries of the previous install still in the file when this manifest was written. */
    readonly superseded_entries?: readonly ConfigEntry[];
  };
}

export interface HostInstallDeps extends HostFileWriter {
  readonly files: HostFiles;
  readonly now: () => Date;
  readonly aetherVersion: string;
  readonly homeDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly nodePath: string;
  readonly binPath: string;
  readonly run: ProcessRunner;
  readonly resolveBinary: (names: readonly string[]) => string | null;
  /** Problems of a manifest against its schema; empty = valid. */
  readonly validateManifest: (manifest: unknown) => readonly string[];
  /** A file Git tracks came with the repository, not from an install here. */
  readonly gitTracking: (path: string) => Promise<GitTracking>;
  readonly loadProviderFiles: (dir: string) => Promise<ProviderFilesResult>;
  readonly validator: () => Promise<ContractValidator>;
}

export interface HostTarget {
  readonly adapter: HostAdapter;
  readonly installScope: InstallScope;
  /** Project root; ignored for user scope. */
  readonly root: string;
  readonly enforce?: boolean | undefined;
  readonly workspace?: string | undefined;
  readonly project?: string | undefined;
  readonly role?: string | undefined;
}

interface Layout {
  readonly context: InstallContext;
  /** Directory that owns `.aether/`: the project root, or the home directory. */
  readonly base: string;
  readonly configPath: string;
  readonly hostsDir: string;
  readonly manifestPath: string;
}

function usage(message: string, details?: readonly Record<string, unknown>[]): ProcessError {
  return new ProcessError(EXIT_CODES.INVALID_SCHEMA_OR_ARGS, 'INVALID_SCHEMA_OR_ARGS', message, details);
}

function operational(message: string): ProcessError {
  return new ProcessError(EXIT_CODES.OPERATIONAL_FAILURE, 'OPERATIONAL_FAILURE', message);
}

function sha256(data: Buffer): string {
  return `sha256:${createHash('sha256').update(data).digest('hex')}`;
}

/** Guards run in this order: UNC on every raw path, then links, always before any write. */
function layoutFor(target: HostTarget, deps: HostInstallDeps, enforce: boolean): Layout {
  const { adapter, installScope } = target;
  assertNotUncPath(deps.homeDir, 'home directory');
  let root: string | null = null;
  if (installScope === 'project') {
    assertNotUncPath(target.root, '--root');
    root = resolve(target.root);
  }
  const context: InstallContext = {
    scope: installScope,
    root,
    homeDir: deps.homeDir,
    env: deps.env,
    nodePath: deps.nodePath,
    binPath: deps.binPath,
    enforce,
  };
  const configPath = adapter.installer.configPath(context);
  assertNotUncPath(configPath, 'host configuration');
  if (!isAbsolute(configPath)) throw usage(`Host configuration path is not absolute: ${configPath}`);
  const base = root ?? resolve(deps.homeDir);
  const hostsDir = join(base, '.aether', 'hosts');
  const manifestPath = join(hostsDir, `${adapter.id}.json`);
  if (root !== null && !deps.files.isDirectory(root)) {
    throw usage(`--root is not a directory: ${target.root}`);
  }
  assertNoSymlinkAncestors(resolve(configPath), 'host configuration');
  assertNoSymlinkAncestors(manifestPath, 'host manifest');
  assertNoSymlinkAncestors(join(base, '.aether', '.gitignore'), '.aether/.gitignore');
  assertNoSymlinkAncestors(join(hostsDir, '.lock'), 'host lock');
  return { context, base, configPath: resolve(configPath), hostsDir, manifestPath };
}

function samePath(files: HostFiles, a: string, b: string): boolean {
  return files.canonicalPath(a) === files.canonicalPath(b);
}

/** A "project" that is really the user's global configuration: the home, or the same target file. */
function isUserTarget(layout: Layout, adapter: HostAdapter, deps: HostInstallDeps): boolean {
  if (layout.context.root === null) return false;
  if (samePath(deps.files, layout.base, deps.homeDir)) return true;
  const userConfig = adapter.installer.configPath({ ...layout.context, scope: 'user', root: null });
  return !isUncPath(userConfig) && samePath(deps.files, userConfig, layout.configPath);
}

function assertNotUserTarget(layout: Layout, adapter: HostAdapter, deps: HostInstallDeps): void {
  if (!isUserTarget(layout, adapter, deps)) return;
  throw usage(
    `${layout.configPath} under --root ${layout.base} is the user-wide configuration of ${adapter.id}; ` +
      'use --scope user, or run the command in a project directory.',
  );
}

interface ConfigFile {
  readonly bytes: Buffer;
  readonly text: string;
}

function readConfig(files: HostFiles, path: string, adapter: HostAdapter): ConfigFile | null {
  const read = files.readBounded(path, MAX_HOST_CONFIG_BYTES);
  if (read.kind === 'absent') return null;
  if (read.kind === 'not_file') throw usage(`Host configuration is not a regular file: ${path}`);
  if (read.kind === 'too_large') throw usage(`Host configuration exceeds 1 MiB: ${path}`);
  const { bytes } = read;
  let text: string;
  let value: unknown;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    value = parseJsonDocument(text).value;
  } catch (err: unknown) {
    const reason = err instanceof JsonEditError ? err.message : 'invalid UTF-8';
    throw usage(`Host configuration cannot be edited safely (${reason}): ${path}`);
  }
  const problems =
    value === null || typeof value !== 'object' || Array.isArray(value)
      ? ['top level is not an object']
      : adapter.installer.validateConfig(value as JsonValue);
  if (problems.length > 0) {
    throw usage(`Host configuration has an unexpected shape: ${path}`, problems.map((problem) => ({ problem })));
  }
  return { bytes, text };
}

type ManifestState =
  | { readonly kind: 'absent' }
  /** `moved` is set when only the recorded project root differs; it is never written anywhere. */
  | { readonly kind: 'corrupt'; readonly reason: string; readonly moved?: HostInstallManifest }
  | { readonly kind: 'ok'; readonly manifest: HostInstallManifest; readonly bytes: Buffer };

/**
 * A manifest may have arrived with a clone. Trusted only when Git, if there is a repository, says it
 * does not track it, every path in it is absolute and local, and it points exactly where this install
 * would write. A folder without Git cannot vouch for it: see `recordedEntries` and `uninstallHost`.
 */
async function readManifest(layout: Layout, adapter: HostAdapter, deps: HostInstallDeps): Promise<ManifestState> {
  const corrupt = (reason: string): ManifestState => ({ kind: 'corrupt', reason });
  let file;
  try {
    file = readManifestFile(deps.files, layout.manifestPath);
  } catch {
    return corrupt('unreadable');
  }
  if (file.kind === 'absent') return { kind: 'absent' };
  if (file.kind !== 'ok') return corrupt(file.kind === 'too_large' ? 'too large' : 'unreadable');
  const { bytes } = file;
  const manifest = file.document as HostInstallManifest;
  if (deps.validateManifest(manifest).length > 0) return corrupt('schema violation');
  if (manifest.host !== adapter.id || manifest.install_scope !== layout.context.scope) {
    return corrupt('host or scope mismatch');
  }
  const { root, command, config } = manifest;
  const paths = [config.path, command.node_path, command.bin_path, ...config.created_dirs, ...(root === null ? [] : [root])];
  // `/proc/self/cwd` and friends name whatever folder the command runs in.
  if (paths.some((path) => !isAbsolute(path) || isUncPath(path) || path.includes('\0') || path.startsWith('/proc/'))) {
    return corrupt('relative, UNC or /proc path');
  }
  const tracking = await deps.gitTracking(layout.manifestPath);
  if (tracking === 'tracked') return corrupt('tracked by Git');
  if (tracking === 'unverifiable') return corrupt('not verifiable with Git');
  if ((root === null) !== (layout.context.root === null)) return corrupt('root mismatch');
  if (root !== null && !samePath(deps.files, root, layout.base)) return { kind: 'corrupt', reason: 'root mismatch', moved: manifest };
  if (!samePath(deps.files, config.path, layout.configPath)) return corrupt('configuration path mismatch');
  const foreignDir = manifest.config.created_dirs.some(
    (dir) =>
      !isWithinRealRoot(layout.base, resolve(dir)) || !isWithinRealRoot(resolve(dir), layout.configPath),
  );
  if (foreignDir) return corrupt('created_dirs mismatch');
  return { kind: 'ok', manifest, bytes };
}

/**
 * The entries a manifest says it installed, limited to Aether hook commands: whatever else a foreign
 * manifest lists is the user's and is never removed.
 */
function recordedEntries(manifest: HostInstallManifest, host: HostId): readonly ConfigEntry[] {
  return [...manifest.config.entries, ...(manifest.config.superseded_entries ?? [])].filter((entry) =>
    hasAetherMarker(entry.value, host),
  );
}

/** True when the document holds any hook command of this host, ours or edited. */
export function hasAetherMarker(document: unknown, host: HostId): boolean {
  if (typeof document === 'string') {
    return new RegExp(`hook["']? +["']?run["']? +["']?--host["']? +["']?${host}\\b`).test(document);
  }
  if (Array.isArray(document)) {
    const marker = ['hook', 'run', '--host', host];
    if (document.some((_, i) => marker.every((part, j) => document[i + j] === part))) return true;
  }
  return (
    document !== null &&
    typeof document === 'object' &&
    Object.values(document).some((value) => hasAetherMarker(value, host))
  );
}

/** Looks only where hooks live: permissions or notes that quote the command are not hooks. */
function markerIn(text: string, host: HostId): boolean {
  const document = parseJsonDocument(text).value as { readonly hooks?: unknown };
  // In Antigravity every top-level member is a named hook.
  return hasAetherMarker(host === 'antigravity' ? document : document.hooks, host);
}

async function detectVersion(
  adapter: HostAdapter,
  deps: HostInstallDeps,
): Promise<{ readonly version: string; readonly binary: HostBinaryIdentity | null }> {
  const path = deps.resolveBinary(adapter.installer.binaryNames);
  if (path === null) return { version: UNKNOWN_VERSION, binary: null };
  const binary = deps.files.binaryIdentity(path);
  const result = await deps.run(path, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
  const version = result.status === 0 ? adapter.installer.parseVersion(result.stdout) : null;
  return { version: version ?? UNKNOWN_VERSION, binary };
}

export function defaultScope(files: HostFiles, directory: string): ScopeRef {
  const real = files.realPath(directory);
  const slug = basename(real).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 55) || 'project';
  const hash = createHash('sha256').update(real, 'utf8').digest('hex').slice(0, 8);
  return { workspace_id: 'local', project_id: `${slug}-${hash}`, role: 'builder' };
}

function resolveScope(
  target: HostTarget,
  files: HostFiles,
  base: string,
  previous: ScopeRef | undefined,
): ScopeRef {
  const fallback = previous ?? defaultScope(files, base);
  const scope = {
    workspace_id: target.workspace ?? fallback.workspace_id,
    project_id: target.project ?? fallback.project_id,
    role: target.role ?? fallback.role,
  };
  for (const [name, value] of Object.entries(scope)) {
    if (!SCOPE_ID_RE.test(value)) throw usage(`Invalid ${name}: ${value}`);
  }
  return scope;
}

interface Planned {
  readonly action: 'create' | 'modify' | 'none';
  readonly layout: Layout;
  readonly current: ConfigFile | null;
  readonly previous: ManifestState;
  readonly scope: ScopeRef;
  readonly hostVersion: string;
  readonly hostBinary: HostBinaryIdentity | null;
  readonly superseded: readonly ConfigEntry[];
  readonly enforce: boolean;
  readonly nextText: string;
  readonly desired: readonly ConfigEntry[];
  readonly createdContainers: readonly (readonly string[])[];
  readonly warnings: readonly string[];
}

/** Computes the resulting file in memory. Writes nothing. */
async function computePlan(target: HostTarget, deps: HostInstallDeps): Promise<Planned> {
  const { adapter } = target;
  const requested = target.enforce ?? false;
  const probe = layoutFor(target, deps, requested);
  assertNotUserTarget(probe, adapter, deps);
  const current = readConfig(deps.files, probe.configPath, adapter);
  const previous = await readManifest(probe, adapter, deps);
  if (previous.kind === 'corrupt') {
    const next = previous.moved
      ? `; the project was moved or renamed: run \`aether host uninstall --host ${adapter.id}\` first, ` +
        'then install with the flags it reports'
      : '';
    throw operational(`Host manifest is corrupt (${previous.reason}): ${probe.manifestPath}${next}`);
  }
  const manifest = previous.kind === 'ok' ? previous.manifest : null;
  const scope = resolveScope(target, deps.files, probe.base, manifest?.scope);
  const { version: hostVersion, binary: hostBinary } = await detectVersion(adapter, deps);
  const proven = adapter.installer.provenVersions.includes(hostVersion);
  const enforce = requested && proven;
  const layout = { ...probe, context: { ...probe.context, enforce } };
  const desired = adapter.installer.entries(layout.context);
  const warnings = [...adapter.installer.warnings(layout.context)];
  if (!proven) warnings.push(`unverified_host_version: ${hostVersion}`);
  if (requested && !proven) warnings.push('enforce_inactive_unverified_version');
  if (manifest?.enforce && !requested) warnings.push('enforce_removed: this install no longer refuses tools');

  const planned = { layout, current, previous, scope, hostVersion, hostBinary, enforce: requested, desired, warnings };
  const recorded = manifest ? recordedEntries(manifest, adapter.id) : [];
  const wanted = new Set(desired.map((entry) => canonicalJson(entry)));
  const superseded = [...new Map(recorded.map((entry) => [canonicalJson(entry), entry])).entries()]
    .filter(([key, entry]) => !wanted.has(key) && current !== null && hasEntry(current.text, entry))
    .map(([, entry]) => entry);
  const sameEntries =
    manifest !== null &&
    current !== null &&
    desired.every((entry) => hasEntry(current.text, entry)) &&
    canonicalJson(desired) === canonicalJson(manifest.config.entries) &&
    manifest.enforce === requested &&
    manifest.command.node_path === deps.nodePath &&
    manifest.command.bin_path === deps.binPath &&
    canonicalJson(manifest.scope) === canonicalJson(scope);
  if (sameEntries) {
    const sameHost =
      manifest.host_version === hostVersion &&
      canonicalJson(manifest.host_binary) === canonicalJson(hostBinary);
    // A host update only refreshes the manifest: the configuration bytes stay.
    return {
      ...planned,
      superseded,
      action: sameHost ? 'none' : 'modify',
      nextText: current.text,
      createdContainers: manifest.config.created_containers,
    };
  }

  let text = current?.text ?? `${JSON.stringify(adapter.installer.skeleton, null, 2)}\n`;
  if (manifest) {
    for (const entry of recorded) text = removeEntry(text, entry).text;
    text = pruneContainers(text, manifest.config.created_containers);
  }
  if (markerIn(text, adapter.id)) {
    throw operational(
      `${layout.configPath} already holds Aether hooks this install cannot account for ` +
        `(${manifest ? 'edited entry' : 'orphan entry'}); remove them first.`,
    );
  }
  const createdContainers: (readonly string[])[] = [];
  for (const entry of desired) {
    const inserted = insertEntry(text, entry);
    text = inserted.text;
    createdContainers.push(...inserted.createdContainers);
  }
  return { ...planned, superseded, action: current ? 'modify' : 'create', nextText: text, createdContainers };
}

export interface PlanReport {
  readonly schema: 'aether.HostPlanReport/v1';
  readonly host: HostId;
  readonly action: 'create' | 'modify' | 'none';
  readonly target: string;
  readonly manifest_path: string;
  /** Only Aether's own entries: existing file content is never echoed. */
  readonly entries_added: readonly ConfigEntry[];
  readonly entries_removed: readonly ConfigEntry[];
  readonly warnings: readonly string[];
}

export async function planInstall(target: HostTarget, deps: HostInstallDeps): Promise<PlanReport> {
  const plan = await computePlan(target, deps);
  const { current, previous } = plan;
  const recorded = previous.kind === 'ok' ? recordedEntries(previous.manifest, target.adapter.id) : [];
  const inFile = (text: string | undefined, entry: ConfigEntry): boolean =>
    text !== undefined && hasEntry(text, entry);
  return {
    schema: 'aether.HostPlanReport/v1',
    host: target.adapter.id,
    action: plan.action,
    target: plan.layout.configPath,
    manifest_path: plan.layout.manifestPath,
    entries_added: plan.desired.filter((entry) => !inFile(current?.text, entry)),
    entries_removed: [...new Map(recorded.map((entry) => [canonicalJson(entry), entry])).values()].filter(
      (entry) => inFile(current?.text, entry) && !inFile(plan.nextText, entry),
    ),
    warnings: plan.warnings,
  };
}

function acquireLock(layout: Layout, files: HostFiles): () => void {
  const path = join(layout.hostsDir, '.lock');
  const release = files.lock(path);
  if (release) return release;
  throw operational(`Another host operation holds ${path}; try again.`);
}

/**
 * Mirrors what the hook would do with `pre.tool`: blocking is on while a readable, valid
 * authorization can decide. One of another scope counts too, since it refuses every tool.
 */
async function checkAuthorization(
  root: string,
  scope: ScopeRef,
  deps: HostInstallDeps,
): Promise<{ readonly applies: boolean; readonly warnings: readonly string[] }> {
  let read;
  try {
    read = await readAuthorizations({
      providersDir: join(resolve(root), '.aether', 'providers'),
      loadProviderFiles: deps.loadProviderFiles,
      validator: deps.validator,
    });
  } catch {
    return { applies: false, warnings: ['authorization_unreadable'] };
  }
  const ignored = read.unreadable.join(', ');
  const crowded = read.overLimit
    ? ['provider_files_over_limit: more JSON files than admission takes, so nothing new is injected']
    : [];
  const selected = selectAuthorization(read.authorizations, scope);
  if (!selected) {
    const why = ignored ? `authorization_unreadable: ${ignored}` : 'authorization_missing';
    return { applies: false, warnings: [why, ...crowded] };
  }
  const warnings = [...(ignored ? [`provider_files_ignored: ${ignored}`] : []), ...crowded];
  if (canonicalJson(selected.scope) !== canonicalJson(scope)) {
    warnings.push('authorization_out_of_scope: pre.tool refuses every tool until one matches this scope');
  }
  return { applies: true, warnings };
}

export interface InstallReport {
  readonly schema: 'aether.HostInstallReport/v1';
  readonly host: HostId;
  readonly action: 'created' | 'modified' | 'none';
  readonly target: string;
  readonly manifest_path: string;
  readonly install_scope: InstallScope;
  readonly scope: ScopeRef;
  readonly host_version: string;
  /** What was asked for. */
  readonly enforce: boolean;
  /** Whether tools can actually be refused: enforcing entries, an authorization and no pending trust. */
  readonly enforce_active: boolean;
  readonly warnings: readonly string[];
}

/** A host with hooks pending approval skips them, so nothing can be refused until they are approved. */
function trustGate(
  active: boolean,
  enforce: boolean,
  trust: TrustStatus,
): { readonly active: boolean; readonly warnings: readonly string[] } {
  if (enforce && trust.state === 'pending') {
    return { active: false, warnings: ['enforce_pending_trust: the host skips these hooks until you approve them'] };
  }
  const unchecked = active && trust.state === 'UNKNOWN';
  return {
    active,
    warnings: unchecked ? ['enforce_trust_unverified: check by hand that the host trusts these hooks'] : [],
  };
}

export async function installHost(target: HostTarget, deps: HostInstallDeps): Promise<InstallReport> {
  // Guards and validation before the lock creates anything.
  const guard = layoutFor(target, deps, target.enforce ?? false);
  assertNotUserTarget(guard, target.adapter, deps);
  readConfig(deps.files, guard.configPath, target.adapter);
  target.adapter.installer.entries(guard.context); // throws on paths it cannot quote
  const release = acquireLock(guard, deps.files);
  let written: Written;
  try {
    written = await writeInstall(target, deps);
  } finally {
    release();
  }
  const { report, context } = written;
  if (!report.enforce) return report;
  // Asked after the write (the host lists what is in the file) and outside the lock (it may be slow).
  let trust: TrustStatus = { state: 'UNKNOWN', detail: 'not checked' };
  if (report.enforce_active) {
    try {
      trust = await target.adapter.installer.trustStatus(context, deps.run);
    } catch {
      // A failed probe never fails an install that is already written.
    }
  }
  const gate = trustGate(report.enforce_active, report.enforce, trust);
  return { ...report, enforce_active: gate.active, warnings: [...report.warnings, ...gate.warnings] };
}

interface Written {
  readonly report: InstallReport;
  readonly context: InstallContext;
}

async function writeInstall(target: HostTarget, deps: HostInstallDeps): Promise<Written> {
  const plan = await computePlan(target, deps);
  const { layout, current, previous } = plan;
  const authorization = layout.context.enforce
    ? await checkAuthorization(target.root, plan.scope, deps)
    : { applies: false, warnings: [] };
  const report = (action: InstallReport['action']): Written => ({
    context: layout.context,
    report: {
      schema: 'aether.HostInstallReport/v1',
      host: target.adapter.id,
      action,
      target: layout.configPath,
      manifest_path: layout.manifestPath,
      install_scope: target.installScope,
      scope: plan.scope,
      host_version: plan.hostVersion,
      enforce: plan.enforce,
      enforce_active: authorization.applies,
      warnings: [...plan.warnings, ...authorization.warnings],
    },
  });
  if (plan.action === 'none') return report('none');

  const old = previous.kind === 'ok' ? previous.manifest : null;
  const nowIso = deps.now().toISOString();
  const next = Buffer.from(plan.nextText, 'utf8');
  const createdDirs = deps.files.missingDirs(layout.base, layout.configPath);
  const existedBefore = old ? old.config.existed_before : current !== null;
  const manifest: HostInstallManifest = {
    schema: MANIFEST_SCHEMA,
    host: target.adapter.id,
    install_scope: target.installScope,
    root: layout.context.root,
    aether_version: deps.aetherVersion,
    host_version: plan.hostVersion,
    host_binary: plan.hostBinary,
    scope: plan.scope,
    enforce: plan.enforce,
    installed_at: old?.installed_at ?? nowIso,
    updated_at: nowIso,
    command: { node_path: deps.nodePath, bin_path: deps.binPath },
    config: {
      path: layout.configPath,
      existed_before: existedBefore,
      previous_sha256: old ? old.config.previous_sha256 : current ? sha256(current.bytes) : null,
      previous_content_base64: old
        ? old.config.previous_content_base64
        : (current?.bytes.toString('base64') ?? null),
      installed_sha256: sha256(next),
      exact_restore: old
        ? old.config.exact_restore && current !== null && sha256(current.bytes) === old.config.installed_sha256
        : true,
      created_dirs: [...new Set([...(old?.config.created_dirs ?? []), ...createdDirs])],
      created_containers: plan.createdContainers,
      entries: plan.desired,
      ...(plan.superseded.length > 0 ? { superseded_entries: plan.superseded } : {}),
    },
  };
  const problems = deps.validateManifest(manifest);
  if (problems.length > 0) throw operational(`Generated host manifest is invalid: ${problems.join('; ')}`);

  ensureAetherGitignore(deps.files, layout.base);
  const mode = current ? deps.files.mode(layout.configPath) : null;
  // Manifest first: a crash in between leaves something `uninstall` can act on.
  deps.writeFile(layout.manifestPath, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
  try {
    const now = deps.files.exists(layout.configPath) ? deps.files.read(layout.configPath) : null;
    const same = current === null ? now === null : now !== null && now.equals(current.bytes);
    if (!same) throw operational(`${layout.configPath} changed during install; nothing was written to it.`);
    deps.writeFile(layout.configPath, next);
  } catch (err: unknown) {
    if (previous.kind === 'ok') deps.writeFile(layout.manifestPath, previous.bytes);
    else deps.files.remove(layout.manifestPath);
    deps.files.removeEmptyDirs(createdDirs);
    throw err;
  }
  if (mode !== null) deps.preserveMode(layout.configPath, mode);
  return report(current ? 'modified' : 'created');
}

export interface UninstallReport {
  readonly schema: 'aether.HostUninstallReport/v1';
  readonly host: HostId;
  readonly action: 'restored' | 'edited' | 'deleted' | 'manifest_only' | 'not_installed';
  readonly target: string;
  /** What the removed install recorded, to install the same again; `null` and `false` when unknown. */
  readonly scope: ScopeRef | null;
  readonly enforce: boolean;
  /** Moved project only: the `install` flags that keep the scope and `--enforce`. */
  readonly reinstall_with: string | null;
  readonly warnings: readonly string[];
}

/** The scope of a manifest, only if `install` would accept it: a moved manifest is not trusted. */
function recordedScope(manifest: HostInstallManifest): ScopeRef | null {
  return Object.values(manifest.scope).every((value) => SCOPE_ID_RE.test(value)) ? manifest.scope : null;
}

function reinstallFlags(manifest: HostInstallManifest): string | null {
  const scope = recordedScope(manifest);
  if (!scope) return null;
  // A value that starts with `-` is only read as a value in the `--flag=value` form.
  const flag = (name: string, value: string): string => `--${name}${value.startsWith('-') ? '=' : ' '}${value}`;
  const flags = [flag('workspace', scope.workspace_id), flag('project', scope.project_id), flag('role', scope.role)];
  return [...flags, ...(manifest.enforce ? ['--enforce'] : [])].join(' ');
}

/** The JSON of stored file bytes, or undefined when they are not readable JSON. */
function previousDocument(bytes: Buffer): unknown {
  try {
    return parseJsonDocument(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)).value;
  } catch {
    return undefined;
  }
}

function sameDocument(text: string, value: unknown): boolean {
  return value !== undefined && canonicalJson(parseJsonDocument(text).value) === canonicalJson(value);
}

/** A concurrent edit between the read and the write must survive. */
function assertUnchanged(files: HostFiles, path: string, bytes: Buffer): void {
  if (files.exists(path) && files.read(path).equals(bytes)) return;
  throw operational(`${path} changed during uninstall; nothing was written to it.`);
}

/**
 * A moved or renamed project: the manifest is not trusted, but the entries this adapter itself
 * would generate for the recorded paths are recognizably Aether's and are removed. The manifest
 * only helps to recognize them; nothing from it is written.
 */
function removeRecognized(
  layout: Layout,
  adapter: HostAdapter,
  old: HostInstallManifest,
  deps: HostInstallDeps,
): UninstallReport {
  const report = (action: UninstallReport['action'], warnings: readonly string[]): UninstallReport => {
    deps.files.remove(layout.manifestPath);
    return {
      schema: 'aether.HostUninstallReport/v1',
      host: adapter.id,
      action,
      target: layout.configPath,
      scope: recordedScope(old),
      enforce: old.enforce,
      reinstall_with: reinstallFlags(old),
      warnings: ['manifest_root_mismatch', ...warnings],
    };
  };
  const current = readConfig(deps.files, layout.configPath, adapter);
  if (current === null) return report('manifest_only', ['config_missing']);

  let text = current.text;
  const emptied: (readonly string[])[] = [];
  for (const enforce of [false, true]) {
    let entries: readonly ConfigEntry[];
    try {
      const { node_path: nodePath, bin_path: binPath } = old.command;
      entries = adapter.installer.entries({ ...layout.context, root: old.root, nodePath, binPath, enforce });
    } catch {
      continue; // Paths this host cannot quote were never installed.
    }
    for (const entry of entries) {
      const result = removeEntry(text, entry);
      if (!result.removed) continue;
      text = result.text;
      emptied.push(entry.path);
    }
  }
  if (text === current.text) {
    const flags = reinstallFlags(old);
    throw operational(
      `Host manifest is corrupt (root mismatch) and ${layout.configPath} holds no entry Aether recognizes; nothing changed.` +
        (flags ? ` Note these flags before deleting the manifest, reinstall_with: ${flags}` : ''),
    );
  }
  text = pruneContainers(text, emptied);
  const warnings = markerIn(text, adapter.id) ? ['modified_entry_kept'] : [];
  const mode = deps.files.mode(layout.configPath);
  assertUnchanged(deps.files, layout.configPath, current.bytes);
  deps.writeFile(layout.configPath, Buffer.from(text, 'utf8'));
  deps.preserveMode(layout.configPath, mode);
  return report('edited', warnings);
}

export async function uninstallHost(target: HostTarget, deps: HostInstallDeps): Promise<UninstallReport> {
  const { adapter } = target;
  const layout = layoutFor(target, deps, false);
  assertNotUserTarget(layout, adapter, deps);
  const report = (
    action: UninstallReport['action'],
    warnings: readonly string[] = [],
    removed?: HostInstallManifest,
  ): UninstallReport => ({
    schema: 'aether.HostUninstallReport/v1',
    host: adapter.id,
    action,
    target: layout.configPath,
    scope: removed ? recordedScope(removed) : null,
    enforce: removed?.enforce ?? false,
    reinstall_with: null,
    warnings,
  });

  if (!deps.files.exists(layout.manifestPath)) {
    const current = readConfig(deps.files, layout.configPath, adapter);
    if (current && markerIn(current.text, adapter.id)) {
      throw operational(
        `No manifest for ${adapter.id}, but ${layout.configPath} holds hooks that look like Aether's; nothing changed.`,
      );
    }
    return report('not_installed');
  }

  const release = acquireLock(layout, deps.files);
  try {
    const state = await readManifest(layout, adapter, deps);
    if (state.kind === 'corrupt' && state.moved) return removeRecognized(layout, adapter, state.moved, deps);
    if (state.kind !== 'ok') {
      throw operational(
        `Host manifest is ${state.kind === 'corrupt' ? `corrupt (${state.reason})` : 'gone'}; nothing changed.`,
      );
    }
    const { config } = state.manifest;
    const current = readConfig(deps.files, layout.configPath, adapter);
    const done = (action: UninstallReport['action'], warnings: readonly string[] = []): UninstallReport => {
      deps.files.remove(layout.manifestPath);
      return report(action, warnings, state.manifest);
    };
    if (current === null) return done('manifest_only', ['config_missing']);

    const mode = deps.files.mode(layout.configPath);
    const remove = (): void => {
      assertUnchanged(deps.files, layout.configPath, current.bytes);
      deps.files.remove(layout.configPath);
      deps.files.removeEmptyDirs(config.created_dirs);
    };
    const rewrite = (bytes: Buffer): void => {
      assertUnchanged(deps.files, layout.configPath, current.bytes);
      deps.writeFile(layout.configPath, bytes);
      deps.preserveMode(layout.configPath, mode);
    };

    let text = current.text;
    for (const entry of recordedEntries(state.manifest, adapter.id)) text = removeEntry(text, entry).text;
    text = pruneContainers(text, config.created_containers);
    const untouched = !config.existed_before && sameDocument(text, adapter.installer.skeleton);

    const warnings: string[] = [];
    if (config.exact_restore && sha256(current.bytes) === config.installed_sha256) {
      if (untouched) {
        remove();
        return done('deleted');
      }
      if (config.existed_before) {
        const previous = Buffer.from(config.previous_content_base64 ?? '', 'base64');
        if (sha256(previous) !== config.previous_sha256) {
          throw operational('Host manifest is corrupt (previous content does not match its digest); nothing changed.');
        }
        // The stored bytes are only written back when they say nothing the file does not say now:
        // without Git nothing else proves the manifest was written here.
        if (sameDocument(text, previousDocument(previous))) {
          rewrite(previous);
          return done('restored');
        }
        warnings.push('previous_content_not_restored');
      }
    }

    if (markerIn(text, adapter.id)) warnings.push('modified_entry_kept');
    if (untouched) {
      remove();
      return done('deleted', warnings);
    }
    if (text !== current.text) rewrite(Buffer.from(text, 'utf8'));
    return done('edited', warnings);
  } finally {
    release();
  }
}

export interface DetectEntry {
  readonly host: HostId;
  readonly present: boolean;
  readonly binary: string | null;
  readonly version: string | null;
}

export async function detectHost(
  host: HostId,
  binaryNames: readonly string[],
  parseVersion: (stdout: string) => string | null,
  deps: Pick<HostInstallDeps, 'resolveBinary' | 'run'>,
): Promise<DetectEntry> {
  const binary = deps.resolveBinary(binaryNames);
  if (binary === null) return { host, present: false, binary: null, version: null };
  const result = await deps.run(binary, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
  const version = result.status === 0 ? parseVersion(result.stdout) : null;
  return { host, present: true, binary, version: version ?? UNKNOWN_VERSION };
}

export interface HostStatus {
  readonly host: HostId;
  readonly detected: boolean;
  readonly version: string | null;
  readonly verified: boolean;
  readonly installed: boolean;
  readonly install_scope: InstallScope | null;
  /** UNKNOWN = the install could not be checked at all; see `warnings`. */
  readonly consistency:
    | 'ok'
    | 'entries_missing'
    | 'entries_modified'
    | 'manifest_corrupt'
    | 'not_installed'
    | 'UNKNOWN';
  /** Versions the adapter was run against. */
  readonly proven_versions: readonly string[];
  readonly enforce: boolean;
  readonly enforce_active: boolean;
  readonly scope: ScopeRef | null;
  readonly capabilities: readonly EventCapability[];
  readonly trust: TrustStatus;
  readonly experimental: { readonly cause: string } | null;
  readonly warnings: readonly string[];
}

/** Problems of the command itself, not of one host: these still fail `status`. */
export function assertStatusTarget(root: string, deps: Pick<HostInstallDeps, 'homeDir' | 'files'>): void {
  assertNotUncPath(deps.homeDir, 'home directory');
  assertNotUncPath(root, '--root');
  if (!deps.files.isDirectory(resolve(root))) {
    throw usage(`--root is not a directory: ${root}`);
  }
}

/** What is left to say about a host that could not be checked. */
export function unknownStatus(host: HostId, warning: string, detected?: DetectEntry): HostStatus {
  return {
    host,
    detected: detected?.present ?? false,
    version: detected?.version ?? null,
    verified: false,
    installed: false,
    install_scope: null,
    consistency: 'UNKNOWN',
    proven_versions: [],
    enforce: false,
    enforce_active: false,
    scope: null,
    capabilities: [],
    trust: { state: 'UNKNOWN', detail: 'not checked' },
    experimental: null,
    warnings: [warning],
  };
}

/** Reports the project install; falls back to the user one. One failing host never fails the rest. */
export async function hostStatus(
  adapter: HostAdapter,
  root: string,
  deps: HostInstallDeps,
): Promise<HostStatus> {
  let detected: DetectEntry | undefined;
  try {
    detected = await detectHost(
      adapter.id,
      adapter.installer.binaryNames,
      (out) => adapter.installer.parseVersion(out),
      deps,
    );
    return await checkHost(adapter, root, deps, detected);
  } catch (err: unknown) {
    return unknownStatus(adapter.id, `status_failed: ${safeErrorMessage(err)}`, detected);
  }
}

async function checkHost(
  adapter: HostAdapter,
  root: string,
  deps: HostInstallDeps,
  detected: DetectEntry,
): Promise<HostStatus> {
  const project = layoutFor({ adapter, installScope: 'project', root }, deps, false);
  // The user-wide layout is only built when it is the one to report: its links are not this project's.
  const userManifest = join(resolve(deps.homeDir), '.aether', 'hosts', `${adapter.id}.json`);
  const useUser =
    isUserTarget(project, adapter, deps) ||
    (!deps.files.exists(project.manifestPath) && deps.files.exists(userManifest));
  const layout = useUser ? layoutFor({ adapter, installScope: 'user', root }, deps, false) : project;
  const state = await readManifest(layout, adapter, deps);
  const manifest = state.kind === 'ok' ? state.manifest : null;
  const warnings = [...adapter.installer.warnings(layout.context)];

  let consistency: HostStatus['consistency'] = 'not_installed';
  let marker = false;
  let current: ConfigFile | null = null;
  try {
    current = readConfig(deps.files, layout.configPath, adapter);
    marker = current !== null && markerIn(current.text, adapter.id);
  } catch (err: unknown) {
    warnings.push(`config_invalid: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (state.kind === 'corrupt') {
    consistency = 'manifest_corrupt';
    warnings.push(`manifest_corrupt: ${state.reason}`);
  } else if (manifest) {
    const present = current !== null && manifest.config.entries.every((e) => hasEntry(current!.text, e));
    consistency = present ? 'ok' : marker ? 'entries_modified' : 'entries_missing';
    if (!deps.files.exists(manifest.command.node_path) || !deps.files.exists(manifest.command.bin_path)) {
      warnings.push('broken_command');
    }
  } else if (marker) {
    warnings.push('orphan_entries');
  }

  const version = detected.version;
  const verified = version !== null && adapter.installer.provenVersions.includes(version);
  if (version !== null && !verified) warnings.push(`unverified_host_version: ${version}`);
  if (manifest && version !== null && version !== manifest.host_version) {
    warnings.push(`host_version_changed: installed with ${manifest.host_version}`);
  }
  if (manifest && !isSameBinary(deps.files, manifest.host_binary)) {
    warnings.push('host_binary_changed: run `aether host install` again');
  }
  const enforce = manifest?.enforce ?? false;
  // Active only when the installed entries are the enforcing ones.
  const enforcing = manifest
    ? canonicalJson(manifest.config.entries) ===
      canonicalJson(adapter.installer.entries({ ...layout.context, enforce: true, nodePath: manifest.command.node_path, binPath: manifest.command.bin_path }))
    : false;
  const authorization =
    manifest && enforce ? await checkAuthorization(root, manifest.scope, deps) : { applies: false, warnings: [] };
  warnings.push(...authorization.warnings);
  // The version the hook would work with: hosts that name it report what is installed now.
  const running = adapter.translator.runtimeVersion && version !== UNKNOWN_VERSION ? version : null;
  const versionProven =
    manifest !== null && adapter.installer.provenVersions.includes(hookHostVersion(deps.files, running, manifest && {
      scope: manifest.scope,
      hostVersion: manifest.host_version,
      hostBinary: manifest.host_binary,
    }));
  const trust = await adapter.installer.trustStatus(layout.context, deps.run);
  const gate = trustGate(
    authorization.applies && enforcing && versionProven && consistency === 'ok',
    enforce,
    trust,
  );
  warnings.push(...gate.warnings);
  return {
    host: adapter.id,
    detected: detected.present,
    version,
    verified,
    installed: manifest !== null,
    install_scope: manifest ? manifest.install_scope : null,
    consistency,
    proven_versions: adapter.installer.provenVersions,
    enforce,
    enforce_active: gate.active,
    scope: manifest?.scope ?? null,
    capabilities: effectiveCapabilities(adapter.capabilities, verified),
    trust,
    experimental: adapter.experimental,
    warnings,
  };
}
