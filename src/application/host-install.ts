/**
 * host detect | plan | install | status | uninstall. Every byte of host configuration is read and
 * written here; adapters only declare which entries exist and where.
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  closeSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import { assertNoSymlinkAncestors, assertNotUncPath, isWithinRealRoot } from '../contracts/path-safety.js';
import { effectiveCapabilities } from '../domain/hook-policy.js';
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
  HostAdapter,
  HostBinaryIdentity,
  HostId,
  InstallContext,
  InstallScope,
  JsonValue,
  ProcessRunner,
  TrustStatus,
} from '../ports/host-bridge.js';
import { binaryIdentity, ensureAetherGitignore, isSameBinary } from './hook-run.js';

export const MAX_HOST_CONFIG_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const LOCK_STALE_MS = 10_000;
const VERSION_TIMEOUT_MS = 5000;
const SCOPE_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const MANIFEST_SCHEMA = 'aether.HostIntegrationManifest/v1';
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

export interface HostInstallDeps {
  readonly now: () => Date;
  readonly aetherVersion: string;
  readonly homeDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly nodePath: string;
  readonly binPath: string;
  readonly run: ProcessRunner;
  readonly resolveBinary: (names: readonly string[]) => string | null;
  readonly writeFile: (path: string, content: Buffer) => void;
  /** Re-applies the permission bits an atomic replace loses (POSIX). */
  readonly preserveMode: (path: string, mode: number) => void;
  /** Problems of a manifest against its schema; empty = valid. */
  readonly validateManifest: (manifest: unknown) => readonly string[];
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
  if (root !== null && !(existsSync(root) && statSync(root).isDirectory())) {
    throw usage(`--root is not a directory: ${target.root}`);
  }
  assertNoSymlinkAncestors(resolve(configPath), 'host configuration');
  assertNoSymlinkAncestors(manifestPath, 'host manifest');
  assertNoSymlinkAncestors(join(base, '.aether', '.gitignore'), '.aether/.gitignore');
  assertNoSymlinkAncestors(join(hostsDir, '.lock'), 'host lock');
  return { context, base, configPath: resolve(configPath), hostsDir, manifestPath };
}

interface ConfigFile {
  readonly bytes: Buffer;
  readonly text: string;
}

function readConfig(path: string, adapter: HostAdapter): ConfigFile | null {
  let stat;
  try {
    stat = lstatSync(path);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw err;
  }
  if (!stat.isFile()) throw usage(`Host configuration is not a regular file: ${path}`);
  if (stat.size > MAX_HOST_CONFIG_BYTES) throw usage(`Host configuration exceeds 1 MiB: ${path}`);
  const bytes = readFileSync(path);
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
  | { readonly kind: 'corrupt'; readonly reason: string }
  | { readonly kind: 'ok'; readonly manifest: HostInstallManifest; readonly bytes: Buffer };

/** A manifest that points anywhere but where this install would write is not trusted. */
function readManifest(layout: Layout, adapter: HostAdapter, deps: HostInstallDeps): ManifestState {
  if (!existsSync(layout.manifestPath)) return { kind: 'absent' };
  const corrupt = (reason: string): ManifestState => ({ kind: 'corrupt', reason });
  let bytes: Buffer;
  let manifest: HostInstallManifest;
  try {
    if (statSync(layout.manifestPath).size > MAX_MANIFEST_BYTES) return corrupt('too large');
    bytes = readFileSync(layout.manifestPath);
    manifest = JSON.parse(bytes.toString('utf8')) as HostInstallManifest;
  } catch {
    return corrupt('unreadable');
  }
  if (deps.validateManifest(manifest).length > 0) return corrupt('schema violation');
  if (manifest.host !== adapter.id || manifest.install_scope !== layout.context.scope) {
    return corrupt('host or scope mismatch');
  }
  if (resolve(manifest.config.path) !== layout.configPath) return corrupt('configuration path mismatch');
  const foreignDir = manifest.config.created_dirs.some(
    (dir) =>
      !isWithinRealRoot(layout.base, resolve(dir)) || !isWithinRealRoot(resolve(dir), layout.configPath),
  );
  if (foreignDir) return corrupt('created_dirs mismatch');
  return { kind: 'ok', manifest, bytes };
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

function markerIn(text: string, host: HostId): boolean {
  return hasAetherMarker(parseJsonDocument(text).value, host);
}

async function detectVersion(
  adapter: HostAdapter,
  deps: HostInstallDeps,
): Promise<{ readonly version: string; readonly binary: HostBinaryIdentity | null }> {
  const path = deps.resolveBinary(adapter.installer.binaryNames);
  if (path === null) return { version: UNKNOWN_VERSION, binary: null };
  const binary = binaryIdentity(path);
  const result = await deps.run(path, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS });
  const version = result.status === 0 ? adapter.installer.parseVersion(result.stdout) : null;
  return { version: version ?? UNKNOWN_VERSION, binary };
}

export function defaultScope(directory: string): ScopeRef {
  let real = resolve(directory);
  try {
    real = realpathSync(real);
  } catch {
    // Keep the resolved path when it cannot be realpath'ed.
  }
  const slug = basename(real).replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 55) || 'project';
  const hash = createHash('sha256').update(real, 'utf8').digest('hex').slice(0, 8);
  return { workspace_id: 'local', project_id: `${slug}-${hash}`, role: 'builder' };
}

