/** Port between the host adapters and the hook / install use cases. Types and constants only. */
import type { ScopeRef } from '../domain/layers.js';

export const HOST_IDS = ['claude', 'codex', 'copilot', 'antigravity'] as const;
export type HostId = (typeof HOST_IDS)[number];

/** What `hook run` writes when it has no decision. Needed before any adapter is loaded. */
export const NEUTRAL_OUTPUT: Readonly<Record<HostId, string>> = {
  claude: '',
  codex: '',
  copilot: '',
  antigravity: '{}',
};

export type LogicalEvent =
  | 'session.start'
  | 'pre.prompt'
  | 'pre.tool'
  | 'post.tool'
  | 'pre.model'
  | 'compaction';

export type InstallScope = 'project' | 'user';
export type CapabilityClass = 'OBS' | 'INJ' | 'TRF' | 'N/D';
export type ProofType = 'model' | 'host-stub' | 'host-no-model' | 'doc' | 'none';

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export interface HookIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly homeDir: string;
  readonly tmpDir: string;
}

export interface NativeInvocation {
  /** Parsed stdin object. Untrusted. */
  readonly payload: Readonly<Record<string, unknown>>;
  /** Value of `--event`, for hosts whose payload has no event name. */
  readonly nativeEventArg: string | null;
}

/** A file the host says holds the full output. Untrusted until the core validates it. */
export interface ExternalOutput {
  readonly path: string;
  readonly allowedRoot: string;
  readonly expectedBytes: { readonly min: number; readonly max: number } | null;
  readonly expectedHead: string | null;
  readonly maxAgeMs: number | null;
}

export interface ToolOutput {
  readonly inlineText: string;
  readonly external: ExternalOutput | null;
  readonly inlineComplete: boolean;
  /**
   * replace = TRF, inject = pointer now, defer = pointer on the next injectable event, observe =
   * leave it (a window the model asked for, e.g. a partial read: replacing it would hide it).
   */
  readonly delivery: 'replace' | 'inject' | 'defer' | 'observe';
  readonly command: string | null;
  readonly exitCode: number | null;
}

export interface ToolCall {
  readonly name: string;
  readonly callId: string | null;
  /** Present only for post.tool with a textual result. */
  readonly output: ToolOutput | null;
}

export interface NormalizedHookEvent {
  readonly event: LogicalEvent;
  readonly nativeEvent: string;
  readonly nativeSessionId: string;
  /** Distinguishes this delivery from other legitimate ones of the same session and event. */
  readonly discriminator: string;
  /** null = permanent dedup; number = only suppress repeats inside this window. */
  readonly dedupWindowMs: number | null;
  readonly timestamp: string | null;
  /** Project directory as reported by the payload. Used only by user-scope installs. */
  readonly payloadRoot: string | null;
  readonly sessionSource: 'startup' | 'resume' | 'compact' | null;
  readonly canInject: boolean;
  /** Changes when the host compacted without an event (Antigravity). */
  readonly compactionMarker: string | null;
  readonly tool: ToolCall | null;
}

export type NormalizeResult =
  | { readonly ok: true; readonly event: NormalizedHookEvent }
  | { readonly ok: false; readonly reason: string };

export type HookResponse =
  | { readonly kind: 'none' }
  | { readonly kind: 'inject'; readonly text: string }
  | { readonly kind: 'deny'; readonly reason: string }
  | { readonly kind: 'replace_output'; readonly text: string };

export interface InjectionLimit {
  readonly maxBytes?: number;
  readonly maxChars?: number;
  readonly maxTokens?: number;
}

export interface HostTranslator {
  readonly injectionLimit: InjectionLimit;
  /**
   * Must not throw on hostile input. `{ok:false}` makes the hook answer neutral; this is also where
   * an adapter rejects a foreign host environment.
   */
  normalize(input: NativeInvocation, io: HookIo): NormalizeResult;
  /** Returns the exact stdout text. An unsupported response returns NEUTRAL_OUTPUT[host]. */
  render(response: HookResponse, input: NativeInvocation, event: NormalizedHookEvent): string;
  /**
   * Version of the host running this hook, read from its environment. Null = not visible: the core
   * then trusts the manifest only while the installed host binary is unchanged, else 'UNKNOWN'.
   */
  runtimeVersion?(io: HookIo): string | null;
}

export type ConfigEntry =
  | { readonly kind: 'array_item'; readonly path: readonly string[]; readonly value: JsonValue }
  | {
      readonly kind: 'object_member';
      readonly path: readonly string[];
      readonly key: string;
      readonly value: JsonValue;
    };

export interface InstallContext {
  readonly scope: InstallScope;
  /** Absolute, validated project root; null for user scope. */
  readonly root: string | null;
  readonly homeDir: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly nodePath: string;
  readonly binPath: string;
  readonly enforce: boolean;
}

export interface ProcessResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly timedOut: boolean;
}

export interface ProcessOptions {
  readonly cwd?: string;
  readonly input?: string;
  readonly timeoutMs: number;
  /**
   * For request/response servers: stdin stays open and the child is killed as soon as this returns
   * true for the accumulated stdout.
   */
  readonly until?: (stdout: string) => boolean;
}

/** `command` is a binary name (resolved on PATH) or an absolute path. Never rejects. */
export type ProcessRunner = (
  command: string,
  args: readonly string[],
  options: ProcessOptions,
) => Promise<ProcessResult>;

export interface TrustStatus {
  readonly state: 'trusted' | 'pending' | 'UNKNOWN';
  readonly detail: string;
}

export interface HostInstaller {
  readonly binaryNames: readonly string[];
  readonly provenVersions: readonly string[];
  /** Document written when the config file does not exist. */
  readonly skeleton: JsonValue;
  parseVersion(stdout: string): string | null;
  /** Pure: computes the path, no I/O. */
  configPath(context: InstallContext): string;
  /** Returns the problems that make the file unsafe to edit; empty = ok. */
  validateConfig(document: JsonValue): readonly string[];
  /** Pure. Throws if root/nodePath/binPath cannot be quoted safely for this host. */
  entries(context: InstallContext): readonly ConfigEntry[];
  warnings(context: InstallContext): readonly string[];
  trustStatus(context: InstallContext, run: ProcessRunner): Promise<TrustStatus>;
}

export interface EventCapability {
  readonly event: LogicalEvent;
  readonly nativeEvents: readonly string[];
  readonly capability: CapabilityClass;
  readonly blocks: boolean;
  readonly proof: ProofType;
  readonly note: string | null;
}

export interface HostAdapter {
  readonly id: HostId;
  readonly translator: HostTranslator;
  readonly installer: HostInstaller;
  readonly capabilities: readonly EventCapability[];
  /** Set only when the native E2E was blocked by an external cause (REQ-544). */
  readonly experimental: { readonly cause: string } | null;
}

/** Shape of `src/adapters/hosts/<id>/index.js`. */
export interface HostAdapterModule {
  readonly hostAdapter: HostAdapter;
}

/** The host executable as resolved on PATH at install time; a later mismatch means "maybe updated". */
export interface HostBinaryIdentity {
  readonly path: string;
  readonly size: number;
  readonly mtime_ms: number;
}

/** Install-time facts the hook reads from `.aether/hosts/<host>.json`. */
export interface HostInstallFacts {
  readonly scope: ScopeRef;
  readonly hostVersion: string;
  readonly hostBinary: HostBinaryIdentity | null;
}
