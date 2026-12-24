/**
 * Host-neutral plumbing for the native E2E scripts (needs `npm run build`; never part of `verify`).
 *
 * A host script exports a scenario and hands it to `runScenario`:
 *   { host, pilot?, version(ctx), prepare(ctx), cleanup?(ctx),
 *     steps: [{ name, before?(ctx), invoke(ctx) -> spec, verify(ctx, result) -> { performed?, checks },
 *               failureText?(result), free? }] }
 *   spec  = { command, args, input?, turns?, turnDone?(line), cwd?, env?, timeoutMs? }
 *           `turns` are written one at a time, each after `turnDone` accepts an output line.
 *   check = { name, ok, detail?, event?, proof?: 'model'|'host-stub'|'host-no-model'|'fixture', effect? }
 * `ctx` = { host, root, logDir, scope, store: {}, exec }. `runScenario(scenario, options)` takes
 * `options.exec` (fake host), `options.logDir`, `options.keepProject`, `options.home`.
 * A step counts against MAX_HEADLESS_CALLS unless `free` (no model involved). `performed: false`
 * means the model skipped what was asked (INCONCLUSIVE, never PASS).
 *
 * Other helpers: `makeProject`, `writeHandoff`, `writeAuthorization`, `aether` (built CLI),
 * `hostInstall`/`hostUninstall`, `readTelemetry`, `queryDb`, `restoreArtifact`, `cleanEnv`,
 * `spawnHost`, `snapshotGlobalConfigs`, `formatReport`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

/** Hard ceiling of model calls per host and execution, retries included. No flag raises it. */
export const MAX_HEADLESS_CALLS = 3;
const MAX_EXTERNAL_ATTEMPTS = 2;
const DEFAULT_TIMEOUT_MS = 240_000;

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url));
export const AETHER_BIN = join(REPO_ROOT, 'dist', 'cli', 'bin.js');

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');
export const nonce = (label) => `AETHER-${label}-${randomBytes(4).toString('hex')}`;

export class CallBudgetExceeded extends Error {}

export function createCallBudget(host) {
  let used = 0;
  return {
    get used() {
      return used;
    },
    get left() {
      return MAX_HEADLESS_CALLS - used;
    },
    /** Call right before spawning. */
    take() {
      if (used >= MAX_HEADLESS_CALLS) {
        throw new CallBudgetExceeded(`${host}: no model call left (limit ${MAX_HEADLESS_CALLS})`);
      }
      used += 1;
      return used;
    },
  };
}

const HOST_ENV_RE = /^(CLAUDE.*|AI_AGENT|COPILOT_.*|GH_TOKEN|GITHUB_TOKEN|CODEX_(?!HOME$).*)$/i;

/** Environment for a host child process: no outer-agent markers, no tokens. */
export function cleanEnv(env = process.env, extra = {}) {
  const kept = Object.fromEntries(Object.entries(env).filter(([key]) => !HOST_ENV_RE.test(key)));
  return { ...kept, GIT_OPTIONAL_LOCKS: '0', ...extra };
}

/** Hook and settings files only; credential and account files are never opened. */
const GLOBAL_FILES = [
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.codex/hooks.json',
  '.copilot/settings.json',
  '.gemini/settings.json',
  '.gemini/config/hooks.json',
  '.gemini/antigravity-cli/settings.json',
];
const GLOBAL_DIRS = [
  { dir: '.codex/.hook-trust', match: () => true },
  { dir: '.copilot/hooks', match: () => true },
  { dir: '.gemini/config/plugins', nested: 'hooks.json' },
];

export function snapshotGlobalConfigs(home = homedir()) {
  const files = [...GLOBAL_FILES];
  for (const { dir, match, nested } of GLOBAL_DIRS) {
    const full = join(home, dir);
    if (!existsSync(full)) continue;
    for (const entry of readdirSync(full, { withFileTypes: true })) {
      if (nested && entry.isDirectory()) files.push(`${dir}/${entry.name}/${nested}`);
      else if (!nested && entry.isFile() && match(entry.name)) files.push(`${dir}/${entry.name}`);
    }
  }
  return Object.fromEntries(
    files.sort().map((file) => {
      const path = join(home, file);
      return [file, existsSync(path) ? sha256(readFileSync(path)) : 'ABSENT'];
    }),
  );
}