function resolveScope(target: HostTarget, base: string, previous: ScopeRef | undefined): ScopeRef {
  const fallback = previous ?? defaultScope(base);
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
  const current = readConfig(probe.configPath, adapter);
  const previous = readManifest(probe, adapter, deps);
  if (previous.kind === 'corrupt') {
    throw operational(`Host manifest is corrupt (${previous.reason}): ${probe.manifestPath}`);
  }
  const manifest = previous.kind === 'ok' ? previous.manifest : null;
  const scope = resolveScope(target, probe.base, manifest?.scope);
  const { version: hostVersion, binary: hostBinary } = await detectVersion(adapter, deps);
  const proven = adapter.installer.provenVersions.includes(hostVersion);
  const enforce = requested && proven;
  const layout = { ...probe, context: { ...probe.context, enforce } };
  const desired = adapter.installer.entries(layout.context);
  const warnings = [...adapter.installer.warnings(layout.context)];
  if (!proven) warnings.push(`unverified_host_version: ${hostVersion}`);
  if (requested && !proven) warnings.push('enforce_inactive_unverified_version');

  const planned = { layout, current, previous, scope, hostVersion, hostBinary, enforce: requested, desired, warnings };
  const recorded = manifest
    ? [...manifest.config.entries, ...(manifest.config.superseded_entries ?? [])]
    : [];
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
  const before = plan.previous.kind === 'ok' ? plan.previous.manifest.config.entries : [];
  const keeps = canonicalJson(before) === canonicalJson(plan.desired);
  return {
    schema: 'aether.HostPlanReport/v1',
    host: target.adapter.id,
    action: plan.action,
    target: plan.layout.configPath,
    manifest_path: plan.layout.manifestPath,
    entries_added: plan.action === 'none' || keeps ? [] : plan.desired,
    entries_removed: plan.action === 'none' || keeps ? [] : before,
    warnings: plan.warnings,
  };
}

function acquireLock(layout: Layout): () => void {
  const path = join(layout.hostsDir, '.lock');
  mkdirSync(layout.hostsDir, { recursive: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      closeSync(openSync(path, 'wx', 0o600));
      return () => {
        try {
          unlinkSync(path);
        } catch {
          // Already gone.
        }
      };
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      try {
        if (Date.now() - statSync(path).mtimeMs <= LOCK_STALE_MS) break;
        // Only one contender can rename the stale lock away.
        const stale = `${path}.${process.pid}.stale`;
        renameSync(path, stale);
        unlinkSync(stale);
      } catch {
        // Lost the race for the lock; try once more.
      }
    }
  }
  throw operational(`Another host operation holds ${path}; try again.`);
}

/** Directories between `base` and the file that do not exist yet, outermost first. */
function missingDirs(base: string, path: string): readonly string[] {
  const missing: string[] = [];
  let cursor = dirname(path);
  while (!existsSync(cursor) && cursor !== dirname(cursor)) {
    const rel = relative(base, cursor);
    if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) break;
    missing.unshift(cursor);
    cursor = dirname(cursor);
  }
  return missing;
}

