/** Direction of the dependencies between the source layers (CODE-R5-09). Static: reads the imports. */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve('src');
/** `from '…'`, `import '…'` and `import('…')`, types included. */
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*)'([^']+)'/g;

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    return entry.isDirectory() ? sources(path) : path.endsWith('.ts') ? [path] : [];
  });
}

/** Specifiers of one file; relative ones become the layer they point into. */
function imports(file: string): string[] {
  return [...readFileSync(file, 'utf8').matchAll(IMPORT_RE)].map(([, specifier]) =>
    specifier!.startsWith('.') ? relative(SRC, resolve(dirname(file), specifier!)).split(sep)[0]! : specifier!,
  );
}

function offenders(files: readonly string[], forbidden: readonly string[]): string[] {
  return files.flatMap((file) =>
    imports(file)
      .filter((target) => forbidden.includes(target))
      .map((target) => `${relative(SRC, file).split(sep).join('/')} -> ${target}`),
  );
}

describe('architecture', () => {
  it('src/domain depends on no outer layer', () => {
    expect(offenders(sources(join(SRC, 'domain')), ['ports', 'adapters', 'application', 'cli'])).toEqual([]);
  });

  it('src/application depends on no adapter and no CLI', () => {
    expect(offenders(sources(join(SRC, 'application')), ['adapters', 'cli'])).toEqual([]);
  });

  it('the hook and install use cases reach files only through their port', () => {
    // Only the R5 use cases: the rule is not a claim about the older files of the layer.
    const files = sources(join(SRC, 'application')).filter((file) => /[\\/](?:hook|host)-[\w-]+\.ts$/.test(file));
    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(offenders(files, ['node:fs', 'node:fs/promises', 'fs'])).toEqual([]);
  });
});