export function changedFiles(before, after) {
  const names = new Set([...Object.keys(before), ...Object.keys(after)]);
  return [...names].filter((name) => (before[name] ?? 'ABSENT') !== (after[name] ?? 'ABSENT')).sort();
}

/** Throwaway Git project outside the repository, with a space and a non-ASCII letter in its path. */
export function makeProject(host) {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), `aether e2e ${host} ç-`)));
  const git = spawnSync('git', ['init', '-q'], { cwd: root, env: cleanEnv() });
  if (git.status !== 0) throw new Error('git init failed');
  return root;
}

function writeProvider(root, name, body) {
  const dir = join(root, '.aether', 'providers');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), `${JSON.stringify(body, null, 2)}\n`);
}

const TASK_DIGEST = `sha256:${'1'.repeat(64)}`;

/** `revision` must be orderable (v1, v2, …). */
export function writeHandoff(root, scope, { objective, revision = 'v1' }) {
  writeProvider(root, 'handoff.json', {
    schema: 'themis.TaskHandoff/v3',
    task_id: 'T-E2E',
    revision,
    digest: `sha256:${sha256(`${revision}\n${objective}`)}`,
    scope,
    write_scope: ['./'],
    objective,
    acceptance_criteria: ['the run is observable'],
    layer_hint: 'L0',
  });
}

export function writeAuthorization(root, scope, { status, id }) {
  writeProvider(root, 'authorization.json', {
    schema: 'themis.TaskAuthorization/v3',
    authorization_id: id,
    task_id: 'T-E2E',
    task_revision_digest: TASK_DIGEST,
    scope,
    status,
    issued_at: new Date(Date.now() - 60_000).toISOString(),
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
  });
}

/** Runs the built CLI and returns its JSON report; throws with stderr on failure. */
export function aether(args, { cwd, env = cleanEnv() } = {}) {
  const run = spawnSync(process.execPath, [AETHER_BIN, ...args], {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60_000,
  });
  if (run.status !== 0) throw new Error(`aether ${args.join(' ')} exited ${run.status}: ${run.stderr}`);
  return JSON.parse(run.stdout);
}

export function hostInstall(host, root, { enforce = false, env } = {}) {
  const args = ['host', 'install', '--host', host, '--root', root, '--json'];
  return aether(enforce ? [...args, '--enforce'] : args, { cwd: root, ...(env ? { env } : {}) });
}

export function hostUninstall(host, root, { env } = {}) {
  return aether(['host', 'uninstall', '--host', host, '--root', root, '--json'], {
    cwd: root,
    ...(env ? { env } : {}),
  });
}

export function readTelemetry(root) {
  const path = join(root, '.aether', 'telemetry', 'hooks.ndjson');
  if (!existsSync(path)) return [];
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

export function queryDb(root, sql, ...params) {
  const path = join(root, '.aether', 'aether.db');
  if (!existsSync(path)) return [];
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(sql).all(...params);
  } finally {
    db.close();
  }
}

/** The stored original, as `aether output restore` returns it. */
export function restoreArtifact(root, scope, uri) {
  const report = aether(
    [
      'output', 'restore', uri,
      '--workspace', scope.workspace_id,
      '--project', scope.project_id,
      '--role', scope.role,
      '--db', join(root, '.aether', 'aether.db'),
      '--blob-dir', join(root, '.aether', 'blobs'),
      '--json',
    ],
    { cwd: root },
  );
  const content = Buffer.from(report.content, 'utf8');
  return { bytes: content.length, sha256: sha256(content) };
}

