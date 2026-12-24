import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  JsonEditError,
  hasEntry,
  insertEntry,
  parseJsonDocument,
  pruneContainers,
  removeEntry,
  type JsonEntry,
} from '../../src/domain/json-edit.js';

const OURS: JsonEntry = {
  kind: 'array_item',
  path: ['hooks', 'PreToolUse'],
  value: { hooks: [{ type: 'command', command: 'node "a b.js" hook run', timeout: 10 }] },
};
const MEMBER: JsonEntry = { kind: 'object_member', path: [], key: 'aether', value: { PreInvocation: [] } };

/** Inserts, checks the result parses and holds the entry, removes and compares the bytes. */
function roundTrip(original: string, entries: readonly JsonEntry[]): string {
  let text = original;
  const containers: (readonly string[])[] = [];
  for (const entry of entries) {
    const inserted = insertEntry(text, entry);
    text = inserted.text;
    containers.push(...inserted.createdContainers);
    expect(hasEntry(text, entry)).toBe(true);
  }
  const installed = text;
  for (const entry of entries) text = removeEntry(text, entry).text;
  expect(pruneContainers(text, containers)).toBe(original);
  return installed;
}

describe('json-edit splice (AT-504, AT-505, AT-506, AT-512)', () => {
  const cases: Readonly<Record<string, string>> = {
    'empty object': '{}',
    'empty object with newline': '{}\n',
    'spaced empty object': '{ }\n',
    'multi-line empty object': '{\n}\n',
    'empty arrays': '{\n  "hooks": {\n    "PreToolUse": []\n  }\n}\n',
    'spaced empty array': '{\n  "hooks": {\n    "PreToolUse": [ ]\n  }\n}\n',
    'multi-line empty array': '{\n  "hooks": {\n    "PreToolUse": [\n    ]\n  }\n}\n',
    'BOM and CRLF': '﻿{\r\n  "model": "x",\r\n  "hooks": {}\r\n}\r\n',
    tabs: '{\n\t"hooks": {\n\t\t"Stop": [\n\t\t\t{ "a": 1 }\n\t\t]\n\t}\n}\n',
    'no final newline': '{\n    "a": [1, 2]\n}',
    'single-line array': '{\n  "hooks": { "PreToolUse": [{"matcher":"Bash"}, {"matcher":"Read"}] }\n}\n',
    minified: '{"hooks":{"PreToolUse":[{"x":1}]},"z":null}',
    'escaped keys and braces in strings':
      '{\n  "a\\"}{][": "}]{[",\n  "\\u0041\\\\": [ "[{\\"" ],\n  "hooks": {}\n}\n',
    'odd spacing': '{  "hooks"  :  {  "PreToolUse"  :  [  {"a":1}  ,\n\n {"b":2}  ]  }  ,  "k": 1  }  ',
  };
  for (const [name, original] of Object.entries(cases)) {
    it(`restores the original bytes: ${name}`, () => {
      roundTrip(original, [OURS, MEMBER]);
    });
  }

  it('keeps third-party hooks before and after ours', () => {
    const original = '{\n  "hooks": {\n    "PreToolUse": [\n      { "mine": 1 }\n    ]\n  }\n}\n';
    const installed = roundTrip(original, [OURS]);
    expect(installed).toContain('{ "mine": 1 },\n      {');
    // The user appends a hook and a key after the install.
    const edited = installed.replace('\n    ]\n  }', ',\n      { "later": 2 }\n    ]\n  },\n  "added": true');
    const removed = removeEntry(edited, OURS);
    expect(removed.removed).toBe(true);
    expect(removed.text).toBe(
      '{\n  "hooks": {\n    "PreToolUse": [\n      { "mine": 1 },\n      { "later": 2 }\n    ]\n  },\n  "added": true\n}\n',
    );
  });

  it('uses the file line ending and indentation', () => {
    const installed = insertEntry('{\r\n\t"hooks": {}\r\n}\r\n', OURS).text;
    expect(installed.replace(/\r\n/g, '')).not.toContain('\n');
    expect(installed).toContain('\r\n\t\t"PreToolUse": [\r\n\t\t\t{');
  });

  it('reports absence without touching the text', () => {
    const text = '{"hooks":{"PreToolUse":[{"other":1}]}}';
    expect(removeEntry(text, OURS)).toEqual({ text, removed: false });
    expect(removeEntry('{}', OURS)).toEqual({ text: '{}', removed: false });
  });

  it('rejects what it cannot edit safely', () => {
    for (const bad of ['{', '{"a":1,}', '// c\n{}', '{"a":1,"a":2}', '{"x":{"k":1,"\\u006b":2}}', '']) {
      expect(() => parseJsonDocument(bad), bad).toThrow(JsonEditError);
    }
    expect(() => insertEntry('{"hooks":[]}', OURS)).toThrow(JsonEditError);
    expect(() => insertEntry('{"aether":1}', MEMBER)).toThrow(JsonEditError);
  });

  it('property: insert then remove is the identity for arbitrary layouts', () => {
    const blank = fc.constantFrom('', ' ', '  ', '\n', '\n  ', '\r\n\t', ' \n ');
    const scalar = fc.oneof(
      fc.string().map((s) => JSON.stringify(s)),
      fc.constantFrom('1', '-2.5e3', 'true', 'null', '"}{[]\\\\\\""'),
    );
    const list = (item: fc.Arbitrary<string>, open: string, close: string): fc.Arbitrary<string> =>
      fc
        .tuple(fc.array(fc.tuple(blank, item, blank), { maxLength: 3 }), blank)
        .map(([items, inner]) =>
          items.length === 0
            ? `${open}${inner}${close}`
            : `${open}${items.map(([a, v, b]) => `${a}${v}${b}`).join(',')}${close}`,
        );
    const member = (key: fc.Arbitrary<string>, value: fc.Arbitrary<string>): fc.Arbitrary<string> =>
      fc.tuple(key, blank, value).map(([k, gap, v]) => `${JSON.stringify(k)}:${gap}${v}`);
    const object = (entries: readonly (readonly [string, fc.Arbitrary<string>])[]): fc.Arbitrary<string> =>
      fc
        .tuple(
          fc.tuple(...entries.map(([k, v]) => fc.option(member(fc.constant(k), v), { nil: null }))),
          blank,
          blank,
        )
        .map(([members, lead, trail]) => {
          const kept = members.filter((m): m is string => m !== null);
          return kept.length === 0 ? `{${lead}}` : `{${lead}${kept.join(`,${lead}`)}${trail}}`;
        });
    const array = list(scalar, '[', ']');
    const document = fc
      .tuple(
        fc.constantFrom('', '﻿'),
        object([
          ['model', scalar],
          ['hooks', object([['PreToolUse', array], ['Stop', array]])],
          ['after', list(scalar, '[', ']')],
        ]),
        fc.constantFrom('', '\n', '\r\n'),
      )
      .map((parts) => parts.join(''));

    fc.assert(
      fc.property(document, (original) => {
        roundTrip(original, [OURS, MEMBER]);
      }),
      { numRuns: 1000 },
    );
  });
});

