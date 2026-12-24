/**
 * Antigravity CLI (`agy`) hook payloads <-> normalized events. Shapes come from the 1.5.32 native
 * capture. No `runtimeVersion`: the hook environment carries only the conversation id.
 */
import { closeSync, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { isUncPath, isWithinRealRoot } from '../../../contracts/path-safety.js';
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

const REPEAT_WINDOW_MS = 5000;
const EXPECTED_HEAD_CHARS = 200;
const OUTPUT_MAX_AGE_MS = 10 * 60_000;
const TRANSCRIPT_TAIL_BYTES = 2 * 1024 * 1024;
const SHELL_TOOL = 'run_command';
const TRUNCATED_NOTICE = "The tool's output was truncated";
const PREVIEW_MARKER = /Here is a preview[^\n]*:\r?\n/;
/** `read_file` arguments that mean the model asked for a window of the file. */
const WINDOW_ARGS = ['StartLine', 'EndLine', 'ByteOffset'];

const EVENT_NAMES = ['SessionStart', 'PreInvocation', 'PreToolUse', 'PostToolUse'] as const;
type NativeEvent = (typeof EVENT_NAMES)[number];

const isNativeEvent = (name: string | null): name is NativeEvent =>
  EVENT_NAMES.some((known) => known === name);

/** Where the CLI keeps transcripts and step outputs. The IDE and Antigravity 2.0 are not proven. */
const brainDir = (io: HookIo): string => join(io.homeDir, '.gemini', 'antigravity-cli', 'brain');

const readStep = (source: unknown, key: string): number | null => {
  const value = readNumber(source, key);
  return value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;
};

function lastCheckpoint(text: string): number | null {
  const lines = text.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i] as string;
    if (!line.includes('"CHECKPOINT"')) continue;
    try {
      const step = asRecord(JSON.parse(line));
      const index = readStep(step, 'step_index');
      if (step?.['type'] === 'CHECKPOINT' && index !== null) return index;
    } catch {
      // A line cut by the tail window, or still being written.
    }
  }
  return null;
}

/**
 * The host compacts without an event, and compaction drops what was injected. The step index of the
 * last CHECKPOINT in the tail of the transcript is the only trace. The path is untrusted: it must be
 * a regular file inside the CLI's brain directory.
 */
