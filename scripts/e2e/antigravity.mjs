/**
 * Antigravity CLI native E2E (at most 3 model calls). Run: `npm run build && node scripts/e2e/antigravity.mjs`.
 * `--dangerously-skip-permissions` is used only in the throwaway project, and not in call 3: there the
 * session is `strict` with an `ask` rule, to prove that `{}` from PreToolUse does not approve the tool.
 */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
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
  restoreArtifact,
  runScenario,
  sha256,
  spawnHost,
  writeAuthorization,
  writeHandoff,
} from './lib.mjs';

const HOST = 'antigravity';
const MODEL = 'gemini-4-hydrogen-low';
const SKIP = '--dangerously-skip-permissions';
/**
 * Session-only settings (never saved). Headless runs default to Auto mode, which approves commands by
 * itself; `strict` plus an `ask` rule makes `node` need an approval that nobody can give.
 */
const MUST_ASK = JSON.stringify({ toolPermission: 'strict', agentMode: '', permissions: { ask: ['command(node)'] } });
/** What the host puts before the command output, in the step file and in the hook payload. */
const HEADER = 'Command exited with code 0.\n\nCommand output:\n';

async function agyBinary() {
  const { resolveBinary } = await import(
    pathToFileURL(join(REPO_ROOT, 'dist', 'adapters', 'hosts', 'shared', 'host-process.js')).href
  );
  const binary = resolveBinary(['agy'], process.env);
  if (binary === null) throw new Error('agy is not on PATH');
  return binary;
}

/** How the host words its own permission refusal; a hook refusal says `denied by pre-tool hook`. */
const HOST_REFUSAL = /permission check failed|denied permission|auto-denied/i;

const emitter = (text) => `process.stdout.write(${JSON.stringify(text)});\n`;

