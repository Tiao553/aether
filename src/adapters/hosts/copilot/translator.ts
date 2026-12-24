/** Copilot CLI hook payloads <-> normalized events. Shapes come from the 1.0.129 native capture. */
import {
  NEUTRAL_OUTPUT,
  type ExternalOutput,
  type HookIo,
  type HostTranslator,
  type NativeInvocation,
  type NormalizedHookEvent,
  type NormalizeResult,
  type ToolOutput,
} from '../../../ports/host-bridge.js';
import { asRecord, parseJsonObject, readString, readText, toIsoTimestamp } from '../shared/payload.js';

const EVENTS = {
  sessionStart: 'session.start',
  userPromptSubmitted: 'pre.prompt',
  preToolUse: 'pre.tool',
  postToolUse: 'post.tool',
  preCompact: 'compaction',
} as const;

type NativeEvent = keyof typeof EVENTS;

const isNativeEvent = (name: string | null): name is NativeEvent =>
  name !== null && Object.hasOwn(EVENTS, name);

/** The only tool whose long output is proven to be saved to a file and replaceable. */
const SHELL_TOOL = 'powershell';
const REPEAT_WINDOW_MS = 5000;
const EXPECTED_HEAD_CHARS = 200;
/** The host saves output only above this many bytes; a notice claiming less is not its own. */
const SAVE_THRESHOLD_BYTES = 20_480;
const MAX_NOTICE_AGE_MS = 10 * 60 * 1000;
const SAVED_NAME_RE = /^\d+-copilot-tool-output-[\w-]+\.txt$/;
const NOTICE_START = 'Output too large to read at once (';
const NOTICE_RE = /^Output too large to read at once \((\d+(?:\.\d+)?) (KB|MB)\)\. Saved to: ([^\r\n]+\.txt)\r?\n/;
const PREVIEW_RE = /\r?\nPreview \(first \d+ chars\):\r?\n/;
/** Trailer the host appends to shell results. */
const TRAILER_RE = /\n<shellId: [^<>\r\n]* completed with exit code (-?\d+)>\s*$/;

/**
 * The notice is free text that any command can imitate, so it only counts at the very start, with
 * the host's file name; the core then checks directory, size, age and first characters on disk.
 */
function savedOutput(text: string, io: HookIo): ExternalOutput | null {
  const notice = NOTICE_RE.exec(text);
  if (!notice) return null;
  const [, size, unit, path] = notice as unknown as [string, string, 'KB' | 'MB', string];
  if (!SAVED_NAME_RE.test(path.split(/[\\/]/).at(-1) ?? '')) return null;
  const scale = unit === 'KB' ? 1024 : 1024 * 1024;
  const min = Math.floor((Number(size) - 0.1) * scale);
  const max = Math.ceil((Number(size) + 0.1) * scale);
  if (max <= SAVE_THRESHOLD_BYTES) return null;
  const preview = PREVIEW_RE.exec(text);
  if (!preview) return null;
  const start = preview.index + preview[0].length;
  const head = text
    .slice(start, start + EXPECTED_HEAD_CHARS)
    .replace(/[\r\uD800-\uDBFF]$/, '');
  if (head === '') return null;
  return {
    path,
    allowedRoot: io.tmpDir,
    expectedBytes: { min, max },
    expectedHead: head,
    maxAgeMs: MAX_NOTICE_AGE_MS,
  };
}

function toolArguments(payload: Readonly<Record<string, unknown>>): Readonly<Record<string, unknown>> | null {
  const raw = payload['toolArgs'];
  return typeof raw === 'string' ? parseJsonObject(raw) : asRecord(raw);
}

/** Only a successful shell result is replaced. */
function isReplaceable(payload: Readonly<Record<string, unknown>>): boolean {
  return (
    payload['toolName'] === SHELL_TOOL && readString(payload['toolResult'], 'resultType') === 'success'
  );
}

