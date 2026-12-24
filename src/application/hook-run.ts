/**
 * One delivery of a host hook: normalize, dedup, apply the event policy, render.
 * Nothing about a particular host lives here; adapters supply the data.
 */
import { createHash, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { DomainDecisionError, ProcessError, redactMessage } from '../contracts/exit-codes.js';
import { assertNoSymlinkAncestors, isUncPath } from '../contracts/path-safety.js';
import { safeErrorMessage } from '../contracts/safe-error.js';
import type { ContractValidator } from '../contracts/validator.js';
import type { TaskAuthorizationPayload } from '../domain/authorization.js';
import {
  DEDUP_RETENTION_MS,
  DEDUP_STALE_MS,
  LEASE_TTL_MS,
  LEASE_WAIT_MS,
  computeDelta,
  decideToolCall,
  dedupKey,
  renderProjection,
  selectAuthorization,
  type Delta,
} from '../domain/hook-policy.js';
import { isScopeEqual, type ScopeRef } from '../domain/layers.js';
import { canonicalJson, compareCodeUnits } from '../domain/prefix-stability.js';
import type { ModelProfile } from '../domain/token-budget.js';
import type { ContextProvider } from '../ports/context-provider.js';
import type { HookStatePort } from '../ports/hook-state.js';
import {
  NEUTRAL_OUTPUT,
  type HookIo,
  type HookResponse,
  type HostBinaryIdentity,
  type HostInstallFacts,
  type HostAdapter,
  type HostId,
  type NativeInvocation,
  type NormalizedHookEvent,
} from '../ports/host-bridge.js';
import {
  AUTHORIZATION_SCHEMA,
  readAuthorizations,
  type AuthorizationRead,
  type ProviderFile,
  type ProviderFilesResult,
} from './authorization-source.js';
import type { PostToolRuntime } from './hook-post-tool.js';

export type { ProviderFile };

export const HOOK_MODEL_PROFILE: ModelProfile = {
  id: 'aether-hook-default',
  input_limit: 200000,
  output_reserve: 8192,
  lacuna_ratio: 0.3,
};

const NATIVE_SESSION_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
/** Context files admission understands; one that fails its schema is skipped like a broken one. */
const CONTEXT_SCHEMAS = new Set(['themis.TaskHandoff/v3', 'metis.Contribution/v1', 'logos.OntologyProjection/v1']);
const LEASE_POLL_MS = 25;

/** Everything that touches disk or SQLite, built only for events that persist something. */
export interface HookRuntime extends PostToolRuntime {
  readonly state: HookStatePort;
  readonly createProviders: (
    files: readonly ProviderFile[],
    validator: ContractValidator,
  ) => readonly ContextProvider[];
  readonly close: () => void;
}

export interface HookRunDeps {
  readonly now: () => number;
  readonly sleep: (ms: number) => Promise<void>;
  readonly validator: () => Promise<ContractValidator>;
  readonly loadProviderFiles: (dir: string) => Promise<ProviderFilesResult>;
  readonly openRuntime: (dbPath: string, blobDir: string) => Promise<HookRuntime>;
}

export interface HookRunInput {
  readonly host: HostId;
  readonly adapter: HostAdapter;
  readonly invocation: NativeInvocation;
  readonly io: HookIo;
  readonly rootFlag: string | null;
  readonly enforce: boolean;
  readonly nodePath: string;
  readonly binPath: string;
  readonly deps: HookRunDeps;
  /** Receives, once a delivery is claimed, how to give it back if the process must answer early. */
  readonly onClaimed?: (abandon: () => void) => void;
}

export interface HookLogRecord {
  readonly ts: string;
  readonly host: HostId;
  readonly host_version: string | null;
  readonly native_event: string | null;
  readonly event: string | null;
  readonly effect: string;
  readonly reason: string;
  readonly latency_ms: number;
  readonly dedup_key: string | null;
  readonly artifact_uri: string | null;
  readonly original_complete: boolean | null;
  readonly original_tokens: number | null;
  readonly delivered_tokens: number | null;
  readonly authorization_id: string | null;
  readonly cache_read: 'UNKNOWN';
  readonly cache_write: 'UNKNOWN';
}

export interface HookRunResult {
  /** Exact stdout text. */
  readonly output: string;
  /** Project the records belong to; null when none could be resolved. */
  readonly root: string | null;
  /** Records state the delivery as done. Call synchronously right before writing the output. */
  readonly commit: () => void;
  readonly records: readonly HookLogRecord[];
}

interface Outcome {
  readonly response: HookResponse;
  readonly effect: string;
  readonly reason: string;
  readonly artifactUri?: string | undefined;
  readonly originalComplete?: boolean | undefined;
  readonly originalTokens?: number | undefined;
  readonly deliveredTokens?: number | undefined;
  readonly authorizationId?: string | null | undefined;
  /** State that only becomes true once the response is actually sent. */
  readonly onSent?: (() => void) | undefined;
  /** Used instead of `onSent` when the host cannot express the response. */
  readonly onUnsupported?: (() => void) | undefined;
}

const NONE: HookResponse = { kind: 'none' };

function nothing(reason: string, effect = 'observe'): Outcome {
  return { response: NONE, effect, reason };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** The process cwd never takes part: the root is `--root` or the payload directory. */
export function resolveHookRoot(rootFlag: string | null, payloadRoot: string | null): string | null {
  const raw = rootFlag ?? payloadRoot;
  if (raw === null || !isAbsolute(raw) || isUncPath(raw) || raw.includes('\0')) return null;
  const root = resolve(raw);
  const aetherDir = join(root, '.aether');
  if (!isDirectory(aetherDir)) return null;
  assertNoSymlinkAncestors(aetherDir, 'hook root');
  return root;
}

export const AETHER_GITIGNORE_LINES = ['/.gitignore', '/hosts/', '/aether.db*', '/blobs/', '/telemetry/'] as const;

/**
 * Keeps local Aether state out of Git. Creates `<base>/.aether/.gitignore`, or appends only the
 * missing lines, leaving the user's bytes and line endings as they are.
 */
export function ensureAetherGitignore(base: string): void {
  const dir = join(base, '.aether');
  const path = join(dir, '.gitignore');
  assertNoSymlinkAncestors(path, '.aether/.gitignore');
  mkdirSync(dir, { recursive: true });
  const current = existsSync(path) ? readFileSync(path, 'utf8') : null;
  const present = new Set((current ?? '').split('\n').map((line) => line.replace(/^\uFEFF/, '').trimEnd()));
  const missing = AETHER_GITIGNORE_LINES.filter((line) => !present.has(line));
  if (missing.length === 0) return;
  const eol = current?.includes('\r\n') ? '\r\n' : '\n';
  const block = missing.map((line) => `${line}${eol}`).join('');
  if (current === null) writeFileSync(path, block);
  else appendFileSync(path, current === '' || current.endsWith('\n') ? block : `${eol}${block}`);
}

/** One stat of the executable; null when it cannot be read. */
export function binaryIdentity(path: string): HostBinaryIdentity | null {
  try {
    const stat = statSync(path);
    return stat.isFile() ? { path, size: stat.size, mtime_ms: Math.trunc(stat.mtimeMs) } : null;
  } catch {
    return null;
  }
}

export function isSameBinary(recorded: HostBinaryIdentity | null): boolean {
  if (recorded === null || isUncPath(recorded.path)) return false;
  const now = binaryIdentity(recorded.path);
  return now !== null && now.size === recorded.size && now.mtime_ms === recorded.mtime_ms;
}

function readBinary(value: unknown): HostBinaryIdentity | null {
  const { path, size, mtime_ms } = (value ?? {}) as Record<string, unknown>;
  return typeof path === 'string' && typeof size === 'number' && typeof mtime_ms === 'number'
    ? { path, size, mtime_ms }
    : null;
}

/** Light read (no Ajv) of the facts the install wrote down. */
export function readInstallFacts(base: string, host: HostId): HostInstallFacts | null {
  const path = join(base, '.aether', 'hosts', `${host}.json`);
  if (!existsSync(path)) return null;
  assertNoSymlinkAncestors(path, 'host manifest');
  if (statSync(path).size > MAX_MANIFEST_BYTES) return null;
  let doc: Record<string, unknown>;
  try {
    doc = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
  } catch (err: unknown) {
    throw new Error(`.aether/hosts/${host}.json: ${safeErrorMessage(err)}`);
  }
  const scope = doc['scope'] as Record<string, unknown> | undefined;
  const { workspace_id, project_id, role } = scope ?? {};
  if (
    doc['schema'] !== 'aether.HostIntegrationManifest/v1' ||
    doc['host'] !== host ||
    typeof doc['host_version'] !== 'string' ||
    typeof workspace_id !== 'string' ||
    typeof project_id !== 'string' ||
    typeof role !== 'string'
  ) {
    return null;
  }
  return {
    scope: { workspace_id, project_id, role },
    hostVersion: doc['host_version'],
    hostBinary: readBinary(doc['host_binary']),
  };
}

interface Context {
  readonly input: HookRunInput;
  readonly event: NormalizedHookEvent;
  readonly root: string;
  readonly facts: HostInstallFacts;
  readonly hostVersion: string;
  readonly versionProven: boolean;
  readonly sessionId: string;
  readonly key: string;
  readonly nowIso: string;
  readonly providersDir: string;
  readonly extra: Array<{ effect: string; reason: string }>;
}

/** Telemetry names each ignored provider file once per delivery. */
function noteSkipped(ctx: Context, files: readonly string[]): void {
  for (const file of files) {
    const reason = redactMessage(`unreadable_file: ${file}`);
    if (!ctx.extra.some((e) => e.reason === reason)) ctx.extra.push({ effect: 'provider_skipped', reason });
  }
}

async function authorizationsOf(ctx: Context): Promise<AuthorizationRead> {
  const read = await readAuthorizations({
    providersDir: ctx.providersDir,
    loadProviderFiles: ctx.input.deps.loadProviderFiles,
    validator: ctx.input.deps.validator,
  });
  noteSkipped(ctx, read.unreadable);
  return read;
}

async function onPreTool(ctx: Context): Promise<Outcome> {
  let read: AuthorizationRead;
  try {
    read = await authorizationsOf(ctx);
  } catch {
    return nothing('authorization_unreadable');
  }
  const { authorizations, unreadable } = read;
  // Fail open only when no readable authorization is left to decide.
  if (authorizations.length === 0 && unreadable.length > 0) return nothing('authorization_unreadable');
  const decision = decideToolCall({
    authorizations,
    scope: ctx.facts.scope,
    nowIso: ctx.nowIso,
    enforce: ctx.input.enforce,
    versionProven: ctx.versionProven,
  });
  if (!decision.deny) {
    return { ...nothing(decision.reason), authorizationId: decision.authorizationId };
  }
  return {
    response: {
      kind: 'deny',
      reason: `Aether blocked this tool call: ${decision.reason} (authorization_id ${decision.authorizationId})`,
    },
    effect: 'deny',
    reason: decision.reason,
    authorizationId: decision.authorizationId,
  };
}

function providerUnavailable(err: unknown): Error {
  return new Error(`provider_unavailable: ${safeErrorMessage(err)}`);
}

interface SyncResult {
  readonly blocked: boolean;
  /** Some file was ignored: its items are absent from the admission, not gone. */
  readonly partial: boolean;
}

/** Admits only when the non-authorization provider files changed. */
async function syncProviders(ctx: Context, runtime: HookRuntime): Promise<SyncResult> {
  let loaded: ProviderFilesResult;
  try {
    loaded = await ctx.input.deps.loadProviderFiles(ctx.providersDir);
  } catch (err: unknown) {
    throw providerUnavailable(err);
  }
  const validator = await ctx.input.deps.validator();
  const invalid: string[] = [];
  const files = loaded.files.filter(({ file, payload }) => {
    const schema = payload['schema'];
    if (schema === AUTHORIZATION_SCHEMA) return false;
    if (typeof schema === 'string' && CONTEXT_SCHEMAS.has(schema) && !validator.validate(schema, payload).valid) {
      invalid.push(file);
      return false;
    }
    return true;
  });
  const skipped = [...loaded.unreadable, ...invalid];
  noteSkipped(ctx, skipped);
  const partial = skipped.length > 0;
  const material = [...files]
    .sort((a, b) => compareCodeUnits(a.file, b.file))
    .map((f) => [f.file, f.payload]);
  const digest = createHash('sha256').update(canonicalJson(material), 'utf8').digest('hex');
  if (runtime.state.getSession(ctx.sessionId).providersDigest === digest) return { blocked: false, partial };

  const [{ admitContext }, { SessionMutex }] = await Promise.all([
    import('./admit.js'),
    import('./session-mutex.js'),
  ]);
  const admit = (): Promise<unknown> =>
    admitContext({
      request: {
        schema: 'aether.ContextRequest/v1',
        request_id: `hook-${ctx.key}-${randomUUID().slice(0, 8)}`,
        session_id: ctx.sessionId,
        harness: { name: ctx.input.host, version: ctx.hostVersion, hook_event: ctx.event.nativeEvent },
        scope: ctx.facts.scope,
        model_profile: HOOK_MODEL_PROFILE,
        required_refs: [],
        expected_revision: runtime.store.getSession(ctx.sessionId)?.revision ?? 0,
      },
      validator,
      store: runtime.store,
      providers: runtime.createProviders(files, validator),
      tokenCounter: runtime.tokenCounter,
      mutex: new SessionMutex(),
      nowIso: ctx.nowIso,
    });
  try {
    await admit();
  } catch (err: unknown) {
    if (err instanceof ProcessError && err.code !== 'OPERATIONAL_FAILURE') throw providerUnavailable(err);
    if (!(err instanceof DomainDecisionError)) throw err;
    if (err.code === 'BLOCKED_REQUIRED_CONTEXT') return { blocked: true, partial };
    await admit(); // one retry after a CAS conflict
  }
  runtime.state.updateSession(ctx.sessionId, { providersDigest: digest });
  return { blocked: false, partial };
}

/** Restore runs before admission, so the checkpoint still matches the live revision. */
async function restoreLine(ctx: Context, runtime: HookRuntime): Promise<string | null> {
  const checkpointId =
    runtime.store.getLatestCheckpointForSession?.(ctx.sessionId)?.checkpoint_id ??
    runtime.state.latestCheckpointId(ctx.facts.scope);
  if (!checkpointId) return null;
  let authorization: TaskAuthorizationPayload | null;
  try {
    authorization = selectAuthorization((await authorizationsOf(ctx)).authorizations, ctx.facts.scope);
  } catch {
    authorization = null;
  }
  if (!authorization) {
    ctx.extra.push({ effect: 'restore_blocked', reason: 'no_authorization' });
    return null;
  }
  const [{ restoreSession }, { SessionMutex }, validator] = await Promise.all([
    import('./restore.js'),
    import('./session-mutex.js'),
    ctx.input.deps.validator(),
  ]);
  try {
    const result = await restoreSession({
      checkpointId,
      scope: ctx.facts.scope,
      authorization,
      nowIso: ctx.nowIso,
      validator,
      store: runtime.store,
      mutex: new SessionMutex(),
    });
    ctx.extra.push({ effect: 'restore', reason: 'restored' });
    return `checkpoint: ${result.checkpoint_id} restored (revision ${result.revision}, side_effects_replayed: ${result.side_effects_replayed})`;
  } catch (err: unknown) {
    const reason =
      err instanceof DomainDecisionError ? String(err.payload['reason'] ?? err.code) : 'restore_failed';
    ctx.extra.push({ effect: 'restore_blocked', reason });
    return null;
  }
}

/** session.start and pre.prompt inject; pre.model only observes. */
async function onInjectable(ctx: Context, runtime: HookRuntime): Promise<Outcome> {
  const { event, sessionId } = ctx;
  const state = runtime.state.getSession(sessionId);
  const markerChanged =
    event.compactionMarker !== null && event.compactionMarker !== state.compactionMarker;
  const reinject =
    state.reinjectPending ||
    markerChanged ||
    (event.event === 'session.start' && event.sessionSource === 'compact');
  if (event.event === 'pre.model') {
    // Observe only, on every host: what is pending waits for the next pre.prompt or session.start.
    const marker = event.compactionMarker;
    return {
      ...nothing(reinject || state.pendingNote !== null ? 'deferred_to_prompt' : 'nothing_pending'),
      ...(markerChanged
        ? {
            onSent: () => runtime.state.updateSession(sessionId, { reinjectPending: true, compactionMarker: marker }),
          }
        : {}),
    };
  }
  // A host that cannot take context here keeps everything pending for the next event.
  if (!event.canInject) return nothing('cannot_inject');

  const notes: string[] = [];
  if (event.event === 'session.start' || reinject) {
    const line = await restoreLine(ctx, runtime);
    if (line) notes.push(line);
  }

  let delta: Delta = { changed: [], removed: [] };
  let blocked = false;
  if (existsSync(ctx.providersDir)) {
    const sync = await syncProviders(ctx, runtime);
    blocked = sync.blocked;
    const session = runtime.store.getSession(sessionId);
    if (!blocked && session && isScopeEqual(session.scope, ctx.facts.scope)) {
      const items = runtime.store
        .getSessionItems(sessionId)
        .filter((i) => i.layer === 'L0' || i.layer === 'L1');
      delta = computeDelta(items, reinject ? new Map() : runtime.state.getInjected(sessionId));
      // A file that only became unreadable must not announce its item as removed.
      if (sync.partial) delta = { changed: delta.changed, removed: [] };
    }
  }
  if (state.pendingNote !== null) notes.push(...state.pendingNote.split('\n'));

  const projection = renderProjection({
    delta,
    notes,
    limit: ctx.input.adapter.translator.injectionLimit,
    countTokens: (text) => runtime.tokenCounter.count(text, HOOK_MODEL_PROFILE),
  });
  const onSent = (): void => {
    if (reinject) runtime.state.clearInjected(sessionId);
    if (projection) {
      runtime.state.setInjected(sessionId, projection.upserts, delta.removed);
      if (state.pendingNote !== null) runtime.state.consumeNote(sessionId, state.pendingNote);
    }
    runtime.state.updateSession(sessionId, {
      reinjectPending: false,
      ...(event.compactionMarker !== null ? { compactionMarker: event.compactionMarker } : {}),
    });
  };
  if (!projection) {
    return { ...nothing(blocked ? 'blocked_required_context' : 'nothing_new'), onSent };
  }
  return {
    response: { kind: 'inject', text: projection.text },
    effect: 'inject',
    reason: reinject ? 'reinjection' : 'delta',
    onSent,
  };
}

async function onCompaction(ctx: Context, runtime: HookRuntime): Promise<Outcome> {
  runtime.state.updateSession(ctx.sessionId, { reinjectPending: true });
  const session = runtime.store.getSession(ctx.sessionId);
  if (!session) return nothing('no_session');
  let read: AuthorizationRead;
  try {
    read = await authorizationsOf(ctx);
  } catch {
    return nothing('authorization_unreadable');
  }
  const authorization = selectAuthorization(read.authorizations, ctx.facts.scope);
  if (!authorization) return nothing(read.unreadable.length > 0 ? 'authorization_unreadable' : 'no_authorization');
  const [{ createCheckpoint }, { SessionMutex }, validator] = await Promise.all([
    import('./checkpoint.js'),
    import('./session-mutex.js'),
    ctx.input.deps.validator(),
  ]);
  const baseId = `cp-${ctx.key}`;
  try {
    await createCheckpoint({
      checkpointId: runtime.store.getCheckpoint?.(baseId) ? `${baseId}-${ctx.input.deps.now()}` : baseId,
      sessionId: ctx.sessionId,
      scope: ctx.facts.scope,
      expectedRevision: session.revision,
      authorization,
      nowIso: ctx.nowIso,
      validator,
      store: runtime.store,
      mutex: new SessionMutex(),
    });
  } catch (err: unknown) {
    if (!(err instanceof DomainDecisionError)) throw err;
    return {
      ...nothing(String(err.payload['reason'] ?? err.code)),
      authorizationId: authorization.authorization_id,
    };
  }
  return {
    response: NONE,
    effect: 'checkpoint',
    reason: 'created',
    authorizationId: authorization.authorization_id,
  };
}

async function onPostTool(ctx: Context, runtime: HookRuntime, dbPath: string, blobDir: string): Promise<Outcome> {
  const { runPostTool } = await import('./hook-post-tool.js');
  const outcome = await runPostTool({
    tool: ctx.event.tool,
    root: ctx.root,
    scope: ctx.facts.scope,
    sessionId: ctx.sessionId,
    nodePath: ctx.input.nodePath,
    binPath: ctx.input.binPath,
    dbPath,
    blobDir,
    modelProfile: HOOK_MODEL_PROFILE,
    nowMs: ctx.input.deps.now(),
    versionProven: ctx.versionProven,
    runtime: () => Promise.resolve(runtime),
  });
  const note = outcome.note;
  const keep = (text: string) => (): void => runtime.state.appendNote(ctx.sessionId, text);
  return {
    ...outcome,
    ...(note !== undefined ? { onSent: keep(note) } : {}),
    // A pointer the host cannot show now waits for the next injectable event.
    ...(outcome.response.kind === 'inject' ? { onUnsupported: keep(outcome.response.text) } : {}),
  };
}

async function acquireLease(ctx: Context, runtime: HookRuntime, owner: string): Promise<boolean> {
  const { deps } = ctx.input;
  const giveUp = deps.now() + LEASE_WAIT_MS;
  for (;;) {
    if (runtime.state.acquireLease(ctx.sessionId, owner, LEASE_TTL_MS, deps.now())) return true;
    if (deps.now() >= giveUp) return false;
    await deps.sleep(LEASE_POLL_MS);
  }
}

export async function runHook(input: HookRunInput): Promise<HookRunResult> {
  const startMs = input.deps.now();
  const { host, adapter, invocation, io, deps } = input;
  const neutral = NEUTRAL_OUTPUT[host];
  const nowIso = new Date(startMs).toISOString();
  const extra: Context['extra'] = [];
  let event: NormalizedHookEvent | null = null;
  let hostVersion: string | null = null;
  let root: string | null = null;
  let key: string | null = null;

  const record = (outcome: Omit<Outcome, 'response' | 'onSent'>): HookLogRecord => ({
    ts: nowIso,
    host,
    host_version: hostVersion,
    native_event: event?.nativeEvent ?? null,
    event: event?.event ?? null,
    effect: outcome.effect,
    reason: outcome.reason,
    latency_ms: Math.max(0, deps.now() - startMs),
    dedup_key: key,
    artifact_uri: outcome.artifactUri ?? null,
    original_complete: outcome.originalComplete ?? null,
    original_tokens: outcome.originalTokens ?? null,
    delivered_tokens: outcome.deliveredTokens ?? null,
    authorization_id: outcome.authorizationId ?? null,
    cache_read: 'UNKNOWN',
    cache_write: 'UNKNOWN',
  });
  const silent = (effect: string, reason: string): HookRunResult => ({
    output: neutral,
    root,
    commit: () => {},
    records: [record({ effect, reason })],
  });

  let runtime: HookRuntime | null = null;
  const owner = randomUUID();
  let leased = false;
  let claimed = false;
  const resolveRoot = (payloadRoot: string | null): string | null => {
    const found = resolveHookRoot(input.rootFlag, payloadRoot);
    // Before any database, blob or telemetry write: a user-scope install never ran in this project.
    if (found !== null) ensureAetherGitignore(found);
    return found;
  };
  const abandon = (): void => {
    if (!runtime) return;
    try {
      if (claimed && key) runtime.state.release(key);
      if (leased && event) runtime.state.releaseLease(`${host}:${event.nativeSessionId}`, owner);
    } finally {
      runtime.close();
      runtime = null;
    }
  };

  try {
    // Logging needs a root even for events the adapter rejects.
    root = resolveRoot(null);
    const normalized = adapter.translator.normalize(invocation, io);
    if (!normalized.ok) return silent('neutral', normalized.reason);
    event = normalized.event;
    root = resolveRoot(event.payloadRoot);
    if (root === null) return silent('neutral', 'no_root');
    const facts = readInstallFacts(input.rootFlag !== null ? root : io.homeDir, host);
    if (!facts) return silent('neutral', 'not_installed');
    hostVersion =
      adapter.translator.runtimeVersion?.(io) ??
      (isSameBinary(facts.hostBinary) ? facts.hostVersion : 'UNKNOWN');
    if (!NATIVE_SESSION_ID_RE.test(event.nativeSessionId)) return silent('neutral', 'invalid_session_id');

    const sessionId = `${host}:${event.nativeSessionId}`;
    key = dedupKey(host, sessionId, event.event, event.discriminator);
    const timestamp =
      event.timestamp !== null && !Number.isNaN(Date.parse(event.timestamp))
        ? new Date(event.timestamp).toISOString()
        : nowIso;
    const validator = await deps.validator();
    const envelope = validator.validate('aether.HookEnvelope/v1', {
      schema: 'aether.HookEnvelope/v1',
      event_id: `he-${key}`,
      session_id: sessionId,
      harness_id: host,
      event: event.event,
      scope: facts.scope,
      timestamp,
      payload: {
        native_event: event.nativeEvent,
        tool_name: event.tool?.name ?? null,
        tool_call_id: event.tool?.callId ?? null,
        session_source: event.sessionSource,
      },
    });
    if (!envelope.valid) return silent('error', 'invalid_envelope');

    const ctx: Context = {
      input,
      event,
      root,
      facts,
      hostVersion,
      versionProven: adapter.installer.provenVersions.includes(hostVersion),
      sessionId,
      key,
      nowIso,
      providersDir: join(root, '.aether', 'providers'),
      extra,
    };

    let outcome: Outcome;
    if (event.event === 'pre.tool') {
      outcome = await onPreTool(ctx);
    } else {
      const dbPath = join(root, '.aether', 'aether.db');
      const blobDir = join(root, '.aether', 'blobs');
      assertNoSymlinkAncestors(dbPath, 'hook database');
      assertNoSymlinkAncestors(join(blobDir, 'objects'), 'hook blob store');
      runtime = await deps.openRuntime(dbPath, blobDir);
      if (runtime.state.claim(key, sessionId, deps.now(), event.dedupWindowMs, DEDUP_STALE_MS) === 'duplicate') {
        runtime.close();
        runtime = null;
        return silent('duplicate', 'already_handled');
      }
      claimed = true;
      input.onClaimed?.(() => {
        abandon();
      });
      if (event.event === 'session.start') runtime.state.prune(deps.now() - DEDUP_RETENTION_MS);
      if (event.event !== 'post.tool') {
        leased = await acquireLease(ctx, runtime, owner);
        if (!leased) {
          abandon();
          return silent('neutral', 'session_busy');
        }
      }
      if (event.event === 'post.tool') outcome = await onPostTool(ctx, runtime, dbPath, blobDir);
      else if (event.event === 'compaction') outcome = await onCompaction(ctx, runtime);
      else outcome = await onInjectable(ctx, runtime);
    }

    const rendered =
      outcome.response.kind === 'none' ? neutral : adapter.translator.render(outcome.response, invocation, event);
    const unsupported = outcome.response.kind !== 'none' && rendered === neutral;
    const deferred = unsupported && outcome.onUnsupported !== undefined;
    const final = unsupported
      ? { ...outcome, effect: deferred ? 'deferred' : 'observe', reason: 'render_unsupported' }
      : outcome;
    const open = runtime;
    const commit = (): void => {
      if (!open) return;
      runtime = null; // past this point the delivery can no longer be given back
      try {
        if (!unsupported) final.onSent?.();
        else final.onUnsupported?.();
        open.state.complete(key!);
        if (leased) open.state.releaseLease(sessionId, owner);
      } finally {
        open.close();
      }
    };
    return {
      output: rendered,
      root,
      commit,
      records: [...extra.map((e) => record(e)), record(final)],
    };
  } catch (err: unknown) {
    try {
      abandon();
    } catch {
      // A locked database must not turn a neutral answer into a failure.
    }
    return silent('error', redactMessage(safeErrorMessage(err)));
  }
}
