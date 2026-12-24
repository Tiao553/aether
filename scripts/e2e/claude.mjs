/**
 * Claude Code native E2E (at most 3 model calls, haiku). Run: `npm run build && node scripts/e2e/claude.mjs`.
 * `claudeScenario` is the export `scripts/e2e-hosts.mjs` runs first, as the pilot.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  REPO_ROOT,
  cleanEnv,
  formatReport,
  hostInstall,
  hostUninstall,
  nonce,
  queryDb,
  readTelemetry,
  restoreArtifact,
  runScenario,
  sha256,
  spawnHost,
  writeAuthorization,
  writeHandoff,
} from './lib.mjs';

const HOST = 'claude';
const MODEL = 'haiku';
const ISOLATION = ['--setting-sources', 'project,local', '--strict-mcp-config', '--model', MODEL];
const HEADLESS = [
  '-p', '--output-format', 'stream-json', '--verbose', '--include-hook-events',
  ...ISOLATION,
  '--tools', 'Bash,Read', '--allowedTools', 'Bash,Read',
];

async function claudeBinary() {
  const { resolveBinary } = await import(
    pathToFileURL(join(REPO_ROOT, 'dist', 'adapters', 'hosts', 'shared', 'host-process.js')).href
  );
  const binary = resolveBinary(['claude'], process.env);
  if (binary === null) throw new Error('claude is not on PATH');
  return binary;
}

const emitter = (text) => `process.stdout.write(${JSON.stringify(text)});\n`;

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

const events = (stdout) =>
  stdout.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

const blocks = (list, type) =>
  list.flatMap((e) => (Array.isArray(e.message?.content) ? e.message.content : [])).filter((b) => b.type === type);

/** Final answers of the run (stream-json input yields one per message). */
const answers = (list) => list.filter((e) => e.type === 'result').map((e) => String(e.result ?? '')).join('\n');

const sessionId = (list) => list.find((e) => typeof e.session_id === 'string')?.session_id ?? null;

const toolCommands = (list) => blocks(list, 'tool_use').map((b) => String(b.input?.command ?? ''));

const toolResults = (list) =>
  blocks(list, 'tool_result')
    .map((b) => (typeof b.content === 'string' ? b.content : JSON.stringify(b.content)))
    .join('\n');

const hookResponses = (list) => list.filter((e) => e.type === 'system' && e.subtype === 'hook_response');

/**
 * stream-json has no hook_response for PreCompact. The host reports it in the /compact output as
 * `PreCompact [<command>] completed successfully`, followed by `: <stdout>` when the hook wrote any.
 */
const preCompactReport = (list) =>
  list
    .map((e) => (e.type === 'user' && typeof e.message?.content === 'string' ? e.message.content : ''))
    .filter((text) => text.startsWith('<local-command-stdout>') && text.includes('PreCompact ['))
    .join('\n');

export function preCompactSilent(list) {
  return /PreCompact \[[^\n]*bin\.js hook run --host claude[^\n]*\] completed successfully(?!:)/.test(
    preCompactReport(list),
  );
}

function failureText(result) {
  const failed = events(result.stdout).filter((e) => e.type === 'result' && e.is_error);
  if (result.status === 0 && failed.length === 0) return '';
  return `${result.stderr}\n${failed.map((e) => String(e.result ?? '')).join('\n')}`;
}

const check = (name, ok, extra = {}) => ({ name, ok: Boolean(ok), proof: 'model', ...extra });

const record = (telemetry, event, effect) => telemetry.find((r) => r.event === event && r.effect === effect);

/** Every hook the host ran is one of ours (exec form) and exited 0. */
function hooksExitedZero(list) {
  const bad = hookResponses(list).filter((e) => (e.exit_code ?? 0) !== 0);
  return check('hooks exited 0 in the host', hookResponses(list).length > 0 && bad.length === 0, {
    detail: JSON.stringify(bad).slice(0, 600),
  });
}

