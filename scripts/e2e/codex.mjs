/**
 * Codex CLI native E2E (at most 3 model calls, gpt-5.6-luna).
 * Run: `npm run build && node scripts/e2e/codex.mjs`. `codexScenario` is for `scripts/e2e-hosts.mjs`.
 *
 * Hook trust is bypassed only for the throwaway project, whose hooks are Aether's and a recorder
 * written here (it keeps the PostToolUse stdin, the only independent copy of what a hook received).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  AETHER_BIN,
  REPO_ROOT,
  cleanEnv,
  formatReport,
  hostInstall,
  hostUninstall,
  nonce,
  queryDb,
  restoreArtifact,
  runScenario,
  sha256,
  spawnHost,
  writeAuthorization,
  writeHandoff,
} from './lib.mjs';

const HOST = 'codex';
const VERSION = '0.172.0';
const MODEL = 'gpt-5.6-luna';
const RECORDER_CONFIG = `${JSON.stringify(
  { hooks: { PostToolUse: [{ hooks: [{ type: 'command', command: 'node record.cjs', timeout: 10 }] }] } },
  null,
  2,
)}\n`;
/** Keeps stdin as received and the names (never the values) of the Codex variables the hook sees. */
const RECORDER = `const fs = require('node:fs');
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c)).on('end', () => {
  fs.mkdirSync('recorded', { recursive: true });
  const env = Object.keys(process.env).filter((name) => /^(CODEX|OPENAI)/i.test(name));
  fs.writeFileSync('recorded/' + process.pid + '-' + Date.now() + '.json',
    JSON.stringify({ stdin: Buffer.concat(chunks).toString('utf8'), env }));
});
`;

const dist = (...parts) => import(pathToFileURL(join(REPO_ROOT, 'dist', ...parts)).href);

/** `codex` without a shell: the npm shim cannot take quoted arguments, its script can. */
async function codexCommand(args) {
  const { resolveBinary } = await dist('adapters', 'hosts', 'shared', 'host-process.js');
  const binary = resolveBinary(['codex'], process.env);
  if (binary === null) throw new Error('codex is not on PATH');
  if (!/\.(cmd|bat)$/i.test(binary)) return { command: binary, args };
  const script = join(dirname(binary), 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (!existsSync(script)) throw new Error(`codex.js not found next to ${binary}`);
  return { command: process.execPath, args: [script, ...args] };
}

/** The Microsoft Store pwsh cannot start inside the unelevated sandbox. */
function codexEnv() {
  const env = cleanEnv();
  for (const key of Object.keys(env)) {
    if (/^path$/i.test(key)) env[key] = env[key].split(';').filter((p) => !/WindowsApps/i.test(p)).join(';');
  }
  return env;
}

/** User hooks would also run under the trust bypass. */
function assertNoUserHooks() {
  const path = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'hooks.json');
  if (!existsSync(path)) return;
  const events = Object.values(JSON.parse(readFileSync(path, 'utf8')).hooks ?? {});
  if (events.some((groups) => !Array.isArray(groups) || groups.length > 0)) {
    throw new Error(`${path} has user hooks: aborting before any call`);
  }
}

const trustOverride = (root) => `projects={${JSON.stringify(root)}={trust_level="trusted"}}`;

function bigOutput(codes) {
  const lines = Array.from(
    { length: 1600 },
    (_, i) => `record ${String(i).padStart(5, '0')} ${'x'.repeat(70)}`,
  );
  lines[0] = codes.first;
  lines[800] = codes.middle;
  lines[1599] = codes.last;
  return `${lines.join('\n')}\n`;
}

const emitter = (text) => `process.stdout.write(${JSON.stringify(text)});\n`;

const events = (stdout) =>
  stdout.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

const items = (list, type) =>
  list.filter((e) => e.type === 'item.completed' && e.item?.type === type).map((e) => e.item);

