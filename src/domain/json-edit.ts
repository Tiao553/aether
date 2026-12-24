/**
 * Splice-based JSON editing: inserting and then removing an entry gives back the original text,
 * byte for byte. The document is never re-serialized.
 */
import { canonicalJson } from './prefix-stability.js';

export type JsonNode =
  | { readonly type: 'object'; readonly start: number; readonly end: number; readonly members: readonly JsonMember[] }
  | { readonly type: 'array'; readonly start: number; readonly end: number; readonly items: readonly JsonNode[] }
  | { readonly type: 'scalar'; readonly start: number; readonly end: number };

export interface JsonMember {
  readonly key: string;
  readonly start: number;
  readonly end: number;
  readonly value: JsonNode;
}

export interface JsonEntry {
  readonly kind: 'array_item' | 'object_member';
  readonly path: readonly string[];
  readonly key?: string | undefined;
  readonly value: unknown;
}

export class JsonEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JsonEditError';
  }
}

const BOM = '﻿';
type Container = Extract<JsonNode, { type: 'object' | 'array' }>;
type Segment = { readonly start: number; readonly end: number };

/** Strict parse (no comments, no trailing commas, no duplicate keys). Offsets ignore the BOM. */
export function parseJsonDocument(text: string): { value: unknown; root: JsonNode; body: string; bom: string } {
  const bom = text.startsWith(BOM) ? BOM : '';
  const body = text.slice(bom.length);
  let value: unknown;
  try {
    value = JSON.parse(body) as unknown;
  } catch {
    // The engine's message quotes the file, which may hold secrets: only the position is reported.
    throw new JsonEditError(`invalid JSON at ${position(body, errorOffset(body))}`);
  }
  return { value, root: scan(body), body, bom };
}

function position(body: string, offset: number): string {
  const before = body.slice(0, offset);
  return `line ${before.split('\n').length} column ${offset - before.lastIndexOf('\n')}`;
}

/** One JSON token after optional blanks; the token is absent where the text stops being JSON. */
const TOKEN =
  /[ \t\r\n]*([{}[\]:,]|"[^"\\\u0000-\u001f]*(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})[^"\\\u0000-\u001f]*)*"|-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?|true|false|null)?/y;

/** Offset of the first character a JSON parser cannot accept. */
function errorOffset(body: string): number {
  const open: string[] = [];
  let expect: 'value' | 'first value' | 'key' | 'first key' | 'colon' | 'next' = 'value';
  TOKEN.lastIndex = 0;
  for (;;) {
    const token = TOKEN.exec(body)?.[1];
    if (token === undefined) return TOKEN.lastIndex;
    const at = TOKEN.lastIndex - token.length;
    const close = open[open.length - 1] === '{' ? '}' : ']';
    const wantsValue: boolean = expect === 'value' || expect === 'first value';
    if (token === '{' || token === '[') {
      if (!wantsValue) return at;
      open.push(token);
      expect = token === '{' ? 'first key' : 'first value';
    } else if (token === '}' || token === ']') {
      const closable: boolean = expect === 'next' || expect === 'first key' || expect === 'first value';
      if (open.length === 0 || token !== close || !closable) return at;
      open.pop();
      expect = 'next';
    } else if (token === ':') {
      if (expect !== 'colon') return at;
      expect = 'value';
    } else if (token === ',') {
      if (expect !== 'next' || open.length === 0) return at;
      expect = close === '}' ? 'key' : 'value';
    } else if (expect === 'key' || expect === 'first key') {
      if (!token.startsWith('"')) return at;
      expect = 'colon';
    } else if (wantsValue) {
      expect = 'next';
    } else {
      return at;
    }
  }
}

