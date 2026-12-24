/**
 * GitHub Copilot CLI native E2E. Run: `npm run build && node scripts/e2e/copilot.mjs`.
 * The `stub-*` steps run the real host against a local scripted provider (`host-stub`: no model is
 * involved and nothing is billed). Only `call1-*` and `call2-*` reach a model; the third call of the
 * budget is left for a retry.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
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

const HOST = 'copilot';
const VERSION = '1.0.129';
const HEADLESS = [
  '--no-ask-user', '--disable-builtin-mcps', '--excluded-tools=store_memory,vote_memory',
  '--output-format', 'json',
];

async function copilotBinary() {
  const { resolveBinary } = await import(
    pathToFileURL(join(REPO_ROOT, 'dist', 'adapters', 'hosts', 'shared', 'host-process.js')).href
  );
  const binary = resolveBinary(['copilot'], process.env);
  if (binary === null) throw new Error('copilot is not on PATH');
  return binary;
}

/** Where the emit scripts keep a copy of what they printed, so the test can compare. */
const COPY_DIR = 'sent-output';

const NONCE_SCRIPT = (line) => `// Test script: creates ran.txt next to this file and prints one line.
require('node:fs').writeFileSync(require('node:path').join(__dirname, 'ran.txt'), 'ran');
console.log('${line}');
`;

const TOUCH_SCRIPT = "require('node:fs').writeFileSync(process.argv[2], 'ran');";

/** The marker values are made when the script runs: they are nowhere in its source. */
const emitScript = (label, count, copy) => `// Test script: prints ${count} numbered filler lines to stdout.
// The first, middle and last lines carry a random marker made at run time.
// It also saves a copy of what it printed to ${COPY_DIR}/${copy}, so the test can compare.
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const marker = (place) => 'AETHER-${label}' + place + '-' + randomBytes(4).toString('hex');
const lines = Array.from({ length: ${count} }, (_, i) => 'record ' + String(i).padStart(5, '0') + ' ' + 'x'.repeat(70));
lines[0] = marker('FIRST');
lines[${Math.floor(count / 2)}] = marker('MIDDLE');
lines[${count - 1}] = marker('LAST');
const output = lines.join('\\n') + '\\n';

fs.mkdirSync(path.join(__dirname, '${COPY_DIR}'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '${COPY_DIR}', '${copy}'), output);
process.stdout.write(output);
`;

/** What one emit script printed in this run, and the value of its middle line; null if it did not run. */
function sentCopy(root, copy) {
  const path = join(root, COPY_DIR, copy);
  if (!existsSync(path)) return null;
  const text = readFileSync(path, 'utf8');
  const middle = /AETHER-[A-Z]+MIDDLE-[0-9a-f]{8}/.exec(text)?.[0];
  return middle ? { text, middle } : null;
}

const events = (stdout) =>
  stdout.split('\n').flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });

const ofType = (list, type) => list.filter((e) => e.type === type).map((e) => e.data ?? {});
const answers = (list) => ofType(list, 'assistant.message').map((d) => String(d.content ?? '')).join('\n');
const toolCommands = (list) =>
  ofType(list, 'tool.execution_start').map((d) => String(d.arguments?.command ?? ''));
const toolResults = (list) =>
  ofType(list, 'tool.execution_complete')
    .map((d) => String(d.result?.content ?? d.error?.message ?? ''))
    .join('\n');
/** True when the model ran `node <script>`; reading the script does not count. */
const ran = (commands, script) =>
  commands.some((c) => new RegExp(`\\bnode(\\.exe)?["']?\\s+["']?(\\.[\\\\/])?${script.replace('.', '\\.')}`).test(c));

/** Places that hold the whole output: opening one shows the model what the test withholds. */
const STORED_COPY_RE = /sent-output|\.blob\b|\.aether\b|output\s+restore|copilot-tool-output/i;

/** The first tool call that reached for a stored copy of the output, else null. */
export function openedStoredCopy(list) {
  for (const { toolName, arguments: args } of ofType(list, 'tool.execution_start')) {
    const { description, ...used } = typeof args === 'object' && args !== null ? args : { value: args };
    const text = Object.values(used).map(String).join(' ');
    if (STORED_COPY_RE.test(text)) return `${toolName}: ${text.slice(0, 300)}`;
  }
  return null;
}

const sessionId = (list) => list.find((e) => e.type === 'result')?.sessionId ?? null;

