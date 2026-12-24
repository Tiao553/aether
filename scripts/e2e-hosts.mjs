/**
 * Native E2E of the four hosts (`npm run e2e:hosts`; needs `npm run build`, never part of `verify`).
 *
 *   node scripts/e2e-hosts.mjs [--host <id>] [--log-dir <dir>]
 *   node scripts/e2e-hosts.mjs --install-proof [--host <id>]
 *
 * `claude` is the pilot and always runs first; the others run one at a time and only after it
 * passes. Each host runs once, so the ceiling of `runScenario` (3 model calls) holds per execution.
 * Every printed field comes from the `report.json` and telemetry the run wrote.
 *
 * `--install-proof` calls no host and no model: it runs the built `aether` in a temporary project,
 * with a fake home and an empty PATH, and compares the SHA-256 of the host configuration.
 */
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AETHER_BIN,
  MAX_HEADLESS_CALLS,
  REPO_ROOT,
  changedFiles,
  cleanEnv,
  runScenario,
  sha256,
  snapshotGlobalConfigs,
  spawnHost,
  writeHandoff,
} from './e2e/lib.mjs';

export const PILOT = 'claude';
export const HOSTS = [PILOT, 'codex', 'copilot', 'antigravity'];

const SCENARIOS = {
  claude: async () => (await import('./e2e/claude.mjs')).claudeScenario(),
  codex: async () => (await import('./e2e/codex.mjs')).codexScenario(),
  copilot: async () => (await import('./e2e/copilot.mjs')).copilotScenario(),
  antigravity: async () => (await import('./e2e/antigravity.mjs')).antigravityScenario(),
};

/* ---------------------------------------------------------------- isolated `aether` sandbox */

const HOME_VARS = { CLAUDE_CONFIG_DIR: '.claude', CODEX_HOME: '.codex', COPILOT_HOME: '.copilot' };

/** Fake home, no host markers and an empty PATH: the installer finds no host binary to run. */
export function isolatedEnv(home) {
  const env = Object.fromEntries(Object.entries(cleanEnv()).filter(([key]) => !/^path$/i.test(key)));
  env.PATH = '';
  env.HOME = home;
  env.USERPROFILE = home;
  for (const [name, dir] of Object.entries(HOME_VARS)) env[name] = join(home, dir);
  return env;
}

/** A temporary project outside the repository and the built CLI wired to it. */
export function hostSandbox(host, { bin = AETHER_BIN } = {}) {
  const base = realpathSync.native(mkdtempSync(join(tmpdir(), `aether host ${host} ç-`)));
  const root = join(base, 'project');
  const home = join(base, 'home');
  mkdirSync(root);
  mkdirSync(home);
  const env = isolatedEnv(home);
  const run = (args, input) =>
    spawnSync(process.execPath, [bin, ...args], { cwd: root, env, input, encoding: 'utf8', timeout: 60_000 });
  const json = (args) => {
    const result = run(args);
    if (result.status !== 0 || result.stderr !== '') {
      throw new Error(`aether ${args.join(' ')} exited ${result.status}: ${result.stderr}`);
    }
    return JSON.parse(result.stdout);
  };
  return {
    base,
    root,
    home,
    env,
    run,
    json,
    cleanup: () => rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }),
  };
}

/** Captured `session.start` payload of each host and the event flag its installed command passes. */
const SESSION_START = {
  claude: { fixture: 'claude/2.1.358/SessionStart.startup.stdin.json', extra: [] },
  codex: { fixture: 'codex/0.172.0/SessionStart.stdin.json', extra: [] },
  copilot: { fixture: 'copilot/1.0.129/sessionStart.stdin.json', extra: ['--event', 'sessionStart'] },
  antigravity: { fixture: 'antigravity/1.5.32/SessionStart.stdin.json', extra: ['--event', 'SessionStart'] },
};

/**
 * A project with the hooks installed and one provider file, plus the `hook run` call a host would
 * make at session start. The answer must carry `code`. The caller runs it and calls `box.cleanup()`.
 */
