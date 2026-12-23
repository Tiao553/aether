import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NPM_CMD = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function runCmd(cmd, args, cwd, label) {
  const res = spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32' && cmd.endsWith('.cmd'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(
      `${label} falhou: status=${String(res.status)}\nstdout=${res.stdout}\nstderr=${res.stderr}`,
    );
  }
  return res;
}

const smokeTimings = [];

function runAether(binPath, args, cwd, expectedStatus = 0) {
  const start = performance.now();
  const res = spawnSync(process.execPath, [binPath, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const elapsedMs = Number((performance.now() - start).toFixed(1));
  smokeTimings.push({ cmd: args.slice(0, 2).join(' '), status: res.status, ms: elapsedMs });
  if (res.error) throw res.error;
  if (res.status !== expectedStatus) {
    throw new Error(
      `aether ${args.join(' ')} retornou status=${String(res.status)} (esperado ${expectedStatus})\nstdout=${res.stdout}\nstderr=${res.stderr}`,
    );
  }
  if (expectedStatus === 0 && res.stderr !== '') {
    throw new Error(
      `aether ${args.join(' ')} emitiu stderr não vazio: ${JSON.stringify(res.stderr)}`,
    );
  }
  return res;
}

function scanDistForBpeImports(distDir) {
  const hits = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
        const content = readFileSync(full, 'utf8');
        if (/\b(?:js-tiktoken|gpt-tokenizer)\b/.test(content)) {
          hits.push(full);
        }
      }
    }
  }
  walk(distDir);
  return hits;
}

const packDir = mkdtempSync(path.join(tmpdir(), 'aether-pack-tgz-'));
const installDir = mkdtempSync(path.join(tmpdir(), 'aether-pack-install-'));

