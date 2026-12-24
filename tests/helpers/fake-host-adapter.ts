/**
 * Host adapter double for the core tests. Type imports only, so integration tests can transpile it
 * into `dist/adapters/hosts/<id>/index.js` of a throwaway copy of the package.
 */
import type {
  HostAdapter,
  HostId,
  HostInstaller,
  HostTranslator,
  InjectionLimit,
  InstallContext,
  LogicalEvent,
  NormalizedHookEvent,
  ToolCall,
} from '../../src/ports/host-bridge.js';

export const FAKE_VERSION = '1.2.3';

export interface FakeAdapterOptions {
  readonly limit?: InjectionLimit;
  readonly enforceInArgs?: boolean;
  readonly runtimeVersion?: string;
}

/** The fake payload is already almost the normalized event. */
export interface FakePayload {
  readonly event: LogicalEvent;
  readonly session?: string;
  readonly id?: string;
  readonly window?: number;
  readonly source?: 'startup' | 'resume' | 'compact';
  readonly canInject?: boolean;
  readonly root?: string;
  readonly marker?: string;
  readonly tool?: ToolCall;
}

export function createFakeAdapter(id: HostId, options: FakeAdapterOptions = {}): HostAdapter {
  const translator: HostTranslator = {
    injectionLimit: options.limit ?? { maxChars: 10000 },
    normalize(input, io) {
      const p = input.payload as Record<string, unknown>;
      if (io.env['FAKE_FOREIGN_HOST'] === '1') return { ok: false, reason: 'foreign_host_env' };
      if (typeof p['event'] !== 'string' || p['event'] === 'stop') return { ok: false, reason: 'unsupported_event' };
      const event: NormalizedHookEvent = {
        event: p['event'] as LogicalEvent,
        nativeEvent: input.nativeEventArg ?? `Native.${p['event']}`,
        nativeSessionId: typeof p['session'] === 'string' ? p['session'] : 'sess-1',
        discriminator: typeof p['id'] === 'string' ? p['id'] : 'one',
        dedupWindowMs: typeof p['window'] === 'number' ? p['window'] : null,
        timestamp: null,
        payloadRoot: typeof p['root'] === 'string' ? p['root'] : null,
        sessionSource: (p['source'] as NormalizedHookEvent['sessionSource']) ?? null,
        canInject: p['canInject'] !== false,
        compactionMarker: typeof p['marker'] === 'string' ? p['marker'] : null,
        tool: (p['tool'] as ToolCall | undefined) ?? null,
      };
      return { ok: true, event };
    },
    render(response) {
      return JSON.stringify(response);
    },
    ...(options.runtimeVersion !== undefined ? { runtimeVersion: () => options.runtimeVersion ?? null } : {}),
  };

  const command = (context: InstallContext, native: string): string =>
    `"${context.nodePath}" "${context.binPath}" hook run --host ${id}` +
    (context.root !== null ? ` --root "${context.root}"` : '') +
    ` --event ${native}` +
    (context.enforce && options.enforceInArgs !== false ? ' --enforce' : '');

  const installer: HostInstaller = {
    binaryNames: [`fake-${id}`],
    provenVersions: [FAKE_VERSION],
    skeleton: { hooks: {} },
    parseVersion: (stdout) => /\d+\.\d+\.\d+/.exec(stdout)?.[0] ?? null,
    configPath: (context) => {
      const base = context.root ?? context.env['FAKE_HOME'] ?? context.homeDir;
      const separator = base.includes('\\') ? '\\' : '/';
      return `${base}${separator}.fake-${id}${separator}hooks.json`;
    },
    validateConfig: (document) => {
      const hooks = (document as Record<string, unknown>)['hooks'];
      if (hooks === undefined) return [];
      if (hooks === null || typeof hooks !== 'object' || Array.isArray(hooks)) return ['hooks must be an object'];
      return Object.values(hooks).every(Array.isArray) ? [] : ['every hooks.<event> must be an array'];
    },
    entries: (context) => {
      if (context.binPath.includes('%')) throw new Error('unsafe path');
      return ['SessionStart', 'PreToolUse'].map((native) => ({
        kind: 'array_item' as const,
        path: ['hooks', native],
        value: { hooks: [{ type: 'command', command: command(context, native), timeout: 10 }] },
      }));
    },
    warnings: () => [],
    trustStatus: async () => ({ state: 'UNKNOWN', detail: 'check the host manually' }),
  };

  return {
    id,
    translator,
    installer,
    capabilities: [
      { event: 'session.start', nativeEvents: ['SessionStart'], capability: 'INJ', blocks: false, proof: 'model', note: null },
      { event: 'pre.tool', nativeEvents: ['PreToolUse'], capability: 'OBS', blocks: true, proof: 'model', note: null },
      { event: 'post.tool', nativeEvents: ['PostToolUse'], capability: 'TRF', blocks: false, proof: 'model', note: null },
      { event: 'pre.model', nativeEvents: [], capability: 'N/D', blocks: false, proof: 'none', note: 'no event' },
    ],
    experimental: null,
  };
}