/** Spans of an already validated document. */
function scan(body: string): JsonNode {
  let pos = 0;
  const skip = (): void => {
    while (pos < body.length && ' \t\r\n'.includes(body[pos] as string)) pos += 1;
  };
  const skipString = (): void => {
    pos += 1;
    while (body[pos] !== '"') pos += body[pos] === '\\' ? 2 : 1;
    pos += 1;
  };
  const node = (depth: number): JsonNode => {
    if (depth > 256) throw new JsonEditError('JSON nested too deeply');
    skip();
    const start = pos;
    const open = body[pos];
    if (open === '{') {
      pos += 1;
      const members: JsonMember[] = [];
      const seen = new Set<string>();
      for (;;) {
        skip();
        if (body[pos] === '}') break;
        const keyStart = pos;
        skipString();
        const key = JSON.parse(body.slice(keyStart, pos)) as string;
        if (seen.has(key)) throw new JsonEditError(`duplicate key at ${position(body, keyStart)}`);
        seen.add(key);
        skip();
        pos += 1; // ':'
        const value = node(depth + 1);
        members.push({ key, start: keyStart, end: value.end, value });
        skip();
        if (body[pos] === ',') pos += 1;
      }
      pos += 1;
      return { type: 'object', start, end: pos, members };
    }
    if (open === '[') {
      pos += 1;
      const items: JsonNode[] = [];
      for (;;) {
        skip();
        if (body[pos] === ']') break;
        items.push(node(depth + 1));
        skip();
        if (body[pos] === ',') pos += 1;
      }
      pos += 1;
      return { type: 'array', start, end: pos, items };
    }
    if (open === '"') skipString();
    else while (pos < body.length && !',]} \t\r\n'.includes(body[pos] as string)) pos += 1;
    return { type: 'scalar', start, end: pos };
  };
  return node(0);
}

function segments(container: Container): readonly Segment[] {
  return container.type === 'object' ? container.members : container.items;
}

function find(root: JsonNode, path: readonly string[]): JsonNode | undefined {
  let node: JsonNode | undefined = root;
  for (const key of path) {
    if (node?.type !== 'object') return undefined;
    node = node.members.find((m) => m.key === key)?.value;
  }
  return node;
}

function lineIndent(body: string, at: number): string {
  const lineStart = body.lastIndexOf('\n', at - 1) + 1;
  return /^[ \t]*/.exec(body.slice(lineStart, at))?.[0] ?? '';
}

function startsLine(body: string, at: number): boolean {
  return /^[ \t]*$/.test(body.slice(body.lastIndexOf('\n', at - 1) + 1, at));
}

function insertInto(body: string, container: Container, key: string | null, value: unknown): string {
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const unit = /^([ \t]+)\S/m.exec(body)?.[1] ?? '  ';
  const list = segments(container);
  const last = list[list.length - 1];
  const pretty = last
    ? body.slice(container.start, container.end).includes('\n')
    : body.trimEnd().includes('\n');
  const closeIndent = lineIndent(body, container.start);
  const childIndent =
    last && startsLine(body, last.start) ? lineIndent(body, last.start) : closeIndent + unit;
  const serialized = pretty
    ? JSON.stringify(value, null, unit).split('\n').join(eol + childIndent)
    : JSON.stringify(value);
  const element = key === null ? serialized : `${JSON.stringify(key)}:${pretty ? ' ' : ''}${serialized}`;

  if (last) {
    const separator = pretty ? `,${eol}${childIndent}` : ', ';
    return body.slice(0, last.end) + separator + element + body.slice(last.end);
  }
  const open = container.start + 1;
  const interior = body.slice(open, container.end - 1);
  if (interior === '' && pretty) {
    return body.slice(0, open) + eol + childIndent + element + eol + closeIndent + body.slice(open);
  }
  // Non-empty interior stays in front of the element, so removal can give it back.
  return body.slice(0, open) + interior + element + body.slice(container.end - 1);
}

