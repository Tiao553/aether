/**
 * Child processes never resolve an executable through a current directory: a project can plant one
 * there. Windows would do it for bare names (libuv and cmd.exe), so system tools are addressed by
 * absolute path, other binaries are resolved on PATH here, and children inherit the opt-out.
 */
import { statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';

type Env = Readonly<Record<string, string | undefined>>;

/** `%SystemRoot%` in any casing; anything but a drive path falls back to the default location. */
function systemRoot(env: Env): string {
  for (const source of [env, process.env]) {
    const key = Object.keys(source).find((name) => name.toLowerCase() === 'systemroot');
    const value = key === undefined ? undefined : source[key];
    if (value !== undefined && /^[A-Za-z]:[\\/]/.test(value)) return value;
  }
  return 'C:\\Windows';
}

/** Absolute path of a tool in `System32`. */
export function systemBinary(name: string, env: Env = process.env): string {
  return `${systemRoot(env).replace(/[\\/]+$/, '')}\\System32\\${name}`;
}

/** The given environment plus the opt-out that keeps cmd.exe from searching the current directory. */
export function childEnv(env: Env): NodeJS.ProcessEnv {
  const clean = Object.entries(env).filter(
    ([name]) => name.toLowerCase() !== 'nodefaultcurrentdirectoryinexepath',
  );
  return { ...Object.fromEntries(clean), NoDefaultCurrentDirectoryInExePath: '1' };
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** First match on PATH (×PATHEXT on Windows); relative PATH entries are ignored. */
export function resolveBinary(
  names: readonly string[],
  env: Env,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const pathValue = env['PATH'] ?? env['Path'] ?? '';
  const extensions =
    platform === 'win32' ? (env['PATHEXT'] ?? '.EXE;.CMD;.BAT').split(';').filter(Boolean) : [''];
  for (const name of names) {
    for (const dir of pathValue.split(delimiter)) {
      if (!isAbsolute(dir)) continue;
      for (const extension of extensions) {
        const candidate = join(dir, name + extension.toLowerCase());
        if (isFile(candidate)) return candidate;
      }
    }
  }
  return null;
}

/**
 * For tools spawned without a shell: a bare name becomes an absolute path (`.exe` only on Windows,
 * Node refuses `.cmd`), an absolute path passes, anything else is null and must not be spawned.
 */
export function resolveTool(command: string, env: Env = process.env): string | null {
  if (isAbsolute(command)) return command;
  if (/[\\/]/.test(command)) return null;
  return resolveBinary([command], process.platform === 'win32' ? { ...env, PATHEXT: '.EXE' } : env);
}