const CMD_UNSAFE_RE = /[&|<>^%!"\r\n]/;

/** No shell. `.cmd` shims only take plain arguments: send free text through `input`. */
export function spawnHost({ command, args, cwd, env, input, turns, turnDone, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const shim = /\.(cmd|bat)$/i.test(command);
  if (shim && [command, ...args].some((a) => CMD_UNSAFE_RE.test(a))) {
    return Promise.reject(new Error('argument not safe for a .cmd shim'));
  }
  return new Promise((done) => {
    const options = { cwd, env: env ?? cleanEnv(), windowsHide: true };
    const child = shim
      ? spawn(
          process.env.ComSpec ?? 'cmd.exe',
          ['/d', '/s', '/c', `""${command}" ${args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(' ')}"`],
          { ...options, windowsVerbatimArguments: true },
        )
      : spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // Only the tree of the process started here.
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f']);
      else child.kill('SIGKILL');
    }, timeoutMs);
    const pending = [...(turns ?? [])];
    let scanned = 0;
    child.stdout?.setEncoding('utf8').on('data', (chunk) => {
      stdout += chunk;
      if (!turns) return;
      for (let end = stdout.indexOf('\n', scanned); end >= 0; end = stdout.indexOf('\n', scanned)) {
        const line = stdout.slice(scanned, end);
        scanned = end + 1;
        if (!turnDone(line)) continue;
        if (pending.length > 0) child.stdin.write(pending.shift());
        else child.stdin.end();
      }
    });
    child.stderr?.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
    child.stdin?.on('error', () => {});
    if (turns) child.stdin?.write(pending.shift());
    else child.stdin?.end(input ?? '');
    const finish = (status) => {
      clearTimeout(timer);
      done({ status, stdout, stderr, timedOut });
    };
    child.on('error', (error) => {
      stderr += String(error.message);
      finish(null);
    });
    child.on('close', finish);
  });
}

const EXTERNAL_RE =
  /not logged in|\/login\b|authentication|unauthorized|invalid api key|\b(401|403|429|503|529)\b|quota|usage limit|credit balance|rate.?limit|overloaded|model [^\n]{0,60}(not available|unavailable|not found)|ECONNRESET|ENOTFOUND|ETIMEDOUT|ECONNREFUSED|network error|fetch failed|service unavailable/i;

/** A cut or unsaved delivery is Aether's failure even though the hook answered neutral. */
export const isAetherError = (record) =>
  record.effect === 'error' || /^(deadline|commit_failed)/.test(record.reason ?? '');

/**
 * An outside cause only counts when the call failed and Aether logged no error of its own.
 * `failureText` holds stderr and host error events only, never the model's general output.
 */
export function isExternalFailure({ failureText, telemetry }) {
  return (
    failureText !== '' &&
    EXTERNAL_RE.test(failureText) &&
    !telemetry.some(isAetherError)
  );
}

const defaultFailureText = (result) => (result.status === 0 ? '' : result.stderr);

async function runStep(step, ctx, budget) {
  const attempts = [];
  for (;;) {
    if (!step.free && budget.left === 0) {
      return { status: attempts.length > 0 ? attempts.at(-1).status : 'NOT_TESTED', attempts };
    }
    await step.before?.(ctx);
    const seen = readTelemetry(ctx.root).length;
    const spec = await step.invoke(ctx);
    if (!step.free) budget.take();
    const result = await ctx.exec(spec, { step: step.name, ctx });
    const telemetry = readTelemetry(ctx.root).slice(seen);
    const number = attempts.length + 1;
    const stem = join(ctx.logDir, `${step.name}-${number}`);
    writeFileSync(`${stem}.stdout.log`, result.stdout);
    writeFileSync(`${stem}.stderr.log`, result.stderr);
    writeFileSync(`${stem}.telemetry.ndjson`, telemetry.map((r) => `${JSON.stringify(r)}\n`).join(''));

    let performed = true;
    let checks = [];
    try {
      ({ performed = true, checks } = await step.verify(ctx, { ...result, telemetry }));
    } catch (error) {
      checks = [{ name: 'verification', ok: false, detail: String(error?.stack ?? error) }];
    }
    const errors = telemetry.filter(isAetherError);
    checks = [
      ...checks,
      { name: 'no Aether hook error', ok: errors.length === 0, detail: errors.map((r) => r.reason).join('; ') },
    ];
    const failureText = (step.failureText ?? defaultFailureText)(result);
    let status = 'FAIL';
    if (performed && checks.every((c) => c.ok)) status = 'PASS';
    else if (isExternalFailure({ failureText, telemetry })) status = 'EXTERNAL';
    else if (!performed && errors.length === 0) status = 'INCONCLUSIVE';
    attempts.push({ status, exit: result.status, timedOut: result.timedOut, checks, failureText });
    if (status !== 'EXTERNAL' || attempts.length >= MAX_EXTERNAL_ATTEMPTS) return { status, attempts };
  }
}

