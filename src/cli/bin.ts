#!/usr/bin/env node
// No static imports: `hook run` must exit 0 even when a module of the CLI fails to load.
const argv = process.argv.slice(2);

if (argv[0] === 'hook' && argv[1] === 'run') {
  process.stdout.on('error', () => process.exit(0));
  try {
    const { runHookEntry } = await import('./hook-entry.js');
    await runHookEntry(argv);
  } catch {
    process.exitCode = 0;
    if (argv.includes('antigravity') || argv.includes('--host=antigravity')) process.stdout.write('{}');
  }
} else {
  const { main } = await import('./main.js');
  await main(argv);
}

export {};
