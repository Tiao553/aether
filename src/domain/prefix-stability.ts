import { createHash } from 'node:crypto';
import type { AdmittedContextItem } from './layers.js';

export function compareCodeUnits(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJson(item))).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort(compareCodeUnits);
  const pairs = keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${pairs.join(',')}}`;
}

export function extractPrefixItems(
  items: readonly AdmittedContextItem[],
): readonly AdmittedContextItem[] {
  return items.filter((item) => item.layer === 'L0' || item.layer === 'L1');
}

export function canonicalPrefixBytes(items: readonly AdmittedContextItem[]): Buffer {
  const prefix = extractPrefixItems(items).map((item) => ({
    item_id: item.item_id,
    layer: item.layer,
    ref: item.ref,
    mode: item.mode,
    digest: item.digest,
    content_hash: createHash('sha256').update(canonicalJson(item.content)).digest('hex'),
  }));
  return Buffer.from(canonicalJson(prefix), 'utf8');
}

export function computePrefixDigest(items: readonly AdmittedContextItem[]): string {
  const hex = createHash('sha256').update(canonicalPrefixBytes(items)).digest('hex');
  return `sha256:${hex}`;
}

export function verifyPrefixStability(
  previousPrefixItems: readonly AdmittedContextItem[],
  nextItems: readonly AdmittedContextItem[],
): boolean {
  if (previousPrefixItems.length === 0) return true;
  const nextPrefix = extractPrefixItems(nextItems);
  if (nextPrefix.length < previousPrefixItems.length) return false;
  const prevBytes = canonicalPrefixBytes(previousPrefixItems);
  const nextHeadBytes = canonicalPrefixBytes(nextPrefix.slice(0, previousPrefixItems.length));
  return prevBytes.equals(nextHeadBytes);
}