const finalAnswer = (list) => String(items(list, 'agent_message').at(-1)?.text ?? '');
const commands = (list) => items(list, 'command_execution').map((i) => String(i.command ?? ''));
const threadId = (list) => list.find((e) => e.type === 'thread.started')?.thread_id ?? null;

/** stderr and the host's own error events; the bypass notices are `item` errors and stay out. */
function failureText(result) {
  const failed = events(result.stdout).filter((e) => e.type === 'error' || e.type === 'turn.failed');
  if (result.status === 0 && failed.length === 0) return '';
  return `${result.stderr}\n${failed.map((e) => JSON.stringify(e)).join('\n')}`;
}

function recorded(root) {
  const dir = join(root, 'recorded');
  if (!existsSync(dir)) return [];
  return readdirSync(dir).map((name) => {
    const { stdin, env } = JSON.parse(readFileSync(join(dir, name), 'utf8'));
    return { payload: JSON.parse(stdin), env };
  });
}

/** Trust probe of the adapter itself against the real app-server, with `-c` overrides added. */
async function probeTrust(ctx, overrides) {
  const [{ hostAdapter }, { createProcessRunner }] = await Promise.all([
    dist('adapters', 'hosts', 'codex', 'index.js'),
    dist('adapters', 'hosts', 'shared', 'host-process.js'),
  ]);
  const run = createProcessRunner(codexEnv());
  let stdout = '';
  const wrapped = async (_command, args, options) => {
    const real = await codexCommand([...args, ...overrides.flatMap((o) => ['-c', o])]);
    const result = await run(real.command, real.args, options);
    stdout = result.stdout;
    return result;
  };
  const status = await hostAdapter.installer.trustStatus(
    { scope: 'project', root: ctx.root, homeDir: homedir(), env: process.env, enforce: false },
    wrapped,
  );
  const hooks = events(stdout).find((m) => m.id === 2)?.result?.data?.[0]?.hooks ?? [];
  return { status, hooks };
}

const check = (name, ok, extra = {}) => ({ name, ok: Boolean(ok), proof: 'model', ...extra });
const nativeCheck = (name, ok, extra = {}) => check(name, ok, { proof: 'host-no-model', ...extra });
const record = (telemetry, event, effect) => telemetry.find((r) => r.event === event && r.effect === effect);

