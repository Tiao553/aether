/** Codex CLI hook payloads <-> normalized events. Shapes come from the 0.172.0 native capture. */
import {
  NEUTRAL_OUTPUT,
  type HostTranslator,
  type NormalizedHookEvent,
  type NormalizeResult,
  type ToolOutput,
} from '../../../ports/host-bridge.js';
import { readString, readText } from '../shared/payload.js';

const REPEAT_WINDOW_MS = 5000;
/** Codex cuts long tool output before the hook sees it and says so inside the text. */
const TRUNCATION_RE = /^Warning: truncated output \(original token count: \d+\)|…\d+ (?:tokens|chars) truncated…/m;

const EVENTS = {
  SessionStart: 'session.start',
  UserPromptSubmit: 'pre.prompt',
  PreToolUse: 'pre.tool',
  PostToolUse: 'post.tool',
  PreCompact: 'compaction',
  PreModelRequest: 'pre.model',
} as const;

type NativeEvent = keyof typeof EVENTS;

const isNativeEvent = (name: string | null): name is NativeEvent =>
  name !== null && Object.hasOwn(EVENTS, name);

/** `tool_response` is a plain string; anything else (structured MCP results) is left alone. */
function toolOutput(payload: Readonly<Record<string, unknown>>, name: string): ToolOutput | null {
  const text = readText(payload, 'tool_response');
  if (text === null) return null;
  return {
    inlineText: text,
    external: null,
    inlineComplete: !TRUNCATION_RE.test(text),
    // No replacement form: `decision: "block"` reaches the model as a failed script.
    delivery: 'inject',
    // For apply_patch the field holds the patch itself, not a command.
    command: name === 'Bash' ? readString(payload['tool_input'], 'command') : null,
    exitCode: null,
  };
}

function normalize(payload: Readonly<Record<string, unknown>>): NormalizeResult {
  const nativeEvent = readString(payload, 'hook_event_name');
  if (!isNativeEvent(nativeEvent)) return { ok: false, reason: 'unsupported_event' };
  const nativeSessionId = readString(payload, 'session_id');
  if (nativeSessionId === null) return { ok: false, reason: 'missing_session_id' };

  const event = EVENTS[nativeEvent];
  const turnId = readString(payload, 'turn_id');
  const source = readString(payload, 'source');
  const sessionSource = source === 'startup' || source === 'resume' || source === 'compact' ? source : null;

  let discriminator = turnId ?? '';
  let dedupWindowMs: number | null = turnId === null ? REPEAT_WINDOW_MS : null;
  let tool: NormalizedHookEvent['tool'] = null;
  if (event === 'session.start') {
    discriminator = source ?? '';
    dedupWindowMs = REPEAT_WINDOW_MS;
  } else if (event === 'compaction') {
    // One turn can compact more than once.
    discriminator = `${turnId ?? ''}:${readString(payload, 'trigger') ?? ''}`;
    dedupWindowMs = REPEAT_WINDOW_MS;
  } else if (event === 'pre.model') {
    const requestId = readString(payload, 'request_id');
    discriminator = requestId ?? turnId ?? '';
    dedupWindowMs = requestId === null ? REPEAT_WINDOW_MS : null;
  } else if (event === 'pre.tool' || event === 'post.tool') {
    const name = readString(payload, 'tool_name');
    if (name === null) return { ok: false, reason: 'missing_tool_name' };
    const callId = readString(payload, 'tool_use_id');
    // Without an id a second, different call would be taken for a duplicate.
    if (callId === null && event === 'post.tool') return { ok: false, reason: 'missing_tool_use_id' };
    discriminator = callId ?? '';
    dedupWindowMs = callId === null ? REPEAT_WINDOW_MS : null;
    tool = { name, callId, output: event === 'post.tool' ? toolOutput(payload, name) : null };
  }

  return {
    ok: true,
    event: {
      event,
      nativeEvent,
      nativeSessionId,
      discriminator,
      dedupWindowMs,
      timestamp: null,
      payloadRoot: readString(payload, 'cwd'),
      sessionSource: event === 'session.start' ? sessionSource : null,
      // PreModelRequest is observe-only and PreCompact takes no context.
      canInject: event === 'session.start' || event === 'pre.prompt' || event === 'post.tool',
      compactionMarker: null,
      tool,
    },
  };
}

const output = (hookSpecificOutput: Record<string, unknown>): string => JSON.stringify({ hookSpecificOutput });

export const translator: HostTranslator = {
  // Codex spills additionalContext above 2 500 tokens (documented, not tested).
  injectionLimit: { maxTokens: 2300 },
  // No runtimeVersion: the hook environment names no Codex version (0.172.0 E2E), so the manifest rules.
  normalize: (input) => normalize(input.payload),
  render(response, _input, event) {
    const hookEventName = event.nativeEvent;
    if (response.kind === 'inject' && event.canInject) {
      return output({ hookEventName, additionalContext: response.text });
    }
    // Only JSON blocks: under `pwsh -Command` an exit 2 reaches Codex as 1 and the tool runs.
    if (response.kind === 'deny' && event.event === 'pre.tool') {
      return output({ hookEventName, permissionDecision: 'deny', permissionDecisionReason: response.reason });
    }
    return NEUTRAL_OUTPUT.codex;
  },
};
