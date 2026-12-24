/** Defensive readers for untrusted host payloads. No policy lives here. */
import type { ProofType } from '../../../ports/host-bridge.js';

export type { ProofType };

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const NATIVE_SESSION_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/**
 * Parse time grows with the number of values, not of bytes: 200 000 take about 0.3 s here, while
 * 10 MiB of `{},` take 3 s and miss the hook deadline. Long strings cost almost nothing.
 */
export const MAX_JSON_VALUES = 200_000;

/** Counts `{`, `[` and `,` outside strings, stopping at the limit. */
export function hasTooManyValues(text: string): boolean {
  const token = /["{[,]/g;
  let values = 0;
  for (let match = token.exec(text); match; match = token.exec(text)) {
    if (match[0] !== '"') {
      values += 1;
      if (values > MAX_JSON_VALUES) return true;
      continue;
    }
    let end = token.lastIndex;
    for (;;) {
      end = text.indexOf('"', end);
      if (end < 0) return false;
      let slashes = 0;
      while (text[end - 1 - slashes] === '\\') slashes += 1;
      if (slashes % 2 === 0) break;
      end += 1;
    }
    token.lastIndex = end + 1;
  }
  return false;
}

/** Parses a JSON object (BOM allowed), dropping prototype-polluting keys. Null when not an object. */
export function parseJsonObject(text: string): Readonly<Record<string, unknown>> | null {
  if (hasTooManyValues(text)) return null;
  try {
    const value = JSON.parse(text.replace(/^﻿/, ''), (key, v: unknown) =>
      UNSAFE_KEYS.has(key) ? undefined : v,
    ) as unknown;
    return asRecord(value);
  } catch {
    return null;
  }
}

export function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Non-empty string or null. */
export function readString(source: unknown, key: string): string | null {
  const value = asRecord(source)?.[key];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** Any string (possibly empty) or null: for tool output text. */
export function readText(source: unknown, key: string): string | null {
  const value = asRecord(source)?.[key];
  return typeof value === 'string' ? value : null;
}

export function readNumber(source: unknown, key: string): number | null {
  const value = asRecord(source)?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** ISO-8601 from an ISO string or epoch milliseconds; null when unreadable. */
export function toIsoTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}