function toolOutput(payload: Readonly<Record<string, unknown>>, name: string, io: HookIo): ToolOutput | null {
  const raw = readText(payload['toolResult'], 'textResultForLlm');
  if (raw === null) return null;
  const args = toolArguments(payload);
  const shell = name === SHELL_TOOL;
  const exit = shell ? TRAILER_RE.exec(raw) : null;
  // The trailer is the host's, not the command's: what gets stored is the output itself.
  const text = exit ? raw.slice(0, exit.index) : raw;
  const external = shell ? savedOutput(text, io) : null;
  // A range the model asked for is how it pages through a stored original: never touch it.
  const windowed = name === 'view' && args?.['view_range'] !== undefined;
  return {
    inlineText: text,
    external,
    inlineComplete: !windowed && external === null && !text.startsWith(NOTICE_START),
    // A saved output is already a short notice. The core only replaces with something smaller than
    // `inlineText`, so it gets a pointer: the original is kept and the native notice stays.
    delivery: windowed ? 'observe' : external === null && isReplaceable(payload) ? 'replace' : 'inject',
    command: readString(args, 'command') ?? readString(args, 'path'),
    exitCode: exit ? Number(exit[1]) : null,
  };
}

/**
 * The running version is the name of the package directory (`.../pkg/<platform>/<version>`).
 * `COPILOT_CLI_BINARY_VERSION` is not it: it names the launcher executable, which answered 1.0.117
 * inside a 1.0.129 session.
 */
function runtimeVersion(io: HookIo): string | null {
  const dir = io.env['COPILOT_CLI_RESOLVED_DIST_DIR'] ?? '';
  return /[\\/]pkg[\\/][^\\/]+[\\/](\d+\.\d+\.\d+)[\\/]?$/.exec(dir)?.[1] ?? null;
}

function normalize({ payload, nativeEventArg }: NativeInvocation, io: HookIo): NormalizeResult {
  if (!isNativeEvent(nativeEventArg)) return { ok: false, reason: 'unsupported_event' };
  const nativeSessionId = readString(payload, 'sessionId');
  if (nativeSessionId === null) return { ok: false, reason: 'missing_session_id' };

  const event = EVENTS[nativeEventArg];
  const timestamp = toIsoTimestamp(payload['timestamp']);
  const source = readString(payload, 'source');

  let discriminator = timestamp ?? '';
  let dedupWindowMs: number | null = timestamp === null ? REPEAT_WINDOW_MS : null;
  let tool: NormalizedHookEvent['tool'] = null;
  if (event === 'pre.tool' || event === 'post.tool') {
    const name = readString(payload, 'toolName');
    if (name === null) return { ok: false, reason: 'missing_tool_name' };
    const callId = readString(payload, 'toolCallId');
    // Without an id a second, different call would be taken for a duplicate.
    if (callId === null && event === 'post.tool') return { ok: false, reason: 'missing_tool_call_id' };
    discriminator = callId ?? '';
    dedupWindowMs = callId === null ? REPEAT_WINDOW_MS : null;
    tool = { name, callId, output: event === 'post.tool' ? toolOutput(payload, name, io) : null };
  }

  return {
    ok: true,
    event: {
      event,
      nativeEvent: nativeEventArg,
      nativeSessionId,
      discriminator,
      dedupWindowMs,
      timestamp,
      payloadRoot: readString(payload, 'cwd'),
      sessionSource:
        event !== 'session.start' ? null : source === 'new' ? 'startup' : source === 'resume' ? 'resume' : null,
      // preCompact has no output; every other installed event takes additionalContext or a decision.
      canInject: event !== 'compaction',
      compactionMarker: null,
      tool,
    },
  };
}

export const translator: HostTranslator = {
  // postToolUse cuts additionalContext near 10 KB.
  injectionLimit: { maxBytes: 9500 },
  runtimeVersion,
  normalize,
  render(response, input, event) {
    if (response.kind === 'inject') {
      return event.event === 'session.start' || event.event === 'pre.prompt' || event.event === 'post.tool'
        ? JSON.stringify({ additionalContext: response.text })
        : NEUTRAL_OUTPUT.copilot;
    }
    if (response.kind === 'deny' && event.event === 'pre.tool') {
      return JSON.stringify({ permissionDecision: 'deny', permissionDecisionReason: response.reason });
    }
    if (response.kind === 'replace_output' && event.event === 'post.tool' && isReplaceable(input.payload)) {
      // Keep the shell trailer: it carries the shell id and the exit code.
      const trailer = TRAILER_RE.exec(readText(input.payload['toolResult'], 'textResultForLlm') ?? '');
      const textResultForLlm = trailer ? `${response.text}\n${trailer[0].trim()}` : response.text;
      return JSON.stringify({ modifiedResult: { resultType: 'success', textResultForLlm } });
    }
    return NEUTRAL_OUTPUT.copilot;
  },
};
