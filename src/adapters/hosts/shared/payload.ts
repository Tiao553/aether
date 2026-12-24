/** Defensive readers for untrusted host payloads. No policy lives here. */
import type { ProofType } from '../../../ports/host-bridge.js';

export type { ProofType };

const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const NATIVE_SESSION_ID_RE = /^[A-Za-z0-9._-]{1,128}$/;

/** Parses a JSON object (BOM allowed), dropping prototype-polluting keys. Null when not an object. */
export function parseJsonObject(text: string): Readonly<Record<string, unknown>> | null {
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