function removeAt(body: string, container: Container, index: number): string {
  const list = segments(container);
  const target = list[index] as Segment;
  const next = list[index + 1];
  const previous = list[index - 1];
  if (next) return body.slice(0, target.start) + body.slice(next.start);
  if (previous) return body.slice(0, previous.end) + body.slice(target.end);
  const lead = body.slice(container.start + 1, target.start);
  const trail = body.slice(target.end, container.end - 1);
  const keep = trail === '' ? lead : '';
  return body.slice(0, container.start + 1) + keep + body.slice(container.end - 1);
}

function requireContainer(node: JsonNode | undefined, type: 'object' | 'array', path: readonly string[]): Container {
  if (node?.type !== type) throw new JsonEditError(`expected ${type} at /${path.join('/')}`);
  return node;
}

/** Appends the entry, creating missing containers (returned outermost first). */
export function insertEntry(
  text: string,
  entry: JsonEntry,
): { readonly text: string; readonly createdContainers: readonly (readonly string[])[] } {
  const created: string[][] = [];
  const { bom, body: original } = parseJsonDocument(text);
  let body = original;
  const leafType = entry.kind === 'array_item' ? 'array' : 'object';
  for (let depth = 1; depth <= entry.path.length; depth += 1) {
    const path = entry.path.slice(0, depth);
    const root = scan(body);
    if (find(root, path) !== undefined) continue;
    const parent = requireContainer(find(root, path.slice(0, -1)), 'object', path.slice(0, -1));
    const empty = depth === entry.path.length && leafType === 'array' ? [] : {};
    body = insertInto(body, parent, path[depth - 1] as string, empty);
    created.push([...path]);
  }
  const target = requireContainer(find(scan(body), entry.path), leafType, entry.path);
  if (target.type === 'object' && target.members.some((m) => m.key === entry.key)) {
    throw new JsonEditError(`key already present: ${String(entry.key)}`);
  }
  body = insertInto(body, target, entry.kind === 'array_item' ? null : (entry.key ?? ''), entry.value);
  return { text: bom + body, createdContainers: created };
}

function indexOfEntry(body: string, entry: JsonEntry): { container: Container; index: number } | undefined {
  const container = find(scan(body), entry.path);
  const wanted = canonicalJson(entry.value);
  const equals = (node: JsonNode): boolean =>
    canonicalJson(JSON.parse(body.slice(node.start, node.end)) as unknown) === wanted;
  if (entry.kind === 'array_item') {
    if (container?.type !== 'array') return undefined;
    for (let i = container.items.length - 1; i >= 0; i -= 1) {
      if (equals(container.items[i] as JsonNode)) return { container, index: i };
    }
    return undefined;
  }
  if (container?.type !== 'object') return undefined;
  const index = container.members.findIndex((m) => m.key === entry.key && equals(m.value));
  return index < 0 ? undefined : { container, index };
}

export function hasEntry(text: string, entry: JsonEntry): boolean {
  return indexOfEntry(parseJsonDocument(text).body, entry) !== undefined;
}

/** Removes the last element structurally equal to the entry. */
export function removeEntry(text: string, entry: JsonEntry): { readonly text: string; readonly removed: boolean } {
  const { bom, body } = parseJsonDocument(text);
  const found = indexOfEntry(body, entry);
  if (!found) return { text, removed: false };
  return { text: bom + removeAt(body, found.container, found.index), removed: true };
}

/** Removes the containers that are now empty, innermost first. */
export function pruneContainers(text: string, containers: readonly (readonly string[])[]): string {
  const parsed = parseJsonDocument(text);
  let body = parsed.body;
  for (const path of [...containers].sort((a, b) => b.length - a.length)) {
    if (path.length === 0) continue;
    const root = scan(body);
    const node = find(root, path);
    if (!node || node.type === 'scalar' || segments(node).length > 0) continue;
    const parent = find(root, path.slice(0, -1));
    if (parent?.type !== 'object') continue;
    const index = parent.members.findIndex((m) => m.key === path[path.length - 1]);
    if (index >= 0) body = removeAt(body, parent, index);
  }
  return parsed.bom + body;
}