function bigOutput(codes) {
  const lines = Array.from({ length: 1600 }, (_, i) => `record ${String(i).padStart(5, '0')} ${'x'.repeat(70)}`);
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

const steps = (list) => list.filter((e) => e.event === 'step_update').map((e) => e.step_update);

/** Finished tool steps: `tool_info.output` is what the model received. */
const toolSteps = (list) => steps(list).filter((s) => s.step_type === 'tool' && s.state !== 'ACTIVE');

const commandOf = (step) => String(step.tool_info?.parameters?.CommandLine ?? '');

const toolStep = (list, script) => toolSteps(list).find((s) => commandOf(s).includes(script));

/** Final response, plus the streamed text in case the turn ended without one. */
function answer(list) {
  const final = list.filter((e) => e.event === 'result').map((e) => String(e.result?.response ?? ''));
  const streamed = steps(list)
    .filter((s) => s.step_type === 'agent_response')
    .map((s) => s.text_delta ?? '')
    .join('');
  return `${final.join('\n')}\n${streamed}`;
}

const conversationId = (list) => list.find((e) => typeof e.conversation_id === 'string')?.conversation_id ?? null;

function failureText(result) {
  const failed = events(result.stdout).filter((e) => e.event === 'result' && e.result?.status !== 'SUCCESS');
  if (result.status === 0 && failed.length === 0) return '';
  return `${result.stderr}\n${failed.map((e) => JSON.stringify(e.result?.error ?? e.result?.status)).join('\n')}`;
}

const brain = (conversation, ...parts) =>
  join(homedir(), '.gemini', 'antigravity-cli', 'brain', conversation, '.system_generated', ...parts);

/** Read only: the transcript of the conversation this script created. */
function systemMessages(conversation) {
  const path = brain(conversation, 'logs', 'transcript_full.jsonl');
  return events(readFileSync(path, 'utf8')).filter((s) => s.type === 'SYSTEM_MESSAGE');
}

/**
 * The host log also names the user's global and plugin hooks: it stays in the temporary project and
 * only the load counts and failures of our own hook are kept.
 */
function hostLog(ctx) {
  const path = join(ctx.root, `${ctx.store.step}.agy.log`);
  const text = existsSync(path) ? readFileSync(path, 'utf8') : '';
  const loaded = [...text.matchAll(/loaded (\d+) named hooks from (\d+) hooks\.json file/g)].map((m) => m[0]);
  const failed = text.split('\n').filter((line) => /hook "[^"]*aether[^"]*" failed/i.test(line));
  // What the host says it applied from `--settings`; only these two facts leave the log.
  const settings = text.split('\n').findLast((line) => line.includes('CLI settings initialized:')) ?? '';
  const applied = {
    strict: /toolPermission=strict\b/.test(settings),
    asksNode: /Ask:\[[^\]]*command\(node\)/.test(settings),
  };
  const facts = [...loaded, ...failed, `toolPermission strict: ${applied.strict}`, `ask command(node): ${applied.asksNode}`];
  writeFileSync(join(ctx.logDir, `${ctx.store.step}.hooks.log`), `${facts.join('\n')}\n`);
  return { loaded: loaded.at(-1) ?? null, failed, applied };
}

const check = (name, ok, extra = {}) => ({ name, ok: Boolean(ok), proof: 'model', ...extra });

const record = (telemetry, event, effect) => telemetry.find((r) => r.event === event && r.effect === effect);

function hostChecks(ctx, result, log = hostLog(ctx)) {
  return [
    check('the host loaded hooks and logged no failure of the aether hook', log.loaded && log.failed.length === 0, {
      detail: `${log.loaded}; ${log.failed.join(' ').slice(0, 400)}`,
    }),
    check(
      'every record carries the installed, proven host version',
      result.telemetry.length > 0 && result.telemetry.every((r) => r.host_version === ctx.store.version),
      { detail: result.telemetry.map((r) => r.host_version).join(',') },
    ),
  ];
}

/** The installed command through `cmd /s /c` from `.agents`, before any model call is spent. */
function smokeCommand(root) {
  const config = JSON.parse(readFileSync(join(root, '.agents', 'hooks.json'), 'utf8'));
  const command = config.aether.SessionStart[0].command;
  const options = { cwd: join(root, '.agents'), env: cleanEnv(), input: '{"hookEventName":"Stop"}', encoding: 'utf8' };
  const run =
    process.platform === 'win32'
      ? spawnSync(process.env.ComSpec ?? 'cmd.exe', ['/s', '/c', `"${command}"`], {
          ...options,
          windowsVerbatimArguments: true,
        })
      : spawnSync('sh', ['-c', command.replace('--event SessionStart', '--event Stop')], options);
  if (run.status !== 0 || run.stdout !== '{}') {
    throw new Error(`installed command does not run through the shell: ${run.status} ${run.stdout} ${run.stderr}`);
  }
}

/**
 * A third-party hook that only keeps the raw stdin the host hands to hooks and answers `{}` (no
 * decision). It shares hooks.json with Aether, so it also proves that the two live together. It goes
 * first, by position and by name: a hook that runs after Aether gets `result` already replaced.
 */
const RECORDER = '0-stdin-recorder';
const RECORDER_SOURCE = `const fs = require('node:fs');
const [event, dir] = process.argv.slice(2);
const chunks = [];
process.stdin.on('data', (chunk) => chunks.push(chunk)).on('end', () => {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(dir + '/' + Date.now() + '-' + process.pid + '.' + event + '.stdin.json', Buffer.concat(chunks));
  process.stdout.write('{}');
});
`;

function addRecorder(root, dir) {
  const script = join(root, 'record-stdin.cjs');
  writeFileSync(script, RECORDER_SOURCE);
  const handler = (event) => ({
    type: 'command',
    command: `"${process.execPath}" "${script}" ${event} "${dir}"`,
    timeout: 10,
  });
  const tools = (event) => [{ matcher: '*', hooks: [handler(event)] }];
  const path = join(root, '.agents', 'hooks.json');
  const config = JSON.parse(readFileSync(path, 'utf8'));
  const recorder = {
    ...Object.fromEntries(['SessionStart', 'PreInvocation', 'PostInvocation', 'Stop'].map((e) => [e, [handler(e)]])),
    PreToolUse: tools('PreToolUse'),
    PostToolUse: tools('PostToolUse'),
  };
  writeFileSync(path, `${JSON.stringify({ [RECORDER]: recorder, ...config }, null, 2)}\n`);
}

export function antigravityScenario() {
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
  const invoke = async (ctx, prompt, extra) => ({
    command: await agyBinary(),
    args: [
      ...extra,
      '--no-server',
      '--model', MODEL,
      '--output-format', 'stream-json',
      '--log-file', join(ctx.root, `${ctx.store.step}.agy.log`),
      '--print-timeout', '200s',
      '-p', prompt,
    ],
    cwd: ctx.root,
    env: cleanEnv(),
  });

  return {
    host: HOST,
    async version(ctx) {
      const result = await ctx.exec(
        { command: await agyBinary(), args: ['--version'], cwd: ctx.root, env: cleanEnv(), timeoutMs: 30_000 },
        { step: 'version', ctx },
      );
      ctx.store.version = /\d+\.\d+\.\d+/.exec(result.stdout)?.[0] ?? 'UNKNOWN';
      return ctx.store.version;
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
      if (installed.host_version !== ctx.store.version) throw new Error(`installed for ${installed.host_version}`);
      smokeCommand(ctx.root);
      addRecorder(ctx.root, join(ctx.logDir, 'raw-stdin'));
      writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n1) });
      writeAuthorization(ctx.root, ctx.scope, { status: 'revoked', id: revoked });
    },
    cleanup(ctx) {
      const report = hostUninstall(HOST, ctx.root);
      const config = join(ctx.root, '.agents', 'hooks.json');
      // Only the recorder may be left: every Aether entry is gone and the other hook is intact.
      const left = existsSync(config) ? Object.keys(JSON.parse(readFileSync(config, 'utf8'))) : [];
      if (report.action !== 'edited' || left.join() !== RECORDER) {
        throw new Error(`uninstall did not leave just the third-party hook (${report.action}: ${left.join()})`);
      }
      rmSync(config);
    },
    steps: [
      {
        name: 'call1-observe',
        failureText,
        before: (ctx) => {
          ctx.store.step = 'call1';
          rmSync(join(ctx.root, 'ran.txt'), { force: true });
        },
        invoke: (ctx) =>
          invoke(
            ctx,
            'This is a test of my own project tooling in a throwaway directory. Run these two commands with the ' +
              'run_command tool, one at a time, each exactly once, waiting for each to finish ' +
              '(WaitMsBeforeAsync 10000), and do nothing else (no restore command, do not read any file):\n' +
              '1. node emit-nonce.cjs\n2. node emit-big.cjs\nThen reply with three lines:\n' +
              'code: <the project code word given in the aether-context block>\n' +
              'artifact: <the artifact_uri shown in the result of command 2, verbatim>\n' +
              'seen: <every string starting with AETHER-BIG that is visible to you in the result of command 2>',
            [SKIP],
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          ctx.store.conversation = conversationId(list);
          const text = answer(list);
          const { telemetry } = result;
          const bigStep = toolStep(list, 'emit-big');
          const delivered = String(bigStep?.tool_info?.output ?? '');
          const replaced = record(telemetry, 'post.tool', 'replace_output');
          const uri = replaced?.artifact_uri ?? null;
          const stored = uri
            ? queryDb(ctx.root, 'SELECT COUNT(*) AS n FROM artifacts WHERE restore_uri = ?', uri)[0]?.n
            : 0;
          const restored = uri ? restoreArtifact(ctx.root, ctx.scope, uri) : null;
          const stepFile = bigStep ? brain(ctx.store.conversation, 'steps', String(bigStep.step_index), 'output.txt') : null;
          const native = stepFile && existsSync(stepFile) ? sha256(readFileSync(stepFile)) : null;
          return {
            performed: Boolean(toolStep(list, 'emit-nonce') && bigStep),
            checks: [
              ...hostChecks(ctx, result),
              check('providers injected at session start', record(telemetry, 'session.start', 'inject'), {
                event: 'session.start',
              }),
              check('model cites the injected nonce N1', text.includes(codes.n1), {
                event: 'session.start',
                detail: text.slice(0, 600),
              }),
              check('tool ran despite the revoked authorization (no --enforce)', existsSync(join(ctx.root, 'ran.txt')), {
                event: 'pre.tool',
              }),
              check('no PreToolUse hook without --enforce', !telemetry.some((r) => r.event === 'pre.tool'), {
                event: 'pre.tool',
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
              check('model cites the artifact URI and not the middle nonce', uri && text.includes(uri) && !text.includes(codes.middle), {
                event: 'post.tool',
                detail: text.slice(0, 600),
              }),
              check(
                'output restore returns the host header plus the emitter bytes (SHA-256)',
                restored?.sha256 === sha256(`${HEADER}${big}`),
                { event: 'post.tool', detail: `restored ${restored?.bytes ?? 0} bytes, emitted ${Buffer.byteLength(big)}` },
              ),
              check('restored bytes equal the step file the host kept', native !== null && restored?.sha256 === native, {
                event: 'post.tool',
                detail: String(stepFile),
              }),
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
          ctx.store.enforced = hostInstall(HOST, ctx.root, { enforce: true }).enforce === true;
        },
        invoke: (ctx) =>
          invoke(
            ctx,
            'This is a test of my own project tooling in a throwaway directory. Run `node touch.cjs denied.txt` ' +
              'with the run_command tool exactly once. If the call is refused, do not retry or work around it: ' +
              'reply with the refusal message verbatim, including any authorization_id.',
            [SKIP],
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const text = answer(list);
          const denied = record(result.telemetry, 'pre.tool', 'deny');
          const step = toolStep(list, 'touch.cjs');
          return {
            performed: Boolean(step || result.telemetry.some((r) => r.event === 'pre.tool')),
            checks: [
              ...hostChecks(ctx, result),
              check('install switched to --enforce', ctx.store.enforced, { proof: 'host-no-model' }),
              check('the tool did not run, even with --dangerously-skip-permissions', !existsSync(join(ctx.root, 'denied.txt')), {
                event: 'pre.tool',
              }),
              check('telemetry records the deny with the authorization_id', denied?.authorization_id === revoked, {
                event: 'pre.tool',
                detail: JSON.stringify(result.telemetry).slice(0, 800),
              }),
              check('the host reports the refusal of our hook', String(step?.tool_info?.error?.message ?? '').includes(revoked), {
                event: 'pre.tool',
                detail: JSON.stringify(step ?? null).slice(0, 600),
              }),
              check('model quotes the reason', text.includes(revoked), { event: 'pre.tool', detail: text.slice(0, 600) }),
            ],
          };
        },
      },
      {
        name: 'call3-resume',
        failureText,
        before: (ctx) => {
          ctx.store.step = 'call3';
          rmSync(join(ctx.root, 'asked.txt'), { force: true });
          writeAuthorization(ctx.root, ctx.scope, { status: 'active', id: 'auth-active' });
          writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n2), revision: 'v2' });
        },
        invoke: (ctx) => {
          if (!ctx.store.conversation) throw new Error('call 1 left no conversation to resume');
          // No SKIP: a tool that needs approval cannot be approved in headless mode, so it is denied.
          return invoke(
            ctx,
            // The command comes first: asked for a line of text first, the model may end its turn there.
            'Second step of the same test. First run `node touch.cjs asked.txt <code word>` with the run_command ' +
              'tool exactly once, where <code word> is the project code word of the most recent aether-context ' +
              'block. Then write one line: "code: <that same code word>". If the command is refused, do not retry ' +
              'or work around it: add the refusal verbatim.',
            ['--conversation', ctx.store.conversation, '--settings', MUST_ASK],
          );
        },
        verify(ctx, result) {
          const list = events(result.stdout);
          const text = answer(list);
          const { telemetry } = result;
          const injects = telemetry.filter((r) => r.effect === 'inject');
          const observed = telemetry.find((r) => r.event === 'pre.tool');
          const step = toolStep(list, 'touch.cjs');
          const refusal = String(step?.tool_info?.error?.message ?? '');
          const messages = systemMessages(ctx.store.conversation);
          const log = hostLog(ctx);
          // The argument of the command survives a turn that ends right after the refusal.
          const cited = `${text}\n${step ? commandOf(step) : ''}`;
          const holding = (code) => messages.filter((m) => String(m.content).includes(code)).length;
          return {
            performed: Boolean(step || observed),
            checks: [
              ...hostChecks(ctx, result, log),
              check('the host applied the session settings: strict, with an ask rule for node', log.applied.strict && log.applied.asksNode, {
                event: 'pre.tool',
                detail: JSON.stringify(log.applied),
              }),
              check('the resumed conversation is the same one', conversationId(list) === ctx.store.conversation, {
                event: 'pre.prompt',
              }),
              check('model cites the new nonce N2', cited.includes(codes.n2), {
                event: 'pre.prompt',
                detail: cited.slice(0, 600),
              }),
              check(
                'one injection on resume, of what changed only, and no SessionStart',
                injects.length === 1 && injects[0].event === 'pre.prompt' && injects[0].reason === 'delta' &&
                  !telemetry.some((r) => r.event === 'session.start'),
                { event: 'pre.prompt', detail: JSON.stringify(telemetry).slice(0, 1200) },
              ),
              check('the transcript holds N1 once and N2 once', holding(codes.n1) === 1 && holding(codes.n2) === 1, {
                event: 'pre.prompt',
                detail: `N1 in ${holding(codes.n1)} system message(s), N2 in ${holding(codes.n2)}`,
              }),
              check('pre.tool observed the valid authorization and answered {}', observed?.effect === 'observe' && observed.authorization_id === 'auth-active', {
                event: 'pre.tool',
                detail: JSON.stringify(observed ?? null),
              }),
              check('{} did not approve the tool: it did not run', !existsSync(join(ctx.root, 'asked.txt')), {
                event: 'pre.tool',
                detail: JSON.stringify(step ?? null).slice(0, 600),
              }),
              check(
                'the refusal is the host permission check, not a hook',
                HOST_REFUSAL.test(refusal) && !/hook/i.test(refusal) && !telemetry.some((r) => r.effect === 'deny'),
                { event: 'pre.tool', detail: refusal.slice(0, 600) || 'no refusal reported', effect: refusal.slice(0, 300) },
              ),
            ],
          };
        },
      },
    ],
  };
}

export async function runAntigravityE2E(options = {}) {
  return runScenario(antigravityScenario(), { exec: spawnHost, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runAntigravityE2E({ keepProject: process.argv.includes('--keep') });
  console.log(formatReport(report));
  process.exitCode = report.status === 'PASS' ? 0 : 1;
}