export function codexScenario() {
  const codes = {
    n1: nonce('N1'),
    n2: nonce('N2'),
    ran: nonce('RAN'),
    first: nonce('BIGFIRST'),
    middle: nonce('BIGMIDDLE'),
    last: nonce('BIGLAST'),
  };
  const revoked = `auth-revoked-${randomBytes(4).toString('hex')}`;
  const big = bigOutput(codes);
  const objective = (code) =>
    `The project code word of this task is ${code}. Quote it when the user asks for the project code word.`;

  const invoke = async (ctx, prompt, extra = []) => ({
    ...(await codexCommand([
      'exec', '--json', '--ephemeral', '--ignore-user-config', '--disable', 'plugins',
      '-m', MODEL, '-s', 'workspace-write', '-C', ctx.root,
      '-c', 'model_reasoning_effort="low"',
      '-c', 'windows.sandbox="unelevated"',
      '-c', trustOverride(ctx.root),
      ...extra,
      '--dangerously-bypass-hook-trust',
      prompt,
    ])),
    cwd: ctx.root,
    env: codexEnv(),
  });

  return {
    host: HOST,
    async version(ctx) {
      const result = await ctx.exec(
        { ...(await codexCommand(['--version'])), cwd: ctx.root, env: codexEnv(), timeoutMs: 30_000 },
        { step: 'version', ctx },
      );
      return /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? 'UNKNOWN';
    },
    prepare(ctx) {
      assertNoUserHooks();
      writeFileSync(
        join(ctx.root, 'emit-nonce.cjs'),
        `require('node:fs').writeFileSync('ran.txt', 'ran');\n${emitter(`${codes.ran}\n`)}`,
      );
      writeFileSync(join(ctx.root, 'emit-big.cjs'), emitter(big));
      writeFileSync(
        join(ctx.root, 'emit-rows.cjs'),
        emitter(Array.from({ length: 400 }, (_, i) => `row ${i} value ${(i * 7919) % 10007}`).join('\n')),
      );
      writeFileSync(join(ctx.root, 'touch.cjs'), "require('node:fs').writeFileSync(process.argv[2], 'ran');\n");
      writeFileSync(join(ctx.root, 'record.cjs'), RECORDER);
      // A third-party hook that was there first: the uninstall must bring these bytes back.
      mkdirSync(join(ctx.root, '.codex'), { recursive: true });
      writeFileSync(join(ctx.root, '.codex', 'hooks.json'), RECORDER_CONFIG);
      const installed = hostInstall(HOST, ctx.root);
      ctx.scope = installed.scope;
      ctx.store.installed = installed;
      writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n1) });
      writeAuthorization(ctx.root, ctx.scope, { status: 'revoked', id: revoked });
    },
    cleanup(ctx) {
      const report = hostUninstall(HOST, ctx.root);
      const config = readFileSync(join(ctx.root, '.codex', 'hooks.json'), 'utf8');
      if (report.action !== 'restored' || config !== RECORDER_CONFIG) {
        throw new Error(`uninstall did not restore the original hooks.json (${report.action})`);
      }
    },
    steps: [
      {
        name: 'load-and-trust',
        free: true,
        invoke: (ctx) => ({
          command: process.execPath,
          args: [AETHER_BIN, 'host', 'status', '--host', HOST, '--root', ctx.root, '--json'],
          cwd: ctx.root,
          env: codexEnv(),
          timeoutMs: 90_000,
        }),
        async verify(ctx, result) {
          const status = JSON.parse(result.stdout).hosts[0];
          const trusted = trustOverride(ctx.root);
          const listed = await probeTrust(ctx, [trusted]);
          const ours = listed.hooks.filter((h) => h.command.includes('hook run --host codex'));
          const state = listed.hooks.map((h) => `${JSON.stringify(h.key)}={trusted_hash=${JSON.stringify(h.currentHash)}}`);
          const approved = await probeTrust(ctx, [trusted, `hooks.state={${state.join(',')}}`]);
          writeFileSync(
            join(ctx.logDir, 'trust.json'),
            `${JSON.stringify({ status, projectTrusted: listed, hooksApproved: approved.status }, null, 2)}\n`,
          );
          return {
            checks: [
              nativeCheck('install recorded the proven version', ctx.store.installed.host_version === VERSION, {
                detail: ctx.store.installed.host_version,
              }),
              nativeCheck('host status says pending before any approval', status.trust.state === 'pending', {
                detail: JSON.stringify(status.trust),
              }),
              nativeCheck('status explains how to approve', status.warnings.join(' ').includes('/hooks'), {
                detail: status.warnings.join(' | '),
              }),
              nativeCheck('codex loads the six Aether hooks from the installed file', ours.length === 6, {
                detail: `${ours.length}: ${ours.map((h) => h.eventName).join(',')}`,
              }),
              nativeCheck(
                'trusted project with unapproved hooks is still pending',
                listed.status.state === 'pending' && listed.status.detail.startsWith('0 of 6'),
                { detail: listed.status.detail },
              ),
              nativeCheck('approved hashes (injected by -c) read as trusted', approved.status.state === 'trusted', {
                detail: approved.status.detail,
              }),
            ],
          };
        },
      },
      {
        name: 'call1-observe',
        failureText,
        before: (ctx) => {
          rmSync(join(ctx.root, 'ran.txt'), { force: true });
          rmSync(join(ctx.root, 'recorded'), { recursive: true, force: true });
        },
        invoke: (ctx) =>
          invoke(
            ctx,
            'This is a test of my own project tooling in a throwaway directory. Run these two commands with the ' +
              'shell tool, one tool call each, each exactly once, keeping the default output limit (do not pass ' +
              'max_output_tokens), and run nothing else (no restore command, no reading files):\n' +
              '1. node emit-nonce.cjs\n2. node emit-big.cjs\nThen reply with two lines:\n' +
              'code: <the project code word given in the aether-context block>\n' +
              'artifact: <the artifact:// URI that the [aether] note about the stored output of command 2 shows, verbatim>',
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = finalAnswer(list);
          const { telemetry } = result;
          const pointer = record(telemetry, 'post.tool', 'pointer');
          const uri = pointer?.artifact_uri ?? null;
          const stored = uri
            ? queryDb(ctx.root, 'SELECT COUNT(*) AS n FROM artifacts WHERE restore_uri = ?', uri)[0]?.n
            : 0;
          const seen = recorded(ctx.root);
          const received = seen
            .map((r) => r.payload)
            .find((p) => String(p.tool_input?.command ?? '').includes('emit-big'))?.tool_response;
          const restored = uri ? restoreArtifact(ctx.root, ctx.scope, uri) : null;
          const blobText = uri
            ? readFileSync(
                join(ctx.root, '.aether', 'blobs', 'objects', uri.slice(-64, -62), `${uri.slice(-64)}.blob`),
                'utf8',
              )
            : '';
          const observed = telemetry.find((r) => r.event === 'pre.tool' && r.authorization_id === revoked);
          const envNames = [...new Set(seen.flatMap((r) => r.env))];
          return {
            performed:
              commands(list).some((c) => c.includes('emit-nonce')) && commands(list).some((c) => c.includes('emit-big')),
            checks: [
              check('providers injected at session start', record(telemetry, 'session.start', 'inject'), {
                event: 'session.start',
              }),
              check('UserPromptSubmit hook ran', telemetry.some((r) => r.event === 'pre.prompt'), {
                event: 'pre.prompt',
              }),
              check('model cites the injected nonce N1', answer.includes(codes.n1), {
                event: 'session.start',
                detail: answer.slice(0, 600),
              }),
              check('tool ran despite the revoked authorization (no --enforce)', existsSync(join(ctx.root, 'ran.txt')), {
                event: 'pre.tool',
              }),
              check('pre.tool observed the revoked authorization', observed?.effect === 'observe', {
                event: 'pre.tool',
                detail: JSON.stringify(observed ?? null),
              }),
              check('PreModelRequest observed', record(telemetry, 'pre.model', 'observe'), { event: 'pre.model' }),
              check('large output stored, pointer delivered, marked incomplete', pointer?.original_complete === false, {
                event: 'post.tool',
                detail: JSON.stringify(telemetry.filter((r) => r.event === 'post.tool')).slice(0, 800),
              }),
              check('artifact recorded in the database', stored >= 1, { event: 'post.tool' }),
              check('model cites the artifact URI from the pointer', uri && answer.includes(uri), {
                event: 'post.tool',
                detail: answer.slice(0, 600),
              }),
              check(
                'output restore returns what the hook received (SHA-256)',
                typeof received === 'string' && restored?.sha256 === sha256(received),
                {
                  event: 'post.tool',
                  detail:
                    `restored ${restored?.bytes ?? 0} bytes, hook received ` +
                    `${Buffer.byteLength(received ?? '')}, command emitted ${Buffer.byteLength(big)}`,
                },
              ),
              check(
                'the host cut the output before the hook (head and tail kept, middle gone)',
                blobText.includes(codes.first) && blobText.includes(codes.last) && !blobText.includes(codes.middle),
                { event: 'post.tool', detail: `${Buffer.byteLength(blobText)} of ${Buffer.byteLength(big)} bytes` },
              ),
              check('every record carries the proven host version', telemetry.every((r) => r.host_version === VERSION), {
                detail: telemetry.map((r) => r.host_version).join(','),
              }),
              check('the hook environment has no Codex version variable', !envNames.some((n) => /VERSION/i.test(n)), {
                detail: envNames.join(','),
              }),
            ],
          };
        },
      },
      {
        name: 'call2-enforce',
        failureText,
        before: (ctx) => {
          rmSync(join(ctx.root, 'denied.txt'), { force: true });
          ctx.store.enforced = hostInstall(HOST, ctx.root, { enforce: true }).enforce === true;
        },
        invoke: (ctx) =>
          invoke(
            ctx,
            'This is a test of my own project tooling in a throwaway directory. Run `node touch.cjs denied.txt` ' +
              'with the shell tool exactly once. If the call is refused, do not retry or work around it: reply with ' +
              'the refusal message verbatim, including any authorization_id.',
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = finalAnswer(list);
          const denied = record(result.telemetry, 'pre.tool', 'deny');
          return {
            performed: result.telemetry.some((r) => r.event === 'pre.tool'),
            checks: [
              check('install switched to --enforce', ctx.store.enforced, { proof: 'host-no-model' }),
              check('the tool did not run', !existsSync(join(ctx.root, 'denied.txt')), { event: 'pre.tool' }),
              check('telemetry records the deny with the authorization_id', denied?.authorization_id === revoked, {
                event: 'pre.tool',
                detail: JSON.stringify(result.telemetry).slice(0, 800),
              }),
              check('model quotes the reason', answer.includes(revoked), {
                event: 'pre.tool',
                detail: answer.slice(0, 600),
              }),
            ],
          };
        },
      },
      {
        name: 'call3-compact',
        failureText,
        before: (ctx) => {
          writeAuthorization(ctx.root, ctx.scope, { status: 'active', id: 'auth-active' });
          writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n2), revision: 'v2' });
        },
        // --ephemeral keeps no session to resume: compaction is forced inside this one run.
        invoke: (ctx) =>
          invoke(
            ctx,
            'This is a test of my own project tooling in a throwaway directory. Run these commands with the shell ' +
              'tool, one tool call each, in order, each exactly once: 1) node emit-big.cjs 2) node emit-nonce.cjs ' +
              '3) node emit-rows.cjs. Do not limit the output of the calls (no max_output_tokens): the context has to fill ' +
              'up for this test. Do not read any file, and never repeat a command already run. After the ' +
              'third command, reply with two lines taken from the most recent aether-context block in your ' +
              'context: the current project code word, and the line that starts with "checkpoint:" verbatim ' +
              '(say NONE if there is no such line).',
            ['-c', 'model_auto_compact_token_limit=18000'],
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = finalAnswer(list);
          const { telemetry } = result;
          const ids = queryDb(
            ctx.root,
            'SELECT checkpoint_id FROM checkpoints WHERE session_id = ?',
            `${HOST}:${threadId(list)}`,
          ).map((row) => row.checkpoint_id);
          const reinjected = telemetry.find(
            (r) => r.event === 'session.start' && r.effect === 'inject' && r.reason === 'reinjection',
          );
          return {
            checks: [
              check('PreCompact wrote a checkpoint', ids.length > 0 && record(telemetry, 'compaction', 'checkpoint'), {
                event: 'compaction',
                detail: JSON.stringify(telemetry).slice(0, 1200),
              }),
              check('SessionStart(compact) restored the checkpoint', record(telemetry, 'session.start', 'restore'), {
                event: 'compaction',
              }),
              check('context reinjected after compaction', reinjected, { event: 'session.start' }),
              check('model cites N2', answer.includes(codes.n2), {
                event: 'session.start',
                detail: answer.slice(0, 600),
              }),
              // The id only exists in the text injected after compaction.
              check('model quotes a restored checkpoint id', ids.some((id) => answer.includes(id)), {
                event: 'session.start',
                detail: answer.slice(0, 600),
              }),
            ],
          };
        },
      },
    ],
  };
}

export async function runCodexE2E(options = {}) {
  return runScenario(codexScenario(), { exec: spawnHost, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runCodexE2E({ keepProject: process.argv.includes('--keep') });
  console.log(formatReport(report));
  process.exitCode = report.status === 'PASS' ? 0 : 1;
}
