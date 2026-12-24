import { readdirSync, readFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolvePackageRoot } from '../../src/contracts/registry.js';

const HOSTS = join(resolvePackageRoot(), 'tests', 'fixtures', 'hosts');

const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
  ['Windows home directory', /[A-Za-z]:(?:\\+|\/)Users(?:\\+|\/)(?!user(?![A-Za-z0-9._-])|<)[A-Za-z0-9._-]+/],
  ['dashed home directory', /[A-Za-z]--Users-(?!user-)[A-Za-z0-9]+/],
  ['POSIX home directory', /\/(?:home|Users)\/(?!user(?![A-Za-z0-9._-])|<)[a-z][A-Za-z0-9._-]*/],
  ['e-mail address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.(?:com|net|org|io|br|dev)\b/],
  ['API key', /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[A-Za-z0-9_-]{30,}|ya29\.[A-Za-z0-9_-]{20,})/],
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['bearer token', /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/i],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

const files = readdirSync(HOSTS, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => join(entry.parentPath, entry.name));

describe('captured host fixtures (AT-537)', () => {
  it('AT-537: fixtures of the four hosts are present', () => {
    for (const host of ['claude', 'codex', 'copilot', 'antigravity']) {
      expect(files.some((f) => f.includes(join('hosts', host))), host).toBe(true);
    }
  });

  it('AT-537: no secret or personal data in any captured file', () => {
    const user = userInfo().username;
    const own = user.length >= 4 && !['user', 'root', 'runner'].includes(user.toLowerCase()) ? user.toLowerCase() : null;
    const found: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const [label, pattern] of FORBIDDEN) {
        if (pattern.test(text)) found.push(`${file}: ${label}`);
      }
      if (own !== null && text.toLowerCase().includes(own)) found.push(`${file}: current user name`);
    }
    expect(found).toEqual([]);
  });
});
