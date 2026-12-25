/**
 * Entry point of `aether hook run`. Always exits 0: a host must never be blocked by an Aether
 * failure. Only built-ins are imported statically; the rest loads inside the guarded path.
 */
import { homedir, tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import type { HookRunDeps, HookRuntime } from '../application/hook-run.js';
import type { ContractValidator } from '../contracts/validator.js';
import type { HostId } from '../ports/host-bridge.js';
import type { HostFiles } from '../ports/host-files.js';

export const HOOK_DEADLINE_MS = 1500;
export const HOOK_BUSY_TIMEOUT_MS = 250;
export const MAX_HOOK_STDIN_BYTES = 10 * 1024 * 1024;
/** At least this long, and up to `OPEN_RETRY_UNTIL_MS` after the start: the last try still fits the deadline. */
const OPEN_RETRY_WINDOW_MS = 300;
const OPEN_RETRY_UNTIL_MS = 1000;

function readStdin(): Promise<Buffer | null> {
  return new Promise((done, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    process.stdin.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_HOOK_STDIN_BYTES) {
        chunks.length = 0;
        process.stdin.destroy();
        done(null);
        return;
      }
      chunks.push(chunk);
    });
    process.stdin.on('end', () => done(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}

async function openRuntime(dbPath: string, blobDir: string, startedAt: number): Promise<HookRuntime> {
  const [sqlite, stateStore, blob, counter, snip, metadata, source, providers] = await Promise.all([
    import('../adapters/sqlite/sqlite-store.js'),
    import('../adapters/sqlite/hook-state-store.js'),
    import('../adapters/blob/atomic-blob-store.js'),
    import('../adapters/token-counter/calibrated-lexical.js'),
    import('../adapters/output-filter/snip-adapter.js'),
    import('../adapters/output-filter/metadata-extractor.js'),
    import('../adapters/hosts/shared/output-source.js'),
    import('../adapters/fixture-providers/fixture-providers.js'),
  ]);
  const open = () => {
    const store = new sqlite.SqliteStoreAdapter(dbPath, { busyTimeoutMs: HOOK_BUSY_TIMEOUT_MS });
    try {
      return { store, state: new stateStore.SqliteHookStateStore(dbPath, HOOK_BUSY_TIMEOUT_MS) };
    } catch (err: unknown) {
      store.close();
      throw err;
    }
  };
  // Switching a fresh database to WAL ignores the busy timeout, so a concurrent first run retries.
  const giveUp = Math.max(performance.now() + OPEN_RETRY_WINDOW_MS, startedAt + OPEN_RETRY_UNTIL_MS);
  let opened: ReturnType<typeof open> | undefined;
  while (!opened) {
    try {
      opened = open();
    } catch (err: unknown) {
      if (performance.now() >= giveUp) throw err;
      await new Promise((r) => setTimeout(r, 25));
    }
  }
  const { store, state } = opened;
  return {
    store,
    state,
    blobStore: new blob.AtomicBlobStore({ rootDir: blobDir }),
    tokenCounter: new counter.CalibratedLexicalTokenCounter(),
    createOutputFilter: () => new snip.SnipOutputFilter(),
    extractMetadata: metadata.extractOutputMetadata,
    readExternalOutput: source.readExternalOutput,
    createProviders: (files, validator: ContractValidator) => {
      // The files were already read and filtered one by one: the providers must not reread the directory.
      const options = { fixturesDir: '', validator, loadFiles: () => files };
      return [
        new providers.FixtureThemisProvider(options),
        new providers.FixtureMetisProvider(options),
        new providers.FixtureLogosProvider(options),
      ];
    },
    close: () => {
      try {
        state.close();
      } finally {
        store.close();
      }
    },
  };
}

/** `startedAt` is on the `performance.now()` clock. */
export function createHookDeps(files: HostFiles, startedAt = performance.now()): HookRunDeps {
  let validator: Promise<ContractValidator> | undefined;
  return {
    files,
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    validator: () =>
      (validator ??= Promise.all([
        import('../contracts/registry.js'),
        import('../contracts/validator.js'),
      ]).then(
        ([registry, contracts]) =>
          new contracts.ContractValidator(registry.loadSchemaRegistry(), { eagerCompile: false }),
      )),
    loadProviderFiles: async (dir) => (await import('../adapters/fixture-providers/provider-files.js')).loadProviderFiles(dir),
    openRuntime: (dbPath, blobDir) => openRuntime(dbPath, blobDir, startedAt),
  };
}

/** `argv` starts at `hook`, `run`. Ends the process. */
export async function runHookEntry(argv: readonly string[]): Promise<void> {
  const startMs = Date.now();
  const startedAt = performance.now();
  // Only the single final write below may reach stdout, whatever a dependency prints.
  const writeStdout = process.stdout.write.bind(process.stdout);
  process.stdout.write = () => true;
  let neutral = '';
  let finished = false;
  let report: (reason: string) => void = () => {};
  /** Gives a claimed delivery back, so that a redelivery can do the work. */
  let abandon: () => void = () => {};

  const finish = (output: string): void => {
    if (finished) return;
    finished = true;
    process.exitCode = 0;
    if (output === '') process.exit(0);
    setTimeout(() => process.exit(0), 200);
    writeStdout(output, () => process.exit(0));
  };
  const fail = (reason: string): void => {
    if (finished) return;
    try {
      abandon();
    } catch {
      // The claim then expires on its own.
    }
    try {
      report(reason);
    } catch {
      // Diagnostics are best effort.
    }
    finish(neutral);
  };
  // Not imported: it must work when nothing else loads. A parser message quotes the text it read.
  const failWith = (err: unknown): void =>
    fail(err instanceof SyntaxError ? 'invalid JSON' : err instanceof Error ? err.message : String(err));

  try {
    process.stderr.on('error', () => {});
    process.on('uncaughtException', failWith);
    process.on('unhandledRejection', failWith);
    // Kept referenced on purpose: it must fire even while I/O is pending.
    setTimeout(() => fail('deadline'), HOOK_DEADLINE_MS);

    const hostArg = argv[argv.indexOf('--host') + 1];
    if (hostArg === 'antigravity' || argv.includes('--host=antigravity')) neutral = '{}';

    const [bridge, redaction] = await Promise.all([
      import('../ports/host-bridge.js'),
      import('../contracts/exit-codes.js'),
    ]);
    report = (reason) => {
      process.stderr.write(
        `${JSON.stringify({ aether_hook: redaction.redactMessage(reason).slice(0, 500) })}\n`,
      );
    };

    const { values } = parseArgs({
      args: argv.slice(2),
      options: {
        host: { type: 'string' },
        root: { type: 'string' },
        event: { type: 'string' },
        enforce: { type: 'boolean', default: false },
      },
      strict: true,
      allowPositionals: false,
    });
    const host = bridge.HOST_IDS.find((id): id is HostId => id === values.host);
    if (!host) return fail('unknown_host');
    neutral = bridge.NEUTRAL_OUTPUT[host];
    const rootFlag = values.root ?? null;

    // Failures from here on are also logged: in the project named by --root, and for a user-scope
    // install in the project of the payload, else in the home that holds the install.
    const toStderr = report;
    let payloadRoot: string | null = null;
    const { appendHookLog } = await import('../adapters/telemetry/hook-log.js');
    const { ensureAetherGitignore, resolveHookRoot, runHook } = await import('../application/hook-run.js');
    const { hostFiles } = await import('../adapters/hosts/shared/host-files.js');
    const logRoot = (): string | null => {
      if (rootFlag !== null) return resolveHookRoot(hostFiles, rootFlag, null);
      return resolveHookRoot(hostFiles, null, payloadRoot) ?? resolveHookRoot(hostFiles, null, homedir());
    };
    const logFailure = (reason: string): void => {
      const root = logRoot();
      if (root === null) return;
      ensureAetherGitignore(hostFiles, root);
      appendHookLog(root, {
        ts: new Date().toISOString(),
        host,
        native_event: values.event ?? null,
        effect: 'neutral',
        reason: redaction.redactMessage(reason),
        latency_ms: Date.now() - startMs,
        cache_read: 'UNKNOWN',
        cache_write: 'UNKNOWN',
      });
    };
    report = (reason) => {
      toStderr(reason);
      logFailure(reason);
    };

    const raw = await readStdin();
    if (raw === null) return fail('payload_too_large');
    const { hasTooManyValues, parseJsonObject } = await import('../adapters/hosts/shared/payload.js');
    const text = raw.toString('utf8');
    if (text.trim() === '') return fail('empty_payload');
    const payload = parseJsonObject(text);
    if (!payload) return fail(hasTooManyValues(text) ? 'payload_too_complex' : 'invalid_json');
    const workspaces = payload['workspacePaths'];
    const named: unknown = payload['cwd'] ?? (Array.isArray(workspaces) ? workspaces[0] : null);
    payloadRoot = typeof named === 'string' ? named : null;

    let adapter;
    try {
      const { loadHostAdapter } = await import('../adapters/hosts/registry.js');
      adapter = await loadHostAdapter(host);
    } catch {
      return fail('adapter_unavailable');
    }

    const binPath = resolve(dirname(fileURLToPath(import.meta.url)), 'bin.js');
    const result = await runHook({
      host,
      adapter,
      invocation: { payload, nativeEventArg: values.event ?? null },
      io: { env: process.env, homeDir: homedir(), tmpDir: tmpdir() },
      rootFlag,
      enforce: values.enforce,
      nodePath: process.execPath,
      binPath,
      deps: createHookDeps(hostFiles, startedAt),
      onClaimed: (release) => {
        abandon = release;
      },
    });
    // The deadline already answered: leave the delivery unclaimed so it can be retaken.
    if (finished) return;
    const records = [...result.records];
    try {
      result.commit();
    } catch (err: unknown) {
      const reason = `commit_failed: ${err instanceof SyntaxError ? 'invalid JSON' : err instanceof Error ? err.message : String(err)}`;
      toStderr(reason);
      const last = records.at(-1);
      if (last) records.push({ ...last, effect: 'neutral', reason: redaction.redactMessage(reason) });
    }
    for (const record of records) {
      if (record.effect === 'error' || (record.effect === 'neutral' && !record.reason.startsWith('commit_failed'))) {
        toStderr(record.reason);
      }
      try {
        // A user-scope failure before the root is known still has to be diagnosable.
        const root = result.root ?? (record.effect === 'error' ? logRoot() : null);
        if (root !== null) appendHookLog(root, { ...record, latency_ms: Date.now() - startMs });
      } catch {
        // Telemetry never changes the answer.
      }
    }
    finish(result.output);
  } catch (err: unknown) {
    failWith(err);
  }
}