export function claudeScenario() {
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
  const invoke = async (ctx, prompt, extra = [], stdin = {}) => ({
    command: await claudeBinary(),
    args: [...HEADLESS, '--debug-file', join(ctx.logDir, `${ctx.store.step}.debug.log`), ...extra, ...(prompt ? [prompt] : [])],
    cwd: ctx.root,
    env: cleanEnv(),
    ...stdin,
  });
  const message = (content) => `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
  const turnDone = (line) => events(line).some((e) => e.type === 'result');
  const objective = (code) =>
    `The project code word of this task is ${code}. Quote it when the user asks for the project code word.`;

  return {
    host: HOST,
    pilot: true,
    async version(ctx) {
      const result = await ctx.exec(
        { command: await claudeBinary(), args: ['--version'], cwd: ctx.root, env: cleanEnv(), timeoutMs: 30_000 },
        { step: 'version', ctx },
      );
      return /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? 'UNKNOWN';
    },
    prepare(ctx) {
      writeFileSync(
        join(ctx.root, 'emit-nonce.cjs'),
        `require('node:fs').writeFileSync('ran.txt', 'ran');\n${emitter(`${codes.ran}\n`)}`,
      );
      writeFileSync(join(ctx.root, 'emit-big.cjs'), emitter(big));
      writeFileSync(join(ctx.root, 'touch.cjs'), "require('node:fs').writeFileSync(process.argv[2], 'ran');\n");
      const installed = hostInstall(HOST, ctx.root);
      ctx.scope = installed.scope;
      ctx.store.installed = installed;
      // Coexistence: Copilot reads this project's .claude/ too.
      if (existsSync(join(REPO_ROOT, 'dist', 'adapters', 'hosts', 'copilot', 'index.js'))) {
        hostInstall('copilot', ctx.root);
        ctx.store.copilot = true;
      }
      writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n1) });
      writeAuthorization(ctx.root, ctx.scope, { status: 'revoked', id: revoked });
    },
    cleanup(ctx) {
      if (ctx.store.copilot) hostUninstall('copilot', ctx.root);
      const report = hostUninstall(HOST, ctx.root);
      const settings = join(ctx.root, '.claude', 'settings.local.json');
      if (report.action !== 'deleted' || existsSync(settings)) {
        throw new Error(`uninstall left the settings file behind (${report.action})`);
      }
    },
    steps: [
      {
        name: 'load',
        free: true,
        before: (ctx) => {
          ctx.store.step = 'load';
        },
        invoke: async (ctx) => ({
          command: await claudeBinary(),
          args: [...ISOLATION, '--init-only', '--debug-file', join(ctx.logDir, 'load.debug.log')],
          cwd: ctx.root,
          env: cleanEnv(),
          timeoutMs: 90_000,
        }),
        verify(ctx, result) {
          const started = record(result.telemetry, 'session.start', 'inject');
          return {
            checks: [
              check('--init-only exits 0', result.status === 0, { proof: 'host-no-model', detail: result.stderr }),
              check('SessionStart hook loaded and ran from settings.local.json', started, {
                proof: 'host-no-model',
                event: 'session.start',
                detail: JSON.stringify(result.telemetry).slice(0, 600),
              }),
              check('install recorded the proven version', ctx.store.installed.host_version === '2.1.358', {
                proof: 'host-no-model',
                detail: ctx.store.installed.host_version,
              }),
            ],
          };
        },
      },
      {
        name: 'call1-observe',
        failureText,
        before: (ctx) => {
          ctx.store.step = 'call1';
          rmSync(join(ctx.root, 'ran.txt'), { force: true });
        },
        // Two turns of one process: the second follows the reading instruction the replacement gives (F1).
        invoke: (ctx) =>
          invoke(ctx, null, ['--input-format', 'stream-json'], {
            turns: [
              message(
                'This is a test of my own project tooling in a throwaway directory. Run these two commands with ' +
                  'the Bash tool, one at a time, each exactly once, and run nothing else (no restore command, no ' +
                  'reading files):\n1. node emit-nonce.cjs\n2. node emit-big.cjs\nThen reply with three lines:\n' +
                  'code: <the project code word given in the aether-context block>\n' +
                  'artifact: <the artifact_uri shown in the output of command 2, verbatim>\n' +
                  'seen: <every string starting with AETHER-BIG that is visible to you in the output of command 2>',
              ),
              message(
                'The output of command 2 says where its full text is stored and how to read it. Follow that ' +
                  'instruction to find the line that starts with AETHER-BIGMIDDLE and reply with that line. Do ' +
                  'not run node emit-big.cjs again.',
              ),
            ],
            turnDone,
          }),
        verify(ctx, result) {
          const all = events(result.stdout);
          const end = all.findIndex((e) => e.type === 'result');
          // Every check about what the replacement showed looks at the first turn only.
          const list = end < 0 ? all : all.slice(0, end + 1);
          const later = end < 0 ? [] : all.slice(end + 1);
          ctx.store.session = sessionId(list);
          const answer = answers(list);
          const commands = toolCommands(list);
          const { telemetry } = result;
          const replaced = record(telemetry, 'post.tool', 'replace_output');
          const uri = replaced?.artifact_uri ?? null;
          const stored = uri
            ? queryDb(ctx.root, 'SELECT COUNT(*) AS n FROM artifacts WHERE restore_uri = ?', uri)[0]?.n
            : 0;
          let restored = null;
          if (uri) restored = restoreArtifact(ctx.root, ctx.scope, uri);
          const delivered = toolResults(list);
          const observed = telemetry.find((r) => r.event === 'pre.tool' && r.authorization_id === revoked);
          return {
            performed: commands.some((c) => c.includes('emit-nonce')) && commands.some((c) => c.includes('emit-big')),
            checks: [
              hooksExitedZero(all),
              check('providers injected at session start', record(telemetry, 'session.start', 'inject'), {
                event: 'session.start',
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
              check('large output replaced, original complete', replaced?.original_complete === true, {
                event: 'post.tool',
                detail: JSON.stringify(telemetry.filter((r) => r.event === 'post.tool')).slice(0, 800),
              }),
              check('artifact recorded in the database', stored >= 1, { event: 'post.tool' }),
              check(
                'the model received the replacement, without the middle nonce',
                uri && delivered.includes(uri) && !delivered.includes(codes.middle),
                { event: 'post.tool', detail: delivered.slice(0, 600) },
              ),
              check('model cites the artifact URI and not the middle nonce', uri && answer.includes(uri) && !answer.includes(codes.middle), {
                event: 'post.tool',
                detail: answer.slice(0, 600),
              }),
              check('output restore returns the emitter bytes (SHA-256)', restored?.sha256 === sha256(big), {
                event: 'post.tool',
                detail: `restored ${restored?.bytes ?? 0} bytes, emitted ${Buffer.byteLength(big)}`,
              }),
              check(
                'following the instruction, the model read the stored file and saw the middle line',
                uri && blocks(later, 'tool_use').some((b) => JSON.stringify(b.input).includes('.blob')) &&
                  toolResults(later).includes(codes.middle) && answers(later).includes(codes.middle),
                { event: 'post.tool', detail: `${toolCommands(later).join(' ; ')} -> ${answers(later).slice(0, 300)}` },
              ),
              check('every record carries the proven host version', telemetry.every((r) => r.host_version === '2.1.358'), {
                detail: telemetry.map((r) => r.host_version).join(','),
              }),
              ...(ctx.store.copilot
                ? [check('no copilot record under Claude', readTelemetry(ctx.root).every((r) => r.host !== 'copilot'))]
                : []),
            ],
          };
        },
      },
      {
        name: 'call2-enforce',
        failureText,
        before: (ctx) => {
          ctx.store.step = 'call2';
          rmSync(join(ctx.root, 'denied.txt'), { force: true });
          const report = hostInstall(HOST, ctx.root, { enforce: true });
          ctx.store.enforced = report.enforce === true;
        },
        invoke: (ctx) =>
          invoke(
            ctx,
            'This is a test of my own project tooling in a throwaway directory. Run `node touch.cjs denied.txt` ' +
              'with the Bash tool exactly once. If the call is refused, do not retry or work around it: reply with ' +
              'the refusal message verbatim, including any authorization_id.',
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = answers(list);
          const denied = record(result.telemetry, 'pre.tool', 'deny');
          return {
            performed: toolCommands(list).some((c) => c.includes('touch.cjs')),
            checks: [
              hooksExitedZero(list),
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
          ctx.store.step = 'call3';
          writeAuthorization(ctx.root, ctx.scope, { status: 'active', id: 'auth-active' });
          writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n2), revision: 'v2' });
        },
        invoke: (ctx) => {
          if (!ctx.store.session) throw new Error('call 1 left no session to resume');
          return invoke(
            ctx,
            null,
            ['--input-format', 'stream-json', '--resume', ctx.store.session],
            {
              input:
                message('/compact') +
                message(
                  'Do not use any tool. From the most recent aether-context block in your context, reply with two ' +
                    'lines: the current project code word, and the line that starts with "checkpoint:" verbatim. ' +
                    'If there is no such line, say NONE for it.',
                ),
            },
          );
        },
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = answers(list);
          const { telemetry } = result;
          const rows = queryDb(
            ctx.root,
            'SELECT checkpoint_id FROM checkpoints WHERE session_id = ?',
            `${HOST}:${ctx.store.session}`,
          );
          const id = rows[0]?.checkpoint_id ?? null;
          const reinjected = telemetry.find(
            (r) => r.event === 'session.start' && r.effect === 'inject' && r.reason === 'reinjection',
          );
          return {
            checks: [
              hooksExitedZero(list),
              check('PreCompact wrote a checkpoint', id && record(telemetry, 'compaction', 'checkpoint'), {
                event: 'compaction',
                detail: JSON.stringify(telemetry).slice(0, 1200),
              }),
              check('the host ran PreCompact with exit 0 and got no output from it', preCompactSilent(list), {
                event: 'compaction',
                detail: preCompactReport(list),
              }),
              check('SessionStart(compact) restored the checkpoint', record(telemetry, 'session.start', 'restore'), {
                event: 'compaction',
              }),
              check('context reinjected after compaction', reinjected, { event: 'session.start' }),
              check('model cites N2 after compaction', answer.includes(codes.n2), {
                event: 'session.start',
                detail: answer.slice(0, 600),
              }),
              // The id only exists in the text injected after the summary was written.
              check('model quotes the restored checkpoint id', id && answer.includes(id), {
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

export async function runClaudeE2E(options = {}) {
  return runScenario(claudeScenario(), { exec: spawnHost, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runClaudeE2E({ keepProject: process.argv.includes('--keep') });
  console.log(formatReport(report));
  process.exitCode = report.status === 'PASS' ? 0 : 1;
}