export function hookFixtureCall(host, { bin = AETHER_BIN } = {}) {
  const box = hostSandbox(host, { bin });
  const installed = box.json(['host', 'install', '--host', host, '--root', box.root, '--json']);
  const code = `AETHER-SMOKE-${host}`;
  writeHandoff(box.root, installed.scope, { objective: `The project code word is ${code}.` });
  const { fixture, extra } = SESSION_START[host];
  return {
    box,
    code,
    args: ['hook', 'run', '--host', host, '--root', box.root, ...extra],
    input: readFileSync(join(REPO_ROOT, 'tests', 'fixtures', 'hosts', ...fixture.split('/')), 'utf8'),
  };
}

/* ---------------------------------------------------------------- install proof */

const MARKER = 'third-party-marker';
const echo = `echo ${MARKER}`;

/** A configuration somebody else wrote, at the very file Aether edits. */
const THIRD_PARTY = {
  claude: {
    permissions: { allow: ['Bash(ls:*)'] },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: echo }] }] },
  },
  codex: { hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: echo, timeout: 5 }] }] } },
  copilot: { version: 1, hooks: { preToolUse: [{ type: 'command', bash: echo, powershell: echo }] } },
  antigravity: { 'third-party': { SessionStart: [{ type: 'command', command: echo, timeout: 5 }] } },
};

/** Every value of `part` is still in `whole`; arrays may have gained items. */
function contains(whole, part) {
  if (Array.isArray(part)) {
    return Array.isArray(whole) && part.every((item) => whole.some((other) => contains(other, item)));
  }
  if (part !== null && typeof part === 'object') {
    return whole !== null && typeof whole === 'object' && Object.keys(part).every((k) => contains(whole[k], part[k]));
  }
  return whole === part;
}

/** plan writes nothing, install twice keeps the bytes, uninstall gives the original back. */
export function installProof(host, { bin = AETHER_BIN } = {}) {
  const box = hostSandbox(host, { bin });
  const digest = (path) => (existsSync(path) ? sha256(readFileSync(path)) : 'ABSENT');
  const command = (name) => box.json(['host', name, '--host', host, '--root', box.root, '--json']);
  try {
    const { target, manifest_path: manifest } = command('plan');
    if (relative(box.root, target).startsWith('..')) throw new Error(`target outside the project: ${target}`);
    mkdirSync(dirname(target), { recursive: true });
    // Tabs, CRLF and no final newline: a re-serialized file would not match.
    writeFileSync(target, JSON.stringify(THIRD_PARTY[host], null, '\t').replaceAll('\n', '\r\n'));
    const before = digest(target);
    command('plan');
    const planWroteNothing = digest(target) === before && !existsSync(manifest);

    command('install');
    const installed = digest(target);
    const preserved = contains(JSON.parse(readFileSync(target, 'utf8')), THIRD_PARTY[host]);
    const manifestBefore = digest(manifest);
    const again = command('install');
    const reinstalled = digest(target);
    const idempotent = again.action === 'none' && reinstalled === installed && digest(manifest) === manifestBefore;

    command('uninstall');
    const after = digest(target);
    const ok = planWroteNothing && installed !== before && preserved && idempotent && after === before;
    return { host, ok, before, installed, reinstalled, after, preserved, idempotent, planWroteNothing };
  } catch (error) {
    return { host, ok: false, error: String(error?.message ?? error) };
  } finally {
    box.cleanup();
  }
}

export function formatProof(proof) {
  if (proof.error) return `${proof.host} | install-proof | FAIL | ${proof.error}`;
  return [
    proof.host,
    'install-proof',
    `before=${proof.before}`,
    `installed=${proof.installed}`,
    `reinstalled=${proof.reinstalled}`,
    `uninstalled=${proof.after}`,
    `plan-writes-nothing=${proof.planWroteNothing ? 'yes' : 'NO'}`,
    `reinstall-no-op=${proof.idempotent ? 'yes' : 'NO'}`,
    `third-party-preserved=${proof.preserved ? 'yes' : 'NO'}`,
    proof.ok ? 'PASS' : 'FAIL',
  ].join(' | ');
}

/* ---------------------------------------------------------------- repository guard */