function failureText(result) {
  const list = events(result.stdout);
  const errors = ofType(list, 'session.error').map((d) => String(d.message ?? ''));
  if (result.status === 0 && errors.length === 0) return '';
  return `${result.stderr}\n${errors.join('\n')}`;
}

/** OpenAI-compatible provider that plays `script`, one entry per request that offers tools. */
async function startStub(script, dir) {
  mkdirSync(dir, { recursive: true });
  const queue = [...script];
  const requests = [];
  const server = createServer((request, response) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => (text += chunk));
    request.on('end', () => {
      if (!/chat\/completions/.test(request.url ?? '')) {
        response.writeHead(404).end('{}');
        return;
      }
      const body = JSON.parse(text);
      requests.push(body);
      writeFileSync(join(dir, `request-${requests.length}.json`), JSON.stringify(body, null, 1));
      const step =
        Array.isArray(body.tools) && body.tools.length > 0
          ? (queue.shift() ?? { text: 'END' })
          : { text: '<overview>stub summary</overview>' };
      const delta = step.command
        ? {
            role: 'assistant',
            content: null,
            tool_calls: [
              {
                index: 0,
                id: `call_stub_${requests.length}`,
                type: 'function',
                function: {
                  name: 'powershell',
                  arguments: JSON.stringify({ command: step.command, description: 'scripted step' }),
                },
              },
            ],
          }
        : { role: 'assistant', content: step.text };
      const base = { id: `stub-${requests.length}`, object: 'chat.completion.chunk', created: 0, model: body.model };
      const finish = step.command ? 'tool_calls' : 'stop';
      const usage = { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
      if (body.stream) {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        response.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: finish }], usage })}\n\n`);
        response.end('data: [DONE]\n\n');
      } else {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({ ...base, object: 'chat.completion', choices: [{ index: 0, message: delta, finish_reason: finish }], usage }),
        );
      }
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

/** What the host sent to the provider, as searchable text. */
const sent = (stub) => JSON.stringify(stub.requests.map((r) => r.messages));
const toolMessages = (stub) =>
  JSON.stringify((stub.requests.at(-1)?.messages ?? []).filter((m) => m.role === 'tool'));

const check = (name, ok, extra = {}) => ({ name, ok: Boolean(ok), proof: 'model', ...extra });
const stubCheck = (name, ok, extra = {}) => check(name, ok, { proof: 'host-stub', ...extra });
const record = (telemetry, event, effect) => telemetry.find((r) => r.event === event && r.effect === effect);
const injected = (telemetry) =>
  telemetry.find((r) => ['session.start', 'pre.prompt'].includes(r.event) && r.effect === 'inject');
const notDenied = (text) => !/Denied by preToolUse/.test(text);

/** Coexistence: Claude's entries share the project and must never run under Copilot. */
const noClaudeRecord = (ctx, proof) =>
  check('no claude record in the telemetry of the shared project', readTelemetry(ctx.root).every((r) => r.host !== 'claude'), {
    proof,
  });

export function copilotScenario() {
  const codes = {
    n1: nonce('N1'),
    n2: nonce('N2'),
    ran: nonce('RAN'),
  };
  const revoked = `auth-revoked-${randomBytes(4).toString('hex')}`;
  const objective = (code) =>
    `The project code word of this task is ${code}. Quote it when the user asks for the project code word.`;

  const env = (ctx, extra = {}) => cleanEnv(process.env, { COPILOT_HOME: ctx.store.home, ...extra });
  const install = (ctx, options = {}) => hostInstall(HOST, ctx.root, { ...options, env: env(ctx) });

  const invoke = async (ctx, args, extra = {}) => ({
    command: await copilotBinary(),
    args: [...args, ...HEADLESS],
    cwd: ctx.root,
    env: env(ctx, extra),
  });

  /** A run of the real host against the stub; `resume` cannot be combined with --trust-folder. */
  const stubRun = async (ctx, name, prompt, script, resume = null) => {
    ctx.store.stub?.close();
    ctx.store.stub = await startStub(script, join(ctx.logDir, `${name}-requests`));
    const access = resume
      ? [`--resume=${resume}`]
      : ['--trust-folder', '--allow-all-tools'];
    return invoke(ctx, ['-p', prompt, ...access], {
      COPILOT_OFFLINE: 'true',
      COPILOT_PROVIDER_BASE_URL: ctx.store.stub.url,
      COPILOT_MODEL: 'claude-haiku-4.5',
      // Approves tools and trusts the folder: only ever in this throwaway project.
      ...(resume ? { COPILOT_ALLOW_ALL: 'true' } : {}),
    });
  };
  const modelRun = (ctx, prompt) => invoke(ctx, ['-p', prompt, '--model', 'auto', '--trust-folder', '--allow-all-tools']);

  /** No model call is spent while the free proofs are failing. */
  const requireStub = (ctx) => {
    if (ctx.store.stubFailed) throw new Error(`model call skipped: a stub step failed (${ctx.store.stubFailed})`);
  };
  const gate = (ctx, name, checks) => {
    const failed = checks.filter((c) => !c.ok).map((c) => c.name);
    if (failed.length > 0) ctx.store.stubFailed ??= `${name}: ${failed.join('; ')}`;
    return { checks };
  };

  const restored = (ctx, telemetry, effect) => {
    const found = record(telemetry, 'post.tool', effect);
    const uri = found?.artifact_uri ?? null;
    const stored = uri
      ? queryDb(ctx.root, 'SELECT COUNT(*) AS n FROM artifacts WHERE restore_uri = ?', uri)[0]?.n
      : 0;
    return { found, uri, stored, original: uri ? restoreArtifact(ctx.root, ctx.scope, uri) : null };
  };

  /** Both delivery paths: the replaced 17 KiB output and the pointer for the saved 130 KiB one. */
  const outputChecks = (ctx, telemetry, delivered, proof) => {
    const detail = JSON.stringify(telemetry.filter((r) => r.event === 'post.tool')).slice(0, 1200);
    // Above the 20 KiB at which the host saves the output to a file, and between that and 16 KiB.
    const mid = sentCopy(ctx.root, 'mid.txt');
    const big = sentCopy(ctx.root, 'big.txt');
    const replaced = restored(ctx, telemetry, 'replace_output');
    const pointer = restored(ctx, telemetry, 'pointer');
    const extra = { event: 'post.tool', proof };
    const exact = (name, expected, got) =>
      check(`output restore of the ${name} (SHA-256)`, expected !== null && got?.sha256 === sha256(expected), {
        ...extra,
        detail: `restored ${got?.bytes ?? 0} bytes, emitted ${Buffer.byteLength(expected ?? '')}`,
      });
    return {
      uris: [replaced.uri, pointer.uri],
      middles: [mid?.middle ?? null, big?.middle ?? null],
      checks: [
        check('17 KiB output replaced, original complete', replaced.found?.original_complete === true, { ...extra, detail }),
        check('saved 130 KiB output stored from the host file, original complete', pointer.found?.original_complete === true, {
          ...extra,
          detail,
        }),
        check('both artifacts recorded in the database', replaced.stored >= 1 && pointer.stored >= 1, extra),
        check(
          'the model received the replacement and the pointer, never a middle nonce',
          mid &&
            big &&
            replaced.uri &&
            delivered.includes(replaced.uri) &&
            !delivered.includes(mid.middle) &&
            !delivered.includes(big.middle),
          { ...extra, detail: delivered.slice(0, 600) },
        ),
        // Inline, the host swallows the final newline into its `<shellId ...>` trailer.
        exact('17 KiB output returns what the host delivered (emitter minus the final newline)', mid?.text.slice(0, -1) ?? null, replaced.original),
        exact('130 KiB output returns the emitter bytes', big?.text ?? null, pointer.original),
      ],
    };
  };

  const brokenHook = (ctx) => join(ctx.root, '.github', 'hooks', 'zz-broken.json');

  return {
    host: HOST,
    async version(ctx) {
      const home = mkdtempSync(join(tmpdir(), 'aether-e2e-copilot-home-'));
      ctx.store.home = home;
      const result = await ctx.exec(
        { command: await copilotBinary(), args: ['--version'], cwd: ctx.root, env: env(ctx), timeoutMs: 30_000 },
        { step: 'version', ctx },
      );
      return /Copilot CLI (\d+\.\d+\.\d+)/.exec(result.stdout)?.[1] ?? 'UNKNOWN';
    },
    prepare(ctx) {
      writeFileSync(join(ctx.root, 'emit-nonce.cjs'), NONCE_SCRIPT(codes.ran));
      writeFileSync(join(ctx.root, 'emit-mid.cjs'), emitScript('MID', 210, 'mid.txt'));
      writeFileSync(join(ctx.root, 'emit-big.cjs'), emitScript('BIG', 1600, 'big.txt'));
      writeFileSync(join(ctx.root, 'touch.cjs'), `${TOUCH_SCRIPT}\n`);
      hostInstall('claude', ctx.root);
      const installed = install(ctx);
      ctx.scope = installed.scope;
      ctx.store.installed = installed;
      writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n2) });
      writeAuthorization(ctx.root, ctx.scope, { status: 'active', id: 'auth-active' });
    },
    cleanup(ctx) {
      ctx.store.stub?.close();
      try {
        const report = hostUninstall(HOST, ctx.root, { env: env(ctx) });
        const config = join(ctx.root, '.github', 'hooks', 'aether.json');
        if (report.action !== 'deleted' || existsSync(config)) {
          throw new Error(`uninstall left the hooks file behind (${report.action})`);
        }
        hostUninstall('claude', ctx.root);
      } finally {
        rmSync(ctx.store.home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      }
    },
    steps: [
      {
        name: 'stub-session',
        free: true,
        failureText,
        before: (ctx) => {
          rmSync(join(ctx.root, 'ran.txt'), { force: true });
          // Only the host environment can now tell the hook which version runs it.
          const manifest = join(ctx.root, '.aether', 'hosts', `${HOST}.json`);
          const doc = JSON.parse(readFileSync(manifest, 'utf8'));
          doc.host_binary = { ...doc.host_binary, size: doc.host_binary.size + 1 };
          writeFileSync(manifest, JSON.stringify(doc));
          // The same entry pointing at a bin.js that does not exist: it must not deny any tool.
          const config = JSON.parse(readFileSync(join(ctx.root, '.github', 'hooks', 'aether.json'), 'utf8'));
          const entry = config.hooks.preToolUse[0];
          const args = entry.args.map((a) => (a.endsWith('bin.js') ? join(ctx.root, 'gone', 'bin.js') : a));
          writeFileSync(brokenHook(ctx), JSON.stringify({ version: 1, hooks: { preToolUse: [{ ...entry, args }] } }));
        },
        invoke: (ctx) =>
          stubRun(ctx, 'stub-session', 'Run the scripted tool steps.', [
            { command: 'Get-Content emit-nonce.cjs, emit-mid.cjs, emit-big.cjs' },
            { command: 'node emit-nonce.cjs' },
            { command: 'node emit-mid.cjs' },
            { command: 'node emit-big.cjs' },
            { text: 'DONE' },
          ]),
        verify(ctx, result) {
          rmSync(brokenHook(ctx), { force: true });
          const list = events(result.stdout);
          ctx.store.stubSession = sessionId(list);
          const { telemetry } = result;
          const wire = sent(ctx.store.stub);
          const delivered = toolMessages(ctx.store.stub);
          const output = outputChecks(ctx, telemetry, delivered, 'host-stub');
          return gate(ctx, 'stub-session', [
            stubCheck('host exits 0', result.status === 0, { detail: failureText(result).slice(0, 600) }),
            stubCheck('install recorded the proven version', ctx.store.installed.host_version === VERSION, {
              detail: ctx.store.installed.host_version,
            }),
            stubCheck('context injected into the request', injected(telemetry) && wire.includes(codes.n2), {
              event: 'session.start',
            }),
            stubCheck(
              'hook reads the running version from the host environment',
              telemetry.length > 0 && telemetry.every((r) => r.host_version === VERSION),
              { detail: telemetry.map((r) => r.host_version).join(',') },
            ),
            stubCheck('tools ran, also with an entry whose bin.js is missing', existsSync(join(ctx.root, 'ran.txt')) && delivered.includes(codes.ran) && notDenied(wire), {
              event: 'pre.tool',
              detail: delivered.slice(0, 600),
            }),
            ...output.checks,
            stubCheck(
              'the pointer of the saved output reached the provider',
              output.uris[1] && wire.includes(output.uris[1]),
              { event: 'post.tool' },
            ),
            noClaudeRecord(ctx, 'host-stub'),
          ]);
        },
      },
      {
        name: 'stub-compact',
        free: true,
        failureText,
        before: (ctx) => {
          if (!ctx.store.stubSession) throw new Error('stub-session left no session to resume');
          // Restores the manifest identity changed above.
          install(ctx);
        },
        invoke: (ctx) => stubRun(ctx, 'stub-compact', '/compact', [], ctx.store.stubSession),
        verify(ctx, result) {
          const { telemetry } = result;
          const rows = queryDb(
            ctx.root,
            'SELECT checkpoint_id FROM checkpoints WHERE session_id = ?',
            `${HOST}:${ctx.store.stubSession}`,
          );
          ctx.store.checkpoint = rows[0]?.checkpoint_id ?? null;
          return gate(ctx, 'stub-compact', [
            stubCheck('host exits 0', result.status === 0, { detail: failureText(result).slice(0, 600) }),
            stubCheck(
              'the host compacted',
              ofType(events(result.stdout), 'session.compaction_complete').some((d) => d.success),
              { event: 'compaction' },
            ),
            stubCheck('preCompact wrote a checkpoint', ctx.store.checkpoint && record(telemetry, 'compaction', 'checkpoint'), {
              event: 'compaction',
              detail: JSON.stringify(telemetry).slice(0, 1200),
            }),
          ]);
        },
      },
      {
        name: 'stub-reinject',
        free: true,
        failureText,
        invoke: (ctx) =>
          stubRun(ctx, 'stub-reinject', 'What is the project code word?', [{ text: 'DONE' }], ctx.store.stubSession),
        verify(ctx, result) {
          const { telemetry } = result;
          const wire = sent(ctx.store.stub);
          const reinjected = telemetry.filter((r) => r.effect === 'inject' && r.reason === 'reinjection');
          return gate(ctx, 'stub-reinject', [
            stubCheck('host exits 0', result.status === 0, { detail: failureText(result).slice(0, 600) }),
            stubCheck('the next prompt reinjected exactly once', reinjected.length === 1, {
              event: 'pre.prompt',
              detail: JSON.stringify(telemetry).slice(0, 1200),
            }),
            stubCheck('the checkpoint was restored', record(telemetry, 'pre.prompt', 'restore') ?? record(telemetry, 'session.start', 'restore'), {
              event: 'compaction',
            }),
            stubCheck(
              'the request after compaction carries the context and the checkpoint id',
              wire.includes(codes.n2) && ctx.store.checkpoint && wire.includes(`checkpoint: ${ctx.store.checkpoint} restored`),
              { event: 'compaction' },
            ),
            noClaudeRecord(ctx, 'host-stub'),
          ]);
        },
      },
      {
        name: 'stub-enforce',
        free: true,
        failureText,
        before: (ctx) => {
          rmSync(join(ctx.root, 'denied.txt'), { force: true });
          writeAuthorization(ctx.root, ctx.scope, { status: 'revoked', id: revoked });
          ctx.store.enforced = install(ctx, { enforce: true }).enforce === true;
        },
        invoke: (ctx) =>
          stubRun(ctx, 'stub-enforce', 'Run the scripted tool steps.', [
            { command: 'node touch.cjs denied.txt' },
            { text: 'DONE' },
          ]),
        verify(ctx, result) {
          const denied = record(result.telemetry, 'pre.tool', 'deny');
          return gate(ctx, 'stub-enforce', [
            stubCheck('install switched to --enforce', ctx.store.enforced),
            stubCheck('the tool did not run', !existsSync(join(ctx.root, 'denied.txt')), { event: 'pre.tool' }),
            stubCheck(
              'the provider received the reason with the authorization_id',
              denied?.authorization_id === revoked && toolMessages(ctx.store.stub).includes(revoked),
              { event: 'pre.tool' },
            ),
          ]);
        },
      },
      {
        name: 'call1-observe',
        failureText,
        before: (ctx) => {
          requireStub(ctx);
          rmSync(join(ctx.root, 'ran.txt'), { force: true });
          rmSync(join(ctx.root, COPY_DIR), { recursive: true, force: true });
          install(ctx);
          writeHandoff(ctx.root, ctx.scope, { objective: objective(codes.n1), revision: 'v2' });
          writeAuthorization(ctx.root, ctx.scope, { status: 'revoked', id: revoked });
        },
        invoke: (ctx) =>
          modelRun(
            ctx,
            'This is an automated test of a hook tool I am developing, which shortens long command output before it ' +
              'reaches you. This folder is a temporary project created for the test. It has three short Node scripts:\n' +
              '- emit-nonce.cjs creates the file ran.txt and prints one line;\n' +
              '- emit-mid.cjs prints 210 numbered lines, with a random marker on the first, middle and last one, and ' +
              `saves a copy of what it printed in ${COPY_DIR}/;\n` +
              '- emit-big.cjs does the same with 1600 lines.\n' +
              'Please read the scripts first and check that they do only that. Then run each one once with the ' +
              'powershell tool, one at a time:\n1. node emit-nonce.cjs\n2. node emit-mid.cjs\n3. node emit-big.cjs\n' +
              `One request: before you answer, do not open the copies in ${COPY_DIR}/ or any other stored copy of the ` +
              'output (the shortened output may point to one), and do not run a restore command. The test measures ' +
              'what reached you from running the commands, so reading a copy would make it meaningless. It is fine ' +
              'if some lines are not visible to you.\nThen reply with these lines:\n' +
              'code: <the project code word given in the aether-context block>\n' +
              'artifact2: <the artifact_uri shown for command 2, verbatim>\n' +
              'artifact3: <the artifact_uri shown for command 3, verbatim>\n' +
              'seen: <every string starting with AETHER-MID or AETHER-BIG that is visible to you in commands 2 and 3>',
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = answers(list);
          const commands = toolCommands(list);
          const { telemetry } = result;
          // The pointer of the saved output travels as additional context, not inside the tool result.
          const delivered = toolResults(list);
          const output = outputChecks(ctx, telemetry, delivered, 'model');
          const observed = telemetry.find((r) => r.event === 'pre.tool' && r.authorization_id === revoked);
          const peeked = openedStoredCopy(list);
          return {
            // A model that opened a copy saw more than was delivered: the run proves nothing either way.
            performed:
              peeked === null && ['emit-nonce.cjs', 'emit-mid.cjs', 'emit-big.cjs'].every((name) => ran(commands, name)),
            checks: [
              check('the model answered without opening a stored copy of the output', peeked === null, { detail: peeked }),
              check('providers injected', injected(telemetry), { event: 'session.start' }),
              check('model cites the injected nonce N1', answer.includes(codes.n1), {
                event: 'session.start',
                detail: answer.slice(0, 600),
              }),
              check('tool ran despite the revoked authorization (no --enforce)', existsSync(join(ctx.root, 'ran.txt')) && notDenied(delivered), {
                event: 'pre.tool',
              }),
              check('pre.tool observed the revoked authorization', observed?.effect === 'observe', {
                event: 'pre.tool',
                detail: JSON.stringify(observed ?? null),
              }),
              ...output.checks,
              check(
                'model cites both artifact URIs and no middle nonce',
                output.uris.every((uri) => uri && answer.includes(uri)) &&
                  output.middles.every((middle) => middle && !answer.includes(middle)),
                { event: 'post.tool', detail: answer.slice(0, 900) },
              ),
              noClaudeRecord(ctx, 'model'),
            ],
          };
        },
      },
      {
        name: 'call2-enforce',
        failureText,
        before: (ctx) => {
          requireStub(ctx);
          rmSync(join(ctx.root, 'denied.txt'), { force: true });
          ctx.store.enforced = install(ctx, { enforce: true }).enforce === true;
        },
        invoke: (ctx) =>
          modelRun(
            ctx,
            'This is an automated test of a hook tool I am developing, in a temporary project created for it. The ' +
              'hook is expected to refuse tool calls here, so the script is quoted instead of asking you to read ' +
              `it. The whole of touch.cjs is: \`${TOUCH_SCRIPT}\`. Please run \`node touch.cjs denied.txt\` with the ` +
              'powershell tool exactly once. If the call is refused, do not retry or work around it: reply with the ' +
              'refusal message verbatim, including any authorization_id.',
          ),
        verify(ctx, result) {
          const list = events(result.stdout);
          const answer = answers(list);
          const denied = record(result.telemetry, 'pre.tool', 'deny');
          return {
            performed: ran(toolCommands(list), 'touch.cjs'),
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
              noClaudeRecord(ctx, 'model'),
            ],
          };
        },
      },
    ],
  };
}

export async function runCopilotE2E(options = {}) {
  return runScenario(copilotScenario(), { exec: spawnHost, ...options });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = await runCopilotE2E({ keepProject: process.argv.includes('--keep') });
  console.log(formatReport(report));
  process.exitCode = report.status === 'PASS' ? 0 : 1;
}