export async function runScenario(scenario, options = {}) {
  const { host, pilot = false } = scenario;
  const logDir =
    options.logDir ?? process.env.AETHER_E2E_LOG_DIR ?? mkdtempSync(join(tmpdir(), `aether-e2e-logs-${host}-`));
  mkdirSync(logDir, { recursive: true });
  const budget = createCallBudget(host);
  const globalBefore = snapshotGlobalConfigs(options.home);
  const root = makeProject(host);
  const ctx = { host, root, logDir, scope: null, store: {}, exec: options.exec ?? spawnHost };
  const steps = [];
  let version = 'UNKNOWN';
  let experimental = null;
  let error = null;
  try {
    version = await scenario.version(ctx);
    await scenario.prepare(ctx);
    for (const step of scenario.steps) {
      if (experimental !== null) {
        steps.push({ name: step.name, status: 'NOT_TESTED', attempts: [] });
        continue;
      }
      const outcome = await runStep(step, ctx, budget);
      steps.push({ name: step.name, ...outcome });
      const external = outcome.attempts.filter((a) => a.status === 'EXTERNAL');
      if (external.length >= MAX_EXTERNAL_ATTEMPTS && outcome.status === 'EXTERNAL') {
        experimental = external.at(-1).failureText.match(EXTERNAL_RE)?.[0] ?? 'external cause';
      }
    }
  } catch (caught) {
    error = String(caught?.stack ?? caught);
  } finally {
    if (existsSync(join(root, '.aether', 'telemetry'))) {
      cpSync(join(root, '.aether', 'telemetry'), join(logDir, 'telemetry'), { recursive: true, force: true });
    }
    try {
      await scenario.cleanup?.(ctx);
    } catch (caught) {
      error ??= `cleanup: ${String(caught?.stack ?? caught)}`;
    }
    if (!options.keepProject) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const globalChanges = changedFiles(globalBefore, snapshotGlobalConfigs(options.home));

  let status = 'PASS';
  const has = (value) => steps.some((s) => s.status === value);
  if (error !== null || globalChanges.length > 0 || has('FAIL') || steps.length === 0) status = 'FAIL';
  // The pilot is never experimental: it gates every other host.
  else if (experimental !== null) status = pilot ? 'FAIL' : 'EXPERIMENTAL';
  else if (has('INCONCLUSIVE') || has('EXTERNAL') || has('NOT_TESTED')) status = pilot ? 'FAIL' : 'INCONCLUSIVE';

  const report = {
    host,
    version,
    status,
    experimental: status === 'EXPERIMENTAL' ? { cause: experimental } : null,
    calls: budget.used,
    steps,
    globalChanges,
    error,
    logDir,
  };
  writeFileSync(join(logDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  appendFileSync(join(logDir, 'summary.log'), `${formatReport(report)}\n`);
  return report;
}

/** One line per check: host, version, event, proof, effect, result. */
export function formatReport(report) {
  const lines = [`${report.host} ${report.version}: ${report.status} (${report.calls} model call(s))`];
  for (const step of report.steps) {
    lines.push(`  ${step.name}: ${step.status}`);
    for (const check of step.attempts.at(-1)?.checks ?? []) {
      const cells = [check.event ?? '-', check.proof ?? '-', check.name, check.ok ? 'ok' : 'NOT OK'];
      lines.push(`    ${cells.join(' | ')}${check.ok || !check.detail ? '' : ` — ${check.detail}`}`);
    }
  }
  if (report.experimental) lines.push(`  experimental: ${report.experimental.cause}`);
  if (report.globalChanges.length > 0) lines.push(`  global files changed: ${report.globalChanges.join(', ')}`);
  if (report.error) lines.push(`  error: ${report.error}`);
  lines.push(`  logs: ${report.logDir}`);
  return lines.join('\n');
}
