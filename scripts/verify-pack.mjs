import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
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
import { HOSTS, hookFixtureCall, hostSandbox } from './e2e-hosts.mjs';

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

function scanDistForForbiddenImports(distDir) {
  const hits = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && /\.(?:js|mjs|cjs)$/.test(entry.name)) {
        const content = readFileSync(full, 'utf8');
        if (/\b(?:js-tiktoken|gpt-tokenizer|tree-sitter-wasm)\b/.test(content)) {
          hits.push(full);
        }
      }
    }
  }
  walk(distDir);
  return hits;
}

function findNativeNodeFiles(rootDir) {
  const hits = [];
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && entry.name.endsWith('.node')) {
        hits.push(full);
      }
    }
  }
  walk(rootDir);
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

  const nativeFilesInTarball = files.filter((p) => p.endsWith('.node') || p.includes('node-gyp'));
  if (nativeFilesInTarball.length > 0) {
    throw new Error(`Tarball contém binários nativos/.node indevidamente: ${nativeFilesInTarball.join(', ')}`);
  }

  const requiredWasmFiles = [
    'dist/grammars/tree-sitter-typescript.wasm',
    'dist/grammars/tree-sitter-tsx.wasm',
    'dist/grammars/tree-sitter-javascript.wasm',
    'dist/grammars/tree-sitter-python.wasm',
    'dist/grammars/tree-sitter-rust.wasm',
    'dist/grammars/tree-sitter-sql.wasm',
    'dist/grammars/LICENSE.tree-sitter-wasm',
  ];
  for (const req of requiredWasmFiles) {
    if (!files.includes(req)) {
      throw new Error(`Artefato WASM obrigatório ausente do tarball: ${req}`);
    }
  }

  const schemaFilesInTarball = files.filter(
    (p) => p.startsWith('contracts/') && p.endsWith('.schema.json'),
  );
  if (schemaFilesInTarball.length !== 15) {
    throw new Error(
      `Tarball esperava 15 schemas em contracts/, encontrou ${schemaFilesInTarball.length}: ${schemaFilesInTarball.join(', ')}`,
    );
  }

  if (!schemaFilesInTarball.includes('contracts/aether.host-integration-manifest.v1.schema.json')) {
    throw new Error('Tarball sem o schema aether.HostIntegrationManifest/v1');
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
    `[verify-pack] Tarball manifest OK (${files.length} arquivos, 15 schemas, 6 .wasm + LICENSE, 0 .node, 0 tests/fixtures, ${requiredAssets.length}/${requiredAssets.length} assets/benchmarks)\n`,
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
  const forbiddenHits = scanDistForForbiddenImports(path.join(pkgRoot, 'dist'));
  if (forbiddenHits.length > 0) {
    throw new Error(`Imports proibidos (BPE/tree-sitter-wasm) detectados em dist/ empacotado: ${forbiddenHits.join(', ')}`);
  }
  const nativeHits = findNativeNodeFiles(path.join(installDir, 'node_modules'));
  if (nativeHits.length > 0) {
    throw new Error(`Arquivos nativos .node detectados no install limpo: ${nativeHits.join(', ')}`);
  }

  const assetsRoot = path.join(pkgRoot, 'assets', 'benchmarks');
  const providersDir = path.join(assetsRoot, 'contracts', 'valid');
  const reqPath = path.join(assetsRoot, 'r1', 'request-valid.json');
  const authPath = path.join(providersDir, 'themis.task-authorization.v3.valid.json');
  const pytestPath = path.join(assetsRoot, 'outputs', 'pytest-fail.log');
  const dbPath = path.join(installDir, 'smoke.db');
  const blobDir = path.join(installDir, 'blobs');
  const nowIso = '2026-12-23T12:00:00.000Z';

  // 4. Execute ALL public CLI command groups outside the repo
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
  if (
    docRes?.status !== 'ok' ||
    docRes?.contracts?.strict_compiled !== true ||
    docRes?.contracts?.loaded !== 15
  ) {
    throw new Error('doctor --strict-compile inválido');
  }

  // [4] describe
  const descRes = JSON.parse(runAether(binPath, ['describe', '--json'], installDir).stdout);
  if (descRes?.schema !== 'aether.DescribeReport/v1') throw new Error('describe inválido');

  // [5] contracts list
  const listRes = JSON.parse(runAether(binPath, ['contracts', 'list', '--json'], installDir).stdout);
  if (listRes?.count !== 15) {
    throw new Error(`contracts list count esperado 15, recebido ${String(listRes?.count)}`);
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

  // [12] ctx read (TS/Python/SQL/Rust WASM AST + Markdown structural fallback)
  const sampleRepo = path.join(installDir, 'sample-repo');
  mkdirSync(path.join(sampleRepo, 'src'), { recursive: true });
  mkdirSync(path.join(sampleRepo, 'py'), { recursive: true });
  mkdirSync(path.join(sampleRepo, 'sql'), { recursive: true });
  mkdirSync(path.join(sampleRepo, 'rust'), { recursive: true });
  mkdirSync(path.join(sampleRepo, 'docs'), { recursive: true });
  writeFileSync(
    path.join(sampleRepo, 'src', 'app.ts'),
    'export function compute(x: number): number {\n  return x * 2;\n}\n',
    'utf8',
  );
  writeFileSync(
    path.join(sampleRepo, 'py', 'worker.py'),
    'def calculate(n: int) -> int:\n    return n + 1\n',
    'utf8',
  );
  writeFileSync(
    path.join(sampleRepo, 'sql', 'schema.sql'),
    'CREATE TABLE orders (\n  id INT PRIMARY KEY,\n  total INT NOT NULL\n);\n',
    'utf8',
  );
  writeFileSync(
    path.join(sampleRepo, 'rust', 'engine.rs'),
    'pub struct Engine;\nimpl Engine {\n  pub fn run(&self, v: i32) -> i32 { v * 2 }\n}\n',
    'utf8',
  );
  writeFileSync(
    path.join(sampleRepo, 'docs', 'guide.md'),
    '# Guide\n\nDeterministic context engineering.\n',
    'utf8',
  );

  for (const [uri, expectedMode] of [
    ['ctx://src/app.ts#compute', 'treesitter_wasm'],
    ['ctx://py/worker.py#calculate', 'treesitter_wasm'],
    ['ctx://sql/schema.sql#orders', 'treesitter_wasm'],
    ['ctx://rust/engine.rs#Engine::run', 'treesitter_wasm'],
    ['ctx://docs/guide.md', 'structural_fallback'],
  ]) {
    const ctxRes = JSON.parse(
      runAether(binPath, ['ctx', 'read', uri, '--root', sampleRepo, '--json'], installDir).stdout,
    );
    if (
      ctxRes?.schema !== 'aether.CtxReadResult/v1' ||
      ctxRes?.extraction_mode !== expectedMode ||
      ctxRes?.untrusted_data !== true ||
      ctxRes?.ast_excluded_from_context !== true
    ) {
      throw new Error(`ctx read ${uri} inválido no install isolado: ${JSON.stringify(ctxRes)}`);
    }
  }

  // [13] mcp serve --read-only (negative without --read-only -> exit 2; positive stdio lifecycle)
  runAether(
    binPath,
    ['mcp', 'serve', '--workspace', 'ws-01', '--project', 'proj-a', '--root', sampleRepo],
    installDir,
    2,
  );
  const mcpStart = performance.now();
  const mcpInput = [
    JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'verify-pack', version: '1.0.0' } },
    }),
    JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: { name: 'ctx_read', arguments: { uri: 'ctx://src/app.ts#compute' } },
    }),
    JSON.stringify({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'output_restore', arguments: { artifact_uri: offRes.artifact_uri } },
    }),
  ].join('\n') + '\n';

  const mcpRun = spawnSync(
    process.execPath,
    [
      binPath,
      'mcp',
      'serve',
      '--read-only',
      '--workspace',
      'ws-01',
      '--project',
      'proj-a',
      '--root',
      sampleRepo,
      '--db',
      dbPath,
      '--blob-dir',
      blobDir,
    ],
    {
      cwd: installDir,
      input: mcpInput,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  const mcpElapsedMs = Number((performance.now() - mcpStart).toFixed(1));
  smokeTimings.push({ cmd: 'mcp serve', status: mcpRun.status, ms: mcpElapsedMs });
  if (mcpRun.error) throw mcpRun.error;
  if (mcpRun.status !== 0 || mcpRun.stderr !== '') {
    throw new Error(
      `mcp serve --read-only falhou no install isolado: status=${String(mcpRun.status)}, stderr=${String(mcpRun.stderr)}`,
    );
  }
  const mcpLines = mcpRun.stdout
    .trim()
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l));
  if (mcpLines.length !== 4) {
    throw new Error(`mcp serve esperava 4 respostas, recebeu ${mcpLines.length}`);
  }
  if ((mcpLines[1]?.result?.tools ?? []).length !== 2) {
    throw new Error(`mcp tools/list esperava exatamente 2 ferramentas`);
  }
  const mcpCtxPayload = JSON.parse(mcpLines[2]?.result?.content?.[0]?.text ?? '{}');
  if (mcpCtxPayload?.schema !== 'aether.CtxReadResult/v1' || mcpCtxPayload?.extraction_mode !== 'treesitter_wasm') {
    throw new Error(`mcp ctx_read inválido no install isolado`);
  }
  const mcpRestorePayload = JSON.parse(mcpLines[3]?.result?.content?.[0]?.text ?? '{}');
  if (mcpRestorePayload?.schema !== 'aether.OutputRestoreResult/v1' || mcpRestorePayload?.verified !== true) {
    throw new Error(`mcp output_restore inválido no install isolado`);
  }

  // [14] host detect / plan / install / status / uninstall and [15] hook run, from the package, in a
  // temporary project with a fake home and an empty PATH (no host binary is ever executed).
  for (const host of HOSTS) {
    const box = hostSandbox(host, { bin: binPath });
    try {
      const expect = (args, schema) => {
        const report = box.json(args);
        if (report?.schema !== schema) throw new Error(`aether ${args.join(' ')} inválido: ${JSON.stringify(report)}`);
        return report;
      };
      const flags = ['--host', host, '--root', box.root, '--json'];
      const detected = expect(['host', 'detect', '--json'], 'aether.HostDetectReport/v1');
      if (detected.hosts.length !== HOSTS.length) throw new Error('host detect não listou os 4 hosts');
      const plan = expect(['host', 'plan', ...flags], 'aether.HostPlanReport/v1');
      if (plan.action !== 'create' || existsSync(plan.target)) throw new Error(`host plan ${host} escreveu ou não planejou`);
      expect(['host', 'install', ...flags], 'aether.HostInstallReport/v1');
      const [status] = expect(['host', 'status', ...flags], 'aether.HostStatusReport/v1').hosts;
      if (status.installed !== true || status.consistency !== 'ok') {
        throw new Error(`host status ${host} inválido: ${JSON.stringify(status)}`);
      }
      const removed = expect(['host', 'uninstall', ...flags], 'aether.HostUninstallReport/v1');
      if (removed.action !== 'deleted' || existsSync(plan.target)) throw new Error(`host uninstall ${host} deixou o arquivo`);
    } finally {
      box.cleanup();
    }

    const call = hookFixtureCall(host, { bin: binPath });
    try {
      const run = call.box.run(call.args, call.input);
      if (run.status !== 0 || run.stderr !== '' || !run.stdout.includes(call.code)) {
        throw new Error(`hook run --host ${host} inválido: status=${run.status} stdout=${run.stdout} stderr=${run.stderr}`);
      }
    } finally {
      call.box.cleanup();
    }
  }

  const totalSmokeMs = Number(
    smokeTimings.reduce((acc, item) => acc + item.ms, 0).toFixed(1),
  );
  const maxSmoke = smokeTimings.reduce(
    (best, cur) => (cur.ms > best.ms ? cur : best),
    { cmd: 'none', ms: 0 },
  );
  process.stdout.write(
    `[verify-pack] Isolated tarball install OK: 15/15 CLI groups (host e hook nos 4 hosts) + 15 contracts + 6 .wasm + 0 .node + 0 forbidden dist imports + ctx read + mcp serve --read-only (${smokeTimings.length} smokes, total=${totalSmokeMs}ms, slowest=${maxSmoke.cmd}:${maxSmoke.ms}ms)\n`,
  );
} finally {
  rmSync(packDir, { recursive: true, force: true });
  rmSync(installDir, { recursive: true, force: true });
}
