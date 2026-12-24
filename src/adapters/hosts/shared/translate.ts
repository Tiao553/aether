/** What several translators do identically. */
import { readString } from './payload.js';

/** Deliveries without an id are only taken for repeats inside this window. */
export const REPEAT_WINDOW_MS = 5000;
/** How much of a saved output file must match what the host showed. */
export const EXPECTED_HEAD_CHARS = 200;

/** A prefix of `text` that does not end in half a surrogate pair or half a CRLF. */
export function headOf(text: string): string {
  return text.slice(0, EXPECTED_HEAD_CHARS).replace(/[\r\uD800-\uDBFF]$/, '');
}

export function sessionSourceOf(source: string | null): 'startup' | 'resume' | 'compact' | null {
  return source === 'startup' || source === 'resume' || source === 'compact' ? source : null;
}

export type ToolCallIdentity =
  | { readonly ok: false; readonly reason: string }
  | {
      readonly ok: true;
      readonly name: string;
      readonly callId: string | null;
      readonly discriminator: string;
      readonly dedupWindowMs: number | null;
    };

/** Name, id and dedup identity of a tool event; only the payload keys differ between hosts. */
export function toolCallIdentity(
  payload: Readonly<Record<string, unknown>>,
  keys: { readonly name: string; readonly id: string; readonly missingId: string },
  afterTool: boolean,
): ToolCallIdentity {
  const name = readString(payload, keys.name);
  if (name === null) return { ok: false, reason: 'missing_tool_name' };
  const callId = readString(payload, keys.id);
  // Without an id a second, different call would be taken for a duplicate.
  if (callId === null && afterTool) return { ok: false, reason: keys.missingId };
  return {
    ok: true,
    name,
    callId,
    discriminator: callId ?? '',
    dedupWindowMs: callId === null ? REPEAT_WINDOW_MS : null,
  };
}

/** The envelope Claude Code and Codex share. */
export const hookSpecificOutput = (value: Record<string, unknown>): string =>
  JSON.stringify({ hookSpecificOutput: value });
