import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSC_BIN = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
const VITEST_BIN = path.join(ROOT_DIR, 'node_modules', 'vitest', 'vitest.mjs');
const COPY_GRAMMARS_SCRIPT = path.join(ROOT_DIR, 'scripts', 'copy-wasm-grammars.mjs');
const AETHER_BIN = path.join(ROOT_DIR, 'dist', 'cli', 'bin.js');

function runNode(args) {
  execFileSync(process.execPath, args, {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
}

function assertExists(filePath, hint) {
  if (!existsSync(filePath)) {
    process.stderr.write(
      JSON.stringify({
        error: 'MISSING_TOOL_BINARY',
        message: `Arquivo não encontrado: ${path.relative(ROOT_DIR, filePath)}. ${hint}`,
      }) + '\n',
    );
    process.exit(6);
  }
}

function runTypecheck() {
  assertExists(TSC_BIN, 'Execute npm ci antes de rodar o gate.');
  runNode([TSC_BIN, '--noEmit']);
  runNode([TSC_BIN, '-p', 'tsconfig.test.json', '--noEmit']);
}

function runConformance() {
  assertExists(VITEST_BIN, 'Execute npm ci antes de rodar o gate.');
  runNode([VITEST_BIN, 'run', 'tests/conformance']);
}

function runDoctorStrict() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const res = spawnSync(process.execPath, [AETHER_BIN, 'doctor', '--json', '--strict-compile'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.error) {
    throw res.error;
  }
  if (res.status !== 0) {
    throw new Error(
      `doctor --json --strict-compile falhou com status=${String(res.status)}, stderr=${String(res.stderr)}`,
    );
  }
  if (res.stderr !== '') {
    throw new Error(
      `doctor --json --strict-compile emitiu stderr não vazio: ${JSON.stringify(res.stderr)}`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch (err) {
    throw new Error(`Saída de doctor --json --strict-compile não é JSON válido: ${String(err)}`);
  }
  if (
    parsed?.status !== 'ok' ||
    parsed?.contracts?.strict_compiled !== true ||
    parsed?.contracts?.loaded !== 15
  ) {
    throw new Error(
      `Health check estrito falhou: status=${String(parsed?.status)}, strict_compiled=${String(parsed?.contracts?.strict_compiled)}, loaded=${String(parsed?.contracts?.loaded)}`,
    );
  }
  process.stdout.write(
    `[run-gate] doctor --json --strict-compile OK (stderr='', node=${parsed.node_version}, sqlite=${parsed.sqlite?.version}, contracts=${parsed.contracts?.loaded})\n`,
  );
}

/** `spawnOptions(attempt)` overrides the working directory, environment or stdin of one attempt. */
function runSmokeWithSla(label, args, validateParsed, spawnOptions = () => ({})) {
  const maxAttempts = 3;
  let bestElapsedMs = Number.POSITIVE_INFINITY;
  let passedAttempt = 0;
  let lastParsed;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const argv = args(attempt);
    const extra = spawnOptions(attempt);
    const start = performance.now();
    const res = spawnSync(process.execPath, [AETHER_BIN, ...argv], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
      input: '',
      ...extra,
    });
    const elapsedMs = performance.now() - start;
    if (res.error) {
      throw res.error;
    }
    if (res.status !== 0) {
      throw new Error(
        `Smoke de ${label} falhou com status=${String(res.status)}, stderr=${String(res.stderr)}`,
      );
    }
    if (res.stderr !== '') {
      throw new Error(
        `Smoke de ${label} emitiu stderr não vazio: ${JSON.stringify(res.stderr)}`,
      );
    }
    let parsed;
    try {
      parsed = JSON.parse(res.stdout);
    } catch (err) {
      throw new Error(`Saída de ${label} não é JSON válido: ${String(err)}`);
    }
    validateParsed(parsed);
    lastParsed = parsed;
    bestElapsedMs = Math.min(bestElapsedMs, elapsedMs);
    if (elapsedMs < 500) {
      passedAttempt = attempt;
      break;
    }
  }

  if (passedAttempt === 0) {
    throw new Error(
      `SLA de cold start excedido em ${label}: melhor=${Math.round(bestElapsedMs)}ms >= 500ms (${maxAttempts} tentativas)`,
    );
  }

  process.stdout.write(
    `[run-gate] ${label} OK (stderr='', elapsed=${Math.round(bestElapsedMs)}ms < 500ms, attempt=${passedAttempt}/${maxAttempts})\n`,
  );
  return lastParsed;
}

function runContextAdmitSmoke() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const reqPath = path.join(ROOT_DIR, 'tests', 'fixtures', 'r1', 'request-valid.json');
  const providersDir = path.join(ROOT_DIR, 'tests', 'fixtures', 'contracts', 'valid');
  assertExists(reqPath, 'Fixture tests/fixtures/r1/request-valid.json ausente.');
  assertExists(providersDir, 'Diretório tests/fixtures/contracts/valid ausente.');
  const tempDir = mkdtempSync(path.join(tmpdir(), 'aether-gate-admit-'));

  try {
    // BL-R1-11: spawnSync validando explicitamente status === 0 e stderr === ''
    runSmokeWithSla(
      'context admit --json',
      (attempt) => [
        'context',
        'admit',
        reqPath,
        '--providers-dir',
        providersDir,
        '--db',
        path.join(tempDir, `aether-${attempt}.db`),
        '--json',
      ],
      (parsed) => {
        if (
          parsed?.schema !== 'aether.ContextProjection/v1' ||
          parsed?.status !== 'ok' ||
          parsed?.revision !== 1
        ) {
          throw new Error(
            `Smoke de context admit --json falhou: schema=${String(parsed?.schema)}, status=${String(parsed?.status)}, revision=${String(parsed?.revision)}`,
          );
        }
      },
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function runR2Smokes() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const pytestPath = path.join(ROOT_DIR, 'tests', 'fixtures', 'outputs', 'pytest-fail.log');
  const reqPath = path.join(ROOT_DIR, 'tests', 'fixtures', 'r1', 'request-valid.json');
  assertExists(pytestPath, 'Fixture tests/fixtures/outputs/pytest-fail.log ausente.');
  const tempDir = mkdtempSync(path.join(tmpdir(), 'aether-gate-r2-'));

  try {
    const dbPath = path.join(tempDir, 'r2.db');
    const blobDir = path.join(tempDir, 'blobs');

    const off = runSmokeWithSla(
      'output offload --json',
      () => [
        'output',
        'offload',
        pytestPath,
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--session',
        'sess-gate',
        '--db',
        dbPath,
        '--blob-dir',
        blobDir,
        '--json',
      ],
      (parsed) => {
        if (parsed?.schema !== 'aether.OutputOffloadResult/v1' || parsed?.transform_lineage !== 'RAW_OFFLOAD') {
          throw new Error(`Smoke de output offload --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );

    runSmokeWithSla(
      'output filter --json',
      () => [
        'output',
        'filter',
        pytestPath,
        '--engine',
        'snip',
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--session',
        'sess-gate',
        '--db',
        dbPath,
        '--blob-dir',
        blobDir,
        '--json',
      ],
      (parsed) => {
        if (
          parsed?.schema !== 'aether.OutputFilterResult/v1' ||
          parsed?.transform_lineage !== 'D3_TCP_MICRO_FOLD' ||
          parsed?.filter_engine !== 'snip'
        ) {
          throw new Error(`Smoke de output filter --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );

    runSmokeWithSla(
      'output restore --json',
      () => [
        'output',
        'restore',
        off.artifact_uri,
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--db',
        dbPath,
        '--blob-dir',
        blobDir,
        '--json',
      ],
      (parsed) => {
        if (parsed?.schema !== 'aether.OutputRestoreResult/v1' || parsed?.verified !== true) {
          throw new Error(`Smoke de output restore --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );

    // Seed sessão para window inspect/maintain
    const providersDir = path.join(ROOT_DIR, 'tests', 'fixtures', 'contracts', 'valid');
    const seed = spawnSync(
      process.execPath,
      [AETHER_BIN, 'context', 'admit', reqPath, '--providers-dir', providersDir, '--db', dbPath, '--json'],
      { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    if (seed.status !== 0 || seed.stderr !== '') {
      throw new Error(`Seed de sessão para R2 falhou: status=${String(seed.status)}, stderr=${String(seed.stderr)}`);
    }

    runSmokeWithSla(
      'window inspect --json',
      () => [
        'window',
        'inspect',
        '--session',
        'sess-r1-01',
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--db',
        dbPath,
        '--json',
      ],
      (parsed) => {
        if (parsed?.schema !== 'aether.WindowInspectReport/v1' || parsed?.window_state !== 'FLOW_NORMAL') {
          throw new Error(`Smoke de window inspect --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );

    runSmokeWithSla(
      'window maintain --json',
      (attempt) => [
        'window',
        'maintain',
        '--session',
        'sess-r1-01',
        '--expected-revision',
        String(attempt),
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--db',
        dbPath,
        '--blob-dir',
        blobDir,
        '--json',
      ],
      (parsed) => {
        if (parsed?.schema !== 'aether.WindowMaintainReport/v1' || parsed?.status !== 'ok') {
          throw new Error(`Smoke de window maintain --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function runR4Smokes() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const reqPath = path.join(ROOT_DIR, 'tests', 'fixtures', 'r1', 'request-valid.json');
  const authPath = path.join(
    ROOT_DIR,
    'tests',
    'fixtures',
    'contracts',
    'valid',
    'themis.task-authorization.v3.valid.json',
  );
  assertExists(reqPath, 'Fixture tests/fixtures/r1/request-valid.json ausente.');
  assertExists(authPath, 'Fixture themis.task-authorization.v3.valid.json ausente.');
  const tempDir = mkdtempSync(path.join(tmpdir(), 'aether-gate-r4-'));

  try {
    const dbPath = path.join(tempDir, 'r4.db');
    const nowIso = '2026-12-23T12:00:00.000Z';
    const providersDir = path.join(ROOT_DIR, 'tests', 'fixtures', 'contracts', 'valid');
    const seed = spawnSync(
      process.execPath,
      [AETHER_BIN, 'context', 'admit', reqPath, '--providers-dir', providersDir, '--db', dbPath, '--json'],
      { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    if (seed.status !== 0 || seed.stderr !== '') {
      throw new Error(`Seed de sessão para R4 falhou: status=${String(seed.status)}, stderr=${String(seed.stderr)}`);
    }

    const baseAuth = JSON.parse(readFileSync(authPath, 'utf8'));
    const cpPayloadPath = path.join(tempDir, 'cp.json');
    writeFileSync(
      cpPayloadPath,
      JSON.stringify({
        session_id: 'sess-r1-01',
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        expected_revision: 1,
        authorization: baseAuth,
        completed_side_effect_ids: ['fx-gate-01'],
      }) + '\n',
      'utf8',
    );

    const cp = runSmokeWithSla(
      'session checkpoint --json',
      () => ['session', 'checkpoint', cpPayloadPath, '--db', dbPath, '--now', nowIso, '--json'],
      (parsed) => {
        if (parsed?.schema !== 'aether.CheckpointResult/v1' || parsed?.compaction_mode !== 'D3') {
          throw new Error(`Smoke de session checkpoint --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );

    const rsPayloadPath = path.join(tempDir, 'rs.json');
    writeFileSync(
      rsPayloadPath,
      JSON.stringify({
        checkpoint_id: cp.checkpoint_id,
        scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
        expected_revision: 1,
        authorization: baseAuth,
        allow_side_effects: false,
      }) + '\n',
      'utf8',
    );

    runSmokeWithSla(
      'session restore --json',
      () => ['session', 'restore', rsPayloadPath, '--db', dbPath, '--now', nowIso, '--json'],
      (parsed) => {
        if (
          parsed?.schema !== 'aether.RestoreResult/v1' ||
          parsed?.status !== 'restored' ||
          parsed?.side_effects_replayed !== 0
        ) {
          throw new Error(`Smoke de session restore --json falhou: ${JSON.stringify(parsed)}`);
        }
      },
    );

    const benchStart = performance.now();
    const benchRes = spawnSync(
      process.execPath,
      [AETHER_BIN, 'benchmark', 'run', '--now', nowIso, '--json'],
      { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const benchMs = performance.now() - benchStart;
    if (benchRes.error) throw benchRes.error;
    if (benchRes.status !== 0 || benchRes.stderr !== '') {
      throw new Error(
        `Smoke de benchmark run --json falhou: status=${String(benchRes.status)}, stderr=${String(benchRes.stderr)}`,
      );
    }
    const benchParsed = JSON.parse(benchRes.stdout);
    if (
      benchParsed?.schema !== 'aether.BenchmarkReport/v1' ||
      benchParsed?.metrics?.cache_read !== 'UNKNOWN' ||
      benchParsed?.metrics?.cache_write !== 'UNKNOWN' ||
      benchParsed?.metrics?.revocation_blocked !== true ||
      benchParsed?.metrics?.side_effects_replayed !== 0
    ) {
      throw new Error(`Smoke de benchmark run --json inválido: ${JSON.stringify(benchParsed)}`);
    }
    process.stdout.write(
      `[run-gate] benchmark run --json OK (stderr='', elapsed=${Math.round(benchMs)}ms, revocation_blocked=true)\n`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function runR3Smokes() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const ctxRepoDir = path.join(ROOT_DIR, 'tests', 'fixtures', 'ctx-repo');
  assertExists(ctxRepoDir, 'Fixture tests/fixtures/ctx-repo ausente.');

  runSmokeWithSla(
    'ctx read --json',
    () => ['ctx', 'read', 'ctx://src/app.ts#compute', '--root', ctxRepoDir, '--json'],
    (parsed) => {
      if (
        parsed?.schema !== 'aether.CtxReadResult/v1' ||
        parsed?.status !== 'ok' ||
        parsed?.extraction_mode !== 'treesitter_wasm' ||
        parsed?.symbol !== 'compute' ||
        parsed?.untrusted_data !== true ||
        parsed?.ast_excluded_from_context !== true
      ) {
        throw new Error(`Smoke de ctx read --json falhou: ${JSON.stringify(parsed)}`);
      }
    },
  );

  const mcpStart = performance.now();
  const mcpFrames = [
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'gate', version: '1.0.0' } },
    }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }),
    JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'ctx_read', arguments: { uri: 'ctx://src/app.ts#compute' } },
    }),
  ].join('\n') + '\n';

  const mcpRes = spawnSync(
    process.execPath,
    [
      AETHER_BIN,
      'mcp',
      'serve',
      '--read-only',
      '--workspace',
      'ws-gate',
      '--project',
      'proj-gate',
      '--root',
      ctxRepoDir,
    ],
    {
      cwd: ROOT_DIR,
      input: mcpFrames,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const mcpMs = performance.now() - mcpStart;
  if (mcpRes.error) throw mcpRes.error;
  if (mcpRes.status !== 0 || mcpRes.stderr !== '') {
    throw new Error(
      `Smoke de mcp serve --read-only falhou: status=${String(mcpRes.status)}, stderr=${String(mcpRes.stderr)}`,
    );
  }
  const responses = mcpRes.stdout
    .trim()
    .split('\n')
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line));
  if (responses.length !== 4) {
    throw new Error(`Smoke MCP esperava 4 frames de resposta, recebeu ${responses.length}`);
  }
  const toolsList = responses[2]?.result?.tools;
  if (!Array.isArray(toolsList) || toolsList.length !== 2) {
    throw new Error(`Smoke MCP tools/list esperava exatamente 2 ferramentas: ${JSON.stringify(toolsList)}`);
  }
  const toolCall = responses[3]?.result;
  if (toolCall?.isError !== false) {
    throw new Error(`Smoke MCP tools/call ctx_read falhou: ${JSON.stringify(toolCall)}`);
  }
  const ctxPayload = JSON.parse(toolCall.content?.[0]?.text ?? '{}');
  if (ctxPayload?.schema !== 'aether.CtxReadResult/v1' || ctxPayload?.extraction_mode !== 'treesitter_wasm') {
    throw new Error(`Smoke MCP payload ctx_read inválido: ${JSON.stringify(ctxPayload)}`);
  }
  process.stdout.write(
    `[run-gate] mcp serve --read-only OK (stderr='', elapsed=${Math.round(mcpMs)}ms, tools=${toolsList.length})\n`,
  );
}

/** Cold `hook run` per host: a new project and process per attempt, and the injection must happen. */
async function runHookSmokes() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const { HOSTS, hookFixtureCall } = await import('./e2e-hosts.mjs');
  for (const host of HOSTS) {
    const calls = [];
    try {
      // Built before the clock starts: only the hook process is timed.
      const call = (attempt) => (calls[attempt] ??= hookFixtureCall(host));
      runSmokeWithSla(
        `hook run --host ${host} (session.start)`,
        (attempt) => call(attempt).args,
        (parsed) => {
          if (!JSON.stringify(parsed).includes(calls.at(-1).code)) {
            throw new Error(`Smoke de hook run --host ${host} não injetou o provider: ${JSON.stringify(parsed)}`);
          }
        },
        (attempt) => ({ cwd: call(attempt).box.root, env: call(attempt).box.env, input: call(attempt).input }),
      );
    } finally {
      for (const call of calls) call?.box.cleanup();
    }
  }
}

async function runVerify() {
  runTypecheck();
  runNode([TSC_BIN]);
  assertExists(COPY_GRAMMARS_SCRIPT, 'Script scripts/copy-wasm-grammars.mjs ausente.');
  runNode([COPY_GRAMMARS_SCRIPT]);
  assertExists(VITEST_BIN, 'Execute npm ci antes de rodar o gate.');
  runNode([VITEST_BIN, 'run']);
  runDoctorStrict();
  runContextAdmitSmoke();
  runR2Smokes();
  runR4Smokes();
  runR3Smokes();
  await runHookSmokes();
}

const mode = process.argv[2] ?? '';
try {
  switch (mode) {
    case 'typecheck':
      runTypecheck();
      break;
    case 'conformance':
      runConformance();
      break;
    case 'verify':
      await runVerify();
      break;
    case 'hook-smoke':
      await runHookSmokes();
      break;
    default:
      process.stderr.write(
        JSON.stringify({
          error: 'INVALID_ARGS',
          message: `Uso: node scripts/run-gate.mjs <typecheck|conformance|verify|hook-smoke> (recebido: "${mode}")`,
        }) + '\n',
      );
      process.exit(2);
  }
} catch (err) {
  const status = typeof err === 'object' && err !== null && 'status' in err ? err.status : undefined;
  const code = typeof status === 'number' && status > 0 ? status : 1;
  process.stderr.write(
    `[run-gate] Falha no modo "${mode}": ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(code);
}