try {
  // 1. Inspect pack manifest via npm pack --json --dry-run (guarantees exact tarball contents)
  const dryRun = runCmd(NPM_CMD, ['pack', '--dry-run', '--json'], ROOT_DIR, 'npm pack --dry-run');
  const dryJson = JSON.parse(dryRun.stdout);
  const packInfo = Array.isArray(dryJson) ? dryJson[0] : dryJson;
  const files = (packInfo?.files ?? []).map((f) => String(f.path).replaceAll('\\', '/'));

  const fixtureLeaks = files.filter((p) => p.startsWith('tests/fixtures'));
  if (fixtureLeaks.length > 0) {
    throw new Error(`Tarball contém tests/fixtures indevidamente: ${fixtureLeaks.join(', ')}`);
  }

  const requiredAssets = [
    'assets/benchmarks/sessions/session-pressure-01.json',
    'assets/benchmarks/sessions/session-revocation-02.json',
    'assets/benchmarks/r1/request-valid.json',
    'assets/benchmarks/contracts/valid/themis.task-handoff.v3.valid.json',
    'assets/benchmarks/contracts/valid/themis.task-authorization.v3.valid.json',
    'assets/benchmarks/contracts/valid/metis.contribution.v1.valid.json',
    'assets/benchmarks/contracts/valid/logos.ontology-projection.v1.valid.json',
    'assets/benchmarks/outputs/pytest-fail.log',
    'assets/benchmarks/outputs/tsc-fail.log',
    'assets/benchmarks/outputs/git-diff.log',
  ];
  for (const req of requiredAssets) {
    if (!files.includes(req)) {
      throw new Error(`Asset obrigatório ausente do tarball: ${req}`);
    }
  }

  process.stdout.write(
    `[verify-pack] Tarball manifest OK (${files.length} arquivos, 0 tests/fixtures, ${requiredAssets.length}/${requiredAssets.length} assets/benchmarks)\n`,
  );

  // 2. Pack real tarball into isolated dir
  runCmd(NPM_CMD, ['pack', '--pack-destination', packDir], ROOT_DIR, 'npm pack');
  const tgzName = readdirSync(packDir).find((f) => f.endsWith('.tgz'));
  if (!tgzName) {
    throw new Error(`Tarball .tgz não encontrado em ${packDir}`);
  }
  const tgzPath = path.join(packDir, tgzName);

  // 3. Install into clean external directory with --omit=dev
  writeFileSync(
    path.join(installDir, 'package.json'),
    JSON.stringify({ name: 'aether-isolated-smoke', private: true, type: 'module' }, null, 2) + '\n',
    'utf8',
  );
  runCmd(
    NPM_CMD,
    ['install', '--no-audit', '--no-fund', '--omit=dev', tgzPath],
    installDir,
    'npm install tarball',
  );

  const pkgRoot = path.join(installDir, 'node_modules', '@olimpo', 'aether');
  const binPath = path.join(pkgRoot, 'dist', 'cli', 'bin.js');
  const bpeHits = scanDistForBpeImports(path.join(pkgRoot, 'dist'));
  if (bpeHits.length > 0) {
    throw new Error(`Imports BPE detectados em dist/ empacotado: ${bpeHits.join(', ')}`);
  }

  const assetsRoot = path.join(pkgRoot, 'assets', 'benchmarks');
  const providersDir = path.join(assetsRoot, 'contracts', 'valid');
  const reqPath = path.join(assetsRoot, 'r1', 'request-valid.json');
  const authPath = path.join(providersDir, 'themis.task-authorization.v3.valid.json');
  const pytestPath = path.join(assetsRoot, 'outputs', 'pytest-fail.log');
  const dbPath = path.join(installDir, 'smoke.db');
  const blobDir = path.join(installDir, 'blobs');
  const nowIso = '2026-12-23T12:00:00.000Z';

  // 4. Execute ALL 11 public CLI command groups outside the repo
  // [1] --help
  const helpRes = JSON.parse(runAether(binPath, ['--help', '--json'], installDir).stdout);
  if (helpRes?.schema !== 'aether.HelpReport/v1') throw new Error('help inválido');

  // [2] --version
  const verRes = JSON.parse(runAether(binPath, ['--version', '--json'], installDir).stdout);
  if (verRes?.schema !== 'aether.VersionReport/v1') throw new Error('version inválido');

  // [3] doctor
  const docRes = JSON.parse(
    runAether(binPath, ['doctor', '--json', '--strict-compile'], installDir).stdout,
  );
  if (docRes?.status !== 'ok' || docRes?.contracts?.strict_compiled !== true) {
    throw new Error('doctor --strict-compile inválido');
  }

  // [4] describe
  const descRes = JSON.parse(runAether(binPath, ['describe', '--json'], installDir).stdout);
  if (descRes?.schema !== 'aether.DescribeReport/v1') throw new Error('describe inválido');

  // [5] contracts list
  const listRes = JSON.parse(runAether(binPath, ['contracts', 'list', '--json'], installDir).stdout);
  if (listRes?.count !== 13) {
    throw new Error(`contracts list count esperado 13, recebido ${String(listRes?.count)}`);
  }

  // [6] contracts validate
  const valRes = JSON.parse(
    runAether(
      binPath,
      ['contracts', 'validate', reqPath, '--schema', 'aether.ContextRequest/v1', '--json'],
      installDir,
    ).stdout,
  );
  if (valRes?.valid !== true) throw new Error('contracts validate inválido');

  // [7] context admit (negative WITHOUT providers -> exit 2; positive WITH --providers-dir -> exit 0)
  runAether(binPath, ['context', 'admit', reqPath, '--db', dbPath, '--json'], installDir, 2);
  const admitRes = JSON.parse(
    runAether(
      binPath,
      ['context', 'admit', reqPath, '--providers-dir', providersDir, '--db', dbPath, '--json'],
      installDir,
    ).stdout,
  );
  if (admitRes?.schema !== 'aether.ContextProjection/v1' || admitRes?.status !== 'ok') {
    throw new Error('context admit inválido');
  }

  // [8] output offload / filter / restore
  const offRes = JSON.parse(
    runAether(
      binPath,
      [
        'output',
        'offload',
        pytestPath,
        '--workspace',
        'ws-01',
        '--project',
        'proj-a',
        '--session',
        'sess-pack',
        '--db',
        dbPath,
        '--blob-dir',
        blobDir,
        '--json',
      ],
      installDir,
    ).stdout,
  );
  if (offRes?.schema !== 'aether.OutputOffloadResult/v1') throw new Error('output offload inválido');

  const fltRes = JSON.parse(
    runAether(
      binPath,
      [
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
        'sess-pack',
        '--db',
        dbPath,
        '--blob-dir',
        blobDir,
        '--json',
      ],
      installDir,
    ).stdout,
  );
  if (fltRes?.schema !== 'aether.OutputFilterResult/v1') throw new Error('output filter inválido');

  const rstOutRes = JSON.parse(
    runAether(
      binPath,
      [
        'output',
        'restore',
        offRes.artifact_uri,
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
      installDir,
    ).stdout,
  );
  if (rstOutRes?.verified !== true) throw new Error('output restore inválido');

  // [9] window inspect / maintain
  const winInsRes = JSON.parse(
    runAether(
      binPath,
      [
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
      installDir,
    ).stdout,
  );
  if (winInsRes?.schema !== 'aether.WindowInspectReport/v1') throw new Error('window inspect inválido');

  const winMntRes = JSON.parse(
    runAether(
      binPath,
      [
        'window',
        'maintain',
        '--session',
        'sess-r1-01',
        '--expected-revision',
        '1',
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
      installDir,
    ).stdout,
  );
  if (winMntRes?.schema !== 'aether.WindowMaintainReport/v1' || winMntRes?.status !== 'ok') {
    throw new Error('window maintain inválido');
  }

  // [10] session checkpoint / restore
  const baseAuth = JSON.parse(readFileSync(authPath, 'utf8'));
  const cpFile = path.join(installDir, 'cp.json');
  writeFileSync(
    cpFile,
    JSON.stringify({
      session_id: 'sess-r1-01',
      scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
      expected_revision: winMntRes.revision,
      authorization: baseAuth,
      completed_side_effect_ids: ['fx-pack-01'],
    }) + '\n',
    'utf8',
  );
  const cpRes = JSON.parse(
    runAether(
      binPath,
      ['session', 'checkpoint', cpFile, '--db', dbPath, '--now', nowIso, '--json'],
      installDir,
    ).stdout,
  );
  if (cpRes?.schema !== 'aether.CheckpointResult/v1') throw new Error('session checkpoint inválido');

  const rsFile = path.join(installDir, 'rs.json');
  writeFileSync(
    rsFile,
    JSON.stringify({
      checkpoint_id: cpRes.checkpoint_id,
      scope: { workspace_id: 'ws-01', project_id: 'proj-a', role: 'builder' },
      expected_revision: cpRes.revision,
      authorization: baseAuth,
      allow_side_effects: false,
    }) + '\n',
    'utf8',
  );
  const rsRes = JSON.parse(
    runAether(
      binPath,
      ['session', 'restore', rsFile, '--db', dbPath, '--now', nowIso, '--json'],
      installDir,
    ).stdout,
  );
  if (rsRes?.status !== 'restored' || rsRes?.side_effects_replayed !== 0) {
    throw new Error('session restore inválido');
  }

  // [11] benchmark run (default assets/benchmarks + --comparative)
  const benchRes = JSON.parse(
    runAether(binPath, ['benchmark', 'run', '--now', nowIso, '--json'], installDir).stdout,
  );
  if (
    benchRes?.schema !== 'aether.BenchmarkReport/v1' ||
    benchRes?.metrics?.cache_read !== 'UNKNOWN' ||
    benchRes?.metrics?.cache_write !== 'UNKNOWN' ||
    benchRes?.metrics?.revocation_blocked !== true
  ) {
    throw new Error('benchmark run inválido');
  }

  const cmpRes = JSON.parse(
    runAether(
      binPath,
      ['benchmark', 'run', '--comparative', '--now', nowIso, '--json'],
      installDir,
    ).stdout,
  );
  if (
    cmpRes?.schema !== 'aether.ComparativeBenchmarkReport/v1' ||
    cmpRes?.strategies?.length !== 4
  ) {
    throw new Error('benchmark run --comparative inválido');
  }

  const totalSmokeMs = Number(
    smokeTimings.reduce((acc, item) => acc + item.ms, 0).toFixed(1),
  );
  const maxSmoke = smokeTimings.reduce(
    (best, cur) => (cur.ms > best.ms ? cur : best),
    { cmd: 'none', ms: 0 },
  );
  process.stdout.write(
    `[verify-pack] Isolated tarball install OK: 11/11 CLI groups + negative context admit (exit 2) + comparative 4x12 + 0 BPE imports in dist/ (${smokeTimings.length} smokes, total=${totalSmokeMs}ms, slowest=${maxSmoke.cmd}:${maxSmoke.ms}ms)\n`,
  );
} finally {
  rmSync(packDir, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
}
