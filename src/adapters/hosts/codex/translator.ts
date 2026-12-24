/** Codex CLI hook payloads <-> normalized events. Shapes come from the 0.172.0 native capture. */
import {
  NEUTRAL_OUTPUT,
  type HostTranslator,
  type NormalizedHookEvent,
  type NormalizeResult,
  type ToolOutput,
} from '../../../ports/host-bridge.js';
import { readString, readText } from '../shared/payload.js';
import { REPEAT_WINDOW_MS, hookSpecificOutput, sessionSourceOf, toolCallIdentity } from '../shared/translate.js';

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
  const sessionSource = sessionSourceOf(source);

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
    const keys = { name: 'tool_name', id: 'tool_use_id', missingId: 'missing_tool_use_id' };
    const call = toolCallIdentity(payload, keys, event === 'post.tool');
    if (!call.ok) return call;
    const { name, callId } = call;
    ({ discriminator, dedupWindowMs } = call);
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

export const translator: HostTranslator = {
  // Codex spills additionalContext above 2 500 tokens (documented, not tested).
  injectionLimit: { maxTokens: 2300 },
  // No runtimeVersion: the hook environment names no Codex version (0.172.0 E2E), so the manifest rules.
  normalize: (input) => normalize(input.payload),
  render(response, _input, event) {
    const hookEventName = event.nativeEvent;
    if (response.kind === 'inject' && event.canInject) {
      return hookSpecificOutput({ hookEventName, additionalContext: response.text });
    }
    // Only JSON blocks: under `pwsh -Command` an exit 2 reaches Codex as 1 and the tool runs.
    if (response.kind === 'deny' && event.event === 'pre.tool') {
      return hookSpecificOutput({ hookEventName, permissionDecision: 'deny', permissionDecisionReason: response.reason });
    }
    return NEUTRAL_OUTPUT.codex;
  },
};
