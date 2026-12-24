/** Resolves host binaries on PATH and runs them without a shell (except for `.cmd` shims). */
import { spawn, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { delimiter, isAbsolute, join } from 'node:path';
import type { ProcessResult, ProcessRunner } from '../../../ports/host-bridge.js';

const MAX_STDOUT_CHARS = 1024 * 1024;
const CMD_UNSAFE_RE = /[&|<>^%!"\r\n]/;

type Env = Readonly<Record<string, string | undefined>>;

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

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
    return;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already gone.
  }
}

export function createProcessRunner(env: Env): ProcessRunner {
  return (command, args, options) =>
    new Promise<ProcessResult>((done) => {
      const unavailable: ProcessResult = { status: null, stdout: '', timedOut: false };
      const file = isAbsolute(command) ? command : resolveBinary([command], env);
      if (file === null) return done(unavailable);
      const isShim = /\.(cmd|bat)$/i.test(file);
      // cmd.exe re-parses its command line, so shims only take plain arguments.
      if (isShim && (args.some((a) => CMD_UNSAFE_RE.test(a)) || CMD_UNSAFE_RE.test(file))) {
        return done(unavailable);
      }
      let stdout = '';
      let settled = false;
      let child: ReturnType<typeof spawn>;
      try {
        const spawnOptions = {
          env: env as NodeJS.ProcessEnv,
          ...(options.cwd !== undefined ? { cwd: options.cwd } : {}),
          stdio: ['pipe', 'pipe', 'ignore'] as ['pipe', 'pipe', 'ignore'],
          windowsHide: true,
        };
        child = isShim
          ? spawn(
              // process.env is case-insensitive on Windows, a copied env is not.
              env['ComSpec'] ?? process.env['ComSpec'] ?? 'cmd.exe',
              ['/d', '/s', '/c', `""${file}" ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}"`],
              { ...spawnOptions, windowsVerbatimArguments: true },
            )
          : spawn(file, [...args], spawnOptions);
      } catch {
        return done(unavailable);
      }
      const finish = (status: number | null, timedOut: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        child.stdin?.destroy();
        child.stdout?.destroy();
        done({ status, stdout, timedOut });
      };
      const timer = setTimeout(() => {
        killTree(child.pid);
        finish(null, true);
      }, options.timeoutMs);
      child.on('error', () => finish(null, false));
      child.on('close', (code) => finish(code, false));
      child.stdin?.on('error', () => {});
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => {
        if (stdout.length < MAX_STDOUT_CHARS) stdout += chunk;
        if (options.until?.(stdout)) {
          killTree(child.pid);
          finish(null, false);
        }
      });
      if (options.input !== undefined) child.stdin?.write(options.input);
      if (options.until === undefined) child.stdin?.end();
    });
}