/** Aether hook entries inside the repository itself (they would act on whoever works on it). */
export function repositoryHooks(repoRoot = REPO_ROOT) {
  const files = ['.claude/settings.json', '.claude/settings.local.json', '.codex/hooks.json', '.agents/hooks.json'];
  const copilot = join(repoRoot, '.github', 'hooks');
  if (existsSync(copilot)) {
    files.push(...readdirSync(copilot).filter((f) => f.endsWith('.json')).map((f) => `.github/hooks/${f}`));
  }
  const found = files.filter((file) => {
    const path = join(repoRoot, file);
    if (!existsSync(path)) return false;
    let text = readFileSync(path, 'utf8');
    try {
      const document = JSON.parse(text);
      // Permission rules may quote the command; only hook definitions count.
      text = JSON.stringify(file.startsWith('.agents/') ? document : (document.hooks ?? {}));
    } catch {
      // Unreadable JSON is judged by its raw text.
    }
    return /hook["',\s]+run["',\s]+--host/.test(text);
  });
  if (existsSync(join(repoRoot, '.aether', 'hosts'))) found.push('.aether/hosts');
  return found;
}

/* ---------------------------------------------------------------- orchestration */

const readLines = (path) =>
  readFileSync(path, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));

/** `event=effect` pairs the hooks of this host recorded, from the step logs next to report.json. */
function observedEffects(host, report) {
  const effects = new Map();
  for (const step of report.steps) {
    step.attempts.forEach((_, index) => {
      const path = join(report.logDir, `${step.name}-${index + 1}.telemetry.ndjson`);
      if (!existsSync(path)) return;
      for (const record of readLines(path)) {
        if (record.host !== host || !record.event) continue;
        effects.set(record.event, (effects.get(record.event) ?? new Set()).add(record.effect));
      }
    });
  }
  return [...effects].map(([event, set]) => `${event}=${[...set].sort().join('+')}`).sort();
}

/** One line per host, built only from report.json and the telemetry logs. */
export function hostLine(host, report) {
  const checks = report.steps.flatMap((s) => s.attempts.at(-1)?.checks ?? []);
  const events = new Map();
  for (const check of checks) {
    if (!check.event) continue;
    events.set(check.event, (events.get(check.event) ?? new Set()).add(check.proof ?? 'unlabelled'));
  }
  const tested = [...events].map(([event, proofs]) => `${event}[${[...proofs].sort().join('+')}]`).sort();
  const failed = checks.filter((c) => !c.ok);
  const result = report.status === 'EXPERIMENTAL' ? `experimental: ${report.experimental.cause}` : report.status;
  return [
    host,
    `version ${report.version}`,
    `events: ${tested.join(', ') || 'none'}`,
    `effects: ${observedEffects(host, report).join(', ') || 'none'}`,
    `checks ${checks.length - failed.length}/${checks.length}${failed.length > 0 ? ` (failed: ${failed.map((c) => c.name).join('; ')})` : ''}`,
    `model calls ${report.calls}/${MAX_HEADLESS_CALLS}`,
    result,
  ].join(' | ');
}

/** An experimental host is accepted only with a step that failed outside Aether twice. */
export function accepted(host, report) {
  if (report.status === 'PASS') return true;
  if (host === PILOT || report.status !== 'EXPERIMENTAL' || !report.experimental?.cause) return false;
  return report.steps.some((s) => s.attempts.filter((a) => a.status === 'EXTERNAL').length >= 2);
}

function assertOutsideRepository(dir, repoRoot) {
  const rel = relative(repoRoot, dir);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`--log-dir must be outside the repository: ${dir}`);
  }
}

/** The pilot is always part of a model run: nothing else may start before it passes. */
export function plannedHosts(host) {
  if (host === undefined) return [...HOSTS];
  if (!HOSTS.includes(host)) throw new Error(`--host must be one of: ${HOSTS.join(', ')}`);
  return host === PILOT ? [PILOT] : [PILOT, host];
}

/**
 * `options`: `host`, `logDir`, and for tests `scenarios`, `exec`, `home`, `repoRoot`, `proof`,
 * `print`. Returns `{ exitCode, summary }`.
 */