function compactionMarker(path: string | null, io: HookIo): string | null {
  if (path === null || !isAbsolute(path) || isUncPath(path) || path.includes('\0')) return null;
  let fd: number | undefined;
  try {
    const brain = brainDir(io);
    const target = resolve(path);
    if (isUncPath(target)) return null;
    // Lexical containment first: nothing outside the brain directory is even looked at.
    if (!isWithinRealRoot(brain, target) && !isWithinRealRoot(realpathSync.native(brain), target)) return null;
    if (!lstatSync(path).isFile()) return null;
    if (!isWithinRealRoot(realpathSync.native(brain), realpathSync.native(path))) return null;
    fd = openSync(path, 'r');
    const { size } = fstatSync(fd);
    const length = Math.min(size, TRANSCRIPT_TAIL_BYTES);
    const tail = Buffer.alloc(length);
    const read = readSync(fd, tail, 0, length, size - length);
    const index = lastCheckpoint(tail.toString('utf8', 0, read));
    return index === null ? null : `checkpoint:${index}`;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** `run_command` keeps the whole output in a step file, which exists when this hook runs. */
function stepOutput(
  payload: Readonly<Record<string, unknown>>,
  result: string,
  truncated: boolean,
  io: HookIo,
): ExternalOutput | null {
  const artifacts = readString(payload, 'artifactDirectoryPath');
  const step = readStep(payload, 'stepIdx');
  if (artifacts === null || step === null) return null;
  const marker = truncated ? PREVIEW_MARKER.exec(result) : null;
  const shown = truncated ? (marker ? result.slice(marker.index + marker[0].length) : '') : result;
  // Never end in half a surrogate pair or half a CRLF.
  const head = shown.slice(0, EXPECTED_HEAD_CHARS).replace(/[\r\uD800-\uDBFF]$/, '');
  return {
    path: join(artifacts, '.system_generated', 'steps', String(step), 'output.txt'),
    allowedRoot: brainDir(io),
    expectedBytes: null,
    expectedHead: head === '' ? null : head,
    maxAgeMs: OUTPUT_MAX_AGE_MS,
  };
}

function toolOutput(
  payload: Readonly<Record<string, unknown>>,
  name: string,
  args: Readonly<Record<string, unknown>> | null,
  io: HookIo,
): ToolOutput | null {
  const result = readText(payload, 'result');
  if (result === null) return null;
  if (name !== SHELL_TOOL) {
    const window = WINDOW_ARGS.some((key) => args?.[key] !== undefined);
    return {
      inlineText: result,
      external: null,
      inlineComplete: !result.startsWith('Partial read') && !result.startsWith(TRUNCATED_NOTICE),
      // Replacing is proven for run_command only.
      delivery: window ? 'observe' : 'defer',
      command: readString(args, 'Path'),
      exitCode: null,
    };
  }
  const truncated = result.startsWith(TRUNCATED_NOTICE);
  const exit = /^Command exited with code (\d+)\./m.exec(result);
  return {
    inlineText: result,
    external: stepOutput(payload, result, truncated, io),
    inlineComplete: !truncated,
    // A background command reports after the model already got the task notice.
    delivery: result.startsWith('Duration: ') ? 'defer' : 'replace',
    command: readString(args, 'CommandLine'),
    exitCode: exit ? Number(exit[1]) : null,
  };
}

function normalize(
  payload: Readonly<Record<string, unknown>>,
  eventArg: string | null,
  io: HookIo,
): NormalizeResult {
  const nativeEvent = eventArg ?? readString(payload, 'hookEventName');
  if (!isNativeEvent(nativeEvent)) return { ok: false, reason: 'unsupported_event' };
  const nativeSessionId = readString(payload, 'conversationId');
  if (nativeSessionId === null) return { ok: false, reason: 'missing_conversation_id' };
  const workspaces = payload['workspacePaths'];
  const first: unknown = Array.isArray(workspaces) ? workspaces[0] : null;

  const base = {
    nativeEvent,
    nativeSessionId,
    timestamp: null,
    payloadRoot: typeof first === 'string' && first !== '' ? first : readString(payload, 'cwd'),
    sessionSource: null,
    canInject: true,
    compactionMarker: null,
    tool: null,
  } as const;
  const ok = (event: NormalizedHookEvent): NormalizeResult => ({ ok: true, event });
  const marker = (): string | null => compactionMarker(readString(payload, 'transcriptPath'), io);

  if (nativeEvent === 'SessionStart') {
    // Only new conversations raise it; a resumed one goes straight to PreInvocation.
    return ok({
      ...base,
      event: 'session.start',
      sessionSource: 'startup',
      discriminator: nativeSessionId,
      dedupWindowMs: REPEAT_WINDOW_MS,
      compactionMarker: marker(),
    });
  }

  if (nativeEvent === 'PreInvocation') {
    const invocation = readStep(payload, 'invocationNum');
    if (invocation === null) return { ok: false, reason: 'missing_invocation_num' };
    const steps = readStep(payload, 'initialNumSteps');
    return ok({
      ...base,
      event: invocation === 0 ? 'pre.prompt' : 'pre.model',
      discriminator: `${steps ?? ''}:${invocation}`,
      dedupWindowMs: steps === null ? REPEAT_WINDOW_MS : null,
      compactionMarker: marker(),
    });
  }

  const call = asRecord(payload['toolCall']);
  const name = readString(call, 'name');
  if (name === null) return { ok: false, reason: 'missing_tool_name' };
  const callId = readString(call, 'id');
  const step = readStep(payload, 'stepIdx');
  const event = nativeEvent === 'PreToolUse' ? 'pre.tool' : 'post.tool';
  // Without an id a second, different call would be taken for a duplicate.
  if (event === 'post.tool' && callId === null && step === null) return { ok: false, reason: 'missing_call_id' };
  return ok({
    ...base,
    event,
    discriminator: `${callId ?? ''}:${step ?? ''}`,
    dedupWindowMs: callId === null && step === null ? REPEAT_WINDOW_MS : null,
    tool: {
      name,
      callId,
      output: event === 'post.tool' ? toolOutput(payload, name, asRecord(call?.['args']), io) : null,
    },
  });
}

const injected = (text: string): string =>
  JSON.stringify({ injectSteps: [{ systemMessage: { systemMessage: text } }] });

export const translator: HostTranslator = {
  // The host documents no limit; this is the same ceiling used for Claude.
  injectionLimit: { maxChars: 10_000 },
  normalize: (input, io) => normalize(input.payload, input.nativeEventArg, io),
  // Output is strict protojson: one unknown key discards the whole answer.
  render(response, _input, event) {
    const injectable = event.event === 'session.start' || event.event === 'pre.prompt';
    if (response.kind === 'inject' && injectable) return injected(response.text);
    if (response.kind === 'deny' && event.event === 'pre.tool') {
      return JSON.stringify({ decision: 'deny', reason: response.reason });
    }
    if (response.kind === 'replace_output' && event.event === 'post.tool' && event.tool?.name === SHELL_TOOL) {
      return JSON.stringify({ overwriteResult: response.text });
    }
    // `{}` states no decision: agy (1.5.30+) then applies its normal permission checks. Never `allow`.
    return NEUTRAL_OUTPUT.antigravity;
  },
};