function removeEmptyDirs(dirs: readonly string[]): void {
  for (const dir of [...dirs].sort((a, b) => b.length - a.length)) {
    try {
      rmdirSync(dir);
    } catch {
      // Not empty or already gone: the user's files stay.
    }
  }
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
  readonly enforce: boolean;
  readonly warnings: readonly string[];
}

export async function installHost(target: HostTarget, deps: HostInstallDeps): Promise<InstallReport> {
  // Guards and validation before the lock creates anything.
  const guard = layoutFor(target, deps, target.enforce ?? false);
  readConfig(guard.configPath, target.adapter);
  target.adapter.installer.entries(guard.context); // throws on paths it cannot quote
  const release = acquireLock(guard);
  try {
    const plan = await computePlan(target, deps);
    const { layout, current, previous } = plan;
    const report = (action: InstallReport['action']): InstallReport => ({
      schema: 'aether.HostInstallReport/v1',
      host: target.adapter.id,
      action,
      target: layout.configPath,
      manifest_path: layout.manifestPath,
      install_scope: target.installScope,
      scope: plan.scope,
      host_version: plan.hostVersion,
      enforce: plan.enforce,
      warnings: plan.warnings,
    });
    if (plan.action === 'none') return report('none');

    const old = previous.kind === 'ok' ? previous.manifest : null;
    const nowIso = deps.now().toISOString();
    const next = Buffer.from(plan.nextText, 'utf8');
    const createdDirs = missingDirs(layout.base, layout.configPath);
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

    ensureAetherGitignore(layout.base);
    const mode = current ? statSync(layout.configPath).mode & 0o777 : null;
    // Manifest first: a crash in between leaves something `uninstall` can act on.
    deps.writeFile(layout.manifestPath, Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8'));
    try {
      const now = existsSync(layout.configPath) ? readFileSync(layout.configPath) : null;
      const same = current === null ? now === null : now !== null && now.equals(current.bytes);
      if (!same) throw operational(`${layout.configPath} changed during install; nothing was written to it.`);
      deps.writeFile(layout.configPath, next);
    } catch (err: unknown) {
      if (previous.kind === 'ok') deps.writeFile(layout.manifestPath, previous.bytes);
      else unlinkSync(layout.manifestPath);
      removeEmptyDirs(createdDirs);
      throw err;
    }
    if (mode !== null) deps.preserveMode(layout.configPath, mode);
    return report(current ? 'modified' : 'created');
  } finally {
    release();
  }
}

export interface UninstallReport {
  readonly schema: 'aether.HostUninstallReport/v1';
  readonly host: HostId;
  readonly action: 'restored' | 'edited' | 'deleted' | 'manifest_only' | 'not_installed';
  readonly target: string;
  readonly warnings: readonly string[];
}

export function uninstallHost(target: HostTarget, deps: HostInstallDeps): UninstallReport {
  const { adapter } = target;
  const layout = layoutFor(target, deps, false);
  const report = (
    action: UninstallReport['action'],
    warnings: readonly string[] = [],
  ): UninstallReport => ({
    schema: 'aether.HostUninstallReport/v1',
    host: adapter.id,
    action,
    target: layout.configPath,
    warnings,
  });

  if (!existsSync(layout.manifestPath)) {
    const current = readConfig(layout.configPath, adapter);
    if (current && markerIn(current.text, adapter.id)) {
      throw operational(
        `No manifest for ${adapter.id}, but ${layout.configPath} holds hooks that look like Aether's; nothing changed.`,
      );
    }
    return report('not_installed');
  }

  const release = acquireLock(layout);
  try {
    const state = readManifest(layout, adapter, deps);
    if (state.kind !== 'ok') {
      throw operational(
        `Host manifest is ${state.kind === 'corrupt' ? `corrupt (${state.reason})` : 'gone'}; nothing changed.`,
      );
    }
    const { config } = state.manifest;
    const current = readConfig(layout.configPath, adapter);
    const done = (result: UninstallReport): UninstallReport => {
      unlinkSync(layout.manifestPath);
      return result;
    };
    if (current === null) return done(report('manifest_only', ['config_missing']));

    const mode = statSync(layout.configPath).mode & 0o777;
    const rewrite = (bytes: Buffer): void => {
      deps.writeFile(layout.configPath, bytes);
      deps.preserveMode(layout.configPath, mode);
    };

    if (config.exact_restore && sha256(current.bytes) === config.installed_sha256) {
      if (!config.existed_before) {
        unlinkSync(layout.configPath);
        removeEmptyDirs(config.created_dirs);
        return done(report('deleted'));
      }
      const previous = Buffer.from(config.previous_content_base64 ?? '', 'base64');
      if (sha256(previous) !== config.previous_sha256) {
        throw operational('Host manifest is corrupt (previous content does not match its digest); nothing changed.');
      }
      rewrite(previous);
      return done(report('restored'));
    }

    let text = current.text;
    for (const entry of [...config.entries, ...(config.superseded_entries ?? [])]) {
      text = removeEntry(text, entry).text;
    }
    text = pruneContainers(text, config.created_containers);
    const warnings = markerIn(text, adapter.id) ? ['modified_entry_kept'] : [];
    const untouched =
      !config.existed_before &&
      canonicalJson(parseJsonDocument(text).value) === canonicalJson(adapter.installer.skeleton);
    if (untouched) {
      unlinkSync(layout.configPath);
      removeEmptyDirs(config.created_dirs);
      return done(report('deleted', warnings));
    }
    if (text !== current.text) rewrite(Buffer.from(text, 'utf8'));
    return done(report('edited', warnings));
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
  readonly consistency: 'ok' | 'entries_missing' | 'entries_modified' | 'manifest_corrupt' | 'not_installed';
  readonly enforce: boolean;
  readonly enforce_active: boolean;
  readonly scope: ScopeRef | null;
  readonly capabilities: readonly EventCapability[];
  readonly trust: TrustStatus;
  readonly experimental: { readonly cause: string } | null;
  readonly warnings: readonly string[];
}

/** Reports the project install; falls back to the user one. */
export async function hostStatus(
  adapter: HostAdapter,
  root: string,
  deps: HostInstallDeps,
): Promise<HostStatus> {
  const detected = await detectHost(
    adapter.id,
    adapter.installer.binaryNames,
    (out) => adapter.installer.parseVersion(out),
    deps,
  );
  const project = layoutFor({ adapter, installScope: 'project', root }, deps, false);
  const user = layoutFor({ adapter, installScope: 'user', root }, deps, false);
  const layout = !existsSync(project.manifestPath) && existsSync(user.manifestPath) ? user : project;
  const state = readManifest(layout, adapter, deps);
  const manifest = state.kind === 'ok' ? state.manifest : null;
  const warnings = [...adapter.installer.warnings(layout.context)];

  let consistency: HostStatus['consistency'] = 'not_installed';
  let marker = false;
  let current: ConfigFile | null = null;
  try {
    current = readConfig(layout.configPath, adapter);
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
    if (!existsSync(manifest.command.node_path) || !existsSync(manifest.command.bin_path)) {
      warnings.push('broken_command');
    }
  } else if (marker) {
    warnings.push('orphan_entries');
  }

  const version = detected.version;
  const verified = version !== null && adapter.installer.provenVersions.includes(version);
  if (manifest && version !== null && version !== manifest.host_version) {
    warnings.push(`host_version_changed: installed with ${manifest.host_version}`);
  }
  // The hook can no longer vouch for the recorded version once the executable changed.
  const binaryKept = manifest !== null && isSameBinary(manifest.host_binary);
  if (manifest && !binaryKept) warnings.push('host_binary_changed: run `aether host install` again');
  const enforce = manifest?.enforce ?? false;
  // Active only when the installed entries are the enforcing ones.
  const enforcing = manifest
    ? canonicalJson(manifest.config.entries) ===
      canonicalJson(adapter.installer.entries({ ...layout.context, enforce: true, nodePath: manifest.command.node_path, binPath: manifest.command.bin_path }))
    : false;
  const trust = await adapter.installer.trustStatus(layout.context, deps.run);
  return {
    host: adapter.id,
    detected: detected.present,
    version,
    verified,
    installed: manifest !== null,
    install_scope: manifest ? manifest.install_scope : null,
    consistency,
    enforce,
    enforce_active: enforce && enforcing && verified && binaryKept && consistency === 'ok',
    scope: manifest?.scope ?? null,
    capabilities: effectiveCapabilities(adapter.capabilities, verified),
    trust,
    experimental: adapter.experimental,
    warnings,
  };
}
