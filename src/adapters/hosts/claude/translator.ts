/** Claude Code hook payloads <-> normalized events. Shapes come from the 2.1.358 native capture. */
import { join } from 'node:path';
import {
  NEUTRAL_OUTPUT,
  type ExternalOutput,
  type HookIo,
  type HostTranslator,
  type NormalizedHookEvent,
  type NormalizeResult,
  type ToolOutput,
} from '../../../ports/host-bridge.js';
import { asRecord, readNumber, readString, readText } from '../shared/payload.js';

/** Claude cuts the stdout it hands to hooks at this many characters. */
const STDOUT_CAP_CHARS = 30_000;
const EXPECTED_HEAD_CHARS = 200;
const REPEAT_WINDOW_MS = 5000;

const EVENTS = {
  SessionStart: 'session.start',
  UserPromptSubmit: 'pre.prompt',
  PreToolUse: 'pre.tool',
  PostToolUse: 'post.tool',
  PreCompact: 'compaction',
} as const;

type NativeEvent = keyof typeof EVENTS;

const isNativeEvent = (name: string | null): name is NativeEvent =>
  name !== null && Object.hasOwn(EVENTS, name);

/** Bash puts its text in stdout; stderr only counts when it is all there is. */
function outputField(response: Readonly<Record<string, unknown>>): 'stdout' | 'stderr' {
  return readText(response, 'stdout') === '' && readString(response, 'stderr') !== null ? 'stderr' : 'stdout';
}

/** A prefix of `text` that does not end in half a surrogate pair or half a CRLF. */
function headOf(text: string): string {
  return text.slice(0, EXPECTED_HEAD_CHARS).replace(/[\r\uD800-\uDBFF]$/, '');
}

function persisted(response: Readonly<Record<string, unknown>>, io: HookIo): ExternalOutput | null {
  const path = readString(response, 'persistedOutputPath');
  if (path === null) return null;
  const size = readNumber(response, 'persistedOutputSize');
  const head = headOf(readText(response, 'stdout') ?? '');
  return {
    path,
    allowedRoot: join(io.env['CLAUDE_CONFIG_DIR'] || join(io.homeDir, '.claude'), 'projects'),
    expectedBytes: size === null ? null : { min: size, max: size },
    expectedHead: head === '' ? null : head,
    maxAgeMs: null,
  };
}

/** Claude Code exports `AI_AGENT=claude-code_<major>-<minor>-<patch>_<mode>` to its hooks. */
function runtimeVersion(io: HookIo): string | null {
  const match = /^claude-code_(\d+)-(\d+)-(\d+)(?:_|$)/.exec(io.env['AI_AGENT'] ?? '');
  return match ? `${match[1]}.${match[2]}.${match[3]}` : null;
}

function toolOutput(payload: Readonly<Record<string, unknown>>, name: string, io: HookIo): ToolOutput | null {
  const raw = payload['tool_response'];
  const command = readString(payload['tool_input'], 'command');
  const base = { external: null, inlineComplete: true, command, exitCode: null } as const;
  if (typeof raw === 'string') return { ...base, inlineText: raw, delivery: 'inject' };
  const response = asRecord(raw);
  if (!response) return null;

  if (name === 'Read') {
    const file = asRecord(response['file']);
    const content = readText(file, 'content');
    if (content === null) return null;
    const start = readNumber(file, 'startLine') ?? 1;
    const lines = readNumber(file, 'numLines');
    const total = readNumber(file, 'totalLines');
    const whole = start <= 1 && lines !== null && total !== null && lines >= total;
    return {
      ...base,
      inlineText: content,
      inlineComplete: whole,
      // offset/limit is how the model pages through a stored original: never rewrite it.
      delivery: whole ? 'replace' : 'observe',
      command: readString(payload['tool_input'], 'file_path'),
    };
  }

  // An image answer is base64 in stdout: there is no text to shorten.
  if (readText(response, 'stdout') === null || response['isImage'] === true) return null;
  const inlineText = readText(response, outputField(response)) ?? '';
  // Only Bash persists long output; elsewhere the field would be whatever the tool chose to say.
  const external = name === 'Bash' ? persisted(response, io) : null;
  return {
    inlineText,
    external,
    inlineComplete: external === null && inlineText.length < STDOUT_CAP_CHARS,
    // Other tools that happen to answer in this shape have no proven replacement form.
    delivery: name === 'Bash' ? 'replace' : 'inject',
    command,
    // A failed command raises PostToolUseFailure instead, so reaching here means exit 0.
    exitCode: name === 'Bash' && response['interrupted'] !== true ? 0 : null,
  };
}