describe('json-edit errors report the position, never the content (DEL-R5-03)', () => {
  const message = (text: string): string => {
    try {
      parseJsonDocument(text);
    } catch (err: unknown) {
      return (err as Error).message;
    }
    return 'no error';
  };

  it.each([
    ['{"env":{"DB_PASSWORD": Pa55w0rd}}', 'invalid JSON at line 1 column 24'],
    ['{\n  "a": 1,\n}', 'invalid JSON at line 3 column 1'],
    ['{"a":"sk-SECRET', 'invalid JSON at line 1 column 6'],
    ['{"a":1} SECRET', 'invalid JSON at line 1 column 9'],
    ['[1,2', 'invalid JSON at line 1 column 5'],
    ['', 'invalid JSON at line 1 column 1'],
    ['{\r\n  "SECRET":1,\r\n  "SECRET":2}', 'duplicate key at line 3 column 3'],
  ])('%j', (text, expected) => {
    expect(message(text)).toBe(expected);
  });

  it('property: every rejected text gets a bare position', () => {
    const piece = fc.constantFrom('{', '}', '[', ']', ':', ',', '"', '\\', ' ', '\n', '1', '-', '.', 'e', 'true', 'nul', 'x');
    fc.assert(
      fc.property(fc.array(piece, { maxLength: 24 }), (pieces) => {
        const text = pieces.join('');
        expect(message(text)).toMatch(/^(no error|(invalid JSON|duplicate key) at line \d+ column \d+)$/);
      }),
      { numRuns: 2000 },
    );
  });
});
