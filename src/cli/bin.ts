#!/usr/bin/env node
import { runCli } from './index.js';

const exitCode = await runCli(process.argv.slice(2), {
  writeStdout: (chunk: string) => {
    process.stdout.write(chunk);
  },
  writeStderr: (chunk: string) => {
    process.stderr.write(chunk);
  },
});

process.exitCode = exitCode;
