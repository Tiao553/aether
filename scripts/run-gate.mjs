import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TSC_BIN = path.join(ROOT_DIR, 'node_modules', 'typescript', 'bin', 'tsc');
const VITEST_BIN = path.join(ROOT_DIR, 'node_modules', 'vitest', 'vitest.mjs');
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
  const raw = execFileSync(process.execPath, [AETHER_BIN, 'doctor', '--json', '--strict-compile'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Saída de doctor --json --strict-compile não é JSON válido: ${String(err)}`);
  }
  if (parsed?.status !== 'ok' || parsed?.contracts?.strict_compiled !== true) {
    throw new Error(
      `Health check estrito falhou: status=${String(parsed?.status)}, strict_compiled=${String(parsed?.contracts?.strict_compiled)}`,
    );
  }
  process.stdout.write(
    `[run-gate] doctor --json --strict-compile OK (node=${parsed.node_version}, sqlite=${parsed.sqlite?.version}, contracts=${parsed.contracts?.loaded})\n`,
  );
}

function runContextAdmitSmoke() {
  assertExists(AETHER_BIN, 'Execute tsc antes do smoke check.');
  const reqPath = path.join(ROOT_DIR, 'tests', 'fixtures', 'r1', 'request-valid.json');
  assertExists(reqPath, 'Fixture tests/fixtures/r1/request-valid.json ausente.');
  const tempDir = mkdtempSync(path.join(tmpdir(), 'aether-gate-admit-'));
  const maxAttempts = 3;
  let bestElapsedMs = Number.POSITIVE_INFINITY;
  let passedAttempt = 0;

  try {
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const dbPath = path.join(tempDir, `aether-${attempt}.db`);
      const start = performance.now();
      const raw = execFileSync(
        process.execPath,
        [AETHER_BIN, 'context', 'admit', reqPath, '--db', dbPath, '--json'],
        {
          cwd: ROOT_DIR,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      const elapsedMs = performance.now() - start;
      let parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        throw new Error(`Saída de context admit --json não é JSON válido: ${String(err)}`);
      }
      if (
        parsed?.schema !== 'aether.ContextProjection/v1' ||
        parsed?.status !== 'ok' ||
        parsed?.revision !== 1
      ) {
        throw new Error(
          `Smoke de context admit --json falhou: schema=${String(parsed?.schema)}, status=${String(parsed?.status)}, revision=${String(parsed?.revision)}`,
        );
      }
      bestElapsedMs = Math.min(bestElapsedMs, elapsedMs);
      if (elapsedMs < 500) {
        passedAttempt = attempt;
        break;
      }
    }

    if (passedAttempt === 0) {
      throw new Error(
        `SLA de cold start excedido em context admit --json: melhor=${Math.round(bestElapsedMs)}ms >= 500ms (${maxAttempts} tentativas)`,
      );
    }

    process.stdout.write(
      `[run-gate] context admit --json OK (revision=1, elapsed=${Math.round(bestElapsedMs)}ms < 500ms, attempt=${passedAttempt}/${maxAttempts})\n`,
    );
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function runVerify() {
  runTypecheck();
  runNode([TSC_BIN]);
  assertExists(VITEST_BIN, 'Execute npm ci antes de rodar o gate.');
  runNode([VITEST_BIN, 'run']);
  runDoctorStrict();
  runContextAdmitSmoke();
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
      runVerify();
      break;
    default:
      process.stderr.write(
        JSON.stringify({
          error: 'INVALID_ARGS',
          message: `Uso: node scripts/run-gate.mjs <typecheck|conformance|verify> (recebido: "${mode}")`,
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