export async function runHosts(options = {}) {
  const {
    scenarios = SCENARIOS,
    exec = spawnHost,
    proof = installProof,
    print = (line) => console.log(line),
    repoRoot = REPO_ROOT,
    home,
  } = options;
  const hosts = plannedHosts(options.host);
  const logDir = resolve(options.logDir ?? mkdtempSync(join(tmpdir(), 'aether-e2e-hosts-')));
  assertOutsideRepository(logDir, repoRoot);
  mkdirSync(logDir, { recursive: true });

  const before = snapshotGlobalConfigs(home);
  const results = [];
  let pilotPassed = false;
  for (const host of hosts) {
    const installed = proof(host);
    if (host !== PILOT && !pilotPassed) {
      const line = `${host} | NOT_TESTED: the ${PILOT} pilot did not pass | model calls 0/${MAX_HEADLESS_CALLS}`;
      print(line);
      print(formatProof(installed));
      results.push({ host, status: 'NOT_TESTED', ok: false, calls: 0, line, installProof: installed });
      continue;
    }
    const hostDir = join(logDir, host);
    // A report left by an earlier run must never be read as this one.
    rmSync(join(hostDir, 'report.json'), { force: true });
    let line;
    let status = 'FAIL';
    let ok = false;
    let calls = 0;
    try {
      await runScenario(await scenarios[host](), { exec, logDir: hostDir, ...(home ? { home } : {}) });
      const report = JSON.parse(readFileSync(join(hostDir, 'report.json'), 'utf8'));
      status = report.status;
      calls = report.calls;
      line = hostLine(host, report);
      ok = accepted(host, report) && calls <= MAX_HEADLESS_CALLS;
      if (report.error) line += ` | error: ${report.error.split('\n')[0]}`;
    } catch (error) {
      line = `${host} | FAIL: ${String(error?.message ?? error)}`;
    }
    print(line);
    print(formatProof(installed));
    results.push({ host, status, ok, calls, line, installProof: installed, logDir: hostDir });
    if (host === PILOT) pilotPassed = status === 'PASS';
  }

  const after = snapshotGlobalConfigs(home);
  const changed = changedFiles(before, after);
  print('global hook and settings files, SHA-256 before -> after:');
  for (const file of Object.keys({ ...before, ...after }).sort()) {
    const [a, b] = [before[file] ?? 'ABSENT', after[file] ?? 'ABSENT'];
    print(`  ${file}: ${a} -> ${b} ${a === b ? 'equal' : 'CHANGED'}`);
  }
  const inRepository = repositoryHooks(repoRoot);
  print(`Aether hooks inside the repository: ${inRepository.join(', ') || 'none'}`);

  const exitCode =
    results.every((r) => r.ok && r.installProof.ok) && changed.length === 0 && inRepository.length === 0 ? 0 : 1;
  const summary = { exitCode, hosts: results, globalBefore: before, globalAfter: after, changed, inRepository };
  writeFileSync(join(logDir, 'summary.json'), `${JSON.stringify(summary, null, 2)}\n`);
  print(`logs: ${logDir}`);
  return { exitCode, summary };
}

export function parseArgs(argv) {
  const options = { installProof: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--install-proof') options.installProof = true;
    else if ((flag === '--host' || flag === '--log-dir') && argv[i + 1] !== undefined) {
      options[flag === '--host' ? 'host' : 'logDir'] = argv[(i += 1)];
    } else throw new Error(`unknown or incomplete argument: ${flag}`);
  }
  if (options.host !== undefined && !HOSTS.includes(options.host)) {
    throw new Error(`--host must be one of: ${HOSTS.join(', ')}`);
  }
  return options;
}

async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
    if (!existsSync(AETHER_BIN)) throw new Error('dist/ is missing: run `npm run build` first');
  } catch (error) {
    console.error(String(error.message));
    return 2;
  }
  if (options.installProof) {
    const proofs = (options.host ? [options.host] : HOSTS).map((host) => installProof(host));
    for (const proof of proofs) console.log(formatProof(proof));
    return proofs.every((p) => p.ok) ? 0 : 1;
  }
  try {
    return (await runHosts(options)).exitCode;
  } catch (error) {
    console.error(String(error.message));
    return 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