function normalize(payload: Readonly<Record<string, unknown>>, io: HookIo): NormalizeResult {
  // Copilot reads .claude/ too: those deliveries belong to its own integration.
  if (io.env['COPILOT_CLI'] !== undefined) return { ok: false, reason: 'foreign_host_env' };
  const nativeEvent = readString(payload, 'hook_event_name');
  if (!isNativeEvent(nativeEvent)) return { ok: false, reason: 'unsupported_event' };
  const nativeSessionId = readString(payload, 'session_id');
  if (nativeSessionId === null) return { ok: false, reason: 'missing_session_id' };

  const event = EVENTS[nativeEvent];
  const promptId = readString(payload, 'prompt_id');
  const source = readString(payload, 'source');
  const sessionSource = source === 'startup' || source === 'resume' || source === 'compact' ? source : null;

  let discriminator = promptId ?? '';
  let dedupWindowMs: number | null = promptId === null ? REPEAT_WINDOW_MS : null;
  let tool: NormalizedHookEvent['tool'] = null;
  if (event === 'session.start') {
    discriminator = `${source ?? ''}:${promptId ?? ''}`;
    dedupWindowMs = REPEAT_WINDOW_MS;
  } else if (event === 'compaction') {
    discriminator = `${promptId ?? ''}:${readString(payload, 'trigger') ?? ''}`;
    dedupWindowMs = REPEAT_WINDOW_MS;
  } else if (event === 'pre.tool' || event === 'post.tool') {
    const name = readString(payload, 'tool_name');
    if (name === null) return { ok: false, reason: 'missing_tool_name' };
    const callId = readString(payload, 'tool_use_id');
    // Without an id a second, different call would be taken for a duplicate.
    if (callId === null && event === 'post.tool') return { ok: false, reason: 'missing_tool_use_id' };
    discriminator = callId ?? '';
    dedupWindowMs = callId === null ? REPEAT_WINDOW_MS : null;
    tool = { name, callId, output: event === 'post.tool' ? toolOutput(payload, name, io) : null };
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
      canInject: true,
      compactionMarker: null,
      tool,
    },
  };
}

/** `updatedToolOutput` is ignored unless it has the shape of `tool_response`. */
function replacedResponse(payload: Readonly<Record<string, unknown>>, text: string): Record<string, unknown> | null {
  const response = asRecord(payload['tool_response']);
  if (!response) return null;
  const clone = Object.fromEntries(
    Object.entries(response).filter(([key]) => !key.startsWith('persistedOutput')),
  );
  if (payload['tool_name'] === 'Bash' && typeof response['stdout'] === 'string') {
    return { ...clone, [outputField(response)]: text };
  }
  const file = asRecord(response['file']);
  if (payload['tool_name'] === 'Read' && file && typeof file['content'] === 'string') {
    const lines = text.split('\n').length;
    return { ...clone, file: { ...file, content: text, numLines: lines, startLine: 1, totalLines: lines } };
  }
  return null;
}

const output = (hookSpecificOutput: Record<string, unknown>): string => JSON.stringify({ hookSpecificOutput });

export const translator: HostTranslator = {
  injectionLimit: { maxChars: 10_000 },
  runtimeVersion,
  normalize: (input, io) => normalize(input.payload, io),
  render(response, input, event) {
    const hookEventName = event.nativeEvent;
    // PreCompact stdout would become an instruction for the summary: it never gets any.
    if (event.event === 'compaction') return NEUTRAL_OUTPUT.claude;
    if (response.kind === 'inject' && event.event !== 'pre.tool') {
      return output({ hookEventName, additionalContext: response.text });
    }
    if (response.kind === 'deny' && event.event === 'pre.tool') {
      return output({ hookEventName, permissionDecision: 'deny', permissionDecisionReason: response.reason });
    }
    if (response.kind === 'replace_output' && event.event === 'post.tool') {
      const updatedToolOutput = replacedResponse(input.payload, response.text);
      if (updatedToolOutput) return output({ hookEventName, updatedToolOutput });
    }
    return NEUTRAL_OUTPUT.claude;
  },
};
